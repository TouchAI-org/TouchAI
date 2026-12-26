// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use tauri::{Emitter, Manager, Runtime, Webview};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Semaphore;

use crate::core::{
    miniapp::{
        self,
        management::{
            self, EnableRequest, InstallRequest, InstalledApp, InstalledApps, RollbackRequest,
            UpdateRequest,
        },
        prepare::{EntryRequest, PreparedEntry},
        PackageCandidate, PackageInspection,
    },
    miniapp_runtime::{self, MiniappRuntime, RpcRequest, RuntimeStatus},
    system::paths::{app_directory_path, AppDirectory},
};

static INSPECTIONS: Semaphore = Semaphore::const_new(1);
#[path = "miniapp_inputs.rs"]
mod selected_input;
#[path = "miniapp_surfaces.rs"]
pub mod surfaces;

#[tauri::command]
pub async fn miniapp_read_configuration<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    revision_id: String,
) -> Result<management::configuration::Snapshot, String> {
    run_management(&webview, move |root| {
        management::configuration::read(root, &app_id, &revision_id)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_save_configuration<R: Runtime>(
    webview: Webview<R>,
    request: management::configuration::SaveRequest,
) -> Result<management::configuration::Snapshot, String> {
    let snapshot = run_management(&webview, move |root| {
        management::configuration::save(root, &request)
    })
    .await?;
    webview
        .state::<MiniappRuntime>()
        .configuration_changed(webview.app_handle(), &snapshot)
        .await
        .map_err(str::to_string)?;
    Ok(snapshot)
}

#[tauri::command]
pub async fn miniapp_export_backup<R: Runtime>(
    webview: Webview<R>,
    target_path: String,
) -> Result<(), String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    let snapshot =
        tauri::async_runtime::spawn_blocking(move || management::backup::prepare_export(&root))
            .await
            .map_err(|_| "MINIAPP_SCAN_ABORTED")?
            .map_err(str::to_string)?;
    webview
        .state::<crate::core::database::DatabaseRuntime>()
        .export_backup(snapshot.database_path().to_str().ok_or("MINIAPP_IO")?)
        .await?;
    tauri::async_runtime::spawn_blocking(move || {
        snapshot.finish(std::path::Path::new(&target_path))
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_import_backup<R: Runtime>(
    webview: Webview<R>,
    request: crate::core::database::types::DatabaseImportRequest,
) -> Result<(), String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    let source = request.source_path;
    let snapshot = tauri::async_runtime::spawn_blocking(move || {
        let snapshot = management::backup::prepare_import(std::path::Path::new(&source), &root)?;
        snapshot.publish(&root)?;
        Ok::<_, &'static str>(snapshot)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)?;
    webview
        .state::<crate::core::database::DatabaseRuntime>()
        .import_backup(crate::core::database::types::DatabaseImportRequest {
            source_path: snapshot
                .database_path()
                .to_str()
                .ok_or("MINIAPP_IO")?
                .to_owned(),
            mode: request.mode,
        })
        .await
        .map_err(|error| {
            // Keep diagnostics useful without recording imported paths, SQL or record contents.
            let stage = [
                ("当前仍有进行中的数据库事务", "active_transaction"),
                ("Failed to acquire sqlite connection", "connection"),
                ("Failed to attach import database", "attach"),
                ("Failed to begin import transaction", "begin"),
                ("Failed to commit import transaction", "commit"),
                ("Failed to detach import database", "detach"),
                ("Failed to snapshot import database", "snapshot"),
                ("Failed to validate import identities", "identities"),
                ("数据库存在重复的供应商或模型标识", "duplicate_identity"),
                ("导入数据库存在无效的外键引用", "foreign_key"),
            ]
            .into_iter()
            .find_map(|(prefix, stage)| error.starts_with(prefix).then_some(stage))
            .unwrap_or("validation_or_merge");
            log::warn!("Miniapp database restore failed at {stage}");
            "BACKUP_DATABASE_FAILED"
        })?;
    if let Some(analytics) = webview
        .app_handle()
        .try_state::<crate::core::analytics::AnalyticsRuntime>()
    {
        analytics
            .synchronize_after_restore()
            .await
            .map_err(|_| "BACKUP_RESTORE_UNCERTAIN")?;
    }
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "BACKUP_RESTORE_UNCERTAIN")?;
    Ok(())
}

#[tauri::command]
pub async fn miniapp_claim_ai<R: Runtime>(
    webview: Webview<R>,
) -> Result<Option<miniapp::ai::AiJob>, String> {
    if webview.label() != "main" || !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>();
    let job = runtime
        .ai
        .claim(std::time::Instant::now())
        .map_err(str::to_string)?;
    if let Some(job) = &job {
        if !runtime.ai_active(&job.id).await.map_err(str::to_string)? {
            return Ok(None);
        }
    }
    Ok(job)
}

#[tauri::command]
pub async fn miniapp_ai_active<R: Runtime>(
    webview: Webview<R>,
    id: String,
) -> Result<bool, String> {
    if webview.label() != "main" || !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    webview
        .state::<MiniappRuntime>()
        .ai_active(&id)
        .await
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_approve_ai<R: Runtime>(webview: Webview<R>, id: String) -> Result<(), String> {
    if webview.label() != "main" || !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    if !runtime.ai_active(&id).await.map_err(str::to_string)? {
        return Err("AI_CANCELLED".into());
    }
    runtime
        .ai
        .approve(&id, std::time::Instant::now())
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_complete_ai<R: Runtime>(
    webview: Webview<R>,
    id: String,
    result: miniapp::ai::AiCompletion,
) -> Result<(), String> {
    if webview.label() != "main" || !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    if matches!(result, miniapp::ai::AiCompletion::Answer { .. })
        && !runtime.ai_active(&id).await.map_err(str::to_string)?
    {
        return Err("AI_CANCELLED".into());
    }
    runtime
        .ai
        .complete(&id, result, std::time::Instant::now())
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_list_credentials<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    expected_generation: u64,
) -> Result<management::credentials::CredentialSnapshot, String> {
    run_management(&webview, move |root| {
        management::credentials::list(root, &app_id, expected_generation)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_save_credential<R: Runtime>(
    webview: Webview<R>,
    request: management::credentials::SaveCredentialRequest,
) -> Result<management::credentials::CredentialSnapshot, String> {
    run_management(&webview, move |root| {
        management::credentials::save(root, &request)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_list_presets<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    revision_id: String,
) -> Result<management::presets::PresetSnapshot, String> {
    run_authoring(&webview, move |root| {
        management::presets::list_presets(root, &app_id, &revision_id)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_save_preset<R: Runtime>(
    webview: Webview<R>,
    request: management::presets::SavePresetRequest,
) -> Result<management::presets::PresetSnapshot, String> {
    run_management(&webview, move |root| {
        management::presets::save_preset(root, &request)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_update_theme<R: Runtime>(
    webview: Webview<R>,
    theme: serde_json::Value,
) -> Result<(), String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    webview
        .state::<MiniappRuntime>()
        .inner()
        .update_theme(webview.app_handle(), theme)
        .await
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_list_drafts<R: Runtime>(
    webview: Webview<R>,
) -> Result<management::drafts::Drafts, String> {
    run_authoring(&webview, management::drafts::list_drafts).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftPreviewRequest {
    draft_id: String,
    digest: String,
    entry_id: String,
    mode: String,
    arguments: serde_json::Value,
    fixed_bindings: serde_json::Value,
}

#[tauri::command]
pub async fn miniapp_preview_draft<R: Runtime>(
    webview: Webview<R>,
    request: DraftPreviewRequest,
    theme: serde_json::Value,
) -> Result<miniapp::attachments::AttachedView, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    runtime.initialize(&webview).await.map_err(str::to_string)?;
    let owner = webview.label().to_owned();
    let epoch = runtime
        .attachments
        .owner_epoch(&owner)
        .map_err(str::to_string)?;
    run_management(&webview, move |root| {
        let (subject, package) = management::drafts::prepare_preview(
            root,
            &request.draft_id,
            &request.digest,
            &request.entry_id,
            &request.mode,
            &request.arguments,
            &request.fixed_bindings,
        )?;
        runtime
            .attachments
            .attach_preview_owned(&owner, epoch, subject, package, theme)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_read_draft<R: Runtime>(
    webview: Webview<R>,
    draft_id: String,
) -> Result<management::drafts::DraftSnapshot, String> {
    run_authoring(&webview, move |root| {
        management::drafts::read_draft(root, &draft_id)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_save_draft<R: Runtime>(
    webview: Webview<R>,
    request: management::drafts::SaveDraftRequest,
) -> Result<management::drafts::DraftSnapshot, String> {
    run_authoring(&webview, move |root| {
        management::drafts::save_draft(root, &request)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_edit_app<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    expected_generation: u64,
) -> Result<management::drafts::DraftSnapshot, String> {
    run_authoring(&webview, move |root| {
        management::drafts::edit_app(root, &app_id, expected_generation)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_publish_draft<R: Runtime>(
    webview: Webview<R>,
    draft_id: String,
    digest: String,
) -> Result<InstalledApp, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let installed = run_authoring(&webview, move |root| {
        management::drafts::publish_draft(root, &draft_id, &digest)
    })
    .await?;
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(installed)
}

fn trusted_settings_caller<R: Runtime>(webview: &Webview<R>) -> bool {
    webview.label() == "settings" && trusted_host_caller(webview)
}

fn trusted_host_caller<R: Runtime>(webview: &Webview<R>) -> bool {
    if !matches!(webview.label(), "settings" | "main") {
        return false;
    }
    let Ok(url) = webview.url() else {
        return false;
    };
    let local_origin = url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            (url.scheme(), url.host_str()),
            ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
        );
    if local_origin && matches!(url.path(), "/" | "/index.html") {
        return true;
    }
    #[cfg(debug_assertions)]
    if let Some(dev_url) = &webview.app_handle().config().build.dev_url {
        return url.origin() == dev_url.origin()
            && (url.path() == dev_url.path() || url.path() == "/index.html");
    }
    false
}

async fn run_management<R: Runtime, T: Send + 'static>(
    webview: &Webview<R>,
    operation: impl FnOnce(&std::path::Path) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, String> {
    if !trusted_settings_caller(webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    run_authoring(webview, operation).await
}

async fn run_authoring<R: Runtime, T: Send + 'static>(
    webview: &Webview<R>,
    operation: impl FnOnce(&std::path::Path) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, String> {
    if !trusted_host_caller(webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let data_root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        operation(&data_root)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_import_package<R: Runtime>(
    webview: Webview<R>,
) -> Result<Option<PackageCandidate>, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let (send, receive) = tokio::sync::oneshot::channel();
    webview
        .dialog()
        .file()
        .set_parent(&webview.window())
        .add_filter("Miniapp", &["miniapp"])
        .pick_file(move |selected| {
            // A cancelled IPC cannot release admission while its native picker is still open.
            let _ = send.send((selected, permit));
        });
    let (selected, permit) = receive.await.map_err(|_| "MINIAPP_SCAN_ABORTED")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let selected = selected.into_path().map_err(|_| "UNSAFE_PACKAGE")?;
    let data_root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        management::import_package(&data_root, &selected).map(Some)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_list_installed<R: Runtime>(
    webview: Webview<R>,
) -> Result<InstalledApps, String> {
    run_management(&webview, management::list_installed).await
}

#[tauri::command]
pub async fn miniapp_set_archived<R: Runtime>(
    webview: Webview<R>,
    request: management::ArchiveRequest,
) -> Result<InstalledApp, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let result = run_management(&webview, move |root| {
        management::set_archived(root, &request)
    })
    .await?;
    let revoked = runtime.revoke_app(webview.app_handle(), &result.record.app_id);
    let emitted = webview.app_handle().emit("miniapp-catalog-changed", ());
    revoked.map_err(str::to_string)?;
    emitted.map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_rename_app<R: Runtime>(
    webview: Webview<R>,
    request: management::RenameRequest,
) -> Result<InstalledApp, String> {
    let installed =
        run_management(&webview, move |root| management::rename_app(root, &request)).await?;
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(installed)
}

#[tauri::command]
pub async fn miniapp_export_package<R: Runtime>(
    webview: Webview<R>,
    request: management::ExportRequest,
) -> Result<Option<String>, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let (send, receive) = tokio::sync::oneshot::channel();
    webview
        .dialog()
        .file()
        .set_parent(&webview.window())
        .add_filter("Miniapp", &["miniapp"])
        .set_file_name("application.miniapp")
        .save_file(move |selected| {
            let _ = send.send((selected, permit));
        });
    let (selected, permit) = receive.await.map_err(|_| "MINIAPP_SCAN_ABORTED")?;
    let Some(selected) = selected else {
        return Ok(None);
    };
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let selected = selected.into_path().map_err(|_| "UNSAFE_PACKAGE")?;
    let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        management::export_package(&root, &request, &selected).map(Some)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_install_package<R: Runtime>(
    webview: Webview<R>,
    request: InstallRequest,
) -> Result<InstalledApp, String> {
    let installed = run_management(&webview, move |root| {
        management::install_package(root, &request)
    })
    .await?;
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(installed)
}

#[tauri::command]
pub async fn miniapp_update_package<R: Runtime>(
    webview: Webview<R>,
    request: UpdateRequest,
) -> Result<InstalledApp, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let result = run_management(&webview, move |root| {
        management::update_package(root, &request)
    })
    .await?;
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_rollback_package<R: Runtime>(
    webview: Webview<R>,
    request: RollbackRequest,
) -> Result<InstalledApp, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let result = run_management(&webview, move |root| {
        management::rollback_package(root, &request)
    })
    .await?;
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_runtime_status<R: Runtime>(
    webview: Webview<R>,
) -> Result<RuntimeStatus, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    match runtime.initialize(&webview).await {
        Ok(()) => Ok(RuntimeStatus {
            available: true,
            code: None,
        }),
        Err(code) => Ok(RuntimeStatus {
            available: false,
            code: Some(code),
        }),
    }
}

#[tauri::command]
pub async fn miniapp_set_enabled<R: Runtime>(
    webview: Webview<R>,
    request: EnableRequest,
) -> Result<InstalledApp, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    if request.enabled {
        runtime.initialize(&webview).await.map_err(str::to_string)?;
    }
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let app_id = request.app_id.clone();
    let enabled = request.enabled;
    let result = run_management(&webview, move |root| {
        management::set_enabled(root, &request)
    })
    .await?;
    if !enabled {
        runtime
            .revoke_app(webview.app_handle(), &app_id)
            .map_err(str::to_string)?;
    } else {
        runtime
            .restore_monitors(webview.app_handle())
            .await
            .map_err(str::to_string)?;
    }
    webview
        .app_handle()
        .emit("miniapp-catalog-changed", ())
        .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_attach<R: Runtime>(
    webview: Webview<R>,
    request: management::instances::OpenRequest,
    theme: serde_json::Value,
) -> Result<miniapp::attachments::AttachedView, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    // Conversation targets require database ownership checks in the conversation adapter.
    if request.mode == "conversation_app" {
        return Err("CONVERSATION_REQUIRED".into());
    }
    miniapp_runtime::attach(&webview, request, theme)
        .await
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_rpc<R: Runtime>(
    webview: Webview<R>,
    request: RpcRequest,
) -> Result<serde_json::Value, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let result = runtime
        .dispatch(
            webview.app_handle(),
            webview.label().to_owned(),
            request.clone(),
        )
        .await;
    Ok(miniapp_runtime::rpc_response(&request, result))
}

#[tauri::command]
pub fn miniapp_detach<R: Runtime>(webview: Webview<R>, nonce: String) -> Result<(), String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    webview
        .state::<MiniappRuntime>()
        .attachments
        .release(webview.label(), &nonce)
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_open_window<R: Runtime>(
    webview: Webview<R>,
    request: management::instances::OpenRequest,
    theme: serde_json::Value,
    selected_files: Option<Vec<selected_input::CachedSelection>>,
    locale: Option<String>,
) -> Result<management::instances::InstanceRecord, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let files = selected_input::capture(&webview, &request, selected_files).await?;
    miniapp_runtime::open_window(
        &webview,
        request,
        theme,
        files,
        locale.as_deref().unwrap_or("en-US"),
    )
    .await
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_list_instances<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
) -> Result<management::instances::InstanceList, String> {
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let mut result = run_authoring(&webview, move |root| {
        let mut list = management::instances::list_instances(root, &app_id)?;
        management::monitors::describe(root, &mut list)?;
        Ok(list)
    })
    .await?;
    for summary in &mut result.instances {
        if let Some(monitor) = &mut summary.monitor {
            monitor.running = runtime
                .monitors
                .running(&summary.instance.app_id, &summary.instance.instance_id)
                .map_err(str::to_string)?;
        }
        summary.running = runtime
            .attachments
            .instance_running(&summary.instance.app_id, &summary.instance.instance_id)
            .map_err(str::to_string)?;
        if summary.running && summary.instance.mode == "desktop_widget" {
            summary.widget_sizes = runtime
                .attachments
                .window_subject(&format!("miniapp-{}", summary.instance.instance_id))
                .map_err(str::to_string)?
                .1;
        }
    }
    Ok(result)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorStatus {
    record: management::monitors::MonitorRecord,
    running: bool,
}

#[tauri::command]
pub async fn miniapp_set_monitor<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    instance_id: String,
    expected_generation: u64,
    enabled: bool,
) -> Result<MonitorStatus, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let (subject, record) = run_management(&webview, move |root| {
        let subject = management::instances::get_instance(root, &app_id, &instance_id)?.instance;
        let record = management::monitors::toggle(root, &subject, expected_generation, enabled)?;
        Ok((subject, record))
    })
    .await?;
    runtime
        .monitors
        .stop(&subject.app_id, Some(&subject.instance_id))
        .map_err(str::to_string)?;
    if enabled {
        if let Err(code) = runtime
            .start_monitor(webview.app_handle(), subject.clone())
            .await
        {
            let subject = subject.clone();
            run_management(&webview, move |root| {
                management::monitors::toggle(root, &subject, record.generation, false)
            })
            .await
            .map_err(|_| "ACTIVATION_UNCERTAIN")?;
            return Err(code.into());
        }
    }
    let running = runtime
        .monitors
        .running(&subject.app_id, &subject.instance_id)
        .map_err(str::to_string)?;
    webview.app_handle().emit("miniapp-instance-changed",serde_json::json!({"appId":subject.app_id,"instanceId":subject.instance_id,"error":null})).map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(MonitorStatus { record, running })
}

#[tauri::command]
pub async fn miniapp_update_instance<R: Runtime>(
    webview: Webview<R>,
    request: management::instances::PreferenceRequest,
) -> Result<management::instances::InstancePreferences, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let _lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let app_id = request.app_id.clone();
    let instance_id = request.instance_id.clone();
    let result = run_authoring(&webview, move |root| {
        management::instances::update_preferences(root, &request)
    })
    .await?;
    if result.paused {
        runtime
            .stop_instance(webview.app_handle(), &app_id, &instance_id)
            .map_err(str::to_string)?;
    } else {
        runtime
            .restore_monitors(webview.app_handle())
            .await
            .map_err(str::to_string)?;
        if let Some(window) = webview
            .app_handle()
            .get_webview_window(&format!("miniapp-{instance_id}"))
        {
            window
                .set_always_on_top(result.pinned)
                .map_err(|_| "ACTIVATION_UNCERTAIN")?;
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_reopen_window<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    instance_id: String,
    theme: serde_json::Value,
    locale: Option<String>,
) -> Result<management::instances::InstanceRecord, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    miniapp_runtime::reopen_window(
        &webview,
        app_id,
        instance_id,
        theme,
        true,
        locale.as_deref().unwrap_or("en-US"),
    )
    .await
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_restore_windows<R: Runtime>(
    webview: Webview<R>,
    theme: serde_json::Value,
    locale: Option<String>,
) -> Result<management::instances::InstanceList, String> {
    if webview.label() != "main" || !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    if runtime
        .restoration
        .swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        return Ok(management::instances::InstanceList::default());
    }
    let mut result = match run_authoring(&webview, management::instances::restore_candidates).await
    {
        Ok(result) => result,
        Err(error) => {
            runtime
                .restoration
                .store(false, std::sync::atomic::Ordering::SeqCst);
            return Err(error);
        }
    };
    let monitoring = runtime
        .restore_monitors(webview.app_handle())
        .await
        .map_err(str::to_string)?;
    result.truncated |= monitoring.truncated;
    for diagnostic in monitoring.diagnostics {
        if result.diagnostics.len() < 64 {
            result.diagnostics.push(diagnostic);
        } else {
            result.truncated = true;
        }
    }
    for summary in &mut result.instances {
        let app_id = &summary.instance.app_id;
        let instance_id = &summary.instance.instance_id;
        match miniapp_runtime::reopen_window(
            &webview,
            app_id.clone(),
            instance_id.clone(),
            theme.clone(),
            false,
            locale.as_deref().unwrap_or("en-US"),
        )
        .await
        {
            Ok(_) => summary.running = true,
            Err(code) => {
                if result.diagnostics.len() < 64 {
                    result.diagnostics.push(miniapp::PackageDiagnostic {
                        package_path: format!("{app_id}/instances/{instance_id}"),
                        code,
                    });
                } else {
                    result.truncated = true;
                }
            }
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn miniapp_resize_widget<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    instance_id: String,
    size: miniapp::geometry::WidgetSize,
) -> Result<management::instances::InstancePreferences, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    webview
        .state::<MiniappRuntime>()
        .inner()
        .resize_widget(webview.app_handle(), &app_id, &instance_id, size)
        .await
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_save_placement<R: Runtime>(
    webview: Webview<R>,
    app_id: String,
    instance_id: String,
    expected_generation: u64,
) -> Result<management::instances::InstancePreferences, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let window = webview
        .app_handle()
        .get_webview_window(&format!("miniapp-{instance_id}"))
        .ok_or("INSTANCE_CLOSED")?;
    let scale = window.scale_factor().map_err(|_| "RUNTIME_UNAVAILABLE")?;
    let position = window
        .outer_position()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?
        .to_logical::<i32>(scale);
    let size = window
        .inner_size()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?
        .to_logical::<u32>(scale);
    run_authoring(&webview, move |root| {
        let saved = management::instances::get_instance(root, &app_id, &instance_id)?;
        management::instances::update_preferences(
            root,
            &management::instances::PreferenceRequest {
                app_id,
                instance_id,
                expected_generation,
                paused: saved.preferences.paused,
                restore: saved.preferences.restore,
                pinned: saved.preferences.pinned,
                placement: Some(management::instances::Placement {
                    x: position.x,
                    y: position.y,
                    width: size.width.clamp(240, 4096),
                    height: size.height.clamp(240, 4096),
                }),
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn miniapp_read_catalog<R: Runtime>(
    webview: Webview<R>,
) -> Result<InstalledApps, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        management::list_installed(&root)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_create_conversation<R: Runtime>(
    webview: Webview<R>,
    session_id: u64,
    mut request: management::instances::OpenRequest,
    selected_files: Option<Vec<selected_input::CachedSelection>>,
) -> Result<management::instances::ConversationReference, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    if session_id == 0 || session_id > 9_007_199_254_740_991 || request.mode != "conversation_app" {
        return Err("CONVERSATION_REQUIRED".into());
    }
    let database = webview
        .state::<crate::core::database::DatabaseRuntime>()
        .inner()
        .clone();
    let identity: Option<String> =
        sqlx::query_scalar("SELECT session_id FROM sessions WHERE id = ?")
            .bind(session_id as i64)
            .fetch_optional(database.pool())
            .await
            .map_err(|_| "MINIAPP_IO")?;
    request.conversation_id = Some(identity.ok_or("CONVERSATION_REQUIRED")?);
    let files = selected_input::capture(&webview, &request, selected_files).await?;
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let lifecycle = runtime
        .lifecycle
        .clone()
        .try_acquire_owned()
        .map_err(|_| "MINIAPP_BUSY")?;
    let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _lifecycle = lifecycle;
        let subject = management::instances::open_instance_with_files(&root, &request, &files)?;
        management::instances::create_conversation_reference(&root, &subject)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_list_results<R: Runtime>(
    webview: Webview<R>,
    part_id: u64,
) -> Result<management::instances::ConversationResults, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    if part_id == 0 || part_id > 9_007_199_254_740_991 {
        return Err("INVALID_PARAMS".into());
    }
    let database = webview
        .state::<crate::core::database::DatabaseRuntime>()
        .inner()
        .clone();
    let row: Option<(String, String)> = sqlx::query_as("SELECT p.data, s.session_id FROM message_parts p JOIN messages m ON m.id = p.message_id JOIN sessions s ON s.id = m.session_id WHERE p.id = ? AND p.type = 'miniapp' AND m.role = 'assistant'")
        .bind(part_id as i64).fetch_optional(database.pool()).await.map_err(|_| "MINIAPP_IO")?;
    let (data, identity) = row.ok_or("CONVERSATION_REQUIRED")?;
    if data.len() > 262144 {
        return Err("INVALID_RECORD".into());
    }
    let reference: management::instances::ConversationReference =
        serde_json::from_str(&data).map_err(|_| "INVALID_RECORD")?;
    if reference.conversation_id != identity {
        return Err("CONVERSATION_REQUIRED".into());
    }
    run_authoring(&webview, move |root| {
        management::instances::list_results(root, &reference)
    })
    .await
}

#[tauri::command]
pub async fn miniapp_attach_conversation<R: Runtime>(
    webview: Webview<R>,
    part_id: u64,
    theme: serde_json::Value,
) -> Result<miniapp::attachments::AttachedView, String> {
    if !trusted_host_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    if part_id == 0 || part_id > 9_007_199_254_740_991 {
        return Err("INVALID_PARAMS".into());
    }
    let database = webview
        .state::<crate::core::database::DatabaseRuntime>()
        .inner()
        .clone();
    let row:Option<(String,String)>=sqlx::query_as("SELECT p.data, s.session_id FROM message_parts p JOIN messages m ON m.id = p.message_id JOIN sessions s ON s.id = m.session_id WHERE p.id = ? AND p.type = 'miniapp' AND m.role = 'assistant'")
        .bind(part_id as i64).fetch_optional(database.pool()).await.map_err(|_|"MINIAPP_IO")?;
    let (data, identity) = row.ok_or("CONVERSATION_REQUIRED")?;
    if data.len() > 262144 {
        return Err("INVALID_RECORD".into());
    }
    let reference = serde_json::from_str(&data).map_err(|_| "INVALID_RECORD")?;
    miniapp_runtime::attach_conversation(&webview, reference, identity, theme)
        .await
        .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_inspect_packages<R: Runtime>(
    webview: Webview<R>,
) -> Result<PackageInspection, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let data_root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        // Keep the permit until filesystem work ends, even if the caller goes away.
        let _permit = permit;
        miniapp::inspect_packages(&data_root)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}

#[tauri::command]
pub async fn miniapp_prepare_entry<R: Runtime>(
    webview: Webview<R>,
    request: EntryRequest,
) -> Result<PreparedEntry, String> {
    if !trusted_settings_caller(&webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    let permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    let data_root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        miniapp::prepare::prepare_entry(&data_root, &request)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    .map_err(str::to_string)
}
