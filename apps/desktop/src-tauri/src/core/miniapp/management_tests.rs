use super::{management::*, *};
use serde_json::json;
use std::fs;
use std::io::Write;
use tempfile::TempDir;

fn package_file(directory: &Path, target: &Path) {
    let mut archive = zip::ZipWriter::new(fs::File::create(target).unwrap());
    for (name, bytes) in [
        (
            "manifest.json",
            fs::read(directory.join("manifest.json")).unwrap(),
        ),
        (
            "app/index.html",
            fs::read(directory.join("app/index.html")).unwrap(),
        ),
    ] {
        archive
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(&bytes).unwrap();
    }
    archive.finish().unwrap();
}

fn candidate(data: &Path, name: &str, version: &str) -> PackageCandidate {
    let root = data.join(format!("miniapps/{name}/revisions/source"));
    fs::create_dir_all(root.join("app")).expect("source");
    fs::write(
        root.join("manifest.json"),
        serde_json::to_vec(&json!({
            "manifestVersion":1,"id":"local.demo","name":"Demo","version":version,
            "hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},
            "contributes":{"entries":[{"id":"main","title":"Demo","defaultMode":"standalone_tool",
            "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}
        }))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        root.join("app/index.html"),
        format!("<main>{version}</main>"),
    )
    .unwrap();
    inspect_packages(data)
        .unwrap()
        .packages
        .into_iter()
        .find(|p| p.package_path.starts_with(&format!("{name}/")))
        .unwrap()
}

fn install(data: &Path, package: &PackageCandidate) -> InstalledApp {
    install_package(
        data,
        &InstallRequest {
            package_path: package.package_path.clone(),
            digest: package.digest.clone(),
        },
    )
    .unwrap()
}

#[test]
fn user_reopens_an_installed_app_with_a_native_identity_and_no_execution_grants() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &package);
    assert_ne!(installed.record.app_id, "local.demo");
    assert!(!installed.record.enabled);
    assert!(installed.record.grants.permissions.is_empty());
    assert_eq!(installed.record.active_revision, package.digest);
    let reopened = list_installed(data.path()).unwrap();
    assert_eq!(reopened.apps.len(), 1);
    assert_eq!(reopened.apps[0].record, installed.record);
    assert_eq!(reopened.apps[0].package.manifest["version"], "1.0.0");
    assert!(reopened.diagnostics.is_empty());
}

#[test]
fn user_given_an_installed_app_when_renaming_then_updates_preserve_its_local_name_and_identity() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "first", "1.0.0");
    let original = install(data.path(), &first);
    let request = RenameRequest {
        app_id: original.record.app_id.clone(),
        expected_generation: 1,
        display_name: "My workspace tool".into(),
    };
    let renamed = rename_app(data.path(), &request).unwrap();
    assert_eq!(renamed.record.display_name, "My workspace tool");
    assert_eq!(renamed.package.manifest["name"], "Demo");
    assert_eq!(renamed.record.grants, original.record.grants);
    assert_eq!(
        rename_app(data.path(), &request).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    let second = candidate(data.path(), "second", "2.0.0");
    let updated = update_package(
        data.path(),
        &UpdateRequest {
            app_id: original.record.app_id.clone(),
            expected_generation: 2,
            package_path: second.package_path,
            digest: second.digest,
        },
    )
    .unwrap();
    assert_eq!(updated.record.display_name, "My workspace tool");
    assert_eq!(updated.record.app_id, original.record.app_id);
    let rolled = rollback_package(
        data.path(),
        &RollbackRequest {
            app_id: original.record.app_id.clone(),
            expected_generation: 3,
            revision: first.digest,
        },
    )
    .unwrap();
    assert_eq!(rolled.record.display_name, "My workspace tool");
    for name in ["", " leading", "trailing\u{feff}", &"x".repeat(161)] {
        assert_eq!(
            rename_app(
                data.path(),
                &RenameRequest {
                    app_id: original.record.app_id.clone(),
                    expected_generation: 4,
                    display_name: name.into()
                }
            )
            .unwrap_err(),
            "INVALID_PARAMS"
        );
    }
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        rolled.record
    );
}

