// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Webview 运行时默认配置。

#[cfg(target_os = "windows")]
use raw_window_handle::HasWindowHandle;
#[cfg(target_os = "windows")]
use std::{collections::HashSet, sync::Mutex};
#[cfg(target_os = "windows")]
use tauri::Emitter;
#[cfg(target_os = "windows")]
use tauri::Manager;
use tauri::{Runtime, WebviewWindow};
#[cfg(target_os = "windows")]
use webview2_com::AcceleratorKeyPressedEventHandler;
#[cfg(target_os = "windows")]
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2AcceleratorKeyPressedEventArgs, ICoreWebView2AcceleratorKeyPressedEventArgs2,
    ICoreWebView2Controller, ICoreWebView2Settings3, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
    COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
    COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_UP, COREWEBVIEW2_PHYSICAL_KEY_STATUS,
};
#[cfg(target_os = "windows")]
use windows::core::BOOL;
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, TRUE, WPARAM};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_SPACE,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
#[cfg(target_os = "windows")]
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, SC_KEYMENU, WM_SYSCHAR, WM_SYSCOMMAND,
};
#[cfg(target_os = "windows")]
use windows_core::Interface;

#[cfg(target_os = "windows")]
/**
 * 浏览器默认快捷键配置能力。
 */
trait BrowserAcceleratorKeySettings {
    /**
     * 设置 browser accelerator keys 是否启用。
     */
    fn set_are_browser_accelerator_keys_enabled(&self, enabled: bool) -> Result<(), String>;
}

/**
 * 统一关闭 browser accelerator keys。
 */
#[cfg(target_os = "windows")]
fn disable_browser_accelerator_keys_with_settings<T: BrowserAcceleratorKeySettings>(
    settings: &T,
) -> Result<(), String> {
    settings.set_are_browser_accelerator_keys_enabled(false)
}

#[cfg(target_os = "windows")]
impl BrowserAcceleratorKeySettings for ICoreWebView2Settings3 {
    /**
     * 调用 WebView2 设置关闭浏览器默认快捷键。
     */
    fn set_are_browser_accelerator_keys_enabled(&self, enabled: bool) -> Result<(), String> {
        unsafe {
            self.SetAreBrowserAcceleratorKeysEnabled(enabled)
                .map_err(|error| {
                    format!(
                        "Failed to set WebView2 browser accelerator keys enabled to {}: {}",
                        enabled, error
                    )
                })
        }
    }
}

/**
 * 从 controller 向下拿到 settings3，并关闭 browser accelerator keys。
 */
#[cfg(target_os = "windows")]
fn disable_browser_accelerator_keys_with_controller(
    controller: &ICoreWebView2Controller,
) -> Result<(), String> {
    unsafe {
        let core_webview = controller
            .CoreWebView2()
            .map_err(|error| format!("Failed to get CoreWebView2 instance: {}", error))?;
        let settings = core_webview
            .Settings()
            .map_err(|error| format!("Failed to get CoreWebView2 settings: {}", error))?;
        let settings3: ICoreWebView2Settings3 = settings
            .cast()
            .map_err(|error| format!("Failed to cast CoreWebView2 settings to v3: {}", error))?;

        disable_browser_accelerator_keys_with_settings(&settings3)
    }
}

#[cfg(target_os = "windows")]
/// 子类化标识，用于在窗口上唯一标记系统菜单拦截子类过程。
const SYSTEM_MENU_SUBCLASS_ID: usize = 0x5359_534D;

#[cfg(target_os = "windows")]
/// 从 Tauri 窗口取出顶层 Win32 HWND。
fn top_level_hwnd<R: Runtime>(window: &WebviewWindow<R>) -> Result<HWND, String> {
    let window_handle = window
        .window_handle()
        .map_err(|error| format!("Failed to get window handle: {}", error))?;

    match window_handle.as_ref() {
        raw_window_handle::RawWindowHandle::Win32(handle) => Ok(HWND(handle.hwnd.get() as _)),
        _ => Err("Not a Win32 window".to_string()),
    }
}

