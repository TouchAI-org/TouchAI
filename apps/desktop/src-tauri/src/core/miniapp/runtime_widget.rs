// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::widget::{Direction, WidgetAction, WidgetMessage};
use windows::Win32::{
    Foundation::RECT,
    Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn, HGDIOBJ},
    UI::WindowsAndMessaging::GetClientRect,
};

pub(super) async fn round_window<R: Runtime>(
    view: &Webview<R>,
    radius: f64,
) -> InspectionResult<()> {
    if !radius.is_finite() || !(4.0..=32.0).contains(&radius) {
        return Err("INVALID_PARAMS");
    }
    let scale = view
        .window()
        .scale_factor()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?;
    let diameter = (radius * 2.0 * scale).round() as i32;
    let hwnd = view.window().hwnd().map_err(|_| "RUNTIME_UNAVAILABLE")?.0 as usize;
    let (send, receive) = tokio::sync::oneshot::channel();
    view.with_webview(move |_platform| {
        let result = (|| -> windows_core::Result<()> {
            unsafe {
                let hwnd = windows::Win32::Foundation::HWND(hwnd as *mut _);
                let mut rect = RECT::default();
                GetClientRect(hwnd, &mut rect)?;
                let region =
                    CreateRoundRectRgn(0, 0, rect.right + 1, rect.bottom + 1, diameter, diameter);
                if region.is_invalid() {
                    return Err(windows_core::Error::from_thread());
                }
                if SetWindowRgn(hwnd, Some(region), true) == 0 {
                    let error = windows_core::Error::from_thread();
                    let _ = DeleteObject(HGDIOBJ(region.0));
                    return Err(error);
                }
                Ok(())
            }
        })();
        let _ = send.send(result.map_err(|_| "RUNTIME_UNAVAILABLE"));
    })
    .map_err(|_| "INSTANCE_CLOSED")?;
    receive.await.map_err(|_| "INSTANCE_CLOSED")?
}

pub(super) async fn handle<R: Runtime>(
    runtime: &MiniappRuntime,
    view: &Webview<R>,
    source: &str,
    message: WidgetMessage,
) -> InspectionResult<()> {
    if message.channel != "touchai-widget-shell" {
        return Err("INVALID_PARAMS");
    }
    let subject = runtime
        .attachments
        .widget_subject(view.label(), source, &message.nonce)?;
    match message.payload {
        WidgetAction::Rpc { request } => {
            let request: RpcRequest =
                serde_json::from_value(request).map_err(|_| "INVALID_PARAMS")?;
            if runtime.attachments.subject(view.label(), &request.nonce)? != subject {
                return Err("MINIAPP_CALLER_DENIED");
            }
            let result = runtime
                .dispatch(view.app_handle(), view.label().to_owned(), request.clone())
                .await;
            platform::post_message(view, rpc_response(&request, result)).await
        }
        WidgetAction::Drag => view
            .window()
            .start_dragging()
            .map_err(|_| "RUNTIME_UNAVAILABLE"),
        WidgetAction::Close => view.window().close().map_err(|_| "RUNTIME_UNAVAILABLE"),
        WidgetAction::Style { radius } => round_window(view, radius).await,
        WidgetAction::Ready { radius } => {
            round_window(view, radius).await?;
            view.emit_to(
                tauri::EventTarget::WebviewWindow {
                    label: view.label().to_owned(),
                },
                "miniapp-widget-ready",
                message.nonce,
            )
            .map_err(|_| "RUNTIME_UNAVAILABLE")
        }
        WidgetAction::Move { direction } => {
            let window = view
                .app_handle()
                .get_webview_window(view.label())
                .ok_or("INSTANCE_CLOSED")?;
            let mut placement = placement_runtime::current_placement(&window)?;
            // Keyboard movement follows the existing logical placement coordinate system.
            match direction {
                Direction::Left => placement.x = placement.x.saturating_sub(16),
                Direction::Right => placement.x = placement.x.saturating_add(16),
                Direction::Up => placement.y = placement.y.saturating_sub(16),
                Direction::Down => placement.y = placement.y.saturating_add(16),
            }
            placement_runtime::restore_visible(&window, Some(&placement))
        }
    }
}
