// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, WebResourceRequestedEventHandler};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows_core::{w, Interface, HSTRING};

/// Diagnostic only: install before the fixture document can run.
pub fn install_and_navigate(
    platform: tauri::webview::PlatformWebview,
    url: &str,
    document_url: &str,
    document: Option<String>,
    connection_policy: bool,
    blocked: Arc<AtomicUsize>,
    app: tauri::AppHandle,
) -> windows_core::Result<()> {
    // Tauri runs this closure on the WebView's owning UI thread.
    unsafe {
        let webview = platform.controller().CoreWebView2()?;
        let environment = platform.environment();
        let all_sources = webview.cast::<ICoreWebView2_22>()?;
        all_sources.AddWebResourceRequestedFilterWithRequestSourceKinds(
            w!("*"),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        )?;
        let mut token = 0;
        let document_url = document_url.to_owned();
        webview.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let result = (|| {
                    let args = args.ok_or_else(windows_core::Error::empty)?;
                    let request = args.Request()?;
                    let mut uri = windows_core::PWSTR::null();
                    request.Uri(&mut uri)?;
                    let uri = webview2_com::take_pwstr(uri);
                    if uri == "http://probe-host.localhost/index.html" {
                        return Ok(());
                    }
                    if let Some(ref html) = document {
                        if uri == document_url {
                            let stream = SHCreateMemStream(Some(html.as_bytes()))
                                .ok_or_else(windows_core::Error::empty)?;
                            let headers = format!("Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n{}Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' https://miniapp-probe.invalid; style-src 'unsafe-inline'; img-src data:; connect-src https://miniapp-probe.invalid; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'\r\n", if connection_policy { "Connection-Allowlist: (\"https://miniapp-probe.invalid/*\");webrtc=block;redirects=block\r\n" } else { "" });
                            let response = environment.CreateWebResourceResponse(
                                &stream, 200, w!("OK"),
                                &HSTRING::from(headers),
                            )?;
                            args.SetResponse(&response)?;
                            return Ok(());
                        }
                        let asset = match uri.as_str() {
                            "https://miniapp-probe.invalid/asset.js" => Some("import { value } from './dependency.js'; window.__probe.assets=value;"),
                            "https://miniapp-probe.invalid/dependency.js" => Some("export const value=42;"),
                            _ => None,
                        };
                        if let Some(asset) = asset {
                            let stream = SHCreateMemStream(Some(asset.as_bytes())).ok_or_else(windows_core::Error::empty)?;
                            let response = environment.CreateWebResourceResponse(&stream, 200, w!("OK"), w!("Content-Type: text/javascript\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"))?;
                            args.SetResponse(&response)?;
                            return Ok(());
                        }
                    }
                    let response = environment.CreateWebResourceResponse(
                        None,
                        403,
                        w!("Forbidden"),
                        w!("Content-Length: 0\r\nCache-Control: no-store\r\n"),
                    )?;
                    args.SetResponse(&response)?;
                    blocked.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                })();
                if result.is_err() {
                    eprintln!("resource guard failed");
                    app.exit(2);
                }
                result
            })),
            &mut token,
        )?;
        webview.Navigate(&HSTRING::from(url))?;
    }
    Ok(())
}
