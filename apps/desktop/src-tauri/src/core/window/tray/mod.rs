// Copyright (c) 2026. 千诚. Licensed under GPL v3

//! 系统托盘模块。

use log::warn;
use std::sync::Mutex;
#[cfg(any(windows, target_os = "linux"))]
mod language;
#[cfg(windows)]
pub(crate) use language::set_tray_menu_language;
#[cfg(any(windows, target_os = "linux"))]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(not(target_os = "linux"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{image::Image, tray::TrayIconBuilder, AppHandle, Manager, Runtime};
#[cfg(not(windows))]
use tauri::{PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

#[cfg(not(windows))]
const TRAY_MENU_ROUTE: &str = "#/tray-menu";
/// Label of the tray menu window; shared with the analytics entry classification.
pub(crate) const TRAY_MENU_WINDOW_LABEL: &str = "tray-menu";
const TRAY_ID: &str = "touchai-main";
const TRAY_TOOLTIP: &str = "TouchAI";
#[cfg(any(windows, target_os = "linux"))]
const TRAY_MENU_SHOW: &str = "show-main-window";
#[cfg(any(windows, target_os = "linux"))]
const TRAY_MENU_SETTINGS: &str = "open-settings";
#[cfg(any(windows, target_os = "linux"))]
const TRAY_MENU_QUIT: &str = "quit";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
pub enum TrayMenuLanguage {
    #[serde(rename = "zh-CN")]
    Chinese,
    #[serde(rename = "en-US")]
    English,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrayStatusIndicator {
    Completed,
    Failed,
    WaitingApproval,
}

pub struct TrayStatusRuntime {
    status: Mutex<Option<TrayStatusIndicator>>,
    #[cfg(windows)]
    language: Mutex<Option<TrayMenuLanguage>>,
}

impl TrayStatusRuntime {
    pub fn new() -> Self {
        Self {
            status: Mutex::new(None),
            #[cfg(windows)]
            language: Mutex::new(None),
        }
    }

    pub fn set_status(&self, status: Option<TrayStatusIndicator>) {
        *self.status.lock().expect("tray status runtime poisoned") = status;
    }

    pub fn status(&self) -> Option<TrayStatusIndicator> {
        *self.status.lock().expect("tray status runtime poisoned")
    }
}

impl Default for TrayStatusRuntime {
    fn default() -> Self {
        Self::new()
    }
}

struct TouchAiTray<R: Runtime> {
    _tray: tauri::tray::TrayIcon<R>,
}

#[cfg(any(windows, target_os = "linux"))]
struct NativeTrayMenu<R: Runtime> {
    menu: Menu<R>,
    #[cfg(windows)]
    commands: [MenuItem<R>; 3],
}

#[cfg(any(windows, target_os = "linux"))]
impl<R: Runtime> NativeTrayMenu<R> {
    fn new(app: &AppHandle<R>, language: TrayMenuLanguage) -> tauri::Result<Self> {
        let [show, settings, quit] = language.labels();
        let item = |id, label| MenuItem::with_id(app, id, label, true, None::<&str>);
        let show = item(TRAY_MENU_SHOW, show)?;
        let settings = item(TRAY_MENU_SETTINGS, settings)?;
        let quit = item(TRAY_MENU_QUIT, quit)?;
        let separator = PredefinedMenuItem::separator(app)?;
        let menu = Menu::with_items(app, &[&show, &settings, &separator, &quit])?;
        Ok(Self {
            menu,
            #[cfg(windows)]
            commands: [show, settings, quit],
        })
    }
}

pub(crate) fn prepare_tray<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = create_tray(app) {
        warn!("Failed to create tray: {error}");
    }
    #[cfg(not(windows))]
    if let Err(error) = preload_tray_menu(app) {
        warn!("Failed to preload tray menu: {error}");
    }
}

fn create_tray<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let status = app
        .try_state::<TrayStatusRuntime>()
        .and_then(|runtime| runtime.status());
    let builder = TrayIconBuilder::with_id(TRAY_ID)
        .icon(load_tray_icon(status)?)
        .tooltip(TRAY_TOOLTIP);

    #[cfg(windows)]
    let language = app.state::<TrayStatusRuntime>().menu_language();
    #[cfg(target_os = "linux")]
    let language = TrayMenuLanguage::Chinese;
    #[cfg(any(windows, target_os = "linux"))]
    let native = NativeTrayMenu::new(app, language)?;
    #[cfg(any(windows, target_os = "linux"))]
    let builder =
        builder
            .menu(&native.menu)
            .on_menu_event(|app, event| match event.id().as_ref() {
                TRAY_MENU_SHOW => show_main_window(app),
                TRAY_MENU_SETTINGS => open_settings(app),
                TRAY_MENU_QUIT => app.exit(0),
                _ => {}
            });

    #[cfg(target_os = "linux")]
    let builder = builder.temp_dir_path(resolve_linux_tray_icon_dir(app)?);
    #[cfg(windows)]
    let builder = builder.show_menu_on_left_click(false);
    #[cfg(not(target_os = "linux"))]
    let builder = builder.on_tray_icon_event(|tray, event| match event {
        #[cfg(not(windows))]
        TrayIconEvent::Click {
            button: MouseButton::Right,
            button_state: MouseButtonState::Up,
            position,
            ..
        } => {
            if let Err(error) = show_tray_menu(tray.app_handle(), position) {
                warn!("Failed to show tray menu: {}", error);
            }
        }
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } => show_main_window(tray.app_handle()),
        _ => {}
    });

    let tray = builder.build(app)?;
    app.manage(TouchAiTray { _tray: tray });
    #[cfg(windows)]
    app.manage(native);
    Ok(())
}

