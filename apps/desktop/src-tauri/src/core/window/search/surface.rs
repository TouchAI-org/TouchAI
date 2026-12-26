// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 搜索窗口组原生 surface 状态。

use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Mutex, MutexGuard, TryLockError,
};
#[cfg(target_os = "windows")]
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::{
    bounds::{SearchWindowDefaults, SearchWindowState},
    protocol::{
        SearchHostPreparationRequest, SearchShortcutAction, SearchSurfaceActivation,
        SearchSurfacePhase, SearchSurfaceProtocol, SearchSurfaceSource,
    },
};
use crate::core::window::search_host::{PhysicalHostFrame, PreparedSearchHost};

pub use super::protocol::SearchSurfaceSource as SearchSurfaceShowSource;

impl SearchSurfaceShowSource {
    /// Classify the native requesting window, never a caller-provided label.
    pub(crate) fn from_requesting_window(label: &str) -> Self {
        if label == crate::core::window::tray::TRAY_MENU_WINDOW_LABEL {
            Self::Tray
        } else {
            Self::Main
        }
    }
}

/// 搜索窗口组隐藏原因。
pub enum SearchSurfaceHideReason {
    AppBlurHide,
    ManualDismiss,
    PolicyToggleHide,
}

impl SearchSurfaceHideReason {
    /// 转成前端事件载荷字符串。
    fn as_str(&self) -> &'static str {
        match self {
            Self::AppBlurHide => "app-blur-hide",
            Self::ManualDismiss => "manual-dismiss",
            Self::PolicyToggleHide => "policy-toggle-hide",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSurfacePreparationToken {
    pub renderer_epoch: u64,
    pub show_epoch: u64,
    pub host_epoch: u64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSurfacePreparationPayload {
    pub renderer_epoch: u64,
    pub show_epoch: u64,
    pub host_epoch: u64,
    pub source: &'static str,
    pub physical_viewport: PhysicalHostFrame,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSurfaceShowStatus {
    status: &'static str,
    renderer_epoch: u64,
    show_epoch: u64,
    host_epoch: u64,
    generation: u64,
}

impl SearchSurfaceShowStatus {
    fn shown(activation: SearchSurfaceActivation) -> Self {
        Self {
            status: "shown",
            renderer_epoch: activation.renderer_epoch,
            show_epoch: activation.show_epoch,
            host_epoch: activation.host_epoch,
            generation: activation.region_generation,
        }
    }

    /// The renderer acknowledged a preparation the host had already replaced.
    /// Reporting `obsolete` lets it end that attempt and wait for the newer
    /// preparation, instead of treating the acknowledgement as broken native
    /// state and hiding a healthy window.
    fn obsolete(token: SearchSurfacePreparationToken) -> Self {
        Self {
            status: "obsolete",
            renderer_epoch: token.renderer_epoch,
            show_epoch: token.show_epoch,
            host_epoch: token.host_epoch,
            generation: 0,
        }
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchSurfaceShownPayload {
    source: &'static str,
    sequence: u64,
    renderer_epoch: u64,
    show_epoch: u64,
    host_epoch: u64,
    generation: u64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchSurfaceHiddenPayload {
    reason: &'static str,
    sequence: u64,
}

/// 搜索窗口组原生运行时状态。
pub struct SearchWindowRuntime {
    hide_on_app_blur: AtomicBool,
    native_drag_active: AtomicBool,
    allow_height_override: AtomicBool,
    visibility_transaction: Mutex<()>,
    surface: Mutex<SearchSurfaceState>,
    sequence: AtomicU64,
    window_state: SearchWindowState,
    native_enabled: bool,
}

#[derive(Debug, Clone, PartialEq)]
struct SearchSurfaceState {
    protocol: SearchSurfaceProtocol,
    pending_preparation: Option<SearchSurfacePreparationState>,
    active_preparation: Option<SearchSurfacePreparationState>,
}

#[derive(Debug, Clone, PartialEq)]
struct SearchSurfacePreparationState {
    payload: SearchSurfacePreparationPayload,
    target_frame: PhysicalHostFrame,
}

impl SearchSurfacePreparationState {
    fn new(payload: SearchSurfacePreparationPayload, host: PreparedSearchHost) -> Self {
        Self {
            payload,
            target_frame: host.target_frame,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HostRefreshOutcome {
    Current,
    Refreshed {
        request: SearchHostPreparationRequest,
        target_frame: PhysicalHostFrame,
    },
    NotApplicable,
}

#[derive(Debug, Clone)]
pub struct SearchSurfaceProtocolSnapshot {
    pub phase: &'static str,
    pub renderer_epoch: u64,
    pub renderer_ready: bool,
    pub desired_visible: bool,
    pub pending_preparation: Option<SearchSurfacePreparationPayload>,
    pub last_shown: Option<SearchSurfaceActivation>,
}

/// 搜索窗口组失焦隐藏决策输入。
#[derive(Debug, Clone, Copy)]
struct FocusLostDecisionInput {
    hide_on_app_blur: bool,
    main_visible: bool,
    main_maximized: bool,
    main_always_on_top: bool,
    app_focused: bool,
}

pub type SearchSurfaceRuntime = SearchWindowRuntime;

impl SearchWindowRuntime {
    /// 创建搜索窗口组运行时。
    pub fn new() -> Self {
        Self::with_native_enabled(true)
    }

    pub(crate) fn for_tests() -> Self {
        Self::with_native_enabled(false)
    }

    fn with_native_enabled(native_enabled: bool) -> Self {
        Self {
            hide_on_app_blur: AtomicBool::new(true),
            native_drag_active: AtomicBool::new(false),
            allow_height_override: AtomicBool::new(false),
            visibility_transaction: Mutex::new(()),
            surface: Mutex::new(SearchSurfaceState {
                protocol: SearchSurfaceProtocol::new(),
                pending_preparation: None,
                active_preparation: None,
            }),
            sequence: AtomicU64::new(0),
            window_state: SearchWindowState::default(),
            native_enabled,
        }
    }

    /// 生成搜索窗口组事实事件的单调序号。
    pub fn next_sequence(&self) -> u64 {
        self.sequence.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// 设置应用失焦时是否自动隐藏搜索窗口组。
    pub fn set_hide_on_app_blur(&self, should_hide: bool) {
        self.hide_on_app_blur.store(should_hide, Ordering::Relaxed);
    }

    /// 读取应用失焦自动隐藏策略。
    pub fn should_hide_on_app_blur(&self) -> bool {
        self.hide_on_app_blur.load(Ordering::Relaxed)
            && !self.native_drag_active.load(Ordering::Relaxed)
    }

    pub(super) fn with_native_drag<T>(
        &self,
        operation: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        if self.native_drag_active.swap(true, Ordering::Relaxed) {
            return Err("Search window drag is already active".to_string());
        }
        let result = operation();
        self.native_drag_active.store(false, Ordering::Relaxed);
        result
    }

    /// 设置当前是否允许用户通过手动 resize 覆盖窗口高度。
    pub fn set_allow_height_override(&self, allow: bool) {
        self.allow_height_override.store(allow, Ordering::Relaxed);
    }

    /// 读取当前是否允许用户通过手动 resize 覆盖窗口高度。
    pub fn should_allow_height_override(&self) -> bool {
        self.allow_height_override.load(Ordering::Relaxed)
    }

    pub(crate) fn renderer_readiness_snapshot(&self) -> (bool, Option<&'static str>) {
        let state = self
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        (
            state.protocol.renderer_ready(),
            (!state.protocol.renderer_ready() && state.protocol.desired_visible())
                .then(|| state.protocol.source())
                .flatten()
                .map(SearchSurfaceSource::as_str),
        )
    }

    pub fn protocol_snapshot(&self) -> SearchSurfaceProtocolSnapshot {
        let state = self
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        SearchSurfaceProtocolSnapshot {
            phase: state.protocol.phase().as_str(),
            renderer_epoch: state.protocol.renderer_epoch(),
            renderer_ready: state.protocol.renderer_ready(),
            desired_visible: state.protocol.desired_visible(),
            pending_preparation: state
                .pending_preparation
                .as_ref()
                .map(|preparation| preparation.payload.clone()),
            last_shown: state.protocol.last_shown(),
        }
    }

    fn try_begin_host_refresh(&self) -> Option<MutexGuard<'_, ()>> {
        if self.native_drag_active.load(Ordering::Relaxed) {
            return None;
        }
        match self.visibility_transaction.try_lock() {
            Ok(guard) => Some(guard),
            Err(TryLockError::Poisoned(error)) => Some(error.into_inner()),
            Err(TryLockError::WouldBlock) => None,
        }
    }

    /// Resize the bounded host without turning the renderer-owned resize into
    /// a new surface preparation. Windows emits a resize callback for the
    /// SetWindowPos below; keeping this transaction locked and rebasing the
    /// accepted host facts prevents that callback from calling show() again.
    pub(crate) fn resize_host_preserving_surface<F>(
        &self,
        resize: F,
    ) -> Result<PreparedSearchHost, String>
    where
        F: FnOnce() -> Result<PreparedSearchHost, String>,
    {
        let _visibility_guard = self
            .visibility_transaction
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let host = resize()?;
        let mut state = self
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        accept_host_resize_for_current_surface(&mut state, host);
        Ok(host)
    }

    pub fn renderer_epoch(&self) -> u64 {
        self.surface
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .protocol
            .renderer_epoch()
    }

    pub fn resolve_shortcut_action(
        &self,
        is_visible: bool,
        is_app_focused: bool,
    ) -> SearchShortcutAction {
        self.surface
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .protocol
            .resolve_shortcut_action(is_visible, is_app_focused)
    }

    fn is_protocol_visible(&self) -> bool {
        self.surface
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .protocol
            .phase()
            == SearchSurfacePhase::Visible
    }

    /// 返回搜索窗口尺寸状态。
    pub fn window_state(&self) -> &SearchWindowState {
        &self.window_state
    }
}

/// 更新搜索窗口默认尺寸。
pub fn update_window_defaults<R: Runtime>(
    app_handle: &AppHandle<R>,
    defaults: SearchWindowDefaults,
) -> Result<SearchWindowDefaults, String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    Ok(runtime.window_state().update_defaults(defaults))
}

/// 判断某次原生失焦是否应该隐藏完整搜索窗口组。
fn should_hide_on_focus_lost(input: FocusLostDecisionInput) -> bool {
    if !input.hide_on_app_blur || !input.main_visible || input.main_always_on_top {
        return false;
    }
    if input.app_focused {
        return false;
    }
    true
}

fn foreground_belongs_to_main_hwnd_family(
    is_same_window: bool,
    is_child_window: bool,
    shares_root: bool,
    shares_root_owner: bool,
) -> bool {
    is_same_window || is_child_window || shares_root || shares_root_owner
}

#[cfg(target_os = "windows")]
fn main_hwnd_family_is_foreground<R: Runtime>(main_window: &tauri::WebviewWindow<R>) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetForegroundWindow, IsChild, GA_ROOT, GA_ROOTOWNER,
    };

    let Ok(main_hwnd) = super::super::window_hwnd(main_window) else {
        return false;
    };
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.0.is_null() {
        return false;
    }

    let main_root = unsafe { GetAncestor(main_hwnd, GA_ROOT) };
    let foreground_root = unsafe { GetAncestor(foreground, GA_ROOT) };
    let main_root_owner = unsafe { GetAncestor(main_hwnd, GA_ROOTOWNER) };
    let foreground_root_owner = unsafe { GetAncestor(foreground, GA_ROOTOWNER) };
    foreground_belongs_to_main_hwnd_family(
        foreground == main_hwnd,
        unsafe { IsChild(main_hwnd, foreground).as_bool() },
        !main_root.0.is_null() && main_root == foreground_root,
        !main_root_owner.0.is_null() && main_root_owner == foreground_root_owner,
    )
}

#[cfg(not(target_os = "windows"))]
fn main_hwnd_family_is_foreground<R: Runtime>(main_window: &tauri::WebviewWindow<R>) -> bool {
    main_window.is_focused().unwrap_or(false)
}

/// 设置搜索窗口组应用失焦隐藏策略。
pub fn set_hide_on_app_blur<R: Runtime>(
    app_handle: &AppHandle<R>,
    should_hide: bool,
) -> Result<(), String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    runtime.set_hide_on_app_blur(should_hide);
    Ok(())
}

/// 设置当前搜索窗口是否允许高度手动 override。
pub fn set_allow_height_override<R: Runtime>(
    app_handle: &AppHandle<R>,
    allow: bool,
) -> Result<(), String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    runtime.set_allow_height_override(allow);
    Ok(())
}

/// 显示搜索窗口组并广播原生事实。
pub fn show_surface_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
    source: SearchSurfaceShowSource,
) -> Result<(), String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Failed to get main window".to_string())?;
    if crate::core::window::webview_recovery::defer_show_if_recovering(
        &window,
        crate::core::window::webview_recovery::ShowIntent::SearchSurface(source),
    ) {
        return Ok(());
    }
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;

    let _visibility_guard = runtime
        .visibility_transaction
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let (host_request, visible_activation) = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let host_request = state.protocol.request_show(source);
        if host_request.is_some() {
            state.pending_preparation = None;
            state.active_preparation = None;
        }
        let visible_activation = (state.protocol.phase() == SearchSurfacePhase::Visible)
            .then(|| state.protocol.last_shown())
            .flatten();
        (host_request, visible_activation)
    };

    if let Some(request) = host_request {
        let _ = prepare_show_locked(app_handle, runtime.inner(), &window, request, None, true)?;
        return Ok(());
    }
    if let Some(activation) = visible_activation {
        activate_main_window(runtime.inner(), &window)?;
        emit_shown(app_handle, runtime.inner(), source, activation)?;
    }
    Ok(())
}

pub fn renderer_epoch<R: Runtime>(app_handle: &AppHandle<R>) -> Result<u64, String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    Ok(runtime.renderer_epoch())
}

pub fn mark_renderer_ready_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
    renderer_epoch: u64,
) -> Result<Option<SearchSurfacePreparationPayload>, String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Failed to get main window".to_string())?;
    let _visibility_guard = runtime
        .visibility_transaction
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let host_request = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if renderer_epoch != state.protocol.renderer_epoch() {
            return Ok(None);
        }
        let request = state.protocol.mark_renderer_ready(renderer_epoch);
        if request.is_none() {
            return Ok(state
                .pending_preparation
                .as_ref()
                .map(|preparation| preparation.payload.clone()));
        }
        request
    };
    prepare_show_locked(
        app_handle,
        runtime.inner(),
        &window,
        host_request.expect("checked host request"),
        None,
        true,
    )
}

