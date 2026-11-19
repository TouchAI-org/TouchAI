// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 剪贴板命令。

use tauri::State;

use crate::core::system::clipboard::{ClipboardPayload, ClipboardRuntime};

/// 读取当前剪贴板标准化 payload。
#[tauri::command]
pub async fn read_clipboard_payload(
    runtime: State<'_, ClipboardRuntime>,
) -> Result<Option<ClipboardPayload>, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.read_clipboard_payload())
        .await
        .map_err(|error| format!("Clipboard read task failed: {error}"))?
}

/// 消费一次快捷键授权的 auto-paste payload。
#[tauri::command]
pub async fn consume_shortcut_auto_paste_payload(
    runtime: State<'_, ClipboardRuntime>,
    max_age_ms: u64,
) -> Result<Option<ClipboardPayload>, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        runtime.consume_shortcut_auto_paste_payload(max_age_ms)
    })
    .await
    .map_err(|error| format!("Clipboard auto-paste task failed: {error}"))?
}

/// 将文本写入系统剪贴板。
#[tauri::command]
pub async fn write_clipboard_text(
    runtime: State<'_, ClipboardRuntime>,
    text: String,
) -> Result<(), String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.write_text(text))
        .await
        .map_err(|error| format!("Clipboard write task failed: {error}"))?
}
