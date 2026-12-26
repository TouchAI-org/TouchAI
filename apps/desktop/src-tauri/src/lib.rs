// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3

mod commands;
mod core;
#[doc(hidden)]
pub mod testing;

use core::built_in_tools::BuiltInProcessExecutionRegistry;
use core::database::DatabaseRuntime;
use core::mcp::McpClientManager;
use core::setup;
use log::{error, warn};
use tauri::{Emitter, Manager, WindowEvent};

#[cfg(all(feature = "ui-preview-webdriver", not(debug_assertions)))]
compile_error!(
    "the ui-preview-webdriver feature starts an automation server and must only be used in debug builds"
);

fn resolve_single_instance_activation_window_label(
    has_settings_window: bool,
    has_main_window: bool,
) -> Option<&'static str> {
    if has_settings_window {
        return Some("settings");
    }

    if has_main_window {
        return Some("main");
    }

    None
}

fn focus_single_instance_activation_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(), String> {
    let label = resolve_single_instance_activation_window_label(
        app.get_webview_window("settings").is_some(),
        app.get_webview_window("main").is_some(),
    )
    .ok_or_else(|| {
        "No activation window found while handling second-instance activation".to_string()
    })?;

    if label == "main" {
        return core::window::show_search_window_on_main_thread(
            app,
            core::window::search::surface::SearchSurfaceShowSource::Main,
        );
    }

    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Activation window '{label}' disappeared before focus"))?;
    if core::window::webview_recovery::defer_show_if_recovering(
        &window,
        core::window::webview_recovery::ShowIntent::Focus,
    ) {
        return Ok(());
    }
    window.unminimize().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

/// A second-instance launch is a real foreground entry: it opens a new native
/// activation before the window is raised, and completes it once the app actually
/// reached the foreground. Everything stays native-owned; no WebView supplies
/// the startup id, kind or duration.
fn handle_single_instance_activation<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let analytics = app
        .try_state::<core::analytics::AnalyticsRuntime>()
        .map(|runtime| runtime.inner().clone());
    if let Some(analytics) = &analytics {
        analytics.begin_foreground_activation();
    }

    if let Err(error) = focus_single_instance_activation_window(app) {
        warn!("{error}");
        return;
    }

    if let Some(analytics) = analytics {
        tauri::async_runtime::spawn(async move {
            analytics.complete_foreground_activation().await;
        });
    }
}

