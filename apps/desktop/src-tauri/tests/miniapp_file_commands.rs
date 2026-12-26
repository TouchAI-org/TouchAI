mod common;

use common::{build_test_app, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::Manager;
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappFileSnapshotForTests as FileSnapshot, MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_an_authorized_file_tool_when_reading_a_selected_handle_then_native_binds_content_to_the_view_and_current_permissions(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.file-test","name":"File test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["files:read","files:export"],
            "contributes":{"entries":[{"id":"main","title":"File test","defaultMode":"standalone_tool",
                "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>File test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["files:read".into(), "files:export".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(&data, &serde_json::from_value(json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
    let runtime = app.app.state::<MiniappRuntime>();
    let owner = app.main_webview.label();
    let epoch = runtime.attachments.begin_owner(owner).unwrap();
    runtime.attachments.ready_owner(owner, epoch).unwrap();
    let view = runtime
        .attachments
        .attach_owned(
            owner,
            epoch,
            subject.clone(),
            instances::prepare_instance(&data, &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let source = root.path().join("selected.txt");
    std::fs::write(&source, b"native-selected").unwrap();
    let files = runtime
        .attachments
        .retain_selected_files(
            owner,
            &view.nonce,
            vec![FileSnapshot::capture(&source).unwrap()],
        )
        .unwrap();
    std::fs::write(&source, b"changed").unwrap();
    let rpc = |nonce: &str, method: &str, params: Value| json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":nonce,"method":method,"params":params}});
    let read: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "files.read", json!({"handle":files[0].handle})),
    );
    assert_eq!(
        read["value"],
        json!({"data":"bmF0aXZlLXNlbGVjdGVk","size":15,"nextOffset":null})
    );
    assert_eq!(read["ok"], true);
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(
            &view.nonce,
            "files.export",
            json!({"name":"../private","data":"never","encoding":"utf8"}),
        ),
    );
    assert_eq!(denied["code"], "INVALID_PARAMS");
    let preview = runtime
        .attachments
        .attach_preview_owned(
            owner,
            epoch,
            subject.clone(),
            instances::prepare_instance(&data, &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(
            &preview.nonce,
            "files.read",
            json!({"handle":files[0].handle}),
        ),
    );
    assert_eq!(denied["code"], "PERMISSION_DENIED");
    let released: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(
            &view.nonce,
            "files.release",
            json!({"handle":files[0].handle}),
        ),
    );
    assert_eq!(released["value"], json!({"released":true}));
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "files.read", json!({"handle":files[0].handle})),
    );
    assert_eq!(denied["code"], "FILE_UNAVAILABLE");
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: enabled.record.app_id.clone(),
            expected_generation: 2,
            enabled: false,
            permissions: vec![],
        },
    )
    .unwrap();
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "files.read", json!({"handle":files[0].handle})),
    );
    assert_eq!(denied["code"], "APP_DISABLED");
    runtime
        .revoke_app(&app.app.handle(), &enabled.record.app_id)
        .unwrap();
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "files.select", json!({})),
    );
    assert_eq!(denied["code"], "INSTANCE_CLOSED");
}
