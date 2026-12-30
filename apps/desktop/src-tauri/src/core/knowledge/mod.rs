// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Local capture bridge between the browser native-messaging host and the running app.
//!
//! The host never touches SQLite. It forwards one validated capture envelope over a
//! per-launch endpoint; this module delivers it to the main window and waits for the
//! frontend to finish the save. A missing, stale, oversized or unconfirmed request is a
//! visible failure, never a queued retry.

pub mod embedding;
pub mod extension_host;
pub mod index_store;
pub mod models;
pub mod originals;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};

const PROTOCOL_VERSION: u8 = 1;
const MAX_LINE_BYTES: usize = 1024 * 1024;
const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(5);
const CAPTURE_EVENT: &str = "knowledge-capture";

#[derive(Debug, Deserialize, PartialEq)]
struct Envelope {
    v: u8,
    id: String,
    method: String,
    payload: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CaptureEvent {
    request_id: String,
    payload: Value,
}

#[derive(Debug)]
struct Ack {
    item_id: Option<String>,
    code: Option<String>,
    already_saved: bool,
}

#[derive(Clone)]
pub struct KnowledgeBridgeRuntime {
    app: AppHandle,
    endpoint: String,
    token: String,
    pending: Arc<Mutex<HashMap<String, tokio::sync::oneshot::Sender<Ack>>>>,
}

impl KnowledgeBridgeRuntime {
    pub fn start(app: AppHandle) -> Result<Self, String> {
        let endpoint = endpoint_name()?;
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        write_discovery(&endpoint, &token)?;
        let runtime = Self {
            app,
            endpoint: endpoint.clone(),
            token: token.clone(),
            pending: Arc::new(Mutex::new(HashMap::new())),
        };
        let server = runtime.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = server.serve().await {
                log::warn!("Knowledge bridge stopped: {error}");
            }
        });
        Ok(runtime)
    }

    pub fn complete(
        &self,
        request_id: &str,
        item_id: Option<String>,
        code: Option<String>,
        already_saved: bool,
    ) -> Result<(), String> {
        let sender = self
            .pending
            .lock()
            .map_err(|_| "knowledge bridge state unavailable".to_string())?
            .remove(request_id)
            .ok_or_else(|| "knowledge request is not pending".to_string())?;
        sender
            .send(Ack {
                item_id,
                code,
                already_saved,
            })
            .map_err(|_| "knowledge request already timed out".to_string())
    }

    fn valid_envelope(line: &str) -> Result<Envelope, &'static str> {
        let envelope: Envelope = serde_json::from_str(line).map_err(|_| "invalid-message")?;
        if envelope.v != PROTOCOL_VERSION {
            return Err("unsupported-envelope");
        }
        if envelope.method != "capture" {
            return Err("unsupported-method");
        }
        if envelope.id.is_empty() || envelope.id.len() > 128 {
            return Err("invalid-id");
        }
        if !envelope.payload.is_object() {
            return Err("invalid-payload");
        }
        let size = serde_json::to_vec(&envelope.payload)
            .map_err(|_| "invalid-payload")?
            .len();
        if size > MAX_PAYLOAD_BYTES {
            return Err("payload-too-large");
        }
        Ok(envelope)
    }

    async fn handle_line(&self, line: &str) -> String {
        let envelope = match Self::valid_envelope(line) {
            Ok(envelope) => envelope,
            Err(code) => return error_line("", code),
        };
        if !self.app.get_webview_window("main").is_some() {
            return error_line(&envelope.id, "desktop-unavailable");
        }

        let (sender, receiver) = tokio::sync::oneshot::channel();
        match self.pending.lock() {
            Ok(mut pending) => {
                pending.insert(envelope.id.clone(), sender);
            }
            Err(_) => return error_line(&envelope.id, "bridge-unavailable"),
        }
        if let Err(error) = self.app.emit_to(
            "main",
            CAPTURE_EVENT,
            CaptureEvent {
                request_id: envelope.id.clone(),
                payload: envelope.payload,
            },
        ) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&envelope.id);
            }
            log::warn!("Could not deliver knowledge capture event: {error}");
            return error_line(&envelope.id, "desktop-unavailable");
        }

        match tokio::time::timeout(CAPTURE_TIMEOUT, receiver).await {
            Ok(Ok(ack)) => match ack.code {
                Some(code) => error_line(&envelope.id, &code),
                None => serde_json::json!({
                    "v": PROTOCOL_VERSION,
                    "id": envelope.id,
                    "ok": true,
                    "itemId": ack.item_id,
                    "alreadySaved": ack.already_saved,
                })
                .to_string(),
            },
            Ok(Err(_)) => error_line(&envelope.id, "desktop-unavailable"),
            Err(_) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&envelope.id);
                }
                error_line(&envelope.id, "bridge-timeout")
            }
        }
    }

    async fn serve(&self) -> Result<(), String> {
        #[cfg(windows)]
        {
            use tokio::net::windows::named_pipe::ServerOptions;
            loop {
                let server = ServerOptions::new()
                    .first_pipe_instance(false)
                    .reject_remote_clients(true)
                    .create(&self.endpoint)
                    .map_err(|error| error.to_string())?;
                server.connect().await.map_err(|error| error.to_string())?;
                let runtime = self.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = runtime.handle_connection(server).await;
                });
            }
        }
        #[cfg(unix)]
        {
            let _ = std::fs::remove_file(&self.endpoint);
            let listener = tokio::net::UnixListener::bind(&self.endpoint)
                .map_err(|error| error.to_string())?;
            use std::os::unix::fs::PermissionsExt;
            let _ =
                std::fs::set_permissions(&self.endpoint, std::fs::Permissions::from_mode(0o600));
            loop {
                let (stream, _) = listener.accept().await.map_err(|error| error.to_string())?;
                let runtime = self.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = runtime.handle_connection(stream).await;
                });
            }
        }
        #[cfg(not(any(windows, unix)))]
        {
            Err("knowledge bridge is unsupported on this platform".to_string())
        }
    }

    async fn handle_connection<S>(&self, stream: S) -> Result<(), String>
    where
        S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
    {
        let (read, mut write) = tokio::io::split(stream);
        let mut reader = BufReader::new(read);

        let hello_line = tokio::time::timeout(HANDSHAKE_TIMEOUT, read_bounded_line(&mut reader))
            .await
            .map_err(|_| "handshake timeout".to_string())?
            .map_err(|code| code.to_string())?
            .ok_or("invalid handshake".to_string())?;
        let hello: Value =
            serde_json::from_str(&hello_line).map_err(|_| "invalid handshake".to_string())?;
        if hello.get("v").and_then(Value::as_u64) != Some(PROTOCOL_VERSION as u64)
            || hello.get("token").and_then(Value::as_str) != Some(self.token.as_str())
        {
            let _ = write.write_all(b"{\"v\":1,\"ok\":false}\n").await;
            return Err("pairing rejected".to_string());
        }
        write
            .write_all(format!("{{\"v\":{PROTOCOL_VERSION},\"ok\":true}}\n").as_bytes())
            .await
            .map_err(|error| error.to_string())?;

        loop {
            let line = match read_bounded_line(&mut reader).await {
                Ok(Some(line)) => line,
                Ok(None) => return Ok(()),
                Err(code) => {
                    let response = error_line("", code);
                    write
                        .write_all(format!("{response}\n").as_bytes())
                        .await
                        .map_err(|error| error.to_string())?;
                    return Err(code.to_string());
                }
            };
            let response = self.handle_line(&line).await;
            write
                .write_all(format!("{response}\n").as_bytes())
                .await
                .map_err(|error| error.to_string())?;
        }
    }
}