#[test]
fn user_given_a_unicode_display_name_when_renaming_then_reopens_up_to_160_codepoints() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let original = install(data.path(), &package);
    let display_name = "\u{20000}".repeat(160);
    let renamed = rename_app(
        data.path(),
        &RenameRequest {
            app_id: original.record.app_id.clone(),
            expected_generation: 1,
            display_name: display_name.clone(),
        },
    )
    .unwrap();
    assert_eq!(renamed.record.display_name, display_name);
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        renamed.record
    );
    assert_eq!(
        rename_app(
            data.path(),
            &RenameRequest {
                app_id: original.record.app_id,
                expected_generation: 2,
                display_name: format!("{display_name}x"),
            }
        )
        .unwrap_err(),
        "INVALID_PARAMS"
    );
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        renamed.record
    );
}

#[test]
fn user_given_an_installed_revision_when_exporting_then_receives_an_importable_package_without_private_state(
) {
    let data = TempDir::new().unwrap();
    let selected = TempDir::new().unwrap();
    fs::write(selected.path().join("existing.txt"), "keep").unwrap();
    let first = candidate(data.path(), "source", "1.0.0");
    let original = install(data.path(), &first);
    let app = data.path().join("miniapps").join(&original.record.app_id);
    fs::create_dir(app.join("state")).unwrap();
    fs::write(app.join("state/app.json"), "private-user-data").unwrap();
    let request = ExportRequest {
        app_id: original.record.app_id.clone(),
        expected_generation: 1,
    };
    let exported = selected.path().join("demo.miniapp");
    assert_eq!(
        export_package(data.path(), &request, &exported).unwrap(),
        "demo.miniapp"
    );
    let mut archive = zip::ZipArchive::new(fs::File::open(&exported).unwrap()).unwrap();
    assert!(archive.by_name("manifest.json").is_ok());
    assert!(archive.by_name("app/index.html").is_ok());
    assert_eq!(archive.len(), 2);
    drop(archive);
    let original_export = fs::read(&exported).unwrap();
    assert_eq!(
        export_package(data.path(), &request, &exported).unwrap_err(),
        "FILE_EXISTS"
    );
    assert_eq!(fs::read(&exported).unwrap(), original_export);
    let imported = import_package(data.path(), &exported).unwrap();
    assert_eq!(imported.digest, first.digest);
    let copy = install(data.path(), &imported);
    assert_ne!(copy.record.app_id, original.record.app_id);
    assert!(!copy.record.enabled);
    assert!(copy.record.grants.permissions.is_empty());
    assert_eq!(
        fs::read(selected.path().join("existing.txt")).unwrap(),
        b"keep"
    );
    let entries = fs::read_dir(selected.path()).unwrap().count();
    assert_eq!(
        export_package(
            data.path(),
            &ExportRequest {
                app_id: original.record.app_id,
                expected_generation: 0
            },
            selected.path()
        )
        .unwrap_err(),
        "GENERATION_CONFLICT"
    );
    assert_eq!(fs::read_dir(selected.path()).unwrap().count(), entries);
}

#[test]
fn user_given_a_maximum_length_resource_when_exporting_then_reimports_the_complete_package_with_the_same_digest(
) {
    let data = TempDir::new().unwrap();
    candidate(data.path(), "source", "1.0.0");
    let resource = format!("{}/{}.txt", "a".repeat(115), "b".repeat(120));
    assert_eq!(resource.len(), 240);
    let asset = data
        .path()
        .join("miniapps/source/revisions/source/app")
        .join(&resource);
    fs::create_dir_all(asset.parent().unwrap()).unwrap();
    fs::write(&asset, "retained resource").unwrap();
    let original = inspect_packages(data.path()).unwrap().packages.remove(0);
    let installed = install(data.path(), &original);
    let selected = data.path().join("complete.miniapp");
    export_package(
        data.path(),
        &ExportRequest {
            app_id: installed.record.app_id,
            expected_generation: 1,
        },
        &selected,
    )
    .unwrap();
    let imported = import_package(data.path(), &selected).unwrap();
    assert_eq!(imported.digest, original.digest);
    assert!(imported.files.contains(&resource));
}

#[test]
fn user_cannot_inherit_another_installations_identity_by_claiming_the_same_manifest_id() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let one = install(data.path(), &package);
    let two = install(data.path(), &package);
    assert_ne!(one.record.app_id, two.record.app_id);
    assert_eq!(list_installed(data.path()).unwrap().apps.len(), 2);
}

