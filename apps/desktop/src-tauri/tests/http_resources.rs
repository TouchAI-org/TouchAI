use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    time::Duration,
};
use tauri::{
    http::HeaderMap,
    ipc::{CallbackFn, InvokeBody, InvokeResponseBody},
    test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY},
    utils::{
        acl::{
            resolved::{Resolved, ResolvedScope},
            ExecutionContext,
        },
        config::AppDirectoriesOverride,
    },
    App, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

struct HttpFixture {
    window: WebviewWindow<MockRuntime>,
    _app: App<MockRuntime>,
    _root: tempfile::TempDir,
}

impl HttpFixture {
    fn new(allowed_url: Option<&str>) -> Self {
        let root = tempfile::tempdir().unwrap();
        let mut context = mock_context(noop_assets());
        context.config_mut().identifier = "org.touchai.http-resource-test".into();
        context.config_mut().app.app_directories_override =
            Some(AppDirectoriesOverride::Root(root.path().to_path_buf()));
        let mut resolved = Resolved::default();
        if let Some(url) = allowed_url {
            resolved.global_scope.insert(
                "http".into(),
                ResolvedScope {
                    allow: vec![serde_json::from_value(json!({ "url": url })).unwrap()],
                    deny: Vec::new(),
                },
            );
        }
        // These permissions belong only to the isolated IPC fixture.
        *context.runtime_authority_mut() = tauri::runtime_authority!(BTreeMap::new(), resolved);
        for command in [
            "fetch",
            "fetch_send",
            "fetch_read_body",
            "fetch_cancel",
            "fetch_cancel_body",
        ] {
            context
                .runtime_authority_mut()
                .__allow_command(format!("plugin:http|{command}"), ExecutionContext::Local);
        }
        let app = mock_builder()
            .plugin(tauri_plugin_http::init())
            .build(context)
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
            .visible(false)
            .build()
            .unwrap();
        Self {
            window,
            _app: app,
            _root: root,
        }
    }

    fn invoke(&self, command: &str, body: Value) -> Result<InvokeResponseBody, Value> {
        self.invoke_with_headers(command, InvokeBody::Json(body), HeaderMap::new())
    }

    fn invoke_with_headers(
        &self,
        command: &str,
        body: InvokeBody,
        headers: HeaderMap,
    ) -> Result<InvokeResponseBody, Value> {
        invoke_http(&self.window, command, body, headers)
    }

    fn request(&self, url: &str) -> Result<u32, Value> {
        self.request_with_body(url, "GET", Vec::new())
    }

    fn request_with_body(&self, url: &str, method: &str, body: Vec<u8>) -> Result<u32, Value> {
        let mut config = direct_config(url);
        config["method"] = json!(method);
        self.request_config(config, body)
    }

    fn request_config(&self, config: Value, body: Vec<u8>) -> Result<u32, Value> {
        let mut headers = HeaderMap::new();
        headers.insert("client-config", config.to_string().parse().unwrap());
        self.invoke_with_headers("fetch", InvokeBody::Raw(body), headers)
            .map(|response| response.deserialize().unwrap())
    }

    fn resource_count(&self) -> usize {
        let webview: &tauri::Webview<MockRuntime> = self.window.as_ref();
        let count = webview.resources_table().names().count();
        count
    }

    fn read_all(&self, rid: u32) -> Vec<u8> {
        let mut result = Vec::new();
        loop {
            let body = self
                .invoke("fetch_read_body", json!({ "rid": rid }))
                .unwrap();
            let InvokeResponseBody::Raw(bytes) = body else {
                panic!("expected raw response bytes");
            };
            let (sentinel, chunk) = bytes.split_last().unwrap();
            result.extend_from_slice(chunk);
            if *sentinel == 1 {
                return result;
            }
        }
    }
}

fn direct_config(url: &str) -> Value {
    json!({
        "method":"GET", "url":url, "headers":[],
        "connectTimeout":5000,"maxRedirections":null,
        "proxy":{"all":{"url":"http://127.0.0.1:9","noProxy":"127.0.0.1,localhost"}},
        "danger":null
    })
}

