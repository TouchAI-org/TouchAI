mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Listener, Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_a_configurable_extension_when_saving_then_only_settings_can_write_and_granted_current_views_receive_values(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.configuration-test","name":"Configurable extension","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["configuration:read"],
            "extensions":{"org.example.catalog":{"category":"test","permissions":["files:read"]}},
            "contributes":{"entries":[{"id":"main","title":"Configurable extension","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}],
                "settings":{"schema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1}},"required":["limit"],"additionalProperties":false},"defaults":{"limit":10}}}},
        "files":{"index.html":"<!doctype html><body>Configurable extension</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["configuration:read".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(
        &data,
        &serde_json::from_value(json!({
            "appId":installed.record.app_id,"revisionId":installed.record.active_revision,
            "entryId":"main","mode":"standalone_tool","arguments":{},"fixedBindings":{}
        }))
        .unwrap(),
    )
    .unwrap();
    let runtime = app.app.state::<MiniappRuntime>();
    let epoch = runtime.attachments.begin_owner("main").unwrap();
    runtime.attachments.ready_owner("main", epoch).unwrap();
    let view = runtime
        .attachments
        .attach_owned(
            "main",
            epoch,
            subject.clone(),
            instances::prepare_instance(&data, &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let initial: Value = invoke_command_ok(
        &settings,
        "miniapp_read_configuration",
        json!({"appId":subject.app_id,"revisionId":subject.revision_id}),
    );
    assert_eq!(initial["value"], json!({"limit":10}));
    let save = json!({"request":{"appId":subject.app_id,"revisionId":subject.revision_id,
        "schemaDigest":initial["schemaDigest"],"expectedGeneration":0,"overrides":{"limit":25}}});
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_save_configuration",
            save.clone()
        ),
        json!("MINIAPP_CALLER_DENIED")
    );
    let (send, receive) = std::sync::mpsc::channel();
    let listener = app
        .main_webview
        .listen("miniapp-configuration-changed", move |event| {
            send.send(event.payload().to_string()).unwrap();
        });
    let saved: Value = invoke_command_ok(&settings, "miniapp_save_configuration", save.clone());
    assert_eq!(saved["value"], json!({"limit":25}));
    let changed: Value = serde_json::from_str(
        &receive
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        changed,
        json!({"nonce":view.nonce,"schemaDigest":initial["schemaDigest"],"generation":1})
    );
    assert_eq!(
        invoke_command_err(&settings, "miniapp_save_configuration", save),
        json!("GENERATION_CONFLICT")
    );
    let rpc = |method: &str, params: Value, nonce: &str| json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":nonce,"method":method,"params":params}});
    let read: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc("configuration.read", json!({}), &view.nonce),
    );
    assert_eq!(
        read["value"],
        json!({"generation":1,"schemaDigest":initial["schemaDigest"],"value":{"limit":25}})
    );
    for (method, params, expected) in [
        (
            "configuration.read",
            json!({"appId":uuid::Uuid::new_v4().to_string()}),
            "INVALID_PARAMS",
        ),
        ("configuration.save", json!({}), "METHOD_UNAVAILABLE"),
        ("files.select", json!({}), "PERMISSION_DENIED"),
    ] {
        let result: Value = invoke_command_ok(
            &app.main_webview,
            "miniapp_rpc",
            rpc(method, params, &view.nonce),
        );
        assert_eq!(result["code"], expected);
    }
    let forged: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc(
            "configuration.read",
            json!({}),
            &uuid::Uuid::new_v4().to_string(),
        ),
    );
    assert_eq!(forged["code"], "INSTANCE_CLOSED");
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: subject.app_id,
            expected_generation: 2,
            enabled: false,
            permissions: vec![],
        },
    )
    .unwrap();
    let revoked: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        rpc("configuration.read", json!({}), &view.nonce),
    );
    assert_eq!(revoked["code"], "APP_DISABLED");
    runtime.attachments.release_owner("main").unwrap();
    app.app.unlisten(listener);
}
