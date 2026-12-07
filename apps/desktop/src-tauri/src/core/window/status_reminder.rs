// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, Runtime};

const STATUS_REMINDER_NOTIFICATION_GROUP: &str = "session-status-reminders";
const SESSION_STATUS_REMINDER_ACTION_EVENT: &str = "session-status-reminder:action";
const REPLY_INPUT_ID: &str = "touchai-reply";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatusReminderKind {
    Completed,
    Failed,
    WaitingApproval,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionStatusReminderAction {
    Open,
    Reply,
    Approve,
    Reject,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatusReminderNotificationApprovalPayload {
    pub call_id: String,
    pub approve_label: String,
    pub reject_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatusReminderNotificationPayload {
    pub title: String,
    pub body: String,
    pub session_id: i64,
    pub task_id: String,
    pub kind: SessionStatusReminderKind,
    pub approval: Option<SessionStatusReminderNotificationApprovalPayload>,
    pub open_label: Option<String>,
    pub reply_placeholder: Option<String>,
    pub reply_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionStatusReminderActionPayload {
    action: SessionStatusReminderAction,
    session_id: i64,
    task_id: String,
    kind: SessionStatusReminderKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    call_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decision_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply_text: Option<String>,
}

pub struct SessionStatusReminderNotificationRuntime {
    test_mode: AtomicBool,
    next_tag: AtomicU64,
    records: Mutex<Vec<SessionStatusReminderNotificationPayload>>,
    clear_count: AtomicUsize,
    #[cfg(target_os = "windows")]
    active_toasts: Mutex<Vec<windows::UI::Notifications::ToastNotification>>,
    #[cfg(target_os = "macos")]
    active_notification_ids: Mutex<Vec<String>>,
    #[cfg(target_os = "linux")]
    active_notifications: Mutex<Vec<notify_rust::NotificationHandle>>,
}

impl SessionStatusReminderNotificationRuntime {
    pub fn new() -> Self {
        // Automation runs use an unsigned, unpackaged app. Keep reminders in
        // process instead of calling OS notification APIs that require a bundle.
        let test_mode = crate::core::system::runtime::is_e2e_test_mode()
            || crate::core::system::runtime::is_ui_preview_mode();
        Self {
            test_mode: AtomicBool::new(test_mode),
            next_tag: AtomicU64::new(0),
            records: Mutex::new(Vec::new()),
            clear_count: AtomicUsize::new(0),
            #[cfg(target_os = "windows")]
            active_toasts: Mutex::new(Vec::new()),
            #[cfg(target_os = "macos")]
            active_notification_ids: Mutex::new(Vec::new()),
            #[cfg(target_os = "linux")]
            active_notifications: Mutex::new(Vec::new()),
        }
    }

    pub fn for_tests() -> Self {
        let runtime = Self::new();
        runtime.test_mode.store(true, Ordering::Relaxed);
        runtime
    }

    pub fn is_test_mode(&self) -> bool {
        self.test_mode.load(Ordering::Relaxed)
    }

    pub fn next_tag(&self) -> String {
        let next = self.next_tag.fetch_add(1, Ordering::Relaxed) + 1;
        format!("touchai-session-status-reminder-{next}")
    }

    pub fn record_notification(&self, payload: &SessionStatusReminderNotificationPayload) {
        self.records
            .lock()
            .expect("session status reminder runtime poisoned")
            .push(payload.clone());
    }

    pub fn records(&self) -> Vec<SessionStatusReminderNotificationPayload> {
        self.records
            .lock()
            .expect("session status reminder runtime poisoned")
            .clone()
    }

    pub fn mark_cleared(&self) {
        self.clear_count.fetch_add(1, Ordering::Relaxed);
    }

    pub fn clear_count(&self) -> usize {
        self.clear_count.load(Ordering::Relaxed)
    }

    #[cfg(target_os = "windows")]
    pub fn track_active_toast(&self, toast: windows::UI::Notifications::ToastNotification) {
        self.active_toasts
            .lock()
            .expect("session status reminder runtime poisoned")
            .push(toast);
    }

    #[cfg(target_os = "windows")]
    pub fn clear_active_toasts(&self) {
        self.active_toasts
            .lock()
            .expect("session status reminder runtime poisoned")
            .clear();
    }

    #[cfg(target_os = "macos")]
    pub fn track_active_notification(&self, identifier: String) {
        self.active_notification_ids
            .lock()
            .expect("session status reminder runtime poisoned")
            .push(identifier);
    }

    #[cfg(target_os = "macos")]
    pub fn clear_active_notification_ids(&self) {
        self.active_notification_ids
            .lock()
            .expect("session status reminder runtime poisoned")
            .clear();
    }

    #[cfg(target_os = "linux")]
    pub fn track_active_notification(&self, handle: notify_rust::NotificationHandle) {
        self.active_notifications
            .lock()
            .expect("session status reminder runtime poisoned")
            .push(handle);
    }

    #[cfg(target_os = "linux")]
    pub fn release_active_notification(&self, id: u32) {
        let mut handles = self
            .active_notifications
            .lock()
            .expect("session status reminder runtime poisoned");
        if let Some(index) = handles.iter().position(|handle| handle.id() == id) {
            handles.remove(index);
        }
    }

    #[cfg(target_os = "linux")]
    pub fn clear_active_notifications(&self) {
        let handles = {
            let mut handles = self
                .active_notifications
                .lock()
                .expect("session status reminder runtime poisoned");
            std::mem::take(&mut *handles)
        };

        for handle in handles {
            handle.close();
        }
    }
}

impl Default for SessionStatusReminderNotificationRuntime {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
fn restore_search_window_from_status_reminder<R: Runtime>(
    app_handle: AppHandle<R>,
    payload: Option<SessionStatusReminderActionPayload>,
) {
    tauri::async_runtime::spawn(async move {
        let task_handle = app_handle.clone();
        if let Err(error) = app_handle.run_on_main_thread(move || {
            if should_restore_search_window_from_status_reminder(payload.as_ref()) {
                if let Err(error) = crate::core::window::show_search_window_on_main_thread(
                    &task_handle,
                    crate::core::window::search::surface::SearchSurfaceShowSource::Notification,
                ) {
                    log::warn!(
                        "Failed to restore search window from session status notification: {}",
                        error
                    );
                }
            }

            let Some(payload) = payload.as_ref() else {
                return;
            };

            if let Err(error) = task_handle
                .emit(SESSION_STATUS_REMINDER_ACTION_EVENT, payload)
                .map_err(|error| error.to_string())
            {
                log::warn!(
                    "Failed to emit session status reminder action event: {}",
                    error
                );
            }
        }) {
            log::warn!(
                "Failed to queue session status reminder action on main thread: {}",
                error
            );
        }
    });
}

fn should_restore_search_window_from_status_reminder(
    payload: Option<&SessionStatusReminderActionPayload>,
) -> bool {
    !matches!(
        payload,
        Some(payload)
            if payload.kind == SessionStatusReminderKind::WaitingApproval
                && payload.action == SessionStatusReminderAction::Approve
    )
}

fn has_windows_installation_marker(exe_path: &std::path::Path) -> bool {
    let Some(exe_dir) = exe_path.parent() else {
        return false;
    };

    if exe_dir.join("uninstall.exe").is_file() {
        return true;
    }

    let Some(install_root) = exe_dir.parent() else {
        return false;
    };
    let is_current_layout = exe_dir
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .is_some_and(|name| name.eq_ignore_ascii_case("current"));

    is_current_layout
        && install_root.join(".msi-installed").is_file()
        && install_root.join("Update.exe").is_file()
}

fn windows_notification_shortcut_path(
    exe_path: &std::path::Path,
    app_id: &str,
    app_root_override: Option<&std::path::Path>,
    debug_build: bool,
    test_mode: bool,
) -> Option<std::path::PathBuf> {
    if test_mode {
        return None;
    }

    // A normal isolated handtest has both a dedicated identity and an explicit
    // data root. Never let it replace the installed app's shortcut or AUMID.
    if let Some(suffix) = app_id.strip_prefix("org.touch-ai.app.handtest.") {
        if !suffix.is_empty()
            && suffix
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            && app_root_override.is_some_and(std::path::Path::is_absolute)
        {
            return Some(
                std::path::PathBuf::from("TouchAI Handtest").join(format!("TouchAI {suffix}.lnk")),
            );
        }
        return None;
    }

    if debug_build || !has_windows_installation_marker(exe_path) {
        return None;
    }

    Some(std::path::PathBuf::from("TouchAI").join("TouchAI.lnk"))
}

pub fn show_session_status_reminder_notification<R: Runtime>(
    app: &AppHandle<R>,
    payload: &SessionStatusReminderNotificationPayload,
) -> Result<(), String> {
    let runtime = app
        .try_state::<SessionStatusReminderNotificationRuntime>()
        .ok_or_else(|| "Session status reminder runtime is not initialized".to_string())?;

    if runtime.is_test_mode() {
        runtime.record_notification(payload);
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        show_windows_status_reminder_notification(app, runtime.inner(), payload)?;
        runtime.record_notification(payload);
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        macos_notifications::show(app, runtime.inner(), payload)?;
        runtime.record_notification(payload);
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        linux_notifications::show(app, runtime.inner(), payload)?;
        runtime.record_notification(payload);
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = payload;
        Err("Session status reminder notifications are not supported on this platform".to_string())
    }
}

pub fn clear_session_status_reminder_notifications<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<(), String> {
    let runtime = app
        .try_state::<SessionStatusReminderNotificationRuntime>()
        .ok_or_else(|| "Session status reminder runtime is not initialized".to_string())?;
    runtime.mark_cleared();

    if runtime.is_test_mode() {
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        clear_windows_status_reminder_notifications(app, runtime.inner())?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        macos_notifications::clear(runtime.inner());
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        linux_notifications::clear(runtime.inner());
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("Session status reminder notifications are not supported on this platform".to_string())
    }
}

#[cfg(target_os = "windows")]
fn show_windows_status_reminder_notification<R: Runtime>(
    app: &AppHandle<R>,
    runtime: &SessionStatusReminderNotificationRuntime,
    payload: &SessionStatusReminderNotificationPayload,
) -> Result<(), String> {
    use windows::core::{Interface, HSTRING};
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{
        NotificationSetting, ToastActivatedEventArgs, ToastFailedEventArgs, ToastNotification,
        ToastNotificationManager,
    };

    let notification_xml = build_toast_document(payload)?;
    let toast = ToastNotification::CreateToastNotification(&notification_xml)
        .map_err(|error| format!("Failed to create toast notification: {error}"))?;
    toast
        .SetTag(&HSTRING::from(runtime.next_tag()))
        .map_err(|error| format!("Failed to set toast tag: {error}"))?;
    toast
        .SetGroup(&HSTRING::from(STATUS_REMINDER_NOTIFICATION_GROUP))
        .map_err(|error| format!("Failed to set toast group: {error}"))?;

    let app_handle = app.clone();
    let activated_handler = TypedEventHandler::new(
        move |_toast: windows::core::Ref<'_, ToastNotification>,
              args: windows::core::Ref<'_, windows::core::IInspectable>| {
            let activation_payload = args
                .as_ref()
                .and_then(|value| value.cast::<ToastActivatedEventArgs>().ok())
                .and_then(|activated| parse_activated_payload(&activated).ok());
            restore_search_window_from_status_reminder(app_handle.clone(), activation_payload);
            Ok(())
        },
    );

    toast
        .Activated(&activated_handler)
        .map_err(|error| format!("Failed to register toast activation handler: {error}"))?;
    toast
        .Failed(&TypedEventHandler::new(
            |_sender: windows::core::Ref<'_, ToastNotification>,
             args: windows::core::Ref<'_, ToastFailedEventArgs>| {
                log::warn!(
                    "Windows rejected session status notification: {:?}",
                    args.as_ref().and_then(|args| args.ErrorCode().ok())
                );
                Ok(())
            },
        ))
        .map_err(|error| format!("Failed to register toast failure handler: {error}"))?;

    let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(
        notification_application_id(app),
    ))
    .map_err(|error| format!("Failed to create toast notifier: {error}"))?;
    let setting = notifier
        .Setting()
        .map_err(|error| format!("Failed to read notification setting: {error}"))?;
    if setting != NotificationSetting::Enabled {
        return Err(format!(
            "Windows session status notifications are disabled: {setting:?}"
        ));
    }
    notifier
        .Show(&toast)
        .map_err(|error| format!("Failed to show toast notification: {error}"))?;

    runtime.track_active_toast(toast);
    Ok(())
}

#[cfg(target_os = "windows")]
fn parse_activated_payload(
    activated: &windows::UI::Notifications::ToastActivatedEventArgs,
) -> Result<SessionStatusReminderActionPayload, String> {
    let arguments = activated.Arguments().map_err(|error| error.to_string())?;
    let payload =
        serde_json::from_str(&arguments.to_string()).map_err(|error| error.to_string())?;
    Ok(finalize_activation_payload(
        payload,
        extract_reply_text(activated),
    ))
}

#[cfg(target_os = "windows")]
fn clear_windows_status_reminder_notifications<R: Runtime>(
    app: &AppHandle<R>,
    runtime: &SessionStatusReminderNotificationRuntime,
) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::UI::Notifications::ToastNotificationManager;

    ToastNotificationManager::History()
        .and_then(|history| {
            history.RemoveGroupWithId(
                &HSTRING::from(STATUS_REMINDER_NOTIFICATION_GROUP),
                &HSTRING::from(notification_application_id(app)),
            )
        })
        .map_err(|error| format!("Failed to clear session status reminders: {error}"))?;

    runtime.clear_active_toasts();
    Ok(())
}

/// Keep the installed or isolated handtest shortcut aligned with the toast AUMID.
#[cfg(target_os = "windows")]
pub fn ensure_windows_start_menu_shortcut(app_id: &str) -> Result<(), String> {
    use std::path::PathBuf;
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let exe_path = std::env::current_exe()
        .map_err(|error| format!("Failed to get current exe path: {error}"))?;
    let app_root = crate::core::system::runtime::resolve_app_root_override();
    let test_mode = crate::core::system::runtime::is_e2e_test_mode()
        || crate::core::system::runtime::is_ui_preview_mode();
    let Some(relative_path) = windows_notification_shortcut_path(
        &exe_path,
        app_id,
        app_root.as_deref(),
        cfg!(debug_assertions),
        test_mode,
    ) else {
        log::debug!("Windows notification identity registration skipped for a local/test build");
        return Ok(());
    };
    let appdata = std::env::var_os("APPDATA").ok_or("APPDATA not set")?;
    let shortcut_path = PathBuf::from(appdata)
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join(relative_path);
    let shortcut_dir = shortcut_path
        .parent()
        .ok_or("Shortcut has no parent directory")?;

    std::fs::create_dir_all(shortcut_dir)
        .map_err(|error| format!("Failed to create shortcut directory: {error}"))?;
    create_windows_shortcut(&shortcut_path, &exe_path, app_id, app_root.as_deref())?;

    let app_id_hstring = HSTRING::from(app_id);
    unsafe {
        SetCurrentProcessExplicitAppUserModelID(&app_id_hstring)
            .map_err(|error| format!("Failed to set current process AUMID: {error}"))?;
    }
    log::info!("Registered Windows notification identity: {app_id}");

    Ok(())
}

#[cfg(target_os = "windows")]
fn create_windows_shortcut(
    shortcut_path: &std::path::Path,
    exe_path: &std::path::Path,
    app_id: &str,
    app_root: Option<&std::path::Path>,
) -> Result<(), String> {
    use windows::core::{Interface, HSTRING, PCWSTR};
    use windows::Win32::{
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::{
            Com::{
                CoCreateInstance, IPersistFile,
                StructuredStorage::{PropVariantChangeType, PROPVARIANT, PVCHF_DEFAULT},
                CLSCTX_INPROC_SERVER,
            },
            Variant::VT_LPWSTR,
        },
        UI::Shell::{IShellLinkW, PropertiesSystem::IPropertyStore, ShellLink},
    };

    let _com_guard = unsafe { ComApartmentGuard::init_sta() }?;
    let shell_link: IShellLinkW = unsafe {
        CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)
            .map_err(|error| format!("Failed to create Shell Link: {error}"))?
    };
    let persist_file = shell_link
        .cast::<IPersistFile>()
        .map_err(|error| format!("Failed to access shortcut persistence: {error}"))?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "exe has no parent directory".to_string())?;
    let exe_wide = wide_path(exe_path);
    let exe_dir_wide = wide_path(exe_dir);

    unsafe {
        shell_link
            .SetPath(PCWSTR(exe_wide.as_ptr()))
            .map_err(|error| format!("Failed to set shortcut target: {error}"))?;
        shell_link
            .SetWorkingDirectory(PCWSTR(exe_dir_wide.as_ptr()))
            .map_err(|error| format!("Failed to set shortcut working directory: {error}"))?;
        if let Some(root) = app_root {
            let root = root.join(".");
            let root = root.to_str().ok_or("Shortcut app root must be Unicode")?;
            if root.contains(['\0', '"']) || !std::path::Path::new(root).is_absolute() {
                return Err("Shortcut app root must be an absolute Windows path".into());
            }
            // Appending `.` keeps a drive root's trailing backslash from escaping
            // the closing quote in Windows command-line parsing.
            shell_link
                .SetArguments(&HSTRING::from(format!("--touchai-app-root \"{root}\"")))
                .map_err(|error| format!("Failed to set shortcut app root: {error}"))?;
        }
    }

    let property_store = shell_link
        .cast::<IPropertyStore>()
        .map_err(|error| format!("Failed to access shortcut properties: {error}"))?;
    let mut app_id_value = PROPVARIANT::default();
    unsafe {
        // The property expects LPWSTR; windows-rs owns and clears both variants.
        PropVariantChangeType(
            &mut app_id_value,
            &PROPVARIANT::from(app_id),
            PVCHF_DEFAULT,
            VT_LPWSTR,
        )
        .map_err(|error| format!("Failed to encode shortcut AUMID: {error}"))?;
        property_store
            .SetValue(&PKEY_AppUserModel_ID, &app_id_value)
            .map_err(|error| format!("Failed to set shortcut AUMID: {error}"))?;
        property_store
            .Commit()
            .map_err(|error| format!("Failed to commit shortcut properties: {error}"))?;
        let shortcut_wide = wide_path(shortcut_path);
        persist_file
            .Save(PCWSTR(shortcut_wide.as_ptr()), true)
            .map_err(|error| format!("Failed to save shortcut: {error}"))?;
    }

    Ok(())
}

