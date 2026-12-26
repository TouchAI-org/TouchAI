// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use serde_json::{json, Value};
use std::{
    path::Path,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    open_miniapp_window_for_tests, reopen_miniapp_window_for_tests,
    MiniappRuntimeForTests as MiniappRuntime,
};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::{
    core::HSTRING,
    Win32::{
        System::Com::{STGM_CREATE, STGM_READWRITE, STGM_SHARE_EXCLUSIVE},
        UI::Shell::SHCreateStreamOnFileEx,
    },
};

async fn evaluate(window: &tauri::WebviewWindow, js: &str) -> Result<Value, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = std::sync::Mutex::new(Some(tx));
    window
        .eval_with_callback(js, move |value| {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(value);
            }
        })
        .map_err(|e| e.to_string())?;
    let value = tokio::time::timeout(Duration::from_secs(8), rx)
        .await
        .map_err(|_| "evaluation timeout")?
        .map_err(|_| "evaluation closed")?;
    serde_json::from_str(&value).map_err(|e| e.to_string())
}

async fn reading(
    root: &Path,
    subject: &instances::InstanceRecord,
    expected: Value,
) -> Result<Value, String> {
    let started = Instant::now();
    loop {
        // Observe atomically committed output without competing for the writer's management lock.
        let path = root
            .join("miniapps")
            .join(&subject.app_id)
            .join("instances")
            .join(&subject.instance_id)
            .join("state.json");
        let value: Value = match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Value::Null,
            Err(error) => return Err(error.to_string()),
        };
        if expected
            .as_object()
            .ok_or("expected state must be an object")?
            .iter()
            .all(|(name, expected)| value["value"][name] == *expected)
        {
            return Ok(value);
        }
        if started.elapsed() > Duration::from_secs(15) {
            return Err(format!("guest did not persist expected state: {value}"));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn screenshot(window: &tauri::WebviewWindow, path: &Path) -> Result<(), String> {
    let path = path
        .to_str()
        .ok_or("screenshot path is not UTF-8")?
        .to_owned();
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |platform| unsafe {
            let result = (|| -> windows::core::Result<()> {
                let stream = SHCreateStreamOnFileEx(
                    &HSTRING::from(path),
                    (STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE).0,
                    0,
                    true,
                    None,
                )?;
                let retained = stream.clone();
                platform.controller().CoreWebView2()?.CapturePreview(
                    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                    &stream,
                    &CapturePreviewCompletedHandler::create(Box::new(move |status| {
                        let _keep = retained;
                        let _ = tx.send(status.map_err(|e| e.to_string()));
                        Ok(())
                    })),
                )
            })();
            if let Err(error) = result {
                eprintln!("capture setup: {error}");
            }
        })
        .map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(8), rx)
        .await
        .map_err(|_| "capture timeout")?
        .map_err(|_| "capture closed")?
}

async fn input(window: &tauri::WebviewWindow, method: &str, params: Value) -> Result<(), String> {
    let method = method.to_owned();
    let params = params.to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    window
        .with_webview(move |platform| unsafe {
            let result = (|| -> windows::core::Result<()> {
                platform
                    .controller()
                    .CoreWebView2()?
                    .CallDevToolsProtocolMethod(
                        &HSTRING::from(method),
                        &HSTRING::from(params),
                        &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                            move |status, _| {
                                let _ = tx.send(status.map_err(|e| e.to_string()));
                                Ok(())
                            },
                        )),
                    )
            })();
            if let Err(error) = result {
                eprintln!("native input setup: {error}");
            }
        })
        .map_err(|e| e.to_string())?;
    tokio::time::timeout(Duration::from_secs(8), rx)
        .await
        .map_err(|_| "input timeout")?
        .map_err(|_| "input closed")?
}

