// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

//! Windows host frame for the main search surface.
//!
//! The renderer owns the logical SearchPanel geometry, while the native window
//! owns a stationary desktop viewport prepared before show. Logical panel
//! changes never move the HWND or its old composited pixels. The native region
//! restricts rendering and hit testing to the visible panel and overlays.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};

#[cfg(target_os = "windows")]
// Work-area-only changes (for example a taskbar move) have no Tauri WindowEvent.
const HOST_RECONCILE_INTERVAL: std::time::Duration = std::time::Duration::from_millis(750);

/// Logical room kept around the panel for its browser shadow and transition
/// overshoot. This mirrors the renderer's `SEARCH_WINDOW_VISUAL_OUTSET`.
pub const SEARCH_HOST_VISUAL_OUTSET_LOGICAL: f64 = 96.0;

/// Physical room above the compact surface inside the host, matching the
/// renderer `SEARCH_WINDOW_TOP_INSET`. This is a shadow/transition envelope,
/// not the on-screen parking position of the window.
pub const SEARCH_HOST_TOP_INSET_PHYSICAL: i32 = 96;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PhysicalWorkArea {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalHostFrame {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
pub struct PhysicalHostOrigin {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PreparedSearchHost {
    pub scale_mismatch: bool,
    pub frame: PhysicalHostFrame,
    pub target_frame: PhysicalHostFrame,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SearchHostPlacement {
    #[default]
    PreserveOrigin,
    PreserveCenter,
    Idle,
    WorkArea,
    Restore,
}

pub struct SearchHostRefreshRuntime {
    scheduled: AtomicBool,
    native_enabled: bool,
    panel: Mutex<SearchHostPanel>,
}

#[derive(Clone, Copy)]
struct SearchHostPanel {
    center: Option<PhysicalHostOrigin>,
    zoom: f64,
    scale_factor: Option<f64>,
    defer_scale: bool,
    renderer_epoch: Option<u64>,
}

impl Default for SearchHostPanel {
    fn default() -> Self {
        Self {
            center: None,
            zoom: 1.0,
            scale_factor: None,
            defer_scale: false,
            renderer_epoch: None,
        }
    }
}

impl SearchHostRefreshRuntime {
    pub fn new() -> Self {
        Self::with_native_enabled(true)
    }

    pub fn for_tests() -> Self {
        Self::with_native_enabled(false)
    }

    fn with_native_enabled(native_enabled: bool) -> Self {
        Self {
            scheduled: AtomicBool::new(false),
            native_enabled,
            panel: Mutex::new(SearchHostPanel::default()),
        }
    }

    pub fn try_schedule(&self) -> bool {
        self.scheduled
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    }

    pub fn complete(&self) {
        self.scheduled.store(false, Ordering::Release);
    }

    pub fn native_enabled(&self) -> bool {
        self.native_enabled
    }

    fn panel(&self) -> SearchHostPanel {
        *self.panel.lock().unwrap_or_else(|error| error.into_inner())
    }
}

impl Default for SearchHostRefreshRuntime {
    fn default() -> Self {
        Self::new()
    }
}

pub fn host_frame_changed(current: PhysicalHostFrame, target: PhysicalHostFrame) -> bool {
    current != target
}

fn reconcile_host_frame<Apply, Read>(
    current: PhysicalHostFrame,
    target: PhysicalHostFrame,
    apply: Apply,
    read_actual: Read,
) -> Result<PhysicalHostFrame, String>
where
    Apply: FnOnce(PhysicalHostFrame) -> Result<(), String>,
    Read: FnOnce() -> Result<PhysicalHostFrame, String>,
{
    if !host_frame_changed(current, target) {
        return Ok(current);
    }

    apply(target)?;
    read_actual()
}

pub fn host_frame_from_work_area(area: PhysicalWorkArea) -> Result<PhysicalHostFrame, String> {
    let width = area
        .right
        .checked_sub(area.left)
        .ok_or_else(|| "Monitor work-area width overflowed".to_string())?;
    let height = area
        .bottom
        .checked_sub(area.top)
        .ok_or_else(|| "Monitor work-area height overflowed".to_string())?;
    if width <= 0 || height <= 0 {
        return Err("Monitor work area is empty".to_string());
    }
    Ok(PhysicalHostFrame {
        x: area.left,
        y: area.top,
        width,
        height,
    })
}

/// Logical panel bounds after reserving space for shadows and resize handles.
fn search_panel_work_area_limits(
    area: PhysicalWorkArea,
    scale_factor: f64,
) -> Result<(f64, f64), String> {
    let frame = host_frame_from_work_area(area)?;
    let outset = logical_to_physical_i64(
        SEARCH_HOST_VISUAL_OUTSET_LOGICAL,
        scale_factor,
        "Search host visual outset",
    )?;
    let width = ((f64::from(frame.width) - 2.0 * outset as f64) / scale_factor).floor();
    let content_height = (f64::from(frame.height) - outset as f64) / scale_factor;
    let height =
        (content_height - f64::from(SEARCH_HOST_TOP_INSET_PHYSICAL) / scale_factor).floor();
    if width < 1.0 || height < 1.0 {
        return Err("Monitor work area cannot contain the search surface envelope".to_string());
    }
    Ok((width, height))
}

/// The viewport is independent of the panel's dimensions and placement.
pub fn stationary_host_frame_for_panel(
    area: PhysicalWorkArea,
    panel_width: f64,
    panel_height: f64,
    scale_factor: f64,
) -> Result<PhysicalHostFrame, String> {
    if [panel_width, panel_height, scale_factor]
        .into_iter()
        .any(|value| !value.is_finite() || value <= 0.0)
    {
        return Err("Search panel size and scale factor must be positive finite values".into());
    }
    host_frame_from_work_area(area)
}

fn desktop_work_area(
    areas: impl IntoIterator<Item = PhysicalWorkArea>,
) -> Result<PhysicalWorkArea, String> {
    let mut areas = areas.into_iter();
    let mut desktop = areas.next().ok_or("No monitor work area is available")?;
    host_frame_from_work_area(desktop)?;
    for area in areas {
        host_frame_from_work_area(area)?;
        desktop.left = desktop.left.min(area.left);
        desktop.top = desktop.top.min(area.top);
        desktop.right = desktop.right.max(area.right);
        desktop.bottom = desktop.bottom.max(area.bottom);
    }
    host_frame_from_work_area(desktop)?;
    Ok(desktop)
}

#[cfg(target_os = "windows")]
fn desktop_work_area_for_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<PhysicalWorkArea, String> {
    let monitors = window
        .available_monitors()
        .map_err(|error| format!("Failed to read desktop monitors: {error}"))?;
    let areas = monitors
        .into_iter()
        .map(|monitor| {
            let area = monitor.work_area();
            let right = i64::from(area.position.x) + i64::from(area.size.width);
            let bottom = i64::from(area.position.y) + i64::from(area.size.height);
            Ok(PhysicalWorkArea {
                left: area.position.x,
                top: area.position.y,
                right: i32::try_from(right).map_err(|_| "Monitor right edge overflowed")?,
                bottom: i32::try_from(bottom).map_err(|_| "Monitor bottom edge overflowed")?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    desktop_work_area(areas)
}

fn logical_to_physical_i64(value: f64, scale_factor: f64, label: &str) -> Result<i64, String> {
    let physical = (value * scale_factor).ceil();
    if !physical.is_finite() || physical <= 0.0 || physical > i64::MAX as f64 {
        return Err(format!("{label} exceeds the physical coordinate range"));
    }
    Ok(physical as i64)
}

fn scale_factor_from_dpi(dpi: u32) -> Result<f64, String> {
    if dpi == 0 {
        return Err("Search host DPI is unavailable".to_string());
    }
    Ok(f64::from(dpi) / 96.0)
}

#[cfg(target_os = "windows")]
fn win32_bool_result(result: windows::core::BOOL, action: &str) -> Result<(), String> {
    if result.as_bool() {
        return Ok(());
    }

    Err(format!("{action}: {}", windows::core::Error::from_thread()))
}

#[cfg(target_os = "windows")]
fn search_host_hwnd<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<windows::Win32::Foundation::HWND, String> {
    use raw_window_handle::HasWindowHandle;
    let handle = window
        .window_handle()
        .map_err(|error| format!("Failed to get search host handle: {error}"))?;
    match handle.as_ref() {
        raw_window_handle::RawWindowHandle::Win32(handle) => {
            Ok(windows::Win32::Foundation::HWND(handle.hwnd.get() as _))
        }
        _ => return Err("Search host is not a Win32 window".to_string()),
    }
}

#[cfg(target_os = "windows")]
fn search_host_scale_factor(hwnd: windows::Win32::Foundation::HWND) -> Result<f64, String> {
    use windows::Win32::UI::HiDpi::GetDpiForWindow;

    scale_factor_from_dpi(unsafe { GetDpiForWindow(hwnd) })
}

fn renderer_zoom_factor(native_scale: f64, panel_scale: f64) -> Result<f64, String> {
    let zoom = panel_scale / native_scale;
    if !native_scale.is_finite() || native_scale <= 0.0 || !zoom.is_finite() || zoom <= 0.0 {
        return Err("Search renderer scale factors must be positive finite values".into());
    }
    Ok(zoom)
}

#[cfg(target_os = "windows")]
fn apply_renderer_zoom<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    zoom: f64,
) -> Result<(), String> {
    // Tauri set_zoom logs controller failures but only returns dispatch errors.
    let (sender, receiver) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| {
            let result = unsafe { webview.controller().SetZoomFactor(zoom) }
                .map_err(|error| format!("Failed to scale search renderer: {error}"));
            let _ = sender.send(result);
        })
        .map_err(|error| format!("Failed to access search renderer: {error}"))?;
    receiver
        .recv()
        .map_err(|error| format!("Search renderer scale was not applied: {error}"))?
}

pub fn search_panel_center<R: Runtime>(app: &AppHandle<R>) -> Option<PhysicalHostOrigin> {
    app.try_state::<SearchHostRefreshRuntime>()
        .and_then(|runtime| runtime.panel().center)
}

pub fn panel_center_from_origin(
    origin: PhysicalHostOrigin,
    width: f64,
    height: f64,
    scale: f64,
) -> Result<PhysicalHostOrigin, String> {
    let x = f64::from(origin.x) + (SEARCH_HOST_VISUAL_OUTSET_LOGICAL + width / 2.0) * scale;
    let y = f64::from(origin.y) + f64::from(SEARCH_HOST_TOP_INSET_PHYSICAL) + height * scale / 2.0;
    if [x, y].into_iter().any(|value| {
        !value.is_finite() || value < f64::from(i32::MIN) || value > f64::from(i32::MAX)
    }) {
        return Err("Search panel center exceeds the physical coordinate range".into());
    }
    Ok(PhysicalHostOrigin {
        x: x.round() as i32,
        y: y.round() as i32,
    })
}

fn resolve_panel_center(
    placement: SearchHostPlacement,
    previous: Option<PhysicalHostOrigin>,
    work_area: PhysicalWorkArea,
) -> PhysicalHostOrigin {
    if placement != SearchHostPlacement::Idle {
        if let Some(center) = previous {
            return center;
        }
    }
    PhysicalHostOrigin {
        x: (i64::from(work_area.left) + i64::from(work_area.right)).div_euclid(2) as i32,
        y: (i64::from(work_area.top) + i64::from(work_area.bottom)).div_euclid(2) as i32,
    }
}

#[cfg(target_os = "windows")]
fn panel_monitor(
    hwnd: windows::Win32::Foundation::HWND,
    center: Option<PhysicalHostOrigin>,
) -> windows::Win32::Graphics::Gdi::HMONITOR {
    use windows::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{MonitorFromPoint, MonitorFromWindow, MONITOR_DEFAULTTONEAREST},
    };
    unsafe {
        match center {
            Some(center) => MonitorFromPoint(
                POINT {
                    x: center.x,
                    y: center.y,
                },
                MONITOR_DEFAULTTONEAREST,
            ),
            None => MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
        }
    }
}

#[cfg(target_os = "windows")]
fn monitor_scale_factor(monitor: windows::Win32::Graphics::Gdi::HMONITOR) -> Result<f64, String> {
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    let (mut x, mut y) = (0, 0);
    unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y) }
        .map_err(|error| format!("Failed to read search panel monitor DPI: {error}"))?;
    scale_factor_from_dpi(x)
}

/// CSS pixels include WebView zoom; HWND DPI alone is not the renderer scale.
#[cfg(target_os = "windows")]
pub fn search_renderer_scale_factor<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<f64, String> {
    let native_scale = search_host_scale_factor(search_host_hwnd(window)?)?;
    let zoom = window
        .app_handle()
        .try_state::<SearchHostRefreshRuntime>()
        .map(|runtime| runtime.panel().zoom)
        .unwrap_or(1.0);
    Ok(native_scale * zoom)
}

pub fn current_search_renderer_scale<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<f64>, String> {
    #[cfg(target_os = "windows")]
    if app
        .try_state::<SearchHostRefreshRuntime>()
        .is_some_and(|runtime| runtime.native_enabled())
    {
        let window = app
            .get_webview_window("main")
            .ok_or("Search window is unavailable")?;
        return search_renderer_scale_factor(&window).map(Some);
    }
    let _ = app;
    Ok(None)
}

#[cfg(target_os = "windows")]
fn monitor_work_area(
    monitor: windows::Win32::Graphics::Gdi::HMONITOR,
) -> Result<PhysicalWorkArea, String> {
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};

    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    win32_bool_result(
        unsafe { GetMonitorInfoW(monitor, &mut info) },
        "Failed to read active monitor work area",
    )?;
    Ok(PhysicalWorkArea {
        left: info.rcWork.left,
        top: info.rcWork.top,
        right: info.rcWork.right,
        bottom: info.rcWork.bottom,
    })
}

#[cfg(target_os = "windows")]
fn current_host_frame(hwnd: windows::Win32::Foundation::HWND) -> Result<PhysicalHostFrame, String> {
    use windows::Win32::{Foundation::RECT, UI::WindowsAndMessaging::GetWindowRect};

    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }
        .map_err(|error| format!("Failed to read search host frame: {error}"))?;
    host_frame_from_work_area(PhysicalWorkArea {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
    })
}

#[cfg(target_os = "windows")]
fn apply_host_frame<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    frame: PhysicalHostFrame,
) -> Result<PhysicalHostFrame, String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOZORDER,
    };

    let hwnd = search_host_hwnd(window)?;
    let current = current_host_frame(hwnd)?;
    reconcile_host_frame(
        current,
        frame,
        |target| {
            unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    target.x,
                    target.y,
                    target.width,
                    target.height,
                    SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE,
                )
            }
            .map_err(|error| format!("Failed to resize search host frame: {error}"))
        },
        || current_host_frame(hwnd),
    )
}