#[test]
fn user_cannot_install_a_package_that_changed_after_review() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    fs::write(
        data.path()
            .join("miniapps/source/revisions/source/app/index.html"),
        "changed",
    )
    .unwrap();
    assert_eq!(
        install_package(
            data.path(),
            &InstallRequest {
                package_path: package.package_path,
                digest: package.digest
            }
        )
        .unwrap_err(),
        "STALE_RESULT"
    );
    assert!(list_installed(data.path()).unwrap().apps.is_empty());
}

#[test]
fn user_updates_and_rolls_back_code_without_changing_saved_data_or_losing_revisions() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "first", "1.0.0");
    let installed = install(data.path(), &first);
    let app = data.path().join("miniapps").join(&installed.record.app_id);
    fs::create_dir(app.join("state")).unwrap();
    fs::write(
        app.join("state/app.json"),
        "user data remains byte-identical",
    )
    .unwrap();
    let second = candidate(data.path(), "second", "1.1.0");
    let updated = update_package(
        data.path(),
        &UpdateRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            package_path: second.package_path.clone(),
            digest: second.digest.clone(),
        },
    )
    .unwrap();
    assert_eq!(updated.record.generation, 2);
    assert_eq!(updated.record.active_revision, second.digest);
    assert_eq!(updated.revisions.len(), 2);
    let rolled_back = rollback_package(
        data.path(),
        &RollbackRequest {
            app_id: installed.record.app_id,
            expected_generation: 2,
            revision: first.digest,
        },
    )
    .unwrap();
    assert_eq!(rolled_back.record.generation, 3);
    assert_eq!(rolled_back.package.manifest["version"], "1.0.0");
    assert_eq!(rolled_back.revisions.len(), 2);
    assert_eq!(
        fs::read_to_string(app.join("state/app.json")).unwrap(),
        "user data remains byte-identical"
    );
}

#[test]
fn user_cannot_overwrite_a_newer_selection_from_a_stale_settings_page() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &first);
    let error = rollback_package(
        data.path(),
        &RollbackRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 0,
            revision: first.digest,
        },
    )
    .unwrap_err();
    assert_eq!(error, "GENERATION_CONFLICT");
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        installed.record
    );
}

#[test]
fn user_keeps_the_current_version_when_an_update_changes_identity_or_data_schema() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "first", "1.0.0");
    let installed = install(data.path(), &first);
    for (field, value, error) in [
        ("id", json!("other.app"), "APP_ID_MISMATCH"),
        ("data", json!({"schemaVersion":2}), "DATA_SCHEMA_MISMATCH"),
    ] {
        let mut second = candidate(data.path(), "second", "1.1.0");
        second.manifest[field] = value;
        let path = data
            .path()
            .join("miniapps/second/revisions/source/manifest.json");
        fs::write(path, serde_json::to_vec(&second.manifest).unwrap()).unwrap();
        second = inspect_packages(data.path())
            .unwrap()
            .packages
            .into_iter()
            .find(|p| p.package_path.starts_with("second/"))
            .unwrap();
        assert_eq!(
            update_package(
                data.path(),
                &UpdateRequest {
                    app_id: installed.record.app_id.clone(),
                    expected_generation: 1,
                    package_path: second.package_path,
                    digest: second.digest,
                }
            )
            .unwrap_err(),
            error
        );
        assert_eq!(
            list_installed(data.path()).unwrap().apps[0].record,
            installed.record
        );
    }
}

#[test]
fn user_sees_unknown_record_versions_as_unavailable_without_rewriting_their_bytes() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &first);
    let path = data
        .path()
        .join("miniapps")
        .join(&installed.record.app_id)
        .join("app.json");
    let mut record: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    record["formatVersion"] = json!(99);
    let bytes = serde_json::to_vec(&record).unwrap();
    fs::write(&path, &bytes).unwrap();
    let list = list_installed(data.path()).unwrap();
    assert!(list.apps.is_empty());
    assert_eq!(list.diagnostics[0].code, "UNSUPPORTED_RECORD");
    assert_eq!(fs::read(path).unwrap(), bytes);
}