/// 隐藏搜索窗口组并广播原生事实。
pub fn hide_surface_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
    reason: SearchSurfaceHideReason,
) -> Result<(), String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Failed to get main window".to_string())?;
    let _visibility_guard = runtime
        .visibility_transaction
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let mut state = runtime
        .surface
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    hide_surface_state_transaction(&mut state, |_| {
        super::hide_search_window_without_animation(&window)
    })?;
    drop(state);
    crate::core::window::webview_recovery::cancel_pending_show(app_handle, "main");
    app_handle
        .emit(
            "search-surface-hidden",
            SearchSurfaceHiddenPayload {
                reason: reason.as_str(),
                sequence: runtime.next_sequence(),
            },
        )
        .map_err(|error| format!("Failed to emit search surface hidden event: {}", error))
}

fn hide_surface_state_transaction<E, F>(
    state: &mut SearchSurfaceState,
    hide_native: F,
) -> Result<(), E>
where
    F: FnOnce(&SearchSurfaceState) -> Result<(), E>,
{
    let previous = state.clone();
    state.protocol.hide();
    state.pending_preparation = None;
    state.active_preparation = None;

    if let Err(error) = hide_native(state) {
        *state = previous;
        return Err(error);
    }

    Ok(())
}

pub fn register_renderer_load_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<u64, String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Failed to get main window".to_string())?;
    let _visibility_guard = runtime
        .visibility_transaction
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let renderer_epoch = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        state.pending_preparation = None;
        state.active_preparation = None;
        state.protocol.page_load_started()
    };
    super::visibility::hide(&window)?;
    Ok(renderer_epoch)
}