#[cfg(target_os = "windows")]
/// 子类过程：拦截 Alt+Space 真正触发系统菜单的消息（WM_SYSCHAR / WM_SYSCOMMAND），
/// 阻止系统菜单弹出。注意不拦截 WM_SYSKEYDOWN，使其仍能传到 WebView2 并派发 DOM keydown，
/// 供前端捕获 Alt+Space 作为快捷键。
unsafe extern "system" fn system_menu_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _subclass_id: usize,
    _ref_data: usize,
) -> LRESULT {
    if msg == WM_SYSCHAR && wparam.0 == VK_SPACE.0 as usize {
        // 吞掉 Alt+Space 的 WM_SYSCHAR，这是真正触发系统菜单的消息。
        return LRESULT(0);
    }

    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_KEYMENU as usize {
        return LRESULT(0);
    }

    DefSubclassProc(hwnd, msg, wparam, lparam)
}

#[cfg(target_os = "windows")]
/// EnumChildWindows 回调：为每个子窗口安装系统菜单拦截子类。
unsafe extern "system" fn install_subclass_on_child(hwnd: HWND, _lparam: LPARAM) -> BOOL {
    let _ = SetWindowSubclass(
        hwnd,
        Some(system_menu_subclass_proc),
        SYSTEM_MENU_SUBCLASS_ID,
        0,
    );
    TRUE
}

#[cfg(target_os = "windows")]
/// 在顶层窗口上安装系统菜单拦截子类，屏蔽 Alt+Space 系统菜单热键。
///
/// 子窗口（WebView2 内容区）的子类需在 webview 就绪后由
/// [`install_system_menu_interceptor_on_children`] 单独安装。
fn install_system_menu_interceptor<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    let hwnd = top_level_hwnd(window)?;
    let installed = unsafe {
        SetWindowSubclass(
            hwnd,
            Some(system_menu_subclass_proc),
            SYSTEM_MENU_SUBCLASS_ID,
            0,
        )
    };
    if !installed.as_bool() {
        return Err("Failed to install system menu subclass".to_string());
    }

    Ok(())
}

#[cfg(target_os = "windows")]
/// 为窗口的所有子孙窗口安装系统菜单拦截子类。
///
/// WebView2 内容渲染在子 HWND 中，焦点在内容区时 WM_SYSKEYDOWN/WM_SYSCHAR 由子窗口处理，
/// 因此需在 webview 就绪、子窗口已创建后调用此函数，才能在源头拦截。
fn install_system_menu_interceptor_on_children(hwnd: HWND) {
    unsafe {
        let _ = EnumChildWindows(Some(hwnd), Some(install_subclass_on_child), LPARAM(0));
    }
}

#[cfg(target_os = "windows")]
/// 判断是否命中了 Alt+Space。
///
/// WebView2 把 Alt+Space 作为 system accelerator，默认不会派发 DOM keydown；
/// 必须在 `AcceleratorKeyPressed` 中调用 `SetIsBrowserAcceleratorKeyEnabled(false)`
/// 才能让事件继续传播到 web 内容。注意不要调 `SetHandled(true)`，否则传播会被
/// 终止，DOM 同样收不到。菜单抑制由宿主子类化吃掉 WM_SYSCHAR / SC_KEYMENU 完成。
fn is_system_menu_accelerator_command(key_event_kind: i32, virtual_key: u32) -> bool {
    let is_system_key_down = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN.0;
    is_system_key_down && virtual_key == u32::from(VK_SPACE.0)
}

#[cfg(target_os = "windows")]
#[derive(Default)]
struct SearchAcceleratorPresses {
    handled_key_downs: HashSet<u32>,
}

#[cfg(target_os = "windows")]
impl SearchAcceleratorPresses {
    fn should_dispatch(
        &mut self,
        key_event_kind: i32,
        was_key_down: bool,
        virtual_key: u32,
    ) -> bool {
        let is_key_down = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN.0
            || key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN.0;
        let is_key_up = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP.0
            || key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_UP.0;

        if is_key_down {
            if was_key_down {
                return false;
            }
            self.handled_key_downs.insert(virtual_key);
            return true;
        }

        if is_key_up {
            // WebView2 occasionally omits the matching down event. A release
            // without a recorded down stays available as the delivery fallback.
            return !self.handled_key_downs.remove(&virtual_key);
        }

        false
    }
}

