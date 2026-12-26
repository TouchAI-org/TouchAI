use super::{
    management::{self, instances::*},
    *,
};
use serde_json::json;
use std::fs;
use tempfile::TempDir;

fn installed(data: &Path) -> management::InstalledApp {
    let folder = data.join("miniapps/source/revisions/source");
    fs::create_dir_all(folder.join("app")).unwrap();
    fs::write(
        folder.join("app/index.html"),
        "<!doctype html><input value=3>",
    )
    .unwrap();
    fs::write(folder.join("manifest.json"), serde_json::to_vec(&json!({
        "manifestVersion":1,"id":"local.state","name":"State","version":"1.0.0",
        "hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},
        "permissions":["storage:instance","storage:app"],
        "contributes":{"entries":[{"id":"main","title":"State","defaultMode":"standalone_tool",
          "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"},
            "conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}},
          "parameters":{"schema":{"type":"object","properties":{"currency":{"type":"string"},"principal":{"type":"number"}},"additionalProperties":false},"defaults":{"currency":"CNY"}}}],
          "search":[{"id":"open","entryId":"main","mode":"standalone_tool","keywords":[],"accepts":["text"]}]}
    })).unwrap()).unwrap();
    let package = inspect_packages(data).unwrap().packages.remove(0);
    management::install_package(
        data,
        &management::InstallRequest {
            package_path: package.package_path,
            digest: package.digest,
        },
    )
    .unwrap()
}

fn enable(data: &Path, app: &management::InstalledApp, enabled: bool) -> management::InstalledApp {
    management::set_enabled(
        data,
        &management::EnableRequest {
            app_id: app.record.app_id.clone(),
            expected_generation: app.record.generation,
            enabled,
            permissions: if enabled {
                vec!["storage:instance".into(), "storage:app".into()]
            } else {
                vec![]
            },
        },
    )
    .unwrap()
}

fn request(app: &management::InstalledApp) -> OpenRequest {
    serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,
        "entryId":"main","mode":"standalone_tool","arguments":{},"fixedBindings":{},"forceNew":false})).unwrap()
}

#[test]
fn user_given_newer_pause_and_pin_preferences_when_native_position_capture_arrives_then_only_placement_changes_and_equal_capture_is_idempotent(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let subject = open_instance(data.path(), &request(&app)).unwrap();
    update_preferences(
        data.path(),
        &PreferenceRequest {
            app_id: subject.app_id.clone(),
            instance_id: subject.instance_id.clone(),
            expected_generation: 0,
            paused: true,
            pinned: true,
            restore: true,
            placement: None,
        },
    )
    .unwrap();
    let placement = Placement {
        x: -1200,
        y: 50,
        width: 800,
        height: 600,
    };
    let saved = capture_placement(data.path(), &subject, placement.clone()).unwrap();
    assert_eq!(saved.generation, 2);
    assert!(saved.paused && saved.pinned && saved.restore);
    assert_eq!(saved.placement, Some(placement.clone()));
    assert_eq!(
        capture_placement(data.path(), &subject, placement).unwrap(),
        saved
    );
    assert_eq!(
        capture_placement(
            data.path(),
            &subject,
            Placement {
                x: 0,
                y: 0,
                width: 1,
                height: 1
            }
        )
        .unwrap_err(),
        "INVALID_PARAMS"
    );
    assert_eq!(
        get_instance(data.path(), &subject.app_id, &subject.instance_id)
            .unwrap()
            .preferences,
        saved
    );
}

