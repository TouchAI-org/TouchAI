mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::instances, MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_the_main_host_when_authoring_and_inserting_then_native_uses_the_saved_app_and_database_conversation_identity(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let app = build_test_app(TestAppOptions::with_database_runtime()).unwrap();
    let draft: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_save_draft",
        json!({"request":{
            "manifest":{"manifestVersion":1,"id":"local.command-test","name":"Command test","version":"1.0.0","hostApi":"^1.0.0",
                "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["conversation:result"],
                "contributes":{"entries":[{"id":"main","title":"Command test","defaultMode":"conversation_app",
                    "modes":{"conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}}}]}},
            "files":{"index.html":"<!doctype html><body>Example</body>"}
        }}),
    );
    let installed: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_publish_draft",
        json!({"draftId":draft["draftId"],"digest":draft["package"]["digest"]}),
    );
    assert_eq!(installed["record"]["appId"], draft["appId"]);
    assert_eq!(installed["record"]["enabled"], false);
    // Fixture precondition: the user has approved result publication.
    let activation = root
        .path()
        .join("data/miniapps")
        .join(installed["record"]["appId"].as_str().unwrap())
        .join("app.json");
    let mut record = installed["record"].clone();
    record["enabled"] = json!(true);
    record["grants"]["permissions"] = json!(["conversation:result"]);
    std::fs::write(activation, serde_json::to_vec(&record).unwrap()).unwrap();
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO sessions (id,session_id,title,model) VALUES (1,'stable-original','Original','test'), (2,'stable-other','Other','test')","method":"run"
        }}),
    );
    let request = json!({"appId":installed["record"]["appId"],"revisionId":installed["record"]["activeRevision"],"entryId":"main","mode":"conversation_app",
        "arguments":{},"fixedBindings":{},"conversationId":"forged-input","invocationId":"0c1d9734-594b-41f3-9a86-bfc20af7bf6a"});
    let reference: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_create_conversation",
        json!({"sessionId":1,"request":request}),
    );
    assert_eq!(reference["conversationId"], "stable-original");
    let retry: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_create_conversation",
        json!({"sessionId":1,"request":request}),
    );
    assert_eq!(retry, reference);
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_create_conversation",
            json!({"sessionId":99,"request":request})
        ),
        json!("CONVERSATION_REQUIRED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO messages (id,session_id,role) VALUES (1,2,'assistant')","method":"run"
        }}),
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{
            "sql":"INSERT INTO message_parts (id,message_id,type,content,data,sort_order) VALUES (1,1,'miniapp','Example',?,0)",
            "params":[serde_json::to_string(&reference).unwrap()],"method":"run"
        }}),
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_attach_conversation",
            json!({"partId":1,"theme":{}})
        ),
        json!("CONVERSATION_REQUIRED")
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_list_results",
            json!({"partId":1})
        ),
        json!("CONVERSATION_REQUIRED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":{"sql":"UPDATE messages SET session_id=1 WHERE id=1","method":"run"}}),
    );
    let subject = instances::get_instance(
        &root.path().join("data"),
        record["appId"].as_str().unwrap(),
        reference["instanceId"].as_str().unwrap(),
    )
    .unwrap()
    .instance;
    let runtime = app.app.state::<MiniappRuntime>();
    let epoch = runtime.attachments.begin_owner("main").unwrap();
    runtime.attachments.ready_owner("main", epoch).unwrap();
    let view = runtime
        .attachments
        .attach_owned(
            "main",
            epoch,
            subject.clone(),
            instances::prepare_instance(&root.path().join("data"), &subject).unwrap(),
            json!({}),
        )
        .unwrap();
    let submission = uuid::Uuid::new_v4().to_string();
    let publication = json!({"request":{"channel":"touchai-miniapp","type":"request","nonce":view.nonce,"id":uuid::Uuid::new_v4().to_string(),"method":"conversation.publish","params":{"submissionId":submission,"text":"Accepted native output"}}});
    let accepted: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", publication.clone());
    assert_eq!(accepted["ok"], true);
    assert_eq!(accepted["value"]["reference"], reference);
    let recovered: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_list_results",
        json!({"partId":1}),
    );
    assert_eq!(recovered["results"], json!([accepted["value"]["result"]]));
    let retry: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", publication.clone());
    assert_eq!(retry["value"], accepted["value"]);
    let listed: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_list_instances",
        json!({"appId":record["appId"]}),
    );
    assert_eq!(
        listed["instances"][0]["instance"]["instanceId"],
        reference["instanceId"]
    );
    assert_eq!(listed["instances"][0]["preferences"]["generation"], 0);
    let mut preferences = json!({"appId":record["appId"],"instanceId":reference["instanceId"],"expectedGeneration":0,
        "paused":true,"restore":false,"pinned":false,"placement":null});
    let paused: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_update_instance",
        json!({"request":preferences}),
    );
    assert_eq!(paused["paused"], true);
    assert_eq!(paused["generation"], 1);
    let denied: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", publication);
    assert_eq!(denied["code"], "INSTANCE_CLOSED");
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_update_instance",
            json!({"request":preferences})
        ),
        json!("GENERATION_CONFLICT")
    );
    preferences["expectedGeneration"] = json!(1);
    preferences["restore"] = json!(true);
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_update_instance",
            json!({"request":preferences})
        ),
        json!("INVALID_PARAMS")
    );
    preferences["restore"] = json!(false);
    preferences["paused"] = json!(false);
    let resumed: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_update_instance",
        json!({"request":preferences}),
    );
    assert_eq!(resumed["generation"], 2);
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_reopen_window",
            json!({"appId":record["appId"],"instanceId":reference["instanceId"],"theme":{}})
        ),
        json!("CONVERSATION_REQUIRED")
    );
    let restored: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_restore_windows",
        json!({"theme":{}}),
    );
    assert_eq!(restored["instances"], json!([]));
}

