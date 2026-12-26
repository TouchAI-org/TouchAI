mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Listener, Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_a_registered_surface_when_reviewing_then_native_binds_the_source_and_only_acknowledges_a_committed_conversation(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::with_database_runtime()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.surface-test","name":"Surface test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["surface:open"],
            "contributes":{"entries":[{"id":"main","title":"Surface test","defaultMode":"standalone_tool",
                "parameters":{"schema":{"type":"object","properties":{"currency":{"type":"string"}},"additionalProperties":false}},
                "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"},
                         "conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}}}]}},
        "files":{"index.html":"<!doctype html><body>Surface test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["surface:open".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(
        &data,
        &serde_json::from_value(json!({"appId":enabled.record.app_id,
        "revisionId":enabled.record.active_revision,"entryId":"main","mode":"standalone_tool",
        "fixedBindings":{"currency":"CNY"}}))
        .unwrap(),
    )
    .unwrap();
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
    let rpc = |nonce: &str, method: &str, params: Value| {
        json!({"channel":"touchai-miniapp","type":"request",
        "id":uuid::Uuid::new_v4().to_string(),"nonce":nonce,"method":method,"params":params})
    };
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        json!({"request":rpc(&view.nonce,"surface.open",
        json!({"entryId":"main","mode":"conversation_app","sessionId":7}))}),
    );
    assert_eq!(denied["code"], "INVALID_PARAMS");
    let denied: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_rpc",
        json!({"request":rpc(&view.nonce,"surface.open",
        json!({"entryId":"main","mode":"desktop_widget"}))}),
    );
    assert_eq!(denied["code"], "MODE_UNSUPPORTED");
    let settings = WebviewWindowBuilder::new(&app.app, "settings", WebviewUrl::default())
        .visible(false)
        .build()
        .unwrap();
    for (command, payload) in [
        ("miniapp_claim_surface", json!({})),
        ("miniapp_surface_active", json!({"id":"unknown"})),
        (
            "miniapp_launch_surface",
            json!({"id":"unknown","selection":null,"theme":{}}),
        ),
        (
            "miniapp_complete_surface",
            json!({"id":"unknown","result":{"kind":"cancelled"}}),
        ),
    ] {
        assert_eq!(
            invoke_command_err(&settings, command, payload),
            json!("MINIAPP_CALLER_DENIED")
        );
    }
    let (send, receive) = std::sync::mpsc::channel();
    let event = app
        .main_webview
        .listen("miniapp-surface-requested", move |_| {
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
    let pending = start(rpc(
        &view.nonce,
        "surface.open",
        json!({"entryId":"main","mode":"conversation_app",
        "fixedBindings":{"currency":"USD"}}),
    ));
    receive
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let job: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_surface", json!({}));
    assert_eq!(job["target"]["appId"], subject.app_id);
    assert_eq!(job["request"]["fixedBindings"], json!({"currency":"USD"}));
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_complete_surface",
            json!({"id":job["id"],"result":{"kind":"conversation","partId":1}})
        ),
        json!("SURFACE_NOT_COMMITTED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_complete_surface",
        json!({"id":job["id"],"result":{"kind":"cancelled"}}),
    );
    assert_eq!(
        tauri::async_runtime::block_on(pending).unwrap(),
        Err("SURFACE_CANCELLED")
    );
    assert_eq!(
        instances::list_instances(&data, &subject.app_id)
            .unwrap()
            .instances
            .len(),
        1
    );
    let pending = start(rpc(
        &view.nonce,
        "surface.open",
        json!({"entryId":"main","mode":"conversation_app"}),
    ));
    receive
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let job: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_surface", json!({}));
    runtime.attachments.release("main", &view.nonce).unwrap();
    let active: bool = invoke_command_ok(
        &app.main_webview,
        "miniapp_surface_active",
        json!({"id":job["id"]}),
    );
    assert!(!active);
    assert_eq!(
        tauri::async_runtime::block_on(pending).unwrap(),
        Err("SURFACE_CANCELLED")
    );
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
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO sessions(id,session_id,title,model) VALUES(1,'selected','Selected','test'),(2,'other','Other','test')","method":"run"
        }}),
    );
    let pending = start(rpc(
        &view.nonce,
        "surface.open",
        json!({"entryId":"main","mode":"conversation_app"}),
    ));
    receive
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let job: Value = invoke_command_ok(&app.main_webview, "miniapp_claim_surface", json!({}));
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_launch_surface",
            json!({"id":job["id"],"theme":{},
        "selection":{"sessionId":1,"arguments":{"currency":"USD"},"fixedBindings":{"currency":"CNY"}}})
        ),
        json!("FIXED_PARAM")
    );
    let selection = json!({"sessionId":1,"arguments":{},"fixedBindings":{"currency":"USD"}});
    let prepared: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_launch_surface",
        json!({"id":job["id"],"theme":{},"selection":selection}),
    );
    let reference = &prepared["reference"];
    assert_eq!(reference["conversationId"], "selected");
    assert_eq!(reference["invocationId"], job["id"]);
    assert_eq!(reference["parameters"], json!({"currency":"USD"}));
    assert_eq!(subject.parameters, json!({"currency":"CNY"}));
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_launch_surface",
            json!({"id":job["id"],"theme":{},"selection":selection})
        ),
        json!("SURFACE_NOT_COMMITTED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO messages(id,session_id,role) VALUES(1,2,'assistant')","method":"run"
        }}),
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO message_parts(id,message_id,type,content,data,sort_order) VALUES(1,1,'miniapp','Surface',?,0)","params":[serde_json::to_string(reference).unwrap()],"method":"run"
        }}),
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_complete_surface",
            json!({"id":job["id"],"result":{"kind":"conversation","partId":1}})
        ),
        json!("CONVERSATION_REQUIRED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"UPDATE messages SET session_id=1 WHERE id=1","method":"run"
        }}),
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_complete_surface",
        json!({"id":job["id"],"result":{"kind":"conversation","partId":1}}),
    );
    assert_eq!(
        tauri::async_runtime::block_on(pending).unwrap().unwrap(),
        json!({"opened":true,"mode":"conversation_app"})
    );
    assert_eq!(
        instances::list_instances(&data, &subject.app_id)
            .unwrap()
            .instances
            .len(),
        2
    );
    app.main_webview.unlisten(event);
}