#[test]
fn user_given_saved_application_data_when_archiving_and_restoring_then_identity_survives_and_old_grants_do_not_return(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let subject = open_instance(data.path(), &request(&app)).unwrap();
    let state = write_state(
        data.path(),
        &subject,
        StateScope::Instance,
        0,
        json!({"saved":42}),
    )
    .unwrap();
    let state_path = data.path().join(format!(
        "miniapps/{}/instances/{}/state.json",
        subject.app_id, subject.instance_id
    ));
    let saved_bytes = fs::read(&state_path).unwrap();
    let mut change = management::ArchiveRequest {
        app_id: app.record.app_id.clone(),
        expected_generation: app.record.generation,
        archived: true,
    };
    let archived = management::set_archived(data.path(), &change).unwrap();
    assert!(archived.record.archived);
    assert!(!archived.record.enabled);
    assert!(archived.record.grants.permissions.is_empty());
    assert!(archived.record.retained_grants.is_empty());
    assert_eq!(
        read_state(data.path(), &subject, StateScope::Instance).unwrap_err(),
        "APP_DISABLED"
    );
    assert_eq!(
        management::set_archived(data.path(), &change).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    assert_eq!(
        management::set_enabled(
            data.path(),
            &management::EnableRequest {
                app_id: change.app_id.clone(),
                expected_generation: archived.record.generation,
                enabled: true,
                permissions: vec!["storage:app".into(), "storage:instance".into()]
            }
        )
        .unwrap_err(),
        "APP_ARCHIVED"
    );
    assert_eq!(fs::read(&state_path).unwrap(), saved_bytes);
    change.expected_generation = archived.record.generation;
    change.archived = false;
    let restored = management::set_archived(data.path(), &change).unwrap();
    assert!(!restored.record.archived);
    assert!(!restored.record.enabled);
    assert_eq!(restored.record.app_id, app.record.app_id);
    assert_eq!(restored.record.active_revision, app.record.active_revision);
    assert_eq!(
        list_instances(data.path(), &app.record.app_id)
            .unwrap()
            .instances[0]
            .instance,
        subject
    );
    enable(data.path(), &restored, true);
    assert_eq!(
        read_state(data.path(), &subject, StateScope::Instance).unwrap(),
        state
    );
}

#[test]
fn user_given_valid_launch_inputs_when_saving_a_preset_then_reopens_it_without_execution_or_grants()
{
    use management::presets::*;
    let data = TempDir::new().unwrap();
    let app = installed(data.path());
    let id = &app.record.app_id;
    let revision = &app.record.active_revision;
    let initial = list_presets(data.path(), id, revision).unwrap();
    assert_eq!(initial.record.generation, 0);
    let mut save: SavePresetRequest = serde_json::from_value(json!({
        "appId": id, "revisionId": revision, "expectedGeneration":0,
        "name":"Mortgage", "entryId":"main", "mode":"conversation_app",
        "arguments":{"principal":100}, "fixedBindings":{"currency":"CNY"}
    }))
    .unwrap();
    let saved = save_preset(data.path(), &save).unwrap();
    assert_eq!(saved.record.generation, 1);
    assert_eq!(
        saved.record.presets[0].fixed_bindings,
        json!({"currency":"CNY"})
    );
    assert!(saved.unavailable_ids.is_empty());
    assert_eq!(list_presets(data.path(), id, revision).unwrap(), saved);
    assert_eq!(
        management::list_installed(data.path()).unwrap().apps[0].record,
        app.record
    );
    assert!(list_instances(data.path(), id)
        .unwrap()
        .instances
        .is_empty());
    assert_eq!(
        save_preset(data.path(), &save).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    save.expected_generation = 1;
    save.preset_id = Some(saved.record.presets[0].id.clone());
    save.arguments = json!({"principal":200, "currency":"USD"});
    assert_eq!(save_preset(data.path(), &save).unwrap_err(), "FIXED_PARAM");
    assert_eq!(list_presets(data.path(), id, revision).unwrap(), saved);
    save.arguments = json!({"principal":200});
    let updated = save_preset(data.path(), &save).unwrap();
    assert_eq!(updated.record.presets.len(), 1);
    assert_eq!(updated.record.presets[0].id, saved.record.presets[0].id);
    assert_eq!(
        updated.record.presets[0].arguments,
        json!({"principal":200})
    );
}

#[test]
fn user_given_changed_parameter_requirements_when_reading_presets_then_incompatible_inputs_are_retained_but_marked_unavailable(
) {
    use management::presets::*;
    let data = TempDir::new().unwrap();
    let app = installed(data.path());
    let request: SavePresetRequest = serde_json::from_value(json!({
        "appId":app.record.app_id,"revisionId":app.record.active_revision,"expectedGeneration":0,
        "name":"Mortgage","entryId":"main","mode":"standalone_tool",
        "arguments":{"principal":100},"fixedBindings":{"currency":"CNY"}
    }))
    .unwrap();
    let saved = save_preset(data.path(), &request).unwrap();
    let preset_path = data
        .path()
        .join("miniapps")
        .join(&app.record.app_id)
        .join("presets.json");
    let before = fs::read(&preset_path).unwrap();
    let manifest_path = data
        .path()
        .join("miniapps/source/revisions/source/manifest.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest["version"] = json!("2.0.0");
    manifest["contributes"]["entries"][0]["parameters"]["schema"]["properties"]["principal"]
        ["type"] = json!("string");
    fs::write(manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
    let candidate = inspect_packages(data.path())
        .unwrap()
        .packages
        .into_iter()
        .find(|p| p.package_path.starts_with("source/"))
        .unwrap();
    let updated = management::update_package(
        data.path(),
        &management::UpdateRequest {
            app_id: app.record.app_id.clone(),
            expected_generation: 1,
            package_path: candidate.package_path,
            digest: candidate.digest,
        },
    )
    .unwrap();
    let list = list_presets(
        data.path(),
        &app.record.app_id,
        &updated.record.active_revision,
    )
    .unwrap();
    assert_eq!(
        list.unavailable_ids,
        vec![saved.record.presets[0].id.clone()]
    );
    assert_eq!(list.record, saved.record);
    assert_eq!(fs::read(&preset_path).unwrap(), before);
    assert_eq!(
        save_preset(data.path(), &request).unwrap_err(),
        "STALE_RESULT"
    );
    let future = br#"{"formatVersion":99,"generation":1,"presets":[]}"#;
    fs::write(&preset_path, future).unwrap();
    assert_eq!(
        list_presets(
            data.path(),
            &app.record.app_id,
            &updated.record.active_revision
        )
        .unwrap_err(),
        "UNSUPPORTED_RECORD"
    );
    assert_eq!(fs::read(preset_path).unwrap(), future);
}

#[test]
fn user_given_disabled_app_when_opening_then_no_instance_is_created() {
    let data = TempDir::new().unwrap();
    let app = installed(data.path());
    assert_eq!(
        open_instance(data.path(), &request(&app)).unwrap_err(),
        "APP_DISABLED"
    );
    assert!(!data
        .path()
        .join("miniapps")
        .join(&app.record.app_id)
        .join("instances")
        .exists());
    let enabled = enable(data.path(), &app, true);
    assert!(
        management::list_installed(data.path()).unwrap().apps[0]
            .record
            .enabled
    );
    assert_eq!(enabled.record.generation, 2);
    assert_eq!(
        management::set_enabled(
            data.path(),
            &management::EnableRequest {
                app_id: app.record.app_id,
                expected_generation: 1,
                enabled: false,
                permissions: vec![]
            }
        )
        .unwrap_err(),
        "GENERATION_CONFLICT"
    );
}

#[test]
fn user_given_scoped_capabilities_when_disabled_paused_or_ungranted_then_requests_cannot_reuse_saved_instance_authority(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let subject = open_instance(data.path(), &request(&app)).unwrap();
    assert_eq!(
        check_capability(data.path(), &subject, "network:request").unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert!(check_capability(data.path(), &subject, "storage:instance").is_ok());
    update_preferences(
        data.path(),
        &PreferenceRequest {
            app_id: subject.app_id.clone(),
            instance_id: subject.instance_id.clone(),
            expected_generation: 0,
            paused: true,
            restore: false,
            pinned: false,
            placement: None,
        },
    )
    .unwrap();
    assert_eq!(
        check_capability(data.path(), &subject, "storage:instance").unwrap_err(),
        "INSTANCE_PAUSED"
    );
    enable(data.path(), &app, false);
    assert_eq!(
        check_capability(data.path(), &subject, "storage:instance").unwrap_err(),
        "APP_DISABLED"
    );
}

#[test]
fn user_given_reusable_tool_when_opening_again_then_identity_and_state_survive() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    let one = open_instance(data.path(), &input).unwrap();
    let state = write_state(
        data.path(),
        &one,
        StateScope::Instance,
        0,
        json!({"count":4}),
    )
    .unwrap();
    let two = open_instance(data.path(), &input).unwrap();
    assert_eq!(one.instance_id, two.instance_id);
    assert_eq!(
        read_state(data.path(), &two, StateScope::Instance).unwrap(),
        state
    );
    input.force_new = true;
    let independent = open_instance(data.path(), &input).unwrap();
    assert_ne!(one.instance_id, independent.instance_id);
    assert_eq!(
        read_state(data.path(), &independent, StateScope::Instance)
            .unwrap()
            .generation,
        0
    );
    assert!(!independent.restore);
}

#[test]
fn user_given_explicit_search_input_when_opening_then_only_declared_input_is_bound_to_the_instance()
{
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut value = json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"standalone_tool",
        "contributionId":"open","arguments":{},"fixedBindings":{},"input":{"text":"selected text","files":[]}});
    let first =
        open_instance(data.path(), &serde_json::from_value(value.clone()).unwrap()).unwrap();
    assert_eq!(
        serde_json::to_value(&first).unwrap()["input"]["text"],
        "selected text"
    );
    assert_eq!(
        open_instance(data.path(), &serde_json::from_value(value.clone()).unwrap())
            .unwrap()
            .instance_id,
        first.instance_id
    );
    value["input"]["text"] = json!("next selection");
    assert_ne!(
        open_instance(data.path(), &serde_json::from_value(value.clone()).unwrap())
            .unwrap()
            .instance_id,
        first.instance_id
    );
    value["input"] = json!({"files":[{"id":"file-handle","name":"data.csv","kind":"file"}]});
    assert_eq!(
        open_instance(data.path(), &serde_json::from_value(value.clone()).unwrap()).unwrap_err(),
        "INPUT_UNSUPPORTED"
    );
    value["input"] = json!({"text":"x".repeat(65537),"files":[]});
    assert_eq!(
        open_instance(data.path(), &serde_json::from_value(value).unwrap()).unwrap_err(),
        "INVALID_PARAMS"
    );
}

#[test]
fn user_given_saved_instance_preferences_when_pausing_and_resuming_then_identity_and_state_are_preserved(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let state = write_state(
        data.path(),
        &one,
        StateScope::Instance,
        0,
        json!({"value":42}),
    )
    .unwrap();
    let mut change:PreferenceRequest=serde_json::from_value(json!({"appId":one.app_id,"instanceId":one.instance_id,"expectedGeneration":0,
        "paused":true,"restore":true,"pinned":true,"placement":{"x":20,"y":40,"width":640,"height":480}})).unwrap();
    let saved = update_preferences(data.path(), &change).unwrap();
    assert_eq!(saved.generation, 1);
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance).unwrap_err(),
        "INSTANCE_PAUSED"
    );
    assert_eq!(
        prepare_instance(data.path(), &one).unwrap_err(),
        "INSTANCE_PAUSED"
    );
    assert_eq!(
        update_preferences(data.path(), &change).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    let listed = list_instances(data.path(), &one.app_id).unwrap();
    assert_eq!(listed.instances[0].instance, one);
    assert_eq!(listed.instances[0].preferences, saved);
    change.paused = false;
    change.expected_generation = 1;
    update_preferences(data.path(), &change).unwrap();
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance).unwrap(),
        state
    );
    assert!(prepare_instance(data.path(), &one).is_ok());
}

