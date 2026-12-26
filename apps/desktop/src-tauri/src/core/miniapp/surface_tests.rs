use super::{
    management::{self, drafts, instances},
    surfaces::*,
    *,
};
use serde_json::json;

fn fixture() -> (tempfile::TempDir, instances::InstanceRecord) {
    fixture_with_permission(true)
}
fn fixture_with_permission(surface: bool) -> (tempfile::TempDir, instances::InstanceRecord) {
    let root = tempfile::TempDir::new().unwrap();
    let permissions: Vec<String> = if surface {
        vec!["surface:open".into(), "storage:instance".into()]
    } else {
        vec!["storage:instance".into()]
    };
    let draft = drafts::save_draft(root.path(), &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.surface","name":"Surface","version":"1.0.0","hostApi":"^1.0.0",
        "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":permissions,
        "contributes":{"entries":[{"id":"main","title":"Surface","defaultMode":"standalone_tool",
        "parameters":{"schema":{"type":"object","properties":{"currency":{"type":"string"}},"additionalProperties":false}},
        "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"},"desktop_widget":{"entry":"index.html","sizePresets":["square-small"],"instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><p>Surface</p>"}
    })).unwrap()).unwrap();
    let app = drafts::publish_draft(root.path(), &draft.draft_id, &draft.package.digest).unwrap();
    management::set_enabled(
        root.path(),
        &management::EnableRequest {
            app_id: app.record.app_id.clone(),
            expected_generation: 1,
            enabled: true,
            permissions,
        },
    )
    .unwrap();
    let subject = instances::open_instance(root.path(), &serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"standalone_tool","fixedBindings":{"currency":"CNY"}})).unwrap()).unwrap();
    (root, subject)
}
fn request() -> SurfaceRequest {
    serde_json::from_value(
        json!({"entryId":"main","mode":"desktop_widget","arguments":{"currency":"USD"}}),
    )
    .unwrap()
}

#[test]
fn user_given_an_old_revision_or_revoked_grant_when_requesting_another_surface_then_no_new_instance_is_authorized(
) {
    let (root, source) = fixture();
    let edited = drafts::edit_app(root.path(), &source.app_id, 2).unwrap();
    let mut manifest = edited.package.manifest.clone();
    manifest["version"] = json!("1.1.0");
    let saved = drafts::save_draft(
        root.path(),
        &drafts::SaveDraftRequest {
            draft_id: Some(edited.draft_id),
            expected_digest: Some(edited.package.digest),
            manifest,
            files: BTreeMap::new(),
        },
    )
    .unwrap();
    let updated =
        drafts::publish_draft(root.path(), &saved.draft_id, &saved.package.digest).unwrap();
    management::set_enabled(
        root.path(),
        &management::EnableRequest {
            app_id: source.app_id.clone(),
            expected_generation: updated.record.generation,
            enabled: true,
            permissions: vec!["surface:open".into(), "storage:instance".into()],
        },
    )
    .unwrap();
    assert_eq!(
        instances::prepare_surface_open(root.path(), &source, &request()).unwrap_err(),
        "STALE_RESULT"
    );
    assert_eq!(
        instances::list_instances(root.path(), &source.app_id)
            .unwrap()
            .instances
            .len(),
        1
    );

    let (root, source) = fixture();
    management::set_enabled(
        root.path(),
        &management::EnableRequest {
            app_id: source.app_id.clone(),
            expected_generation: 2,
            enabled: false,
            permissions: vec![],
        },
    )
    .unwrap();
    assert_eq!(
        instances::prepare_surface_open(root.path(), &source, &request()).unwrap_err(),
        "APP_DISABLED"
    );
    let (root, source) = fixture_with_permission(false);
    assert_eq!(
        instances::prepare_surface_open(root.path(), &source, &request()).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        instances::list_instances(root.path(), &source.app_id)
            .unwrap()
            .instances
            .len(),
        1
    );
}

#[test]
fn user_given_saved_source_state_when_opening_another_surface_then_explicit_parameters_create_a_new_independent_instance(
) {
    let (root, source) = fixture();
    instances::write_state(
        root.path(),
        &source,
        instances::StateScope::Instance,
        0,
        json!({"private":42}),
    )
    .unwrap();
    let target = instances::prepare_surface_open(root.path(), &source, &request()).unwrap();
    let one = instances::open_instance(root.path(), &target).unwrap();
    let two = instances::open_instance(root.path(), &target).unwrap();
    assert_ne!(one.instance_id, two.instance_id);
    assert_ne!(one.instance_id, source.instance_id);
    assert_eq!(one.parameters, json!({"currency":"USD"}));
    assert_eq!(one.fixed_bindings, json!({}));
    assert!(one.input.is_none() && one.conversation_id.is_none() && !one.restore);
    assert_eq!(
        instances::read_state(root.path(), &one, instances::StateScope::Instance)
            .unwrap()
            .value,
        Value::Null
    );
    assert_eq!(
        instances::read_state(root.path(), &source, instances::StateScope::Instance)
            .unwrap()
            .value,
        json!({"private":42})
    );
    let mut wrong = request();
    wrong.fixed_bindings = json!({"currency":"CNY"});
    assert_eq!(
        instances::prepare_surface_open(root.path(), &source, &wrong).unwrap_err(),
        "FIXED_PARAM"
    );
    instances::update_preferences(
        root.path(),
        &instances::PreferenceRequest {
            app_id: source.app_id.clone(),
            instance_id: source.instance_id.clone(),
            expected_generation: 0,
            paused: true,
            pinned: false,
            restore: false,
            placement: None,
        },
    )
    .unwrap();
    assert_eq!(
        instances::prepare_surface_open(root.path(), &source, &request()).unwrap_err(),
        "INSTANCE_PAUSED"
    );
}