#[test]
fn user_keeps_the_active_revision_when_a_retained_revision_is_damaged() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "first", "1.0.0");
    let installed = install(data.path(), &first);
    let second = candidate(data.path(), "second", "1.1.0");
    let updated = update_package(
        data.path(),
        &UpdateRequest {
            app_id: installed.record.app_id.clone(),
            expected_generation: 1,
            package_path: second.package_path,
            digest: second.digest,
        },
    )
    .unwrap();
    fs::write(
        data.path()
            .join("miniapps")
            .join(&installed.record.app_id)
            .join("revisions")
            .join(&first.digest[7..])
            .join("app/index.html"),
        "tampered",
    )
    .unwrap();
    assert_eq!(
        rollback_package(
            data.path(),
            &RollbackRequest {
                app_id: installed.record.app_id,
                expected_generation: 2,
                revision: first.digest
            }
        )
        .unwrap_err(),
        "REVISION_DAMAGED"
    );
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        updated.record
    );
}

#[test]
fn user_keeps_the_last_complete_installation_when_an_unfinished_stage_is_present() {
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &first);
    let staging = data
        .path()
        .join("miniapps")
        .join(&installed.record.app_id)
        .join("staging/interrupted");
    fs::create_dir_all(&staging).unwrap();
    fs::write(staging.join("manifest.json"), "partial").unwrap();
    let list = list_installed(data.path()).unwrap();
    assert_eq!(list.apps[0].record, installed.record);
    assert!(list
        .diagnostics
        .iter()
        .any(|d| d.code == "INCOMPLETE_OPERATION"));
    assert_eq!(
        fs::read_to_string(staging.join("manifest.json")).unwrap(),
        "partial"
    );
}

#[test]
fn user_cannot_change_an_installation_while_another_process_holds_the_management_lock() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &package);
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(data.path().join("miniapps/.management.lock"))
        .unwrap();
    lock.try_lock().unwrap();
    let request = RollbackRequest {
        app_id: installed.record.app_id.clone(),
        expected_generation: 1,
        revision: package.digest,
    };
    assert_eq!(
        rollback_package(data.path(), &request).unwrap_err(),
        "MINIAPP_SCAN_BUSY"
    );
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        installed.record
    );
    drop(lock);
    assert_eq!(
        rollback_package(data.path(), &request)
            .unwrap()
            .record
            .generation,
        2
    );
}

#[cfg(windows)]
#[test]
fn user_keeps_the_old_selection_when_windows_refuses_the_final_atomic_replacement() {
    use std::os::windows::fs::OpenOptionsExt;
    let data = TempDir::new().unwrap();
    let first = candidate(data.path(), "first", "1.0.0");
    let installed = install(data.path(), &first);
    let second = candidate(data.path(), "second", "1.1.0");
    let record_path = data
        .path()
        .join("miniapps")
        .join(&installed.record.app_id)
        .join("app.json");
    let record_bytes = fs::read(&record_path).unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(3)
        .open(&record_path)
        .unwrap();
    let request = UpdateRequest {
        app_id: installed.record.app_id.clone(),
        expected_generation: 1,
        package_path: second.package_path,
        digest: second.digest,
    };
    assert_eq!(
        update_package(data.path(), &request).unwrap_err(),
        "MINIAPP_IO"
    );
    assert_eq!(fs::read(&record_path).unwrap(), record_bytes);
    let list = list_installed(data.path()).unwrap();
    assert_eq!(list.apps[0].record, installed.record);
    assert_eq!(list.apps[0].revisions.len(), 2);
    assert!(list
        .diagnostics
        .iter()
        .any(|d| d.code == "INCOMPLETE_OPERATION"));
    drop(held);
    assert_eq!(
        update_package(data.path(), &request)
            .unwrap()
            .record
            .generation,
        2
    );
}

#[test]
fn user_cannot_install_incompatible_or_invalid_declarations_by_bypassing_frontend_checks() {
    for (field, value, error) in [
        ("hostApi", json!("^9.0.0"), "HOST_INCOMPATIBLE"),
        ("permissions", json!(["shell:execute"]), "INVALID_MANIFEST"),
        (
            "requires",
            json!({"missing.service":"^1.0.0"}),
            "HOST_INCOMPATIBLE",
        ),
    ] {
        let data = TempDir::new().unwrap();
        let mut package = candidate(data.path(), "source", "1.0.0");
        package.manifest[field] = value;
        fs::write(
            data.path()
                .join("miniapps/source/revisions/source/manifest.json"),
            serde_json::to_vec(&package.manifest).unwrap(),
        )
        .unwrap();
        package = inspect_packages(data.path()).unwrap().packages.remove(0);
        assert_eq!(
            install_package(
                data.path(),
                &InstallRequest {
                    package_path: package.package_path,
                    digest: package.digest
                }
            )
            .unwrap_err(),
            error
        );
        assert!(list_installed(data.path()).unwrap().apps.is_empty());
    }
}

