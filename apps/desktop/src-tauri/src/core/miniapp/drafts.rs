// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveDraftRequest {
    pub draft_id: Option<String>,
    pub expected_digest: Option<String>,
    pub manifest: Value,
    /// A bounded text patch; omitted assets (including binary files) are retained.
    pub files: BTreeMap<String, Option<String>>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DraftRecord {
    format_version: u32,
    draft_id: String,
    app_id: String,
    base_generation: Option<u64>,
    digest: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftSnapshot {
    pub draft_id: String,
    pub app_id: String,
    pub base_generation: Option<u64>,
    pub package: PackageCandidate,
    pub files: BTreeMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftSummary {
    pub draft_id: String,
    pub app_id: String,
    pub digest: String,
    pub name: String,
    pub base_generation: Option<u64>,
}
#[derive(Debug, Default, Serialize)]
pub struct Drafts {
    pub drafts: Vec<DraftSummary>,
    pub diagnostics: Vec<PackageDiagnostic>,
    pub truncated: bool,
}

pub fn list_drafts(data_root: &Path) -> InspectionResult<Drafts> {
    let mut result = Drafts::default();
    if !data_root.exists() {
        return Ok(result);
    }
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    if missing(&data, "miniapps")? {
        return Ok(result);
    }
    let root = open_directory(&data, "miniapps")?;
    let mut scan = budget();
    let (names, truncated) = children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut scan)?;
    result.truncated = truncated;
    for name in names {
        if result.drafts.len() + result.diagnostics.len() >= MAX_DIRECTORY_ENTRIES {
            result.truncated = true;
            break;
        }
        let Some(id) = name.to_str().and_then(|name| name.strip_prefix("draft-")) else {
            continue;
        };
        let read = (|| {
            let directory = open_directory(&root, &path(id)?)?;
            let record = read_record(&directory, id)?;
            let package = revision(&directory, &record.digest, &mut scan)?;
            Ok::<_, &'static str>(DraftSummary {
                draft_id: record.draft_id,
                app_id: record.app_id,
                digest: record.digest,
                name: package.manifest["name"]
                    .as_str()
                    .ok_or("INVALID_MANIFEST")?
                    .into(),
                base_generation: record.base_generation,
            })
        })();
        match read {
            Ok(item) => result.drafts.push(item),
            Err(code) => {
                result.diagnostics.push(PackageDiagnostic {
                    package_path: format!("draft-{id}"),
                    code,
                });
                if code == "SCAN_LIMIT" {
                    result.truncated = true;
                    break;
                }
            }
        }
    }
    Ok(result)
}

fn path(id: &str) -> InspectionResult<String> {
    identity(id)?;
    Ok(format!("draft-{id}"))
}

fn read_record(directory: &Dir, id: &str) -> InspectionResult<DraftRecord> {
    let value = instances::read_json(directory, "draft.json")?;
    let record: DraftRecord = serde_json::from_value(value).map_err(|_| "INVALID_RECORD")?;
    identity(&record.app_id)?;
    if record.draft_id != id
        || digest(&record.digest).is_err()
        || record
            .base_generation
            .is_some_and(|value| value == 0 || value > MAX_GENERATION)
    {
        return Err("INVALID_RECORD");
    }
    Ok(record)
}

fn snapshot(record: DraftRecord, mut package: PackageBytes) -> InspectionResult<DraftSnapshot> {
    package.candidate.package_path = format!(
        "{}/revisions/{}",
        path(&record.draft_id)?,
        digest(&record.digest)?
    );
    let files = package
        .assets
        .into_iter()
        .filter_map(|(name, bytes)| {
            let extension = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
            if bytes.len() > 1024 * 1024
                || ![
                    "html", "htm", "css", "js", "mjs", "json", "svg", "txt", "md",
                ]
                .contains(&extension.as_str())
            {
                return None;
            }
            String::from_utf8(bytes).ok().map(|text| (name, text))
        })
        .collect();
    Ok(DraftSnapshot {
        draft_id: record.draft_id,
        app_id: record.app_id,
        base_generation: record.base_generation,
        package: package.candidate,
        files,
    })
}

