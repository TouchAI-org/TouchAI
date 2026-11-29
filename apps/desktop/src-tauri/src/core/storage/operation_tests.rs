use super::operation::{OperationKind, OperationRuntime};

#[tokio::test]
async fn user_given_a_running_operation_when_reopening_status_then_sees_the_same_work_and_cannot_start_another(
) {
    let runtime = OperationRuntime::default();
    let operation = runtime.begin("export-1", OperationKind::Export).unwrap();
    operation.phase("copying", Some(100)).unwrap();
    operation.advance(40);
    let status = runtime.status().unwrap().unwrap();
    assert_eq!(status.id, "export-1");
    assert_eq!(status.completed, 40);
    assert!(runtime.begin("import-2", OperationKind::Import).is_err());
    operation
        .finish(Ok(serde_json::Value::Null), false)
        .unwrap();
    assert_eq!(runtime.status().unwrap().unwrap().state, "succeeded");
    assert!(runtime.begin("import-2", OperationKind::Import).is_ok());
}

#[tokio::test]
async fn user_given_prepared_work_when_cancelling_then_stops_before_publication_but_cannot_cancel_a_commit(
) {
    let runtime = OperationRuntime::default();
    let operation = runtime.begin("export-1", OperationKind::Export).unwrap();
    runtime.cancel("export-1").unwrap();
    assert_eq!(
        operation.commit("publishing").unwrap_err(),
        "storage_operation_cancelled"
    );
    operation
        .finish(Err("storage_operation_cancelled".into()), false)
        .unwrap();
    assert_eq!(runtime.status().unwrap().unwrap().state, "cancelled");
    let operation = runtime.begin("import-2", OperationKind::Import).unwrap();
    operation.commit("restoring").unwrap();
    assert_eq!(
        runtime.cancel("import-2").unwrap_err(),
        "storage_operation_not_cancellable"
    );
    operation.finish(Ok(serde_json::Value::Null), true).unwrap();
    assert_eq!(runtime.status().unwrap().unwrap().state, "restart_required");
    assert!(runtime.begin("export-3", OperationKind::Export).is_err());
}

#[tokio::test]
async fn user_given_an_interrupted_operation_when_restarting_then_sees_interruption_without_replaying_it(
) {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("operation.json");
    let runtime = OperationRuntime::open(path.clone()).unwrap();
    let operation = runtime.begin("cleanup-1", OperationKind::Cleanup).unwrap();
    operation.commit("deleting").unwrap();
    drop(operation);
    drop(runtime);
    let restored = OperationRuntime::open(path.clone()).unwrap();
    let status = restored.status().unwrap().unwrap();
    assert_eq!(status.state, "interrupted");
    assert_eq!(status.phase, "deleting");
    assert!(!status.cancellable);
    restored.acknowledge("cleanup-1").unwrap();
    assert!(OperationRuntime::open(path)
        .unwrap()
        .status()
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn user_given_a_dismissed_result_when_starting_again_then_new_progress_cannot_be_confused_with_old_events(
) {
    let runtime = OperationRuntime::default();
    let operation = runtime.begin("first", OperationKind::Export).unwrap();
    operation.advance(10);
    operation
        .finish(Ok(serde_json::Value::Null), false)
        .unwrap();
    let previous = runtime.status().unwrap().unwrap().revision;
    runtime.acknowledge("first").unwrap();
    runtime.begin("second", OperationKind::Export).unwrap();
    assert!(runtime.status().unwrap().unwrap().revision > previous);
}

#[tokio::test]
async fn user_given_many_progress_updates_when_working_then_keeps_a_bounded_notification_stream_and_exact_totals(
) {
    use std::sync::{Arc, Mutex};
    let runtime = OperationRuntime::default();
    let updates = Arc::new(Mutex::new(Vec::new()));
    let observed = updates.clone();
    runtime
        .observe(move |status| observed.lock().unwrap().push(status))
        .unwrap();
    let operation = runtime.begin("large-copy", OperationKind::Move).unwrap();
    operation.phase("copying", Some(10_000)).unwrap();
    for _ in 0..10_000 {
        operation.advance(1);
    }
    operation
        .finish(Ok(serde_json::Value::Null), false)
        .unwrap();
    assert_eq!(runtime.status().unwrap().unwrap().completed, 10_000);
    assert!(updates.lock().unwrap().len() < 100);
    assert_eq!(updates.lock().unwrap().last().unwrap().state, "succeeded");
}

#[tokio::test]
async fn user_given_committed_data_when_the_status_journal_cannot_be_written_then_still_receives_the_actual_result(
) {
    use std::sync::{Arc, Mutex};
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("operation.json");
    let runtime = OperationRuntime::open(path.clone()).unwrap();
    let updates = Arc::new(Mutex::new(Vec::new()));
    let observed = updates.clone();
    runtime
        .observe(move |status| observed.lock().unwrap().push(status))
        .unwrap();
    let result = runtime
        .run(
            Some("export-committed".into()),
            OperationKind::Export,
            async {
                super::operation::commit("publishing")?;
                std::fs::remove_file(&path).unwrap();
                std::fs::create_dir(&path).unwrap();
                Ok("published-backup")
            },
            |_| false,
        )
        .await;
    assert_eq!(result.unwrap(), "published-backup");
    let status = runtime.status().unwrap().unwrap();
    assert_eq!(status.state, "succeeded");
    assert_eq!(status.result, Some(serde_json::json!("published-backup")));
    assert_eq!(updates.lock().unwrap().last().unwrap().state, "succeeded");
}

#[tokio::test]
async fn user_given_uncommitted_work_when_recording_cancellation_fails_then_keeps_the_last_confirmed_state(
) {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("operation.json");
    let runtime = OperationRuntime::open(path.clone()).unwrap();
    let operation = runtime
        .begin("export-pending", OperationKind::Export)
        .unwrap();
    let before = runtime.status().unwrap().unwrap();
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(runtime.cancel("export-pending").is_err());
    let after = runtime.status().unwrap().unwrap();
    assert_eq!(after.state, before.state);
    assert_eq!(after.cancellable, before.cancellable);
    assert_eq!(after.revision, before.revision);
    assert!(operation.check().is_ok());
}
