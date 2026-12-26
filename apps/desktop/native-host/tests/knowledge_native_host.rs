// Copyright (c) 2026. 千诚. Licensed under GPL v3.

#![cfg(windows)]

use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

const MAX_PAYLOAD_BYTES: usize = 512 * 1024;
const BRIDGE_TIMEOUT: Duration = Duration::from_secs(5);
static NEXT_PIPE_ID: AtomicU64 = AtomicU64::new(0);

fn start_host() -> (Child, NamedPipeServer) {
    start_host_with_pipe_buffer(0)
}

fn start_host_with_pipe_buffer(buffer: u32) -> (Child, NamedPipeServer) {
    let pipe_id = NEXT_PIPE_ID.fetch_add(1, Ordering::Relaxed);
    let endpoint = format!(
        "\\\\.\\pipe\\touchai-host-test-{}-{pipe_id}",
        std::process::id()
    );
    let mut options = ServerOptions::new();
    options
        .first_pipe_instance(true)
        .reject_remote_clients(true);
    if buffer > 0 {
        options.out_buffer_size(buffer);
        options.in_buffer_size(buffer);
    }
    let server = options.create(&endpoint).unwrap();
    let child = Command::new(env!("CARGO_BIN_EXE_touchai-native-host"))
        .env("TOUCHAI_BRIDGE_ENDPOINT", endpoint)
        .env("TOUCHAI_BRIDGE_TOKEN", "isolated-test-pairing")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    (child, server)
}

async fn pair(server: NamedPipeServer) -> BufReader<NamedPipeServer> {
    tokio::time::timeout(Duration::from_secs(3), server.connect())
        .await
        .unwrap()
        .unwrap();
    let mut bridge = BufReader::new(server);
    let mut hello = String::new();
    tokio::time::timeout(BRIDGE_TIMEOUT, bridge.read_line(&mut hello))
        .await
        .expect("the host must ask for pairing")
        .unwrap();
    let hello: Value = serde_json::from_str(&hello).unwrap();
    assert_eq!(hello["token"], "isolated-test-pairing");
    bridge
        .get_mut()
        .write_all(b"{\"v\":1,\"ok\":true}\n")
        .await
        .unwrap();
    bridge
}

async fn send_frame(input: &mut ChildStdin, payload: &str) {
    input
        .write_all(&(payload.len() as u32).to_ne_bytes())
        .await
        .unwrap();
    input.write_all(payload.as_bytes()).await.unwrap();
    input.flush().await.unwrap();
}

async fn capture(input: &mut ChildStdin, id: &str) {
    send_frame(
        input,
        &json!({"v":1,"id":id,"method":"capture","payload":{}}).to_string(),
    )
    .await;
}

async fn status(input: &mut ChildStdin, id: &str) {
    send_frame(input, &json!({"v":1,"id":id,"method":"status"}).to_string()).await;
}

async fn receipt(output: &mut ChildStdout, seconds: u64) -> Value {
    tokio::time::timeout(Duration::from_secs(seconds), async {
        // Native Messaging lengths are native byte order, and tokio's read_u32 is big-endian.
        let mut header = [0_u8; 4];
        output.read_exact(&mut header).await.unwrap();
        let length = u32::from_ne_bytes(header);
        assert!(length > 0 && length < 1024 * 1024);
        let mut payload = vec![0; length as usize];
        output.read_exact(&mut payload).await.unwrap();
        serde_json::from_slice(&payload).unwrap()
    })
    .await
    .expect("user must receive a bounded response")
}