pub fn read_draft(data_root: &Path, id: &str) -> InspectionResult<DraftSnapshot> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let directory = open_directory(&root, &path(id)?)?;
    let record = read_record(&directory, id)?;
    let package = source(
        &root,
        &format!("{}/revisions/{}", path(id)?, digest(&record.digest)?),
        &record.digest,
    )?;
    snapshot(record, package)
}

fn compose(manifest: &Value, assets: BTreeMap<String, Vec<u8>>) -> InspectionResult<PackageBytes> {
    let manifest_bytes = serde_json::to_vec(manifest).map_err(|_| "INVALID_MANIFEST")?;
    if manifest_bytes.len() > MAX_MANIFEST_BYTES as usize || assets.len() > MAX_PACKAGE_ENTRIES {
        return Err("PACKAGE_LIMIT");
    }
    let mut paths: Vec<_> = assets.keys().collect();
    paths.sort_by(|a, b| a.split('/').cmp(b.split('/')));
    let mut hash = Sha256::new();
    hash.update(b"touchai-miniapp-package-v1\0");
    let mut total_bytes = 0;
    for (name, bytes) in std::iter::once(("manifest.json".to_owned(), manifest_bytes.as_slice()))
        .chain(
            paths
                .into_iter()
                .map(|name| (format!("app/{name}"), assets[name].as_slice())),
        )
    {
        total_bytes += bytes.len() as u64;
        if total_bytes > MAX_PACKAGE_BYTES {
            return Err("PACKAGE_LIMIT");
        }
        hash.update((name.len() as u64).to_le_bytes());
        hash.update(name.as_bytes());
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(Sha256::digest(bytes));
    }
    let digest = format!(
        "sha256:{}",
        hash.finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    );
    let candidate = PackageCandidate {
        package_path: String::new(),
        digest,
        manifest: manifest.clone(),
        files: assets.keys().cloned().collect(),
        total_bytes,
    };
    manifest::validate(&candidate)?;
    Ok(PackageBytes {
        candidate,
        manifest_bytes,
        assets,
    })
}

fn validate_patch(files: &BTreeMap<String, Option<String>>) -> InspectionResult<()> {
    if files.len() > MAX_PACKAGE_ENTRIES {
        return Err("PACKAGE_LIMIT");
    }
    let mut total = 0;
    for (name, text) in files {
        if name.len() > 240
            || name.split('/').count() > 17
            || name
                .split('/')
                .any(|part| safe_name(&OsString::from(part), 240).is_none())
        {
            return Err("UNSAFE_PACKAGE");
        }
        if let Some(text) = text {
            total += text.len();
            if text.len() > 1024 * 1024 || total > 4 * 1024 * 1024 {
                return Err("PACKAGE_LIMIT");
            }
        }
    }
    Ok(())
}