pub(crate) fn commit_prepared_region_on_main_thread<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    token: SearchSurfacePreparationToken,
    generation: u64,
) -> Result<Option<SearchSurfaceShowStatus>, String> {
    let app_handle = window.app_handle();
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    let _visibility_guard = runtime
        .visibility_transaction
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    {
        let state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(preparation) = state.protocol.preparation() else {
            return Ok(None);
        };
        let current = SearchSurfacePreparationToken {
            renderer_epoch: preparation.renderer_epoch,
            show_epoch: preparation.show_epoch,
            host_epoch: preparation.host_epoch,
        };
        if token != current {
            return Ok(Some(SearchSurfaceShowStatus::obsolete(current)));
        }
    }
    let inspected = inspect_host(runtime.inner(), window)?;
    let refresh_request = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(preparation) = state.protocol.preparation() else {
            return Ok(None);
        };
        let current = SearchSurfacePreparationToken {
            renderer_epoch: preparation.renderer_epoch,
            show_epoch: preparation.show_epoch,
            host_epoch: preparation.host_epoch,
        };
        if token != current {
            return Ok(Some(SearchSurfaceShowStatus::obsolete(current)));
        }
        match refresh_host_if_needed(&mut state, inspected) {
            HostRefreshOutcome::Current => None,
            HostRefreshOutcome::Refreshed {
                request,
                target_frame,
            } => Some((request, target_frame)),
            HostRefreshOutcome::NotApplicable => return Ok(None),
        }
    };
    if let Some((request, target_frame)) = refresh_request {
        let _ = prepare_show_locked(
            app_handle,
            runtime.inner(),
            window,
            request,
            Some(target_frame),
            false,
        )?;
        return Ok(None);
    }
    let activation = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(preparation) = state.protocol.preparation() else {
            return Ok(None);
        };
        let current = SearchSurfacePreparationToken {
            renderer_epoch: preparation.renderer_epoch,
            show_epoch: preparation.show_epoch,
            host_epoch: preparation.host_epoch,
        };
        if token != current {
            return Ok(Some(SearchSurfaceShowStatus::obsolete(current)));
        }
        let Some(activation) = state.protocol.region_applied(preparation, generation) else {
            // The protocol no longer accepts this preparation (a newer show
            // replaced it, or the surface was hidden meanwhile). That is a
            // superseded attempt, not a broken acknowledgement.
            return Ok(Some(SearchSurfaceShowStatus::obsolete(
                SearchSurfacePreparationToken {
                    renderer_epoch: preparation.renderer_epoch,
                    show_epoch: preparation.show_epoch,
                    host_epoch: preparation.host_epoch,
                },
            )));
        };
        activation
    };

    // A visible host can receive a new region after a bounded resize. Calling
    // show()/set_focus() in that path re-enters the window and steals focus
    // from an open overlay, which is rendered in this same WebView.
    let should_activate_native_window =
        runtime.native_enabled && !super::visibility::is_visible(window);
    if should_activate_native_window {
        if let Err(error) = activate_main_window(runtime.inner(), window) {
            let mut state = runtime
                .surface
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state.protocol.activation_failed(activation);
            state.pending_preparation = None;
            state.active_preparation = None;
            let _ = super::visibility::hide(window);
            return Err(error);
        }
    }
    // The test runtime does not own a real native host, so its mock window
    // visibility is not a reliable activation signal. Emit the same causal
    // shown fact once the protocol transitions to visible.
    if should_activate_native_window || !runtime.native_enabled {
        if let Err(error) = emit_shown(app_handle, runtime.inner(), activation.source, activation) {
            let mut state = runtime
                .surface
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            state.protocol.activation_failed(activation);
            state.pending_preparation = None;
            state.active_preparation = None;
            let _ = super::visibility::hide(window);
            return Err(error);
        }
    }
    {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if state.protocol.activation_succeeded(activation).is_none() {
            state.protocol.activation_failed(activation);
            state.pending_preparation = None;
            let _ = super::visibility::hide(window);
            return Ok(None);
        }
        state.active_preparation = state.pending_preparation.take();
    }
    // The preparation commit is successful even when another native show
    // request made the host visible while the region IPC was in flight. In
    // that case we intentionally skip show()/focus(), but the renderer still
    // needs an acknowledgement for the matching preparation token.
    Ok(Some(SearchSurfaceShowStatus::shown(activation)))
}

/// Re-emit the pending preparation after the hidden host changed size.
///
/// The renderer measures the host before revealing it. A hidden resize (the
/// idle-session clear collapsing the window back to its compact height) invalidates
/// that measurement, and the host that emitted it can no longer describe the frame
/// it will show. Publishing a new host epoch is what lets the renderer measure
/// again instead of waiting forever on a viewport that can never match.
pub(crate) fn republish_preparation_after_host_resize<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<bool, String> {
    let app_handle = window.app_handle();
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    if !runtime.native_enabled {
        return Ok(false);
    }
    let payload = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(payload) = republish_pending_preparation(&mut state) else {
            return Ok(false);
        };
        payload
    };
    emit_preparation_with_retry(&payload, |name, payload| app_handle.emit(name, payload))?;
    Ok(true)
}

/// Emit the preparation, retrying once when the first emit fails.
///
/// The renderer is waiting on this epoch: it holds a token the protocol has
/// already replaced, so a dropped event leaves its commit obsolete with no
/// replacement to switch to. One retry covers a transient emit failure; past
/// that the caller reports the error, because a silent failure would leave the
/// surface hidden with a renderer that never commits.
fn emit_preparation_with_retry<E: std::fmt::Display>(
    payload: &SearchSurfacePreparationPayload,
    mut emit: impl FnMut(&'static str, SearchSurfacePreparationPayload) -> Result<(), E>,
) -> Result<(), String> {
    const EVENT: &str = "search-surface-prepare";
    if let Err(first_error) = emit(EVENT, payload.clone()) {
        emit(EVENT, payload.clone()).map_err(|error| {
            format!(
                "Failed to emit search surface preparation: {error} (first attempt: {first_error})"
            )
        })?;
    }
    Ok(())
}

/// Publish the pending show again with a new host epoch.
///
/// The renderer's commit failed on a token the protocol already replaced, so the
/// host restates the same show against the viewport it will really use. Only a
/// preparation the renderer has not committed yet can be restated: a visible
/// surface has nothing pending, so it publishes nothing.
fn republish_pending_preparation(
    state: &mut SearchSurfaceState,
) -> Option<SearchSurfacePreparationPayload> {
    if !matches!(
        state.protocol.phase(),
        SearchSurfacePhase::Preparing | SearchSurfacePhase::Activating
    ) {
        return None;
    }
    // `accept_host_resize_for_current_surface` already rebased the accepted
    // viewport, so the pending state describes the frame the host will show.
    let pending = state.pending_preparation.as_ref()?;
    let viewport = pending.payload.physical_viewport;
    let scale_factor = pending.payload.scale_factor;
    let target_frame = pending.target_frame;
    let request = state.protocol.request_host_refresh()?;
    let preparation = state.protocol.host_prepared(request)?;
    let payload = SearchSurfacePreparationPayload {
        renderer_epoch: preparation.renderer_epoch,
        show_epoch: preparation.show_epoch,
        host_epoch: preparation.host_epoch,
        source: preparation.source.as_str(),
        physical_viewport: viewport,
        scale_factor,
    };
    state.pending_preparation = Some(SearchSurfacePreparationState {
        payload: payload.clone(),
        target_frame,
    });
    Some(payload)
}

pub(crate) fn refresh_visible_host_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<bool, String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    if !runtime.native_enabled {
        return Ok(false);
    }
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Failed to get main window".to_string())?;
    let Some(_visibility_guard) = runtime.try_begin_host_refresh() else {
        return Ok(false);
    };
    let snapshot = runtime.window_state().snapshot();
    let inspected = crate::core::window::search_host::inspect_main_search_host_for_panel(
        &window,
        snapshot.current_width,
        snapshot.current_height,
    )?;
    let answer = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        host_refresh_answer(&mut state, inspected)
    };
    match answer {
        HostRefreshAnswer::Publish {
            request,
            target_frame,
        } => Ok(prepare_show_locked(
            app_handle,
            runtime.inner(),
            &window,
            request,
            Some(target_frame),
            false,
        )?
        .is_some()),
        HostRefreshAnswer::Republish => republish_preparation_after_host_resize(&window),
        HostRefreshAnswer::Nothing => Ok(false),
    }
}