#[test]
fn user_given_opted_in_saved_windows_when_restoring_then_paused_and_disabled_apps_are_excluded() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    assert!(restore_candidates(data.path())
        .unwrap()
        .instances
        .is_empty());
    let mut change: PreferenceRequest = serde_json::from_value(
        json!({"appId":one.app_id,"instanceId":one.instance_id,"expectedGeneration":0,
        "paused":false,"restore":true,"pinned":false,"placement":null}),
    )
    .unwrap();
    update_preferences(data.path(), &change).unwrap();
    assert_eq!(
        restore_candidates(data.path()).unwrap().instances[0].instance,
        one
    );
    change.expected_generation = 1;
    change.paused = true;
    update_preferences(data.path(), &change).unwrap();
    assert!(restore_candidates(data.path())
        .unwrap()
        .instances
        .is_empty());
    change.expected_generation = 2;
    change.paused = false;
    update_preferences(data.path(), &change).unwrap();
    enable(data.path(), &app, false);
    assert!(restore_candidates(data.path())
        .unwrap()
        .instances
        .is_empty());
}

#[test]
fn user_given_one_damaged_saved_instance_when_listing_then_other_instances_remain_manageable() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let mut input = request(&app);
    input.force_new = true;
    let other = open_instance(data.path(), &input).unwrap();
    let path = data
        .path()
        .join("miniapps")
        .join(&app.record.app_id)
        .join("instances")
        .join(&other.instance_id)
        .join("instance.json");
    let future = br#"{"formatVersion":99,"future":true}"#;
    fs::write(&path, future).unwrap();
    let listed = list_instances(data.path(), &app.record.app_id).unwrap();
    assert_eq!(listed.instances.len(), 1);
    assert_eq!(listed.instances[0].instance, one);
    assert_eq!(listed.diagnostics[0].code, "UNSUPPORTED_RECORD");
    assert_eq!(fs::read(path).unwrap(), future);
}