/// Reads one bounded bridge line, refusing an oversized or unterminated frame during the read.
async fn read_bounded_line<R>(reader: &mut R) -> Result<Option<String>, &'static str>
where
    R: AsyncBufRead + Unpin,
{
    // A full limit with no terminator is already invalid, so refuse it without waiting for more bytes.
    let mut line: Vec<u8> = Vec::new();
    loop {
        let buffer = reader.fill_buf().await.map_err(|_| "read-failed")?;
        if buffer.is_empty() {
            return if line.is_empty() {
                Ok(None)
            } else {
                Err("invalid-message")
            };
        }
        let room = MAX_LINE_BYTES + 1 - line.len();
        let (taken, complete) = match buffer.iter().position(|byte| *byte == b'\n') {
            Some(index) if index + 1 > room => return Err("payload-too-large"),
            Some(index) => (index + 1, true),
            None => (buffer.len().min(room), false),
        };
        line.extend_from_slice(&buffer[..taken]);
        reader.consume(taken);
        if complete {
            line.pop();
            return String::from_utf8(line)
                .map(Some)
                .map_err(|_| "invalid-message");
        }
        if taken == room {
            return Err("payload-too-large");
        }
    }
}

fn error_line(id: &str, code: &str) -> String {
    serde_json::json!({
        "v": PROTOCOL_VERSION,
        "id": id,
        "ok": false,
        "error": code,
    })
    .to_string()
}