/// What a renderer refresh request should publish.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HostRefreshAnswer {
    Publish {
        request: SearchHostPreparationRequest,
        target_frame: PhysicalHostFrame,
    },
    Republish,
    Nothing,
}

/// Decide what the renderer's refresh request gets for the state it found.
///
/// An unchanged frame needs no rebuild, but the renderer asked because it cannot
/// commit the preparation it holds. Answering "nothing to do" would end the show
/// on a token the host has already replaced, so the pending preparation is
/// published again with a new host epoch.
fn host_refresh_answer(
    state: &mut SearchSurfaceState,
    inspected: PreparedSearchHost,
) -> HostRefreshAnswer {
    match refresh_host_if_needed(state, inspected) {
        HostRefreshOutcome::Refreshed {
            request,
            target_frame,
        } => HostRefreshAnswer::Publish {
            request,
            target_frame,
        },
        // Nothing is pending once the surface is visible, so a refresh there has
        // no preparation to restate and ends the attempt like any other no-op.
        HostRefreshOutcome::Current if state.protocol.phase() == SearchSurfacePhase::Visible => {
            HostRefreshAnswer::Nothing
        }
        HostRefreshOutcome::Current => HostRefreshAnswer::Republish,
        HostRefreshOutcome::NotApplicable => HostRefreshAnswer::Nothing,
    }
}

fn refresh_host_if_needed(
    state: &mut SearchSurfaceState,
    inspected: PreparedSearchHost,
) -> HostRefreshOutcome {
    let phase = state.protocol.phase();
    let expected = match state.protocol.phase() {
        SearchSurfacePhase::Preparing | SearchSurfacePhase::Activating => {
            state.pending_preparation.as_ref()
        }
        SearchSurfacePhase::Visible => state.active_preparation.as_ref(),
        SearchSurfacePhase::Hidden | SearchSurfacePhase::PreparingHost => None,
    };
    let Some(expected) = expected else {
        return HostRefreshOutcome::NotApplicable;
    };
    let expected_physical_viewport = expected.payload.physical_viewport;
    let expected_scale_factor = expected.payload.scale_factor;
    let expected_target_frame = expected.target_frame;

    // On Windows, panel dragging never changes the host. A displaced viewport
    // must be reconciled against the desktop, including position-only changes.
    let same_scale_factor = (expected_scale_factor - inspected.scale_factor).abs() < 0.000_001;
    let same_current_size = expected_physical_viewport.width == inspected.frame.width
        && expected_physical_viewport.height == inspected.frame.height;
    let same_target_size = expected_target_frame.width == inspected.target_frame.width
        && expected_target_frame.height == inspected.target_frame.height;
    let accepted_position = !cfg!(target_os = "windows")
        || (expected_physical_viewport.x == inspected.frame.x
            && expected_physical_viewport.y == inspected.frame.y
            && expected_target_frame.x == inspected.target_frame.x
            && expected_target_frame.y == inspected.target_frame.y);
    if phase == SearchSurfacePhase::Visible
        && !inspected.scale_mismatch
        && same_scale_factor
        && same_current_size
        && same_target_size
        && accepted_position
    {
        if let Some(accepted) = state.active_preparation.as_mut() {
            accepted.payload.physical_viewport = inspected.frame;
            accepted.target_frame = inspected.frame;
            return HostRefreshOutcome::Current;
        }
    }
    if !inspected.scale_mismatch
        && same_scale_factor
        && same_current_size
        && same_target_size
        && accepted_position
    {
        let accepted = match phase {
            SearchSurfacePhase::Preparing | SearchSurfacePhase::Activating => {
                state.pending_preparation.as_mut()
            }
            SearchSurfacePhase::Visible => state.active_preparation.as_mut(),
            SearchSurfacePhase::Hidden | SearchSurfacePhase::PreparingHost => None,
        };
        if let Some(accepted) = accepted {
            accepted.payload.physical_viewport = inspected.frame;
            accepted.target_frame = inspected.target_frame;
        }
        return HostRefreshOutcome::Current;
    }

    let host_facts_changed = inspected.scale_mismatch
        || expected_physical_viewport != inspected.frame
        || (expected_scale_factor - inspected.scale_factor).abs() >= 0.000_001
        || expected_target_frame != inspected.target_frame;
    if !host_facts_changed {
        return HostRefreshOutcome::Current;
    }

    let Some(request) = state.protocol.request_host_refresh() else {
        return HostRefreshOutcome::NotApplicable;
    };
    state.pending_preparation = None;
    state.active_preparation = None;
    HostRefreshOutcome::Refreshed {
        request,
        target_frame: if cfg!(target_os = "windows") {
            inspected.target_frame
        } else {
            PhysicalHostFrame {
                x: inspected.frame.x,
                y: inspected.frame.y,
                ..inspected.target_frame
            }
        },
    }
}

fn accept_host_resize_for_current_surface(
    state: &mut SearchSurfaceState,
    host: PreparedSearchHost,
) -> bool {
    let accepted = match state.protocol.phase() {
        SearchSurfacePhase::Preparing | SearchSurfacePhase::Activating => {
            state.pending_preparation.as_mut()
        }
        SearchSurfacePhase::Visible => state.active_preparation.as_mut(),
        SearchSurfacePhase::Hidden | SearchSurfacePhase::PreparingHost => None,
    };
    let Some(accepted) = accepted else {
        return false;
    };

    accepted.payload.physical_viewport = host.frame;
    accepted.payload.scale_factor = host.scale_factor;
    accepted.target_frame = host.target_frame;
    true
}

fn prepare_show_locked<R: Runtime>(
    app_handle: &AppHandle<R>,
    runtime: &SearchWindowRuntime,
    window: &tauri::WebviewWindow<R>,
    request: SearchHostPreparationRequest,
    target_frame: Option<PhysicalHostFrame>,
    hide_before_prepare: bool,
) -> Result<Option<SearchSurfacePreparationPayload>, String> {
    // The first show must stay hidden until the renderer has applied the
    // matching native region. A visible host refresh is different: hiding it
    // here turns every content resize into a visible re-entry animation.
    if hide_before_prepare {
        super::visibility::hide(window)?;
    }
    let host = prepare_host(runtime, window, target_frame)?;
    let payload = {
        let mut state = runtime
            .surface
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(preparation) = state.protocol.host_prepared(request) else {
            return Ok(None);
        };
        let payload = SearchSurfacePreparationPayload {
            renderer_epoch: preparation.renderer_epoch,
            show_epoch: preparation.show_epoch,
            host_epoch: preparation.host_epoch,
            source: preparation.source.as_str(),
            physical_viewport: host.frame,
            scale_factor: host.scale_factor,
        };
        state.pending_preparation = Some(SearchSurfacePreparationState::new(payload.clone(), host));
        payload
    };
    app_handle
        .emit("search-surface-prepare", payload.clone())
        .map_err(|error| format!("Failed to emit search surface preparation: {error}"))?;
    Ok(Some(payload))
}