#[cfg(target_os = "windows")]
struct ComApartmentGuard {
    initialized: bool,
}

#[cfg(target_os = "windows")]
impl ComApartmentGuard {
    unsafe fn init_sta() -> Result<Self, String> {
        use windows::Win32::{
            Foundation::RPC_E_CHANGED_MODE,
            System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED},
        };

        let result = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        if result.is_ok() {
            return Ok(Self { initialized: true });
        }
        if result == RPC_E_CHANGED_MODE {
            return Ok(Self { initialized: false });
        }

        Err(format!("Failed to initialize COM: {result:?}"))
    }
}

#[cfg(target_os = "windows")]
impl Drop for ComApartmentGuard {
    fn drop(&mut self) {
        if self.initialized {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn wide_path(path: &std::path::Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;

    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(target_os = "windows")]
fn notification_application_id<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config().identifier.clone()
}

#[cfg(all(test, target_os = "windows"))]
fn build_toast_xml(payload: &SessionStatusReminderNotificationPayload) -> Result<String, String> {
    let doc = build_toast_document(payload)?;
    let xml = doc.GetXml().map_err(|error| error.to_string())?;
    Ok(xml.to_string())
}

#[cfg(target_os = "windows")]
fn build_toast_document(
    payload: &SessionStatusReminderNotificationPayload,
) -> Result<windows::Data::Xml::Dom::XmlDocument, String> {
    use windows::core::HSTRING;
    use windows::Data::Xml::Dom::XmlDocument;

    let doc = XmlDocument::new().map_err(|error| error.to_string())?;

    let launch = serialize_activation_payload(
        payload,
        SessionStatusReminderAction::Open,
        payload.approval.as_ref(),
    )?;

    let toast = doc
        .CreateElement(&HSTRING::from("toast"))
        .map_err(|error| error.to_string())?;
    toast
        .SetAttribute(&HSTRING::from("launch"), &HSTRING::from(&launch))
        .map_err(|error| error.to_string())?;
    if payload.kind == SessionStatusReminderKind::WaitingApproval && payload.approval.is_some() {
        toast
            .SetAttribute(&HSTRING::from("scenario"), &HSTRING::from("reminder"))
            .map_err(|error| error.to_string())?;
    }

    let visual = doc
        .CreateElement(&HSTRING::from("visual"))
        .map_err(|error| error.to_string())?;
    let binding = doc
        .CreateElement(&HSTRING::from("binding"))
        .map_err(|error| error.to_string())?;
    binding
        .SetAttribute(&HSTRING::from("template"), &HSTRING::from("ToastGeneric"))
        .map_err(|error| error.to_string())?;

    let text1 = doc
        .CreateElement(&HSTRING::from("text"))
        .map_err(|error| error.to_string())?;
    text1
        .SetInnerText(&HSTRING::from(&payload.title))
        .map_err(|error| error.to_string())?;
    let text2 = doc
        .CreateElement(&HSTRING::from("text"))
        .map_err(|error| error.to_string())?;
    text2
        .SetInnerText(&HSTRING::from(&payload.body))
        .map_err(|error| error.to_string())?;

    binding
        .AppendChild(&text1)
        .map_err(|error| error.to_string())?;
    binding
        .AppendChild(&text2)
        .map_err(|error| error.to_string())?;
    visual
        .AppendChild(&binding)
        .map_err(|error| error.to_string())?;
    toast
        .AppendChild(&visual)
        .map_err(|error| error.to_string())?;

    let actions_element = doc
        .CreateElement(&HSTRING::from("actions"))
        .map_err(|error| error.to_string())?;

    if payload.kind == SessionStatusReminderKind::WaitingApproval {
        if let Some(approval) = payload.approval.as_ref() {
            let approve_arguments = serialize_activation_payload(
                payload,
                SessionStatusReminderAction::Approve,
                Some(approval),
            )?;
            let reject_arguments = serialize_activation_payload(
                payload,
                SessionStatusReminderAction::Reject,
                Some(approval),
            )?;

            append_action_element(
                &doc,
                &actions_element,
                &approval.approve_label,
                &approve_arguments,
                None,
            )?;
            append_action_element(
                &doc,
                &actions_element,
                &approval.reject_label,
                &reject_arguments,
                None,
            )?;
        } else {
            let open_arguments =
                serialize_activation_payload(payload, SessionStatusReminderAction::Open, None)?;
            let label = payload.open_label.as_deref().unwrap_or("Open");
            append_action_element(&doc, &actions_element, label, &open_arguments, None)?;
        }
    } else {
        let reply_arguments =
            serialize_activation_payload(payload, SessionStatusReminderAction::Reply, None)?;

        let placeholder = payload.reply_placeholder.as_deref().unwrap_or("Reply");
        let label = payload.reply_label.as_deref().unwrap_or("Reply");

        let input = doc
            .CreateElement(&HSTRING::from("input"))
            .map_err(|error| error.to_string())?;
        input
            .SetAttribute(&HSTRING::from("id"), &HSTRING::from(REPLY_INPUT_ID))
            .map_err(|error| error.to_string())?;
        input
            .SetAttribute(&HSTRING::from("type"), &HSTRING::from("text"))
            .map_err(|error| error.to_string())?;
        input
            .SetAttribute(
                &HSTRING::from("placeHolderContent"),
                &HSTRING::from(placeholder),
            )
            .map_err(|error| error.to_string())?;
        actions_element
            .AppendChild(&input)
            .map_err(|error| error.to_string())?;

        append_action_element(
            &doc,
            &actions_element,
            label,
            &reply_arguments,
            Some(REPLY_INPUT_ID),
        )?;
    }

    toast
        .AppendChild(&actions_element)
        .map_err(|error| error.to_string())?;
    doc.AppendChild(&toast).map_err(|error| error.to_string())?;

    Ok(doc)
}

#[cfg(target_os = "windows")]
fn append_action_element(
    doc: &windows::Data::Xml::Dom::XmlDocument,
    parent: &windows::Data::Xml::Dom::XmlElement,
    content: &str,
    arguments: &str,
    input_id: Option<&str>,
) -> Result<(), String> {
    use windows::core::HSTRING;

    let action = doc
        .CreateElement(&HSTRING::from("action"))
        .map_err(|error| error.to_string())?;
    action
        .SetAttribute(&HSTRING::from("content"), &HSTRING::from(content))
        .map_err(|error| error.to_string())?;
    action
        .SetAttribute(&HSTRING::from("arguments"), &HSTRING::from(arguments))
        .map_err(|error| error.to_string())?;
    action
        .SetAttribute(
            &HSTRING::from("activationType"),
            &HSTRING::from("foreground"),
        )
        .map_err(|error| error.to_string())?;

    if let Some(id) = input_id {
        action
            .SetAttribute(&HSTRING::from("hint-inputId"), &HSTRING::from(id))
            .map_err(|error| error.to_string())?;
    }

    parent
        .AppendChild(&action)
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn serialize_activation_payload(
    payload: &SessionStatusReminderNotificationPayload,
    action: SessionStatusReminderAction,
    approval: Option<&SessionStatusReminderNotificationApprovalPayload>,
) -> Result<String, String> {
    serde_json::to_string(&SessionStatusReminderActionPayload {
        action,
        session_id: payload.session_id,
        task_id: payload.task_id.clone(),
        kind: payload.kind,
        call_id: approval.map(|approval| approval.call_id.clone()),
        decision_id: approval.and_then(|approval| approval.decision_id.clone()),
        reply_text: None,
    })
    .map_err(|error| error.to_string())
}

fn finalize_activation_payload(
    mut payload: SessionStatusReminderActionPayload,
    reply_text: Option<String>,
) -> SessionStatusReminderActionPayload {
    if payload.action != SessionStatusReminderAction::Reply {
        payload.reply_text = None;
        return payload;
    }

    let normalized = reply_text
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());

    if let Some(value) = normalized {
        payload.reply_text = Some(value);
        return payload;
    }

    payload.action = SessionStatusReminderAction::Open;
    payload.reply_text = None;
    payload
}

#[cfg(target_os = "windows")]
fn extract_reply_text(
    activated: &windows::UI::Notifications::ToastActivatedEventArgs,
) -> Option<String> {
    use windows::core::{Interface, HSTRING};
    use windows::Foundation::IPropertyValue;

    let inputs = activated.UserInput().ok()?;
    let value = inputs.Lookup(&HSTRING::from(REPLY_INPUT_ID)).ok()?;
    let property = value.cast::<IPropertyValue>().ok()?;
    property.GetString().ok().map(|value| value.to_string())
}

// ---------------------------------------------------------------------------
// macOS notification support
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
pub(crate) fn show_app_update_notification<R: Runtime>(
    app: &AppHandle<R>,
    payload: &crate::core::updater::notification::AppUpdateNotificationPayload,
) -> Result<(), String> {
    macos_notifications::show_update(app, payload)
}

#[cfg(target_os = "macos")]
mod macos_notifications {
    use std::sync::{Mutex, OnceLock};

    use block2::RcBlock;
    use dispatch2::{run_on_main, MainThreadBound};
    use log::warn;
    use objc2::{define_class, msg_send, rc::Retained, runtime::ProtocolObject, MainThreadOnly};
    use objc2_foundation::{NSArray, NSDictionary, NSObject, NSObjectProtocol, NSSet, NSString};
    use objc2_user_notifications::{
        UNMutableNotificationContent, UNNotificationAction, UNNotificationCategory,
        UNNotificationRequest, UNNotificationResponse, UNTextInputNotificationResponse,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use tauri::{AppHandle, Emitter, Runtime};

    use super::{
        finalize_activation_payload, serialize_activation_payload, SessionStatusReminderAction,
        SessionStatusReminderActionPayload, SessionStatusReminderKind,
        SessionStatusReminderNotificationPayload, SESSION_STATUS_REMINDER_ACTION_EVENT,
    };

    type ActionCallback = Box<dyn Fn(&str) + Send>;

    static ACTION_CALLBACK: OnceLock<Mutex<Option<ActionCallback>>> = OnceLock::new();
    static UPDATE_ACTION_CALLBACK: OnceLock<Mutex<Option<ActionCallback>>> = OnceLock::new();
    static UPDATE_ACTION_LABELS: OnceLock<Mutex<Option<(String, String)>>> = OnceLock::new();
    static DELEGATE_INSTANCE: OnceLock<MainThreadBound<Retained<TouchAINotificationDelegate>>> =
        OnceLock::new();

    /// Register the callback invoked from the notification-center delegate when
    /// the user interacts with a delivered notification.
    fn set_action_callback(cb: ActionCallback) {
        let lock = ACTION_CALLBACK.get_or_init(|| Mutex::new(None));
        *lock.lock().expect("macos action callback poisoned") = Some(cb);
    }

    /// Ensure the delegate is set on the center exactly once and lives for the
    /// entire process lifetime. `UNUserNotificationCenter.delegate` is a weak
    /// property, so the delegate object must be held in a static to prevent
    /// deallocation.
    fn ensure_delegate_registered() {
        run_on_main(|mtm| {
            let center = UNUserNotificationCenter::currentNotificationCenter();
            let delegate = DELEGATE_INSTANCE.get_or_init(|| {
                let delegate = TouchAINotificationDelegate::new(mtm);
                MainThreadBound::new(delegate, mtm)
            });
            center.setDelegate(Some(ProtocolObject::from_ref(&**delegate.get(mtm))));
        });
    }

    /// Objective-C delegate that translates `UNUserNotificationCenter` action
    /// responses into serialised Rust payloads and forwards them through the
    /// registered callback.
    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        pub(crate) struct TouchAINotificationDelegate;

        unsafe impl NSObjectProtocol for TouchAINotificationDelegate {}

        unsafe impl UNUserNotificationCenterDelegate for TouchAINotificationDelegate {
            #[unsafe(method(
                userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:
            ))]
            fn did_receive_response(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                completion_handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let action_id = response.actionIdentifier().to_string();
                let request = response.notification().request();
                let payload_key = NSString::from_str("touchai_payload");
                let user_info = request.content().userInfo();
                let raw_payload = unsafe { user_info.cast_unchecked::<NSString, NSString>() }
                    .objectForKey(&payload_key)
                    .map(|obj| obj.to_string());

                let update_payload = unsafe { user_info.cast_unchecked::<NSString, NSString>() }
                    .objectForKey(&NSString::from_str("touchai_update_payload"))
                    .map(|obj| obj.to_string());
                if let Some(payload) = update_payload {
                    if action_id != "com.apple.UNNotificationDismissActionIdentifier" {
                        if let Some(guard) = UPDATE_ACTION_CALLBACK
                            .get()
                            .and_then(|lock| lock.lock().ok())
                        {
                            if let Some(callback) = guard.as_ref() {
                                let action = match action_id.as_str() {
                                    "update" => "update",
                                    "ignore" => "ignore",
                                    _ => "open",
                                };
                                if let Some(json) = enrich_stored_payload(&payload, action, None) {
                                    callback(&json);
                                }
                            }
                        }
                    }
                    completion_handler.call(());
                    return;
                }

                let reply_text = if let Some(text_response) =
                    response.downcast_ref::<UNTextInputNotificationResponse>()
                {
                    Some(text_response.userText().to_string())
                } else {
                    None
                };

                if let Some(payload_json) = raw_payload {
                    let handler_guard = ACTION_CALLBACK.get().and_then(|lock| lock.lock().ok());
                    if let Some(guard) = handler_guard {
                        if let Some(cb) = guard.as_ref() {
                            // We piggyback the action identifier and reply text on
                            // top of the stored base payload by post-processing.
                            let enriched = enrich_stored_payload(
                                &payload_json,
                                &action_id,
                                reply_text.as_deref(),
                            );
                            if let Some(json) = enriched {
                                cb(&json);
                            }
                        }
                    }
                }

                completion_handler.call(());
            }

            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present_notification(
                &self,
                _center: &UNUserNotificationCenter,
                notification: &objc2_user_notifications::UNNotification,
                completion_handler: &block2::DynBlock<
                    dyn Fn(objc2_user_notifications::UNNotificationPresentationOptions),
                >,
            ) {
                use objc2_user_notifications::UNNotificationPresentationOptions;
                let options = if notification
                    .request()
                    .content()
                    .categoryIdentifier()
                    .to_string()
                    == "touchai-app-update"
                {
                    UNNotificationPresentationOptions::Banner
                        | UNNotificationPresentationOptions::List
                } else {
                    UNNotificationPresentationOptions::empty()
                };
                completion_handler.call((options,));
            }
        }
    );

    impl TouchAINotificationDelegate {
        fn new(mtm: objc2::MainThreadMarker) -> Retained<Self> {
            let delegate = Self::alloc(mtm);
            unsafe { msg_send![delegate, init] }
        }
    }

    /// Enrich the base payload JSON with the action identifier and optional
    /// reply text so that the frontend receives a complete action payload.
    fn enrich_stored_payload(
        base_json: &str,
        action_id: &str,
        reply_text: Option<&str>,
    ) -> Option<String> {
        let mut base: serde_json::Value = serde_json::from_str(base_json).ok()?;
        if let serde_json::Value::Object(obj) = &mut base {
            obj.insert(
                "action".to_string(),
                serde_json::Value::String(action_id.to_string()),
            );
            if let Some(text) = reply_text {
                obj.insert(
                    "replyText".to_string(),
                    serde_json::Value::String(text.to_string()),
                );
            }
        }
        Some(base.to_string())
    }

    /// Derive a stable unique notification identifier from the session/task.
    fn make_notification_identifier(payload: &SessionStatusReminderNotificationPayload) -> String {
        format!(
            "touchai-reminder-{}-{}",
            payload.session_id, payload.task_id
        )
    }

    /// Build and register notification category identifiers and their actions.
    fn ensure_categories_registered(
        center: &UNUserNotificationCenter,
        payload: &SessionStatusReminderNotificationPayload,
    ) {
        let approve_label = payload
            .approval
            .as_ref()
            .map(|approval| approval.approve_label.as_str())
            .unwrap_or("Approve");
        let reject_label = payload
            .approval
            .as_ref()
            .map(|approval| approval.reject_label.as_str())
            .unwrap_or("Reject");
        let open_label = payload.open_label.as_deref().unwrap_or("Open");
        let reply_label = payload.reply_label.as_deref().unwrap_or("Reply");
        let reply_placeholder = payload
            .reply_placeholder
            .as_deref()
            .unwrap_or("Reply to TouchAI");
        let empty_intents = NSArray::from_slice(&[]);

        let approve_action = UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str("approve"),
            &NSString::from_str(approve_label),
            objc2_user_notifications::UNNotificationActionOptions::Foreground,
        );
        let reject_action = UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str("reject"),
            &NSString::from_str(reject_label),
            objc2_user_notifications::UNNotificationActionOptions::Destructive,
        );
        let waiting_actions = NSArray::from_retained_slice(&[approve_action, reject_action]);
        let waiting_category =
            UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
                &NSString::from_str("touchai-waiting-approval"),
                &waiting_actions,
                &empty_intents,
                objc2_user_notifications::UNNotificationCategoryOptions::empty(),
            );

        let open_action = UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str("open"),
            &NSString::from_str(open_label),
            objc2_user_notifications::UNNotificationActionOptions::Foreground,
        );
        let open_actions = NSArray::from_retained_slice(&[open_action]);
        let open_category =
            UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
                &NSString::from_str("touchai-open-only"),
                &open_actions,
                &empty_intents,
                objc2_user_notifications::UNNotificationCategoryOptions::empty(),
            );

        let reply_action = objc2_user_notifications::UNTextInputNotificationAction::actionWithIdentifier_title_options_textInputButtonTitle_textInputPlaceholder(
            &NSString::from_str("reply"),
            &NSString::from_str(reply_label),
            objc2_user_notifications::UNNotificationActionOptions::Foreground,
            &NSString::from_str(reply_label),
            &NSString::from_str(reply_placeholder),
        );
        let reply_actions = NSArray::from_retained_slice(&[reply_action.into_super()]);
        let reply_category =
            UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
                &NSString::from_str("touchai-completed-failed"),
                &reply_actions,
                &empty_intents,
                objc2_user_notifications::UNNotificationCategoryOptions::empty(),
            );

        let mut categories = vec![waiting_category, open_category, reply_category];
        if let Some((update, ignore)) = UPDATE_ACTION_LABELS
            .get()
            .and_then(|lock| lock.lock().ok())
            .and_then(|labels| labels.clone())
        {
            categories.push(update_category(&update, &ignore));
        }
        let categories = NSSet::from_retained_slice(&categories);
        center.setNotificationCategories(&categories);
    }

    fn update_category(update_label: &str, ignore_label: &str) -> Retained<UNNotificationCategory> {
        let update = UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str("update"),
            &NSString::from_str(update_label),
            objc2_user_notifications::UNNotificationActionOptions::Foreground,
        );
        let ignore = UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str("ignore"),
            &NSString::from_str(ignore_label),
            objc2_user_notifications::UNNotificationActionOptions::empty(),
        );
        UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
            &NSString::from_str("touchai-app-update"),
            &NSArray::from_retained_slice(&[update, ignore]),
            &NSArray::from_slice(&[]),
            objc2_user_notifications::UNNotificationCategoryOptions::empty(),
        )
    }

    pub fn show_update<R: Runtime>(
        app: &AppHandle<R>,
        payload: &crate::core::updater::notification::AppUpdateNotificationPayload,
    ) -> Result<(), String> {
        use crate::core::updater::notification::{
            dispatch_action, AppUpdateNotificationAction, AppUpdateNotificationActionPayload,
        };
        use std::{ptr::NonNull, sync::mpsc, time::Duration};

        let center = UNUserNotificationCenter::currentNotificationCenter();
        let (authorization_tx, authorization_rx) = mpsc::channel();
        center.requestAuthorizationWithOptions_completionHandler(
            objc2_user_notifications::UNAuthorizationOptions::Alert,
            &RcBlock::new(move |granted: objc2::runtime::Bool, _error| {
                let _ = authorization_tx.send(granted.as_bool());
            }),
        );
        if !authorization_rx
            .recv_timeout(Duration::from_secs(30))
            .map_err(|error| error.to_string())?
        {
            return Err("macOS update notification permission was denied".to_string());
        }

        let action_app = app.clone();
        *UPDATE_ACTION_CALLBACK
            .get_or_init(|| Mutex::new(None))
            .lock()
            .map_err(|_| "Update callback lock poisoned")? = Some(Box::new(move |json| {
            match serde_json::from_str::<AppUpdateNotificationActionPayload>(json) {
                Ok(payload) => dispatch_action(&action_app, &payload),
                Err(error) => warn!("Invalid macOS update action: {error}"),
            }
        }));
        ensure_delegate_registered();

        let category = update_category(&payload.update_label, &payload.ignore_label);
        *UPDATE_ACTION_LABELS
            .get_or_init(|| Mutex::new(None))
            .lock()
            .map_err(|_| "Update category lock poisoned")? =
            Some((payload.update_label.clone(), payload.ignore_label.clone()));
        let (categories_tx, categories_rx) = mpsc::channel();
        center.getNotificationCategoriesWithCompletionHandler(&RcBlock::new(
            move |categories: NonNull<NSSet<UNNotificationCategory>>| {
                let mut merged: Vec<Retained<UNNotificationCategory>> =
                    unsafe { categories.as_ref() }
                        .iter()
                        .filter(|existing| {
                            existing.identifier().to_string() != "touchai-app-update"
                        })
                        .collect();
                merged.push(category.clone());
                UNUserNotificationCenter::currentNotificationCenter()
                    .setNotificationCategories(&NSSet::from_retained_slice(&merged));
                let _ = categories_tx.send(());
            },
        ));
        categories_rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|error| error.to_string())?;

        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&payload.title));
        content.setBody(&NSString::from_str(&payload.body));
        content.setCategoryIdentifier(&NSString::from_str("touchai-app-update"));
        let base = serde_json::to_string(&AppUpdateNotificationActionPayload {
            action: AppUpdateNotificationAction::Open,
            channel: payload.channel,
            version: payload.version.clone(),
        })
        .map_err(|error| error.to_string())?;
        let key = NSString::from_str("touchai_update_payload");
        let value = NSString::from_str(&base);
        let user_info = NSDictionary::from_slices(&[&*key], &[&*value]);
        unsafe {
            content.setUserInfo(
                user_info.cast_unchecked::<objc2::runtime::AnyObject, objc2::runtime::AnyObject>(),
            );
        }
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str("touchai-app-update"),
            &content,
            None,
        );
        let (delivery_tx, delivery_rx) = mpsc::channel();
        center.addNotificationRequest_withCompletionHandler(
            &request,
            Some(&RcBlock::new(
                move |error: *mut objc2_foundation::NSError| {
                    let result =
                        unsafe { error.as_ref() }.map_or(Ok(()), |error| Err(error.to_string()));
                    let _ = delivery_tx.send(result);
                },
            )),
        );
        delivery_rx
            .recv_timeout(Duration::from_secs(10))
            .map_err(|error| error.to_string())?
    }

    /// Show a session status reminder notification through the macOS
    /// UserNotificationCenter.
    pub fn show<R: Runtime>(
        app: &AppHandle<R>,
        runtime: &super::SessionStatusReminderNotificationRuntime,
        payload: &SessionStatusReminderNotificationPayload,
    ) -> Result<(), String> {
        let center =
            objc2_user_notifications::UNUserNotificationCenter::currentNotificationCenter();

        // Request authorisation (alert + sound).
        center.requestAuthorizationWithOptions_completionHandler(
            objc2_user_notifications::UNAuthorizationOptions::Alert
                | objc2_user_notifications::UNAuthorizationOptions::Sound,
            &RcBlock::new(|_granted, _error| {}),
        );

        // Persist an action callback that captures the producing app handle so
        // the delegate can emit events without holding a reference to AppHandle
        // itself.
        let app_handle = app.clone();
        set_action_callback(Box::new(move |json: &str| {
            let payload: serde_json::Value = match serde_json::from_str(json) {
                Ok(v) => v,
                Err(error) => {
                    warn!(
                        "Failed to parse macOS notification action payload: {}",
                        error
                    );
                    return;
                }
            };
            let action: Option<String> = payload
                .get("action")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let reply_text: Option<String> = payload
                .get("replyText")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let call_id: Option<String> = payload
                .get("callId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let decision_id: Option<String> = payload
                .get("decisionId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let session_id: Option<i64> = payload.get("sessionId").and_then(|v| v.as_i64());
            let task_id: Option<String> = payload
                .get("taskId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let kind: Option<SessionStatusReminderKind> = payload
                .get("kind")
                .and_then(|v| serde_json::from_value(v.clone()).ok());

            let action = match action.as_deref() {
                Some("approve") => SessionStatusReminderAction::Approve,
                Some("reject") => SessionStatusReminderAction::Reject,
                Some("reply") | Some("com.apple.notificationcenter.textinput") => {
                    SessionStatusReminderAction::Reply
                }
                _ => SessionStatusReminderAction::Open,
            };

            let final_payload = finalize_activation_payload(
                SessionStatusReminderActionPayload {
                    action,
                    session_id: session_id.unwrap_or(0),
                    task_id: task_id.unwrap_or_default(),
                    kind: kind.unwrap_or(SessionStatusReminderKind::Completed),
                    call_id,
                    decision_id,
                    reply_text: reply_text.clone(),
                },
                reply_text,
            );

            super::restore_search_window_from_status_reminder(
                app_handle.clone(),
                Some(final_payload),
            );
        }));

        // Ensure the delegate is registered exactly once and held by the static
        // so it lives for the process lifetime.
        ensure_delegate_registered();

        // Register the appropriate category (actions) for this notification.
        ensure_categories_registered(&center, payload);

        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&payload.title));
        content.setBody(&NSString::from_str(&payload.body));

        let category_id = if payload.kind == SessionStatusReminderKind::WaitingApproval
            && payload.approval.is_some()
        {
            "touchai-waiting-approval"
        } else if payload.kind == SessionStatusReminderKind::WaitingApproval {
            "touchai-open-only"
        } else {
            "touchai-completed-failed"
        };
        content.setCategoryIdentifier(&NSString::from_str(category_id));

        // Embed the base activation payload in the notification's userInfo
        // so the delegate can reconstruct it.
        let base_payload = serialize_activation_payload(
            payload,
            SessionStatusReminderAction::Open,
            payload.approval.as_ref(),
        )
        .map_err(|e| format!("Failed to serialize activation payload: {e}"))?;

        let key = NSString::from_str("touchai_payload");
        let value = NSString::from_str(&base_payload);
        let user_info = NSDictionary::from_slices(&[&*key], &[&*value]);
        let user_info = unsafe {
            user_info.cast_unchecked::<objc2::runtime::AnyObject, objc2::runtime::AnyObject>()
        };
        unsafe {
            content.setUserInfo(user_info);
        }

        let identifier = make_notification_identifier(payload);
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&identifier),
            &content,
            None, // deliver immediately
        );

        center.addNotificationRequest_withCompletionHandler(
            &request,
            Some(&RcBlock::new(|_error| {})),
        );

        runtime.track_active_notification(identifier);

        Ok(())
    }

    /// Clear all tracked macOS notifications.
    pub fn clear(runtime: &super::SessionStatusReminderNotificationRuntime) {
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let ids = {
            let mut guard = runtime
                .active_notification_ids
                .lock()
                .expect("session status reminder runtime poisoned");
            std::mem::take(&mut *guard)
        };
        if ids.is_empty() {
            return;
        }
        let identifiers: Vec<Retained<NSString>> =
            ids.iter().map(|id| NSString::from_str(id)).collect();
        let identifier_array = NSArray::from_retained_slice(&identifiers);
        center.removeDeliveredNotificationsWithIdentifiers(&identifier_array);
    }
}

