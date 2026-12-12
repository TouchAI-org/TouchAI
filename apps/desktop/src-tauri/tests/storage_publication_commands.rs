mod common;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use common::{
    build_test_app, invoke_command_err, invoke_command_raw_err, invoke_command_raw_ok,
    TestAppOptions,
};
use image::{DynamicImage, ImageFormat, RgbaImage};
use serde_json::{json, Value};
use std::io::Cursor;
use tauri::{
    http::{HeaderMap, HeaderName, HeaderValue},
    WebviewUrl, WebviewWindowBuilder,
};

const COMMAND: &str = "storage_publish_attachment_bytes";
const MAX_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;

#[test]
fn user_given_raw_bytes_when_publishing_then_receives_the_exact_original() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    let result: Value = invoke_command_raw_ok(
        &app.main_webview,
        COMMAND,
        vec![0, 1, 127, 128, 255],
        headers("image", Some("/cache/%E6%88%AA%E5%9B%BE.png")),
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
fn user_given_a_secondary_window_when_publishing_raw_bytes_then_cannot_write_originals() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    let window = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .build()
        .expect("settings");
    assert_eq!(
        invoke_command_raw_err(&window, COMMAND, vec![1], headers("image", None)),
        json!("storage_invalid_path")
    );
}

#[test]
fn user_given_malformed_raw_publication_when_sending_it_then_gets_an_error_and_can_publish_again() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    assert_eq!(
        invoke_command_raw_err(&app.main_webview, COMMAND, vec![1], HeaderMap::new()),
        json!("storage_invalid_payload")
    );
    assert_eq!(
        invoke_command_raw_err(
            &app.main_webview,
            COMMAND,
            vec![1],
            headers("../outside", None)
        ),
        json!("storage_invalid_path")
    );
    assert_eq!(
        invoke_command_raw_err(
            &app.main_webview,
            COMMAND,
            vec![1],
            headers("file", Some("%FF"))
        ),
        json!("storage_invalid_payload")
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            COMMAND,
            json!({"input": {"attachmentType": "file", "data": "AQ=="}})
        ),
        json!("storage_invalid_payload")
    );
    let result: Value = invoke_command_raw_ok(
        &app.main_webview,
        COMMAND,
        Vec::new(),
        headers("file", None),
    );
    assert_eq!(result["size"], 0);
    remove_original(result["path"].as_str().expect("original path"));
}

#[test]
fn user_given_an_oversized_raw_payload_when_publishing_then_gets_a_bounded_failure() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    assert_eq!(
        invoke_command_raw_err(
            &app.main_webview,
            COMMAND,
            vec![0; MAX_ATTACHMENT_BYTES + 1],
            headers("image", None)
        ),
        json!("storage_payload_too_large")
    );
}

#[test]
fn user_given_a_large_original_when_requesting_its_preview_then_gets_a_bounded_image_and_keeps_the_exact_bytes(
) {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    let pixels = RgbaImage::from_fn(2048, 1024, |x, y| {
        image::Rgba([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8, 255])
    });
    let mut original = Vec::new();
    DynamicImage::ImageRgba8(pixels)
        .write_to(&mut Cursor::new(&mut original), ImageFormat::Png)
        .expect("fixture PNG");

    let published: Value = invoke_command_raw_ok(
        &app.main_webview,
        COMMAND,
        original.clone(),
        headers("image", None),
    );
    let hash = published["hash"].as_str().expect("hash");
    let path = published["path"].as_str().expect("path");
    let preview: String = common::invoke_command_ok(
        &app.main_webview,
        "storage_image_preview",
        json!({ "hash": hash }),
    );
    let encoded = preview.split_once(',').expect("data URL").1;
    let decoded =
        image::load_from_memory(&STANDARD.decode(encoded).expect("base64")).expect("preview");

    assert_eq!((decoded.width(), decoded.height()), (512, 256));
    assert_eq!(std::fs::read(path).expect("original bytes"), original);
    remove_original(path);
}

#[test]
fn user_given_a_malformed_or_secondary_preview_request_then_cannot_read_the_original() {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("app");
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "storage_image_preview",
            json!({ "hash": "../outside" })
        ),
        json!("storage_invalid_path")
    );
    let window = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .build()
        .expect("settings");
    assert_eq!(
        invoke_command_err(
            &window,
            "storage_image_preview",
            json!({ "hash": "0".repeat(64) })
        ),
        json!("storage_invalid_path")
    );
}

fn headers(kind: &str, alias: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        HeaderName::from_static("x-touchai-attachment-type"),
        HeaderValue::from_str(kind).expect("attachment type"),
    );
    if let Some(alias) = alias {
        headers.insert(
            HeaderName::from_static("x-touchai-alias-source-path"),
            HeaderValue::from_str(alias).expect("alias path"),
        );
    }
    headers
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
