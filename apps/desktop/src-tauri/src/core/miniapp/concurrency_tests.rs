// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use serde_json::json;
use std::sync::Barrier;

fn widget() -> (tempfile::TempDir, instances::InstanceRecord) {
    let data = tempfile::TempDir::new().unwrap();
    let draft = drafts::save_draft(data.path(), &serde_json::from_value(json!({
        "manifest":{"manifestVersion":1,"id":"local.concurrent","name":"Concurrent widget","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["storage:instance"],"contributes":{"entries":[{"id":"main","title":"Concurrent widget","defaultMode":"desktop_widget","modes":{"desktop_widget":{"entry":"index.html","sizePresets":["square-small"],"instancePolicy":"reuse"}}}]}},
        "files":{"index.html":"<!doctype html><body>Concurrent widget</body>"}
    })).unwrap()).unwrap();
    let app = drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
    let app = set_enabled(
        data.path(),
        &EnableRequest {
            app_id: app.record.app_id,
            expected_generation: 1,
            enabled: true,
            permissions: vec!["storage:instance".into()],
        },
    )
    .unwrap();
    let subject = instances::open_instance(data.path(), &serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"desktop_widget"})).unwrap()).unwrap();
    (data, subject)
}

#[test]
fn user_given_a_moving_widget_when_app_state_is_saved_concurrently_then_both_records_are_preserved_without_internal_lock_conflicts(
) {
    let (data, subject) = widget();
    let barrier = Barrier::new(2);
    let (states, placements) = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            (0..16)
                .map(|index| {
                    barrier.wait();
                    instances::write_state(
                        data.path(),
                        &subject,
                        instances::StateScope::Instance,
                        index,
                        json!({"count":index + 1}),
                    )
                })
                .collect::<Vec<_>>()
        });
        let mover = scope.spawn(|| {
            (0..16)
                .map(|index| {
                    barrier.wait();
                    instances::capture_placement(
                        data.path(),
                        &subject,
                        instances::Placement {
                            x: index,
                            y: 0,
                            width: 240,
                            height: 240,
                        },
                    )
                })
                .collect::<Vec<_>>()
        });
        (writer.join().unwrap(), mover.join().unwrap())
    });
    assert!(
        states.iter().all(Result::is_ok),
        "state errors: {:?}",
        states
            .iter()
            .filter_map(|result| result.as_ref().err())
            .collect::<Vec<_>>()
    );
    assert!(
        placements.iter().all(Result::is_ok),
        "placement errors: {:?}",
        placements
            .iter()
            .filter_map(|result| result.as_ref().err())
            .collect::<Vec<_>>()
    );
    assert_eq!(
        instances::read_state(data.path(), &subject, instances::StateScope::Instance)
            .unwrap()
            .value,
        json!({"count":16})
    );
    assert_eq!(
        instances::get_instance(data.path(), &subject.app_id, &subject.instance_id)
            .unwrap()
            .preferences
            .placement
            .unwrap()
            .x,
        15
    );
}

#[test]
fn user_given_a_retained_backup_when_writing_state_then_the_source_stays_frozen_and_other_data_roots_remain_writable(
) {
    let (data, subject) = widget();
    let (other, other_subject) = widget();
    let snapshot = backup::prepare_export(data.path()).unwrap();
    let write = |root: &Path, instance: &instances::InstanceRecord| {
        instances::write_state(
            root,
            instance,
            instances::StateScope::Instance,
            0,
            json!({"count":1}),
        )
    };
    assert_eq!(
        write(data.path(), &subject).unwrap_err(),
        "MINIAPP_SCAN_BUSY"
    );
    assert_eq!(
        write(other.path(), &other_subject).unwrap().value,
        json!({"count":1})
    );
    drop(snapshot);
    assert_eq!(write(data.path(), &subject).unwrap().generation, 1);
    assert_eq!(
        instances::read_state(data.path(), &subject, instances::StateScope::Instance)
            .unwrap()
            .value,
        json!({"count":1})
    );
}

#[test]
fn user_given_an_empty_catalog_backup_when_importing_a_first_app_then_no_package_is_added_until_the_snapshot_is_released(
) {
    let (source, subject) = widget();
    let package = source.path().join("application.miniapp");
    let installed = list_installed(source.path()).unwrap().apps.remove(0);
    export_package(
        source.path(),
        &ExportRequest {
            app_id: subject.app_id.clone(),
            expected_generation: installed.record.generation,
        },
        &package,
    )
    .unwrap();
    let data = tempfile::TempDir::new().unwrap();
    let snapshot = backup::prepare_export(data.path()).unwrap();
    assert_eq!(
        import_package(data.path(), &package).unwrap_err(),
        "MINIAPP_SCAN_BUSY"
    );
    assert!(list_installed(data.path()).unwrap().apps.is_empty());
    drop(snapshot);
    assert_eq!(
        import_package(data.path(), &package).unwrap().digest,
        subject.revision_id
    );
}