#[test]
fn user_given_invalid_restored_launch_input_when_preparing_then_native_rejects_the_record_without_rewriting_it(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let path = data
        .path()
        .join("miniapps")
        .join(&app.record.app_id)
        .join("instances")
        .join(&one.instance_id)
        .join("instance.json");
    let mut changed = serde_json::to_value(&one).unwrap();
    changed["input"] = json!({"text":"x".repeat(65537),"files":[]});
    fs::write(&path, serde_json::to_vec(&changed).unwrap()).unwrap();
    let forged = serde_json::from_value(changed.clone()).unwrap();
    assert_eq!(
        prepare_instance(data.path(), &forged).unwrap_err(),
        "INVALID_RECORD"
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(path).unwrap()).unwrap(),
        changed
    );
}

#[test]
fn user_given_conversation_invocation_when_retrying_then_identity_is_bound_to_context_and_parameters(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    input.mode = "conversation_app".into();
    assert_eq!(
        open_instance(data.path(), &input).unwrap_err(),
        "CONVERSATION_REQUIRED"
    );
    input.conversation_id = Some("conversation-a".into());
    input.invocation_id = Some(uuid::Uuid::new_v4().to_string());
    let one = open_instance(data.path(), &input).unwrap();
    assert_eq!(
        open_instance(data.path(), &input).unwrap().instance_id,
        one.instance_id
    );
    input.arguments = Some(json!({"principal":42}));
    assert_eq!(
        open_instance(data.path(), &input).unwrap_err(),
        "INVOCATION_CONFLICT"
    );
    input.conversation_id = Some("conversation-b".into());
    assert_ne!(
        open_instance(data.path(), &input).unwrap().instance_id,
        one.instance_id
    );
}