#[cfg(target_os = "linux")]
fn resolve_linux_tray_icon_dir<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<std::path::PathBuf, Box<dyn std::error::Error>> {
    let icon_dir = app.path().app_cache_dir()?.join("tray-icons");
    std::fs::create_dir_all(&icon_dir)?;
    Ok(icon_dir)
}

#[cfg(any(windows, target_os = "linux"))]
fn open_settings<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = crate::core::window::build_settings_window(&app).await {
            warn!("Failed to open settings from tray menu: {error}");
        }
    });
}

pub fn set_tray_status_indicator<R: Runtime>(
    app: AppHandle<R>,
    status: TrayStatusIndicator,
) -> Result<(), String> {
    let runtime = app
        .try_state::<TrayStatusRuntime>()
        .ok_or_else(|| "Tray status runtime is not initialized".to_string())?;
    if runtime.status() == Some(status) {
        return Ok(());
    }
    runtime.set_status(Some(status));
    apply_tray_status(&app, Some(status))
}

pub fn clear_tray_status_indicator<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let runtime = app
        .try_state::<TrayStatusRuntime>()
        .ok_or_else(|| "Tray status runtime is not initialized".to_string())?;
    if runtime.status().is_none() {
        return Ok(());
    }
    runtime.set_status(None);
    apply_tray_status(&app, None)
}

pub fn close_tray_menu<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(TRAY_MENU_WINDOW_LABEL) {
        window.hide().map_err(|error| error.to_string())?;
        crate::core::window::webview_recovery::cancel_pending_show(&app, "tray-menu");
    }
    Ok(())
}

/// 预加载托盘菜单窗口（隐藏状态），加速首次右键响应
#[cfg(not(windows))]
pub fn preload_tray_menu<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    if app.get_webview_window(TRAY_MENU_WINDOW_LABEL).is_some() {
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        TRAY_MENU_WINDOW_LABEL,
        WebviewUrl::App(TRAY_MENU_ROUTE.parse().unwrap()),
    )
    .inner_size(140.0, 134.0)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .focused(false);

    if let Some(browser_args) = crate::core::system::runtime::webview_additional_browser_args() {
        builder = builder.additional_browser_args(&browser_args);
    }

    let window = builder.build()?;

    crate::core::window::webview_defaults::apply_webview_runtime_defaults(&window)
        .map_err(std::io::Error::other)?;

    Ok(())
}

fn tray_icon_bytes(status: Option<TrayStatusIndicator>) -> &'static [u8] {
    match status {
        Some(TrayStatusIndicator::Completed) => {
            include_bytes!("../../../../icons/32x32-tray-completed.png")
        }
        Some(TrayStatusIndicator::Failed) => {
            include_bytes!("../../../../icons/32x32-tray-failed.png")
        }
        Some(TrayStatusIndicator::WaitingApproval) => {
            include_bytes!("../../../../icons/32x32-tray-waiting_approval.png")
        }
        None => include_bytes!("../../../../icons/32x32.png"),
    }
}

fn load_tray_icon(
    status: Option<TrayStatusIndicator>,
) -> Result<Image<'static>, Box<dyn std::error::Error>> {
    let rgba = image::load_from_memory(tray_icon_bytes(status))?.to_rgba8();
    let (width, height) = rgba.dimensions();
    Ok(Image::new_owned(rgba.into_raw(), width, height))
}

fn apply_tray_status<R: Runtime>(
    app: &AppHandle<R>,
    status: Option<TrayStatusIndicator>,
) -> Result<(), String> {
    let app_handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(tray) = app_handle.tray_by_id(TRAY_ID) else {
            return;
        };

        let icon = match load_tray_icon(status) {
            Ok(icon) => icon,
            Err(error) => {
                warn!("Failed to load tray icon with status indicator: {}", error);
                return;
            }
        };

        if let Err(error) = tray.set_icon(Some(icon)) {
            warn!("Failed to update tray icon status indicator: {}", error);
        }
    })
    .map_err(|error| error.to_string())
}

fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Err(e) = crate::core::window::show_search_window_on_main_thread(
        app,
        crate::core::window::search::surface::SearchSurfaceShowSource::Tray,
    ) {
        warn!("Failed to show main window from tray icon: {}", e);
    }
}