#[cfg(target_os = "windows")]
/// 注册 WebView2 accelerator 处理器，将 Alt+Space 转成 Tauri 事件供前端捕获。
///
/// WebView2 把 Alt+Space 当作 system accelerator，默认不会派发 DOM keydown；
/// 实测 `SetIsBrowserAcceleratorKeyEnabled(false)` 对系统键不生效，因此采用事件桥模式：
/// 在 accelerator 阶段直接 emit Tauri 事件，前端捕获模式下监听该事件录入快捷键。
/// 系统菜单的抑制由 [`system_menu_subclass_proc`] 在宿主层完成。
fn register_system_menu_accelerator_handler<R: Runtime>(
    window: &WebviewWindow<R>,
    controller: &ICoreWebView2Controller,
) -> Result<(), String> {
    let app_handle = window.app_handle().clone();
    let search_surface_command_window = (window.label() == "main").then(|| window.clone());
    let search_accelerator_presses = Mutex::new(SearchAcceleratorPresses::default());
    let mut token = 0i64;
    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
        move |_controller: Option<ICoreWebView2Controller>,
              args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>| {
            let Some(args) = args else {
                return Ok(());
            };

            unsafe {
                let mut key_event_kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
                args.KeyEventKind(&mut key_event_kind)?;

                let mut virtual_key = 0u32;
                args.VirtualKey(&mut virtual_key)?;

                let is_key_down = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                    || key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
                let is_key_up = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP
                    || key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_UP;
                if !is_key_down && !is_key_up {
                    return Ok(());
                }

                // Alt+Space 的 system-key 事件在 Alt 可能已抬起后才送达，
                // 因此该路径按语义直接取 true，其余路径读取真实修饰键状态。
                let is_system_menu_command =
                    is_system_menu_accelerator_command(key_event_kind.0, virtual_key);
                let is_ctrl_down = (GetKeyState(i32::from(VK_CONTROL.0)) as u16 & 0x8000) != 0;
                let is_shift_down = (GetKeyState(i32::from(VK_SHIFT.0)) as u16 & 0x8000) != 0;
                let is_super_down = (GetKeyState(i32::from(VK_LWIN.0)) as u16 & 0x8000) != 0
                    || (GetKeyState(i32::from(VK_RWIN.0)) as u16 & 0x8000) != 0;
                let is_alt_down = if is_system_menu_command {
                    true
                } else {
                    (GetKeyState(i32::from(VK_MENU.0)) as u16 & 0x8000) != 0
                };

                if let Some(command) = search_surface_command_window.as_ref().and_then(|_|
                    crate::core::system::shortcut::find_search_surface_command_for_windows_accelerator(
                        virtual_key,
                        is_ctrl_down,
                        is_alt_down,
                        is_shift_down,
                        is_super_down,
                    ))
                {
                    if let Ok(args2) =
                        Interface::cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>(&args)
                    {
                        let _ = args2.SetIsBrowserAcceleratorKeyEnabled(false);
                    }
                    let _ = args.SetHandled(true);
                    let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                    args.PhysicalKeyStatus(&mut status)?;
                    let should_dispatch = search_accelerator_presses
                        .lock()
                        .map(|mut presses| {
                            presses.should_dispatch(
                                key_event_kind.0,
                                status.WasKeyDown.as_bool(),
                                virtual_key,
                            )
                        })
                        .unwrap_or(false);
                    if should_dispatch {
                        if let Some(search_surface_command_window) = &search_surface_command_window {
                            let _ =
                                search_surface_command_window.emit("search-surface-command", command);
                        }
                    }
                    return Ok(());
                }

                if !is_system_menu_command {
                    return Ok(());
                }

                let _ = app_handle.emit(
                    "shortcut-capture-system-key",
                    serde_json::json!({
                        "key": "Space",
                        "alt": true,
                        "ctrl": is_ctrl_down,
                        "shift": is_shift_down,
                    }),
                );
            }

            Ok(())
        },
    ));

    unsafe {
        controller
            .add_AcceleratorKeyPressed(&handler, &mut token)
            .map_err(|error| format!("Failed to add system menu accelerator handler: {}", error))?;
    }

    Ok(())
}

#[cfg(target_os = "windows")]
/// 判断是否命中了需要打开 DevTools 的快捷键。
fn is_devtools_accelerator_command(
    key_event_kind: i32,
    virtual_key: u32,
    is_control_down: bool,
    is_shift_down: bool,
) -> bool {
    let is_key_down = key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN.0
        || key_event_kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN.0;
    if !is_key_down {
        return false;
    }
    // F12
    if virtual_key == 0x7B {
        return true;
    }
    // Ctrl+Shift+I
    if is_control_down && is_shift_down && virtual_key == 0x49 {
        return true;
    }
    false
}