fn prepare_host<R: Runtime>(
    runtime: &SearchWindowRuntime,
    window: &tauri::WebviewWindow<R>,
    target_frame: Option<PhysicalHostFrame>,
) -> Result<PreparedSearchHost, String> {
    if runtime.native_enabled {
        return match target_frame {
            Some(target_frame) => {
                crate::core::window::search_host::prepare_main_search_host_for_target_frame(
                    window,
                    target_frame,
                )
            }
            None => {
                let snapshot = runtime.window_state().snapshot();
                crate::core::window::search_host::prepare_main_search_host_for_panel(
                    window,
                    snapshot.current_width,
                    snapshot.current_height,
                )
            }
        };
    }
    let frame = PhysicalHostFrame {
        x: -1920,
        y: 0,
        width: 1920,
        height: 1040,
    };
    Ok(PreparedSearchHost {
        scale_mismatch: false,
        frame,
        target_frame: frame,
        scale_factor: 1.25,
    })
}

fn inspect_host<R: Runtime>(
    runtime: &SearchWindowRuntime,
    window: &tauri::WebviewWindow<R>,
) -> Result<PreparedSearchHost, String> {
    if runtime.native_enabled {
        let snapshot = runtime.window_state().snapshot();
        return crate::core::window::search_host::inspect_main_search_host_for_panel(
            window,
            snapshot.current_width,
            snapshot.current_height,
        );
    }
    prepare_host(runtime, window, None)
}

fn activate_main_window<R: Runtime>(
    runtime: &SearchWindowRuntime,
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    // Host preparation may be deferred; count activation at the actual foreground transition.
    if !super::visibility::is_visible(window) || !window.is_focused().unwrap_or(false) {
        if let Some(analytics) = window
            .app_handle()
            .try_state::<crate::core::analytics::AnalyticsRuntime>()
        {
            analytics.begin_foreground_activation();
        }
    }
    if runtime.native_enabled {
        return super::show_and_activate_search_window(window);
    }
    super::visibility::show(window)?;
    window.set_focus().map_err(|error| error.to_string())
}

fn emit_shown<R: Runtime>(
    app_handle: &AppHandle<R>,
    runtime: &SearchWindowRuntime,
    source: SearchSurfaceSource,
    activation: SearchSurfaceActivation,
) -> Result<(), String> {
    app_handle
        .emit(
            "search-surface-shown",
            SearchSurfaceShownPayload {
                source: source.as_str(),
                sequence: runtime.next_sequence(),
                renderer_epoch: activation.renderer_epoch,
                show_epoch: activation.show_epoch,
                host_epoch: activation.host_epoch,
                generation: activation.region_generation,
            },
        )
        .map_err(|error| format!("Failed to emit search surface shown event: {error}"))
}

/// 在原生窗口失焦时判断是否离开搜索窗口组，必要时隐藏完整 surface。
pub(crate) fn handle_focus_lost_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<(), String> {
    let runtime = app_handle
        .try_state::<SearchWindowRuntime>()
        .ok_or_else(|| "Search window runtime is not initialized".to_string())?;
    if !runtime.is_protocol_visible() {
        return Ok(());
    }

    let Some(main_window) = app_handle.get_webview_window("main") else {
        return Ok(());
    };
    let decision_input = FocusLostDecisionInput {
        hide_on_app_blur: runtime.should_hide_on_app_blur(),
        main_visible: super::visibility::is_visible(&main_window),
        main_maximized: main_window.is_maximized().unwrap_or(false),
        main_always_on_top: main_window.is_always_on_top().unwrap_or(false),
        app_focused: main_hwnd_family_is_foreground(&main_window),
    };
    let should_hide = should_hide_on_focus_lost(decision_input);
    if !should_hide {
        return Ok(());
    }

    hide_surface_on_main_thread(app_handle, SearchSurfaceHideReason::AppBlurHide)
}

/// 处理搜索窗口组窗口失焦事件。
pub fn handle_window_blur_on_main_thread<R: Runtime>(
    app_handle: &AppHandle<R>,
    window_label: &str,
) {
    if window_label != "main" {
        return;
    }

    #[cfg(target_os = "windows")]
    {
        // Tauri can dispatch Focused(false) before Windows publishes the next
        // foreground HWND. Recheck from the main thread after that handoff so
        // a stale main-window foreground result cannot suppress app-blur hide.
        const FOREGROUND_RECHECK_DELAY: Duration = Duration::from_millis(25);
        let app_for_recheck = app_handle.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(FOREGROUND_RECHECK_DELAY).await;
            let app_for_main_thread = app_for_recheck.clone();
            if let Err(error) = app_for_recheck.run_on_main_thread(move || {
                if let Err(error) = handle_focus_lost_on_main_thread(&app_for_main_thread) {
                    log::warn!("Failed to handle delayed search surface blur: {error}");
                }
            }) {
                log::warn!("Failed to schedule delayed search surface blur: {error}");
            }
        });
        return;
    }

    #[cfg(not(target_os = "windows"))]
    if let Err(error) = handle_focus_lost_on_main_thread(app_handle) {
        log::warn!(
            "Failed to handle search surface blur for '{}': {}",
            window_label,
            error
        );
    }
}

impl Default for SearchWindowRuntime {
    /// 创建默认搜索窗口组运行时。
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod drag_tests {
    use super::SearchWindowRuntime;

    #[test]
    fn user_keeps_a_native_drag_visible_without_host_refresh_until_the_move_loop_ends() {
        let runtime = SearchWindowRuntime::new();
        runtime
            .with_native_drag(|| {
                assert!(!runtime.should_hide_on_app_blur());
                assert!(runtime.try_begin_host_refresh().is_none());
                assert!(runtime.with_native_drag(|| Ok(())).is_err());
                Ok(())
            })
            .unwrap();
        assert!(runtime.should_hide_on_app_blur());
        assert!(runtime.try_begin_host_refresh().is_some());
    }

    #[test]
    fn user_recovers_blur_and_refresh_policy_after_native_drag_failure() {
        let runtime = SearchWindowRuntime::new();
        assert!(runtime
            .with_native_drag(|| Err::<(), _>("failed".to_string()))
            .is_err());
        assert!(runtime.should_hide_on_app_blur());
        assert!(runtime.try_begin_host_refresh().is_some());
    }
}

#[cfg(test)]
mod tests {
    use super::super::protocol::{
        SearchShortcutAction, SearchSurfacePhase, SearchSurfacePreparation, SearchSurfaceProtocol,
        SearchSurfaceSource,
    };
    use super::{
        accept_host_resize_for_current_surface, emit_preparation_with_retry,
        foreground_belongs_to_main_hwnd_family, hide_surface_state_transaction,
        host_refresh_answer, refresh_host_if_needed, republish_pending_preparation,
        should_hide_on_focus_lost, FocusLostDecisionInput, HostRefreshAnswer, HostRefreshOutcome,
        SearchSurfacePreparationPayload, SearchSurfacePreparationState,
        SearchSurfacePreparationToken, SearchSurfaceShowStatus, SearchSurfaceState,
        SearchWindowRuntime,
    };
    use crate::core::window::search_host::{PhysicalHostFrame, PreparedSearchHost};

    #[test]
    fn user_sees_which_entry_point_opened_the_search_window() {
        for (source, expected) in [
            (SearchSurfaceSource::Shortcut, "shortcut"),
            (SearchSurfaceSource::Notification, "notification"),
            (SearchSurfaceSource::Tray, "tray"),
            (SearchSurfaceSource::Main, "main"),
        ] {
            assert_eq!(source.as_str(), expected);
        }
    }

    #[test]
    fn user_gets_a_tray_entry_when_the_tray_menu_asks_for_the_search_window() {
        assert_eq!(
            SearchSurfaceSource::from_requesting_window(
                crate::core::window::tray::TRAY_MENU_WINDOW_LABEL
            ),
            SearchSurfaceSource::Tray
        );
        assert_eq!(
            SearchSurfaceSource::from_requesting_window("main"),
            SearchSurfaceSource::Main
        );
    }

    #[test]
    fn runtime_protocol_snapshot_starts_hidden_and_not_ready() {
        let runtime = SearchWindowRuntime::new();
        let snapshot = runtime.protocol_snapshot();

        assert_eq!(snapshot.phase, "hidden");
        assert!(!snapshot.renderer_ready);
        assert!(!snapshot.desired_visible);
        assert!(snapshot.pending_preparation.is_none());
    }