#[cfg(not(windows))]
fn show_tray_menu<R: Runtime>(
    app: &AppHandle<R>,
    click_position: PhysicalPosition<f64>,
) -> Result<(), Box<dyn std::error::Error>> {
    let menu_width = 140.0;
    let menu_height = 134.0;

    let window = match app.get_webview_window(TRAY_MENU_WINDOW_LABEL) {
        Some(window) => window,
        None => {
            preload_tray_menu(app)?;
            app.get_webview_window(TRAY_MENU_WINDOW_LABEL)
                .ok_or("Failed to create tray-menu window")?
        }
    };

    let scale_factor = window.scale_factor().unwrap_or(1.0);
    let logical_x = click_position.x / scale_factor;
    let logical_y = click_position.y / scale_factor;

    let (x, y) = if let Ok(Some(monitor)) = window.current_monitor() {
        let screen_size = monitor.size();
        let logical_screen_width = screen_size.width as f64 / scale_factor;
        let logical_screen_height = screen_size.height as f64 / scale_factor;

        let x = (logical_x - menu_width)
            .max(10.0)
            .min(logical_screen_width - menu_width - 10.0);
        let y = (logical_y - menu_height)
            .max(10.0)
            .min(logical_screen_height - menu_height - 10.0);

        (x, y)
    } else {
        let x = (logical_x - menu_width).max(10.0);
        let y = (logical_y - menu_height).max(10.0);
        (x, y)
    };

    window.set_position(tauri::Position::Logical(tauri::LogicalPosition { x, y }))?;
    if crate::core::window::webview_recovery::defer_show_if_recovering(
        &window,
        crate::core::window::webview_recovery::ShowIntent::Focus,
    ) {
        return Ok(());
    }
    window.show()?;
    window.set_focus()?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{load_tray_icon, tray_icon_bytes, TrayStatusIndicator};

    #[cfg(windows)]
    #[test]
    fn user_sees_the_same_three_system_commands_in_the_new_language_without_restarting() {
        use tauri::{menu::MenuItemKind, test::MockRuntime, Manager};

        let app = tauri::test::mock_app();
        let runtime = super::TrayStatusRuntime::new();
        runtime.initialize_language(Some("en-US"));
        app.manage(runtime);
        super::prepare_tray(app.handle());
        let installed = app.state::<super::NativeTrayMenu<MockRuntime>>();
        let rows = || {
            installed
                .menu
                .items()
                .unwrap()
                .into_iter()
                .map(|item| match item {
                    MenuItemKind::MenuItem(command) => {
                        (command.id().as_ref().to_owned(), command.text().unwrap())
                    }
                    MenuItemKind::Predefined(_) => (String::new(), String::new()),
                    _ => panic!("unexpected tray row"),
                })
                .collect::<Vec<_>>()
        };
        let expected = |show: &str, settings: &str, exit: &str| {
            [
                ("show-main-window", show),
                ("open-settings", settings),
                ("", ""),
                ("quit", exit),
            ]
            .map(|(id, label)| (id.to_owned(), label.to_owned()))
        };
        assert_eq!(rows(), expected("Show", "Settings", "Exit"));
        super::set_tray_menu_language(app.handle(), super::TrayMenuLanguage::Chinese).unwrap();
        assert_eq!(rows(), expected("显示窗口", "设置", "退出"));
    }

    #[cfg(windows)]
    #[test]
    fn user_starting_windows_keeps_no_browser_window_for_the_tray() {
        use tauri::Manager;

        let app = tauri::test::mock_app();
        app.manage(super::TrayStatusRuntime::new());
        super::prepare_tray(app.handle());
        assert!(app.tray_by_id(super::TRAY_ID).is_some());
        assert!(app
            .get_webview_window(super::TRAY_MENU_WINDOW_LABEL)
            .is_none());
    }

    #[test]
    fn tray_icon_bytes_switch_with_status() {
        let default_bytes = tray_icon_bytes(None);
        let completed_bytes = tray_icon_bytes(Some(TrayStatusIndicator::Completed));
        let failed_bytes = tray_icon_bytes(Some(TrayStatusIndicator::Failed));
        let waiting_bytes = tray_icon_bytes(Some(TrayStatusIndicator::WaitingApproval));

        assert_ne!(default_bytes, completed_bytes);
        assert_ne!(completed_bytes, failed_bytes);
        assert_ne!(failed_bytes, waiting_bytes);
    }

    #[test]
    fn load_tray_icon_decodes_all_status_icons() {
        for status in [
            None,
            Some(TrayStatusIndicator::Completed),
            Some(TrayStatusIndicator::Failed),
            Some(TrayStatusIndicator::WaitingApproval),
        ] {
            let icon = load_tray_icon(status).expect("status tray icon should decode");
            assert_eq!(icon.width(), 32);
            assert_eq!(icon.height(), 32);
        }
    }

    #[test]
    fn tray_icon_pngs_are_valid_images() {
        for status in [
            None,
            Some(TrayStatusIndicator::Completed),
            Some(TrayStatusIndicator::Failed),
            Some(TrayStatusIndicator::WaitingApproval),
        ] {
            let image = image::load_from_memory(tray_icon_bytes(status))
                .expect("status tray png should load");
            assert_eq!(image.width(), 32);
            assert_eq!(image.height(), 32);
        }
    }
}
