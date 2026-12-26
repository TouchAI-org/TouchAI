mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Listener, Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_an_approved_request_from_a_separate_window_when_the_task_host_closes_then_cancels_without_closing_the_source(
) {
    let runtime = MiniappRuntime::default();
    let epoch = runtime.attachments.begin_owner("miniapp-source").unwrap();
    runtime
        .attachments
        .ready_owner("miniapp-source", epoch)
        .unwrap();
    let subject: instances::InstanceRecord = serde_json::from_value(json!({
        "formatVersion":1,"generation":1,"instanceId":uuid::Uuid::new_v4().to_string(),
        "appId":uuid::Uuid::new_v4().to_string(),"revisionId":format!("sha256:{}","a".repeat(64)),
        "entryId":"main","mode":"standalone_tool","parameters":{},"fixedBindings":{},
        "conversationId":null,"invocationId":null,"schemaVersion":1,"restore":false
    }))
    .unwrap();
    let now = std::time::Instant::now();
    let (id, mut result) = runtime
        .ai
        .begin(
            "miniapp-source",
            "nonce",
            "request",
            subject.clone(),
            "Test".into(),
            "Explain".into(),
            now,
        )
        .unwrap();
    assert_eq!(runtime.ai.claim(now).unwrap().unwrap().id, id);
    runtime.ai.approve(&id, now).unwrap();
    runtime.release_owner("settings").unwrap();
    assert!(result.try_recv().is_err());
    runtime.release_owner("main").unwrap();
    assert_eq!(result.try_recv().unwrap(), Err("AI_CANCELLED"));
    assert_eq!(
        runtime.attachments.owner_epoch("miniapp-source").unwrap(),
        epoch
    );
    assert!(runtime.ai.claim(now).unwrap().is_none());
    assert!(runtime
        .ai
        .begin(
            "miniapp-source",
            "nonce",
            "next",
            subject,
            "Test".into(),
            "Next request".into(),
            now
        )
        .is_ok());
}

#[test]
fn user_given_an_authorized_ai_app_when_the_host_approves_then_only_the_main_renderer_can_deliver_the_answer_and_revocation_cancels_work(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.ai-test","name":"AI test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["ai:request"],
            "contributes":{"entries":[{"id":"main","title":"AI test","defaultMode":"standalone_tool",
                "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>AI test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["ai:request".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(&data, &serde_json::from_value(json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
    let runtime = app.app.state::<MiniappRuntime>().inner().clone();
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
    let preview = runtime
        .attachments
        .attach_preview_owned(
            "main",
            epoch,
            subject.clone(),
            instances::prepare_instance(&data, &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let rpc = |nonce: &str, method: &str, params: Value| json!({"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":nonce,"method":method,"params":params});
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        json!({"request":rpc(&preview.nonce,"ai.request",json!({"prompt":"No preview authority"}))}),
    );
    assert_eq!(denied["code"], "PERMISSION_DENIED");
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        json!({"request":rpc(&view.nonce,"ai.request",json!({"prompt":"No target override","sessionId":7}))}),
    );
    assert_eq!(denied["code"], "INVALID_PARAMS");
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .unwrap();
    for (command, payload) in [
        ("miniapp_claim_ai", json!({})),
        ("miniapp_ai_active", json!({"id":"unknown"})),
        ("miniapp_approve_ai", json!({"id":"unknown"})),
        (
            "miniapp_complete_ai",
            json!({"id":"unknown","result":{"kind":"answer","text":"forged"}}),
        ),
    ] {
        assert_eq!(
            invoke_command_err(&settings, command, payload),
            json!("MINIAPP_CALLER_DENIED")
        );
    }

    let (send, receive) = std::sync::mpsc::channel();
    let event = app.main_webview.listen("miniapp-ai-requested", move |_| {
        send.send(()).unwrap();
    });
    let start = |request: Value| {
        let runtime = runtime.clone();
        let handle = app.app.handle().clone();
        tauri::async_runtime::spawn(async move {
            runtime
                .dispatch(
                    &handle,
                    "main".into(),
                    serde_json::from_value(request).unwrap(),
                )
                .await
        })
    };
    let pending = start(rpc(&view.nonce, "ai.request", json!({"prompt":"Explain"})));
    receive
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let claimed: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_ai", json!({}));
    assert_eq!(claimed["appName"], "AI test");
    assert_eq!(claimed["prompt"], "Explain");
    let repeated: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_ai", json!({}));
    assert_eq!(repeated, Value::Null);
    let id = &claimed["id"];
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_complete_ai",
            json!({"id":id,"result":{"kind":"answer","text":"early"}})
        ),
        json!("AI_NOT_APPROVED")
    );
    let _: Value = invoke_command_ok(&app.main_webview, "miniapp_approve_ai", json!({"id":id}));
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_complete_ai",
        json!({"id":id,"result":{"kind":"answer","text":"Final answer"}}),
    );
    assert_eq!(
        tauri::async_runtime::block_on(pending).unwrap().unwrap(),
        json!({"text":"Final answer"})
    );

    let pending = start(rpc(
        &view.nonce,
        "ai.request",
        json!({"prompt":"Second request"}),
    ));
    receive
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let claimed: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_ai", json!({}));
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
    let active: bool = invoke_command_ok(
        &app.main_webview,
        "miniapp_ai_active",
        json!({"id":claimed["id"]}),
    );
    assert!(!active);
    assert_eq!(
        tauri::async_runtime::block_on(pending)
            .unwrap()
            .unwrap_err(),
        "AI_CANCELLED"
    );
    app.main_webview.unlisten(event);
}
