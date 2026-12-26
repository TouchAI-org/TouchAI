// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::miniapp::{
    attachments::{AttachedView, AttachmentRegistry},
    management::instances::{self, OpenRequest, StateScope},
    network,
    notifications::{NotificationBudget, NotificationRequest},
    parameters::bounded_json,
    InspectionResult,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Emitter, Listener, Manager, Runtime, Webview, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

#[path = "runtime_ai.rs"]
mod ai_runtime;
#[path = "runtime_files.rs"]
mod file_runtime;
#[path = "runtime_monitors.rs"]
mod monitor_runtime;
#[path = "runtime_placement.rs"]
mod placement_runtime;
#[cfg(windows)]
#[path = "runtime_windows.rs"]
mod platform;
#[path = "runtime_surfaces.rs"]
mod surface_runtime;
#[cfg(windows)]
#[path = "runtime_widget.rs"]
mod widget_runtime;

#[derive(Clone)]
pub struct MiniappRuntime {
    pub attachments: Arc<AttachmentRegistry>,
    pub ai: Arc<super::miniapp::ai::AiBroker>,
    pub monitors: Arc<super::miniapp::monitor_jobs::MonitorJobs>,
    pub surfaces: Arc<super::miniapp::surfaces::SurfaceBroker>,
    ai_checks: Arc<Semaphore>,
    surface_checks: Arc<Semaphore>,
    calls: Arc<Semaphore>,
    network_calls: Arc<Semaphore>,
    monitor_checks: Arc<Semaphore>,
    notifications: Arc<NotificationBudget>,
    file_dialogs: Arc<Semaphore>,
    file_budget: Arc<super::miniapp::files::DialogBudget>,
    placements: Arc<std::sync::Mutex<placement_runtime::PlacementQueue>>,
    initialization: Arc<Semaphore>,
    pub lifecycle: Arc<Semaphore>,
    pub restoration: Arc<std::sync::atomic::AtomicBool>,
}

impl Default for MiniappRuntime {
    fn default() -> Self {
        Self {
            attachments: Arc::new(AttachmentRegistry::default()),
            ai: Arc::new(super::miniapp::ai::AiBroker::default()),
            monitors: Arc::new(super::miniapp::monitor_jobs::MonitorJobs::default()),
            surfaces: Arc::new(super::miniapp::surfaces::SurfaceBroker::default()),
            ai_checks: Arc::new(Semaphore::new(1)),
            surface_checks: Arc::new(Semaphore::new(1)),
            calls: Arc::new(Semaphore::new(8)),
            network_calls: Arc::new(Semaphore::new(2)),
            monitor_checks: Arc::new(Semaphore::new(1)),
            notifications: Arc::new(NotificationBudget::default()),
            file_dialogs: Arc::new(Semaphore::new(1)),
            file_budget: Arc::new(super::miniapp::files::DialogBudget::default()),
            placements: Arc::new(std::sync::Mutex::new(
                placement_runtime::PlacementQueue::default(),
            )),
            initialization: Arc::new(Semaphore::new(1)),
            lifecycle: Arc::new(Semaphore::new(1)),
            restoration: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub available: bool,
    pub code: Option<&'static str>,
}

impl MiniappRuntime {
    pub async fn configuration_changed<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        snapshot: &super::miniapp::management::configuration::Snapshot,
    ) -> InspectionResult<()> {
        let mut failed = false;
        for (owner, nonce) in self.attachments.configuration_targets(&snapshot.app_id)? {
            let payload = json!({"nonce":nonce,"schemaDigest":snapshot.schema_digest,"generation":snapshot.generation});
            if owner.starts_with("miniapp-") {
                if let Some(window) = app.get_webview_window(&owner) {
                    #[cfg(windows)]
                    {
                        failed |= platform::post_message(window.as_ref(), json!({"channel":"touchai-miniapp","nonce":nonce,"type":"configuration-changed","schemaDigest":snapshot.schema_digest,"generation":snapshot.generation})).await.is_err();
                    }
                    #[cfg(not(windows))]
                    {
                        let _ = window;
                        failed = true;
                    }
                }
            } else {
                failed |= app
                    .emit_to(&owner, "miniapp-configuration-changed", payload)
                    .is_err();
            }
        }
        if failed {
            Err("CONFIGURATION_UPDATE_UNCERTAIN")
        } else {
            Ok(())
        }
    }

    async fn window_operation(
        &self,
    ) -> InspectionResult<(OwnedSemaphorePermit, OwnedSemaphorePermit)> {
        let admission = self
            .calls
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        // Automatic placement uses the same lifecycle guard. Admit bounded work
        // before waiting so a routine save cannot randomly reject a window action.
        let lifecycle = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            self.lifecycle.clone().acquire_owned(),
        )
        .await
        .map_err(|_| "MINIAPP_BUSY")?
        .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Ok((admission, lifecycle))
    }

