// Copyright (c) 2026. 千诚. Licensed under GPL v3

//! Native Messaging host: the browser's framed JSON bridged as one line to a running TouchAI endpoint.

use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

const PROTOCOL_VERSION: u8 = 1;
const MAX_FRAME_BYTES: usize = 1024 * 1024;
const MAX_LINE_BYTES: usize = 1024 * 1024;
const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
const MAX_ID_BYTES: usize = 128;
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(5);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);

trait Duplex: Read + Write + Send {}

impl Duplex for fs::File {}

#[cfg(unix)]
impl Duplex for std::os::unix::net::UnixStream {}

fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    // A clean close between messages is the only end of input; a header may not be half-read.
    let mut first = [0_u8; 1];
    loop {
        match reader.read(&mut first) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(ref error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        }
    }
    let mut length = [0_u8; 4];
    length[0] = first[0];
    reader.read_exact(&mut length[1..])?;

    let size = u32::from_ne_bytes(length) as usize;
    if size == 0 || size > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "native message size is outside the allowed range",
        ));
    }

    let mut payload = vec![0_u8; size];
    reader.read_exact(&mut payload)?;
    Ok(Some(payload))
}

fn write_frame<W: Write>(writer: &mut W, payload: &[u8]) -> io::Result<()> {
    if payload.is_empty() || payload.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "native response size is outside the allowed range",
        ));
    }

    writer.write_all(&(payload.len() as u32).to_ne_bytes())?;
    writer.write_all(payload)?;
    writer.flush()
}

fn error_response(id: &str, code: &str) -> Vec<u8> {
    serde_json::json!({
        "v": PROTOCOL_VERSION,
        "id": id,
        "ok": false,
        "error": code,
    })
    .to_string()
    .into_bytes()
}

fn request_identity(payload: &[u8]) -> Result<(String, Option<Vec<u8>>), &'static str> {
    let value: serde_json::Value = serde_json::from_slice(payload).map_err(|_| "invalid-json")?;
    let object = value.as_object().ok_or("invalid-envelope")?;
    let version = object.get("v").and_then(|value| value.as_u64());
    let id = object.get("id").and_then(|value| value.as_str());
    let method = object.get("method").and_then(|value| value.as_str());
    if version != Some(PROTOCOL_VERSION as u64) {
        return Err("unsupported-envelope");
    }
    let id = id
        .filter(|value| !value.is_empty() && value.len() <= MAX_ID_BYTES)
        .ok_or("invalid-id")?;
    if method == Some("status") {
        if object.contains_key("payload") {
            return Err("invalid-payload");
        }
        return Ok((id.to_string(), None));
    }
    if method != Some("capture") {
        return Err("unsupported-envelope");
    }
    object
        .get("payload")
        .and_then(|value| value.as_object())
        .ok_or("invalid-payload")?;
    // The bridge is a line protocol, so only the compacted envelope may reach it.
    let request = serde_json::to_vec(&value).map_err(|_| "invalid-json")?;
    let size = object
        .get("payload")
        .and_then(|value| serde_json::to_vec(value).ok())
        .map_or(usize::MAX, |body| body.len());
    if size > MAX_PAYLOAD_BYTES {
        return Err("payload-too-large");
    }
    Ok((id.to_string(), Some(request)))
}

fn status_response(id: &str) -> Vec<u8> {
    serde_json::json!({
        "v": PROTOCOL_VERSION,
        "id": id,
        "ok": true,
    })
    .to_string()
    .into_bytes()
}

fn receipt_id(payload: &[u8]) -> String {
    serde_json::from_slice::<serde_json::Value>(payload)
        .ok()
        .and_then(|value| {
            value
                .get("id")
                .and_then(|id| id.as_str())
                .filter(|id| !id.is_empty() && id.len() <= MAX_ID_BYTES)
                .map(str::to_string)
        })
        .unwrap_or_default()
}