fn create_privacy_filter_runtime() -> core::privacy_filter::PrivacyFilterRuntime {
    let records = match core::privacy_filter::records::PrivacyProtectionRecords::default_path() {
        Ok(path) => core::privacy_filter::records::PrivacyProtectionRecords::new(Some(path)),
        Err(error) => {
            warn!("Privacy protection records will not survive a restart: {error}");
            core::privacy_filter::records::PrivacyProtectionRecords::default()
        }
    };
    core::privacy_filter::PrivacyFilterRuntime::with_records(records)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::analytics::mark_process_start(std::time::Instant::now());
    // The main window is declared in `tauri.conf.json`, so it is created before
    // any code can hand it browser arguments. The shared WebView2 environment is
    // built by that first window, so the arguments have to be exported here.
    core::system::runtime::apply_webview_browser_arguments_env();
    velopack::VelopackApp::build().run();

    let builder = tauri::Builder::default();

    let builder = if core::system::runtime::should_enable_single_instance() {
        builder.plugin(tauri_plugin_single_instance::init(
            |app, _args: Vec<String>, _cwd: String| {
                handle_single_instance_activation(app);
            },
        ))
    } else {
        builder
    };

    let builder =
        builder
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--minimized"]),
            ));

    let builder = builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs_pro::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(core::system::shortcut::create_shortcut_handler())
                .build(),
        )
        .manage(core::window::search::surface::SearchSurfaceRuntime::new())
        .manage(core::window::search_host::SearchHostRefreshRuntime::new())
        .manage(core::window::search_region::SearchRegionRuntime::new())
        .manage(core::window::webview_recovery::WebviewRecoveryRuntime::new())
        .manage(core::window::computer_use_glow::ComputerUseGlowRuntime::new())
        .manage(core::window::status_reminder::SessionStatusReminderNotificationRuntime::new())
        .manage(core::window::tray::TrayStatusRuntime::new())
        .manage(BuiltInProcessExecutionRegistry::new())
        .manage(core::browser::BrowserRuntime::new())
        .manage(McpClientManager::new())
        .manage(core::miniapp_runtime::MiniappRuntime::default())
        .manage(core::updater::AppUpdaterState::default())
        .manage(core::updater::notification::AppUpdateNotificationRuntime::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                if let Some(storage) = webview
                    .app_handle()
                    .try_state::<core::storage::StorageRuntime>()
                {
                    tauri::async_runtime::spawn(storage.abort_window("main"));
                }
                if let Some(runtime) = webview
                    .app_handle()
                    .try_state::<core::miniapp_runtime::MiniappRuntime>()
                {
                    if let Err(code) = runtime.ai.cancel_host() {
                        warn!("Miniapp AI host reload cleanup failed: {code}");
                    }
                }
                if let Err(error) =
                    core::window::search::surface::register_renderer_load_on_main_thread(
                        webview.app_handle(),
                    )
                {
                    warn!("Failed to reset search renderer session on page load: {error}");
                }
                if let Err(error) = core::window::computer_use_glow::clear(webview.app_handle()) {
                    warn!("Failed to clear computer-use feedback on page load: {error}");
                }
            }
        });

    #[cfg(feature = "ui-preview-webdriver")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    let builder = builder
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Destroyed) {
                if let Some(runtime) = window
                    .app_handle()
                    .try_state::<core::miniapp_runtime::MiniappRuntime>()
                {
                    if let Err(code) = runtime.release_owner(window.label()) {
                        warn!("Miniapp view cleanup failed: {code}");
                    }
                }
            }
            if matches!(window.label(), "main" | "settings")
                && matches!(
                    event,
                    WindowEvent::Resized(_)
                        | WindowEvent::Moved(_)
                        | WindowEvent::ScaleFactorChanged { .. }
                )
            {
                if let Some(webview_window) = window.app_handle().get_webview_window(window.label())
                {
                    if let Err(error) =
                        core::window::rounded_corners::sync_window_corner_style(&webview_window)
                    {
                        warn!(
                            "Failed to sync rounded window corner style for '{}': {}",
                            window.label(),
                            error
                        );
                    }
                }
            }

            if window.label() == "main"
                && matches!(
                    event,
                    WindowEvent::Resized(_)
                        | WindowEvent::Moved(_)
                        | WindowEvent::ScaleFactorChanged { .. }
                )
            {
                if let Err(error) = core::window::search_host::schedule_main_search_host_refresh(
                    window.app_handle(),
                ) {
                    warn!("Failed to schedule search host refresh: {error}");
                }
            }

            // 主窗口尺寸/位置变化时，记录到状态机用于区分程序化 resize 和用户操作。
            if window.label() == "main" {
                match event {
                    WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                        let app_handle = window.app_handle().clone();
                        let window = window.clone();
                        if let Err(error) =
                            core::window::resize::record_search_window_runtime_resize(
                                &app_handle,
                                &window,
                            )
                        {
                            warn!(
                                "Failed to record search window runtime resize for '{}': {}",
                                window.label(),
                                error
                            );
                        }
                    }
                    _ => {}
                }
            }

            if matches!(event, WindowEvent::Focused(true)) && window.label() == "main" {
                // The main search window reached the foreground: complete the
                // pending native activation once. Focus on an already completed
                // activation is deduplicated inside the runtime.
                if let Some(analytics) = window
                    .app_handle()
                    .try_state::<core::analytics::AnalyticsRuntime>()
                {
                    let analytics = analytics.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        analytics.complete_foreground_activation().await;
                    });
                }
            }

            if matches!(event, WindowEvent::Focused(false)) {
                core::window::search::surface::handle_window_blur_on_main_thread(
                    window.app_handle(),
                    window.label(),
                );
            }

            if window.label() == "main" && matches!(event, WindowEvent::Focused(true)) {
                if let Err(error) = core::window::search_host::schedule_main_search_host_refresh(
                    window.app_handle(),
                ) {
                    warn!("Failed to schedule focused search host refresh: {error}");
                }
            }

            if matches!(event, WindowEvent::Destroyed) {
                let window_label = window.label().to_string();
                core::window::webview_recovery::forget_window(window.app_handle(), &window_label);
                if window_label == "main" {
                    if let Err(error) = core::window::computer_use_glow::clear(window.app_handle())
                    {
                        warn!("Failed to clear computer-use feedback on window close: {error}");
                    }
                }
                if let Some(storage) = window
                    .app_handle()
                    .try_state::<core::storage::StorageRuntime>()
                {
                    tauri::async_runtime::spawn(storage.abort_window(&window_label));
                }
                if let Some(runtime) = window.app_handle().try_state::<DatabaseRuntime>() {
                    let runtime = runtime.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        runtime.abort_transactions_for_window(&window_label).await;
                    });
                }
            }
        })
        .invoke_handler(commands::invoke_handler::<tauri::Wry>());

    let mut context = tauri::generate_context!();
    // The panel owns resizing on Windows. Native resize handles would follow the larger host.
    #[cfg(target_os = "windows")]
    if let Some(main_window) = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .find(|window| window.label == "main")
    {
        main_window.resizable = false;
    }

    if core::system::runtime::is_e2e_test_mode() {
        if let Some(app_root) = core::system::runtime::resolve_app_root_override() {
            context.config_mut().app.app_directories_override =
                Some(tauri::utils::config::AppDirectoriesOverride::Root(app_root));
        }
    }
    if let Some(browser_args) = core::system::runtime::webview_additional_browser_args() {
        for window in &mut context.config_mut().app.windows {
            window.additional_browser_args = Some(browser_args.clone());
        }
    }

    let app = builder
        .setup(|app| {
            let location = match tauri::async_runtime::block_on(
                core::storage::location::DataLocationRuntime::initialize(
                    core::system::paths::resolve_default_user_data_root_directory()?,
                ),
            ) {
                Ok(location) => location,
                Err(error) => {
                    eprintln!("Failed to resolve data location: {error}");
                    setup::handle_initialization_failure(app, &error);
                    return Ok(());
                }
            };
            core::system::paths::set_user_data_root(location.current().to_path_buf())?;
            app.manage(create_privacy_filter_runtime());
            let operations =
                core::storage::operation::OperationRuntime::open(location.operation_path())?;
            location.reconcile_operation(&operations)?;
            let handle = app.handle().clone();
            operations.observe(move |status| {
                if let Err(error) = handle.emit_to("settings", "data-operation:changed", status) {
                    log::warn!("Could not deliver data operation status: {error}");
                }
            })?;
            app.manage(operations);
            app.manage(location);
            app.handle().plugin(core::system::logging::build_plugin())?;
            let version = app.package_info().version.to_string();
            core::observability::panic::install_panic_hook(&version);
            if let Err(err) = setup::setup_app(app) {
                setup::handle_initialization_failure(app, &err);
                // Let the event loop process the exit request or interactive dialog.
                return Ok(());
            }
            core::observability::log_header(&version);
            core::window::search_host::start_main_search_host_reconciliation(app.handle().clone());
            Ok(())
        })
        .build(context);

    let app = match app {
        Ok(app) => app,
        Err(err) => {
            error!("Error while running tauri application: {}", err);
            panic!("error while running tauri application: {}", err);
        }
    };

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(privacy) =
                app_handle.try_state::<core::privacy_filter::PrivacyFilterRuntime>()
            {
                privacy.stop_child();
            }
            app_handle.state::<core::browser::BrowserRuntime>().stop();
            core::computer_use::cua_driver::cancel_all();
            core::computer_use::agent_desktop::cancel_all();
            let result = tauri::async_runtime::block_on(async {
                tokio::time::timeout(
                    std::time::Duration::from_secs(4),
                    core::computer_use::agent_desktop::shutdown(),
                )
                .await
            });
            if !matches!(result, Ok(Ok(()))) {
                warn!("Computer control did not confirm shutdown before exit");
            }
        }
        // 托盘退出和更新重启不经过窗口的关闭回调，在这里补一次刷盘。
        if let tauri::RunEvent::ExitRequested { api, code, .. } = event {
            if app_handle
                .try_state::<core::storage::operation::OperationRuntime>()
                .and_then(|operations| operations.status().ok().flatten())
                .is_some_and(|status| matches!(status.state.as_str(), "running" | "cancelling"))
            {
                api.prevent_exit();
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = core::window::settings::build_settings_window(&handle).await
                    {
                        log::warn!("Could not show running data operation: {error}");
                    }
                });
                return;
            }
            // 重启依赖这个退出码，拦下来会把重启变成退出。
            if code == Some(tauri::RESTART_EXIT_CODE) {
                return;
            }
            if core::observability::shutdown::begin(app_handle, code.unwrap_or(0)) {
                api.prevent_exit();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::resolve_single_instance_activation_window_label;

    #[test]
    fn single_instance_activation_prefers_settings_window() {
        assert_eq!(
            resolve_single_instance_activation_window_label(true, true),
            Some("settings")
        );
        assert_eq!(
            resolve_single_instance_activation_window_label(true, false),
            Some("settings")
        );
    }

    #[test]
    fn single_instance_activation_falls_back_to_main_window() {
        assert_eq!(
            resolve_single_instance_activation_window_label(false, true),
            Some("main")
        );
    }

    #[test]
    fn single_instance_activation_errors_when_no_window_exists() {
        assert_eq!(
            resolve_single_instance_activation_window_label(false, false),
            None
        );
    }
}
