// Copyright (c) 2026. 千诚. Licensed under GPL v3

//! Native Messaging host for the TouchAI browser extension.
//!
//! The browser starts this process and speaks length-prefixed JSON over stdin/stdout.
//! The process forwards each envelope to one already-running TouchAI bridge endpoint
//! (a named pipe on Windows, a Unix socket elsewhere) and writes the response back.
//! It never opens the database, starts the desktop app, or contacts a website.

use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;

const PROTOCOL_VERSION: u8 = 1;
const MAX_FRAME_BYTES: usize = 1024 * 1024;
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(5);

trait Duplex: Read + Write + Send {
    fn try_clone_box(&self) -> io::Result<Box<dyn Duplex>>;
}

impl Duplex for fs::File {
    fn try_clone_box(&self) -> io::Result<Box<dyn Duplex>> {
        Ok(Box::new(self.try_clone()?))
    }
}

#[cfg(unix)]
impl Duplex for std::os::unix::net::UnixStream {
    fn try_clone_box(&self) -> io::Result<Box<dyn Duplex>> {
        Ok(Box::new(self.try_clone()?))
    }
}

fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut length = [0_u8; 4];
    match reader.read_exact(&mut length) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error),
    }

    let size = u32::from_le_bytes(length) as usize;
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

    writer.write_all(&(payload.len() as u32).to_le_bytes())?;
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

fn request_identity(payload: &[u8]) -> Result<(String, Vec<u8>), &'static str> {
    let value: serde_json::Value = serde_json::from_slice(payload).map_err(|_| "invalid-json")?;
    let object = value.as_object().ok_or("invalid-envelope")?;
    let version = object.get("v").and_then(|value| value.as_u64());
    let id = object.get("id").and_then(|value| value.as_str());
    let method = object.get("method").and_then(|value| value.as_str());
    if version != Some(PROTOCOL_VERSION as u64) || method != Some("capture") {
        return Err("unsupported-envelope");
    }
    let id = id
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .ok_or("invalid-id")?;
    Ok((id.to_string(), payload.to_vec()))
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

fn handshake(stream: &mut BufReader<Box<dyn Duplex>>, token: &str) -> io::Result<()> {
    let hello = serde_json::json!({ "v": PROTOCOL_VERSION, "token": token });
    writeln!(stream.get_mut(), "{hello}")?;
    stream.get_mut().flush()?;

    let mut line = String::new();
    stream.read_line(&mut line)?;
    let value: serde_json::Value = serde_json::from_str(&line)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "bad handshake"))?;
    if value.get("v").and_then(|value| value.as_u64()) != Some(PROTOCOL_VERSION as u64)
        || value.get("ok").and_then(|value| value.as_bool()) != Some(true)
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "bridge rejected the pairing token",
        ));
    }
    Ok(())
}

fn forward(stream: BufReader<Box<dyn Duplex>>) -> io::Result<()> {
    let (sender, receiver) = mpsc::channel::<io::Result<String>>();
    let (read_request, read_requests) = mpsc::channel::<()>();
    let mut writer = stream;
    let mut reader = BufReader::new(writer.get_mut().try_clone_box()?);
    std::thread::spawn(move || {
        // Cloned Windows synchronous pipe handles serialize I/O. An idle read must
        // not block the next request's write on the same underlying file object.
        while read_requests.recv().is_ok() {
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) => {
                    let _ = sender.send(Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "bridge closed",
                    )));
                    return;
                }
                Ok(_) => {
                    if sender.send(Ok(line)).is_err() {
                        return;
                    }
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                    return;
                }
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
                let id = serde_json::from_slice::<serde_json::Value>(&payload)
                    .ok()
                    .and_then(|value| {
                        value
                            .get("id")
                            .and_then(|id| id.as_str())
                            .map(str::to_string)
                    })
                    .unwrap_or_default();
                write_frame(&mut output, &error_response(&id, code))?;
                continue;
            }
        };

        writeln!(writer.get_mut(), "{}", String::from_utf8_lossy(&request))?;
        writer.get_mut().flush()?;
        read_request
            .send(())
            .map_err(|_| io::Error::new(io::ErrorKind::BrokenPipe, "bridge reader closed"))?;

        let response = match receiver.recv_timeout(RESPONSE_TIMEOUT) {
            Ok(Ok(line)) => line.trim().to_string(),
            Ok(Err(_)) => {
                write_frame(&mut output, &error_response(&id, "bridge-closed"))?;
                return Ok(());
            }
            Err(_) => {
                write_frame(&mut output, &error_response(&id, "bridge-timeout"))?;
                return Ok(());
            }
        };

        write_frame(&mut output, response.as_bytes())?;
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
    let mut stream = match connect(&config.endpoint) {
        Ok(stream) => BufReader::new(stream),
        Err(_) => {
            let mut output = io::stdout();
            write_frame(&mut output, &error_response("", "bridge-unavailable"))?;
            return Ok(());
        }
    };
    if handshake(&mut stream, &config.token).is_err() {
        let mut output = io::stdout();
        write_frame(&mut output, &error_response("", "pairing-rejected"))?;
        return Ok(());
    }
    forward(stream)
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

    #[test]
    fn read_frame_returns_payload_and_eof() {
        let bytes = br#"{"v":1,"id":"a","method":"capture","payload":{}}"#;
        let mut framed = Vec::new();
        write_frame(&mut framed, bytes).expect("write");
        let mut reader = Cursor::new(framed);
        assert_eq!(read_frame(&mut reader).expect("read"), Some(bytes.to_vec()));
        assert_eq!(read_frame(&mut reader).expect("eof"), None);
    }

    #[test]
    fn read_frame_rejects_zero_and_oversized_lengths() {
        for length in [0_u32, (MAX_FRAME_BYTES as u32) + 1] {
            let mut reader = Cursor::new(length.to_le_bytes().to_vec());
            assert_eq!(
                read_frame(&mut reader).expect_err("size rejected").kind(),
                io::ErrorKind::InvalidData
            );
        }
    }

    #[test]
    fn read_frame_rejects_truncated_payload() {
        let mut bytes = 8_u32.to_le_bytes().to_vec();
        bytes.extend_from_slice(b"{}");
        let mut reader = Cursor::new(bytes);
        assert!(read_frame(&mut reader).is_err());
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
    fn error_response_keeps_the_request_id_and_code() {
        let value: serde_json::Value =
            serde_json::from_slice(&error_response("a", "bridge-timeout")).expect("json");
        assert_eq!(value["v"], 1);
        assert_eq!(value["id"], "a");
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"], "bridge-timeout");
    }
}