#[cfg(target_os = "windows")]
pub fn resize_main_search_host_for_panel_with_placement<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    panel_width: f64,
    panel_height: f64,
    placement: SearchHostPlacement,
) -> Result<PreparedSearchHost, String> {
    resize_main_search_host_for_panel_with_center(
        window,
        panel_width,
        panel_height,
        placement,
        None,
        false,
    )
}

#[cfg(target_os = "windows")]
pub fn resize_main_search_host_for_panel_with_center<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    panel_width: f64,
    panel_height: f64,
    placement: SearchHostPlacement,
    physical_center: Option<PhysicalHostOrigin>,
    defer_scale: bool,
) -> Result<PreparedSearchHost, String> {
    if window.label() != "main" {
        return Err("Search host resize requires the main window".to_string());
    }
    let hwnd = search_host_hwnd(window)?;
    let scale_factor = search_host_scale_factor(hwnd)?;
    let host_runtime = window.app_handle().state::<SearchHostRefreshRuntime>();
    let previous = host_runtime.panel();
    let center = physical_center.or(previous.center);
    let monitor = panel_monitor(hwnd, center);
    let panel_work_area = monitor_work_area(monitor)?;
    let panel_scale = if defer_scale {
        previous
            .scale_factor
            .unwrap_or(scale_factor * previous.zoom)
    } else {
        monitor_scale_factor(monitor)?
    };
    let (max_width, max_height) = search_panel_work_area_limits(panel_work_area, panel_scale)?;
    let desktop = desktop_work_area_for_window(window)?;
    let target_frame =
        stationary_host_frame_for_panel(desktop, panel_width, panel_height, scale_factor)?;
    let frame = apply_host_frame(window, target_frame)?;
    // Expanding the HWND to the desktop can itself change its native DPI.
    let zoom = renderer_zoom_factor(search_host_scale_factor(hwnd)?, panel_scale)?;
    let renderer_epoch = window
        .app_handle()
        .try_state::<crate::core::window::search::surface::SearchWindowRuntime>()
        .map(|runtime| runtime.renderer_epoch());
    if previous.scale_factor.is_none()
        || previous.renderer_epoch != renderer_epoch
        || (previous.zoom - zoom).abs() > 0.000_001
    {
        apply_renderer_zoom(window, zoom)?;
    }
    if let Some(runtime) = window
        .app_handle()
        .try_state::<crate::core::window::search::surface::SearchWindowRuntime>()
    {
        runtime
            .window_state()
            .constrain_to_work_area(max_width, max_height);
    }
    *host_runtime
        .panel
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = SearchHostPanel {
        center: Some(resolve_panel_center(placement, center, panel_work_area)),
        zoom,
        scale_factor: Some(panel_scale),
        defer_scale,
        renderer_epoch,
    };
    Ok(PreparedSearchHost {
        scale_mismatch: false,
        frame,
        target_frame,
        scale_factor: panel_scale,
    })
}

