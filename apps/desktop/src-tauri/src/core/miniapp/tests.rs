use super::*;
use std::fs;
use tempfile::TempDir;

fn package(data: &Path, name: &str, revision: &str) -> std::path::PathBuf {
    let root = data
        .join("miniapps")
        .join(name)
        .join("revisions")
        .join(revision);
    fs::create_dir_all(root.join("app")).expect("package");
    fs::write(root.join("manifest.json"), r#"{"manifestVersion":1,"id":"local.demo","name":"Demo","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"contributes":{"entries":[{"id":"main","title":"Demo","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}}"#).expect("manifest");
    fs::write(root.join("app/index.html"), "<main>Demo</main>").expect("html");
    root
}

#[test]
fn user_sees_package_inventory_and_digest_without_installation_or_side_effects() {
    let data = TempDir::new().expect("data");
    package(data.path(), "app-demo", "first");
    let result = inspect_packages(data.path()).expect("inspection");
    assert_eq!(result.packages.len(), 1);
    assert_eq!(result.packages[0].package_path, "app-demo/revisions/first");
    assert_eq!(result.packages[0].files, ["index.html"]);
    assert_eq!(result.packages[0].manifest["name"], "Demo");
    assert_eq!(result.packages[0].digest.len(), 71);
    assert!(!data.path().join("miniapps/app-demo/app.json").exists());
    let wire = serde_json::to_value(result).expect("wire");
    assert!(wire["packages"][0].get("enabled").is_none());
    assert!(wire["packages"][0].get("appId").is_none());
}

#[test]
fn user_sees_all_revisions_without_an_implicitly_selected_current_version() {
    let data = TempDir::new().expect("data");
    package(data.path(), "app-demo", "first");
    package(data.path(), "app-demo", "second");
    let result = inspect_packages(data.path()).expect("inspection");
    assert_eq!(result.packages.len(), 2);
    assert_eq!(result.packages[0].digest, result.packages[1].digest);
}

#[test]
fn user_sees_a_new_digest_when_any_package_resource_changes() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "app-demo", "first");
    let before = inspect_packages(data.path())
        .expect("before")
        .packages
        .remove(0);
    fs::write(root.join("app/index.html"), "<main>Changed</main>").expect("edit");
    let after = inspect_packages(data.path())
        .expect("after")
        .packages
        .remove(0);
    assert_ne!(before.digest, after.digest);
}

#[test]
fn user_prepares_the_selected_entry_with_the_exact_bytes_and_native_parameters() {
    let data = TempDir::new().expect("data");
    package(data.path(), "app-demo", "first");
    let candidate = inspect_packages(data.path())
        .expect("inspection")
        .packages
        .remove(0);
    let request = prepare::EntryRequest {
        package_path: candidate.package_path,
        digest: candidate.digest,
        entry_id: "main".into(),
        mode: "standalone_tool".into(),
        arguments: None,
        fixed_bindings: None,
    };
    let entry = prepare::prepare_entry(data.path(), &request).expect("prepared entry");
    assert_eq!(entry.html, "<main>Demo</main>");
    assert_eq!(entry.parameters, serde_json::json!({}));
    assert_eq!(entry.entry, "index.html");
    assert!(!data.path().join("miniapps/app-demo/app.json").exists());
}

#[test]
fn user_cannot_prepare_changed_packages_or_unregistered_surfaces() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "app-demo", "first");
    let candidate = inspect_packages(data.path())
        .expect("inspection")
        .packages
        .remove(0);
    let mut request = prepare::EntryRequest {
        package_path: candidate.package_path,
        digest: candidate.digest,
        entry_id: "main".into(),
        mode: "conversation_app".into(),
        arguments: None,
        fixed_bindings: None,
    };
    assert_eq!(
        prepare::prepare_entry(data.path(), &request).unwrap_err(),
        "MODE_UNSUPPORTED"
    );
    request.mode = "standalone_tool".into();
    fs::write(root.join("app/index.html"), "<main>Changed</main>").expect("edit");
    assert_eq!(
        prepare::prepare_entry(data.path(), &request).unwrap_err(),
        "STALE_RESULT"
    );
    request.package_path = "../outside/revisions/first".into();
    assert_eq!(
        prepare::prepare_entry(data.path(), &request).unwrap_err(),
        "INVALID_PARAMS"
    );
}