async fn exercise(
    app: tauri::AppHandle,
    subject: instances::OpenRequest,
    root: std::path::PathBuf,
    output: std::path::PathBuf,
) -> Result<Value, String> {
    let caller = app.get_webview_window("main").ok_or("host missing")?;
    let started = Instant::now();
    let record =
        open_miniapp_window_for_tests(caller.as_ref(), subject, json!({}), vec![], "zh-CN")
            .await
            .map_err(str::to_string)?;
    let label = format!("miniapp-{}", record.instance_id);
    let window = app.get_webview_window(&label).ok_or("widget missing")?;
    let first = match reading(&root, &record, json!({"count":1})).await {
        Ok(v) => v,
        Err(e) => {
            let _ = screenshot(&window, &output.join("widget-native-failure.png")).await;
            return Err(e);
        }
    };
    let open_ms = started.elapsed().as_millis();
    let shell=evaluate(&window,"({title:document.title,header:document.querySelector('header').getBoundingClientRect().height,frame:document.querySelector('iframe').getBoundingClientRect().toJSON(),close:document.querySelector('#close').getAttribute('aria-label'),radius:getComputedStyle(document.body).borderRadius})").await?;
    if first["value"]["isolated"] != true || first["value"]["parent"] != true {
        return Err(format!("guest isolation: {first}"));
    }
    if first["value"]["label"] != "EXAMPLE · 中文 · local fixture" {
        return Err(format!("UTF-8 document decoded incorrectly: {first}"));
    }
    screenshot(&window, &output.join("widget-native-240.png")).await?;
    evaluate(&window, "document.getElementById('close').click(); true").await?;
    if app.get_webview_window(&label).is_none() {
        return Err("untrusted click closed widget".into());
    }
    let before = window.outer_position().map_err(|e| e.to_string())?;
    evaluate(&window, "document.getElementById('move').focus(); true").await?;
    input(
        &window,
        "Input.dispatchKeyEvent",
        json!({"type":"keyDown","key":"ArrowRight","code":"ArrowRight","windowsVirtualKeyCode":39}),
    )
    .await?;
    input(
        &window,
        "Input.dispatchKeyEvent",
        json!({"type":"keyUp","key":"ArrowRight","code":"ArrowRight","windowsVirtualKeyCode":39}),
    )
    .await?;
    let moved_at = Instant::now();
    while window.outer_position().map_err(|e| e.to_string())?.x == before.x {
        if moved_at.elapsed() > Duration::from_secs(3) {
            return Err("keyboard movement did not reach native window".into());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let moved = window.outer_position().map_err(|e| e.to_string())?;
    evaluate(
        &window,
        "document.querySelector('iframe').contentWindow.postMessage({type:'probe-edit'},'*'); true",
    )
    .await?;
    reading(&root, &record, json!({"sample":"editing"})).await?;
    input(
        &window,
        "Input.insertText",
        json!({"text":"编辑 · retained"}),
    )
    .await?;
    app.state::<MiniappRuntime>()
        .update_theme(
            &app,
            json!({"--touchai-color-text-primary":"rgb(5, 6, 7)","--touchai-radius-card":"1rem"}),
        )
        .await
        .map_err(str::to_string)?;
    let themed=reading(&root,&record,json!({"count":1,"color":"rgb(5, 6, 7)","form":"编辑 · retained","documentId":first["value"]["documentId"]})).await?;
    app.state::<MiniappRuntime>()
        .resize_widget(
            &app,
            &record.app_id,
            &record.instance_id,
            serde_json::from_value(json!("square-medium")).map_err(|e| e.to_string())?,
        )
        .await
        .map_err(str::to_string)?;
    let resized_at = Instant::now();
    loop {
        let bounds = evaluate(&window, "({width:innerWidth,height:innerHeight})").await?;
        if bounds == json!({"width":320,"height":320}) {
            break;
        }
        if resized_at.elapsed() > Duration::from_secs(5) {
            return Err(format!("resize did not settle: {bounds}"));
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    evaluate(&window,"document.querySelector('iframe').contentWindow.postMessage({type:'probe-snapshot',sample:'resized'},'*'); true").await?;
    let resized=reading(&root,&record,json!({"count":1,"sample":"resized","width":320,"height":288,"color":"rgb(5, 6, 7)","form":"编辑 · retained","documentId":first["value"]["documentId"]})).await?;
    screenshot(&window, &output.join("widget-native-320.png")).await?;
    let region = {
        use windows::Win32::{
            Foundation::HWND,
            Graphics::Gdi::{CreateRectRgn, DeleteObject, GetWindowRgn, PtInRegion, HGDIOBJ},
        };
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        unsafe {
            let r = CreateRectRgn(0, 0, 0, 0);
            let kind = GetWindowRgn(HWND(hwnd.0), r);
            let corner = PtInRegion(r, 0, 0).as_bool();
            let center = PtInRegion(r, 100, 100).as_bool();
            let _ = DeleteObject(HGDIOBJ(r.0));
            if corner || !center {
                return Err(format!(
                    "rounded native region missing: kind={},corner={corner},center={center}",
                    kind.0
                ));
            }
            json!({"kind":kind.0,"corner":corner,"center":center})
        }
    };
    let close=evaluate(&window,"(()=>{const r=document.getElementById('close').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()").await?;
    input(
        &window,
        "Input.dispatchMouseEvent",
        json!({"type":"mousePressed","button":"left","clickCount":1,"x":close["x"],"y":close["y"]}),
    )
    .await?;
    // Closing destroys the engine object that owns the command callback. Observe
    // window removal even when that final input acknowledgement cannot be delivered.
    let close_dispatch = input(&window,"Input.dispatchMouseEvent",json!({"type":"mouseReleased","button":"left","clickCount":1,"x":close["x"],"y":close["y"]})).await;
    let closed = Instant::now();
    while app.get_webview_window(&label).is_some() {
        if closed.elapsed() > Duration::from_secs(5) {
            return Err(format!("widget did not close: {close_dispatch:?}"));
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let startup = reopen_miniapp_window_for_tests(
        caller.as_ref(),
        record.app_id.clone(),
        record.instance_id.clone(),
        json!({}),
        false,
        "en-US",
    )
    .await;
    if startup != Err("INSTANCE_CLOSED") {
        return Err(format!("unselected startup restore result: {startup:?}"));
    }
    reopen_miniapp_window_for_tests(
        caller.as_ref(),
        record.app_id.clone(),
        record.instance_id.clone(),
        json!({}),
        true,
        "en-US",
    )
    .await
    .map_err(str::to_string)?;
    let reopened = reading(&root, &record, json!({"count":2,"width":320,"height":288})).await?;
    let reopened_window = app
        .get_webview_window(&label)
        .ok_or("reopened window missing")?;
    let reopened_close = evaluate(
        &reopened_window,
        "document.getElementById('close').getAttribute('aria-label')",
    )
    .await?;
    if reopened_close != "Close widget" {
        return Err(format!("English close label: {reopened_close}"));
    }
    screenshot(&reopened_window, &output.join("widget-native-reopened.png")).await?;
    Ok(
        json!({"first":first,"theme":themed,"resize":resized,"reopen":reopened,"shell":shell,"region":region,"keyboardMoveX":moved.x-before.x,"close":"host-button","closeDispatchError":close_dispatch.err(),"debugOpenMs":open_ms}),
    )
}

pub fn run() {
    let output=std::path::PathBuf::from(std::env::var_os("TOUCHAI_MINIAPP_ACCEPTANCE_OUTPUT").expect("Set TOUCHAI_MINIAPP_ACCEPTANCE_OUTPUT to an absolute scratch directory outside the checkout"));
    assert!(output.is_absolute(), "acceptance output must be absolute");
    std::fs::create_dir_all(&output).unwrap();
    let output = output.canonicalize().unwrap();
    let checkout = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .unwrap()
        .canonicalize()
        .unwrap();
    assert!(
        !output.starts_with(&checkout),
        "acceptance output must be outside the checkout"
    );
    let temp = tempfile::Builder::new()
        .prefix("widget-native-")
        .tempdir_in(&output)
        .unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", temp.path());
    let root = temp.path().join("data");
    let guest = include_str!("guest.html");
    let draft=drafts::save_draft(&root,&serde_json::from_value(json!({"manifest":{"manifestVersion":1,"id":"local.widget-probe","name":"Widget probe","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"permissions":["storage:instance"],"data":{"schemaVersion":1},"contributes":{"entries":[{"id":"main","title":"Widget probe","defaultMode":"desktop_widget","modes":{"desktop_widget":{"entry":"index.html","sizePresets":["square-small","square-medium"],"instancePolicy":"reuse"}}}]}},"files":{"index.html":guest}})).unwrap()).unwrap();
    let installed = drafts::publish_draft(&root, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &root,
        &management::EnableRequest {
            app_id: installed.record.app_id,
            expected_generation: 1,
            enabled: true,
            permissions: vec!["storage:instance".into()],
        },
    )
    .unwrap();
    let subject=serde_json::from_value(json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"desktop_widget"})).unwrap();
    let app = tauri::Builder::default()
        .manage(MiniappRuntime::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let _ = window
                    .state::<MiniappRuntime>()
                    .release_owner(window.label());
            }
        })
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External("about:blank".parse()?))
                .visible(false)
                .incognito(true)
                .build()?;
            let app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = tokio::time::timeout(
                    Duration::from_secs(60),
                    exercise(app.clone(), subject, root, output.clone()),
                )
                .await;
                let ok = matches!(&result, Ok(Ok(_)));
                let report = match result {
                    Ok(Ok(v)) => json!({"ok":true,"evidence":v}),
                    Ok(Err(e)) => json!({"ok":false,"error":e}),
                    Err(_) => json!({"ok":false,"error":"probe deadline"}),
                };
                std::fs::write(
                    output.join("report.json"),
                    serde_json::to_vec_pretty(&report).unwrap(),
                )
                .unwrap();
                println!("{report}");
                app.exit(if ok { 0 } else { 1 });
            });
            Ok(())
        })
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    app.run(|_, _| {});
    drop(temp);
}
