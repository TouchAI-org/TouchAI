// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

//! Native installation authority. Execution additionally requires the verified runtime boundary.

use super::*;
use serde::Deserialize;
use std::io::Write;
use std::sync::{Mutex, MutexGuard};
use uuid::Uuid;

#[path = "backup.rs"]
pub mod backup;
#[path = "configuration.rs"]
pub mod configuration;
#[path = "credentials.rs"]
pub mod credentials;
#[path = "drafts.rs"]
pub mod drafts;
#[path = "instances.rs"]
pub mod instances;
#[path = "monitors.rs"]
pub mod monitors;
#[path = "package_archive.rs"]
mod package_archive;
#[path = "presets.rs"]
pub mod presets;

#[cfg(test)]
#[path = "concurrency_tests.rs"]
mod concurrency_tests;

const MAX_STORED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_GENERATION: u64 = 9_007_199_254_740_991;
const MAX_DIAGNOSTICS: usize = 512;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstallRequest {
    pub package_path: String,
    pub digest: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateRequest {
    pub app_id: String,
    pub expected_generation: u64,
    pub package_path: String,
    pub digest: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RollbackRequest {
    pub app_id: String,
    pub expected_generation: u64,
    pub revision: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EnableRequest {
    pub app_id: String,
    pub expected_generation: u64,
    pub enabled: bool,
    pub permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenameRequest {
    pub app_id: String,
    pub expected_generation: u64,
    pub display_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveRequest {
    pub app_id: String,
    pub expected_generation: u64,
    pub archived: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportRequest {
    pub app_id: String,
    pub expected_generation: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grants {
    pub revision: String,
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivationRecord {
    pub format_version: u32,
    pub app_id: String,
    pub generation: u64,
    pub display_name: String,
    pub enabled: bool,
    #[serde(default)]
    pub archived: bool,
    pub active_revision: String,
    pub grants: Grants,
    #[serde(default)]
    pub retained_grants: Vec<Grants>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionSummary {
    pub digest: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub record: ActivationRecord,
    pub package: PackageCandidate,
    pub revisions: Vec<RevisionSummary>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApps {
    pub apps: Vec<InstalledApp>,
    pub diagnostics: Vec<PackageDiagnostic>,
    pub truncated: bool,
}

fn budget() -> ScanBudget {
    ScanBudget {
        started: Instant::now(),
        bytes: 0,
        entries: 0,
    }
}

fn digest(value: &str) -> InspectionResult<&str> {
    value
        .strip_prefix("sha256:")
        .filter(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        })
        .ok_or("INVALID_PARAMS")
}

fn identity(value: &str) -> InspectionResult<()> {
    if Uuid::parse_str(value).is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == value) {
        Ok(())
    } else {
        Err("INVALID_PARAMS")
    }
}

fn ensure_directory(parent: &Dir, name: &str) -> InspectionResult<Dir> {
    if missing(parent, name)? {
        parent.create_dir(name).map_err(|_| "MINIAPP_IO")?;
        sync_directory(parent)?;
    }
    open_directory(parent, name)
}

fn root(data_root: &Path) -> InspectionResult<Dir> {
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    open_directory(&data, "miniapps")
}

static MANAGEMENT_TRANSACTION: Mutex<()> = Mutex::new(());

struct ManagementLock {
    // Release the OS lock before admitting the next in-process transaction.
    file: std::fs::File,
    _process: MutexGuard<'static, ()>,
}

impl ManagementLock {
    fn into_file(self) -> std::fs::File {
        self.file
    }
}

fn lock(root: &Dir) -> InspectionResult<ManagementLock> {
    // State, placement and monitor workers share this synchronous transaction boundary.
    // External processes and long-lived backup snapshots still fail fast at the OS lock.
    let process = MANAGEMENT_TRANSACTION.lock().map_err(|_| "MINIAPP_IO")?;
    let mut options = OpenOptions::new();
    options
        .read(true)
        .write(true)
        .create(true)
        .follow(FollowSymlinks::No);
    let file = root
        .open_with(".management.lock", &options)
        .map_err(|_| "MINIAPP_IO")?;
    let metadata = file.metadata().map_err(|_| "MINIAPP_IO")?;
    ordinary(&metadata)?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("UNSAFE_PACKAGE");
    }
    let file = file.into_std();
    file.try_lock().map_err(|_| "MINIAPP_SCAN_BUSY")?;
    Ok(ManagementLock {
        file,
        _process: process,
    })
}

fn source(root: &Dir, path: &str, expected: &str) -> InspectionResult<PackageBytes> {
    digest(expected)?;
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() != 3
        || parts[1] != "revisions"
        || parts
            .iter()
            .any(|part| safe_name(&OsString::from(part), 96).is_none())
    {
        return Err("INVALID_PARAMS");
    }
    let mut dir = root.try_clone().map_err(|_| "MINIAPP_IO")?;
    for part in parts {
        dir = open_directory(&dir, part)?;
    }
    let package = inspect_package(&dir, &mut budget(), true)?;
    if package.candidate.digest != expected {
        return Err("STALE_RESULT");
    }
    manifest::validate(&package.candidate)?;
    manifest::compatible(&package.candidate.manifest)?;
    Ok(package)
}

fn read_record(app: &Dir, app_id: &str) -> InspectionResult<ActivationRecord> {
    let bytes = read_resource(
        app,
        "app.json",
        "app.json",
        MAX_MANIFEST_BYTES,
        true,
        &mut Inventory {
            hash: Sha256::new(),
            files: Vec::new(),
            entries: 0,
            bytes: 0,
            assets: None,
        },
        &mut budget(),
    )?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "INVALID_RECORD")?;
    if value["formatVersion"] != 1 {
        return Err("UNSUPPORTED_RECORD");
    }
    parameters::bounded_json(&value, "INVALID_RECORD")?;
    let record: ActivationRecord = serde_json::from_value(value).map_err(|_| "INVALID_RECORD")?;
    manifest::title(&Value::String(record.display_name.clone())).map_err(|_| "INVALID_RECORD")?;
    if record.app_id != app_id
        || identity(app_id).is_err()
        || record.generation == 0
        || record.generation > MAX_GENERATION
        || (record.archived && record.enabled)
        || (!record.enabled && !record.grants.permissions.is_empty())
        || (!record.enabled && !record.retained_grants.is_empty())
        || record.retained_grants.len() > MAX_PACKAGES
        || record
            .retained_grants
            .iter()
            .map(|grant| &grant.revision)
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            != record.retained_grants.len()
        || record.retained_grants.iter().any(|grant| {
            grant.revision == record.active_revision
                || digest(&grant.revision).is_err()
                || grant.permissions.len() > 32
                || grant
                    .permissions
                    .iter()
                    .collect::<std::collections::BTreeSet<_>>()
                    .len()
                    != grant.permissions.len()
        })
        || record.grants.permissions.len() > 32
        || record
            .grants
            .permissions
            .iter()
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            != record.grants.permissions.len()
        || record.grants.revision != record.active_revision
        || digest(&record.active_revision).is_err()
    {
        return Err("INVALID_RECORD");
    }
    Ok(record)
}

fn revision(
    app: &Dir,
    revision: &str,
    scan: &mut ScanBudget,
) -> InspectionResult<PackageCandidate> {
    let hash = digest(revision)?;
    let revisions = open_directory(app, "revisions")?;
    let dir = open_directory(&revisions, hash)?;
    let package = inspect_package(&dir, scan, false)?.candidate;
    if package.digest != revision {
        return Err("REVISION_DAMAGED");
    }
    manifest::validate(&package)?;
    manifest::compatible(&package.manifest)?;
    Ok(package)
}

fn load_app(app: &Dir, app_id: &str, scan: &mut ScanBudget) -> InspectionResult<InstalledApp> {
    let record = read_record(app, app_id)?;
    let mut package = revision(app, &record.active_revision, scan)?;
    let declared = package.manifest["permissions"].as_array();
    if record.grants.permissions.iter().any(|permission| {
        !declared.is_some_and(|permissions| permissions.iter().any(|item| item == permission))
    }) {
        return Err("INVALID_RECORD");
    }
    package.package_path = format!("{app_id}/revisions/{}", digest(&record.active_revision)?);
    Ok(InstalledApp {
        record,
        package,
        revisions: Vec::new(),
    })
}

fn retained(
    app: &Dir,
    installed: &mut InstalledApp,
    scan: &mut ScanBudget,
    diagnostics: &mut Vec<PackageDiagnostic>,
) -> InspectionResult<()> {
    let directory = open_directory(app, "revisions")?;
    let (names, truncated) = children(&directory, MAX_PACKAGES, scan)?;
    if truncated {
        return Err("SCAN_LIMIT");
    }
    for name in names {
        let hash = name.to_str().ok_or("UNSAFE_PACKAGE")?;
        let id = format!("sha256:{hash}");
        let version = if id == installed.record.active_revision {
            Ok(installed.package.manifest["version"].clone())
        } else {
            revision(app, &id, scan).map(|candidate| candidate.manifest["version"].clone())
        };
        match version {
            Ok(version) => installed.revisions.push(RevisionSummary {
                digest: id,
                version: version.as_str().ok_or("INVALID_MANIFEST")?.into(),
            }),
            Err(code) => diagnostics.push(PackageDiagnostic {
                package_path: format!("{}/revisions/{hash}", installed.record.app_id),
                code,
            }),
        }
        scan.check()?;
    }
    Ok(())
}

pub fn list_installed(data_root: &Path) -> InspectionResult<InstalledApps> {
    let mut result = InstalledApps::default();
    let data = match Dir::open_ambient_dir(data_root, cap_std::ambient_authority()) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(result),
        Err(_) => return Err("MINIAPP_IO"),
    };
    if missing(&data, "miniapps")? {
        return Ok(result);
    }
    let root = open_directory(&data, "miniapps")?;
    let mut scan = budget();
    let (names, truncated) = children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut scan)?;
    result.truncated = truncated;
    for name in names {
        // Reserve one app's maximum diagnostic output before inspecting it.
        if result.apps.len() >= MAX_DIRECTORY_ENTRIES
            || result.diagnostics.len() + MAX_PACKAGES + 1 > MAX_DIAGNOSTICS
        {
            result.truncated = true;
            break;
        }
        if name == ".management.lock" {
            continue;
        }
        let Some(app_id) = safe_name(&name, 96) else {
            continue;
        };
        let inspected = (|| {
            let app = open_directory(&root, app_id)?;
            if missing(&app, "app.json")? {
                if identity(app_id).is_ok() {
                    return Err("INCOMPLETE_OPERATION");
                }
                return Ok(None);
            }
            let mut installed = load_app(&app, app_id, &mut scan)?;
            retained(&app, &mut installed, &mut scan, &mut result.diagnostics)?;
            if !missing(&app, "staging")? {
                let staging = open_directory(&app, "staging")?;
                if staging
                    .entries()
                    .map_err(|_| "MINIAPP_IO")?
                    .next()
                    .is_some()
                {
                    result.diagnostics.push(PackageDiagnostic {
                        package_path: app_id.into(),
                        code: "INCOMPLETE_OPERATION",
                    });
                }
            }
            Ok(Some(installed))
        })();
        match inspected {
            Ok(Some(installed)) => result.apps.push(installed),
            Ok(None) => {}
            Err(code) => {
                result.diagnostics.push(PackageDiagnostic {
                    package_path: app_id.into(),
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

/// Count stored bytes, including interrupted operations, without reading user data.
fn capacity(root: &Dir, additional: u64) -> InspectionResult<()> {
    fn size(
        dir: &Dir,
        depth: usize,
        entries: &mut usize,
        total: &mut u64,
        started: Instant,
    ) -> InspectionResult<()> {
        if depth > 24 {
            return Err("STORAGE_LIMIT");
        }
        for child in dir.entries().map_err(|_| "MINIAPP_IO")? {
            *entries += 1;
            if *entries > 32768 || started.elapsed() > MAX_SCAN_DURATION {
                return Err("STORAGE_LIMIT");
            }
            let child = child.map_err(|_| "MINIAPP_IO")?;
            let name = child.file_name();
            let name = safe_name(&name, 240).ok_or("UNSAFE_PACKAGE")?;
            let metadata = dir.symlink_metadata(name).map_err(|_| "MINIAPP_IO")?;
            ordinary(&metadata)?;
            if metadata.is_dir() {
                size(
                    &open_directory(dir, name)?,
                    depth + 1,
                    entries,
                    total,
                    started,
                )?;
            } else {
                if metadata.nlink() != 1 {
                    return Err("UNSAFE_PACKAGE");
                }
                *total = total.saturating_add(metadata.len());
                if *total > MAX_STORED_BYTES {
                    return Err("STORAGE_LIMIT");
                }
            }
        }
        Ok(())
    }
    size(
        root,
        0,
        &mut 0,
        &mut additional.saturating_add(MAX_MANIFEST_BYTES),
        Instant::now(),
    )
}

fn write_new(dir: &Dir, name: &str, bytes: &[u8]) -> InspectionResult<()> {
    let mut options = OpenOptions::new();
    options
        .write(true)
        .create_new(true)
        .follow(FollowSymlinks::No);
    let mut file = dir.open_with(name, &options).map_err(|_| "MINIAPP_IO")?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "MINIAPP_IO")
}

fn sync_directory(dir: &Dir) -> InspectionResult<()> {
    #[cfg(unix)]
    dir.try_clone()
        .and_then(|dir| dir.into_std_file().sync_all())
        .map_err(|_| "MINIAPP_IO")?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

fn publish(app: &Dir, package: &PackageBytes) -> InspectionResult<()> {
    let revisions = ensure_directory(app, "revisions")?;
    let hash = digest(&package.candidate.digest)?;
    if !missing(&revisions, hash)? {
        revision(app, &package.candidate.digest, &mut budget())?;
        return Ok(());
    }
    let (names, truncated) = children(&revisions, MAX_PACKAGES, &mut budget())?;
    if truncated || names.len() >= MAX_PACKAGES {
        return Err("STORAGE_LIMIT");
    }
    let staging = ensure_directory(app, "staging")?;
    if children(&staging, MAX_PACKAGES, &mut budget())?.0.len() >= MAX_PACKAGES {
        return Err("STORAGE_LIMIT");
    }
    let operation = Uuid::new_v4().to_string();
    staging.create_dir(&operation).map_err(|_| "MINIAPP_IO")?;
    let stage = open_directory(&staging, &operation)?;
    write_package(&stage, package)?;
    drop(stage);
    staging
        .rename(&operation, &revisions, hash)
        .map_err(|_| "MINIAPP_IO")?;
    sync_directory(&revisions)
}

fn write_package(destination: &Dir, package: &PackageBytes) -> InspectionResult<()> {
    let assets = ensure_directory(destination, "app")?;
    for (path, bytes) in &package.assets {
        let mut parts = path.split('/').peekable();
        let mut dir = assets.try_clone().map_err(|_| "MINIAPP_IO")?;
        while let Some(part) = parts.next() {
            if parts.peek().is_some() {
                dir = ensure_directory(&dir, part)?;
            } else {
                write_new(&dir, part, bytes)?;
            }
            sync_directory(&dir)?;
        }
    }
    sync_directory(&assets)?;
    write_new(destination, "manifest.json", &package.manifest_bytes)?;
    sync_directory(destination)?;
    let checked = inspect_package(destination, &mut budget(), false)?;
    if checked.candidate.digest != package.candidate.digest {
        return Err("REVISION_DAMAGED");
    }
    Ok(())
}

fn activate(app: &Dir, record: &ActivationRecord) -> InspectionResult<()> {
    let staging = ensure_directory(app, "staging")?;
    let (pending, truncated) = children(&staging, MAX_PACKAGES, &mut budget())?;
    if truncated || pending.len() >= MAX_PACKAGES {
        return Err("STORAGE_LIMIT");
    }
    let filename = format!("{}.json", Uuid::new_v4());
    write_new(
        &staging,
        &filename,
        &serde_json::to_vec(record).map_err(|_| "INVALID_RECORD")?,
    )?;
    staging
        .rename(&filename, app, "app.json")
        .map_err(|_| "MINIAPP_IO")?;
    sync_directory(app).map_err(|_| "ACTIVATION_UNCERTAIN")
}

fn result(
    app: &Dir,
    record: ActivationRecord,
    mut package: PackageCandidate,
) -> InspectionResult<InstalledApp> {
    package.package_path = format!(
        "{}/revisions/{}",
        record.app_id,
        &record.active_revision[7..]
    );
    let mut result = InstalledApp {
        record,
        package,
        revisions: Vec::new(),
    };
    retained(app, &mut result, &mut budget(), &mut Vec::new())?;
    Ok(result)
}

/// Only the native picker supplies this external path; it is never an IPC argument.
pub fn import_package(data_root: &Path, selected: &Path) -> InspectionResult<PackageCandidate> {
    let mut package = package_archive::read(selected)?;

    std::fs::create_dir_all(data_root).map_err(|_| "MINIAPP_IO")?;
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    let root = ensure_directory(&data, "miniapps")?;
    let _lock = lock(&root)?;
    capacity(&root, package.candidate.total_bytes)?;
    let (folders, truncated) = children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?;
    if truncated || folders.len() > MAX_DIRECTORY_ENTRIES {
        return Err("STORAGE_LIMIT");
    }
    let source_id = format!("import-{}", Uuid::new_v4());
    root.create_dir(&source_id).map_err(|_| "MINIAPP_IO")?;
    sync_directory(&root)?;
    let source = open_directory(&root, &source_id)?;
    publish(&source, &package)?;
    package.candidate.package_path = format!(
        "{source_id}/revisions/{}",
        digest(&package.candidate.digest)?
    );
    Ok(package.candidate)
}

pub fn install_package(
    data_root: &Path,
    request: &InstallRequest,
) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let package = source(&root, &request.package_path, &request.digest)?;
    capacity(&root, package.candidate.total_bytes)?;
    if children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?
        .0
        .len()
        > MAX_DIRECTORY_ENTRIES
    {
        return Err("STORAGE_LIMIT");
    }
    let app_id = Uuid::new_v4().to_string();
    root.create_dir(&app_id).map_err(|_| "MINIAPP_IO")?;
    sync_directory(&root)?;
    let app = open_directory(&root, &app_id)?;
    publish(&app, &package)?;
    let record = ActivationRecord {
        format_version: 1,
        app_id,
        generation: 1,
        display_name: package.candidate.manifest["name"]
            .as_str()
            .ok_or("INVALID_MANIFEST")?
            .into(),
        enabled: false,
        archived: false,
        active_revision: package.candidate.digest.clone(),
        grants: Grants {
            revision: package.candidate.digest.clone(),
            permissions: Vec::new(),
        },
        retained_grants: Vec::new(),
    };
    let result = result(&app, record, package.candidate)?;
    activate(&app, &result.record)?;
    Ok(result)
}

fn current(root: &Dir, app_id: &str, generation: u64) -> InspectionResult<(Dir, InstalledApp)> {
    identity(app_id)?;
    let app = open_directory(root, app_id)?;
    let installed = load_app(&app, app_id, &mut budget())?;
    if installed.record.generation != generation {
        return Err("GENERATION_CONFLICT");
    }
    if generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    Ok((app, installed))
}

fn same_app(current: &PackageCandidate, next: &PackageCandidate) -> InspectionResult<()> {
    if current.manifest["id"] != next.manifest["id"] {
        return Err("APP_ID_MISMATCH");
    }
    if current.manifest["data"]["schemaVersion"] != next.manifest["data"]["schemaVersion"] {
        return Err("DATA_SCHEMA_MISMATCH");
    }
    Ok(())
}

fn next_record(
    mut record: ActivationRecord,
    next: &PackageCandidate,
) -> InspectionResult<ActivationRecord> {
    record.generation += 1;
    // Review stays with immutable bytes. Updating never revokes a running revision.
    if record.enabled && record.active_revision != next.digest {
        record
            .retained_grants
            .retain(|grant| grant.revision != record.active_revision);
        record.retained_grants.push(record.grants.clone());
    }
    let reviewed = record
        .retained_grants
        .iter()
        .find(|grant| grant.revision == next.digest)
        .cloned();
    record
        .retained_grants
        .retain(|grant| grant.revision != next.digest);
    if record.retained_grants.len() > MAX_PACKAGES {
        return Err("STORAGE_LIMIT");
    }
    let same = record.active_revision == next.digest;
    record.active_revision = next.digest.clone();
    record.grants = Grants {
        revision: next.digest.clone(),
        permissions: if same {
            record.grants.permissions
        } else {
            reviewed.map(|grant| grant.permissions).unwrap_or_default()
        },
    };
    Ok(record)
}

pub fn rename_app(data_root: &Path, request: &RenameRequest) -> InspectionResult<InstalledApp> {
    manifest::title(&Value::String(request.display_name.clone())).map_err(|_| "INVALID_PARAMS")?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, mut installed) = current(&root, &request.app_id, request.expected_generation)?;
    capacity(&root, 0)?;
    installed.record.generation += 1;
    installed.record.display_name = request.display_name.clone();
    let installed = result(&app, installed.record, installed.package)?;
    activate(&app, &installed.record)?;
    Ok(installed)
}

pub fn set_archived(data_root: &Path, request: &ArchiveRequest) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, mut installed) = current(&root, &request.app_id, request.expected_generation)?;
    capacity(&root, 0)?;
    installed.record.generation += 1;
    installed.record.archived = request.archived;
    installed.record.enabled = false;
    installed.record.grants.permissions.clear();
    installed.record.retained_grants.clear();
    let installed = result(&app, installed.record, installed.package)?;
    activate(&app, &installed.record)?;
    Ok(installed)
}

/// Only the native picker supplies the destination. Exports contain code, never authority or state.
pub fn export_package(
    data_root: &Path,
    request: &ExportRequest,
    selected: &Path,
) -> InspectionResult<String> {
    if !selected.is_absolute() {
        return Err("INVALID_PARAMS");
    }
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (_, installed) = current(&root, &request.app_id, request.expected_generation)?;
    let package = source(
        &root,
        &installed.package.package_path,
        &installed.record.active_revision,
    )?;
    package_archive::write(selected, &package)
}

pub fn update_package(data_root: &Path, request: &UpdateRequest) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, installed) = current(&root, &request.app_id, request.expected_generation)?;
    let package = source(&root, &request.package_path, &request.digest)?;
    same_app(&installed.package, &package.candidate)?;
    capacity(&root, package.candidate.total_bytes)?;
    let record = next_record(installed.record, &package.candidate)?;
    publish(&app, &package)?;
    let result = result(&app, record, package.candidate)?;
    activate(&app, &result.record)?;
    Ok(result)
}

pub fn rollback_package(
    data_root: &Path,
    request: &RollbackRequest,
) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, installed) = current(&root, &request.app_id, request.expected_generation)?;
    let package = revision(&app, &request.revision, &mut budget())?;
    same_app(&installed.package, &package)?;
    capacity(&root, 0)?;
    let record = next_record(installed.record, &package)?;
    let result = result(&app, record, package)?;
    activate(&app, &result.record)?;
    Ok(result)
}

/// The command boundary checks platform isolation before allowing enablement.
pub fn set_enabled(data_root: &Path, request: &EnableRequest) -> InspectionResult<InstalledApp> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, mut installed) = current(&root, &request.app_id, request.expected_generation)?;
    if request.enabled && installed.record.archived {
        return Err("APP_ARCHIVED");
    }
    let mut requested = request.permissions.clone();
    requested.sort();
    if requested.len() > 32 || requested.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err("PERMISSION_DENIED");
    }
    let mut declared: Vec<String> = installed.package.manifest["permissions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|value| value.as_str().map(str::to_string).ok_or("INVALID_MANIFEST"))
        .collect::<InspectionResult<_>>()?;
    declared.sort();
    if (request.enabled && requested != declared) || (!request.enabled && !requested.is_empty()) {
        return Err("PERMISSION_DENIED");
    }
    capacity(&root, 0)?;
    installed.record.generation += 1;
    installed.record.enabled = request.enabled;
    if !request.enabled {
        installed.record.retained_grants.clear();
    }
    installed.record.grants.permissions = requested;
    let result = result(&app, installed.record, installed.package)?;
    activate(&app, &result.record)?;
    Ok(result)
}
