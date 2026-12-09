// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Window configuration contracts for the desktop shell.

use serde_json::{Map, Value};
use std::path::PathBuf;

fn read_config(file_name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(file_name);
    let raw = std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("failed to read {}: {}", path.display(), error));

    serde_json::from_str(&raw)
        .unwrap_or_else(|error| panic!("failed to parse {}: {}", path.display(), error))
}

fn main_window(config: &Value) -> &Map<String, Value> {
    config["app"]["windows"]
        .as_array()
        .and_then(|windows| windows.first())
        .and_then(Value::as_object)
        .expect("app.windows[0] must be an object")
}

#[test]
fn user_sees_the_desktop_around_the_floating_panel_when_opening_the_main_window() {
    let base = read_config("tauri.conf.json");
    let window = main_window(&base);

    assert_eq!(
        window.get("transparent"),
        Some(&Value::Bool(true)),
        "the main window must stay transparent so the CSS shell owns rounded corners"
    );
    assert!(
        !window.contains_key("backgroundColor"),
        "Windows paints the native background without its alpha channel"
    );
}

#[test]
fn user_gets_a_standard_close_without_the_destroy_permission() {
    let capabilities = read_config("capabilities/default.json");
    let permissions = capabilities["permissions"]
        .as_array()
        .expect("capabilities.permissions must be an array");

    assert!(
        !permissions
            .iter()
            .any(|permission| permission.as_str() == Some("core:window:allow-destroy")),
        "flushing logs must use the approved close path, not the destructive destroy capability"
    );
}