#[test]
fn user_given_fixed_parameters_when_overriding_or_choosing_an_absent_surface_then_launch_is_rejected(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    input.fixed_bindings = Some(json!({"currency":"CNY"}));
    input.arguments = Some(json!({"currency":"CNY"}));
    assert_eq!(
        open_instance(data.path(), &input).unwrap_err(),
        "FIXED_PARAM"
    );
    input.arguments = None;
    input.mode = "desktop_widget".into();
    assert_eq!(
        open_instance(data.path(), &input).unwrap_err(),
        "MODE_UNSUPPORTED"
    );
    assert!(!data
        .path()
        .join("miniapps")
        .join(&app.record.app_id)
        .join("instances")
        .exists());
}

#[test]
fn user_given_concurrent_state_writers_when_using_a_stale_generation_then_last_valid_data_is_preserved(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let saved = write_state(
        data.path(),
        &one,
        StateScope::Instance,
        0,
        json!({"count":4}),
    )
    .unwrap();
    assert_eq!(
        write_state(
            data.path(),
            &one,
            StateScope::Instance,
            0,
            json!({"count":5})
        )
        .unwrap_err(),
        "GENERATION_CONFLICT"
    );
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance).unwrap(),
        saved
    );
    write_state(
        data.path(),
        &one,
        StateScope::App,
        0,
        json!({"shared":true}),
    )
    .unwrap();
    let mut next = request(&app);
    next.force_new = true;
    let two = open_instance(data.path(), &next).unwrap();
    assert_eq!(
        read_state(data.path(), &two, StateScope::App)
            .unwrap()
            .value,
        json!({"shared":true})
    );
    assert_eq!(
        read_state(data.path(), &two, StateScope::Instance)
            .unwrap()
            .value,
        Value::Null
    );
}

