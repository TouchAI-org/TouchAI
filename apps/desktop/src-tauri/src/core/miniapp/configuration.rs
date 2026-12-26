// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use serde_json::json;

const MAX_CONFIGURATIONS: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    format_version: u32,
    generation: u64,
    schema_digest: String,
    overrides: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub app_id: String,
    pub revision_id: String,
    pub schema_digest: String,
    pub generation: u64,
    pub overrides: Value,
    pub value: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveRequest {
    pub app_id: String,
    pub revision_id: String,
    pub schema_digest: String,
    pub expected_generation: u64,
    pub overrides: Value,
}

fn schema_digest(schema: &Value) -> InspectionResult<String> {
    fn sorted(value: &Value) -> Value {
        match value {
            Value::Object(object) => Value::Object(
                object
                    .iter()
                    .map(|(key, value)| (key.clone(), sorted(value)))
                    .collect::<std::collections::BTreeMap<_, _>>()
                    .into_iter()
                    .collect(),
            ),
            Value::Array(values) => Value::Array(values.iter().map(sorted).collect()),
            value => value.clone(),
        }
    }
    let bytes = serde_json::to_vec(&sorted(schema)).map_err(|_| "INVALID_SCHEMA")?;
    let hash: String = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(format!("sha256:{hash}"))
}

fn specification(manifest: &Value) -> InspectionResult<&Value> {
    manifest["contributes"]
        .get("settings")
        .ok_or("METHOD_UNAVAILABLE")
}

fn read_record(app: &Dir, schema: &str) -> InspectionResult<Record> {
    let name = format!("{}.json", digest(schema)?);
    if missing(app, "configuration")? {
        return Ok(Record {
            format_version: 1,
            generation: 0,
            schema_digest: schema.into(),
            overrides: json!({}),
        });
    }
    let directory = open_directory(app, "configuration")?;
    if missing(&directory, &name)? {
        return Ok(Record {
            format_version: 1,
            generation: 0,
            schema_digest: schema.into(),
            overrides: json!({}),
        });
    }
    let record: Record = serde_json::from_value(instances::read_json(&directory, &name)?)
        .map_err(|_| "INVALID_RECORD")?;
    if record.schema_digest != schema
        || record.generation == 0
        || record.generation > MAX_GENERATION
        || !record.overrides.is_object()
    {
        return Err("INVALID_RECORD");
    }
    Ok(record)
}

fn snapshot(
    app: &Dir,
    app_id: &str,
    revision_id: &str,
    manifest: &Value,
) -> InspectionResult<Snapshot> {
    let specification = specification(manifest)?;
    let schema = schema_digest(&specification["schema"])?;
    let record = read_record(app, &schema)?;
    parameters::ParameterResolver::new(&specification["schema"], Some(&record.overrides))
        .map_err(|_| "INVALID_RECORD")?;
    let resolver = parameters::ParameterResolver::new(
        &specification["schema"],
        specification.get("defaults"),
    )?;
    let value = match resolver.resolve(Some(&record.overrides), None) {
        Ok(value) => Some(value),
        Err("INVALID_PARAMS") => None,
        Err(_) => return Err("INVALID_RECORD"),
    };
    Ok(Snapshot {
        app_id: app_id.into(),
        revision_id: revision_id.into(),
        schema_digest: schema,
        generation: record.generation,
        overrides: record.overrides,
        value,
    })
}

pub fn read(data_root: &Path, app_id: &str, revision_id: &str) -> InspectionResult<Snapshot> {
    identity(app_id)?;
    digest(revision_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, app_id)?;
    let installed = load_app(&app, app_id, &mut budget())?;
    if installed.record.active_revision != revision_id {
        return Err("STALE_RESULT");
    }
    snapshot(&app, app_id, revision_id, &installed.package.manifest)
}