fn invoke_http(
    window: &WebviewWindow<MockRuntime>,
    command: &str,
    body: InvokeBody,
    headers: HeaderMap,
) -> Result<InvokeResponseBody, Value> {
    get_ipc_response(
        window,
        tauri::webview::InvokeRequest {
            cmd: format!("plugin:http|{command}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(any(windows, target_os = "android")) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
            body,
            headers,
            invoke_key: INVOKE_KEY.into(),
        },
    )
}

#[test]
fn user_finishes_repeated_responses_then_native_resources_return_to_their_starting_count() {
    let fixture = HttpFixture::new(None);
    let before = fixture.resource_count();
    for _ in 0..20 {
        let rid = fixture.request("data:text/plain,ok").unwrap();
        let response: Value = fixture
            .invoke("fetch_send", json!({ "rid": rid }))
            .unwrap()
            .deserialize()
            .unwrap();
        assert_eq!(response["status"], 200);
        assert_eq!(
            fixture.read_all(response["rid"].as_u64().unwrap() as u32),
            b"ok"
        );
    }
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_discards_a_response_then_native_resources_return_to_their_starting_count() {
    let fixture = HttpFixture::new(None);
    let before = fixture.resource_count();
    let rid = fixture.request("data:text/plain,unread").unwrap();
    let response: Value = fixture
        .invoke("fetch_send", json!({ "rid": rid }))
        .unwrap()
        .deserialize()
        .unwrap();
    fixture
        .invoke("fetch_cancel_body", json!({ "rid": response["rid"] }))
        .unwrap();
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_cancels_before_sending_then_native_resources_return_to_their_starting_count() {
    let fixture = HttpFixture::new(None);
    let before = fixture.resource_count();
    let rid = fixture.request("data:text/plain,unsent").unwrap();
    fixture
        .invoke("fetch_cancel", json!({ "rid": rid }))
        .unwrap();
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_receives_a_network_failure_then_native_resources_return_to_their_starting_count() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" || line.is_empty() {
                break;
            }
        }
        stream.write_all(b"invalid HTTP response\r\n\r\n").unwrap();
    });
    let fixture = HttpFixture::new(Some(&url));
    let before = fixture.resource_count();
    let rid = fixture.request(&url).unwrap();
    let error = fixture
        .invoke("fetch_send", json!({ "rid": rid }))
        .unwrap_err();
    assert!(
        error.as_str().unwrap().contains("error sending request"),
        "{error}"
    );
    server.join().unwrap();
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_requests_a_url_outside_the_allowed_scope_then_access_is_denied_without_allocating_resources(
) {
    let fixture = HttpFixture::new(Some("http://127.0.0.1:12345/allowed"));
    let before = fixture.resource_count();
    let error = fixture
        .request("http://127.0.0.1:12345/denied")
        .unwrap_err();
    assert!(
        error.as_str().unwrap().contains("url not allowed"),
        "{error}"
    );
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_posts_binary_data_then_the_server_and_streamed_response_preserve_every_byte() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let data: Vec<u8> = (0..=255).cycle().take(128 * 1024).collect();
    let expected = data.clone();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert_eq!(line, "POST / HTTP/1.1\r\n");
        let mut content_length = None;
        loop {
            line.clear();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" || line.is_empty() {
                break;
            }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("content-length") {
                    content_length = Some(value.trim().parse::<usize>().unwrap());
                }
            }
        }
        assert_eq!(content_length, Some(expected.len()));
        let mut received = vec![0; expected.len()];
        reader.read_exact(&mut received).unwrap();
        assert_eq!(received, expected);
        write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            received.len()
        )
        .unwrap();
        stream.write_all(&received).unwrap();
    });
    let fixture = HttpFixture::new(Some(&url));
    let before = fixture.resource_count();
    let rid = fixture
        .request_with_body(&url, "POST", data.clone())
        .unwrap();
    let response: Value = fixture
        .invoke("fetch_send", json!({ "rid": rid }))
        .unwrap()
        .deserialize()
        .unwrap();
    assert_eq!(
        fixture.read_all(response["rid"].as_u64().unwrap() as u32),
        data
    );
    server.join().unwrap();
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_cancels_while_waiting_for_headers_then_the_request_stops_and_releases_its_resources() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let (arrived, request_arrived) = std::sync::mpsc::channel();
    let (release, wait_for_release) = std::sync::mpsc::channel();
    let server = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        arrived.send(()).unwrap();
        wait_for_release
            .recv_timeout(Duration::from_secs(5))
            .unwrap();
        drop(stream);
    });
    let fixture = HttpFixture::new(Some(&url));
    let before = fixture.resource_count();
    let rid = fixture.request(&url).unwrap();
    let window = fixture.window.clone();
    let sending = std::thread::spawn(move || {
        invoke_http(
            &window,
            "fetch_send",
            InvokeBody::Json(json!({ "rid": rid })),
            HeaderMap::new(),
        )
    });
    request_arrived
        .recv_timeout(Duration::from_secs(5))
        .unwrap();
    fixture
        .invoke("fetch_cancel", json!({ "rid": rid }))
        .unwrap();
    let result = sending.join().unwrap();
    release.send(()).unwrap();
    server.join().unwrap();
    assert_eq!(result.unwrap_err(), json!("Request canceled"));
    assert_eq!(fixture.resource_count(), before);
}