#[cfg(target_os = "windows")]
/// 在 debug 构建中注册 F12 / Ctrl+Shift+I 快捷键以打开 DevTools。
fn register_devtools_accelerator_handler(
    controller: &ICoreWebView2Controller,
) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Ok(());
    }

    let mut token = 0i64;
    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
        move |controller: Option<ICoreWebView2Controller>,
              args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>| {
            let (Some(controller), Some(args)) = (controller, args) else {
                return Ok(());
            };

            unsafe {
                let mut key_event_kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
                args.KeyEventKind(&mut key_event_kind)?;

                let mut virtual_key = 0u32;
                args.VirtualKey(&mut virtual_key)?;

                let is_control_down = (GetKeyState(i32::from(VK_CONTROL.0)) as u16 & 0x8000) != 0;
                let is_shift_down = (GetKeyState(i32::from(VK_SHIFT.0)) as u16 & 0x8000) != 0;

                if !is_devtools_accelerator_command(
                    key_event_kind.0,
                    virtual_key,
                    is_control_down,
                    is_shift_down,
                ) {
                    return Ok(());
                }

                if let Ok(args2) =
                    Interface::cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>(&args)
                {
                    let _ = args2.SetIsBrowserAcceleratorKeyEnabled(false);
                }
                let _ = args.SetHandled(true);

                if let Ok(core_webview) = controller.CoreWebView2() {
                    let _ = core_webview.OpenDevToolsWindow();
                }
            }

            Ok(())
        },
    ));

    unsafe {
        controller
            .add_AcceleratorKeyPressed(&handler, &mut token)
            .map_err(|error| format!("Failed to add devtools accelerator handler: {}", error))?;
    }

    Ok(())
}

#[cfg(target_os = "windows")]
/**
 * 为桌面窗口应用统一的 webview 运行时默认配置。
 */
pub(crate) fn apply_webview_runtime_defaults<R: Runtime>(
    window: &WebviewWindow<R>,
) -> Result<(), String> {
    if let Err(error) = install_system_menu_interceptor(window) {
        log::warn!(
            "Failed to install system menu interceptor for window '{}': {}",
            window.label(),
            error
        );
    }

    let (tx, rx) = std::sync::mpsc::channel();
    let window_clone = window.clone();
    window
        .with_webview(move |webview| {
            let controller = webview.controller();
            let accelerator_result = disable_browser_accelerator_keys_with_controller(&controller)
                .and_then(|_| register_system_menu_accelerator_handler(&window_clone, &controller))
                .and_then(|_| register_devtools_accelerator_handler(&controller));
            let recovery_result = crate::core::window::webview_recovery::register_webview_recovery(
                &window_clone,
                &controller,
            );
            if let Ok(hwnd) = top_level_hwnd(&window_clone) {
                install_system_menu_interceptor_on_children(hwnd);
            }
            let result = accelerator_result.and(recovery_result);
            let _ = tx.send(result);
        })
        .map_err(|error| format!("Failed to access platform webview: {}", error))?;

    rx.recv().map_err(|error| {
        format!(
            "Failed to receive webview default configuration result: {}",
            error
        )
    })?
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::SearchAcceleratorPresses;

    #[test]
    fn user_triggers_one_f11_command_for_a_press_repeat_and_release() {
        let mut presses = SearchAcceleratorPresses::default();
        const F11: u32 = 0x7A;

        assert!(presses.should_dispatch(0, false, F11));
        assert!(!presses.should_dispatch(0, true, F11));
        assert!(!presses.should_dispatch(1, false, F11));
    }

    #[test]
    fn user_still_triggers_f11_when_windows_reports_only_the_release() {
        let mut presses = SearchAcceleratorPresses::default();
        const F11: u32 = 0x7A;

        assert!(presses.should_dispatch(1, false, F11));
    }
}

#[cfg(not(target_os = "windows"))]
/**
 * 非 Windows 平台无需额外的 WebView2 默认配置。
 */
pub(crate) fn apply_webview_runtime_defaults<R: Runtime>(
    window: &WebviewWindow<R>,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Err(error) = crate::core::window::webkit_cors::allow_custom_scheme_requests(window) {
        log::warn!(
            "Failed to register WebKitGTK custom schemes as CORS-enabled: {}",
            error
        );
    }

    #[cfg(not(target_os = "linux"))]
    let _ = window;

    Ok(())
}