#[test]
fn user_given_an_external_document_when_requesting_authoring_then_no_source_or_publication_authority_is_exposed(
) {
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let remote = WebviewWindowBuilder::new(
        &app.app,
        "settings",
        WebviewUrl::External("https://example.com".parse().unwrap()),
    )
    .visible(false)
    .build()
    .unwrap();
    for (command, payload) in [
        ("miniapp_list_drafts", json!({})),
        ("miniapp_list_results", json!({"partId":1})),
        (
            "miniapp_read_draft",
            json!({"draftId":"0c1d9734-594b-41f3-9a86-bfc20af7bf6a"}),
        ),
        (
            "miniapp_save_draft",
            json!({"request":{"manifest":{},"files":{}}}),
        ),
        (
            "miniapp_publish_draft",
            json!({"draftId":"0c1d9734-594b-41f3-9a86-bfc20af7bf6a","digest":"x"}),
        ),
        (
            "miniapp_list_instances",
            json!({"appId":"0c1d9734-594b-41f3-9a86-bfc20af7bf6a"}),
        ),
        (
            "miniapp_update_instance",
            json!({"request":{"appId":"x","instanceId":"y","expectedGeneration":0,"paused":true,"restore":false,"pinned":false,"placement":null}}),
        ),
        (
            "miniapp_reopen_window",
            json!({"appId":"x","instanceId":"y","theme":{}}),
        ),
        (
            "miniapp_save_placement",
            json!({"appId":"x","instanceId":"y","expectedGeneration":0}),
        ),
        ("miniapp_restore_windows", json!({"theme":{}})),
        ("miniapp_update_theme", json!({"theme":{}})),
        (
            "miniapp_rename_app",
            json!({"request":{"appId":"x","expectedGeneration":1,"displayName":"Named"}}),
        ),
        (
            "miniapp_export_package",
            json!({"request":{"appId":"x","expectedGeneration":1}}),
        ),
    ] {
        assert_eq!(
            invoke_command_err(&remote, command, payload),
            json!("MINIAPP_CALLER_DENIED")
        );
    }
}
