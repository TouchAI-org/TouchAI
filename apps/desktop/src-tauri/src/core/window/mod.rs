// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 窗口管理模块
//!
//! 包含主窗口、设置窗口的管理逻辑

pub mod computer_use_glow;
pub mod resize;
pub mod rounded_corners;
pub mod search;
pub mod search_host;
pub mod search_region;
pub mod settings;
pub mod status_reminder;
pub(crate) mod surface_recovery;
pub mod tray;
#[cfg(target_os = "linux")]
pub(crate) mod webkit_cors;
pub(crate) mod webview_defaults;
pub(crate) mod webview_recovery;

/// Transparent room reserved around floating windows for their CSS shadow.
pub(crate) const WINDOW_SHADOW_GUTTER: f64 = 24.0;

pub use search::{
    hide_search_window_on_main_thread, show_search_window_for_testing_on_main_thread,
    show_search_window_from_shortcut_on_main_thread, show_search_window_on_main_thread,
};
pub use settings::build_settings_window;

/// 获取 Tauri WebviewWindow 对应的 Win32 HWND。
#[cfg(target_os = "windows")]
pub(crate) fn window_hwnd<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<windows::Win32::Foundation::HWND, String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    let handle = window
        .window_handle()
        .map_err(|error| format!("Failed to get window handle: {error}"))?;

    match handle.as_ref() {
        RawWindowHandle::Win32(handle) => {
            Ok(windows::Win32::Foundation::HWND(handle.hwnd.get() as _))
        }
        _ => Err("Not a Win32 window".to_string()),
    }
}
