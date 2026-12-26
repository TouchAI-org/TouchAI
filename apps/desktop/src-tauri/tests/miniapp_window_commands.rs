mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_a_running_widget_when_resizing_then_native_enforces_registered_sizes_and_current_authority(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.widget-test","name":"Widget test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},
            "contributes":{"entries":[{"id":"main","title":"Widget test","defaultMode":"desktop_widget",
                "modes":{"desktop_widget":{"entry":"index.html","sizePresets":["square-small"],"instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>Widget test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec![],
        },
    )
    .unwrap();
    let subject = instances::open_instance(&data, &serde_json::from_value(json!({
        "appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"desktop_widget"
    })).unwrap()).unwrap();
    let label = format!("miniapp-{}", subject.instance_id);
    let guest = WebviewWindowBuilder::new(
        &app.app,
        &label,
        WebviewUrl::External("https://miniapp-test.invalid/".parse().unwrap()),
    )
    .visible(false)
    .build()
    .unwrap();
    let runtime = app.app.state::<MiniappRuntime>();
    let epoch = runtime.attachments.begin_owner(&label).unwrap();
    runtime.attachments.ready_owner(&label, epoch).unwrap();
    runtime
        .attachments
        .attach_owned(
            &label,
            epoch,
            subject.clone(),
            instances::prepare_instance(&data, &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let payload =
        json!({"appId":subject.app_id,"instanceId":subject.instance_id,"size":"square-small"});
    assert_eq!(
        invoke_command_err(&guest, "miniapp_resize_widget", payload.clone()),
        json!("MINIAPP_CALLER_DENIED")
    );
    let mut wrong = payload.clone();
    wrong["appId"] = json!(uuid::Uuid::new_v4().to_string());
    assert_eq!(
        invoke_command_err(&app.main_webview, "miniapp_resize_widget", wrong),
        json!("MODE_UNSUPPORTED")
    );
    let mut unavailable = payload.clone();
    unavailable["size"] = json!("square-medium");
    assert_eq!(
        invoke_command_err(&app.main_webview, "miniapp_resize_widget", unavailable),
        json!("MODE_UNSUPPORTED")
    );
    let changed: Value =
        invoke_command_ok(&app.main_webview, "miniapp_resize_widget", payload.clone());
    assert_eq!(changed["placement"]["width"], 240);
    assert_eq!(changed["placement"]["height"], 240);
    let saved = instances::get_instance(&data, &subject.app_id, &subject.instance_id).unwrap();
    assert_eq!(serde_json::to_value(&saved.preferences).unwrap(), changed);
    assert_eq!(saved.instance.instance_id, subject.instance_id);
    let listed: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_list_instances",
        json!({"appId":subject.app_id}),
    );
    assert_eq!(
        listed["instances"][0]["widgetSizes"],
        json!(["square-small"])
    );
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: subject.app_id.clone(),
            expected_generation: 2,
            enabled: false,
            permissions: vec![],
        },
    )
    .unwrap();
    assert_eq!(
        invoke_command_err(&app.main_webview, "miniapp_resize_widget", payload),
        json!("APP_DISABLED")
    );
}
