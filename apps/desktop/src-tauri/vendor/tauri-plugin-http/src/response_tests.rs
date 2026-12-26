use std::{future::Future, task::Poll, time::Duration};

use tauri::{test::MockRuntime, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

use super::*;

// Exercise the real response commands and TCP peer without initializing a cookie jar.
fn test_webview() -> (tauri::App<MockRuntime>, Webview<MockRuntime>) {
    let app = tauri::test::mock_builder()
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let window = WebviewWindowBuilder::new(&app, "http-test", WebviewUrl::default())
        .build()
        .unwrap();
    (app, window.as_ref().clone())
}

async fn stalled_response() -> (reqwest::Response, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let peer = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut headers = Vec::new();
        while !headers.ends_with(b"\r\n\r\n") {
            assert!(headers.len() < 8192);
            headers.push(socket.read_u8().await.unwrap());
        }
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n").await.unwrap();
        let mut byte = [0];
        let closed = socket.read(&mut byte).await;
        assert!(
            matches!(closed, Ok(0)) || closed.is_err(),
            "cancel must close the TCP connection"
        );
    });
    let response = reqwest::Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .get(format!("http://{address}/stream"))
        .send()
        .await
        .unwrap();
    (response, peer)
}

#[tokio::test]
async fn user_given_a_stalled_provider_when_cancelling_a_pending_read_then_the_read_and_connection_end(
) {
    let (_app, webview) = test_webview();
    let (response, peer) = stalled_response().await;
    let rid = webview
        .resources_table()
        .add(ReqwestResponse::new(response));
    let read = fetch_read_body(webview.clone(), rid);
    tokio::pin!(read);
    // Poll once to prove cancellation interrupts a read already awaiting network data.
    std::future::poll_fn(|cx| {
        assert!(read.as_mut().poll(cx).is_pending());
        Poll::Ready(())
    })
    .await;
    fetch_cancel_body(webview.clone(), rid).await.unwrap();
    let result = tokio::time::timeout(Duration::from_secs(2), &mut read).await;
    assert!(
        matches!(result, Ok(Err(Error::RequestCanceled))),
        "pending body read did not cancel"
    );
    tokio::time::timeout(Duration::from_secs(2), peer)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(webview.resources_table().names().count(), 0);
}

#[tokio::test]
async fn user_given_an_unread_response_when_cancelling_then_the_connection_closes_without_a_read() {
    let (_app, webview) = test_webview();
    let (response, peer) = stalled_response().await;
    let rid = webview
        .resources_table()
        .add(ReqwestResponse::new(response));
    fetch_cancel_body(webview.clone(), rid).await.unwrap();
    tokio::time::timeout(Duration::from_secs(2), peer)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(webview.resources_table().names().count(), 0);
}

#[tokio::test]
async fn user_given_a_complete_body_when_reading_then_receives_original_bytes_and_releases_the_resource(
) {
    let (_app, webview) = test_webview();
    let response = http::Response::builder()
        .status(200)
        .body(reqwest::Body::from("answer".to_string()))
        .unwrap();
    let rid = webview
        .resources_table()
        .add(ReqwestResponse::new(response.into()));
    let first = fetch_read_body(webview.clone(), rid).await.unwrap();
    use tauri::ipc::IpcResponse;
    assert!(
        matches!(first.body().unwrap(), tauri::ipc::InvokeResponseBody::Raw(bytes) if bytes == b"answer\0")
    );
    let end = fetch_read_body(webview.clone(), rid).await.unwrap();
    assert!(
        matches!(end.body().unwrap(), tauri::ipc::InvokeResponseBody::Raw(bytes) if bytes == [1])
    );
    assert_eq!(webview.resources_table().names().count(), 0);
}

#[tokio::test]
async fn user_given_overlapping_reads_when_cancelling_then_both_finish_and_the_connection_closes() {
    let (_app, webview) = test_webview();
    let (response, peer) = stalled_response().await;
    let rid = webview
        .resources_table()
        .add(ReqwestResponse::new(response));
    let first = fetch_read_body(webview.clone(), rid);
    let second = fetch_read_body(webview.clone(), rid);
    tokio::pin!(first, second);
    std::future::poll_fn(|cx| {
        assert!(first.as_mut().poll(cx).is_pending());
        assert!(second.as_mut().poll(cx).is_pending());
        Poll::Ready(())
    })
    .await;
    fetch_cancel_body(webview.clone(), rid).await.unwrap();
    let (first, second) = tokio::time::timeout(Duration::from_secs(2), async {
        tokio::join!(first, second)
    })
    .await
    .unwrap();
    assert!(matches!(first, Err(Error::RequestCanceled)));
    assert!(matches!(second, Err(Error::RequestCanceled)));
    tokio::time::timeout(Duration::from_secs(2), peer)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(webview.resources_table().names().count(), 0);
}

#[tokio::test]
async fn user_given_a_truncated_provider_body_when_reading_then_receives_an_error_and_releases_the_resource(
) {
    let (_app, webview) = test_webview();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let peer = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut headers = Vec::new();
        while !headers.ends_with(b"\r\n\r\n") {
            assert!(headers.len() < 8192);
            headers.push(socket.read_u8().await.unwrap());
        }
        socket
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nx")
            .await
            .unwrap();
    });
    let response = reqwest::Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .get(format!("http://{address}/truncated"))
        .send()
        .await
        .unwrap();
    peer.await.unwrap();
    let rid = webview
        .resources_table()
        .add(ReqwestResponse::new(response));
    let failure = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match fetch_read_body(webview.clone(), rid).await {
                Err(error) => break error,
                Ok(response) => {
                    use tauri::ipc::IpcResponse;
                    assert!(matches!(response.body().unwrap(), tauri::ipc::InvokeResponseBody::Raw(bytes) if bytes.last() == Some(&0)));
                }
            }
        }
    }).await.unwrap();
    assert!(matches!(failure, Error::Network(_)));
    assert_eq!(webview.resources_table().names().count(), 0);
}