fn discovery_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let root = std::env::var_os("LOCALAPPDATA")?;
        return Some(PathBuf::from(root).join("TouchAI").join("bridge.json"));
    }
    #[cfg(unix)]
    {
        if let Some(root) = std::env::var_os("XDG_RUNTIME_DIR") {
            return Some(PathBuf::from(root).join("touchai").join("bridge.json"));
        }
        let home = std::env::var_os("HOME")?;
        return Some(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("TouchAI")
                .join("bridge.json"),
        );
    }
    #[cfg(not(any(windows, unix)))]
    None
}

fn endpoint_name() -> Result<String, String> {
    #[cfg(windows)]
    {
        return Ok(format!(
            "\\\\.\\pipe\\touchai-knowledge-{}",
            uuid::Uuid::new_v4().simple()
        ));
    }
    #[cfg(unix)]
    {
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .or_else(|| Some(std::env::temp_dir()))
            .ok_or_else(|| "no runtime directory".to_string())?;
        return Ok(base
            .join(format!(
                "touchai-knowledge-{}.sock",
                uuid::Uuid::new_v4().simple()
            ))
            .to_string_lossy()
            .to_string());
    }
    #[cfg(not(any(windows, unix)))]
    Err("knowledge bridge is unsupported on this platform".to_string())
}