    #[test]
    fn host_refresh_skips_an_active_visibility_transaction_without_waiting() {
        let runtime = SearchWindowRuntime::for_tests();
        let active_transaction = runtime
            .visibility_transaction
            .lock()
            .unwrap_or_else(|error| error.into_inner());

        assert!(runtime.try_begin_host_refresh().is_none());

        drop(active_transaction);
        assert!(runtime.try_begin_host_refresh().is_some());
    }

    fn decision_input() -> FocusLostDecisionInput {
        FocusLostDecisionInput {
            hide_on_app_blur: true,
            main_visible: true,
            main_maximized: false,
            main_always_on_top: false,
            app_focused: false,
        }
    }

    #[test]
    fn user_sees_the_surface_hidden_when_the_app_loses_focus() {
        let should_hide = should_hide_on_focus_lost(decision_input());

        assert!(should_hide);
    }

    #[test]
    fn blur_does_not_hide_surface_when_policy_is_disabled() {
        let should_hide = should_hide_on_focus_lost(FocusLostDecisionInput {
            hide_on_app_blur: false,
            ..decision_input()
        });

        assert!(!should_hide);
    }

    #[test]
    fn blur_does_not_hide_surface_while_app_is_still_focused() {
        let should_hide = should_hide_on_focus_lost(FocusLostDecisionInput {
            app_focused: true,
            ..decision_input()
        });

        assert!(!should_hide);
    }

    #[test]
    fn foreground_hwnd_family_accepts_only_main_relationships() {
        for relationship in [
            (true, false, false, false),
            (false, true, false, false),
            (false, false, true, false),
            (false, false, false, true),
        ] {
            assert!(foreground_belongs_to_main_hwnd_family(
                relationship.0,
                relationship.1,
                relationship.2,
                relationship.3,
            ));
        }
        assert!(!foreground_belongs_to_main_hwnd_family(
            false, false, false, false,
        ));
    }

    #[test]
    fn blur_does_not_hide_pinned_or_expanded_surfaces() {
        for input in [
            FocusLostDecisionInput {
                main_always_on_top: true,
                ..decision_input()
            },
            FocusLostDecisionInput {
                main_maximized: true,
                ..decision_input()
            },
        ] {
            assert!(!should_hide_on_focus_lost(input));
        }
    }

    #[test]
    fn protocol_ignores_an_old_host_ack_after_a_new_show_intent() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let old_host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let current_host = protocol
            .request_show(SearchSurfaceSource::Notification)
            .expect("new show intent should supersede the old host request");

        assert!(protocol.host_prepared(old_host).is_none());
        assert_eq!(protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(protocol.host_prepared(current_host).is_some());
    }

    #[test]
    fn protocol_matching_region_token_activates_exactly_once() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let preparation = protocol
            .host_prepared(host)
            .expect("current host request should produce a preparation");

        let activation = protocol
            .region_applied(preparation, 17)
            .expect("matching final region should activate");
        assert_eq!(protocol.phase(), SearchSurfacePhase::Activating);
        assert!(protocol.region_applied(preparation, 17).is_none());
        assert!(protocol.activation_succeeded(activation).is_some());
        assert_eq!(protocol.phase(), SearchSurfacePhase::Visible);
        assert!(protocol.activation_succeeded(activation).is_none());
    }

    #[test]
    fn protocol_rejects_ack_superseded_by_new_show_or_hide() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let first_host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let first_preparation = protocol
            .host_prepared(first_host)
            .expect("first host preparation should be current");

        let second_host = protocol
            .request_show(SearchSurfaceSource::Notification)
            .expect("second show should supersede the first preparation");
        assert!(protocol.region_applied(first_preparation, 1).is_none());
        let second_preparation = protocol
            .host_prepared(second_host)
            .expect("second host preparation should be current");

        protocol.hide();