async fn exits_cleanly(child: &mut Child) {
    assert!(tokio::time::timeout(Duration::from_secs(5), child.wait())
        .await
        .unwrap()
        .unwrap()
        .success());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_checks_pairing_without_forwarding_a_knowledge_save() {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let desktop = tokio::spawn(async move {
        let mut bridge = pair(server).await;
        let mut request = String::new();
        let forwarded =
            tokio::time::timeout(Duration::from_millis(500), bridge.read_line(&mut request)).await;
        assert!(
            !matches!(forwarded, Ok(Ok(read)) if read > 0),
            "a pairing check must not forward a knowledge request: {request}"
        );
    });

    status(&mut input, "status-check").await;
    let response = receipt(&mut output, 3).await;
    assert_eq!(response["v"], 1);
    assert_eq!(response["id"], "status-check");
    assert_eq!(response["ok"], true);
    assert!(response.get("itemId").is_none());

    drop(input);
    exits_cleanly(&mut child).await;
    desktop.await.unwrap();
}

async fn read_request(bridge: &mut BufReader<NamedPipeServer>) -> Value {
    let mut request = String::new();
    tokio::time::timeout(BRIDGE_TIMEOUT, bridge.read_line(&mut request))
        .await
        .expect("the desktop must receive the forwarded request")
        .unwrap();
    serde_json::from_str(request.trim_end()).unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_saves_twice_in_one_browser_session_and_receives_both_confirmations() {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let desktop = tokio::spawn(async move {
        let mut bridge = pair(server).await;
        for _ in 0..2 {
            let request = read_request(&mut bridge).await;
            let response = json!({"v":1,"id":request["id"],"ok":true,"itemId":"saved-item","alreadySaved":false});
            bridge
                .get_mut()
                .write_all(format!("{response}\n").as_bytes())
                .await
                .unwrap();
        }
    });

    for id in ["first-save", "second-save"] {
        capture(&mut input, id).await;
        let response = receipt(&mut output, 3).await;
        assert_eq!(response["id"], id);
        assert_eq!(response["ok"], true);
        assert_eq!(response["itemId"], "saved-item");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    drop(input);
    exits_cleanly(&mut child).await;
    desktop.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_saves_a_pretty_request_that_the_desktop_must_read_as_one_complete_line() {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let desktop = tokio::spawn(async move {
        let mut bridge = pair(server).await;
        let request = read_request(&mut bridge).await;
        assert_eq!(request["id"], "pretty-save");
        assert_eq!(request["payload"]["text"], "第一行\n第二行");
        bridge
            .get_mut()
            .write_all(b"{\"v\":1,\"id\":\"pretty-save\",\"ok\":true,\"itemId\":\"kept\",\"alreadySaved\":false}\n")
            .await
            .unwrap();
    });
    send_frame(
        &mut input,
        "{\n  \"v\": 1,\n  \"id\": \"pretty-save\",\n  \"method\": \"capture\",\n  \
         \"payload\": {\"text\": \"第一行\\n第二行\", \"title\": \"知 识\"}\n}",
    )
    .await;
    let response = receipt(&mut output, 3).await;
    assert_eq!(response["ok"], true);
    assert_eq!(response["itemId"], "kept");
    drop(input);
    exits_cleanly(&mut child).await;
    desktop.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_gets_no_saved_report_from_a_reply_about_another_request() {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let desktop = tokio::spawn(async move {
        let mut bridge = pair(server).await;
        let _request = read_request(&mut bridge).await;
        bridge
            .get_mut()
            .write_all(b"{\"v\":1,\"id\":\"another-tab\",\"ok\":true,\"itemId\":\"someone-elses-save\",\"alreadySaved\":false}\n")
            .await
            .unwrap();
    });
    capture(&mut input, "my-save").await;
    let response = receipt(&mut output, 3).await;
    assert_eq!(response["id"], "my-save");
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"], "bridge-invalid-response");
    drop(input);
    exits_cleanly(&mut child).await;
    desktop.await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_gets_a_visible_failure_when_the_desktop_accepts_the_pipe_but_never_pairs() {
    let (mut child, server) = start_host();
    let mut output = child.stdout.take().unwrap();
    let mut bridge = BufReader::new(server);
    tokio::time::timeout(Duration::from_secs(3), bridge.get_mut().connect())
        .await
        .unwrap()
        .unwrap();
    let response = receipt(&mut output, 5).await;
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"], "bridge-timeout");
    exits_cleanly(&mut child).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_gets_a_visible_failure_when_a_full_request_never_finishes_reaching_the_desktop() {
    let (mut child, server) = start_host_with_pipe_buffer(4096);
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    // Paired and then deliberately unread, so the small pipe buffer must stall the write.
    let bridge = pair(server).await;
    let payload = json!({
        "v": 1, "id": "stalled-write", "method": "capture",
        "payload": { "body": "x".repeat(MAX_PAYLOAD_BYTES - 11) },
    })
    .to_string();
    send_frame(&mut input, &payload).await;
    let response = receipt(&mut output, 7).await;
    assert_eq!(response["id"], "stalled-write");
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"], "bridge-timeout");
    exits_cleanly(&mut child).await;
    drop(bridge);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_gets_an_unconfirmed_receipt_when_the_desktop_stops_responding_and_the_stale_session_closes(
) {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let mut bridge = pair(server).await;
    capture(&mut input, "unconfirmed-save").await;
    let response = receipt(&mut output, 7).await;
    assert_eq!(response["id"], "unconfirmed-save");
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"], "bridge-timeout");
    assert!(tokio::time::timeout(Duration::from_secs(2), child.wait())
        .await
        .unwrap()
        .unwrap()
        .success());
    assert_eq!(read_request(&mut bridge).await["id"], "unconfirmed-save");
}