fn read_bounded_line<B: BufRead>(reader: &mut B) -> io::Result<Option<String>> {
    // A full limit with no terminator is already invalid, so refuse it without waiting for more bytes.
    let mut line: Vec<u8> = Vec::new();
    loop {
        let buffer = reader.fill_buf()?;
        if buffer.is_empty() {
            return if line.is_empty() {
                Ok(None)
            } else {
                Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "bridge line ended without its terminator",
                ))
            };
        }
        let room = MAX_LINE_BYTES + 1 - line.len();
        let (taken, complete) = match buffer.iter().position(|byte| *byte == b'\n') {
            Some(index) if index + 1 > room => return Err(too_large()),
            Some(index) => (index + 1, true),
            None => (buffer.len().min(room), false),
        };
        line.extend_from_slice(&buffer[..taken]);
        reader.consume(taken);
        if complete {
            line.pop();
            return String::from_utf8(line).map(Some).map_err(|_| {
                io::Error::new(io::ErrorKind::InvalidData, "bridge line is not utf8")
            });
        }
        if taken == room {
            return Err(too_large());
        }
    }
}

fn too_large() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "bridge line is larger than the allowed limit",
    )
}

fn validate_response(expected_id: &str, line: &str) -> Result<Vec<u8>, &'static str> {
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|_| "bridge-invalid-response")?;
    let object = value.as_object().ok_or("bridge-invalid-response")?;
    let agrees = object.get("v").and_then(|value| value.as_u64()) == Some(PROTOCOL_VERSION as u64)
        && object.get("id").and_then(|value| value.as_str()) == Some(expected_id);
    let complete = match object.get("ok").and_then(|value| value.as_bool()) {
        Some(true) => {
            object
                .get("itemId")
                .and_then(|value| value.as_str())
                .is_some_and(|item_id| !item_id.is_empty())
                && object
                    .get("alreadySaved")
                    .and_then(|value| value.as_bool())
                    .is_some()
        }
        Some(false) => object
            .get("error")
            .and_then(|value| value.as_str())
            .is_some_and(|error| !error.is_empty()),
        None => false,
    };
    if !agrees || !complete {
        return Err("bridge-invalid-response");
    }
    serde_json::to_vec(&value).map_err(|_| "bridge-invalid-response")
}

struct BridgeConfig {
    endpoint: String,
    token: String,
}

fn config_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let root = env::var_os("LOCALAPPDATA")?;
        return Some(PathBuf::from(root).join("TouchAI").join("bridge.json"));
    }
    #[cfg(unix)]
    {
        if let Some(root) = env::var_os("XDG_RUNTIME_DIR") {
            return Some(PathBuf::from(root).join("touchai").join("bridge.json"));
        }
        let home = env::var_os("HOME")?;
        Some(
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("TouchAI")
                .join("bridge.json"),
        )
    }
}

fn read_config() -> Result<BridgeConfig, &'static str> {
    if let (Ok(endpoint), Ok(token)) = (
        env::var("TOUCHAI_BRIDGE_ENDPOINT"),
        env::var("TOUCHAI_BRIDGE_TOKEN"),
    ) {
        if !endpoint.is_empty() && !token.is_empty() {
            return Ok(BridgeConfig { endpoint, token });
        }
    }

    let path = config_path().ok_or("bridge-config-missing")?;
    let text = fs::read_to_string(path).map_err(|_| "bridge-config-missing")?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "bridge-config-invalid")?;
    let endpoint = value
        .get("endpoint")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or("bridge-config-invalid")?;
    let token = value
        .get("token")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or("bridge-config-invalid")?;
    Ok(BridgeConfig {
        endpoint: endpoint.to_string(),
        token: token.to_string(),
    })
}

#[cfg(windows)]
fn connect(endpoint: &str) -> io::Result<Box<dyn Duplex>> {
    Ok(Box::new(
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(endpoint)?,
    ))
}

#[cfg(unix)]
fn connect(endpoint: &str) -> io::Result<Box<dyn Duplex>> {
    Ok(Box::new(std::os::unix::net::UnixStream::connect(endpoint)?))
}

