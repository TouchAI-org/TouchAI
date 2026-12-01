mod common;

use common::{build_test_app, invoke_command_ok, TestAppOptions};
use serde_json::json;

#[test]
fn user_changing_the_tray_language_from_the_settings_owner_can_use_either_supported_locale() {
    let test_app = build_test_app(TestAppOptions::default()).expect("test app");
    for language in ["en-US", "zh-CN"] {
        let _: () = invoke_command_ok(
            &test_app.main_webview,
            "set_tray_menu_language",
            json!({"language": language}),
        );
    }
}

#[test]
fn user_opening_a_secondary_window_cannot_override_the_main_windows_tray_labels() {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    let app = build_test_app(TestAppOptions::default()).expect("test app");
    let client = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .expect("settings window");
    let error = common::invoke_command_err(
        &client,
        "set_tray_menu_language",
        json!({"language":"en-US"}),
    );
    assert!(error
        .as_str()
        .unwrap_or_default()
        .contains("settings owner"));
}

#[test]
fn user_closes_a_tray_menu_that_does_not_exist_then_no_error_is_reported() {
    let test_app = build_test_app(TestAppOptions::default()).expect("test app");

    let _: () = invoke_command_ok(&test_app.main_webview, "close_tray_menu", json!({}));
}

#[test]
fn user_hides_the_search_window_then_no_error_is_reported() {
    let test_app = build_test_app(TestAppOptions::default()).expect("test app");

    // Showing the window again needs a real native handle and is covered by desktop E2E.
    let _: () = invoke_command_ok(&test_app.main_webview, "hide_search_window", json!({}));
}