#[test]
fn user_given_saved_state_when_disabling_the_app_then_old_calls_fail_without_deleting_data() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let saved = write_state(data.path(), &one, StateScope::Instance, 0, json!([1, 2, 3])).unwrap();
    let disabled = enable(data.path(), &app, false);
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance).unwrap_err(),
        "APP_DISABLED"
    );
    enable(data.path(), &disabled, true);
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance).unwrap(),
        saved
    );
}

#[test]
fn user_given_forged_instance_or_future_state_when_accessing_then_existing_bytes_are_preserved() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let saved = write_state(
        data.path(),
        &one,
        StateScope::Instance,
        0,
        json!({"safe":true}),
    )
    .unwrap();
    let mut forged = one.clone();
    forged.parameters = json!({"currency":"USD"});
    assert_eq!(
        read_state(data.path(), &forged, StateScope::Instance).unwrap_err(),
        "INVALID_RECORD"
    );
    assert_eq!(
        write_state(
            data.path(),
            &one,
            StateScope::Instance,
            saved.generation,
            json!("x".repeat(262144))
        )
        .unwrap_err(),
        "INVALID_PARAMS"
    );
    let path = data
        .path()
        .join("miniapps")
        .join(&one.app_id)
        .join("instances")
        .join(&one.instance_id)
        .join("state.json");
    let future = br#"{"formatVersion":99,"future":true}"#;
    fs::write(&path, future).unwrap();
    assert_eq!(
        write_state(data.path(), &one, StateScope::Instance, 1, json!({})).unwrap_err(),
        "UNSUPPORTED_RECORD"
    );
    assert_eq!(fs::read(path).unwrap(), future);
}

