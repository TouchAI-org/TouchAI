mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::json;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[test]
fn user_cannot_inspect_packages_from_a_non_settings_window() {
    let app = build_test_app(TestAppOptions::default()).expect("app");
    assert_eq!(
        invoke_command_err(&app.main_webview, "miniapp_inspect_packages", json!({})),
        json!("MINIAPP_CALLER_DENIED")
    );
}

#[test]
fn user_cannot_prepare_entry_contents_from_a_non_settings_window() {
    let app = build_test_app(TestAppOptions::default()).expect("app");
    let request = json!({"packagePath":"demo/revisions/one", "digest":format!("sha256:{}", "a".repeat(64)), "entryId":"main", "mode":"standalone_tool"});
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_prepare_entry",
            json!({"request":request})
        ),
        json!("MINIAPP_CALLER_DENIED")
    );
}

#[test]
fn user_cannot_manage_installed_apps_from_a_non_settings_window() {
    let app = build_test_app(TestAppOptions::default()).expect("app");
    let digest = format!("sha256:{}", "a".repeat(64));
    for (command, payload) in [
        ("miniapp_import_package", json!({})),
        (
            "miniapp_list_credentials",
            json!({"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1}),
        ),
        (
            "miniapp_save_credential",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","revisionId":digest,"expectedGeneration":1,"origin":"https://api.example.com","expectedVersion":null,"token":"fixture-token"}}),
        ),
        (
            "miniapp_set_archived",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1,"archived":true}}),
        ),
        (
            "miniapp_save_preset",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","revisionId":digest,"expectedGeneration":0,"name":"Preset","entryId":"main","mode":"standalone_tool","arguments":{},"fixedBindings":{}}}),
        ),
        (
            "miniapp_rename_app",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1,"displayName":"Named"}}),
        ),
        (
            "miniapp_export_package",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1}}),
        ),
        (
            "miniapp_set_enabled",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1,"enabled":true,"permissions":[]}}),
        ),
        ("miniapp_list_installed", json!({})),
        (
            "miniapp_install_package",
            json!({"request":{"packagePath":"source/revisions/one","digest":digest}}),
        ),
        (
            "miniapp_update_package",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1,"packagePath":"source/revisions/one","digest":digest}}),
        ),
        (
            "miniapp_rollback_package",
            json!({"request":{"appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b","expectedGeneration":1,"revision":digest}}),
        ),
    ] {
        assert_eq!(
            invoke_command_err(&app.main_webview, command, payload),
            json!("MINIAPP_CALLER_DENIED")
        );
    }
}