fn write_discovery(endpoint: &str, token: &str) -> Result<(), String> {
    let path = discovery_path().ok_or_else(|| "no discovery directory".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let value = serde_json::json!({
        "v": PROTOCOL_VERSION,
        "endpoint": endpoint,
        "token": token,
    });
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .mode(0o600)
            .open(&path)
            .map_err(|error| error.to_string())?;
        file.write_all(value.to_string().as_bytes())
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(&path, value.to_string()).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_line() -> String {
        serde_json::json!({
            "v": 1,
            "id": "request-1",
            "method": "capture",
            "payload": { "object_key": "topic:1" }
        })
        .to_string()
    }

    #[test]
    fn accepts_one_versioned_capture_envelope() {
        let envelope = KnowledgeBridgeRuntime::valid_envelope(&valid_line()).expect("valid");
        assert_eq!(envelope.id, "request-1");
        assert_eq!(envelope.method, "capture");
    }

    #[test]
    fn rejects_wrong_version_method_id_or_payload() {
        for value in [
            serde_json::json!({"v":2,"id":"a","method":"capture","payload":{}}),
            serde_json::json!({"v":1,"id":"a","method":"delete","payload":{}}),
            serde_json::json!({"v":1,"id":"","method":"capture","payload":{}}),
            serde_json::json!({"v":1,"id":"a","method":"capture","payload":[]}),
        ] {
            assert!(KnowledgeBridgeRuntime::valid_envelope(&value.to_string()).is_err());
        }
    }

    #[test]
    fn rejects_an_oversized_payload() {
        let value = serde_json::json!({
            "v": 1,
            "id": "a",
            "method": "capture",
            "payload": { "body": "x".repeat(MAX_PAYLOAD_BYTES) }
        });
        assert_eq!(
            KnowledgeBridgeRuntime::valid_envelope(&value.to_string()),
            Err("payload-too-large")
        );
    }

    #[test]
    fn error_line_keeps_the_request_id() {
        let value: Value = serde_json::from_str(&error_line("a", "bridge-timeout")).expect("json");
        assert_eq!(value["id"], "a");
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"], "bridge-timeout");
    }

    #[tokio::test]
    async fn bounded_line_reads_a_frame_that_ends_exactly_at_the_limit() {
        let mut bytes = vec![b'a'; MAX_LINE_BYTES];
        bytes.push(b'\n');
        let mut reader = std::io::Cursor::new(bytes);
        assert_eq!(
            read_bounded_line(&mut reader)
                .await
                .expect("a line at the limit is complete")
                .expect("a frame")
                .len(),
            MAX_LINE_BYTES
        );
    }

    #[tokio::test]
    async fn bounded_line_refuses_an_oversized_frame_instead_of_buffering_the_stream() {
        let mut bytes = vec![b'a'; MAX_LINE_BYTES + 4 * 1024 * 1024];
        bytes.push(b'b');
        let mut reader = std::io::Cursor::new(bytes);
        assert_eq!(
            read_bounded_line(&mut reader)
                .await
                .expect_err("an unterminated oversized line must be refused"),
            "payload-too-large"
        );
        assert_eq!(
            reader.position() as usize,
            MAX_LINE_BYTES + 1,
            "the refusal must come at the limit, not after the stream is drained"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn bounded_line_refuses_a_full_limit_without_waiting_for_more_bytes() {
        let (bridge, mut peer) = tokio::io::duplex(MAX_LINE_BYTES + 64);
        let writer = tokio::spawn(async move {
            peer.write_all(&vec![b'a'; MAX_LINE_BYTES + 1])
                .await
                .expect("a full limit fits the pipe");
            peer.flush().await.expect("flush the full limit");
            // Held open on purpose: the refusal may not depend on the peer closing.
            tokio::time::sleep(Duration::from_secs(30)).await;
            peer
        });
        let mut reader = BufReader::new(bridge);
        let refused =
            tokio::time::timeout(Duration::from_millis(200), read_bounded_line(&mut reader))
                .await
                .expect("the helper must refuse the limit itself, not wait for a deadline");
        assert_eq!(
            refused.expect_err("a full limit cannot become a valid line"),
            "payload-too-large"
        );
        writer.abort();
    }

    #[tokio::test]
    async fn bounded_line_refuses_a_truncated_frame_and_bytes_that_are_not_utf8() {
        let mut truncated = std::io::Cursor::new(br#"{"v":1"#.to_vec());
        assert_eq!(
            read_bounded_line(&mut truncated)
                .await
                .expect_err("a line needs its terminator"),
            "invalid-message"
        );

        let mut not_utf8 = std::io::Cursor::new(vec![0xff_u8, 0xfe, b'\n']);
        assert_eq!(
            read_bounded_line(&mut not_utf8)
                .await
                .expect_err("a line must be utf8"),
            "invalid-message"
        );
    }

    #[tokio::test]
    async fn bounded_line_reports_no_bytes_as_end_of_input() {
        let mut empty = std::io::Cursor::new(Vec::<u8>::new());
        assert_eq!(
            read_bounded_line(&mut empty).await.expect("clean close"),
            None
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn bounded_line_joins_a_frame_that_arrives_in_pieces() {
        let (bridge, mut peer) = tokio::io::duplex(64);
        let writer = tokio::spawn(async move {
            for piece in [b"ab".as_slice(), b"cd".as_slice(), b"\n".as_slice()] {
                peer.write_all(piece).await.expect("write piece");
                peer.flush().await.expect("flush piece");
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        });
        let mut reader = BufReader::new(bridge);
        assert_eq!(
            read_bounded_line(&mut reader)
                .await
                .expect("a slow frame still completes")
                .expect("a frame")
                .as_str(),
            "abcd"
        );
        writer.await.expect("writer task");
    }
}
