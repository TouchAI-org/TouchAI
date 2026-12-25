//! Storage commands never accept arbitrary cleanup roots from the renderer.

use percent_encoding::percent_decode_str;
use std::path::PathBuf;
use tauri::{
    ipc::{Channel, InvokeBody, JavaScriptChannelId, Request},
    AppHandle, Emitter, Manager, Runtime, State, Webview, WebviewWindow,
};

use crate::core::{
    browser::BrowserRuntime,
    computer_use::{agent_desktop, cua_driver, storage::DriverStorage},
    storage::{
        location::{DataLocationInfo, DataLocationRuntime},
        operation::{OperationKind, OperationRuntime, OperationStatus},
        HistoryKind, PublishedAttachment, StorageCategory, StorageCleanupResult,
        StorageCleanupSelection, StorageItemsPage, StorageItemsQuery, StorageRuntime,
        StorageScanObserver, StorageScanProgress, StorageSummary,
    },
    system::clipboard::ClipboardRuntime,
};

const ATTACHMENT_TYPE_HEADER: &str = "x-touchai-attachment-type";
const ALIAS_SOURCE_PATH_HEADER: &str = "x-touchai-alias-source-path";

#[tauri::command]
pub fn data_operation_status<R: Runtime>(
    window: WebviewWindow<R>,
    operations: State<'_, OperationRuntime>,
) -> Result<Option<OperationStatus>, String> {
    allow_settings(&window)?;
    operations.status()
}

#[tauri::command]
pub fn data_operation_cancel<R: Runtime>(
    window: WebviewWindow<R>,
    operations: State<'_, OperationRuntime>,
    id: String,
) -> Result<(), String> {
    allow_settings(&window)?;
    operations.cancel(&id)
}

#[tauri::command]
pub fn data_operation_acknowledge<R: Runtime>(
    window: WebviewWindow<R>,
    operations: State<'_, OperationRuntime>,
    id: String,
) -> Result<(), String> {
    allow_settings(&window)?;
    operations.acknowledge(&id)?;
    window
        .emit("data-operation:changed", Option::<OperationStatus>::None)
        .map_err(|_| "storage_io_failed".to_string())
}

fn allow_settings<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if matches!(window.label(), "main" | "settings") {
        Ok(())
    } else {
        Err("storage_invalid_path".into())
    }
}

#[tauri::command]
pub async fn storage_get_location<R: Runtime>(
    window: WebviewWindow<R>,
    location: State<'_, DataLocationRuntime>,
) -> Result<DataLocationInfo, String> {
    allow_settings(&window)?;
    location.info()
}

#[tauri::command]
pub async fn storage_schedule_move<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    destination: PathBuf,
    operation_id: Option<String>,
) -> Result<DataLocationInfo, String> {
    allow_settings(&window)?;
    let lease = storage.exclusive().await?;
    let operations = app.state::<OperationRuntime>().inner().clone();
    tauri::async_runtime::spawn(async move {
        let _lease = lease;
        operations
            .run(
                operation_id,
                OperationKind::Move,
                async {
                    let database = app.state::<crate::core::database::DatabaseRuntime>();
                    app.state::<BrowserRuntime>().stop();
                    let drivers = app.state::<DriverStorage>();
                    let _drivers = drivers.maintenance()?;
                    cua_driver::shutdown();
                    agent_desktop::shutdown()
                        .await
                        .map_err(|_| "storage_busy")?;
                    app.state::<DataLocationRuntime>()
                        .prepare(destination, &database)
                        .await
                },
                |_| true,
            )
            .await
    })
    .await
    .map_err(|_| "storage_io_failed".to_string())?
}

#[tauri::command]
pub async fn storage_cancel_move<R: Runtime>(
    window: WebviewWindow<R>,
    location: State<'_, DataLocationRuntime>,
    operations: State<'_, OperationRuntime>,
) -> Result<DataLocationInfo, String> {
    allow_settings(&window)?;
    if operations
        .status()?
        .is_some_and(|status| matches!(status.state.as_str(), "running" | "cancelling"))
    {
        return Err("storage_busy".into());
    }
    let result = location.cancel()?;
    if let Some(status) = operations.status()? {
        if matches!(status.kind, OperationKind::Move) && status.state == "restart_required" {
            operations.complete_prepared_move_cancel(&status.id)?;
        }
    }
    Ok(result)
}

pub(crate) fn protected_paths<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<PathBuf>, String> {
    app.try_state::<ClipboardRuntime>()
        .map(|clipboard| clipboard.protected_paths())
        .unwrap_or_else(|| Ok(Vec::new()))
}

#[tauri::command]
pub async fn storage_scan<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    webview: Webview<R>,
    storage: State<'_, StorageRuntime>,
    progress: Option<JavaScriptChannelId>,
) -> Result<StorageSummary, String> {
    let channel: Option<Channel<StorageScanProgress>> =
        progress.map(|progress| progress.channel_on(webview));
    allow_settings(&window)?;
    let Some(channel) = channel else {
        return storage.scan(protected_paths(&app)?).await;
    };
    let observer =
        Some(Box::new(move |update| channel.send(update).is_ok()) as StorageScanObserver);
    storage
        .scan_with_progress(protected_paths(&app)?, observer)
        .await
}