#[test]
fn user_receives_a_read_only_package_inspection_from_local_settings() {
    // This integration-test binary is its own process; no other test here resolves paths.
    let root = tempfile::TempDir::new().expect("isolated app root");
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let app = build_test_app(TestAppOptions::default()).expect("app");
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .expect("settings");
    let result: serde_json::Value =
        invoke_command_ok(&settings, "miniapp_inspect_packages", json!({}));
    assert!(result["packages"].is_array());
    assert!(result["diagnostics"].is_array());
    assert!(result["truncated"].is_boolean());
    assert_eq!(result.as_object().expect("object").len(), 3);
    assert_eq!(result["packages"], json!([]));
    assert!(!root.path().join("data").exists());

    let package = root.path().join("data/miniapps/demo/revisions/one");
    std::fs::create_dir_all(package.join("app")).expect("fixture");
    std::fs::write(package.join("manifest.json"), r#"{"manifestVersion":1,"runtime":{"kind":"html"},"contributes":{"entries":[{"id":"main","modes":{"standalone_tool":{"entry":"index.html"}}}]}}"#).expect("manifest");
    std::fs::write(
        package.join("app/index.html"),
        "<main>Native preview</main>",
    )
    .expect("html");
    let result: serde_json::Value =
        invoke_command_ok(&settings, "miniapp_inspect_packages", json!({}));
    let request = json!({"packagePath":"demo/revisions/one", "digest":result["packages"][0]["digest"], "entryId":"main", "mode":"standalone_tool"});
    let prepared: serde_json::Value = invoke_command_ok(
        &settings,
        "miniapp_prepare_entry",
        json!({"request":request}),
    );
    assert_eq!(prepared["html"], "<main>Native preview</main>");
    assert_eq!(prepared["parameters"], json!({}));
    assert_eq!(prepared["fixedKeys"], json!([]));
    let mut invalid = request;
    invalid["arguments"] = serde_json::Value::Null;
    assert_eq!(
        invoke_command_err(
            &settings,
            "miniapp_prepare_entry",
            json!({"request":invalid})
        ),
        json!("INVALID_PARAMS")
    );
    assert!(!root.path().join("data/miniapps/demo/app.json").exists());

    std::fs::write(package.join("manifest.json"), r#"{"manifestVersion":1,"id":"local.demo","name":"Demo","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"contributes":{"entries":[{"id":"main","title":"Demo","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}}"#).unwrap();
    let inspected: serde_json::Value =
        invoke_command_ok(&settings, "miniapp_inspect_packages", json!({}));
    let installed: serde_json::Value = invoke_command_ok(
        &settings,
        "miniapp_install_package",
        json!({"request":{"packagePath":"demo/revisions/one","digest":inspected["packages"][0]["digest"]}}),
    );
    assert_eq!(installed["record"]["generation"], 1);
    assert_eq!(installed["record"]["enabled"], false);
    assert_eq!(installed["record"]["grants"]["permissions"], json!([]));
    let reopened: serde_json::Value =
        invoke_command_ok(&settings, "miniapp_list_installed", json!({}));
    assert_eq!(reopened["apps"][0], installed);
    let renamed: serde_json::Value = invoke_command_ok(
        &settings,
        "miniapp_rename_app",
        json!({"request":{"appId":installed["record"]["appId"],"expectedGeneration":1,"displayName":"My tool"}}),
    );
    assert_eq!(renamed["record"]["displayName"], "My tool");
    assert_eq!(renamed["record"]["generation"], 2);
    assert_eq!(renamed["package"], installed["package"]);
    let preset: serde_json::Value = invoke_command_ok(
        &settings,
        "miniapp_save_preset",
        json!({"request":{
            "appId":installed["record"]["appId"],"revisionId":installed["record"]["activeRevision"],"expectedGeneration":0,
            "name":"Default tool","entryId":"main","mode":"standalone_tool","arguments":{},"fixedBindings":{}
        }}),
    );
    assert_eq!(preset["record"]["generation"], 1);
    assert_eq!(preset["record"]["presets"][0]["name"], "Default tool");
    let listed: serde_json::Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_list_presets",
        json!({
            "appId":installed["record"]["appId"],"revisionId":installed["record"]["activeRevision"]
        }),
    );
    assert_eq!(listed, preset);
    let _: serde_json::Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_update_theme",
        json!({"theme":{"--touchai-color-text-primary":"#123456"}}),
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_update_theme",
            json!({"theme":{"--touchai-color-text-primary":42}})
        ),
        json!("INVALID_PARAMS")
    );
    assert_eq!(
        invoke_command_err(
            &settings,
            "miniapp_rollback_package",
            json!({"request":{"appId":installed["record"]["appId"],"expectedGeneration":0,"revision":installed["record"]["activeRevision"]}})
        ),
        json!("GENERATION_CONFLICT")
    );
}

#[test]
fn user_cannot_inspect_packages_after_settings_navigates_to_an_external_origin() {
    let app = build_test_app(TestAppOptions::default()).expect("app");
    let settings = WebviewWindowBuilder::new(
        &app.app,
        "settings",
        WebviewUrl::External("https://example.com/".parse().expect("url")),
    )
    .visible(false)
    .build()
    .expect("settings");
    assert_eq!(
        invoke_command_err(&settings, "miniapp_inspect_packages", json!({})),
        json!("MINIAPP_CALLER_DENIED")
    );
}

#[test]
fn user_cannot_inspect_packages_from_an_opaque_or_remote_request_inside_local_settings() {
    use tauri::{
        http::HeaderMap,
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, INVOKE_KEY},
        webview::InvokeRequest,
    };

    let app = build_test_app(TestAppOptions::default()).expect("app");
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .expect("settings");
    for url in [
        "about:srcdoc",
        "data:text/html,guest",
        "https://example.com/",
    ] {
        let response = get_ipc_response(
            &settings,
            InvokeRequest {
                cmd: "miniapp_inspect_packages".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: url.parse().expect("request URL"),
                body: InvokeBody::Json(json!({})),
                headers: HeaderMap::new(),
                invoke_key: INVOKE_KEY.into(),
            },
        );
        assert!(response.is_err(), "guest request was accepted: {url}");
    }
}