#[test]
fn user_cannot_override_a_fixed_parameter_even_when_calling_native_preparation_directly() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "app-demo", "first");
    let mut manifest: Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).expect("read")).expect("json");
    manifest["contributes"]["entries"][0]["parameters"] = serde_json::json!({
        "schema": {"type":"object", "properties":{"currency":{"type":"string"}}, "additionalProperties":false, "required":["currency"]}
    });
    fs::write(
        root.join("manifest.json"),
        serde_json::to_vec(&manifest).expect("json"),
    )
    .expect("write");
    let candidate = inspect_packages(data.path())
        .expect("inspection")
        .packages
        .remove(0);
    let mut request = prepare::EntryRequest {
        package_path: candidate.package_path,
        digest: candidate.digest,
        entry_id: "main".into(),
        mode: "standalone_tool".into(),
        arguments: Some(serde_json::json!({"currency":"CNY"})),
        fixed_bindings: Some(serde_json::json!({"currency":"CNY"})),
    };
    assert_eq!(
        prepare::prepare_entry(data.path(), &request).unwrap_err(),
        "FIXED_PARAM"
    );
    request.arguments = None;
    assert_eq!(
        prepare::prepare_entry(data.path(), &request)
            .expect("prepared")
            .parameters,
        serde_json::json!({"currency":"CNY"})
    );
}

#[test]
fn user_receives_the_same_fixed_field_order_for_unicode_names_in_both_runtimes() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "app-demo", "first");
    let mut manifest: Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).expect("read")).expect("json");
    manifest["contributes"]["entries"][0]["parameters"] = serde_json::json!({
        "schema": {"type":"object", "properties":{"\u{e000}":{"type":"integer"},"\u{1f600}":{"type":"integer"}}, "additionalProperties":false}
    });
    fs::write(
        root.join("manifest.json"),
        serde_json::to_vec(&manifest).expect("json"),
    )
    .expect("write");
    let candidate = inspect_packages(data.path())
        .expect("inspection")
        .packages
        .remove(0);
    let request = prepare::EntryRequest {
        package_path: candidate.package_path,
        digest: candidate.digest,
        entry_id: "main".into(),
        mode: "standalone_tool".into(),
        arguments: None,
        fixed_bindings: Some(serde_json::json!({"\u{e000}":1,"\u{1f600}":2})),
    };
    assert_eq!(
        prepare::prepare_entry(data.path(), &request)
            .expect("prepared")
            .fixed_keys,
        ["\u{1f600}", "\u{e000}"]
    );
}

#[test]
fn user_sees_a_damaged_package_reported_without_losing_other_packages() {
    let data = TempDir::new().expect("data");
    package(data.path(), "good", "first");
    let bad = package(data.path(), "bad", "first");
    fs::write(bad.join("manifest.json"), "not json secret contents").expect("invalid");
    let result = inspect_packages(data.path()).expect("inspection");
    assert_eq!(result.packages.len(), 1);
    assert_eq!(result.diagnostics[0].code, "INVALID_MANIFEST");
    assert!(!serde_json::to_string(&result)
        .expect("wire")
        .contains("secret contents"));
}

#[test]
fn user_sees_an_empty_result_when_no_packages_exist_without_creating_directories() {
    let data = TempDir::new().expect("data");
    assert!(inspect_packages(data.path())
        .expect("inspection")
        .packages
        .is_empty());
    assert!(!data.path().join("miniapps").exists());
}

#[test]
fn user_sees_oversized_resources_rejected_before_reading_their_contents() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "large", "first");
    fs::File::create(root.join("app/large.bin"))
        .expect("large")
        .set_len(21 * 1024 * 1024)
        .expect("length");
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.packages.is_empty());
    assert_eq!(result.diagnostics[0].code, "PACKAGE_LIMIT");
}

#[test]
fn user_sees_deeply_nested_packages_rejected_with_bounded_traversal() {
    let data = TempDir::new().expect("data");
    let root = package(data.path(), "deep", "first");
    let nested = (0..18).fold(root.join("app"), |path, _| path.join("d"));
    fs::create_dir_all(nested).expect("nested");
    let result = inspect_packages(data.path()).expect("inspection");
    assert_eq!(result.diagnostics[0].code, "PACKAGE_LIMIT");
}