pub fn save_draft(data_root: &Path, request: &SaveDraftRequest) -> InspectionResult<DraftSnapshot> {
    validate_patch(&request.files)?;
    if request.draft_id.is_some() != request.expected_digest.is_some() {
        return Err("INVALID_PARAMS");
    }
    let (mut record, mut package) = if let Some(id) = &request.draft_id {
        let root = root(data_root)?;
        let _lock = lock(&root)?;
        let record = read_record(&open_directory(&root, &path(id)?)?, id)?;
        if Some(&record.digest) != request.expected_digest.as_ref() {
            return Err("GENERATION_CONFLICT");
        }
        let package = source(
            &root,
            &format!("{}/revisions/{}", path(id)?, digest(&record.digest)?),
            &record.digest,
        )?;
        (record, package)
    } else {
        (
            DraftRecord {
                format_version: 1,
                draft_id: Uuid::new_v4().to_string(),
                app_id: Uuid::new_v4().to_string(),
                base_generation: None,
                digest: String::new(),
            },
            PackageBytes {
                candidate: PackageCandidate {
                    package_path: String::new(),
                    digest: String::new(),
                    manifest: Value::Null,
                    files: vec![],
                    total_bytes: 0,
                },
                manifest_bytes: vec![],
                assets: BTreeMap::new(),
            },
        )
    };
    let previous_manifest = package.candidate.manifest.clone();
    for (name, text) in &request.files {
        match text {
            Some(text) => {
                package
                    .assets
                    .insert(name.clone(), text.as_bytes().to_vec());
            }
            None => {
                package.assets.remove(name);
            }
        }
    }
    let package = compose(&request.manifest, package.assets)?;
    if record.base_generation.is_some() {
        if previous_manifest["id"] != package.candidate.manifest["id"] {
            return Err("APP_ID_MISMATCH");
        }
        if previous_manifest["data"]["schemaVersion"]
            != package.candidate.manifest["data"]["schemaVersion"]
        {
            return Err("DATA_SCHEMA_MISMATCH");
        }
    }
    std::fs::create_dir_all(data_root).map_err(|_| "MINIAPP_IO")?;
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    let root = ensure_directory(&data, "miniapps")?;
    let _lock = lock(&root)?;
    capacity(&root, package.candidate.total_bytes)?;
    if request.draft_id.is_some() {
        let previous = read_record(
            &open_directory(&root, &path(&record.draft_id)?)?,
            &record.draft_id,
        )?;
        if previous.digest != record.digest || previous.base_generation != record.base_generation {
            return Err("GENERATION_CONFLICT");
        }
    } else if children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?
        .0
        .len()
        > MAX_DIRECTORY_ENTRIES
    {
        return Err("STORAGE_LIMIT");
    }
    let directory = ensure_directory(&root, &path(&record.draft_id)?)?;
    publish(&directory, &package)?;
    record.digest = package.candidate.digest.clone();
    instances::write_json(
        &directory,
        &directory,
        "draft.json",
        &serde_json::to_value(&record).map_err(|_| "INVALID_RECORD")?,
    )?;
    snapshot(record, package)
}

pub fn edit_app(
    data_root: &Path,
    app_id: &str,
    generation: u64,
) -> InspectionResult<DraftSnapshot> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (_, installed) = current(&root, app_id, generation)?;
    let package = source(
        &root,
        &installed.package.package_path,
        &installed.record.active_revision,
    )?;
    capacity(&root, package.candidate.total_bytes)?;
    if children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?
        .0
        .len()
        > MAX_DIRECTORY_ENTRIES
    {
        return Err("STORAGE_LIMIT");
    }
    let record = DraftRecord {
        format_version: 1,
        draft_id: Uuid::new_v4().to_string(),
        app_id: app_id.into(),
        base_generation: Some(generation),
        digest: package.candidate.digest.clone(),
    };
    let directory = ensure_directory(&root, &path(&record.draft_id)?)?;
    publish(&directory, &package)?;
    instances::write_json(
        &directory,
        &directory,
        "draft.json",
        &serde_json::to_value(&record).map_err(|_| "INVALID_RECORD")?,
    )?;
    snapshot(record, package)
}

