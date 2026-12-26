use super::management::{self, drafts::*};
use serde_json::json;
use tempfile::TempDir;

fn new_draft() -> SaveDraftRequest {
    serde_json::from_value(json!({"manifest":{
        "manifestVersion":1,"id":"local.example","name":"Example","version":"1.0.0",
        "hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},
        "contributes":{"entries":[{"id":"main","title":"Example","defaultMode":"standalone_tool",
          "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}
    },"files":{"index.html":"<!doctype html><html><head></head><body>First</body></html>"}}))
    .unwrap()
}

#[test]
fn user_given_a_new_draft_when_saving_editing_and_publishing_then_source_survives_and_installation_starts_disabled(
) {
    let data = TempDir::new().unwrap();
    let mut input = new_draft();
    let original = save_draft(data.path(), &input).unwrap();
    assert!(management::list_installed(data.path())
        .unwrap()
        .apps
        .is_empty());
    input.draft_id = Some(original.draft_id.clone());
    input.expected_digest = Some(original.package.digest.clone());
    input.files.insert(
        "index.html".into(),
        Some("<!doctype html><body>Second</body>".into()),
    );
    let next = save_draft(data.path(), &input).unwrap();
    assert_ne!(original.package.digest, next.package.digest);
    let listed = list_drafts(data.path()).unwrap();
    assert_eq!(listed.drafts.len(), 1);
    assert_eq!(listed.drafts[0].digest, next.package.digest);
    assert_eq!(
        save_draft(data.path(), &input).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    let reopened = read_draft(data.path(), &next.draft_id).unwrap();
    assert_eq!(
        reopened.files["index.html"],
        "<!doctype html><body>Second</body>"
    );
    let installed = publish_draft(data.path(), &next.draft_id, &next.package.digest).unwrap();
    assert!(!installed.record.enabled);
    assert_eq!(installed.record.active_revision, next.package.digest);
    assert_eq!(
        publish_draft(data.path(), &next.draft_id, &next.package.digest)
            .unwrap()
            .record
            .app_id,
        installed.record.app_id
    );
    assert!(read_draft(data.path(), &next.draft_id).is_ok());
}

#[test]
fn user_given_an_installed_app_when_editing_then_publication_preserves_identity_and_rejects_a_stale_base(
) {
    let data = TempDir::new().unwrap();
    let draft = save_draft(data.path(), &new_draft()).unwrap();
    let installed = publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
    let editing = edit_app(
        data.path(),
        &installed.record.app_id,
        installed.record.generation,
    )
    .unwrap();
    let mut input = new_draft();
    input.draft_id = Some(editing.draft_id.clone());
    input.expected_digest = Some(editing.package.digest);
    input.manifest["version"] = json!("2.0.0");
    let next = save_draft(data.path(), &input).unwrap();
    let updated = publish_draft(data.path(), &next.draft_id, &next.package.digest).unwrap();
    assert_eq!(updated.record.app_id, installed.record.app_id);
    let stale = edit_app(
        data.path(),
        &updated.record.app_id,
        updated.record.generation,
    )
    .unwrap();
    management::rollback_package(
        data.path(),
        &management::RollbackRequest {
            app_id: updated.record.app_id,
            expected_generation: updated.record.generation,
            revision: installed.record.active_revision,
        },
    )
    .unwrap();
    assert_eq!(
        publish_draft(data.path(), &stale.draft_id, &stale.package.digest).unwrap_err(),
        "GENERATION_CONFLICT"
    );
    assert!(read_draft(data.path(), &stale.draft_id).is_ok());
}

#[test]
fn user_given_invalid_draft_content_when_saving_then_no_installation_or_escaping_file_is_created() {
    let data = TempDir::new().unwrap();
    let mut input = new_draft();
    input
        .files
        .insert("../escape.html".into(), Some("Bad".into()));
    assert_eq!(
        save_draft(data.path(), &input).unwrap_err(),
        "UNSAFE_PACKAGE"
    );
    assert!(!data.path().join("escape.html").exists());
    assert!(management::list_installed(data.path())
        .unwrap()
        .apps
        .is_empty());
    input.files.remove("../escape.html");
    input.manifest["contributes"]["entries"][0]["modes"]["standalone_tool"]["entry"] =
        json!("missing.html");
    assert_eq!(
        save_draft(data.path(), &input).unwrap_err(),
        "INVALID_MANIFEST"
    );
}

#[test]
fn user_given_a_draft_when_previewing_then_exact_bytes_and_parameters_are_available_without_installing(
) {
    let data = TempDir::new().unwrap();
    let draft = save_draft(data.path(), &new_draft()).unwrap();
    let (subject, prepared) = prepare_preview(
        data.path(),
        &draft.draft_id,
        &draft.package.digest,
        "main",
        "standalone_tool",
        &json!({}),
        &json!({}),
    )
    .unwrap();
    assert_eq!(subject.app_id, draft.app_id);
    assert_eq!(prepared.entry, "index.html");
    assert!(prepared.resources["index.html"].ends_with(b"</html>"));
    assert!(management::list_installed(data.path())
        .unwrap()
        .apps
        .is_empty());
    assert_eq!(
        prepare_preview(
            data.path(),
            &draft.draft_id,
            &draft.package.digest,
            "main",
            "desktop_widget",
            &json!({}),
            &json!({})
        )
        .unwrap_err(),
        "MODE_UNSUPPORTED"
    );
}

#[test]
fn user_given_an_interrupted_first_publication_when_retrying_then_the_same_reserved_application_is_published(
) {
    let data = TempDir::new().unwrap();
    let draft = save_draft(data.path(), &new_draft()).unwrap();
    let app = data.path().join("miniapps").join(&draft.app_id);
    std::fs::create_dir_all(app.join("staging").join("interrupted")).unwrap();
    std::fs::write(
        app.join("staging").join("interrupted").join("source.txt"),
        "retained",
    )
    .unwrap();
    let installed = publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
    assert_eq!(installed.record.app_id, draft.app_id);
    assert!(!installed.record.enabled);
    assert_eq!(
        std::fs::read(app.join("staging").join("interrupted").join("source.txt")).unwrap(),
        b"retained"
    );
}

#[test]
fn user_given_nested_unicode_source_when_saving_then_reopening_reads_the_same_verified_content() {
    let data = TempDir::new().unwrap();
    let mut request = new_draft();
    for name in [
        "a.css",
        "a/file.js",
        "\u{10000}.txt",
        "\u{e000}.txt",
        "assets/z.js",
        "assets/Y.js",
    ] {
        request.files.insert(name.into(), Some(name.into()));
    }
    let draft = save_draft(data.path(), &request).unwrap();
    let reopened = read_draft(data.path(), &draft.draft_id).unwrap();
    assert_eq!(reopened.files, draft.files);
    assert_eq!(reopened.package.digest, draft.package.digest);
}

#[test]
fn user_given_too_many_restored_drafts_when_listing_then_the_response_is_bounded_and_the_sources_are_retained(
) {
    let data = TempDir::new().unwrap();
    let draft = save_draft(data.path(), &new_draft()).unwrap();
    for _ in 0..70 {
        std::fs::create_dir(
            data.path()
                .join("miniapps")
                .join(format!("draft-{}", uuid::Uuid::new_v4())),
        )
        .unwrap();
    }
    let result = list_drafts(data.path()).unwrap();
    assert!(result.truncated);
    assert!(result.diagnostics.len() <= 64);
    assert!(read_draft(data.path(), &draft.draft_id).is_ok());
}