#[test]
fn user_sees_a_capped_scan_explicitly_marked_incomplete() {
    let data = TempDir::new().expect("data");
    for index in 0..33 {
        package(data.path(), "many", &format!("r{index:02}"));
    }
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.truncated);
    assert!(result.packages.len() <= 32);
    assert!(result
        .diagnostics
        .iter()
        .any(|item| item.code == "SCAN_LIMIT"));
}

#[test]
fn user_sees_an_unreadable_data_root_reported_instead_of_an_empty_success() {
    let data = TempDir::new().expect("data");
    let file = data.path().join("file");
    fs::write(&file, "not a directory").expect("file");
    assert_eq!(inspect_packages(&file).unwrap_err(), "MINIAPP_IO");
}

#[test]
fn user_gets_a_digest_independent_of_file_creation_order() {
    let data = TempDir::new().expect("data");
    let first = package(data.path(), "a", "one");
    let second = package(data.path(), "b", "one");
    fs::write(first.join("app/a.js"), "a").expect("a");
    fs::write(first.join("app/b.js"), "b").expect("b");
    fs::write(second.join("app/b.js"), "b").expect("b");
    fs::write(second.join("app/a.js"), "a").expect("a");
    let result = inspect_packages(data.path()).expect("inspection");
    assert_eq!(result.packages.len(), 2);
    assert_eq!(result.packages[0].digest, result.packages[1].digest);
    assert_eq!(result.packages[0].files, ["a.js", "b.js", "index.html"]);
}

#[test]
fn user_keeps_the_same_package_digest_across_utf8_and_utf16_filesystem_ordering() {
    let data = TempDir::new().unwrap();
    let root = package(data.path(), "unicode", "first");
    fs::write(root.join("app/\u{e000}.js"), "one").unwrap();
    fs::write(root.join("app/\u{10000}.js"), "two").unwrap();
    assert_eq!(
        inspect_packages(data.path()).unwrap().packages[0].digest,
        "sha256:24e7afa9ef7483d8bbc1c287cf569958ce1d6bf5c361fa268304acd714bcb4b7"
    );
}

#[test]
fn user_cannot_inspect_a_resource_hard_linked_to_an_external_file() {
    let data = TempDir::new().expect("data");
    let external = TempDir::new().expect("external");
    let root = package(data.path(), "demo", "first");
    fs::write(external.path().join("private.txt"), "private").expect("external");
    fs::hard_link(
        external.path().join("private.txt"),
        root.join("app/link.txt"),
    )
    .expect("hard link");
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.packages.is_empty());
    assert_eq!(result.diagnostics[0].code, "UNSAFE_PACKAGE");
}

#[cfg(windows)]
#[test]
fn user_cannot_inspect_a_windows_directory_link_to_external_content() {
    let data = TempDir::new().expect("data");
    let external = TempDir::new().expect("external");
    package(external.path(), "private", "first");
    fs::create_dir(data.path().join("miniapps")).expect("root");
    std::os::windows::fs::symlink_dir(
        external.path().join("miniapps/private"),
        data.path().join("miniapps/linked"),
    )
    .expect("directory link requires developer mode or symlink privilege");
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.packages.is_empty());
    assert_eq!(result.diagnostics[0].code, "UNSAFE_PACKAGE");
}

#[cfg(windows)]
#[test]
fn user_cannot_read_external_content_through_a_linked_resource() {
    let data = TempDir::new().expect("data");
    let external = TempDir::new().expect("external");
    let root = package(data.path(), "demo", "first");
    fs::write(external.path().join("private.txt"), "private").expect("external");
    std::os::windows::fs::symlink_file(
        external.path().join("private.txt"),
        root.join("app/linked.txt"),
    )
    .expect("file link requires developer mode or symlink privilege");
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.packages.is_empty());
    assert_eq!(result.diagnostics[0].code, "UNSAFE_PACKAGE");
}

#[cfg(unix)]
#[test]
fn user_cannot_inspect_a_link_to_another_package_directory() {
    let data = TempDir::new().expect("data");
    let external = TempDir::new().expect("external");
    package(external.path(), "private", "first");
    fs::create_dir(data.path().join("miniapps")).expect("root");
    std::os::unix::fs::symlink(
        external.path().join("miniapps/private"),
        data.path().join("miniapps/linked"),
    )
    .expect("link");
    let result = inspect_packages(data.path()).expect("inspection");
    assert!(result.packages.is_empty());
    assert_eq!(result.diagnostics[0].code, "UNSAFE_PACKAGE");
}
