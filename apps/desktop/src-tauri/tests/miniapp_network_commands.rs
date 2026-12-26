mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::Manager;
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_scoped_network_permission_when_requesting_from_the_guest_then_native_checks_origin_preview_authority_and_revocation(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let saved = drafts::save_draft(&data,&serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.network-test","name":"Network test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["network:request"],
            "network":{"origins":["https://api.example.com"]},
            "contributes":{"entries":[{"id":"main","title":"Network test","defaultMode":"standalone_tool",
                "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>Network test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &saved.draft_id, &saved.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["network:request".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(&data,&serde_json::from_value(json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
    let runtime = app.app.state::<MiniappRuntime>();
    let owner = app.main_webview.label();
    let epoch = runtime.attachments.begin_owner(owner).unwrap();
    runtime.attachments.ready_owner(owner, epoch).unwrap();
    let prepared = instances::prepare_instance(&data, &subject).unwrap();
    assert_eq!(prepared.network_origins, vec!["https://api.example.com"]);
    let view = runtime
        .attachments
        .attach_owned(owner, epoch, subject.clone(), prepared, json!({}))
        .unwrap();
    let rpc = |nonce: &str, url: &str| json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":nonce,"method":"network.request","params":{"url":url}}});
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "https://unapproved.example.com/"),
    );
    assert_eq!(denied["code"], "NETWORK_DENIED");
    assert_eq!(denied["ok"], false);
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":view.nonce,"method":"notifications.send","params":{"body":"Must not appear"}}}),
    );
    assert_eq!(denied["code"], "PERMISSION_DENIED");
    for (method, params) in [
        ("files.select", json!({})),
        (
            "files.export",
            json!({"name":"result.txt","data":"fixture","encoding":"utf8"}),
        ),
        (
            "files.read",
            json!({"handle":uuid::Uuid::new_v4().to_string()}),
        ),
    ] {
        let denied: Value = invoke_command_ok(
            &app.main_webview,
            "miniapp_rpc",
            json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":view.nonce,"method":method,"params":params}}),
        );
        assert_eq!(denied["code"], "PERMISSION_DENIED");
    }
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
        rpc(&preview.nonce, "https://api.example.com/"),
    );
    assert_eq!(denied["code"], "PERMISSION_DENIED");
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
        rpc(&view.nonce, "https://api.example.com/"),
    );
    assert_eq!(denied["code"], "APP_DISABLED");
    let settings =
        tauri::WebviewWindowBuilder::new(&app.app, "settings", tauri::WebviewUrl::default())
            .visible(false)
            .build()
            .unwrap();
    let status: Value = invoke_command_ok(
        &settings,
        "miniapp_list_credentials",
        json!({"appId":enabled.record.app_id,"expectedGeneration":3}),
    );
    assert_eq!(
        status,
        json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"generation":3,"credentials":[{"origin":"https://api.example.com","version":null}]})
    );
    assert_eq!(
        invoke_command_err(
            &settings,
            "miniapp_save_credential",
            json!({"request":{"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"expectedGeneration":3,"origin":"https://api.example.com","expectedVersion":null,"token":"bad\r\nInjected: value"}})
        ),
        json!("INVALID_PARAMS")
    );
    let archived: Value = invoke_command_ok(
        &settings,
        "miniapp_set_archived",
        json!({"request":{"appId":enabled.record.app_id,"expectedGeneration":3,"archived":true}}),
    );
    assert_eq!(archived["record"]["archived"], true);
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(&view.nonce, "https://api.example.com/"),
    );
    assert_eq!(denied["code"], "INSTANCE_CLOSED");
}