        assert!(protocol.region_applied(second_preparation, 2).is_none());
        assert_eq!(protocol.phase(), SearchSurfacePhase::Hidden);
    }

    #[test]
    fn protocol_reload_invalidates_old_renderer_ready_and_region_ack() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch_one = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch_one);
        let first_host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let first_preparation = protocol
            .host_prepared(first_host)
            .expect("first renderer should receive a preparation");

        let renderer_epoch_two = protocol.page_load_started();

        assert!(protocol.mark_renderer_ready(renderer_epoch_one).is_none());
        assert!(protocol.region_applied(first_preparation, 1).is_none());
        assert_eq!(protocol.phase(), SearchSurfacePhase::Hidden);
        assert!(protocol.mark_renderer_ready(renderer_epoch_two).is_some());
    }

    #[test]
    fn protocol_pending_second_shortcut_resolves_to_hide() {
        let mut protocol = SearchSurfaceProtocol::new();
        assert!(protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .is_none());

        assert_eq!(
            protocol.resolve_shortcut_action(false, false),
            SearchShortcutAction::Hide
        );
    }

    #[test]
    fn protocol_visible_host_refresh_invalidates_old_region_and_advances_host_epoch() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let first_preparation = protocol.host_prepared(host).expect("first preparation");
        let activation = protocol
            .region_applied(first_preparation, 9)
            .expect("first region commit");
        protocol
            .activation_succeeded(activation)
            .expect("first activation");

        let refreshed_host = protocol
            .request_host_refresh()
            .expect("visible desired surface should refresh its host");

        assert_eq!(protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(protocol.region_applied(first_preparation, 10).is_none());
        let refreshed_preparation = protocol
            .host_prepared(refreshed_host)
            .expect("current refreshed host should prepare");
        assert_eq!(
            refreshed_preparation.show_epoch,
            first_preparation.show_epoch
        );
        assert!(refreshed_preparation.host_epoch > first_preparation.host_epoch);
    }

    #[test]
    fn protocol_preparing_host_refresh_invalidates_old_region_and_advances_host_epoch() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let first_preparation = protocol.host_prepared(host).expect("first preparation");

        let refreshed_host = protocol
            .request_host_refresh()
            .expect("preparing desired surface should refresh its host");

        assert_eq!(protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(protocol.region_applied(first_preparation, 10).is_none());
        let refreshed_preparation = protocol
            .host_prepared(refreshed_host)
            .expect("current refreshed host should prepare");
        assert_eq!(
            refreshed_preparation.show_epoch,
            first_preparation.show_epoch
        );
        assert!(refreshed_preparation.host_epoch > first_preparation.host_epoch);
    }

    #[test]
    fn user_gets_an_obsolete_acknowledgement_when_the_host_replaced_the_preparation() {
        // The renderer is told the commit no longer describes the current
        // preparation, instead of receiving no acknowledgement at all: a missing
        // status is indistinguishable from a protocol violation.
        let status = SearchSurfaceShowStatus::obsolete(SearchSurfacePreparationToken {
            renderer_epoch: 3,
            show_epoch: 7,
            host_epoch: 11,
        });
        let json = serde_json::to_value(&status).expect("status serializes");

        assert_eq!(json["status"], "obsolete");
        assert_eq!(json["rendererEpoch"], 3);
        assert_eq!(json["showEpoch"], 7);
        assert_eq!(json["hostEpoch"], 11);
    }

    #[test]
    fn protocol_activating_host_refresh_invalidates_old_activation() {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let first_preparation = protocol.host_prepared(host).expect("first preparation");
        let old_activation = protocol
            .region_applied(first_preparation, 10)
            .expect("matching region should begin activation");

        let refreshed_host = protocol
            .request_host_refresh()
            .expect("activating desired surface should refresh its host");

        assert_eq!(protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(protocol.activation_succeeded(old_activation).is_none());
        let refreshed_preparation = protocol
            .host_prepared(refreshed_host)
            .expect("current refreshed host should prepare");
        assert_eq!(
            refreshed_preparation.show_epoch,
            first_preparation.show_epoch
        );
        assert!(refreshed_preparation.host_epoch > first_preparation.host_epoch);
    }

    fn host_frame(width: i32) -> PhysicalHostFrame {
        PhysicalHostFrame {
            x: -1920,
            y: 0,
            width,
            height: 1040,
        }
    }

    fn preparation_payload(
        preparation: SearchSurfacePreparation,
        frame: PhysicalHostFrame,
        scale_factor: f64,
    ) -> SearchSurfacePreparationPayload {
        SearchSurfacePreparationPayload {
            renderer_epoch: preparation.renderer_epoch,
            show_epoch: preparation.show_epoch,
            host_epoch: preparation.host_epoch,
            source: preparation.source.as_str(),
            physical_viewport: frame,
            scale_factor,
        }
    }

    fn prepared_host(
        actual_width: i32,
        target_width: i32,
        scale_factor: f64,
    ) -> PreparedSearchHost {
        PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(actual_width),
            target_frame: host_frame(target_width),
            scale_factor,
        }
    }

    fn preparing_surface_state_from_host(
        accepted_host: PreparedSearchHost,
    ) -> (SearchSurfaceState, SearchSurfacePreparation) {
        let mut protocol = SearchSurfaceProtocol::new();
        let renderer_epoch = protocol.renderer_epoch();
        protocol.mark_renderer_ready(renderer_epoch);
        let host = protocol
            .request_show(SearchSurfaceSource::Shortcut)
            .expect("ready renderer should prepare the host");
        let preparation = protocol.host_prepared(host).expect("first preparation");
        let payload =
            preparation_payload(preparation, accepted_host.frame, accepted_host.scale_factor);
        (
            SearchSurfaceState {
                protocol,
                pending_preparation: Some(SearchSurfacePreparationState::new(
                    payload,
                    accepted_host,
                )),
                active_preparation: None,
            },
            preparation,
        )
    }

    fn preparing_surface_state() -> (SearchSurfaceState, SearchSurfacePreparation) {
        preparing_surface_state_from_host(prepared_host(1920, 1920, 1.25))
    }

    fn visible_surface_state() -> SearchSurfaceState {
        let (mut state, preparation) = preparing_surface_state();
        let activation = state
            .protocol
            .region_applied(preparation, 41)
            .expect("prepared region should activate");
        state
            .protocol
            .activation_succeeded(activation)
            .expect("activation should become visible");
        state.active_preparation = state.pending_preparation.take();
        state
    }

    #[test]
    fn hide_transaction_invalidates_surface_before_native_hide() {
        let mut state = visible_surface_state();

        hide_surface_state_transaction(&mut state, |hidden| {
            assert_eq!(hidden.protocol.phase(), SearchSurfacePhase::Hidden);
            assert!(hidden.pending_preparation.is_none());
            assert!(hidden.active_preparation.is_none());
            Ok::<(), &'static str>(())
        })
        .expect("native hide should succeed");

        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Hidden);
        assert!(state.pending_preparation.is_none());
        assert!(state.active_preparation.is_none());
    }

    #[test]
    fn hide_transaction_restores_exact_state_when_native_hide_fails() {
        let mut state = visible_surface_state();
        let previous = state.clone();

        let error =
            hide_surface_state_transaction(&mut state, |_| Err::<(), _>("native hide failed"))
                .expect_err("native hide failure should propagate");

        assert_eq!(error, "native hide failed");
        assert_eq!(state, previous);
    }

    #[test]
    fn user_gets_a_republished_preparation_when_the_refresh_finds_an_unchanged_frame() {
        let (mut state, old_preparation) = preparing_surface_state();
        let unchanged = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1920),
            target_frame: host_frame(1920),
            scale_factor: 1.25,
        };

        assert_eq!(
            host_refresh_answer(&mut state, unchanged),
            HostRefreshAnswer::Republish
        );
        // A visible surface has nothing pending to restate, so the decision has to
        // agree with the publication it dispatches to instead of promising one.
        let mut visible = visible_surface_state();
        assert_eq!(
            host_refresh_answer(&mut visible, unchanged),
            HostRefreshAnswer::Nothing
        );
        assert!(republish_pending_preparation(&mut visible).is_none());

        let republished =
            republish_pending_preparation(&mut state).expect("the pending show should be restated");
        assert_eq!(republished.show_epoch, old_preparation.show_epoch);
        assert_eq!(republished.renderer_epoch, old_preparation.renderer_epoch);
        assert!(republished.host_epoch > old_preparation.host_epoch);
        // The restated preparation keeps the viewport the host will really use.
        assert_eq!(republished.physical_viewport, host_frame(1920));
        assert_eq!(republished.scale_factor, 1.25);
        assert_eq!(
            state
                .pending_preparation
                .as_ref()
                .expect("the restated preparation stays pending")
                .payload,
            republished
        );
        let current = state
            .protocol
            .preparation()
            .expect("the restated preparation is current");
        assert_eq!(current.show_epoch, republished.show_epoch);
        assert_eq!(current.host_epoch, republished.host_epoch);
        assert!(state.protocol.region_applied(old_preparation, 11).is_none());
        assert!(state.protocol.region_applied(current, 12).is_some());
    }

    #[test]
    fn user_gets_a_republished_preparation_while_the_surface_is_activating() {
        let (mut state, old_preparation) = preparing_surface_state();
        let _activation = state
            .protocol
            .region_applied(old_preparation, 41)
            .expect("prepared region should activate");
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Activating);

        let republished =
            republish_pending_preparation(&mut state).expect("the pending show should be restated");

        assert_eq!(republished.show_epoch, old_preparation.show_epoch);
        assert!(republished.host_epoch > old_preparation.host_epoch);
        let current = state
            .protocol
            .preparation()
            .expect("the restated preparation is current");
        assert!(state.protocol.region_applied(old_preparation, 42).is_none());
        assert!(state.protocol.region_applied(current, 43).is_some());
    }

    #[test]
    fn user_gets_the_preparation_emitted_again_when_the_first_emit_fails() {
        let (state, _preparation) = preparing_surface_state();
        let payload = state
            .pending_preparation
            .expect("the pending preparation")
            .payload;
        let attempts = std::sync::Mutex::new(Vec::new());

        let result = emit_preparation_with_retry(&payload, |name, emitted| {
            attempts.lock().unwrap().push((name, emitted.clone()));
            if attempts.lock().unwrap().len() == 1 {
                return Err("emit failed");
            }
            Ok::<(), &'static str>(())
        });

        assert!(result.is_ok());
        let attempts = attempts.lock().unwrap();
        assert_eq!(attempts.len(), 2);
        // Both attempts name the event the renderer listens for, and carry the
        // same preparation.
        assert!(attempts
            .iter()
            .all(|(name, _)| *name == "search-surface-prepare"));
        assert!(attempts.iter().all(|(_, emitted)| *emitted == payload));
    }

    #[test]
    fn user_gets_both_emit_failures_when_the_retry_fails_too() {
        let (state, _preparation) = preparing_surface_state();
        let payload = state
            .pending_preparation
            .expect("the pending preparation")
            .payload;

        let error = emit_preparation_with_retry(&payload, |_name, _emitted| {
            Err::<(), &'static str>("emit failed")
        })
        .expect_err("two failed emits should surface an error");

        assert_eq!(
            error,
            "Failed to emit search surface preparation: emit failed (first attempt: emit failed)"
        );
    }

    #[test]
    fn user_gets_nothing_republished_without_a_pending_preparation() {
        let mut visible = visible_surface_state();

        assert!(republish_pending_preparation(&mut visible).is_none());
    }

    #[test]
    fn user_gets_a_rebuilt_host_when_the_refresh_finds_a_changed_frame() {
        let (mut state, _preparation) = preparing_surface_state();
        let resized = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1918),
            target_frame: host_frame(1918),
            scale_factor: 1.25,
        };

        assert!(matches!(
            host_refresh_answer(&mut state, resized),
            HostRefreshAnswer::Publish { .. }
        ));
    }

    #[test]
    fn user_gets_nothing_when_the_surface_holds_no_preparation_to_republish() {
        let (mut hidden, _) = preparing_surface_state();
        hidden.protocol.hide();
        hidden.pending_preparation = None;
        assert_eq!(
            host_refresh_answer(
                &mut hidden,
                PreparedSearchHost {
                    scale_mismatch: false,
                    frame: host_frame(1920),
                    target_frame: host_frame(1920),
                    scale_factor: 1.25,
                }
            ),
            HostRefreshAnswer::Nothing
        );
    }

    #[test]
    fn host_fact_mismatch_refreshes_preparing_transaction_and_invalidates_old_ack() {
        let (mut state, old_preparation) = preparing_surface_state();
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1918),
            target_frame: host_frame(1918),
            scale_factor: 1.25,
        };

        let request = match refresh_host_if_needed(&mut state, inspected) {
            HostRefreshOutcome::Refreshed { request, .. } => request,
            _ => panic!("mismatched pending host facts should refresh"),
        };

        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(state.protocol.region_applied(old_preparation, 11).is_none());
        let refreshed = state
            .protocol
            .host_prepared(request)
            .expect("refreshed host should produce a new preparation");
        assert_eq!(refreshed.show_epoch, old_preparation.show_epoch);
        assert!(refreshed.host_epoch > old_preparation.host_epoch);
    }

    #[test]
    fn matching_pending_host_facts_do_not_refresh_before_commit() {
        let (mut state, preparation) = preparing_surface_state();
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1920),
            target_frame: host_frame(1920),
            scale_factor: 1.25,
        };

        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Current
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Preparing);
        assert_eq!(state.protocol.preparation(), Some(preparation));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn host_position_change_rebases_preparation_without_refreshing() {
        let accepted_host = prepared_host(1920, 1920, 1.25);
        let (mut state, preparation) = preparing_surface_state_from_host(accepted_host);
        let moved_frame = PhysicalHostFrame {
            x: -1800,
            y: 32,
            width: 1920,
            height: 1040,
        };
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: moved_frame,
            target_frame: host_frame(1920),
            scale_factor: 1.25,
        };

        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Current
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Preparing);
        assert_eq!(state.protocol.preparation(), Some(preparation));
        let pending = state
            .pending_preparation
            .as_ref()
            .expect("position changes should update the accepted host facts");
        assert_eq!(pending.payload.physical_viewport, moved_frame);
        assert_eq!(pending.target_frame, host_frame(1920));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn visible_host_position_change_rebases_without_refreshing() {
        let mut state = visible_surface_state();
        let moved_frame = PhysicalHostFrame {
            x: -1800,
            y: 32,
            width: 1920,
            height: 1040,
        };
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: moved_frame,
            target_frame: host_frame(1920),
            scale_factor: 1.25,
        };

        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Current
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Visible);
        assert!(state.pending_preparation.is_none());
        let active = state
            .active_preparation
            .as_ref()
            .expect("visible position changes should update the active host facts");
        assert_eq!(active.payload.physical_viewport, moved_frame);
        assert_eq!(active.target_frame, moved_frame);
    }

    #[test]
    fn visible_resize_commit_rebases_active_host_without_starting_preparation() {
        let mut state = visible_surface_state();
        let resized_host = PreparedSearchHost {
            scale_mismatch: false,
            frame: PhysicalHostFrame {
                x: -1800,
                y: 32,
                width: 1920,
                height: 1500,
            },
            target_frame: PhysicalHostFrame {
                x: -1800,
                y: 32,
                width: 1920,
                height: 1500,
            },
            scale_factor: 1.25,
        };

        assert!(accept_host_resize_for_current_surface(
            &mut state,
            resized_host
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Visible);
        assert!(matches!(
            refresh_host_if_needed(&mut state, resized_host),
            HostRefreshOutcome::Current
        ));
        let active = state
            .active_preparation
            .as_ref()
            .expect("visible resize should keep the active preparation");
        assert_eq!(active.payload.physical_viewport, resized_host.frame);
        assert_eq!(active.payload.scale_factor, resized_host.scale_factor);
        assert_eq!(active.target_frame, resized_host.target_frame);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn user_gets_a_new_region_preparation_when_the_desktop_origin_changes() {
        let mut state = visible_surface_state();
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1920),
            target_frame: PhysicalHostFrame {
                x: -3840,
                ..host_frame(1920)
            },
            scale_factor: 1.25,
        };
        match refresh_host_if_needed(&mut state, inspected) {
            HostRefreshOutcome::Refreshed { target_frame, .. } => {
                assert_eq!(target_frame, inspected.target_frame)
            }
            _ => panic!("changed desktop origin must refresh the native preparation"),
        }
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(state.active_preparation.is_none());
    }

    #[test]
    fn visible_host_size_change_refreshes_the_surface() {
        let mut state = visible_surface_state();
        let resized_frame = PhysicalHostFrame {
            x: -1800,
            y: 32,
            width: 1920,
            height: 1500,
        };
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: resized_frame,
            target_frame: host_frame(1920),
            scale_factor: 1.25,
        };

        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Refreshed { .. }
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(state.pending_preparation.is_none());
        assert!(state.active_preparation.is_none());
    }

    #[test]
    fn pending_scale_fact_mismatch_refreshes_before_commit() {
        let (mut state, old_preparation) = preparing_surface_state();
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: host_frame(1920),
            target_frame: host_frame(1920),
            scale_factor: 1.5,
        };

        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Refreshed { .. }
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(state.protocol.region_applied(old_preparation, 11).is_none());
    }

    #[test]
    fn user_given_a_changed_host_dpi_when_panel_dpi_stays_the_same_then_refreshes_renderer_compensation(
    ) {
        let mut state = visible_surface_state();
        let frame = state
            .active_preparation
            .as_ref()
            .unwrap()
            .payload
            .physical_viewport;
        let inspected = PreparedSearchHost {
            scale_mismatch: true,
            frame,
            target_frame: frame,
            scale_factor: 1.25,
        };
        assert!(matches!(
            refresh_host_if_needed(&mut state, inspected),
            HostRefreshOutcome::Refreshed { .. }
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
    }

    #[test]
    fn stable_visible_actual_and_target_facts_do_not_refresh() {
        let accepted_host = prepared_host(1920, 1918, 1.25);
        let (mut state, preparation) = preparing_surface_state_from_host(accepted_host);
        let activation = state
            .protocol
            .region_applied(preparation, 10)
            .expect("matching region should activate");
        state
            .protocol
            .activation_succeeded(activation)
            .expect("activation should become visible");
        state.active_preparation = state.pending_preparation.take();

        assert!(matches!(
            refresh_host_if_needed(&mut state, accepted_host),
            HostRefreshOutcome::Current
        ));
        assert_eq!(state.protocol.phase(), SearchSurfacePhase::Visible);
        assert!(state.active_preparation.is_some());
    }

    #[test]
    fn pending_target_fact_change_refreshes_and_invalidates_old_ack() {
        let accepted_host = prepared_host(1920, 1920, 1.25);
        let (mut state, old_preparation) = preparing_surface_state_from_host(accepted_host);
        let inspected = PreparedSearchHost {
            scale_mismatch: false,
            frame: PhysicalHostFrame {
                x: -1800,
                y: 32,
                width: 1918,
                height: 1040,
            },
            target_frame: host_frame(1918),
            scale_factor: 1.25,
        };

        let request = match refresh_host_if_needed(&mut state, inspected) {
            HostRefreshOutcome::Refreshed {
                request,
                target_frame,
            } => {
                assert_eq!(
                    target_frame.x,
                    if cfg!(target_os = "windows") {
                        host_frame(1918).x
                    } else {
                        -1800
                    }
                );
                assert_eq!(
                    target_frame.y,
                    if cfg!(target_os = "windows") {
                        host_frame(1918).y
                    } else {
                        32
                    }
                );
                assert_eq!(target_frame.width, 1918);
                assert_eq!(target_frame.height, 1040);
                request
            }
            _ => panic!("a changed target frame should refresh the pending transaction"),
        };

        assert_eq!(state.protocol.phase(), SearchSurfacePhase::PreparingHost);
        assert!(state.protocol.region_applied(old_preparation, 11).is_none());
        let refreshed = state
            .protocol
            .host_prepared(request)
            .expect("refreshed host should produce a new preparation");
        assert!(refreshed.host_epoch > old_preparation.host_epoch);
    }
}