#[test]
fn user_stops_new_writes_at_the_interrupted_operation_limit_without_removing_data() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &package);
    let staging = data
        .path()
        .join("miniapps")
        .join(&installed.record.app_id)
        .join("staging");
    for index in 0..32 {
        fs::write(staging.join(format!("pending-{index}.json")), "partial").unwrap();
    }
    assert_eq!(
        rollback_package(
            data.path(),
            &RollbackRequest {
                app_id: installed.record.app_id.clone(),
                expected_generation: 1,
                revision: package.digest
            }
        )
        .unwrap_err(),
        "STORAGE_LIMIT"
    );
    assert_eq!(fs::read_dir(staging).unwrap().count(), 32);
    assert_eq!(
        list_installed(data.path()).unwrap().apps[0].record,
        installed.record
    );
}

#[test]
fn user_stops_new_installations_at_the_storage_limit_without_pruning_old_content() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    let installed = install(data.path(), &package);
    let app = data.path().join("miniapps").join(&installed.record.app_id);
    fs::create_dir(app.join("state")).unwrap();
    let large = app.join("state/retained.bin");
    fs::File::create(&large)
        .unwrap()
        .set_len(256 * 1024 * 1024)
        .unwrap();
    assert_eq!(
        install_package(
            data.path(),
            &InstallRequest {
                package_path: package.package_path,
                digest: package.digest
            }
        )
        .unwrap_err(),
        "STORAGE_LIMIT"
    );
    assert_eq!(fs::metadata(large).unwrap().len(), 256 * 1024 * 1024);
    assert_eq!(list_installed(data.path()).unwrap().apps.len(), 1);
}

#[test]
fn user_still_sees_valid_installations_when_damaged_revisions_exceed_the_diagnostic_limit() {
    let data = TempDir::new().unwrap();
    let package = candidate(data.path(), "source", "1.0.0");
    for _ in 0..18 {
        let installed = install(data.path(), &package);
        let revisions = data
            .path()
            .join("miniapps")
            .join(installed.record.app_id)
            .join("revisions");
        for index in 0..31 {
            fs::create_dir(revisions.join(format!("{index:064x}"))).unwrap();
        }
    }
    let list = list_installed(data.path()).unwrap();
    assert!(!list.apps.is_empty());
    assert!(list.diagnostics.len() <= 512);
    assert!(list.truncated);
}

#[test]
fn user_reviews_an_imported_copy_after_the_selected_source_changes_without_installing_it() {
    let external = TempDir::new().unwrap();
    let original = candidate(external.path(), "source", "1.0.0");
    let source = external.path().join("miniapps/source/revisions/source");
    let selected = external.path().join("demo.miniapp");
    package_file(&source, &selected);
    let destination = TempDir::new().unwrap();
    let data = destination.path().join("new-data");
    let imported = import_package(&data, &selected).unwrap();
    assert_eq!(imported.digest, original.digest);
    assert_ne!(imported.package_path, original.package_path);
    fs::write(&selected, "later source edit").unwrap();
    let reviewed = inspect_packages(&data).unwrap();
    assert_eq!(reviewed.packages.len(), 1);
    assert_eq!(reviewed.packages[0].digest, original.digest);
    assert!(list_installed(&data).unwrap().apps.is_empty());
    let installed = install(&data, &imported);
    assert_eq!(installed.record.active_revision, imported.digest);
    assert!(!installed.record.enabled);
}

#[test]
fn user_keeps_invalid_selected_content_unchanged_without_creating_an_import_directory() {
    let external = TempDir::new().unwrap();
    candidate(external.path(), "source", "1.0.0");
    let source = external.path().join("miniapps/source/revisions/source");
    fs::write(source.join("manifest.json"), "{}").unwrap();
    let selected = external.path().join("demo.miniapp");
    package_file(&source, &selected);
    let original = fs::read(&selected).unwrap();
    let destination = TempDir::new().unwrap();
    let data = destination.path().join("new-data");
    assert_eq!(
        import_package(&data, &selected).unwrap_err(),
        "INVALID_MANIFEST"
    );
    assert!(!data.exists());
    assert_eq!(fs::read(&selected).unwrap(), original);
}

