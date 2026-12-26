mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};

#[test]
fn user_given_host_preferences_when_publishing_then_native_accepts_valid_metadata_and_rejects_malformed_updates(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let theme = json!({"$miniapp":{"contractVersion":1,"revision":"theme-1","mode":"dark","locale":"zh-CN","reducedMotion":true,"tokens":{"--touchai-color-canvas":"#112233"}}});
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_update_theme",
        json!({"theme":theme}),
    );
    let mut invalid = theme.clone();
    invalid["$miniapp"]["reducedMotion"] = json!("yes");
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_update_theme",
            json!({"theme":invalid})
        ),
        json!("INVALID_PARAMS")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_update_theme",
        json!({"theme":theme}),
    );
}