pub fn publish_draft(data_root: &Path, id: &str, expected: &str) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let directory = open_directory(&root, &path(id)?)?;
    let mut record = read_record(&directory, id)?;
    if record.digest != expected {
        return Err("GENERATION_CONFLICT");
    }
    let package = source(
        &root,
        &format!("{}/revisions/{}", path(id)?, digest(expected)?),
        expected,
    )?;
    let app_missing = missing(&root, &record.app_id)?;
    let interrupted = if app_missing {
        false
    } else {
        missing(&open_directory(&root, &record.app_id)?, "app.json")?
    };
    let (app, activation) = if app_missing || interrupted {
        if record.base_generation.is_some() {
            return Err("APP_UNAVAILABLE");
        }
        if app_missing {
            let (folders, truncated) = children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?;
            if truncated || folders.len() > MAX_DIRECTORY_ENTRIES {
                return Err("STORAGE_LIMIT");
            }
        }
        capacity(&root, package.candidate.total_bytes)?;
        let app = ensure_directory(&root, &record.app_id)?;
        let activation = ActivationRecord {
            format_version: 1,
            app_id: record.app_id.clone(),
            generation: 1,
            display_name: package.candidate.manifest["name"]
                .as_str()
                .ok_or("INVALID_MANIFEST")?
                .into(),
            enabled: false,
            archived: false,
            active_revision: expected.into(),
            grants: Grants {
                revision: expected.into(),
                permissions: vec![],
            },
            retained_grants: vec![],
        };
        (app, activation)
    } else {
        let app = open_directory(&root, &record.app_id)?;
        let installed = load_app(&app, &record.app_id, &mut budget())?;
        let expected_generation = record.base_generation.unwrap_or(0);
        // Activation is the commit point; this also recovers a lost acknowledgement.
        if installed.record.active_revision == expected
            && (installed.record.generation == expected_generation
                || installed.record.generation == expected_generation + 1)
        {
            let result = result(&app, installed.record, package.candidate)?;
            record.base_generation = Some(result.record.generation);
            instances::write_json(
                &directory,
                &directory,
                "draft.json",
                &serde_json::to_value(&record).map_err(|_| "ACTIVATION_UNCERTAIN")?,
            )
            .map_err(|_| "ACTIVATION_UNCERTAIN")?;
            return Ok(result);
        }
        if installed.record.generation != expected_generation {
            return Err("GENERATION_CONFLICT");
        }
        same_app(&installed.package, &package.candidate)?;
        capacity(&root, package.candidate.total_bytes)?;
        (app, next_record(installed.record, &package.candidate)?)
    };
    publish(&app, &package)?;
    let result = result(&app, activation, package.candidate)?;
    activate(&app, &result.record)?;
    record.base_generation = Some(result.record.generation);
    instances::write_json(
        &directory,
        &directory,
        "draft.json",
        &serde_json::to_value(&record).map_err(|_| "ACTIVATION_UNCERTAIN")?,
    )
    .map_err(|_| "ACTIVATION_UNCERTAIN")?;
    Ok(result)
}

pub fn prepare_preview(
    data_root: &Path,
    id: &str,
    expected: &str,
    entry_id: &str,
    mode: &str,
    arguments: &Value,
    fixed: &Value,
) -> InspectionResult<(instances::InstanceRecord, instances::PreparedInstance)> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let directory = open_directory(&root, &path(id)?)?;
    let record = read_record(&directory, id)?;
    if record.digest != expected {
        return Err("GENERATION_CONFLICT");
    }
    let package = source(
        &root,
        &format!("{}/revisions/{}", path(id)?, digest(expected)?),
        expected,
    )?;
    let entry = package.candidate.manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == entry_id))
        .ok_or("MODE_UNSUPPORTED")?;
    let resource = entry["modes"][mode]["entry"]
        .as_str()
        .ok_or("MODE_UNSUPPORTED")?
        .to_owned();
    let empty = serde_json::json!({"schema":{"type":"object","properties":{},"additionalProperties":false}});
    let spec = entry.get("parameters").unwrap_or(&empty);
    let parameters = parameters::ParameterResolver::new(&spec["schema"], spec.get("defaults"))?
        .resolve(Some(arguments), Some(fixed))?;
    Ok((
        instances::InstanceRecord {
            format_version: 1,
            generation: 1,
            instance_id: Uuid::new_v4().to_string(),
            app_id: record.app_id,
            revision_id: expected.into(),
            entry_id: entry_id.into(),
            mode: mode.into(),
            parameters,
            fixed_bindings: fixed.clone(),
            conversation_id: None,
            invocation_id: None,
            schema_version: package.candidate.manifest["data"]["schemaVersion"]
                .as_u64()
                .ok_or("INVALID_MANIFEST")? as u32,
            restore: false,
            input: None,
        },
        instances::PreparedInstance {
            input_files: Vec::new(),
            entry: resource,
            resources: package.assets,
            network_origins: Vec::new(),
            widget_sizes: Vec::new(),
            display_name: "Preview".into(),
        },
    ))
}