#[test]
fn user_given_a_pending_surface_when_claiming_and_committing_then_capacity_is_bounded_and_completion_is_delivered_once(
) {
    let (_root, subject) = fixture();
    let broker = SurfaceBroker::default();
    let now = Instant::now();
    let (id, mut result) = broker
        .begin("main", "nonce", "rpc", subject.clone(), request(), now)
        .unwrap();
    assert!(matches!(
        broker.begin("other", "other", "two", subject.clone(), request(), now),
        Err("SURFACE_BUSY")
    ));
    assert_eq!(broker.finish(&id, None, now), Err("SURFACE_NOT_COMMITTED"));
    assert_eq!(broker.claim(now).unwrap().unwrap().id, id);
    assert!(broker.claim(now).unwrap().is_none());
    broker.commit(&id, now).unwrap();
    assert!(matches!(
        broker.commit(&id, now),
        Err("SURFACE_NOT_COMMITTED")
    ));
    broker.finish(&id, None, now).unwrap();
    assert_eq!(
        result.try_recv().unwrap().unwrap(),
        json!({"opened":true,"mode":"desktop_widget"})
    );
    assert_eq!(broker.finish(&id, None, now), Err("SURFACE_CANCELLED"));
    for index in 0..2 {
        let (id, _) = broker
            .begin(
                "main",
                "nonce",
                &index.to_string(),
                subject.clone(),
                request(),
                now,
            )
            .unwrap();
        broker.finish(&id, Some("SURFACE_CANCELLED"), now).unwrap();
    }
    assert!(matches!(
        broker.begin("main", "nonce", "four", subject.clone(), request(), now),
        Err("SURFACE_RATE_LIMIT")
    ));
    assert!(broker
        .begin(
            "main",
            "nonce",
            "later",
            subject,
            request(),
            now + Duration::from_secs(60)
        )
        .is_ok());
}

#[test]
fn user_given_cancellation_or_expired_review_when_late_work_arrives_then_only_the_original_source_is_cancelled_and_capacity_recovers(
) {
    let (_root, subject) = fixture();
    let broker = SurfaceBroker::default();
    let now = Instant::now();
    broker.cancel("main", "nonce", "early", now).unwrap();
    assert!(matches!(
        broker.begin("main", "nonce", "early", subject.clone(), request(), now),
        Err("SURFACE_CANCELLED")
    ));
    let (id, mut result) = broker
        .begin("main", "nonce", "live", subject.clone(), request(), now)
        .unwrap();
    assert!(!broker.cancel("other", "nonce", "live", now).unwrap());
    assert!(broker.context(&id, now).unwrap().is_some());
    assert!(broker.cancel("main", "nonce", "live", now).unwrap());
    assert_eq!(result.try_recv().unwrap(), Err("SURFACE_CANCELLED"));
    let (id, mut result) = broker
        .begin("main", "nonce", "timeout", subject.clone(), request(), now)
        .unwrap();
    assert!(broker
        .context(&id, now + SURFACE_DEADLINE)
        .unwrap()
        .is_none());
    assert_eq!(result.try_recv().unwrap(), Err("SURFACE_TIMEOUT"));
    assert!(broker
        .begin(
            "main",
            "nonce",
            "early",
            subject,
            request(),
            now + SURFACE_DEADLINE
        )
        .is_ok());
    for invalid in [
        json!({"entryId":"main","mode":"desktop_widget","appId":"other"}),
        json!({"entryId":"main","mode":"desktop_widget","arguments":null}),
    ] {
        assert!(serde_json::from_value::<SurfaceRequest>(invalid)
            .map_or(true, |r| r.validate().is_err()));
    }
}

#[tokio::test]
async fn user_given_authority_revalidation_in_flight_when_opening_finishes_then_receives_the_committed_result(
) {
    for terminal_error in [None, Some("SURFACE_TIMEOUT"), Some("SURFACE_CANCELLED")] {
        let (_root, subject) = fixture();
        let broker = SurfaceBroker::default();
        let now = Instant::now();
        let (id, receive) = broker
            .begin("main", "nonce", "rpc", subject, request(), now)
            .unwrap();
        broker.claim(now).unwrap();
        broker.commit(&id, now).unwrap();

        // Control the external authority read so completion lands during its await.
        let (checking, started) = tokio::sync::oneshot::channel();
        let (release, blocked) = tokio::sync::oneshot::channel();
        let mut boundary = Some((checking, blocked));
        let wait = wait_for_result(receive, || {
            let (checking, blocked) = boundary.take().unwrap();
            async move {
                checking.send(()).unwrap();
                blocked.await.unwrap();
                Ok(false)
            }
        });
        tokio::pin!(wait);
        tokio::select! {
            _ = started => {},
            result = &mut wait => panic!("request completed before its authority check: {result:?}"),
        }
        broker.finish(&id, terminal_error, now).unwrap();
        release.send(()).unwrap();
        let expected =
            terminal_error.map_or_else(|| Ok(json!({"opened":true,"mode":"desktop_widget"})), Err);
        assert_eq!(wait.await, expected);
    }
}
