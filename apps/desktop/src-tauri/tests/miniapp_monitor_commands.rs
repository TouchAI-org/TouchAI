mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Listener, Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances, monitors},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_a_saved_monitor_when_reading_and_disabling_then_the_guest_cannot_control_it_and_revoked_views_lose_access(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .unwrap();
    let draft = drafts::save_draft(&data,&serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.monitor-test","name":"Monitor test","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["network:request","monitors:run"],"network":{"origins":["https://api.example.com"]},
        "contributes":{"entries":[{"id":"main","title":"Monitor test","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}},
        "parameters":{"schema":{"type":"object","properties":{"endpoint":{"type":"string"}},"required":["endpoint"],"additionalProperties":false}},"monitor":{"urlParameter":"endpoint","intervalSeconds":60}}]}},
        "files":{"index.html":"<!doctype html><body>Monitor</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["network:request".into(), "monitors:run".into()],
        },
    )
    .unwrap();
    let open = |endpoint: &str| {
        instances::open_instance(&data,&serde_json::from_value(json!({"appId":installed.record.app_id,"revisionId":installed.record.active_revision,"entryId":"main","mode":"standalone_tool","arguments":{"endpoint":endpoint}})).unwrap()).unwrap()
    };
    let subject = open("https://api.example.com/quote");
    monitors::toggle(&data, &subject, 0, true).unwrap();
    let runtime = app.app.state::<MiniappRuntime>();
    let mut active = runtime
        .monitors
        .start(&subject.app_id, &subject.instance_id)
        .unwrap()
        .unwrap();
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
    let request = json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":view.nonce,"method":"monitor.read","params":{}}});
    let read: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", request.clone());
    assert_eq!(read["value"]["enabled"], true);
    let listed: Value = invoke_command_ok(
        &settings,
        "miniapp_list_instances",
        json!({"appId":subject.app_id}),
    );
    assert_eq!(listed["instances"][0]["monitor"]["running"], true);
    let payload = json!({"appId":subject.app_id,"instanceId":subject.instance_id,"expectedGeneration":1,"enabled":false});
    assert_eq!(
        invoke_command_err(&app.main_webview, "miniapp_set_monitor", payload.clone()),
        json!("MINIAPP_CALLER_DENIED")
    );
    let stopped: Value = invoke_command_ok(&settings, "miniapp_set_monitor", payload.clone());
    assert_eq!(stopped["record"]["enabled"], false);
    assert_eq!(stopped["running"], false);
    tauri::async_runtime::block_on(active.cancelled());
    assert_eq!(
        invoke_command_err(&settings, "miniapp_set_monitor", payload),
        json!("GENERATION_CONFLICT")
    );
    let invalid = open("https://127.0.0.1/private");
    assert_eq!(
        invoke_command_err(
            &settings,
            "miniapp_set_monitor",
            json!({"appId":invalid.app_id,"instanceId":invalid.instance_id,"expectedGeneration":0,"enabled":true})
        ),
        json!("NETWORK_DENIED")
    );
    assert!(!monitors::read(&data, &invalid).unwrap().enabled);
    runtime.attachments.release_owner("main").unwrap();
    let revoked: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", request);
    assert_eq!(revoked["code"], "INSTANCE_CLOSED");

    // Exhaust the shared rate limit so the real scheduler has a deterministic
    // transport failure without DNS or a live service.
    for _ in 0..30 {
        runtime
            .attachments
            .admit_background_network(&subject.app_id)
            .unwrap();
    }
    let (send, receive) = std::sync::mpsc::channel();
    let listener = app.app.listen("miniapp-instance-changed", move |_| {
        let _ = send.send(());
    });
    let enabled: Value = invoke_command_ok(
        &settings,
        "miniapp_set_monitor",
        json!({"appId":subject.app_id,"instanceId":subject.instance_id,"expectedGeneration":2,"enabled":true}),
    );
    assert_eq!(enabled["running"], true);
    // One status change for enable, one for the completed attempt.
    receive
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    receive
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    let attempted = monitors::read(&data, &subject).unwrap();
    assert_eq!(attempted.last_error.as_deref(), Some("NETWORK_RATE_LIMIT"));
    assert!(attempted.last_attempt.is_some());
    assert_eq!(attempted.failures, 1);
    assert!(runtime
        .monitors
        .running(&subject.app_id, &subject.instance_id)
        .unwrap());
    assert!(!runtime
        .attachments
        .instance_running(&subject.app_id, &subject.instance_id)
        .unwrap());
    let off: Value = invoke_command_ok(
        &settings,
        "miniapp_set_monitor",
        json!({"appId":subject.app_id,"instanceId":subject.instance_id,"expectedGeneration":attempted.generation,"enabled":false}),
    );
    assert_eq!(off["running"], false);
    assert_eq!(off["record"]["lastAttempt"], json!(attempted.last_attempt));
    app.app.unlisten(listener);
}