#[test]
fn user_given_undeclared_grants_when_enabling_then_the_activation_remains_disabled() {
    let data = TempDir::new().unwrap();
    let app = installed(data.path());
    assert_eq!(
        management::set_enabled(
            data.path(),
            &management::EnableRequest {
                app_id: app.record.app_id,
                expected_generation: 1,
                enabled: true,
                permissions: vec!["shell:execute".into()]
            }
        )
        .unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert!(
        !management::list_installed(data.path()).unwrap().apps[0]
            .record
            .enabled
    );
}

#[test]
fn user_given_an_installed_instance_when_preparing_then_only_its_verified_revision_bytes_are_returned(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let one = open_instance(data.path(), &request(&app)).unwrap();
    let prepared = prepare_instance(data.path(), &one).unwrap();
    assert_eq!(prepared.entry, "index.html");
    assert_eq!(
        prepared.resources["index.html"],
        b"<!doctype html><input value=3>"
    );
    let path = data
        .path()
        .join("miniapps")
        .join(&one.app_id)
        .join("revisions")
        .join(&one.revision_id[7..])
        .join("app/index.html");
    fs::write(path, "changed").unwrap();
    assert_eq!(
        prepare_instance(data.path(), &one).unwrap_err(),
        "STALE_RESULT"
    );
}

#[test]
fn user_given_a_conversation_invocation_when_checkpointing_again_then_original_snapshot_survives_state_changes(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    input.mode = "conversation_app".into();
    input.conversation_id = Some(uuid::Uuid::new_v4().to_string());
    input.invocation_id = Some(uuid::Uuid::new_v4().to_string());
    let one = open_instance(data.path(), &input).unwrap();
    let reference = create_conversation_reference(data.path(), &one).unwrap();
    write_state(
        data.path(),
        &one,
        StateScope::Instance,
        0,
        json!({"answer":42}),
    )
    .unwrap();
    assert_eq!(
        create_conversation_reference(data.path(), &one).unwrap(),
        reference
    );
    let restored = read_conversation_reference(
        data.path(),
        &reference,
        one.conversation_id.as_ref().unwrap(),
    )
    .unwrap();
    assert_eq!(restored.instance, one);
    assert_eq!(restored.state.value, Value::Null);
    assert_eq!(
        read_conversation_reference(data.path(), &reference, "another-session").unwrap_err(),
        "CONVERSATION_REQUIRED"
    );
    let mut forged = reference.clone();
    forged.parameters = json!({"currency":"USD"});
    assert_eq!(
        read_conversation_reference(data.path(), &forged, one.conversation_id.as_ref().unwrap())
            .unwrap_err(),
        "INVALID_RECORD"
    );
}

#[test]
fn user_given_a_future_checkpoint_when_resuming_then_unknown_data_is_preserved() {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    input.mode = "conversation_app".into();
    input.conversation_id = Some(uuid::Uuid::new_v4().to_string());
    input.invocation_id = Some(uuid::Uuid::new_v4().to_string());
    let one = open_instance(data.path(), &input).unwrap();
    let reference = create_conversation_reference(data.path(), &one).unwrap();
    let path = data
        .path()
        .join("miniapps")
        .join(&one.app_id)
        .join("instances")
        .join(&one.instance_id)
        .join("checkpoints/initial.json");
    let future = br#"{"formatVersion":99,"future":true}"#;
    fs::write(&path, future).unwrap();
    assert_eq!(
        create_conversation_reference(data.path(), &one).unwrap_err(),
        "UNSUPPORTED_RECORD"
    );
    assert_eq!(fs::read(path).unwrap(), future);
    assert_eq!(
        read_state(data.path(), &one, StateScope::Instance)
            .unwrap()
            .generation,
        0
    );
    assert_eq!(reference.parameters["currency"], "CNY");
}

#[test]
fn user_given_a_running_revision_when_updating_then_old_state_and_history_survive_without_granting_the_new_revision(
) {
    let data = TempDir::new().unwrap();
    let app = enable(data.path(), &installed(data.path()), true);
    let mut input = request(&app);
    input.mode = "conversation_app".into();
    input.conversation_id = Some("conversation-a".into());
    input.invocation_id = Some(uuid::Uuid::new_v4().to_string());
    let original = open_instance(data.path(), &input).unwrap();
    let reference = create_conversation_reference(data.path(), &original).unwrap();
    let saved = write_state(
        data.path(),
        &original,
        StateScope::Instance,
        0,
        json!({"count":42}),
    )
    .unwrap();
    let folder = data.path().join("miniapps/source/revisions/source");
    let mut manifest: Value =
        serde_json::from_slice(&fs::read(folder.join("manifest.json")).unwrap()).unwrap();
    manifest["version"] = json!("2.0.0");
    fs::write(
        folder.join("manifest.json"),
        serde_json::to_vec(&manifest).unwrap(),
    )
    .unwrap();
    fs::write(
        folder.join("app/index.html"),
        "<!doctype html><input value=9>",
    )
    .unwrap();
    let candidate = inspect_packages(data.path())
        .unwrap()
        .packages
        .into_iter()
        .find(|item| item.package_path == "source/revisions/source")
        .unwrap();
    let next = management::update_package(
        data.path(),
        &management::UpdateRequest {
            app_id: app.record.app_id.clone(),
            expected_generation: app.record.generation,
            package_path: candidate.package_path,
            digest: candidate.digest,
        },
    )
    .unwrap();
    assert!(next.record.enabled);
    assert_eq!(
        read_state(data.path(), &original, StateScope::Instance).unwrap(),
        saved
    );
    assert_eq!(
        prepare_instance(data.path(), &original).unwrap().resources["index.html"],
        b"<!doctype html><input value=3>"
    );
    assert_eq!(
        read_conversation_reference(data.path(), &reference, "conversation-a")
            .unwrap()
            .instance,
        original
    );
    assert_eq!(
        open_instance(data.path(), &request(&next)).unwrap_err(),
        "PERMISSION_DENIED"
    );
    let next = enable(data.path(), &next, true);
    assert!(open_instance(data.path(), &request(&next)).is_ok());
    let disabled = enable(data.path(), &next, false);
    assert_eq!(
        read_state(data.path(), &original, StateScope::Instance).unwrap_err(),
        "APP_DISABLED"
    );
    enable(data.path(), &disabled, true);
    assert_eq!(
        prepare_instance(data.path(), &original).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        read_state(data.path(), &original, StateScope::Instance).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert!(read_conversation_reference(data.path(), &reference, "conversation-a").is_ok());
}
