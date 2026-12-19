// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 知识库本机桥命令。

use tauri::{AppHandle, Emitter, Runtime, State};

use base64::Engine as _;

use crate::core::knowledge::extension_host::{self, ExtensionHostStatus};
use crate::core::knowledge::index_store;
use crate::core::knowledge::models::{self, KnowledgeModelRuntime, ModelStatus};
use crate::core::knowledge::originals;
use crate::core::knowledge::KnowledgeBridgeRuntime;
use crate::core::storage::StorageRuntime;

// Knowledge writes share the storage gate that a data-location move takes exclusively, so they
// wait for the move instead of landing in a directory that is about to move. Reads stay ungated:
// keyword and semantic search must keep working while the data location moves.

/// The main window reports the outcome of one capture event. The bridge correlates it
/// with the waiting native request; an unknown or expired id is rejected.
#[tauri::command]
pub fn knowledge_capture_result(
    runtime: State<'_, KnowledgeBridgeRuntime>,
    request_id: String,
    item_id: Option<String>,
    code: Option<String>,
    already_saved: bool,
) -> Result<(), String> {
    runtime.complete(&request_id, item_id, code, already_saved)
}

#[tauri::command]
pub async fn knowledge_original_save(
    storage: State<'_, StorageRuntime>,
    item_id: String,
    mime: String,
    sha256: String,
    payload: String,
) -> Result<String, String> {
    let _access = storage.access().await;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|_| "knowledge_original_invalid_base64".to_string())?;
    tauri::async_runtime::spawn_blocking(move || originals::save(&item_id, &mime, &sha256, &bytes))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_original_delete(
    storage: State<'_, StorageRuntime>,
    item_id: String,
) -> Result<(), String> {
    let _access = storage.access().await;
    tauri::async_runtime::spawn_blocking(move || originals::delete(&item_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_index_load(model_id: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let spec = models::find(&model_id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        index_store::load(spec).map(|payload| {
            payload.map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes))
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_index_save(
    storage: State<'_, StorageRuntime>,
    model_id: String,
    payload: String,
    chunks: u32,
    built_at: String,
) -> Result<(), String> {
    let _access = storage.access().await;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.as_bytes())
        .map_err(|_| "knowledge_index_invalid_base64".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let spec = models::find(&model_id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        index_store::save(spec, &bytes, chunks, &built_at)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_index_status(model_id: String) -> Result<index_store::IndexStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let spec = models::find(&model_id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        index_store::status(spec)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_index_remove<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, StorageRuntime>,
    model_id: String,
) -> Result<(), String> {
    let _access = storage.access().await;
    tauri::async_runtime::spawn_blocking(move || index_store::remove_by_id(&model_id))
        .await
        .map_err(|error| error.to_string())??;
    app.emit("knowledge-index-invalidate", "content")
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn knowledge_embed_texts(
    runtime: State<'_, KnowledgeModelRuntime>,
    model_id: String,
    texts: Vec<String>,
) -> Result<Vec<Vec<f32>>, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.embed(&model_id, &texts))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_model_status(
    runtime: State<'_, KnowledgeModelRuntime>,
) -> Result<Vec<ModelStatus>, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        models::MODELS
            .iter()
            .map(|spec| runtime.status(spec.id))
            .collect()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_model_select<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, StorageRuntime>,
    runtime: State<'_, KnowledgeModelRuntime>,
    id: String,
) -> Result<(), String> {
    // Selecting writes the active-model file under the data root, so it waits for a move.
    let _access = storage.access().await;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.select(&id))
        .await
        .map_err(|error| error.to_string())??;
    // A different model pairs with a different index, so the old pairing keeps serving
    // until the new index is ready; the reader swaps both together.
    app.emit("knowledge-index-invalidate", "model")
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn knowledge_model_install(
    storage: State<'_, StorageRuntime>,
    runtime: State<'_, KnowledgeModelRuntime>,
    id: String,
) -> Result<(), String> {
    let _access = storage.access().await;
    let spec = models::find(&id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.install(spec.id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_model_remove<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, StorageRuntime>,
    runtime: State<'_, KnowledgeModelRuntime>,
    id: String,
) -> Result<(), String> {
    let _access = storage.access().await;
    let spec = models::find(&id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.remove(spec.id))
        .await
        .map_err(|error| error.to_string())??;
    app.emit("knowledge-index-invalidate", "content")
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn knowledge_model_cleanup_preview(
    runtime: State<'_, KnowledgeModelRuntime>,
) -> Result<u64, String> {
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.cleanup_preview())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_model_cleanup(
    storage: State<'_, StorageRuntime>,
    runtime: State<'_, KnowledgeModelRuntime>,
) -> Result<u64, String> {
    let _access = storage.access().await;
    let runtime = runtime.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runtime.cleanup())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_extension_host_status() -> Result<ExtensionHostStatus, String> {
    tauri::async_runtime::spawn_blocking(extension_host::status)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn knowledge_extension_host_register() -> Result<ExtensionHostStatus, String> {
    tauri::async_runtime::spawn_blocking(extension_host::register)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn knowledge_extension_host_unregister() -> Result<ExtensionHostStatus, String> {
    tauri::async_runtime::spawn_blocking(extension_host::unregister)
        .await
        .map_err(|error| error.to_string())?
}
