// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use tauri::utils::mime_type::MimeType;
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::*, WebMessageReceivedEventHandler,
    WebResourceRequestedEventHandler,
};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows_core::{w, Interface, HSTRING, PWSTR};

pub fn send_notification(identifier: &str, name: &str, body: &str) -> InspectionResult<()> {
    use windows::{
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
    };
    let document = XmlDocument::new().map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    document.LoadXml(&HSTRING::from("<toast><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual></toast>"))
        .map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    let nodes = document
        .GetElementsByTagName(&HSTRING::from("text"))
        .map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    let title = format!("TouchAI · {name}");
    for (index, text) in [title.as_str(), body].into_iter().enumerate() {
        nodes
            .Item(index as u32)
            .and_then(|node| node.SetInnerText(&HSTRING::from(text)))
            .map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    }
    let toast = ToastNotification::CreateToastNotification(&document)
        .map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(identifier))
        .map_err(|_| "NOTIFICATION_UNAVAILABLE")?;
    if notifier.Setting().map_err(|_| "NOTIFICATION_UNAVAILABLE")? != NotificationSetting::Enabled {
        return Err("NOTIFICATION_DISABLED");
    }
    notifier
        .Show(&toast)
        .map_err(|_| "NOTIFICATION_UNAVAILABLE")
}

pub async fn post_message<R: Runtime>(
    webview: &Webview<R>,
    message: Value,
) -> InspectionResult<()> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let payload = message.to_string();
    webview
        .with_webview(move |platform| {
            let result = (|| -> windows_core::Result<()> {
                unsafe {
                    platform
                        .controller()
                        .CoreWebView2()?
                        .PostWebMessageAsJson(&HSTRING::from(payload))
                }
            })();
            let _ = send.send(result.map_err(|_| "RUNTIME_UNAVAILABLE"));
        })
        .map_err(|_| "INSTANCE_CLOSED")?;
    receive.await.map_err(|_| "INSTANCE_CLOSED")?
}

pub async fn install<R: Runtime>(
    webview: &Webview<R>,
    runtime: MiniappRuntime,
) -> InspectionResult<()> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let owner = webview.label().to_owned();
    let handle = webview.clone();
    webview
        .with_webview(move |platform| {
            // These COM interfaces must only be used on their WebView owning thread.
            let result = unsafe { install_on_ui(platform, &owner, runtime, handle) };
            let _ = send.send(result.map_err(|_| "RUNTIME_UNSUPPORTED"));
        })
        .map_err(|_| "RUNTIME_UNAVAILABLE")?;
    receive.await.map_err(|_| "RUNTIME_UNAVAILABLE")?
}

unsafe fn install_on_ui<R: Runtime>(
    platform: tauri::webview::PlatformWebview,
    owner: &str,
    runtime: MiniappRuntime,
    handle: Webview<R>,
) -> windows_core::Result<()> {
    let webview = platform.controller().CoreWebView2()?;
    let environment = platform.environment();
    let mut version = PWSTR::null();
    environment.BrowserVersionString(&mut version)?;
    let version = take_pwstr(version);
    // Current minimum is the actual tested engine, not an assumption about older implementations.
    if version
        .split('.')
        .next()
        .and_then(|major| major.parse::<u32>().ok())
        .is_none_or(|major| major < 156)
    {
        return Err(windows_core::Error::empty());
    }
    let all_sources = webview.cast::<ICoreWebView2_22>()?;
    all_sources.AddWebResourceRequestedFilterWithRequestSourceKinds(
        w!("https://miniapp-*.invalid/*"),
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
    )?;
    let asset_owner = owner.to_owned();
    let registry = runtime.attachments.clone();
    let mut token = 0;
    webview.add_WebResourceRequested(&WebResourceRequestedEventHandler::create(Box::new(move|_,args|{
        let args=args.ok_or_else(windows_core::Error::empty)?;
        let request=args.Request()?;let mut uri=PWSTR::null();request.Uri(&mut uri)?;let uri=take_pwstr(uri);
        let mut method=PWSTR::null();request.Method(&mut method)?;let method=take_pwstr(method);
        let resource=if method=="GET" {registry.asset(&asset_owner,&uri)} else {Err("METHOD_UNAVAILABLE")};
        let response=match resource {
            Ok(resource)=>{
                let path=resource.path.to_ascii_lowercase();
                let mime=if path.ends_with(".html") || path.ends_with(".htm") {"text/html; charset=utf-8".to_owned()} else {MimeType::parse_with_fallback(&resource.body,&path,MimeType::OctetStream)};
                let headers=format!("Content-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection-Allowlist: {}\r\nContent-Security-Policy: {}\r\n",resource.body.len(),resource.connection_allowlist,resource.csp);
                let stream=SHCreateMemStream(Some(&resource.body)).ok_or_else(windows_core::Error::empty)?;
                environment.CreateWebResourceResponse(&stream,200,w!("OK"),&HSTRING::from(headers))?
            },
            Err(_)=>environment.CreateWebResourceResponse(None,403,w!("Forbidden"),w!("Content-Length: 0\r\nCache-Control: no-store\r\nConnection-Allowlist: ();webrtc=block;redirects=block\r\nContent-Security-Policy: sandbox;default-src 'none'\r\n"))?,
        };
        args.SetResponse(&response)
    })),&mut token)?;

    let rpc_owner = owner.to_owned();
    webview.add_WebMessageReceived(
        &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut raw = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut raw).is_err() {
                return Ok(());
            }
            let raw = take_pwstr(raw);
            if raw.len() > 262144 {
                return Ok(());
            }
            let mut source = PWSTR::null();
            args.Source(&mut source)?;
            let source = take_pwstr(source);
            if let Ok(message) =
                serde_json::from_str::<super::super::miniapp::widget::WidgetMessage>(&raw)
            {
                if runtime
                    .attachments
                    .widget_subject(&rpc_owner, &source, &message.nonce)
                    .is_err()
                {
                    return Ok(());
                }
                let runtime = runtime.clone();
                let handle = handle.clone();
                let control = !matches!(
                    message.payload,
                    super::super::miniapp::widget::WidgetAction::Rpc { .. }
                );
                tauri::async_runtime::spawn(async move {
                    if let Err(code) =
                        widget_runtime::handle(&runtime, &handle, &source, message).await
                    {
                        if control {
                            log::warn!("Miniapp widget control failed: {code}");
                        }
                    }
                });
                return Ok(());
            }
            let Ok(request) = serde_json::from_str::<RpcRequest>(&raw) else {
                return Ok(());
            };
            if runtime
                .attachments
                .source_subject(&rpc_owner, &source, &request.nonce)
                .is_err()
            {
                return Ok(());
            }
            let runtime = runtime.clone();
            let owner = rpc_owner.clone();
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                let response = rpc_response(
                    &request,
                    runtime
                        .dispatch(handle.app_handle(), owner, request.clone())
                        .await,
                );
                let payload = response.to_string();
                if let Err(error) = handle.with_webview(move |platform| {
                    let result = (|| -> windows_core::Result<()> {
                        unsafe {
                            platform
                                .controller()
                                .CoreWebView2()?
                                .PostWebMessageAsJson(&HSTRING::from(payload))
                        }
                    })();
                    if result.is_err() {
                        log::warn!("Miniapp response delivery failed");
                    }
                }) {
                    log::warn!("Miniapp view unavailable for response: {error}");
                }
            });
            Ok(())
        })),
        &mut token,
    )?;
    Ok(())
}
