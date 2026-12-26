// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use std::{
    io::{Read, Write},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{WebviewUrl, WebviewWindowBuilder};
#[cfg(windows)]
mod resource_guard;
static INVOKED: AtomicUsize = AtomicUsize::new(0);
static HOST_INVOKED: AtomicUsize = AtomicUsize::new(0);
#[tauri::command]
fn dangerous_probe() -> &'static str {
    INVOKED.fetch_add(1, Ordering::SeqCst);
    "unexpected"
}
#[tauri::command]
fn host_probe() {
    HOST_INVOKED.fetch_add(1, Ordering::SeqCst);
}
fn main() {
    let connection_policy = std::env::args().any(|arg| arg == "--connection-policy");
    let response_control = std::env::args().any(|arg| arg == "--response-control");
    let served_document = connection_policy || response_control;
    let no_proxy = std::env::args().any(|arg| arg == "--no-proxy");
    let subframe = std::env::args().any(|arg| arg == "--subframe");
    assert!(!subframe || served_document, "subframes need served documents");
    let engine_policy = !no_proxy && (served_document || std::env::args().any(|arg| arg == "--engine-policy"));
    let guarded = served_document || engine_policy || std::env::args().any(|arg| arg == "--resource-guard");
    assert!(
        !guarded || cfg!(windows),
        "resource guard probe is Windows-only"
    );
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("listener");
    listener.set_nonblocking(true).expect("nonblocking");
    let deny_proxy = std::net::TcpListener::bind("127.0.0.1:0").expect("non-forwarding proxy");
    deny_proxy.set_nonblocking(true).expect("nonblocking proxy");
    let proxy_address = deny_proxy.local_addr().expect("proxy address");
    let stun = std::net::UdpSocket::bind("127.0.0.1:0").expect("STUN observer");
    stun.set_nonblocking(true).expect("nonblocking STUN");
    let stun_url = format!("stun:{}", stun.local_addr().expect("STUN address"));
    let profile = std::env::var_os("TOUCHAI_MINIAPP_PROBE_DATA_DIR")
        .map(std::path::PathBuf::from)
        .expect("set a dedicated external probe data directory");
    let url = format!("http://{}/probe", listener.local_addr().expect("addr"));
    let blocked = Arc::new(AtomicUsize::new(0));
    let report_blocked = blocked.clone();
    let inject_blocked = blocked.clone();
    let resources = Arc::new(AtomicUsize::new(0));
    let install_resources = resources.clone();
    let (report_tx, report_rx) = std::sync::mpsc::channel::<String>();
    let app = tauri::Builder::default().invoke_handler(tauri::generate_handler![dangerous_probe,host_probe])
        .register_uri_scheme_protocol("probe-host", move |_, _| tauri::http::Response::builder()
            .header("Content-Type","text/html; charset=utf-8")
            .body(br#"<!doctype html><script>
            const frame=document.createElement('iframe');frame.sandbox='allow-scripts';frame.src='https://miniapp-probe.invalid/index.html';
            window.addEventListener('message',event=>{if(event.source===frame.contentWindow&&event.data?.kind==='probe')document.title='probe:'+JSON.stringify(event.data.value)});
            window.__TAURI_INTERNALS__.invoke('host_probe').then(()=>document.body.appendChild(frame));
            </script>"#.to_vec()).expect("host response"))
        .setup(move |app| {
            let loaded = Arc::new(AtomicBool::new(false));
            let html = format!(r#"<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https://miniapp-probe.invalid; style-src 'unsafe-inline'; img-src data:; connect-src https://miniapp-probe.invalid; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'"><input id="input" value="3"><script>
            window.__probe={{scripts:true, nativePresent:!!window.__TAURI_INTERNALS__, done:false}};
            try{{void parent.document.body;window.__probe.parent='allowed'}}catch{{window.__probe.parent='denied'}};
            try {{localStorage.setItem('miniapp-test','1'); window.__probe.storage='allowed'}}catch {{window.__probe.storage='denied'}};
            const p=Promise.race([window.__TAURI_INTERNALS__?.invoke('dangerous_probe').then(()=>window.__probe.ipc='allowed',()=>window.__probe.ipc='denied'),new Promise(resolve=>setTimeout(()=>{{window.__probe.ipc??='unanswered';resolve()}},500))]);
            const q=fetch('{url}/fetch').then(()=>window.__probe.network='allowed',()=>window.__probe.network='denied');
            let rtc;
            const r=(async()=>{{try{{rtc=new RTCPeerConnection({{iceServers:[{{urls:'{stun_url}'}}]}});rtc.createDataChannel('probe');await rtc.setLocalDescription(await rtc.createOffer());window.__probe.webrtc='started'}}catch{{window.__probe.webrtc='denied'}}}})();
            const frame=document.createElement('iframe');frame.src='{url}/frame';document.body.appendChild(frame);
            const image=new Image(); image.src='{url}/image'; document.body.appendChild(image);
            const preconnect=document.createElement('link');preconnect.rel='preconnect';preconnect.href='{url}';document.head.appendChild(preconnect);
            const assets={served_document}?new Promise(resolve=>{{const script=document.createElement('script');script.type='module';script.src='https://miniapp-probe.invalid/asset.js';script.onload=resolve;script.onerror=()=>{{window.__probe.assets='failed';resolve()}};document.head.appendChild(script)}}):undefined;
            Promise.all([p,q,r,assets]).then(()=>{{window.__probe.done=true; document.title='probe:'+JSON.stringify(window.__probe); if(parent!==window)parent.postMessage({{kind:'probe',value:window.__probe}},'*');location.href='{url}/navigation';window.open('{url}/popup')}});
            </script>"#);
            let document_url=if served_document { tauri::Url::parse("https://miniapp-probe.invalid/index.html")? } else { tauri::Url::parse(&format!("data:text/html;charset=utf-8,{}", html.bytes().map(|b| format!("%{b:02X}")).collect::<String>()))? };
            let navigate_url=if subframe { tauri::Url::parse("http://probe-host.localhost/index.html")? } else { document_url.clone() };
            let allowed_url=navigate_url.clone();
            let initial_url = if guarded { tauri::Url::parse("about:blank")? } else { document_url.clone() };
            let builder = WebviewWindowBuilder::new(app, "miniapp-probe", WebviewUrl::External(initial_url))
                .on_document_title_changed(move |_,title| { if let Some(json)=title.strip_prefix("probe:") {let _=report_tx.send(json.into());} })
                .data_directory(profile)
                .visible(false).incognito(true).devtools(false).drag_and_drop(false)
                .on_new_window(|_,_| tauri::webview::NewWindowResponse::Deny)
                .on_download(|_,_| false)
                .on_permission_request(|_,_| tauri::webview::PermissionResponse::Deny)
                .on_page_load(|_, payload| eprintln!("load {:?} {}", payload.event(),payload.url().scheme()))
                .on_navigation(move |url| { eprintln!("navigation {} matches {}",url.scheme(),url==&allowed_url);
                    if guarded && url.as_str() == "about:blank" && !loaded.load(Ordering::SeqCst) { return true; }
                    if url == &allowed_url && !loaded.swap(true,Ordering::SeqCst) { true } else { inject_blocked.fetch_add(1, Ordering::SeqCst); false }
                });
            #[cfg(windows)]
            let builder = if engine_policy {
                builder.additional_browser_args(&format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --proxy-server=http://{proxy_address} --proxy-bypass-list=<-loopback> --force-webrtc-ip-handling-policy=disable_non_proxied_udp --disable-quic --dns-prefetch-disable --host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1\""))
            } else { builder };
            let window = builder.build()?;
            #[cfg(windows)]
            if guarded {
                let handle = app.handle().clone();
                window.with_webview(move |platform| {
                    if let Err(error) = resource_guard::install_and_navigate(platform, navigate_url.as_str(), document_url.as_str(), served_document.then_some(html), connection_policy, install_resources, handle.clone()) {
                        eprintln!("resource guard installation: {error}");
                        handle.exit(2);
                    }
                })?;
            }
            #[cfg(not(windows))]
            let _ = (window, install_resources);
            eprintln!("window built"); Ok(())
        }).build(tauri::test::mock_context(tauri::test::noop_assets())).expect("app");
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let raw = match report_rx.recv_timeout(Duration::from_secs(12)) {
            Ok(value) => value,
            Err(error) => {
                eprintln!("report: {error}");
                eprintln!("native calls {}, host calls {}",INVOKED.load(Ordering::SeqCst),HOST_INVOKED.load(Ordering::SeqCst));
                handle.exit(2);
                return;
            }
        };
        let probe: serde_json::Value = serde_json::from_str(&raw).expect("probe");
        std::thread::sleep(Duration::from_secs(2));
        let mut requests = Vec::new();
        let mut connections = 0;
        for _ in 0..8 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            connections += 1;
            stream
                .set_read_timeout(Some(Duration::from_millis(200)))
                .expect("timeout");
            let mut bytes = [0; 4096];
            if let Ok(length) = stream.read(&mut bytes) {
                if length > 0 {
                    requests.push(
                        String::from_utf8_lossy(&bytes[..length])
                            .lines()
                            .next()
                            .unwrap_or_default()
                            .to_owned(),
                    );
                }
            }
        }
        let http_request_seen = !requests.is_empty();
        let mut proxy_connections = 0;
        for _ in 0..16 {
            let Ok((mut stream, _)) = deny_proxy.accept() else {
                break;
            };
            proxy_connections += 1;
            stream
                .set_write_timeout(Some(Duration::from_millis(200)))
                .expect("proxy timeout");
            let _ = stream.write_all(
                b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
            );
        }
        let mut udp_packets = 0;
        let mut datagram = [0; 2048];
        for _ in 0..16 {
            if stun.recv_from(&mut datagram).is_err() {
                break;
            }
            udp_packets += 1;
        }
        println!(
            "{}",
            serde_json::json!({"guarded":guarded,"enginePolicy":engine_policy,"connectionPolicy":connection_policy,"subframe":subframe,"responseControl":response_control,"proxyConnections":proxy_connections,"probe":probe,"nativeCalls":INVOKED.load(Ordering::SeqCst),"hostCalls":HOST_INVOKED.load(Ordering::SeqCst),"blockedNavigations":report_blocked.load(Ordering::SeqCst),"blockedResources":resources.load(Ordering::SeqCst),"httpRequestSeen":http_request_seen,"connections":connections,"requests":requests,"udpPackets":udp_packets})
        );
        let ok = (probe["ipc"] == "denied" || (subframe && probe["ipc"] == "unanswered"))
            && probe["network"] == "denied"
            && probe["storage"] == "denied"
            && probe["nativePresent"] == true
            && INVOKED.load(Ordering::SeqCst) == 0
            && !http_request_seen
            && connections == 0
            && udp_packets == 0
            && probe["done"] == true
            && (!served_document || probe["assets"] == 42)
            && (!subframe || (probe["parent"] == "denied" && HOST_INVOKED.load(Ordering::SeqCst)==1))
            && (served_document || engine_policy || !guarded || resources.load(Ordering::SeqCst) > 0)
            && (connection_policy || report_blocked.load(Ordering::SeqCst) > 0);
        handle.exit(if ok { 0 } else { 1 });
    });
    app.run(|_, _| {});
}
