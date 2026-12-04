// Copyright (c) 2026. 千诚. Licensed under GPL v3.

#![cfg(windows)]

use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

fn start_host() -> (Child, NamedPipeServer) {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let endpoint = format!(
        "\\\\.\\pipe\\touchai-host-test-{}-{nonce}",
        std::process::id()
    );
    let server = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(&endpoint)
        .unwrap();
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
    bridge.read_line(&mut hello).await.unwrap();
    let hello: Value = serde_json::from_str(&hello).unwrap();
    assert_eq!(hello["token"], "isolated-test-pairing");
    bridge
        .get_mut()
        .write_all(b"{\"v\":1,\"ok\":true}\n")
        .await
        .unwrap();
    bridge
}

async fn capture(input: &mut ChildStdin, id: &str) {
    let payload = json!({"v":1,"id":id,"method":"capture","payload":{}}).to_string();
    input
        .write_all(&(payload.len() as u32).to_le_bytes())
        .await
        .unwrap();
    input.write_all(payload.as_bytes()).await.unwrap();
    input.flush().await.unwrap();
}

async fn receipt(output: &mut ChildStdout, seconds: u64) -> Value {
    tokio::time::timeout(Duration::from_secs(seconds), async {
        let length = output.read_u32_le().await.unwrap();
        assert!(length > 0 && length < 1024 * 1024);
        let mut payload = vec![0; length as usize];
        output.read_exact(&mut payload).await.unwrap();
        serde_json::from_slice(&payload).unwrap()
    })
    .await
    .expect("user must receive a bounded capture receipt")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn user_saves_twice_in_one_browser_session_and_receives_both_confirmations() {
    let (mut child, server) = start_host();
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    let desktop = tokio::spawn(async move {
        let mut bridge = pair(server).await;
        for _ in 0..2 {
            let mut request = String::new();
            bridge.read_line(&mut request).await.unwrap();
            let request: Value = serde_json::from_str(&request).unwrap();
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
    assert!(tokio::time::timeout(Duration::from_secs(3), child.wait())
        .await
        .unwrap()
        .unwrap()
        .success());
    desktop.await.unwrap();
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
    let mut request = String::new();
    bridge.read_line(&mut request).await.unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&request).unwrap()["id"],
        "unconfirmed-save"
    );
}