#[cfg(windows)]
#[test]
fn user_given_a_linked_package_when_importing_then_rejects_it_without_creating_an_application() {
    let external = TempDir::new().unwrap();
    candidate(external.path(), "source", "1.0.0");
    let package = external.path().join("demo.miniapp");
    package_file(
        &external.path().join("miniapps/source/revisions/source"),
        &package,
    );
    let selected = external.path().join("selected-link.miniapp");
    std::os::windows::fs::symlink_file(&package, &selected).unwrap();
    let destination = TempDir::new().unwrap();
    assert_eq!(
        import_package(destination.path(), &selected).unwrap_err(),
        "UNSAFE_PACKAGE"
    );
    assert!(!destination.path().join("miniapps").exists());
}

#[test]
fn user_given_an_unsafe_or_oversized_archive_when_importing_then_preserves_the_catalog_and_selected_file(
) {
    for entries in [
        vec![("../outside", b"bad".to_vec())],
        vec![("app/../outside", b"bad".to_vec())],
        vec![("app/one", b"a".to_vec()), ("app/ONE", b"b".to_vec())],
        vec![("app/a/one", b"a".to_vec()), ("app/A/two", b"b".to_vec())],
        vec![("app/CON", b"bad".to_vec())],
        vec![("state/app.json", b"private".to_vec())],
        vec![("app/large", vec![0; MAX_PACKAGE_BYTES as usize + 1])],
    ] {
        let external = TempDir::new().unwrap();
        let selected = external.path().join("bad.miniapp");
        let mut zip = zip::ZipWriter::new(fs::File::create(&selected).unwrap());
        for (name, bytes) in entries {
            zip.start_file(
                name,
                zip::write::SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
        let original = fs::read(&selected).unwrap();
        let data = external.path().join("data");
        let error = import_package(&data, &selected).unwrap_err();
        assert!(
            ["UNSAFE_PACKAGE", "PACKAGE_LIMIT"].contains(&error),
            "{error}"
        );
        assert!(!data.exists());
        assert_eq!(fs::read(&selected).unwrap(), original);
        assert!(!external.path().join("outside").exists());
    }
}

#[test]
fn user_given_an_incomplete_package_when_importing_then_sees_an_error_without_installing_partial_code(
) {
    let external = TempDir::new().unwrap();
    candidate(external.path(), "source", "1.0.0");
    let selected = external.path().join("truncated.miniapp");
    package_file(
        &external.path().join("miniapps/source/revisions/source"),
        &selected,
    );
    let mut bytes = fs::read(&selected).unwrap();
    bytes.truncate(bytes.len() - 5);
    fs::write(&selected, &bytes).unwrap();
    let data = external.path().join("data");
    assert_eq!(
        import_package(&data, &selected).unwrap_err(),
        "INVALID_PACKAGE"
    );
    assert!(!data.exists());
}

#[test]
fn user_sees_a_bounded_installation_list_after_restoring_more_apps_than_the_supported_limit() {
    let source = TempDir::new().unwrap();
    let package = candidate(source.path(), "source", "1.0.0");
    let installed = install(source.path(), &package);
    let manifest = fs::read(
        source
            .path()
            .join("miniapps/source/revisions/source/manifest.json"),
    )
    .unwrap();
    let restored = TempDir::new().unwrap();
    for _ in 0..65 {
        let mut record = installed.record.clone();
        record.app_id = uuid::Uuid::new_v4().to_string();
        let directory = restored.path().join("miniapps").join(&record.app_id);
        let revision = directory.join("revisions").join(&package.digest[7..]);
        fs::create_dir_all(revision.join("app")).unwrap();
        fs::write(revision.join("manifest.json"), &manifest).unwrap();
        fs::write(revision.join("app/index.html"), "<main>1.0.0</main>").unwrap();
        fs::write(
            directory.join("app.json"),
            serde_json::to_vec(&record).unwrap(),
        )
        .unwrap();
    }
    let list = list_installed(restored.path()).unwrap();
    assert_eq!(list.apps.len(), 64);
    assert!(list.truncated);
    assert_eq!(
        fs::read_dir(restored.path().join("miniapps"))
            .unwrap()
            .count(),
        65
    );
}