pub fn read_guest(
    data_root: &Path,
    subject: &instances::InstanceRecord,
) -> InspectionResult<Snapshot> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    instances::authorize(&app, subject, "configuration:read")?;
    let package = revision(&app, &subject.revision_id, &mut budget())?;
    let result = snapshot(
        &app,
        &subject.app_id,
        &subject.revision_id,
        &package.manifest,
    )?;
    if result.value.is_none() {
        return Err("CONFIGURATION_REQUIRED");
    }
    Ok(result)
}

pub fn save(data_root: &Path, request: &SaveRequest) -> InspectionResult<Snapshot> {
    identity(&request.app_id)?;
    digest(&request.revision_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &request.app_id)?;
    let installed = load_app(&app, &request.app_id, &mut budget())?;
    if installed.record.active_revision != request.revision_id {
        return Err("STALE_RESULT");
    }
    let current = snapshot(
        &app,
        &request.app_id,
        &request.revision_id,
        &installed.package.manifest,
    )?;
    if current.schema_digest != request.schema_digest
        || current.generation != request.expected_generation
    {
        return Err("GENERATION_CONFLICT");
    }
    let specification = specification(&installed.package.manifest)?;
    parameters::ParameterResolver::new(&specification["schema"], specification.get("defaults"))?
        .resolve(Some(&request.overrides), None)?;
    if current.generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    let directory = ensure_directory(&app, "configuration")?;
    let filename = format!("{}.json", digest(&current.schema_digest)?);
    let (names, truncated) = children(&directory, MAX_CONFIGURATIONS, &mut budget())?;
    if truncated || (names.len() >= MAX_CONFIGURATIONS && missing(&directory, &filename)?) {
        return Err("STORAGE_LIMIT");
    }
    let record = Record {
        format_version: 1,
        generation: current.generation + 1,
        schema_digest: current.schema_digest,
        overrides: request.overrides.clone(),
    };
    capacity(&root, MAX_MANIFEST_BYTES)?;
    instances::write_json(
        &app,
        &directory,
        &filename,
        &serde_json::to_value(record).map_err(|_| "INVALID_RECORD")?,
    )?;
    snapshot(
        &app,
        &request.app_id,
        &request.revision_id,
        &installed.package.manifest,
    )
}