fn handshake(
    token: String,
    stream: Box<dyn Duplex>,
) -> Result<BufReader<Box<dyn Duplex>>, &'static str> {
    let mut reader = BufReader::new(stream);
    let hello = serde_json::json!({ "v": PROTOCOL_VERSION, "token": token });
    writeln!(reader.get_mut(), "{hello}")
        .and_then(|_| reader.get_mut().flush())
        .map_err(|_| "bridge-unavailable")?;
    match read_bounded_line(&mut reader) {
        Ok(Some(line)) => {
            let value: serde_json::Value =
                serde_json::from_str(&line).map_err(|_| "bridge-invalid-response")?;
            if value.get("v").and_then(|value| value.as_u64()) == Some(PROTOCOL_VERSION as u64)
                && value.get("ok").and_then(|value| value.as_bool()) == Some(true)
            {
                Ok(reader)
            } else {
                Err("pairing-rejected")
            }
        }
        Ok(None) => Err("bridge-closed"),
        Err(error) if error.kind() == io::ErrorKind::InvalidData => Err("bridge-invalid-response"),
        Err(_) => Err("bridge-closed"),
    }
}

fn pair(stream: Box<dyn Duplex>, token: &str) -> Result<BufReader<Box<dyn Duplex>>, &'static str> {
    // An endpoint can accept the connection and never answer, so pairing has its own deadline.
    let (sender, receiver) = mpsc::channel();
    let token = token.to_string();
    std::thread::spawn(move || {
        let _ = sender.send(handshake(token, stream));
    });
    receiver
        .recv_timeout(HANDSHAKE_TIMEOUT)
        .map_err(|_| "bridge-timeout")?
}

fn exchange(bridge: &mut BufReader<Box<dyn Duplex>>, request: &[u8]) -> io::Result<Option<String>> {
    writeln!(bridge.get_mut(), "{}", String::from_utf8_lossy(request))?;
    bridge.get_mut().flush()?;
    read_bounded_line(bridge)
}

fn forward(bridge: BufReader<Box<dyn Duplex>>) -> io::Result<()> {
    // One worker owns the bridge, so the caller's deadline covers a stalled write as well as a stalled reply.
    let (sender, receiver) = mpsc::channel::<io::Result<Option<String>>>();
    let (requests, queue) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut bridge = bridge;
        while let Ok(request) = queue.recv() {
            if sender.send(exchange(&mut bridge, &request)).is_err() {
                return;
            }
        }
    });

    let stdin = io::stdin();
    let mut input = stdin.lock();
    let mut output = io::stdout();
    while let Some(payload) = read_frame(&mut input)? {
        let (id, request) = match request_identity(&payload) {
            Ok(identity) => identity,
            Err(code) => {
                write_frame(&mut output, &error_response(&receipt_id(&payload), code))?;
                continue;
            }
        };

        let Some(request) = request else {
            write_frame(&mut output, &status_response(&id))?;
            continue;
        };

        if requests.send(request).is_err() {
            write_frame(&mut output, &error_response(&id, "bridge-closed"))?;
            return Ok(());
        }
        let response = match receiver.recv_timeout(RESPONSE_TIMEOUT) {
            Ok(Ok(Some(line))) => line,
            Ok(Ok(None)) => {
                write_frame(&mut output, &error_response(&id, "bridge-closed"))?;
                return Ok(());
            }
            Ok(Err(error)) => {
                let code = match error.kind() {
                    io::ErrorKind::InvalidData => "bridge-invalid-response",
                    io::ErrorKind::UnexpectedEof | io::ErrorKind::BrokenPipe => "bridge-closed",
                    _ => "bridge-error",
                };
                write_frame(&mut output, &error_response(&id, code))?;
                return Ok(());
            }
            Err(_) => {
                let _ = write_frame(&mut output, &error_response(&id, "bridge-timeout"));
                return Ok(());
            }
        };

        let receipt = match validate_response(&id, &response) {
            Ok(receipt) => receipt,
            Err(code) => {
                let _ = write_frame(&mut output, &error_response(&id, code));
                return Ok(());
            }
        };
        write_frame(&mut output, &receipt)?;
    }
    Ok(())
}

fn run() -> io::Result<()> {
    let config = match read_config() {
        Ok(config) => config,
        Err(code) => {
            let mut output = io::stdout();
            write_frame(&mut output, &error_response("", code))?;
            return Ok(());
        }
    };
    let stream = match connect(&config.endpoint) {
        Ok(stream) => stream,
        Err(_) => {
            let mut output = io::stdout();
            write_frame(&mut output, &error_response("", "bridge-unavailable"))?;
            return Ok(());
        }
    };
    let bridge = match pair(stream, &config.token) {
        Ok(bridge) => bridge,
        Err(code) => {
            let mut output = io::stdout();
            write_frame(&mut output, &error_response("", code))?;
            return Ok(());
        }
    };
    forward(bridge)
}