#[cfg(target_os = "windows")]
pub fn prepare_main_search_host_for_panel<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    panel_width: f64,
    panel_height: f64,
) -> Result<PreparedSearchHost, String> {
    resize_main_search_host_for_panel_with_placement(
        window,
        panel_width,
        panel_height,
        SearchHostPlacement::PreserveCenter,
    )
}

#[cfg(target_os = "windows")]
pub fn prepare_main_search_host_for_target_frame<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    _target_frame: PhysicalHostFrame,
) -> Result<PreparedSearchHost, String> {
    let runtime = window
        .app_handle()
        .state::<crate::core::window::search::surface::SearchWindowRuntime>();
    let snapshot = runtime.window_state().snapshot();
    let defer_scale = window
        .app_handle()
        .state::<SearchHostRefreshRuntime>()
        .panel()
        .defer_scale;
    resize_main_search_host_for_panel_with_center(
        window,
        snapshot.current_width,
        snapshot.current_height,
        SearchHostPlacement::PreserveCenter,
        None,
        defer_scale,
    )
}

#[cfg(target_os = "windows")]
pub fn inspect_main_search_host_for_panel<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    panel_width: f64,
    panel_height: f64,
) -> Result<PreparedSearchHost, String> {
    if window.label() != "main" {
        return Err("Search host inspection requires the main window".into());
    }
    let hwnd = search_host_hwnd(window)?;
    let frame = current_host_frame(hwnd)?;
    let panel = window
        .app_handle()
        .state::<SearchHostRefreshRuntime>()
        .panel();
    let actual_scale = search_host_scale_factor(hwnd)? * panel.zoom;
    let scale_factor = if panel.defer_scale {
        panel.scale_factor.unwrap_or(actual_scale)
    } else {
        monitor_scale_factor(panel_monitor(hwnd, panel.center))?
    };
    let target_frame = stationary_host_frame_for_panel(
        desktop_work_area_for_window(window)?,
        panel_width,
        panel_height,
        scale_factor,
    )?;
    Ok(PreparedSearchHost {
        scale_mismatch: (actual_scale - scale_factor).abs() > 0.000_001,
        frame,
        target_frame,
        scale_factor,
    })
}