#[test]
fn user_cancels_a_stalled_response_body_then_the_pending_native_read_stops_without_server_data() {
    assert_stalled_body_cancellation(1);
}

#[test]
fn user_cancels_a_body_with_concurrent_reads_then_every_pending_read_stops_without_server_data() {
    assert_stalled_body_cancellation(2);
}

fn assert_stalled_body_cancellation(readers: usize) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let (release, wait_for_release) = std::sync::mpsc::channel();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" || line.is_empty() {
                break;
            }
        }
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n")
            .unwrap();
        stream.flush().unwrap();
        wait_for_release
            .recv_timeout(Duration::from_secs(15))
            .unwrap();
    });
    let fixture = HttpFixture::new(Some(&url));
    let before = fixture.resource_count();
    let rid = fixture.request(&url).unwrap();
    let response: Value = fixture
        .invoke("fetch_send", json!({ "rid": rid }))
        .unwrap()
        .deserialize()
        .unwrap();
    let body_rid = response["rid"].as_u64().unwrap() as u32;
    let body = {
        let webview: &tauri::Webview<MockRuntime> = fixture.window.as_ref();
        std::sync::Arc::downgrade(&webview.resources_table().get_any(body_rid).unwrap())
    };
    let (finished, receive_read) = std::sync::mpsc::channel();
    let reading: Vec<_> = (0..readers)
        .map(|_| {
            let window = fixture.window.clone();
            let finished = finished.clone();
            std::thread::spawn(move || {
                let result = invoke_http(
                    &window,
                    "fetch_read_body",
                    InvokeBody::Json(json!({ "rid": body_rid })),
                    HeaderMap::new(),
                );
                finished.send(result).unwrap();
            })
        })
        .collect();
    // Synchronize at Tauri's public resource boundary, before removing the table's owner.
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while body.strong_count() < readers + 1 && std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(5));
    }
    let read_started = body.strong_count() > readers;
    fixture
        .invoke("fetch_cancel_body", json!({ "rid": body_rid }))
        .unwrap();
    let stopped_before_server_close: Vec<_> = (0..readers)
        .map(|_| receive_read.recv_timeout(Duration::from_secs(3)))
        .collect();
    release.send(()).unwrap();
    server.join().unwrap();
    for read in reading {
        read.join().unwrap();
    }

    assert!(
        read_started,
        "the fixture did not start its native body read"
    );
    for stopped in stopped_before_server_close {
        assert!(
            stopped.is_ok(),
            "the pending body read still required the server to close after cancellation"
        );
        assert_eq!(stopped.unwrap().unwrap_err(), json!("Request canceled"));
    }
    assert_eq!(fixture.resource_count(), before);
    assert_eq!(body.strong_count(), 0);
}