    pub async fn update_theme<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        theme: Value,
    ) -> InspectionResult<()> {
        super::miniapp::theme::validate_runtime_theme(&theme)?;
        let _permit = self
            .calls
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        for (owner, nonce) in self.attachments.window_theme_targets()? {
            if let Some(window) = app.get_webview_window(&owner) {
                #[cfg(windows)]
                platform::post_message(window.as_ref(),json!({"channel":"touchai-visual-reply","nonce":nonce,"type":"theme","value":theme})).await?;
                #[cfg(not(windows))]
                {
                    let _ = (window, nonce);
                    return Err("RUNTIME_UNSUPPORTED");
                }
            }
        }
        Ok(())
    }
    pub async fn initialize<R: Runtime>(&self, webview: &Webview<R>) -> InspectionResult<()> {
        if self.attachments.owner_epoch(webview.label()).is_ok() {
            return Ok(());
        }
        let _permit = self
            .initialization
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        #[cfg(windows)]
        {
            let epoch = self.attachments.begin_owner(webview.label())?;
            if let Err(code) = platform::install(webview, self.clone()).await {
                self.attachments.release_owner(webview.label())?;
                return Err(code);
            }
            self.attachments.ready_owner(webview.label(), epoch)
        }
        #[cfg(not(windows))]
        {
            Err("RUNTIME_UNSUPPORTED")
        }
    }

    pub fn release_owner(&self, owner: &str) -> InspectionResult<()> {
        let cancelled = if owner == "main" {
            self.ai.cancel_host()
        } else {
            Ok(())
        };
        let released = self.attachments.release_owner(owner);
        cancelled.and(released)
    }

    pub fn revoke_app<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        app_id: &str,
    ) -> InspectionResult<()> {
        self.monitors.stop(app_id, None)?;
        let owners = self.attachments.owners_for_app(app_id)?;
        for owner in &owners {
            self.capture_window(app, owner);
        }
        self.attachments.revoke_app(app_id)?;
        let mut failed = false;
        for owner in owners {
            if owner.starts_with("miniapp-") {
                if let Some(window) = app.get_webview_window(&owner) {
                    failed |= window.destroy().is_err();
                }
            } else {
                failed |= app.emit_to(&owner, "miniapp-revoked", app_id).is_err();
            }
        }
        if failed {
            Err("ACTIVATION_UNCERTAIN")
        } else {
            Ok(())
        }
    }

    pub fn stop_instance<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        app_id: &str,
        instance_id: &str,
    ) -> InspectionResult<()> {
        self.monitors.stop(app_id, Some(instance_id))?;
        self.capture_window(app, &format!("miniapp-{instance_id}"));
        let owners = self.attachments.revoke_instance(app_id, instance_id)?;
        let mut failed = false;
        for owner in owners {
            if owner.starts_with("miniapp-") {
                if let Some(window) = app.get_webview_window(&owner) {
                    failed |= window.destroy().is_err();
                }
            } else {
                failed |= app
                    .emit_to(
                        &owner,
                        "miniapp-instance-stopped",
                        json!({"appId":app_id,"instanceId":instance_id}),
                    )
                    .is_err();
            }
        }
        if failed {
            Err("ACTIVATION_UNCERTAIN")
        } else {
            Ok(())
        }
    }

    pub async fn dispatch<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        owner: String,
        request: RpcRequest,
    ) -> InspectionResult<Value> {
        if request.channel != "touchai-miniapp"
            || request.kind != "request"
            || request.id.len() > 64
            || uuid::Uuid::parse_str(&request.id).is_err()
        {
            return Err("INVALID_PARAMS");
        }
        bounded_json(&request.params, "INVALID_PARAMS")?;
        if request.method == "ai.cancel" {
            return self.dispatch_ai(app, owner, request).await;
        }
        if request.method == "surface.cancel" {
            return self.dispatch_surface(app, owner, request).await;
        }
        let permit = self
            .calls
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        if request.method == "ai.request" {
            let _permit = permit;
            return self.dispatch_ai(app, owner, request).await;
        }
        if request.method == "surface.open" {
            let _permit = permit;
            return self.dispatch_surface(app, owner, request).await;
        }
        if request.method == "network.request" {
            let _permit = permit;
            return self.dispatch_network(&owner, &request).await;
        }
        if matches!(
            request.method.as_str(),
            "files.select" | "files.read" | "files.release" | "files.export"
        ) {
            let _permit = permit;
            return self.dispatch_files(app, owner, request).await;
        }
        let attachments = self.attachments.clone();
        let notifications = self.notifications.clone();
        let identifier = app.config().identifier.clone();
        let lifecycle = if matches!(
            request.method.as_str(),
            "notifications.send" | "conversation.publish"
        ) {
            Some(
                self.lifecycle
                    .clone()
                    .try_acquire_owned()
                    .map_err(|_| "MINIAPP_BUSY")?,
            )
        } else {
            None
        };
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            let _lifecycle = lifecycle;
            let subject = attachments.subject(&owner, &request.nonce)?;
            let root = crate::core::system::paths::app_directory_path(
                crate::core::system::paths::AppDirectory::Data,
            )
            .map_err(|_| "MINIAPP_IO")?;
            let state = match request.method.as_str() {
                "configuration.read" => {
                    if request.params != json!({}) { return Err("INVALID_PARAMS"); }
                    let snapshot = super::miniapp::management::configuration::read_guest(&root, &subject)?;
                    attachments.subject(&owner, &request.nonce)?;
                    return Ok(json!({"schemaDigest":snapshot.schema_digest,"generation":snapshot.generation,"value":snapshot.value}));
                }
                "monitor.read" => {
                    if request.params != json!({}) {
                        return Err("INVALID_PARAMS");
                    }
                    return serde_json::to_value(super::miniapp::management::monitors::read_guest(
                        &root, &subject,
                    )?)
                    .map_err(|_| "INVALID_RECORD");
                }
                "conversation.publish" => {
                    let params: instances::PublishResult =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    attachments.subject(&owner, &request.nonce)?;
                    return serde_json::to_value(instances::publish_result(
                        &root, &subject, &params,
                    )?)
                    .map_err(|_| "INVALID_RECORD");
                }
                "notifications.send" => {
                    let params: NotificationRequest =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    params.validate()?;
                    let name =
                        instances::authorized_app_name(&root, &subject, "notifications:send")?;
                    notifications.admit(&subject.app_id, std::time::Instant::now())?;
                    attachments.subject(&owner, &request.nonce)?;
                    #[cfg(windows)]
                    platform::send_notification(&identifier, &name, &params.body)?;
                    #[cfg(not(windows))]
                    {
                        let _ = (identifier, name);
                        return Err("RUNTIME_UNSUPPORTED");
                    }
                    #[cfg(windows)]
                    return Ok(json!({"queued":true}));
                }
                "storage.read" => {
                    let params: ReadState =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    instances::read_state(&root, &subject, params.scope)?
                }
                "storage.write" => {
                    let params: WriteState =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    instances::write_state(
                        &root,
                        &subject,
                        params.scope,
                        params.expected_generation,
                        params.value,
                    )?
                }
                _ => return Err("METHOD_UNAVAILABLE"),
            };
            serde_json::to_value(state).map_err(|_| "INVALID_RECORD")
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    }

    async fn dispatch_network(&self, owner: &str, request: &RpcRequest) -> InspectionResult<Value> {
        let _permit = self
            .network_calls
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        let params: network::HttpRequest =
            serde_json::from_value(request.params.clone()).map_err(|_| "INVALID_PARAMS")?;
        let (subject, origins) = self.attachments.begin_network(owner, &request.nonce)?;
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let authorize = || {
            let root = root.clone();
            let subject = subject.clone();
            async move {
                tauri::async_runtime::spawn_blocking(move || {
                    instances::check_capability(&root, &subject, "network:request")
                })
                .await
                .map_err(|_| "MINIAPP_SCAN_ABORTED")?
            }
        };
        let operation = async {
            authorize().await?;
            let resolved = network::resolve(params, &origins).await?;
            authorize().await?;
            let credential_root = root.clone();
            let credential_subject = subject.clone();
            let origin = resolved.origin();
            let authorization = tauri::async_runtime::spawn_blocking(move || {
                super::miniapp::management::credentials::authorization(
                    &credential_root,
                    &credential_subject,
                    &origin,
                )
            })
            .await
            .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
            self.attachments.subject(owner, &request.nonce)?;
            let response = network::send(resolved, authorization).await?;
            authorize().await?;
            let value = serde_json::to_value(response).map_err(|_| "INVALID_RECORD")?;
            bounded_json(&value, "NETWORK_RESPONSE_LIMIT")?;
            Ok(value)
        };
        tokio::pin!(operation);
        let mut cancellation = tokio::time::interval(std::time::Duration::from_millis(100));
        let timeout = tokio::time::sleep(std::time::Duration::from_secs(8));
        tokio::pin!(timeout);
        loop {
            tokio::select! {
                result = &mut operation => {
                    self.attachments.subject(owner,&request.nonce)?;
                    return result;
                },
                _ = cancellation.tick() => { self.attachments.subject(owner,&request.nonce)?; },
                _ = &mut timeout => return Err("NETWORK_TIMEOUT"),
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RpcRequest {
    pub channel: String,
    pub nonce: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub method: String,
    pub params: Value,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadState {
    scope: StateScope,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WriteState {
    scope: StateScope,
    expected_generation: u64,
    value: Value,
}

pub fn rpc_response(request: &RpcRequest, result: InspectionResult<Value>) -> Value {
    match result {
        Ok(value) => {
            json!({"channel":"touchai-miniapp","nonce":request.nonce,"type":"response","id":request.id,"ok":true,"value":value})
        }
        Err(code) => {
            json!({"channel":"touchai-miniapp","nonce":request.nonce,"type":"response","id":request.id,"ok":false,"code":code})
        }
    }
}

pub async fn attach<R: Runtime>(
    webview: &Webview<R>,
    request: OpenRequest,
    theme: Value,
) -> InspectionResult<AttachedView> {
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let (permit, lifecycle) = runtime.window_operation().await?;
    runtime.initialize(webview).await?;
    let owner = webview.label().to_owned();
    let epoch = runtime.attachments.owner_epoch(&owner)?;
    let root = crate::core::system::paths::app_directory_path(
        crate::core::system::paths::AppDirectory::Data,
    )
    .map_err(|_| "MINIAPP_IO")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let _lifecycle = lifecycle;
        let subject = instances::open_instance(&root, &request)?;
        let prepared = instances::prepare_instance(&root, &subject)?;
        runtime
            .attachments
            .attach_owned(&owner, epoch, subject, prepared, theme)
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")?
}

pub async fn open_window<R: Runtime>(
    caller: &Webview<R>,
    request: OpenRequest,
    theme: Value,
    files: Vec<super::miniapp::files::FileSnapshot>,
    locale: &str,
) -> InspectionResult<instances::InstanceRecord> {
    if !["standalone_tool", "desktop_widget"].contains(&request.mode.as_str()) {
        return Err("MODE_UNSUPPORTED");
    }
    let runtime = caller.state::<MiniappRuntime>().inner().clone();
    let (permit, _lifecycle) = runtime.window_operation().await?;
    runtime.initialize(caller).await?;
    let caller_epoch = runtime.attachments.owner_epoch(caller.label())?;
    let root = crate::core::system::paths::app_directory_path(
        crate::core::system::paths::AppDirectory::Data,
    )
    .map_err(|_| "MINIAPP_IO")?;
    let (subject, prepared, preferences) = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let subject = instances::open_instance_with_files(&root, &request, &files)?;
        let prepared = instances::prepare_instance(&root, &subject)?;
        let preferences =
            instances::get_instance(&root, &subject.app_id, &subject.instance_id)?.preferences;
        Ok::<_, &'static str>((subject, prepared, preferences))
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
    if runtime.attachments.owner_epoch(caller.label())? != caller_epoch {
        return Err("INSTANCE_CLOSED");
    }
    open_prepared_window(
        caller,
        &runtime,
        subject,
        prepared,
        preferences,
        theme,
        true,
        locale,
    )
    .await
}

pub async fn reopen_window<R: Runtime>(
    caller: &Webview<R>,
    app_id: String,
    instance_id: String,
    theme: Value,
    focus: bool,
    locale: &str,
) -> InspectionResult<instances::InstanceRecord> {
    let runtime = caller.state::<MiniappRuntime>().inner().clone();
    let (permit, _lifecycle) = runtime.window_operation().await?;
    let root = crate::core::system::paths::app_directory_path(
        crate::core::system::paths::AppDirectory::Data,
    )
    .map_err(|_| "MINIAPP_IO")?;
    let (summary, prepared) = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let summary = instances::get_instance(&root, &app_id, &instance_id)?;
        if summary.instance.mode == "conversation_app" {
            return Err("CONVERSATION_REQUIRED");
        }
        if !focus && (!summary.preferences.restore || summary.preferences.paused) {
            return Err("INSTANCE_CLOSED");
        }
        let prepared = instances::prepare_instance(&root, &summary.instance)?;
        Ok::<_, &'static str>((summary, prepared))
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
    runtime.initialize(caller).await?;
    open_prepared_window(
        caller,
        &runtime,
        summary.instance,
        prepared,
        summary.preferences,
        theme,
        focus,
        locale,
    )
    .await
}

async fn open_prepared_window<R: Runtime>(
    caller: &Webview<R>,
    runtime: &MiniappRuntime,
    subject: instances::InstanceRecord,
    prepared: instances::PreparedInstance,
    preferences: instances::InstancePreferences,
    theme: Value,
    focus: bool,
    locale: &str,
) -> InspectionResult<instances::InstanceRecord> {
    let label = format!("miniapp-{}", subject.instance_id);
    let app = caller.app_handle();
    if let Some(existing) = app.get_webview_window(&label) {
        if focus {
            existing
                .unminimize()
                .and_then(|_| existing.show())
                .and_then(|_| existing.set_focus())
                .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        }
        return Ok(subject);
    }
    let epoch = runtime.attachments.begin_owner(&label)?;
    runtime.attachments.ready_owner(&label, epoch)?;
    let size = super::miniapp::geometry::initial_size(
        &prepared.widget_sizes,
        preferences.placement.as_ref(),
    );
    let title = format!("TouchAI · {}", prepared.display_name);
    let widget = subject.mode == "desktop_widget";
    let shell_theme = theme.clone();
    let view =
        match runtime
            .attachments
            .attach_owned(&label, epoch, subject.clone(), prepared, theme)
        {
            Ok(view) => view,
            Err(code) => {
                runtime.attachments.release_owner(&label)?;
                return Err(code);
            }
        };
    let shell = if widget {
        match runtime
            .attachments
            .attach_widget_shell(&label, &title, locale, shell_theme)
        {
            Ok(shell) => Some(shell),
            Err(code) => {
                runtime.attachments.release_owner(&label)?;
                return Err(code);
            }
        }
    } else {
        None
    };
    let url = tauri::Url::parse(
        shell
            .as_ref()
            .map_or(view.url.as_str(), |shell| shell.url.as_str()),
    )
    .map_err(|_| "INVALID_DOCUMENT")?;
    let allowed = url.clone();
    let loaded = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let result = (|| {
        let mut builder = WebviewWindowBuilder::new(
            app,
            &label,
            WebviewUrl::External("about:blank".parse().map_err(|_| "INVALID_DOCUMENT")?),
        )
        .title(title)
        .inner_size(f64::from(size.0), f64::from(size.1))
        .resizable(!widget)
        .decorations(!widget)
        .minimizable(!widget)
        .maximizable(!widget)
        .min_inner_size(if widget { 240.0 } else { 420.0 }, 240.0)
        .visible(false)
        .focused(false)
        .incognito(true)
        .devtools(false)
        .drag_and_drop(false)
        .skip_taskbar(widget)
        .always_on_top(preferences.pinned)
        .on_navigation(move |next| {
            if next.as_str() == "about:blank" && !loaded.load(std::sync::atomic::Ordering::SeqCst) {
                return true;
            }
            next == &allowed && !loaded.swap(true, std::sync::atomic::Ordering::SeqCst)
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
        // WebViews sharing the E2E profile must use identical environment options.
        if let Some(arguments) = crate::core::system::runtime::e2e_webview_additional_browser_args()
        {
            builder = builder.additional_browser_args(&arguments);
        }
        builder.build().map_err(|error| {
            log::warn!("Miniapp native window creation failed: {error}");
            "RUNTIME_UNAVAILABLE"
        })
    })();
    let window = match result {
        Ok(window) => window,
        Err(code) => {
            runtime.attachments.release_owner(&label)?;
            return Err(code);
        }
    };
    if let Err(code) = placement_runtime::restore_visible(&window, preferences.placement.as_ref()) {
        runtime.attachments.release_owner(&label)?;
        if window.destroy().is_err() {
            log::warn!("Miniapp failed window cleanup");
        }
        return Err(code);
    }
    let events_runtime = runtime.clone();
    let events_app = app.clone();
    let events_label = label.clone();
    window.on_window_event(move |event| {
        if widget && matches!(event, tauri::WindowEvent::ScaleFactorChanged { .. }) {
            if let Some(window) = events_app.get_webview_window(&events_label) {
                if window
                    .eval("window.dispatchEvent(new Event('resize'))")
                    .is_err()
                {
                    log::warn!("Miniapp widget scale synchronization failed");
                }
            }
        }
        if matches!(
            event,
            tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::CloseRequested { .. }
        ) {
            events_runtime.capture_window(&events_app, &events_label);
        }
        if matches!(event, tauri::WindowEvent::ScaleFactorChanged { .. }) {
            if let Some(window) = events_app.get_webview_window(&events_label) {
                if let Ok(placement) = placement_runtime::current_placement(&window) {
                    if placement_runtime::restore_visible(&window, Some(&placement)).is_err() {
                        log::warn!("Miniapp DPI position recovery failed");
                    }
                }
            }
            events_runtime.capture_window(&events_app, &events_label);
        }
    });
    // The reserved window identity is live before installing its platform callbacks.
    #[cfg(windows)]
    let attached = platform::install(window.as_ref(), runtime.clone()).await;
    #[cfg(not(windows))]
    let attached: InspectionResult<()> = Err("RUNTIME_UNSUPPORTED");
    if let Err(code) = attached {
        runtime.attachments.release_owner(&label)?;
        if window.destroy().is_err() {
            log::warn!("Miniapp failed window cleanup");
        }
        return Err(code);
    }
    let readiness = shell.map(|shell| {
        let (send, receive) = tokio::sync::oneshot::channel();
        let send = std::sync::Mutex::new(Some(send));
        let listener = window.listen("miniapp-widget-ready", move |event| {
            if serde_json::from_str::<String>(event.payload())
                .is_ok_and(|nonce| nonce == shell.nonce)
            {
                if let Ok(mut pending) = send.lock() {
                    if let Some(send) = pending.take() {
                        let _ = send.send(());
                    }
                }
            }
        });
        (listener, receive)
    });
    let navigated = window.navigate(url).is_ok();
    let ready = if let Some((listener, receive)) = readiness {
        let ready = navigated
            && matches!(
                tokio::time::timeout(std::time::Duration::from_secs(10), receive).await,
                Ok(Ok(()))
            );
        window.unlisten(listener);
        ready
    } else {
        navigated
    };
    if !ready
        || window
            .show()
            .and_then(|_| if focus { window.set_focus() } else { Ok(()) })
            .is_err()
    {
        runtime.attachments.release_owner(&label)?;
        if window.destroy().is_err() {
            log::warn!("Miniapp failed window cleanup");
        }
        return Err("RUNTIME_UNAVAILABLE");
    }
    Ok(subject)
}

pub async fn attach_conversation<R: Runtime>(
    webview: &Webview<R>,
    reference: instances::ConversationReference,
    conversation: String,
    theme: Value,
) -> InspectionResult<AttachedView> {
    let runtime = webview.state::<MiniappRuntime>().inner().clone();
    let (permit, _lifecycle) = runtime.window_operation().await?;
    let root = crate::core::system::paths::app_directory_path(
        crate::core::system::paths::AppDirectory::Data,
    )
    .map_err(|_| "MINIAPP_IO")?;
    let (subject, prepared) = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let saved = instances::read_conversation_reference(&root, &reference, &conversation)?;
        let prepared = instances::prepare_instance(&root, &saved.instance)?;
        Ok::<_, &'static str>((saved.instance, prepared))
    })
    .await
    .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
    runtime.initialize(webview).await?;
    let owner = webview.label().to_owned();
    let epoch = runtime.attachments.owner_epoch(&owner)?;
    runtime
        .attachments
        .attach_owned(&owner, epoch, subject, prepared, theme)
}
