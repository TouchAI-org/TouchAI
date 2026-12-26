mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::miniapp_management::{self as management, drafts, instances};

#[test]
fn user_given_a_conversation_app_when_backing_up_and_restoring_then_native_preserves_reference_identity_across_sqlite_row_remapping(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::with_database_runtime()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.backup-test","name":"Backup test","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["storage:instance","conversation:result"],
            "contributes":{"entries":[{"id":"main","title":"Backup test","defaultMode":"conversation_app",
                "modes":{"conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}}}]}},
        "files":{"index.html":"<!doctype html><body>Backup test</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["storage:instance".into(), "conversation:result".into()],
        },
    )
    .unwrap();
    let query = |sql: &str, params: Value| -> Value {
        invoke_command_ok(
            &app.main_webview,
            "database_query",
            json!({"request":{"sql":sql,"params":params,"method":"all"}}),
        )
    };
    query("INSERT INTO sessions(id,session_id,title,model) VALUES(1,'backup-original','Original','test')", json!([]));
    let reference: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_create_conversation",
        json!({"sessionId":1,"request":{
            "appId":installed.record.app_id,"revisionId":installed.record.active_revision,"entryId":"main","mode":"conversation_app","invocationId":uuid::Uuid::new_v4().to_string()
        }}),
    );
    query(
        "INSERT INTO messages(id,session_id,role) VALUES(1,1,'assistant')",
        json!([]),
    );
    query("INSERT INTO message_parts(id,message_id,type,content,data,sort_order) VALUES(1,1,'miniapp','Backup test',?,0)", json!([reference.to_string()]));
    let subject = instances::get_instance(
        &data,
        &installed.record.app_id,
        reference["instanceId"].as_str().unwrap(),
    )
    .unwrap()
    .instance;
    instances::write_state(
        &data,
        &subject,
        instances::StateScope::Instance,
        0,
        json!({"retained":42}),
    )
    .unwrap();
    let published = instances::publish_result(
        &data,
        &subject,
        &instances::PublishResult {
            submission_id: uuid::Uuid::new_v4().to_string(),
            text: "Saved answer".into(),
        },
    )
    .unwrap();
    let bundle = root.path().join("complete.touchai");
    let external = WebviewWindowBuilder::new(
        &app.app,
        "external",
        WebviewUrl::External("https://example.com".parse().unwrap()),
    )
    .visible(false)
    .build()
    .unwrap();
    assert_eq!(
        invoke_command_err(
            &external,
            "miniapp_export_backup",
            json!({"targetPath":bundle})
        ),
        json!("MINIAPP_CALLER_DENIED")
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_export_backup",
        json!({"targetPath":bundle}),
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_export_backup",
            json!({"targetPath":bundle})
        ),
        json!("FILE_EXISTS")
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_import_backup",
            json!({"request":{"sourcePath":bundle,"mode":"chat_only"}})
        ),
        json!("BACKUP_CONFLICT")
    );
    // Both directories are owned by this isolated fixture; retain the original installation.
    std::fs::rename(data.join("miniapps"), root.path().join("original-miniapps")).unwrap();
    query("DELETE FROM sessions", json!([]));
    query(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(100,'local-other','Local','test')",
        json!([]),
    );
    query(
        "INSERT INTO messages(id,session_id,role) VALUES(100,100,'user')",
        json!([]),
    );
    query("INSERT INTO message_parts(id,message_id,type,content,sort_order) VALUES(100,100,'text','Local',0)", json!([]));
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_import_backup",
        json!({"request":{"sourcePath":bundle,"mode":"chat_only"}}),
    );
    let restored = management::list_installed(&data).unwrap();
    assert!(!restored.apps[0].record.enabled);
    assert!(restored.apps[0].record.grants.permissions.is_empty());
    let row = query("SELECT message_parts.id,data FROM message_parts JOIN messages ON messages.id=message_parts.message_id JOIN sessions ON sessions.id=messages.session_id WHERE sessions.session_id='backup-original' AND message_parts.type='miniapp'", json!([]));
    assert!(row["rows"][0]["id"].as_i64().unwrap() > 100);
    assert_eq!(
        serde_json::from_str::<Value>(row["rows"][0]["data"].as_str().unwrap()).unwrap(),
        reference
    );
    let recovered: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_list_results",
        json!({"partId":row["rows"][0]["id"]}),
    );
    assert_eq!(recovered["reference"], reference);
    assert_eq!(
        recovered["results"][0],
        serde_json::to_value(published.result).unwrap()
    );
    assert!(
        instances::get_instance(&data, &installed.record.app_id, &subject.instance_id)
            .unwrap()
            .preferences
            .paused
    );
    let before = query("SELECT count(*) AS total FROM sessions", json!([]));
    let damaged = root.path().join("damaged-database.touchai");
    let snapshot = management::backup::prepare_export(&data).unwrap();
    std::fs::write(snapshot.database_path(), b"not a sqlite database").unwrap();
    snapshot.finish(&damaged).unwrap();
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_import_backup",
            json!({"request":{"sourcePath":damaged,"mode":"chat_only"}})
        ),
        json!("BACKUP_DATABASE_FAILED")
    );
    assert_eq!(
        query("SELECT count(*) AS total FROM sessions", json!([])),
        before
    );
    assert!(
        !management::list_installed(&data).unwrap().apps[0]
            .record
            .enabled
    );
    let _: Value = invoke_command_ok(
        &app.main_webview,
        "miniapp_import_backup",
        json!({"request":{"sourcePath":bundle,"mode":"chat_only"}}),
    );
    assert_eq!(
        query("SELECT count(*) AS total FROM sessions", json!([])),
        before
    );
}