#[cfg(target_os = "windows")]
pub fn schedule_main_search_host_refresh<R: Runtime>(
    app_handle: &AppHandle<R>,
) -> Result<(), String> {
    let runtime = app_handle
        .try_state::<SearchHostRefreshRuntime>()
        .ok_or_else(|| "Search host refresh runtime is not initialized".to_string())?;
    if !runtime.try_schedule() {
        return Ok(());
    }

    let app_for_refresh = app_handle.clone();
    if let Err(error) = app_handle.run_on_main_thread(move || {
        let result = (|| {
            let _ = crate::core::window::search::surface::refresh_visible_host_on_main_thread(
                &app_for_refresh,
            )?;
            Ok::<(), String>(())
        })();
        if let Err(error) = result {
            log::warn!("Failed to refresh main search host: {error}");
        }
        if let Some(runtime) = app_for_refresh.try_state::<SearchHostRefreshRuntime>() {
            runtime.complete();
        }
    }) {
        runtime.complete();
        return Err(format!("Failed to schedule search host refresh: {error}"));
    }

    Ok(())
}

#[cfg(target_os = "windows")]
pub fn start_main_search_host_reconciliation<R: Runtime>(app_handle: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(HOST_RECONCILE_INTERVAL).await;
            let Some(window) = app_handle.get_webview_window("main") else {
                break;
            };
            if !window.is_visible().unwrap_or(false) {
                continue;
            }
            if let Err(error) = schedule_main_search_host_refresh(&app_handle) {
                log::warn!("Failed to schedule periodic search host refresh: {error}");
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn prepare_main_search_host<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<PreparedSearchHost, String> {
    if window.label() != "main" {
        return Err("Search host preparation requires the main window".to_string());
    }
    let position = window
        .outer_position()
        .map_err(|error| format!("Failed to read search host position: {error}"))?;
    let size = window
        .inner_size()
        .map_err(|error| format!("Failed to read search host size: {error}"))?;
    let width = i32::try_from(size.width)
        .map_err(|_| "Search host width exceeds the physical coordinate range".to_string())?;
    let height = i32::try_from(size.height)
        .map_err(|_| "Search host height exceeds the physical coordinate range".to_string())?;
    let scale_factor = window
        .scale_factor()
        .map_err(|error| format!("Failed to read search host scale factor: {error}"))?;
    let frame = PhysicalHostFrame {
        x: position.x,
        y: position.y,
        width,
        height,
    };
    Ok(PreparedSearchHost {
        scale_mismatch: false,
        frame,
        target_frame: frame,
        scale_factor,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn inspect_main_search_host_for_panel<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    _panel_width: f64,
    _panel_height: f64,
) -> Result<PreparedSearchHost, String> {
    prepare_main_search_host(window)
}

#[cfg(not(target_os = "windows"))]
pub fn prepare_main_search_host_for_target_frame<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    _target_frame: PhysicalHostFrame,
) -> Result<PreparedSearchHost, String> {
    prepare_main_search_host(window)
}

#[cfg(not(target_os = "windows"))]
pub fn prepare_main_search_host_for_panel<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    _panel_width: f64,
    _panel_height: f64,
) -> Result<PreparedSearchHost, String> {
    prepare_main_search_host(window)
}

#[cfg(not(target_os = "windows"))]
pub fn schedule_main_search_host_refresh<R: Runtime>(
    _app_handle: &AppHandle<R>,
) -> Result<(), String> {
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn start_main_search_host_reconciliation<R: Runtime>(_app_handle: AppHandle<R>) {}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "windows")]
    use super::win32_bool_result;
    use super::{
        desktop_work_area, host_frame_changed, host_frame_from_work_area, reconcile_host_frame,
        scale_factor_from_dpi, stationary_host_frame_for_panel, PhysicalHostFrame,
        PhysicalWorkArea, SearchHostRefreshRuntime,
    };

    #[test]
    fn user_given_a_dragged_panel_when_resetting_then_stays_centered_through_later_preparation() {
        use super::{resolve_panel_center, PhysicalHostOrigin, SearchHostPlacement};
        for work_area in [
            PhysicalWorkArea {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1080,
            },
            PhysicalWorkArea {
                left: -3840,
                top: -200,
                right: 0,
                bottom: 1960,
            },
        ] {
            let dragged = PhysicalHostOrigin {
                x: work_area.left + 200,
                y: work_area.top + 300,
            };
            assert_eq!(
                resolve_panel_center(
                    SearchHostPlacement::PreserveCenter,
                    Some(dragged),
                    work_area
                ),
                dragged
            );
            let reset = resolve_panel_center(SearchHostPlacement::Idle, Some(dragged), work_area);
            assert_eq!(reset.x, (work_area.left + work_area.right) / 2);
            assert_eq!(reset.y, (work_area.top + work_area.bottom) / 2);
            assert_eq!(
                resolve_panel_center(SearchHostPlacement::PreserveCenter, Some(reset), work_area),
                reset
            );
            assert_eq!(
                resolve_panel_center(SearchHostPlacement::PreserveCenter, None, work_area),
                reset
            );
        }
    }

    #[test]
    fn user_given_mixed_dpi_displays_when_moving_the_panel_then_keeps_its_logical_size_and_screen_center(
    ) {
        use super::{panel_center_from_origin, renderer_zoom_factor, PhysicalHostOrigin};
        let center = PhysicalHostOrigin { x: -960, y: 580 };
        for native_scale in [1.0, 1.25, 1.5, 2.0] {
            for panel_scale in [1.0, 1.25, 1.5, 2.0] {
                let zoom = renderer_zoom_factor(native_scale, panel_scale).unwrap();
                assert!((750.0 * native_scale * zoom - 750.0 * panel_scale).abs() < 0.000_001);
                let origin = PhysicalHostOrigin {
                    x: (f64::from(center.x) - (96.0 + 375.0) * panel_scale).round() as i32,
                    y: (f64::from(center.y) - 96.0 - 30.0 * panel_scale).round() as i32,
                };
                let actual = panel_center_from_origin(origin, 750.0, 60.0, panel_scale).unwrap();
                assert!((actual.x - center.x).abs() <= 1);
                assert!((actual.y - center.y).abs() <= 1);
            }
        }
        for invalid in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(renderer_zoom_factor(invalid, 1.0).is_err());
            assert!(renderer_zoom_factor(1.0, invalid).is_err());
        }
    }
    #[test]
    fn user_keeps_the_native_viewport_stationary_when_resizing_maximizing_or_restoring() {
        let area = PhysicalWorkArea {
            left: -1920,
            top: -120,
            right: 1920,
            bottom: 1080,
        };
        let host = host_frame_from_work_area(area).unwrap();
        for scale in [1.0, 1.5, 2.0] {
            for (width, height) in [(750.0, 60.0), (800.0, 660.0)] {
                let idle = stationary_host_frame_for_panel(area, width, height, scale).unwrap();
                assert_eq!(idle, host);
                assert_eq!(
                    reconcile_host_frame(
                        host,
                        idle,
                        |_| Err("A visible native viewport must not move".into()),
                        || Ok(host)
                    )
                    .unwrap(),
                    host
                );
            }
        }
    }

    #[test]
    fn user_can_drag_across_negative_display_coordinates_without_reallocating_the_host() {
        let desktop = desktop_work_area([
            PhysicalWorkArea {
                left: -1920,
                top: -120,
                right: 0,
                bottom: 920,
            },
            PhysicalWorkArea {
                left: 0,
                top: 0,
                right: 3840,
                bottom: 2080,
            },
        ])
        .unwrap();
        assert_eq!(
            host_frame_from_work_area(desktop).unwrap(),
            PhysicalHostFrame {
                x: -1920,
                y: -120,
                width: 5760,
                height: 2200,
            }
        );
    }

    #[test]
    fn user_gets_an_error_instead_of_an_invalid_native_frame_when_displays_are_unavailable() {
        assert!(desktop_work_area([]).is_err());
        assert!(desktop_work_area([PhysicalWorkArea {
            left: 100,
            top: 0,
            right: 0,
            bottom: 100
        }])
        .is_err());
        assert!(desktop_work_area([PhysicalWorkArea {
            left: i32::MIN,
            top: 0,
            right: i32::MAX,
            bottom: 100
        }])
        .is_err());
    }
    #[cfg(target_os = "windows")]
    #[test]
    fn win32_bool_result_preserves_action_context() {
        use windows::core::BOOL;

        assert!(win32_bool_result(BOOL(1), "read monitor").is_ok());
        let error = win32_bool_result(BOOL(0), "read monitor").unwrap_err();
        assert!(error.starts_with("read monitor:"));
    }

    #[test]
    fn keeps_negative_virtual_screen_origin() {
        assert_eq!(
            host_frame_from_work_area(PhysicalWorkArea {
                left: -1920,
                top: -120,
                right: 0,
                bottom: 920
            }),
            Ok(PhysicalHostFrame {
                x: -1920,
                y: -120,
                width: 1920,
                height: 1040
            })
        );
    }
    #[test]
    fn uses_work_area_instead_of_full_monitor_bounds() {
        assert_eq!(
            host_frame_from_work_area(PhysicalWorkArea {
                left: 0,
                top: 0,
                right: 2560,
                bottom: 1400
            })
            .unwrap()
            .height,
            1400
        );
    }
    #[test]
    fn rejects_inverted_work_area() {
        assert!(host_frame_from_work_area(PhysicalWorkArea {
            left: 100,
            top: 0,
            right: 10,
            bottom: 100
        })
        .is_err());
    }

    #[test]
    fn user_can_expand_and_open_overlays_without_moving_the_native_viewport() {
        let area = PhysicalWorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        for scale in [1.0, 1.5] {
            let idle = stationary_host_frame_for_panel(area, 750.0, 60.0, scale).unwrap();
            let expanded = stationary_host_frame_for_panel(area, 750.0, 660.0, scale).unwrap();
            assert_eq!(idle, expanded);
        }
    }

    #[test]
    fn bounded_host_clamps_oversized_panel_origin_to_work_area() {
        let frame = stationary_host_frame_for_panel(
            PhysicalWorkArea {
                left: -1920,
                top: -120,
                right: 0,
                bottom: 920,
            },
            3000.0,
            2000.0,
            1.0,
        )
        .expect("bounded oversized host frame");

        assert_eq!(frame.x, -1920);
        assert_eq!(frame.y, -120);
        assert_eq!(frame.width, 1920);
        assert_eq!(frame.height, 1040);
    }

    #[test]
    fn user_keeps_the_input_inside_a_short_high_dpi_work_area() {
        let area = PhysicalWorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let frame = stationary_host_frame_for_panel(area, 750.0, 660.0, 1.5).unwrap();
        assert!(frame.y + frame.height <= area.bottom);
    }

    #[test]
    fn bounded_host_rejects_non_finite_or_non_positive_panel_geometry() {
        let area = PhysicalWorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };

        for (width, height, scale_factor) in [
            (0.0, 60.0, 1.0),
            (-1.0, 60.0, 1.0),
            (750.0, 0.0, 1.0),
            (750.0, -1.0, 1.0),
            (750.0, 60.0, 0.0),
            (750.0, 60.0, -1.0),
            (f64::NAN, 60.0, 1.0),
            (750.0, f64::INFINITY, 1.0),
            (750.0, 60.0, f64::NAN),
        ] {
            assert!(
                stationary_host_frame_for_panel(area, width, height, scale_factor).is_err(),
                "expected rejection for panel {width}x{height} at scale {scale_factor}"
            );
        }
    }

    #[test]
    fn host_frame_change_detection_suppresses_identical_updates() {
        let current = PhysicalHostFrame {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1040,
        };

        assert!(!host_frame_changed(current, current));
        assert!(host_frame_changed(
            current,
            PhysicalHostFrame {
                height: 1000,
                ..current
            }
        ));
    }

    #[test]
    fn host_reconciliation_rereads_actual_frame_after_resize() {
        let current = PhysicalHostFrame {
            x: 20,
            y: 20,
            width: 800,
            height: 600,
        };
        let target = PhysicalHostFrame {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let final_actual = PhysicalHostFrame {
            x: 0,
            y: 0,
            width: 1918,
            height: 1040,
        };
        let mut applied = None;

        let observed = reconcile_host_frame(
            current,
            target,
            |requested| {
                applied = Some(requested);
                Ok(())
            },
            || Ok(final_actual),
        )
        .expect("host reconciliation");

        assert_eq!(applied, Some(target));
        assert_eq!(observed, final_actual);
    }

    #[test]
    fn dpi_scale_factor_uses_final_hwnd_dpi_and_rejects_zero() {
        assert_eq!(scale_factor_from_dpi(96), Ok(1.0));
        assert_eq!(scale_factor_from_dpi(144), Ok(1.5));
        assert!(scale_factor_from_dpi(0).is_err());
    }

    #[test]
    fn refresh_runtime_coalesces_overlapping_requests() {
        let runtime = SearchHostRefreshRuntime::new();

        assert!(runtime.try_schedule());
        assert!(!runtime.try_schedule());
        runtime.complete();
        assert!(runtime.try_schedule());
    }
}
