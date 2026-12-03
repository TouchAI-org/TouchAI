mod common;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{WebviewUrl, WebviewWindowBuilder};

const COMMAND: &str = "storage_publish_attachment_bytes";

#[test]
fn user_given_no_source_file_when_publishing_encoded_bytes_then_receives_the_exact_original() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    let result: Value = invoke_command_ok(
        &app.main_webview,
        COMMAND,
        json!({"input": {
            "attachmentType": "image", "data": STANDARD.encode([0, 1, 127, 128, 255])
        }}),
    );
    assert_eq!(result["size"], 5);
    let path = result["path"].as_str().expect("original path");
    assert_eq!(
        std::fs::read(path).expect("original"),
        [0, 1, 127, 128, 255]
    );
    assert_eq!(result["hash"].as_str().expect("hash").len(), 64);
    assert!(std::fs::metadata(path)
        .expect("metadata")
        .permissions()
        .readonly());
    remove_original(path);
}

#[test]
fn user_given_a_secondary_window_when_publishing_bytes_then_cannot_write_originals() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    let window = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .build()
        .expect("settings");
    assert_eq!(
        invoke_command_err(
            &window,
            COMMAND,
            json!({"input": {"attachmentType": "image", "data": "AQ=="}})
        ),
        json!("storage_invalid_path")
    );
}

#[test]
fn user_given_malformed_publication_when_sending_it_then_gets_an_error_and_can_publish_again() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    for input in [
        json!({"attachmentType": "../outside", "data": "AQ=="}),
        json!({"attachmentType": "file", "data": [1, 2]}),
        json!({"attachmentType": "file", "data": "AQ==", "destination": "/outside"}),
    ] {
        let error = invoke_command_err(&app.main_webview, COMMAND, json!({"input": input}));
        assert!(error
            .as_str()
            .is_some_and(|message| message.contains("storage_invalid_path")
                || message.contains("invalid args")));
    }
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            COMMAND,
            json!({"input": {"attachmentType": "file", "data": "not base64"}})
        ),
        json!("storage_invalid_payload")
    );
    let result: Value = invoke_command_ok(
        &app.main_webview,
        COMMAND,
        json!({"input": {"attachmentType": "file", "data": ""}}),
    );
    assert_eq!(result["size"], 0);
    remove_original(result["path"].as_str().expect("original path"));
}

#[test]
fn user_given_an_oversized_encoded_payload_when_publishing_then_gets_a_bounded_failure() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            COMMAND,
            json!({"input": {
                "attachmentType": "image", "data": "A".repeat((50_usize * 1024 * 1024).div_ceil(3) * 4 + 1)
            }})
        ),
        json!("storage_payload_too_large")
    );
}

fn remove_original(path: &str) {
    #[cfg(windows)]
    {
        let mut permissions = std::fs::metadata(path)
            .expect("fixture metadata")
            .permissions();
        permissions.set_readonly(false);
        std::fs::set_permissions(path, permissions).expect("writable test fixture");
    }
    std::fs::remove_file(path).expect("remove test original");
}