#[tauri::command]
pub async fn storage_clear_items<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
) -> Result<(), String> {
    allow_settings(&window)?;
    storage.clear_items().await;
    Ok(())
}

#[tauri::command]
pub async fn storage_list_items<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    query: StorageItemsQuery,
) -> Result<StorageItemsPage, String> {
    allow_settings(&window)?;
    storage.list_items(query, protected_paths(&app)?).await
}

#[tauri::command]
pub async fn storage_cleanup_selected<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    selection: StorageCleanupSelection,
    operation_id: Option<String>,
) -> Result<StorageCleanupResult, String> {
    allow_settings(&window)?;
    selection.validate()?;
    let cache_only = selection.is_cache_only();
    let storage = storage.inner().clone();
    let operations = app.state::<OperationRuntime>().inner().clone();
    tauri::async_runtime::spawn(async move {
        operations
            .run(
                operation_id,
                OperationKind::Cleanup,
                async {
                    if cache_only {
                        let lease = storage.exclusive_cache().await?;
                        storage
                            .cleanup_selected_cache(selection, protected_paths(&app)?, lease)
                            .await
                    } else {
                        let lease = storage.exclusive().await?;
                        let drivers = app.state::<DriverStorage>();
                        let _drivers = if selection.categories.iter().any(|category| {
                            matches!(
                                category,
                                StorageCategory::Assets
                                    | StorageCategory::Recordings
                                    | StorageCategory::Database
                            )
                        }) {
                            let guard = drivers.maintenance()?;
                            cua_driver::shutdown();
                            agent_desktop::shutdown()
                                .await
                                .map_err(|_| "storage_busy")?;
                            Some(guard)
                        } else {
                            None
                        };
                        if selection.categories.contains(&StorageCategory::Browser) {
                            app.state::<BrowserRuntime>().stop();
                        }
                        storage
                            .cleanup_selected(selection, protected_paths(&app)?, lease)
                            .await
                    }
                },
                |result| result.restart_required,
            )
            .await
    })
    .await
    .map_err(|_| "storage_io_failed".to_string())?
}

#[tauri::command]
pub async fn storage_clear_history<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    kind: HistoryKind,
) -> Result<(), String> {
    allow_settings(&window)?;
    storage
        .clear_history_with_snapshot(kind, move || protected_paths(&app))
        .await
}

#[tauri::command]
pub async fn storage_hold<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    paths: Option<Vec<PathBuf>>,
) -> Result<String, String> {
    allow_settings(&window)?;
    storage.hold_with_paths(window.label(), paths).await
}

#[tauri::command]
pub async fn storage_pin_paths<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    allow_settings(&window)?;
    storage.pin_paths(window.label(), paths).await
}

#[tauri::command]
pub async fn storage_release<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    activity_id: String,
) -> Result<(), String> {
    allow_settings(&window)?;
    storage.release(window.label(), &activity_id).await
}

#[tauri::command]
pub async fn storage_publish_attachment<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    attachment_type: String,
    source_path: PathBuf,
    expected_hash: Option<String>,
    alias_source_path: Option<PathBuf>,
) -> Result<PublishedAttachment, String> {
    if window.label() != "main" {
        return Err("storage_invalid_path".into());
    }
    storage
        .publish_with_alias(
            attachment_type,
            source_path,
            expected_hash,
            alias_source_path,
        )
        .await
}

#[tauri::command]
pub async fn storage_publish_attachment_bytes<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    request: Request<'_>,
) -> Result<PublishedAttachment, String> {
    if window.label() != "main" {
        return Err("storage_invalid_path".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("storage_invalid_payload".into());
    };
    if bytes.len() > crate::core::storage::MAX_ATTACHMENT_BYTES {
        return Err("storage_payload_too_large".into());
    }
    let attachment_type = request
        .headers()
        .get(ATTACHMENT_TYPE_HEADER)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "storage_invalid_payload".to_string())?;
    if !matches!(attachment_type, "image" | "file") {
        return Err("storage_invalid_path".into());
    }
    let alias_source_path = request
        .headers()
        .get(ALIAS_SOURCE_PATH_HEADER)
        .map(|value| {
            let encoded = value
                .to_str()
                .map_err(|_| "storage_invalid_payload".to_string())?;
            let decoded = percent_decode_str(encoded)
                .decode_utf8()
                .map_err(|_| "storage_invalid_payload".to_string())?;
            Ok::<_, String>(PathBuf::from(decoded.as_ref()))
        })
        .transpose()?;
    storage
        .publish_bytes(
            attachment_type.to_string(),
            bytes.clone(),
            alias_source_path,
        )
        .await
}

#[tauri::command]
pub async fn storage_image_preview<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    hash: String,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("storage_invalid_path".into());
    }
    storage.image_preview(&hash).await
}

#[tauri::command]
pub async fn storage_copy_original_image<R: Runtime>(
    window: WebviewWindow<R>,
    storage: State<'_, StorageRuntime>,
    clipboard: State<'_, ClipboardRuntime>,
    hash: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("storage_invalid_path".into());
    }
    storage
        .copy_original_image(&hash, clipboard.inner().clone())
        .await
}