fn main() {
    if let Err(error) = run() {
        let mut output = io::stdout();
        let code = if error.kind() == io::ErrorKind::InvalidData {
            "invalid-message"
        } else {
            "bridge-error"
        };
        let _ = write_frame(&mut output, &error_response("", code));
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn native_frame(payload: &[u8]) -> Vec<u8> {
        let mut bytes = (payload.len() as u32).to_ne_bytes().to_vec();
        bytes.extend_from_slice(payload);
        bytes
    }

    #[test]
    fn read_frame_returns_payload_and_eof() {
        let bytes = br#"{"v":1,"id":"a","method":"capture","payload":{}}"#;
        let mut reader = Cursor::new(native_frame(bytes));
        assert_eq!(read_frame(&mut reader).expect("read"), Some(bytes.to_vec()));
        assert_eq!(read_frame(&mut reader).expect("eof"), None);
    }

    #[test]
    fn user_gets_a_partial_header_reported_as_truncation_not_end_of_input() {
        for taken in 1..4 {
            let mut bytes = 8_u32.to_ne_bytes().to_vec();
            bytes.truncate(taken);
            let mut reader = Cursor::new(bytes);
            assert_eq!(
                read_frame(&mut reader)
                    .expect_err("a partial header is not a clean close")
                    .kind(),
                io::ErrorKind::UnexpectedEof,
                "{taken} of 4 header bytes must surface as truncation"
            );
        }
    }

    #[test]
    fn read_frame_rejects_zero_and_oversized_lengths() {
        for length in [0_u32, (MAX_FRAME_BYTES as u32) + 1] {
            let mut reader = Cursor::new(length.to_ne_bytes().to_vec());
            assert_eq!(
                read_frame(&mut reader).expect_err("size rejected").kind(),
                io::ErrorKind::InvalidData
            );
        }
    }

    #[test]
    fn read_frame_rejects_truncated_payload() {
        let mut bytes = 8_u32.to_ne_bytes().to_vec();
        bytes.extend_from_slice(b"{}");
        let mut reader = Cursor::new(bytes);
        assert!(read_frame(&mut reader).is_err());
    }

    #[test]
    fn frame_writer_prefixes_the_length_in_native_byte_order() {
        let payload = br#"{"v":1,"id":"a","ok":true}"#;
        let mut bytes = Vec::new();
        write_frame(&mut bytes, payload).expect("a bounded response is written");
        assert_eq!(
            &bytes[..4],
            &(payload.len() as u32).to_ne_bytes(),
            "the browser expects its own native byte order, not a fixed one"
        );
        assert_eq!(&bytes[4..], payload);
    }

    #[test]
    fn request_identity_accepts_only_capture_v1() {
        let valid = br#"{"v":1,"id":"a","method":"capture","payload":{}}"#;
        assert_eq!(request_identity(valid).expect("valid").0, "a".to_string());
        for invalid in [
            br#"{"v":2,"id":"a","method":"capture","payload":{}}"#.as_slice(),
            br#"{"v":1,"id":"a","method":"delete","payload":{}}"#.as_slice(),
            br#"{"v":1,"method":"capture","payload":{}}"#.as_slice(),
            br#"{"v":1,"id":"","method":"capture","payload":{}}"#.as_slice(),
            br#"["not","object"]"#.as_slice(),
        ] {
            assert!(request_identity(invalid).is_err());
        }
    }

    #[test]
    fn user_checks_pairing_without_a_capture_payload() {
        let request = br#"{"v":1,"id":"status-check","method":"status"}"#;
        let (id, forwarded) = request_identity(request).expect("status request is valid");
        assert_eq!(id, "status-check");
        assert!(
            forwarded.is_none(),
            "status must stay inside the native host"
        );

        let response: serde_json::Value =
            serde_json::from_slice(&status_response(&id)).expect("status response");
        assert_eq!(response["v"], PROTOCOL_VERSION);
        assert_eq!(response["id"], id);
        assert_eq!(response["ok"], true);
        assert!(response.get("itemId").is_none());

        let with_payload = br#"{"v":1,"id":"status-check","method":"status","payload":{}}"#;
        assert_eq!(
            request_identity(with_payload).expect_err("payload refused"),
            "invalid-payload"
        );
    }

    #[test]
    fn user_gets_a_pretty_request_forwarded_as_one_bounded_line() {
        let pretty = "{\n  \"v\": 1,\n  \"id\": \"a\",\n  \"method\": \"capture\",\n  \
                      \"payload\": {\"text\": \"line1\\nline2\", \"title\": \"\\u4e2d \\u6587\"}\n}";
        let (id, compact) = request_identity(pretty.as_bytes()).expect("valid");
        assert_eq!(id, "a");
        let compact = compact.expect("capture gets forwarded");
        assert!(
            !compact.contains(&b'\n'),
            "a pretty envelope must not smuggle a raw newline into the line bridge"
        );
        let value: serde_json::Value = serde_json::from_slice(&compact).expect("compact json");
        assert_eq!(value["payload"]["text"], "line1\nline2");
        assert_eq!(value["payload"]["title"], "中 文");
    }

    #[test]
    fn request_identity_requires_payload_to_be_an_object() {
        for envelope in [
            r#"{"v":1,"id":"a","method":"capture","payload":"text"}"#,
            r#"{"v":1,"id":"a","method":"capture","payload":[1]}"#,
            r#"{"v":1,"id":"a","method":"capture","payload":null}"#,
            r#"{"v":1,"id":"a","method":"capture"}"#,
        ] {
            assert_eq!(
                request_identity(envelope.as_bytes()).expect_err("payload must be an object"),
                "invalid-payload"
            );
        }
    }

    #[test]
    fn user_gets_an_oversized_payload_rejected_before_the_bridge() {
        let at_limit = serde_json::json!({
            "v": 1, "id": "a", "method": "capture",
            "payload": { "body": "x".repeat(MAX_PAYLOAD_BYTES - 11) },
        });
        request_identity(&serde_json::to_vec(&at_limit).expect("json"))
            .expect("payload serialized to exactly the limit");

        let over = serde_json::json!({
            "v": 1, "id": "a", "method": "capture",
            "payload": { "body": "x".repeat(MAX_PAYLOAD_BYTES - 10) },
        });
        assert_eq!(
            request_identity(&serde_json::to_vec(&over).expect("json"))
                .expect_err("one byte past the limit"),
            "payload-too-large"
        );
    }

    #[test]
    fn user_gets_an_unsafe_id_never_reflected_back_at_length() {
        let oversized = format!(
            "{{\"v\":1,\"id\":\"{}\",\"method\":\"delete\",\"payload\":{{}}}}",
            "x".repeat(4096)
        );
        assert_eq!(receipt_id(oversized.as_bytes()), "");
        assert_eq!(
            receipt_id(br#"{"v":1,"id":"abc","method":"delete","payload":{}}"#.as_slice()),
            "abc"
        );
        assert_eq!(receipt_id(br#"{"id":{"nested":1}}"#.as_slice()), "");
        assert_eq!(receipt_id(b"not json"), "");
    }

    #[test]
    fn bounded_line_reader_never_grows_past_the_limit() {
        let mut bytes = vec![b'a'; MAX_LINE_BYTES + 1];
        bytes.push(b'b');
        let mut reader = Cursor::new(bytes);
        assert_eq!(
            read_bounded_line(&mut reader)
                .expect_err("an unterminated oversized line must be refused")
                .kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(
            reader.position() as usize,
            MAX_LINE_BYTES + 1,
            "the reader must stop at the limit instead of draining the stream"
        );
    }

    #[test]
    fn bounded_line_reader_refuses_a_full_limit_without_waiting_for_more_bytes() {
        struct Stalled {
            data: Vec<u8>,
            used: usize,
            fills: usize,
        }

        impl Read for Stalled {
            fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::new(
                    io::ErrorKind::Unsupported,
                    "the bounded helper reads through fill_buf",
                ))
            }
        }

        impl BufRead for Stalled {
            fn fill_buf(&mut self) -> io::Result<&[u8]> {
                self.fills += 1;
                assert_eq!(
                    self.fills, 1,
                    "a full limit must be refused before another read"
                );
                Ok(&self.data[self.used..])
            }

            fn consume(&mut self, amount: usize) {
                self.used += amount;
            }
        }

        let mut reader = Stalled {
            data: vec![b'a'; MAX_LINE_BYTES + 1],
            used: 0,
            fills: 0,
        };
        assert_eq!(
            read_bounded_line(&mut reader)
                .expect_err("a full limit cannot become a valid line")
                .kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(reader.used, MAX_LINE_BYTES + 1);
    }

    #[test]
    fn bounded_line_reader_accepts_a_line_at_the_limit() {
        let mut bytes = vec![b'a'; MAX_LINE_BYTES];
        bytes.push(b'\n');
        let mut reader = BufReader::new(Cursor::new(bytes));
        assert_eq!(
            read_bounded_line(&mut reader)
                .expect("at the limit")
                .expect("a complete line")
                .len(),
            MAX_LINE_BYTES
        );
    }

    #[test]
    fn bounded_line_reader_reports_a_line_without_a_newline_as_truncated() {
        let mut reader = BufReader::new(Cursor::new(br#"{"v":1"#.to_vec()));
        assert_eq!(
            read_bounded_line(&mut reader)
                .expect_err("a line needs its terminator")
                .kind(),
            io::ErrorKind::UnexpectedEof
        );
    }

    #[test]
    fn bounded_line_reader_reports_no_bytes_as_end_of_input() {
        let mut reader = BufReader::new(Cursor::new(Vec::<u8>::new()));
        assert_eq!(read_bounded_line(&mut reader).expect("clean close"), None);
    }

    #[test]
    fn bounded_line_reader_rejects_bytes_that_are_not_utf8() {
        let mut bytes = vec![0xff_u8, 0xfe];
        bytes.push(b'\n');
        let mut reader = BufReader::new(Cursor::new(bytes));
        assert_eq!(
            read_bounded_line(&mut reader).expect_err("not utf8").kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn user_gets_no_saved_report_from_a_reply_that_is_not_for_this_request() {
        for reply in [
            r#"{"v":1,"id":"other","ok":true,"itemId":"i","alreadySaved":false}"#,
            r#"{"v":2,"id":"a","ok":true,"itemId":"i","alreadySaved":false}"#,
            r#"{"v":1,"id":"a","ok":true,"alreadySaved":false}"#,
            r#"{"v":1,"id":"a","ok":true,"itemId":"","alreadySaved":false}"#,
            r#"{"v":1,"id":"a","ok":true,"itemId":"i"}"#,
            r#"{"v":1,"id":"a","ok":true,"itemId":"i","alreadySaved":"no"}"#,
            r#"{"v":1,"id":"a","ok":false}"#,
            r#"{"v":1,"id":"a","ok":false,"error":""}"#,
            r#"{"v":1,"id":"a"}"#,
            "not json",
        ] {
            assert_eq!(
                validate_response("a", reply).expect_err("must not read as a receipt"),
                "bridge-invalid-response"
            );
        }
    }

    #[test]
    fn user_gets_a_valid_reply_compacted_without_losing_its_fields() {
        let reply = "{\n  \"v\": 1,\n  \"id\": \"a\",\n  \"ok\": true,\n  \"itemId\": \"i\",\n  \
                     \"alreadySaved\": false\n}";
        let compact = validate_response("a", reply).expect("valid reply");
        assert!(!compact.contains(&b'\n'));
        let value: serde_json::Value = serde_json::from_slice(&compact).expect("json");
        assert_eq!(value["ok"], true);
        assert_eq!(value["itemId"], "i");
        assert_eq!(value["alreadySaved"], false);

        let failure = r#"{"v":1,"id":"a","ok":false,"error":"desktop-unavailable"}"#;
        let value: serde_json::Value =
            serde_json::from_slice(&validate_response("a", failure).expect("valid failure"))
                .expect("json");
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"], "desktop-unavailable");
    }

    #[test]
    fn error_response_keeps_the_request_id_and_code() {
        let value: serde_json::Value =
            serde_json::from_slice(&error_response("a", "bridge-timeout")).expect("json");
        assert_eq!(value["v"], 1);
        assert_eq!(value["id"], "a");
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"], "bridge-timeout");
    }
}
