mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::{json, Value};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    MiniappFileSnapshotForTests as FileSnapshot, MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_selected_cached_files_when_opening_a_conversation_app_then_native_validates_bytes_and_only_its_document_receives_fresh_handles(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::with_database_runtime()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.selected-file","name":"Selected file","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["files:read"],
        "contributes":{"entries":[{"id":"main","title":"Selected file","defaultMode":"conversation_app","modes":{"conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}}}],"search":[{"id":"open","entryId":"main","mode":"conversation_app","keywords":[],"accepts":["file"]}]}},
        "files":{"index.html":"<!doctype html><body>Files</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions: vec!["files:read".into()],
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
    query("INSERT INTO sessions(id,session_id,title,model) VALUES(1,'input-conversation','Input','test')", json!([]));
    let original = FileSnapshot {
        name: "report.txt".into(),
        bytes: std::sync::Arc::from(&b"selected content"[..]),
    };
    let hash = original.hash();
    let cache = root.path().join("cache/attachments/files").join(&hash[..3]);
    std::fs::create_dir_all(&cache).unwrap();
    let cache = cache.join(&hash);
    std::fs::write(&cache, b"changed content").unwrap();
    query("INSERT INTO attachments(id,hash,type,original_name,origin_path,size) VALUES(1,?,'file','report.txt','private-source',16)", json!([hash]));
    let request = json!({"sessionId":1,"request":{"appId":installed.record.app_id,"revisionId":installed.record.active_revision,"entryId":"main","mode":"conversation_app","invocationId":uuid::Uuid::new_v4().to_string(),"contributionId":"open","input":{"files":[{"id":"selected","name":"report.txt","kind":"file"}]}},"selectedFiles":[{"id":"selected","attachmentId":1,"hash":hash}]});
    let external = WebviewWindowBuilder::new(
        &app.app,
        "external",
        WebviewUrl::External("https://example.com".parse().unwrap()),
    )
    .visible(false)
    .build()
    .unwrap();
    assert_eq!(
        invoke_command_err(&external, "miniapp_create_conversation", request.clone()),
        json!("MINIAPP_CALLER_DENIED")
    );
    assert_eq!(
        invoke_command_err(
            &app.main_webview,
            "miniapp_create_conversation",
            request.clone()
        ),
        json!("FILE_CHANGED")
    );
    assert!(instances::list_instances(&data, &installed.record.app_id)
        .unwrap()
        .instances
        .is_empty());
    std::fs::write(&cache, &original.bytes).unwrap();
    let reference: Value =
        invoke_command_ok(&app.main_webview, "miniapp_create_conversation", request);
    std::fs::write(&cache, b"later cache mutation").unwrap();
    let subject = instances::get_instance(
        &data,
        &installed.record.app_id,
        reference["instanceId"].as_str().unwrap(),
    )
    .unwrap()
    .instance;
    let runtime = app.app.state::<MiniappRuntime>();
    let epoch = runtime.attachments.begin_owner("main").unwrap();
    runtime.attachments.ready_owner("main", epoch).unwrap();
    let mut previous: Option<String> = None;
    for _ in 0..2 {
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
        let asset = runtime.attachments.asset("main", &view.url).unwrap();
        let html = std::str::from_utf8(&asset.body).unwrap();
        let encoded = html
            .split("data-miniapp-bootstrap=\"")
            .nth(1)
            .unwrap()
            .split('"')
            .next()
            .unwrap();
        let configuration: Value = serde_json::from_str(
            &encoded
                .replace("&quot;", "\"")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">"),
        )
        .unwrap();
        let handle = configuration["input"]["files"][0]["handle"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(configuration["input"]["files"][0]["name"], "report.txt");
        assert!(configuration.to_string().find("private-source").is_none());
        let rpc = |handle: &str| json!({"request":{"channel":"touchai-miniapp","type":"request","id":uuid::Uuid::new_v4().to_string(),"nonce":view.nonce,"method":"files.read","params":{"handle":handle}}});
        if let Some(old) = &previous {
            assert_ne!(&handle, old);
            let denied: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", rpc(old));
            assert_eq!(denied["code"], "FILE_UNAVAILABLE");
        }
        let result: Value = invoke_command_ok(&app.main_webview, "miniapp_rpc", rpc(&handle));
        assert_eq!(result["value"]["data"], "c2VsZWN0ZWQgY29udGVudA==");
        previous = Some(handle);
        runtime.attachments.release("main", &view.nonce).unwrap();
    }
}