// ---------------------------------------------------------------------------
// Linux notification support
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod linux_notifications {
    use notify_rust::{ActionResponse, Notification, Timeout};
    use tauri::{AppHandle, Manager, Runtime};

    use super::{
        SessionStatusReminderAction, SessionStatusReminderActionPayload, SessionStatusReminderKind,
        SessionStatusReminderNotificationPayload,
    };

    const STANDARD_REMINDER_TIMEOUT_MS: u32 = 15_000;
    fn notification_timeout(kind: SessionStatusReminderKind) -> Timeout {
        match kind {
            SessionStatusReminderKind::WaitingApproval => Timeout::Never,
            SessionStatusReminderKind::Completed | SessionStatusReminderKind::Failed => {
                Timeout::Milliseconds(STANDARD_REMINDER_TIMEOUT_MS)
            }
        }
    }

    fn resolve_action(action_name: &str) -> Option<SessionStatusReminderAction> {
        match action_name {
            "approve" => Some(SessionStatusReminderAction::Approve),
            "reject" => Some(SessionStatusReminderAction::Reject),
            "open" => Some(SessionStatusReminderAction::Open),
            "__closed" => None,
            _ => Some(SessionStatusReminderAction::Open),
        }
    }

    /// Show a session status reminder notification through the D-Bus
    /// notification daemon (GNOME / KDE / XFCE).
    pub fn show<R: Runtime>(
        app: &AppHandle<R>,
        runtime: &super::SessionStatusReminderNotificationRuntime,
        payload: &SessionStatusReminderNotificationPayload,
    ) -> Result<(), String> {
        let approve_label = payload
            .approval
            .as_ref()
            .map(|a| a.approve_label.as_str())
            .unwrap_or("Approve");
        let reject_label = payload
            .approval
            .as_ref()
            .map(|a| a.reject_label.as_str())
            .unwrap_or("Reject");
        let open_label = payload.open_label.as_deref().unwrap_or("Open");

        let mut notification = Notification::new();
        notification
            .summary(&payload.title)
            .body(&payload.body)
            .appname("TouchAI")
            .timeout(notification_timeout(payload.kind));

        if payload.kind == SessionStatusReminderKind::WaitingApproval && payload.approval.is_some()
        {
            notification.action("approve", approve_label);
            notification.action("reject", reject_label);
        } else {
            notification.action("open", open_label);
        }

        let handle = notification
            .show()
            .map_err(|error| format!("Failed to show Linux notification: {error}"))?;

        let notification_id = handle.id();
        let app_handle = app.clone();
        let action_payload = SessionStatusReminderActionPayload {
            action: SessionStatusReminderAction::Open,
            session_id: payload.session_id,
            task_id: payload.task_id.clone(),
            kind: payload.kind,
            call_id: payload.approval.as_ref().map(|a| a.call_id.clone()),
            decision_id: payload
                .approval
                .as_ref()
                .and_then(|a| a.decision_id.clone()),
            reply_text: None,
        };

        runtime.track_active_notification(handle);

        // Listen for the notification action on a background thread while
        // keeping the original handle available for explicit closing.
        std::thread::spawn(move || {
            notify_rust::handle_action(notification_id, move |action| {
                if let Some(runtime) =
                    app_handle.try_state::<super::SessionStatusReminderNotificationRuntime>()
                {
                    runtime.release_active_notification(notification_id);
                }

                let resolved_action = match action {
                    ActionResponse::Custom(action_name) => resolve_action(action_name),
                    ActionResponse::Closed(_) => None,
                };
                let Some(resolved_action) = resolved_action else {
                    return;
                };

                let final_payload = SessionStatusReminderActionPayload {
                    action: resolved_action,
                    ..action_payload
                };

                super::restore_search_window_from_status_reminder(
                    app_handle.clone(),
                    Some(final_payload),
                );
            });
        });

        Ok(())
    }

    /// Clear tracked Linux notifications.
    pub fn clear(runtime: &super::SessionStatusReminderNotificationRuntime) {
        // Close any still-tracked notifications. Notifications that already
        // received an action are released from tracking by the action listener.
        runtime.clear_active_notifications();
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::{
        finalize_activation_payload, has_windows_installation_marker, serialize_activation_payload,
        should_restore_search_window_from_status_reminder, windows_notification_shortcut_path,
        SessionStatusReminderAction, SessionStatusReminderActionPayload, SessionStatusReminderKind,
        SessionStatusReminderNotificationApprovalPayload, SessionStatusReminderNotificationPayload,
    };

    // Clicking a reminder either restores the search window or answers the approval inline.
    // Restoring on an approve click would reopen the window the user just dismissed.

    fn approval_payload(
        kind: SessionStatusReminderKind,
        action: SessionStatusReminderAction,
    ) -> SessionStatusReminderActionPayload {
        SessionStatusReminderActionPayload {
            kind,
            action,
            session_id: 1,
            task_id: "task-1".to_string(),
            call_id: None,
            decision_id: None,
            reply_text: None,
        }
    }

    #[test]
    fn user_gets_the_window_restored_when_the_reminder_is_opened() {
        let payload = approval_payload(
            SessionStatusReminderKind::WaitingApproval,
            SessionStatusReminderAction::Open,
        );

        assert!(should_restore_search_window_from_status_reminder(Some(
            &payload
        )));
    }

    #[test]
    fn user_does_not_get_the_window_restored_when_they_approve_inline() {
        let payload = approval_payload(
            SessionStatusReminderKind::WaitingApproval,
            SessionStatusReminderAction::Approve,
        );

        // Approving from the notification answers it without reopening the window.
        assert!(!should_restore_search_window_from_status_reminder(Some(
            &payload
        )));
    }

    #[test]
    fn user_notification_approval_action_keeps_call_and_decision_identity() {
        let approval = SessionStatusReminderNotificationApprovalPayload {
            call_id: "call-1".to_string(),
            approve_label: "Approve".to_string(),
            reject_label: "Reject".to_string(),
            decision_id: Some("decision-1".to_string()),
        };
        let payload = SessionStatusReminderNotificationPayload {
            title: "Waiting approval".to_string(),
            body: "Review the tool call".to_string(),
            session_id: 1,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            approval: Some(approval.clone()),
            open_label: None,
            reply_placeholder: None,
            reply_label: None,
        };

        let serialized = serialize_activation_payload(
            &payload,
            SessionStatusReminderAction::Approve,
            Some(&approval),
        )
        .expect("serialize approval action");
        let value: serde_json::Value = serde_json::from_str(&serialized).expect("json");

        assert_eq!(value["callId"], "call-1");
        assert_eq!(value["decisionId"], "decision-1");
    }

    #[test]
    fn user_gets_the_window_restored_for_a_completion_reminder() {
        let payload = approval_payload(
            SessionStatusReminderKind::Completed,
            SessionStatusReminderAction::Open,
        );

        assert!(should_restore_search_window_from_status_reminder(Some(
            &payload
        )));
    }

    #[test]
    fn user_gets_the_window_restored_when_no_payload_arrived() {
        assert!(should_restore_search_window_from_status_reminder(None));
    }

    #[test]
    fn user_gets_an_installation_marker_detected_beside_the_executable() {
        let dir = tempfile::TempDir::new().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");
        std::fs::write(&exe, b"stub").expect("write exe");
        std::fs::write(dir.path().join("uninstall.exe"), b"stub").expect("write uninstaller");

        assert!(has_windows_installation_marker(&exe));
    }

    #[test]
    fn user_does_not_get_an_installation_marker_when_only_the_executable_exists() {
        let dir = tempfile::TempDir::new().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");
        std::fs::write(&exe, b"stub").expect("write exe");

        // A local build has no uninstaller, so it must not register the notification identity.
        assert!(!has_windows_installation_marker(&exe));
    }

    #[test]
    fn user_gets_the_velopack_install_detected_from_the_current_executable() {
        let dir = tempfile::TempDir::new().expect("temp dir");
        let current_dir = dir.path().join("current");
        fs::create_dir_all(&current_dir).expect("create current directory");
        let exe = current_dir.join("TouchAI.exe");
        fs::write(&exe, b"stub").expect("write exe");
        fs::write(dir.path().join(".msi-installed"), b"stub").expect("write install marker");
        fs::write(dir.path().join("Update.exe"), b"stub").expect("write updater");

        assert!(has_windows_installation_marker(&exe));
    }

    #[test]
    fn user_does_not_get_a_partial_velopack_layout_detected_as_installed() {
        let dir = tempfile::TempDir::new().expect("temp dir");
        let current_dir = dir.path().join("current");
        fs::create_dir_all(&current_dir).expect("create current directory");
        let exe = current_dir.join("TouchAI.exe");
        fs::write(&exe, b"stub").expect("write exe");
        fs::write(dir.path().join(".msi-installed"), b"stub").expect("write install marker");

        assert!(!has_windows_installation_marker(&exe));
    }

    #[test]
    fn user_gets_a_separate_notification_shortcut_when_running_an_isolated_handtest() {
        let dir = tempdir().expect("temp dir");
        let exe = dir.path().join("target/debug/TouchAI.exe");
        let isolated_root = dir.path().join("runtime");

        assert_eq!(
            windows_notification_shortcut_path(
                &exe,
                "org.touch-ai.app.handtest.820b6adb",
                Some(&isolated_root),
                true,
                false,
            ),
            Some(std::path::PathBuf::from("TouchAI Handtest").join("TouchAI 820b6adb.lnk"))
        );
    }

    #[test]
    fn user_keeps_the_installed_notification_identity_when_running_a_local_build() {
        let dir = tempdir().expect("temp dir");
        let exe = dir.path().join("target/debug/TouchAI.exe");

        for debug_build in [true, false] {
            assert_eq!(
                windows_notification_shortcut_path(
                    &exe,
                    "org.touch-ai.app",
                    Some(dir.path()),
                    debug_build,
                    false,
                ),
                None
            );
        }
    }

    #[test]
    fn user_gets_no_notification_registration_when_a_handtest_has_no_isolated_data_root() {
        let dir = tempdir().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");

        for app_root in [None, Some(std::path::Path::new("relative/runtime"))] {
            assert_eq!(
                windows_notification_shortcut_path(
                    &exe,
                    "org.touch-ai.app.handtest.820b6adb",
                    app_root,
                    false,
                    false,
                ),
                None
            );
        }
    }

    #[test]
    fn user_gets_no_system_shortcut_when_an_automated_run_uses_an_installed_or_handtest_build() {
        let dir = tempdir().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");
        fs::write(dir.path().join("uninstall.exe"), b"stub").expect("write uninstaller");

        for app_id in ["org.touch-ai.app", "org.touch-ai.app.handtest.820b6adb"] {
            assert_eq!(
                windows_notification_shortcut_path(&exe, app_id, Some(dir.path()), false, true),
                None
            );
        }
    }

    #[test]
    fn user_keeps_the_installed_shortcut_location_after_a_velopack_upgrade() {
        let dir = tempdir().expect("temp dir");
        let current = dir.path().join("current");
        fs::create_dir(&current).expect("create current directory");
        fs::write(dir.path().join(".msi-installed"), b"stub").expect("write install marker");
        fs::write(dir.path().join("Update.exe"), b"stub").expect("write updater");

        assert_eq!(
            windows_notification_shortcut_path(
                &current.join("TouchAI.exe"),
                "org.touch-ai.app",
                None,
                false,
                false,
            ),
            Some(std::path::PathBuf::from("TouchAI").join("TouchAI.lnk"))
        );
    }

    #[test]
    fn user_cannot_replace_another_shortcut_with_a_malformed_handtest_identity() {
        let dir = tempdir().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");

        for app_id in [
            "org.touch-ai.app.handtest.",
            "org.touch-ai.app.handtest.../TouchAI",
            "org.touch-ai.app.handtest...\\TouchAI",
        ] {
            assert_eq!(
                windows_notification_shortcut_path(&exe, app_id, Some(dir.path()), false, false),
                None
            );
        }
    }

    #[test]
    fn user_activation_payload_carries_interaction_decision_id() {
        let payload = SessionStatusReminderNotificationPayload {
            title: "Waiting approval".to_string(),
            body: "Approve".to_string(),
            session_id: 1,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            approval: Some(SessionStatusReminderNotificationApprovalPayload {
                call_id: "call-1".to_string(),
                approve_label: "Approve".to_string(),
                reject_label: "Reject".to_string(),
                decision_id: Some("task-1:1:call-1:1".to_string()),
            }),
            open_label: None,
            reply_placeholder: None,
            reply_label: None,
        };

        let json = serialize_activation_payload(
            &payload,
            SessionStatusReminderAction::Approve,
            payload.approval.as_ref(),
        )
        .expect("serialize activation payload");

        let decoded: SessionStatusReminderActionPayload =
            serde_json::from_str(&json).expect("decode activation payload");

        assert_eq!(decoded.action, SessionStatusReminderAction::Approve);
        assert_eq!(decoded.call_id.as_deref(), Some("call-1"));
        assert_eq!(decoded.decision_id.as_deref(), Some("task-1:1:call-1:1"));
    }

    #[test]
    fn finalize_activation_payload_promotes_blank_reply_to_open() {
        let payload = finalize_activation_payload(
            SessionStatusReminderActionPayload {
                action: SessionStatusReminderAction::Reply,
                session_id: 1,
                task_id: "task-1".to_string(),
                kind: SessionStatusReminderKind::Completed,
                call_id: None,
                decision_id: None,
                reply_text: None,
            },
            Some("   ".to_string()),
        );

        assert_eq!(payload.action, SessionStatusReminderAction::Open);
        assert_eq!(payload.reply_text, None);
    }

    #[test]
    fn finalize_activation_payload_preserves_reply_text() {
        let payload = finalize_activation_payload(
            SessionStatusReminderActionPayload {
                action: SessionStatusReminderAction::Reply,
                session_id: 1,
                task_id: "task-1".to_string(),
                kind: SessionStatusReminderKind::Failed,
                call_id: None,
                decision_id: None,
                reply_text: None,
            },
            Some(" follow up ".to_string()),
        );

        assert_eq!(payload.action, SessionStatusReminderAction::Reply);
        assert_eq!(payload.reply_text.as_deref(), Some("follow up"));
    }

    #[test]
    fn windows_installation_marker_requires_sibling_uninstall_exe() {
        let dir = tempdir().expect("tempdir");
        let exe_path = dir.path().join("TouchAI.exe");
        fs::write(&exe_path, b"binary").expect("write exe");

        assert!(!has_windows_installation_marker(&exe_path));

        fs::write(dir.path().join("uninstall.exe"), b"stub").expect("write uninstall");
        assert!(has_windows_installation_marker(&exe_path));
    }

    #[test]
    fn waiting_approval_approve_does_not_restore_search_window() {
        let payload = SessionStatusReminderActionPayload {
            action: SessionStatusReminderAction::Approve,
            session_id: 1,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            call_id: Some("call-1".to_string()),
            decision_id: Some("task-1:1:call-1:1".to_string()),
            reply_text: None,
        };

        assert!(!should_restore_search_window_from_status_reminder(Some(
            &payload
        )));
    }

    #[test]
    fn other_status_reminder_actions_still_restore_search_window() {
        let approve_completed = SessionStatusReminderActionPayload {
            action: SessionStatusReminderAction::Approve,
            session_id: 1,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::Completed,
            call_id: None,
            decision_id: None,
            reply_text: None,
        };
        let reject_waiting = SessionStatusReminderActionPayload {
            action: SessionStatusReminderAction::Reject,
            session_id: 1,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            call_id: Some("call-1".to_string()),
            decision_id: Some("task-1:1:call-1:1".to_string()),
            reply_text: None,
        };

        assert!(should_restore_search_window_from_status_reminder(None));
        assert!(should_restore_search_window_from_status_reminder(Some(
            &approve_completed
        )));
        assert!(should_restore_search_window_from_status_reminder(Some(
            &reject_waiting
        )));
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests_windows {
    use std::{
        os::windows::ffi::OsStrExt,
        path::{Path, PathBuf},
    };

    use windows::core::{Interface, BSTR, PCWSTR};
    use windows::Win32::{
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ},
        UI::Shell::{IShellLinkW, PropertiesSystem::IPropertyStore, ShellLink, SLGP_RAWPATH},
    };

    use super::{
        build_toast_xml, create_windows_shortcut, ComApartmentGuard, SessionStatusReminderKind,
        SessionStatusReminderNotificationApprovalPayload, SessionStatusReminderNotificationPayload,
    };

    fn wide_path(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    fn read_shortcut(path: &Path) -> (PathBuf, String, String) {
        let _com_guard = unsafe { ComApartmentGuard::init_sta() }.expect("initialize COM");
        let shell_link: IShellLinkW =
            unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }
                .expect("create shell link");
        let persist_file = shell_link.cast::<IPersistFile>().expect("persist file");
        let shortcut_wide = wide_path(path);
        unsafe {
            persist_file
                .Load(PCWSTR(shortcut_wide.as_ptr()), STGM_READ)
                .expect("load shortcut");
        }

        let mut target_buffer = [0_u16; 4096];
        unsafe {
            shell_link
                .GetPath(
                    &mut target_buffer,
                    std::ptr::null_mut(),
                    SLGP_RAWPATH.0 as u32,
                )
                .expect("read shortcut target");
        }
        let target_end = target_buffer
            .iter()
            .position(|character| *character == 0)
            .expect("terminated shortcut target");
        let target = PathBuf::from(String::from_utf16_lossy(&target_buffer[..target_end]));

        let property_store = shell_link
            .cast::<IPropertyStore>()
            .expect("shortcut property store");
        let property_value =
            unsafe { property_store.GetValue(&PKEY_AppUserModel_ID) }.expect("read shortcut AUMID");
        let app_id = BSTR::try_from(&property_value)
            .expect("decode shortcut AUMID")
            .to_string();
        let mut arguments = [0_u16; 4096];
        unsafe { shell_link.GetArguments(&mut arguments) }.expect("read shortcut arguments");
        let arguments_end = arguments
            .iter()
            .position(|unit| *unit == 0)
            .expect("terminated arguments");

        (
            target,
            app_id,
            String::from_utf16_lossy(&arguments[..arguments_end]),
        )
    }

    #[test]
    fn user_gets_a_shortcut_target_and_identity_for_windows_notifications() {
        let dir = tempfile::tempdir().expect("temp dir");
        let application_dir = dir.path().join("用户's TouchAI");
        std::fs::create_dir(&application_dir).expect("create application directory");
        let exe_path = application_dir.join("TouchAI.exe");
        std::fs::write(&exe_path, b"stub").expect("write exe");
        let shortcut_path = dir.path().join("TouchAI.lnk");
        let app_id = "org.touch-ai.app.handtest.820b6adb";

        create_windows_shortcut(&shortcut_path, &exe_path, app_id, None).expect("create shortcut");
        let (target, stored_app_id, arguments) = read_shortcut(&shortcut_path);

        assert_eq!(
            target.canonicalize().expect("canonical shortcut target"),
            exe_path.canonicalize().expect("canonical executable")
        );
        assert_eq!(stored_app_id, app_id);
        assert!(arguments.is_empty());
    }

    #[test]
    fn user_gets_the_current_target_and_identity_when_an_existing_shortcut_is_repaired() {
        let dir = tempfile::tempdir().expect("temp dir");
        let old_exe = dir.path().join("old.exe");
        let current_exe = dir.path().join("current.exe");
        for path in [&old_exe, &current_exe] {
            std::fs::write(path, b"stub").expect("write executable");
        }
        let shortcut_path = dir.path().join("TouchAI.lnk");
        create_windows_shortcut(&shortcut_path, &old_exe, "org.touch-ai.old", None)
            .expect("create old shortcut");

        create_windows_shortcut(&shortcut_path, &current_exe, "org.touch-ai.app", None)
            .expect("repair shortcut");
        let (target, app_id, _) = read_shortcut(&shortcut_path);

        assert_eq!(
            target.canonicalize().expect("canonical shortcut target"),
            current_exe.canonicalize().expect("canonical executable")
        );
        assert_eq!(app_id, "org.touch-ai.app");
    }

    #[test]
    fn user_gets_a_save_error_when_the_shortcut_directory_is_missing_then_can_retry() {
        let dir = tempfile::tempdir().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");
        std::fs::write(&exe, b"stub").expect("write exe");
        let shortcut_dir = dir.path().join("missing");
        let shortcut = shortcut_dir.join("TouchAI.lnk");

        let error = create_windows_shortcut(&shortcut, &exe, "org.touch-ai.app", None)
            .expect_err("missing directory must fail");
        assert!(error.starts_with("Failed to save shortcut:"), "{error}");
        assert!(!shortcut.exists());

        std::fs::create_dir(shortcut_dir).expect("create shortcut directory");
        create_windows_shortcut(&shortcut, &exe, "org.touch-ai.app", None).expect("retry shortcut");
        assert_eq!(read_shortcut(&shortcut).1, "org.touch-ai.app");
    }

    #[test]
    fn user_reopens_the_handtest_with_its_isolated_data_root_from_the_saved_shortcut() {
        use windows::core::HSTRING;
        use windows::Win32::{
            Foundation::{LocalFree, HLOCAL},
            UI::Shell::CommandLineToArgvW,
        };

        let dir = tempfile::tempdir().expect("temp dir");
        let exe = dir.path().join("TouchAI.exe");
        std::fs::write(&exe, b"stub").expect("write exe");
        let shortcut = dir.path().join("Handtest.lnk");
        for root in [dir.path().join("用户's TouchAI"), PathBuf::from("D:\\")] {
            create_windows_shortcut(
                &shortcut,
                &exe,
                "org.touch-ai.app.handtest.820b6adb",
                Some(&root),
            )
            .expect("create isolated shortcut");
            let (_, _, arguments) = read_shortcut(&shortcut);
            let command = HSTRING::from(format!("TouchAI.exe {arguments}"));
            let mut count = 0;
            let argv = unsafe { CommandLineToArgvW(&command, &mut count) };
            assert!(!argv.is_null());
            let decoded: Vec<String> = unsafe { std::slice::from_raw_parts(argv, count as usize) }
                .iter()
                .map(|argument| unsafe { argument.to_string() }.expect("decode argument"))
                .collect();
            unsafe {
                let _ = LocalFree(Some(HLOCAL(argv.cast())));
            }

            assert_eq!(decoded.len(), 3);
            assert_eq!(decoded[1], "--touchai-app-root");
            assert_eq!(PathBuf::from(&decoded[2]), root.join("."));
        }
    }

    #[test]
    fn build_toast_xml_embeds_reply_input_for_non_approval_notifications() {
        let xml = build_toast_xml(&SessionStatusReminderNotificationPayload {
            title: "Done & ready".to_string(),
            body: "<approved>".to_string(),
            session_id: 7,
            task_id: "task-1".to_string(),
            kind: SessionStatusReminderKind::Completed,
            approval: None,
            open_label: None,
            reply_placeholder: Some("Reply to TouchAI".to_string()),
            reply_label: Some("Reply".to_string()),
        })
        .expect("toast xml");

        assert!(xml.contains("Done &amp; ready"));
        assert!(xml.contains("&lt;approved&gt;"));
        assert!(xml.contains("Reply to TouchAI"));
        assert!(xml.contains("reply"));
        assert!(xml.contains("input"));
    }

    #[test]
    fn build_toast_xml_includes_approval_actions_when_requested() {
        let xml = build_toast_xml(&SessionStatusReminderNotificationPayload {
            title: "Waiting approval".to_string(),
            body: "User approval is required".to_string(),
            session_id: 9,
            task_id: "task-approve".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            approval: Some(SessionStatusReminderNotificationApprovalPayload {
                call_id: "call-1".to_string(),
                approve_label: "Approve".to_string(),
                reject_label: "Reject".to_string(),
                decision_id: Some("task-approve:1:call-1:1".to_string()),
            }),
            open_label: None,
            reply_placeholder: None,
            reply_label: None,
        })
        .expect("toast xml");

        assert!(xml.contains("<actions>"));
        assert!(xml.contains("scenario=\"reminder\""));
        assert!(xml.contains("Approve"));
        assert!(xml.contains("Reject"));
        assert!(xml.contains("call-1"));
        assert!(xml.contains("task-approve:1:call-1:1"));
        assert!(!xml.contains("Reply to TouchAI"));
    }

    #[test]
    fn build_toast_xml_opens_waiting_reminder_without_approval_payload() {
        let xml = build_toast_xml(&SessionStatusReminderNotificationPayload {
            title: "Waiting for response".to_string(),
            body: "Pick the deployment target".to_string(),
            session_id: 11,
            task_id: "task-question".to_string(),
            kind: SessionStatusReminderKind::WaitingApproval,
            approval: None,
            open_label: Some("Open".to_string()),
            reply_placeholder: None,
            reply_label: None,
        })
        .expect("toast xml");

        assert!(xml.contains("<actions>"));
        assert!(xml.contains("Open"));
        assert!(!xml.contains("Approve"));
        assert!(!xml.contains("Reject"));
        assert!(!xml.contains("input"));
    }
}
