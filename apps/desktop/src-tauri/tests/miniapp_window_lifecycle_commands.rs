// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

mod common;

use common::{build_test_app, TestAppOptions};
use serde_json::json;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use touchai_lib::testing::{
    miniapp_management::{self as management, drafts, instances},
    reopen_miniapp_window_for_tests, MiniappRuntimeForTests as MiniappRuntime,
};

#[test]
fn user_given_a_background_placement_save_when_resizing_or_checking_startup_restore_then_waits_without_losing_instance_state_or_opt_in_rules(
) {
    let root = tempfile::TempDir::new().unwrap();
    std::env::set_var("TOUCHAI_APP_ROOT", root.path());
    let data = root.path().join("data");
    let app = build_test_app(TestAppOptions::default()).unwrap();
    let draft = drafts::save_draft(&data, &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.window-lifecycle","name":"Lifecycle","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"contributes":{"entries":[{"id":"main","title":"Lifecycle","defaultMode":"desktop_widget","modes":{"desktop_widget":{"entry":"index.html","sizePresets":["square-small","square-medium"],"instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>Lifecycle</body>"}
    })).unwrap()).unwrap();
    let installed = drafts::publish_draft(&data, &draft.draft_id, &draft.package.digest).unwrap();
    let enabled = management::set_enabled(
        &data,
        &management::EnableRequest {
            app_id: installed.record.app_id,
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
    WebviewWindowBuilder::new(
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

    tauri::async_runtime::block_on(async {
        let background = runtime.lifecycle.clone().acquire_owned().await.unwrap();
        let ((), resized) = tokio::join!(biased;
            async { tokio::task::yield_now().await; drop(background); },
            runtime.resize_widget(app.app.handle(), &subject.app_id, &subject.instance_id, serde_json::from_value(json!("square-medium")).unwrap())
        );
        assert_eq!(resized.unwrap().placement.unwrap().width, 320);
        let background = runtime.lifecycle.clone().acquire_owned().await.unwrap();
        let ((), restored) = tokio::join!(biased;
            async { tokio::task::yield_now().await; drop(background); },
            reopen_miniapp_window_for_tests(app.main_webview.as_ref(), subject.app_id.clone(), subject.instance_id.clone(), json!({}), false, "en-US")
        );
        assert_eq!(restored, Err("INSTANCE_CLOSED"));
        let background = runtime.lifecycle.clone().acquire_owned().await.unwrap();
        let mut waiting = (0..8)
            .map(|_| {
                Box::pin(runtime.resize_widget(
                    app.app.handle(),
                    &subject.app_id,
                    &subject.instance_id,
                    serde_json::from_value(json!("square-medium")).unwrap(),
                ))
            })
            .collect::<Vec<_>>();
        for operation in &mut waiting {
            assert!(futures::poll!(operation.as_mut()).is_pending());
        }
        assert_eq!(
            runtime
                .resize_widget(
                    app.app.handle(),
                    &subject.app_id,
                    &subject.instance_id,
                    serde_json::from_value(json!("square-small")).unwrap()
                )
                .await,
            Err("MINIAPP_BUSY")
        );
        drop(waiting);
        drop(background);
        assert!(runtime
            .resize_widget(
                app.app.handle(),
                &subject.app_id,
                &subject.instance_id,
                serde_json::from_value(json!("square-medium")).unwrap()
            )
            .await
            .is_ok());
    });
    let saved = instances::get_instance(&data, &subject.app_id, &subject.instance_id).unwrap();
    assert_eq!(saved.instance, subject);
    assert!(!saved.preferences.restore);
    assert_eq!(saved.preferences.placement.unwrap().width, 320);
}