pub(super) fn validate_backup(app: &Dir) -> InspectionResult<()> {
    if missing(app, "configuration")? {
        return Ok(());
    }
    let directory = open_directory(app, "configuration")?;
    let (files, truncated) = children(&directory, MAX_CONFIGURATIONS, &mut budget())?;
    if truncated {
        return Err("STORAGE_LIMIT");
    }
    let revisions = open_directory(app, "revisions")?;
    let (revision_names, truncated) = children(&revisions, MAX_PACKAGES, &mut budget())?;
    if truncated {
        return Err("STORAGE_LIMIT");
    }
    let mut schemas = std::collections::BTreeMap::new();
    for name in revision_names {
        let package = revision(
            app,
            &format!("sha256:{}", name.to_str().ok_or("INVALID_RECORD")?),
            &mut budget(),
        )?;
        if let Ok(settings) = specification(&package.manifest) {
            schemas
                .entry(schema_digest(&settings["schema"])?)
                .or_insert_with(Vec::new)
                .push(settings.clone());
        }
    }
    for name in files {
        let hash = name
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
            .ok_or("INVALID_RECORD")?;
        let key = format!("sha256:{hash}");
        let record = read_record(app, &key)?;
        if !schemas.get(&key).is_some_and(|versions| {
            versions.iter().any(|settings| {
                parameters::ParameterResolver::new(&settings["schema"], settings.get("defaults"))
                    .and_then(|resolver| resolver.resolve(Some(&record.overrides), None))
                    .is_ok()
            })
        }) {
            return Err("INVALID_RECORD");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_given_saved_overrides_when_defaults_and_property_order_change_then_current_and_retained_views_use_their_own_defaults(
    ) {
        let data = tempfile::tempdir().unwrap();
        let mut input: drafts::SaveDraftRequest = serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.defaults","name":"Defaults","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["configuration:read"],
                "contributes":{"entries":[{"id":"main","title":"Defaults","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}],
                    "settings":{"schema":{"type":"object","properties":{"currency":{"type":"string","enum":["CNY","USD"]},"limit":{"type":"integer","minimum":1}},"required":["currency","limit"],"additionalProperties":false},"defaults":{"currency":"CNY","limit":10}}}},
            "files":{"index.html":"<!doctype html><body>Defaults</body>"}
        })).unwrap();
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let installed =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let enabled = set_enabled(
            data.path(),
            &EnableRequest {
                app_id: installed.record.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["configuration:read".into()],
            },
        )
        .unwrap();
        let subject = instances::open_instance(data.path(), &serde_json::from_value(json!({"appId":enabled.record.app_id,"revisionId":enabled.record.active_revision,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
        let initial = read(data.path(), &subject.app_id, &subject.revision_id).unwrap();
        let saved = save(
            data.path(),
            &SaveRequest {
                app_id: subject.app_id.clone(),
                revision_id: subject.revision_id.clone(),
                schema_digest: initial.schema_digest.clone(),
                expected_generation: 0,
                overrides: json!({"currency":"USD"}),
            },
        )
        .unwrap();
        let editing =
            drafts::edit_app(data.path(), &subject.app_id, enabled.record.generation).unwrap();
        input.draft_id = Some(editing.draft_id);
        input.expected_digest = Some(editing.package.digest);
        input.manifest["version"] = json!("1.1.0");
        let properties = input.manifest["contributes"]["settings"]["schema"]["properties"]
            .as_object_mut()
            .unwrap();
        let currency = properties.remove("currency").unwrap();
        properties.insert("currency".into(), currency);
        input.manifest["contributes"]["settings"]["defaults"]["limit"] = json!(20);
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let updated =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let current = read(
            data.path(),
            &subject.app_id,
            &updated.record.active_revision,
        )
        .unwrap();
        assert_eq!(current.schema_digest, saved.schema_digest);
        assert_eq!(current.generation, saved.generation);
        assert_eq!(current.overrides, json!({"currency":"USD"}));
        assert_eq!(current.value, Some(json!({"currency":"USD","limit":20})));
        assert_eq!(
            read_guest(data.path(), &subject).unwrap().value,
            Some(json!({"currency":"USD","limit":10}))
        );
        input.expected_digest = Some(draft.package.digest);
        input.manifest["version"] = json!("1.2.0");
        input.manifest["contributes"]["settings"]["defaults"]
            .as_object_mut()
            .unwrap()
            .remove("limit");
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let updated =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let incomplete = read(
            data.path(),
            &subject.app_id,
            &updated.record.active_revision,
        )
        .unwrap();
        assert_eq!(incomplete.generation, saved.generation);
        assert_eq!(incomplete.overrides, saved.overrides);
        assert!(incomplete.value.is_none());
        assert_eq!(
            read_guest(data.path(), &subject).unwrap().value,
            Some(json!({"currency":"USD","limit":10}))
        );
        let backup = backup::prepare_export(data.path()).unwrap();
        std::fs::write(backup.database_path(), b"database fixture").unwrap();
        backup
            .finish(&data.path().join("defaults.touchai"))
            .unwrap();
    }

    #[test]
    fn user_given_declared_settings_when_saving_and_updating_then_conflicts_and_rollback_preserve_configuration(
    ) {
        let data = tempfile::tempdir().unwrap();
        let mut input: drafts::SaveDraftRequest = serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.configurable","name":"Configuration","version":"1.0.0","hostApi":"^1.0.0",
                "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["configuration:read"],
                "extensions":{"org.example.catalog":{"category":"test"}},
                "contributes":{"entries":[{"id":"main","title":"Configuration","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}],
                    "settings":{"schema":{"type":"object","properties":{"currency":{"type":"string","enum":["CNY","USD"]}},"required":["currency"],"additionalProperties":false},"defaults":{"currency":"CNY"}}}},
            "files":{"index.html":"<!doctype html><body>Configuration</body>"}
        })).unwrap();
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let installed =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let original = read(
            data.path(),
            &installed.record.app_id,
            &installed.record.active_revision,
        )
        .unwrap();
        assert_eq!(original.value, Some(json!({"currency":"CNY"})));
        let request = SaveRequest {
            app_id: original.app_id.clone(),
            revision_id: original.revision_id.clone(),
            schema_digest: original.schema_digest.clone(),
            expected_generation: 0,
            overrides: json!({"currency":"USD"}),
        };
        let saved = save(data.path(), &request).unwrap();
        assert_eq!(saved.value, Some(json!({"currency":"USD"})));
        assert_eq!(
            save(data.path(), &request).unwrap_err(),
            "GENERATION_CONFLICT"
        );
        let mut invalid = SaveRequest {
            expected_generation: 1,
            overrides: json!({"currency":"EUR"}),
            ..request
        };
        assert_eq!(save(data.path(), &invalid).unwrap_err(), "INVALID_PARAMS");
        invalid.overrides = json!({"currency":"CNY","secret":"not allowed"});
        assert_eq!(save(data.path(), &invalid).unwrap_err(), "INVALID_PARAMS");
        let editing = drafts::edit_app(data.path(), &installed.record.app_id, 1).unwrap();
        input.draft_id = Some(editing.draft_id);
        input.expected_digest = Some(editing.package.digest);
        input.manifest["version"] = json!("2.0.0");
        input.manifest["contributes"]["settings"]["schema"]["properties"]["currency"]["enum"] =
            json!(["EUR"]);
        input.manifest["contributes"]["settings"]["defaults"] = json!({"currency":"EUR"});
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let updated =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let next = read(
            data.path(),
            &updated.record.app_id,
            &updated.record.active_revision,
        )
        .unwrap();
        assert_eq!(next.value, Some(json!({"currency":"EUR"})));
        assert_eq!(next.generation, 0);
        assert_ne!(next.schema_digest, saved.schema_digest);
        assert_eq!(save(data.path(), &invalid).unwrap_err(), "STALE_RESULT");
        let rolled = rollback_package(
            data.path(),
            &RollbackRequest {
                app_id: updated.record.app_id,
                expected_generation: updated.record.generation,
                revision: original.revision_id.clone(),
            },
        )
        .unwrap();
        let restored = read(
            data.path(),
            &rolled.record.app_id,
            &rolled.record.active_revision,
        )
        .unwrap();
        assert_eq!(restored.value, Some(json!({"currency":"USD"})));
        let copy = install_package(
            data.path(),
            &InstallRequest {
                package_path: rolled.package.package_path.clone(),
                digest: rolled.package.digest.clone(),
            },
        )
        .unwrap();
        let copied = read(
            data.path(),
            &copy.record.app_id,
            &copy.record.active_revision,
        )
        .unwrap();
        assert_eq!(copied.value, Some(json!({"currency":"CNY"})));
        assert_eq!(copied.generation, 0);
        let exported = tempfile::tempdir().unwrap();
        let filename = export_package(
            data.path(),
            &ExportRequest {
                app_id: rolled.record.app_id.clone(),
                expected_generation: rolled.record.generation,
            },
            &exported.path().join("configuration.miniapp"),
        )
        .unwrap();
        let mut archive =
            zip::ZipArchive::new(std::fs::File::open(exported.path().join(filename)).unwrap())
                .unwrap();
        assert_eq!(archive.len(), rolled.package.files.len() + 1);
        let manifest: Value =
            serde_json::from_reader(archive.by_name("manifest.json").unwrap()).unwrap();
        assert_eq!(manifest["extensions"], input.manifest["extensions"]);
        let bundle = data.path().join("configuration.touchai");
        let snapshot = backup::prepare_export(data.path()).unwrap();
        std::fs::write(snapshot.database_path(), b"database fixture").unwrap();
        snapshot.finish(&bundle).unwrap();
        let target = tempfile::tempdir().unwrap();
        backup::prepare_import(&bundle, target.path())
            .unwrap()
            .publish(target.path())
            .unwrap();
        assert_eq!(
            read(target.path(), &original.app_id, &original.revision_id)
                .unwrap()
                .value,
            restored.value
        );
        assert!(
            !list_installed(target.path()).unwrap().apps[0]
                .record
                .enabled
        );
        save(
            target.path(),
            &SaveRequest {
                app_id: original.app_id.clone(),
                revision_id: original.revision_id.clone(),
                schema_digest: original.schema_digest.clone(),
                expected_generation: 1,
                overrides: json!({"currency":"CNY"}),
            },
        )
        .unwrap();
        assert_eq!(
            backup::prepare_import(&bundle, target.path())
                .unwrap()
                .publish(target.path()),
            Err("BACKUP_CONFLICT")
        );
        assert_eq!(
            read(target.path(), &original.app_id, &original.revision_id)
                .unwrap()
                .value,
            Some(json!({"currency":"CNY"}))
        );
    }

    #[test]
    fn user_given_incomplete_settings_when_configuring_and_encountering_a_future_record_then_missing_values_are_explicit_and_existing_bytes_are_preserved(
    ) {
        let data = tempfile::tempdir().unwrap();
        let input: drafts::SaveDraftRequest = serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.configurable","name":"Configuration","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["configuration:read"],
                "contributes":{"entries":[{"id":"main","title":"Configuration","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}],"settings":{"schema":{"type":"object","properties":{"limit":{"type":"integer","minimum":1}},"required":["limit"],"additionalProperties":false}}}},
            "files":{"index.html":"<!doctype html><body>Configuration</body>"}
        })).unwrap();
        let draft = drafts::save_draft(data.path(), &input).unwrap();
        let installed =
            drafts::publish_draft(data.path(), &draft.draft_id, &draft.package.digest).unwrap();
        let initial = read(
            data.path(),
            &installed.record.app_id,
            &installed.record.active_revision,
        )
        .unwrap();
        assert!(initial.value.is_none());
        let enabled = set_enabled(
            data.path(),
            &EnableRequest {
                app_id: initial.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["configuration:read".into()],
            },
        )
        .unwrap();
        let subject = instances::open_instance(data.path(), &serde_json::from_value(json!({"appId":initial.app_id,"revisionId":initial.revision_id,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
        assert_eq!(
            read_guest(data.path(), &subject).unwrap_err(),
            "CONFIGURATION_REQUIRED"
        );
        let request = SaveRequest {
            app_id: initial.app_id.clone(),
            revision_id: initial.revision_id.clone(),
            schema_digest: initial.schema_digest.clone(),
            expected_generation: 0,
            overrides: json!({"limit":42}),
        };
        save(data.path(), &request).unwrap();
        assert_eq!(
            read_guest(data.path(), &subject).unwrap().value,
            Some(json!({"limit":42}))
        );
        set_enabled(
            data.path(),
            &EnableRequest {
                app_id: initial.app_id.clone(),
                expected_generation: enabled.record.generation,
                enabled: false,
                permissions: vec![],
            },
        )
        .unwrap();
        assert_eq!(
            read_guest(data.path(), &subject).unwrap_err(),
            "APP_DISABLED"
        );
        let path = data
            .path()
            .join("miniapps")
            .join(&initial.app_id)
            .join("configuration")
            .join(format!("{}.json", digest(&initial.schema_digest).unwrap()));
        let mut future: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        future["formatVersion"] = json!(2);
        let bytes = serde_json::to_vec(&future).unwrap();
        std::fs::write(&path, &bytes).unwrap();
        assert_eq!(
            read(data.path(), &initial.app_id, &initial.revision_id).unwrap_err(),
            "UNSUPPORTED_RECORD"
        );
        assert_eq!(
            save(data.path(), &request).unwrap_err(),
            "UNSUPPORTED_RECORD"
        );
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }
}
