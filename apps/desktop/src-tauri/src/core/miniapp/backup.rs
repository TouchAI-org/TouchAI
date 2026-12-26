// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Seek},
    path::PathBuf,
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const MAX_DATABASE: u64 = 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 32768;
const MARKER: &[u8] = b"{\"formatVersion\":1,\"kind\":\"touchai-backup\"}";

pub struct ExportSnapshot {
    workspace: tempfile::TempDir,
    _lock: std::fs::File,
}
pub struct ImportSnapshot {
    workspace: tempfile::TempDir,
}

fn workspace(data_root: &Path) -> InspectionResult<tempfile::TempDir> {
    std::fs::create_dir_all(data_root).map_err(|_| "MINIAPP_IO")?;
    tempfile::Builder::new()
        .prefix("miniapp-backup-")
        .tempdir_in(data_root)
        .map_err(|_| "MINIAPP_IO")
}

fn app_folder(name: &str) -> bool {
    identity(name).is_ok()
        || name
            .strip_prefix("draft-")
            .is_some_and(|id| identity(id).is_ok())
}

fn allowed(path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() < 3
        || parts.len() > 24
        || parts[0] != "miniapps"
        || !app_folder(parts[1])
        || parts.iter().any(|name| manifest::resource(name).is_err())
    {
        return false;
    }
    if parts[1].starts_with("draft-") && parts[2..] == ["draft.json"] {
        return true;
    }
    if parts[2] == "revisions"
        && parts.len() >= 5
        && digest(&format!("sha256:{}", parts[3])).is_ok()
    {
        return (parts.len() == 5 && parts[4] == "manifest.json")
            || (parts.len() > 5 && parts[4] == "app");
    }
    if parts[1].starts_with("draft-") {
        return false;
    }
    match &parts[2..] {
        ["configuration", name] => name
            .strip_suffix(".json")
            .is_some_and(|hash| digest(&format!("sha256:{hash}")).is_ok()),
        ["app.json" | "presets.json"] | ["state", "app.json"] => true,
        ["instances", id, "instance.json" | "state.json" | "preferences.json" | "monitor.json"] => {
            identity(id).is_ok()
        }
        ["instances", id, "checkpoints", "initial.json"] => identity(id).is_ok(),
        ["instances", id, "inputs", hash] => {
            identity(id).is_ok() && digest(&format!("sha256:{hash}")).is_ok()
        }
        ["instances", id, "results", name] => {
            identity(id).is_ok()
                && name
                    .strip_suffix(".json")
                    .is_some_and(|id| identity(id).is_ok())
        }
        _ => false,
    }
}

fn read_bounded(dir: &Dir, name: &str, limit: u64) -> InspectionResult<Vec<u8>> {
    read_resource(
        dir,
        name,
        name,
        limit,
        true,
        &mut Inventory {
            hash: Sha256::new(),
            files: Vec::new(),
            entries: 0,
            bytes: 0,
            assets: None,
        },
        &mut budget(),
    )
}

fn inventory(
    dir: &Dir,
    prefix: &str,
    files: &mut BTreeMap<String, Vec<u8>>,
    total: &mut u64,
    depth: usize,
) -> InspectionResult<()> {
    if depth > 24 {
        return Err("BACKUP_LIMIT");
    }
    for child in dir.entries().map_err(|_| "MINIAPP_IO")? {
        let child = child.map_err(|_| "MINIAPP_IO")?;
        let os_name = child.file_name();
        let name = safe_name(&os_name, 240).ok_or("UNSAFE_PACKAGE")?;
        if depth == 1 && name == "staging" {
            continue;
        }
        let metadata = dir.symlink_metadata(name).map_err(|_| "MINIAPP_IO")?;
        ordinary(&metadata)?;
        let path = format!("{prefix}/{name}");
        if metadata.is_dir() {
            inventory(&open_directory(dir, name)?, &path, files, total, depth + 1)?;
        } else {
            if !allowed(&path) || metadata.nlink() != 1 {
                return Err("UNSAFE_PACKAGE");
            }
            if files.len() >= MAX_ENTRIES || total.saturating_add(metadata.len()) > MAX_STORED_BYTES
            {
                return Err("BACKUP_LIMIT");
            }
            let bytes = read_bounded(dir, name, MAX_PACKAGE_BYTES)?;
            *total += bytes.len() as u64;
            if *total > MAX_STORED_BYTES {
                return Err("BACKUP_LIMIT");
            }
            files.insert(path, bytes);
        }
    }
    Ok(())
}

fn collect(root: &Dir) -> InspectionResult<BTreeMap<String, Vec<u8>>> {
    capacity(root, 0)?;
    let mut files = BTreeMap::new();
    let mut total = 0;
    let (names, truncated) = children(root, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?;
    if truncated {
        return Err("BACKUP_LIMIT");
    }
    for name in names {
        let name = name.to_str().ok_or("UNSAFE_PACKAGE")?;
        if name == ".management.lock" || name.starts_with("import-") {
            continue;
        }
        if !app_folder(name) {
            return Err("INCOMPLETE_OPERATION");
        }
        inventory(
            &open_directory(root, name)?,
            &format!("miniapps/{name}"),
            &mut files,
            &mut total,
            1,
        )?;
    }
    Ok(files)
}

fn write_files(destination: &Dir, files: &BTreeMap<String, Vec<u8>>) -> InspectionResult<()> {
    for (path, bytes) in files {
        let mut parts = path.split('/').peekable();
        let mut dir = destination.try_clone().map_err(|_| "MINIAPP_IO")?;
        while let Some(part) = parts.next() {
            if parts.peek().is_some() {
                dir = ensure_directory(&dir, part)?;
            } else {
                write_new(&dir, part, bytes)?;
            }
        }
    }
    Ok(())
}

fn validate(data_root: &Path) -> InspectionResult<()> {
    let installed = list_installed(data_root)?;
    let drafts = drafts::list_drafts(data_root)?;
    if installed.truncated
        || drafts.truncated
        || !installed.diagnostics.is_empty()
        || !drafts.diagnostics.is_empty()
    {
        return Err("BACKUP_INVALID");
    }
    let root = root(data_root)?;
    for app in installed.apps {
        let directory = open_directory(&root, &app.record.app_id)?;
        if !missing(&directory, "state")? {
            let state: instances::StateRecord = serde_json::from_value(instances::read_json(
                &open_directory(&directory, "state")?,
                "app.json",
            )?)
            .map_err(|_| "INVALID_RECORD")?;
            if state.format_version != 1
                || state.generation == 0
                || state.generation > MAX_GENERATION
                || app.package.manifest["data"]["schemaVersion"].as_u64()
                    != Some(state.schema_version as u64)
            {
                return Err("INVALID_RECORD");
            }
        }
        instances::validate_backup(&directory, &app.record.app_id)?;
        configuration::validate_backup(&directory)?;
        let record =
            presets::list_presets(data_root, &app.record.app_id, &app.record.active_revision)?
                .record;
        if record.format_version != 1 {
            return Err("UNSUPPORTED_RECORD");
        }
    }
    for draft in drafts.drafts {
        let directory = open_directory(&root, &format!("draft-{}", draft.draft_id))?;
        if instances::read_json(&directory, "draft.json")?["formatVersion"] != 1 {
            return Err("UNSUPPORTED_RECORD");
        }
        let (names, truncated) = children(
            &open_directory(&directory, "revisions")?,
            MAX_PACKAGES,
            &mut budget(),
        )?;
        if truncated {
            return Err("BACKUP_LIMIT");
        }
        for name in names {
            revision(
                &directory,
                &format!("sha256:{}", name.to_str().ok_or("BACKUP_INVALID")?),
                &mut budget(),
            )?;
        }
    }
    Ok(())
}

pub fn prepare_export(data_root: &Path) -> InspectionResult<ExportSnapshot> {
    let workspace = workspace(data_root)?;
    let destination = Dir::open_ambient_dir(workspace.path(), cap_std::ambient_authority())
        .map_err(|_| "MINIAPP_IO")?;
    ensure_directory(&destination, "miniapps")?;
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    // An empty catalog also needs a barrier against the first installation.
    let root = ensure_directory(&data, "miniapps")?;
    let lock = lock(&root)?;
    write_files(&destination, &collect(&root)?)?;
    // Keep the source frozen across async database export, without retaining a
    // thread-bound mutex or blocking validation of the separate snapshot root.
    let lock = lock.into_file();
    validate(workspace.path())?;
    Ok(ExportSnapshot {
        workspace,
        _lock: lock,
    })
}

impl ExportSnapshot {
    pub fn database_path(&self) -> PathBuf {
        self.workspace.path().join("touchai.db")
    }
    pub fn finish(self, target: &Path) -> InspectionResult<()> {
        let (parent, name) = super::super::files::selected_parent(target)?;
        if !missing(&parent, &name)? {
            return Err("FILE_EXISTS");
        }
        let path = self.workspace.path().join("bundle.zip");
        let mut zip = ZipWriter::new(std::fs::File::create(&path).map_err(|_| "MINIAPP_IO")?);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("backup.json", options)
            .map_err(|_| "MINIAPP_IO")?;
        zip.write_all(MARKER).map_err(|_| "MINIAPP_IO")?;
        let mut database = std::fs::File::open(self.database_path()).map_err(|_| "MINIAPP_IO")?;
        let length = database.metadata().map_err(|_| "MINIAPP_IO")?.len();
        if length > MAX_DATABASE {
            return Err("BACKUP_LIMIT");
        }
        zip.start_file("touchai.db", options)
            .map_err(|_| "MINIAPP_IO")?;
        if std::io::copy(&mut (&mut database).take(MAX_DATABASE + 1), &mut zip)
            .map_err(|_| "MINIAPP_IO")?
            != length
        {
            return Err("BACKUP_LIMIT");
        }
        let root = root(self.workspace.path())?;
        for (name, bytes) in collect(&root)? {
            zip.start_file(name, options).map_err(|_| "MINIAPP_IO")?;
            zip.write_all(&bytes).map_err(|_| "MINIAPP_IO")?;
        }
        zip.finish()
            .map_err(|_| "MINIAPP_IO")?
            .sync_all()
            .map_err(|_| "MINIAPP_IO")?;
        let mut options = OpenOptions::new();
        options
            .write(true)
            .create_new(true)
            .follow(FollowSymlinks::No);
        let mut output = parent
            .open_with(&name, &options)
            .map_err(|_| "MINIAPP_IO")?;
        let mut input = std::fs::File::open(&path).map_err(|_| "MINIAPP_IO")?;
        std::io::copy(&mut input, &mut output)
            .and_then(|_| output.sync_all())
            .map_err(|_| "BACKUP_EXPORT_UNCERTAIN")?;
        Ok(())
    }
}

fn extract<R: Read + Seek>(mut zip: ZipArchive<R>, destination: &Dir) -> InspectionResult<()> {
    if zip.len() > MAX_ENTRIES + 2 {
        return Err("BACKUP_LIMIT");
    }
    if zip.has_duplicate_names() {
        return Err("BACKUP_INVALID");
    }
    zip.validate_header_consistency()
        .map_err(|_| "BACKUP_INVALID")?;
    let mut names = BTreeSet::new();
    let mut paths = BTreeSet::new();
    let mut total = 0u64;
    let mut database = false;
    let mut marker = false;
    for index in 0..zip.len() {
        let mut file = zip.by_index(index).map_err(|_| "BACKUP_INVALID")?;
        let name = file.name().map_err(|_| "BACKUP_INVALID")?.into_owned();
        if !names.insert(name.to_lowercase())
            || file.is_dir()
            || file.is_symlink()
            || file.enclosed_name().is_none()
            || file
                .unix_mode()
                .is_some_and(|mode| mode & 0o170000 != 0 && mode & 0o170000 != 0o100000)
        {
            return Err("BACKUP_INVALID");
        }
        let limit = if name == "touchai.db" {
            database = true;
            MAX_DATABASE
        } else if name == "backup.json" {
            128
        } else if allowed(&name) {
            total = total.checked_add(file.size()).ok_or("BACKUP_LIMIT")?;
            if total > MAX_STORED_BYTES {
                return Err("BACKUP_LIMIT");
            }
            MAX_PACKAGE_BYTES
        } else {
            return Err("BACKUP_INVALID");
        };
        if file.size() > limit {
            return Err("BACKUP_LIMIT");
        }
        let expected = file.size();
        if name == "backup.json" {
            let mut bytes = Vec::new();
            (&mut file)
                .take(limit + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "BACKUP_INVALID")?;
            if bytes != MARKER {
                return Err("BACKUP_INVALID");
            }
            marker = true;
            continue;
        }
        let mut parts = name.split('/').peekable();
        let mut prefix = String::new();
        let mut dir = destination.try_clone().map_err(|_| "MINIAPP_IO")?;
        while let Some(part) = parts.next() {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(part);
            paths.insert(prefix.clone());
            if paths.len() > MAX_ENTRIES {
                return Err("BACKUP_LIMIT");
            }
            if parts.peek().is_some() {
                dir = ensure_directory(&dir, part)?;
            } else {
                let mut options = OpenOptions::new();
                options
                    .write(true)
                    .create_new(true)
                    .follow(FollowSymlinks::No);
                let mut output = dir.open_with(part, &options).map_err(|_| "MINIAPP_IO")?;
                if std::io::copy(&mut (&mut file).take(limit + 1), &mut output)
                    .map_err(|_| "BACKUP_INVALID")?
                    != expected
                {
                    return Err("BACKUP_LIMIT");
                }
                output.sync_all().map_err(|_| "MINIAPP_IO")?;
            }
        }
    }
    if !database || !marker {
        return Err("BACKUP_INVALID");
    }
    Ok(())
}

pub fn prepare_import(source: &Path, data_root: &Path) -> InspectionResult<ImportSnapshot> {
    let (parent, name) = super::super::files::selected_parent(source)?;
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    let mut file = parent
        .open_with(&name, &options)
        .map_err(|_| "MINIAPP_IO")?;
    let metadata = file.metadata().map_err(|_| "MINIAPP_IO")?;
    ordinary(&metadata)?;
    if !metadata.is_file()
        || metadata.nlink() != 1
        || metadata.len() > MAX_DATABASE + MAX_STORED_BYTES + 8 * 1024 * 1024
    {
        return Err("BACKUP_LIMIT");
    }
    // zip allocates its directory from EOCD metadata before exposing entry limits.
    // Our bounded writer needs neither ZIP64 nor archive comments; constrain that
    // fixed footer before allowing the library to allocate or parse any entries.
    if metadata.len() < 42 {
        return Err("BACKUP_INVALID");
    }
    file.seek(std::io::SeekFrom::End(-42))
        .map_err(|_| "BACKUP_INVALID")?;
    let mut tail = [0u8; 42];
    file.read_exact(&mut tail).map_err(|_| "BACKUP_INVALID")?;
    let end = &tail[20..];
    let count = u16::from_le_bytes([end[10], end[11]]) as usize;
    let central_size = u32::from_le_bytes([end[12], end[13], end[14], end[15]]) as u64;
    let central_start = u32::from_le_bytes([end[16], end[17], end[18], end[19]]) as u64;
    if end[..4] != *b"PK\x05\x06"
        || end[4..8] != [0; 4]
        || end[8..10] != end[10..12]
        || end[20..22] != [0; 2]
        || tail[..4] == *b"PK\x06\x07"
        || count > MAX_ENTRIES + 2
        || central_size > 16 * 1024 * 1024
        || central_start + central_size + 22 != metadata.len()
    {
        return Err("BACKUP_INVALID");
    }
    file.seek(std::io::SeekFrom::Start(0))
        .map_err(|_| "BACKUP_INVALID")?;
    let archive = ZipArchive::with_config(
        zip::read::Config {
            archive_offset: zip::read::ArchiveOffset::Known(0),
        },
        file,
    )
    .map_err(|_| "BACKUP_INVALID")?;
    let workspace = workspace(data_root)?;
    let destination = Dir::open_ambient_dir(workspace.path(), cap_std::ambient_authority())
        .map_err(|_| "MINIAPP_IO")?;
    ensure_directory(&destination, "miniapps")?;
    extract(archive, &destination)?;
    validate(workspace.path())?;
    let root = root(workspace.path())?;
    let mut files = collect(&root)?;
    for (path, bytes) in &mut files {
        let parts: Vec<_> = path.split('/').collect();
        if parts.len() == 3 && parts[2] == "app.json" {
            let mut record: ActivationRecord =
                serde_json::from_slice(bytes).map_err(|_| "INVALID_RECORD")?;
            record.enabled = false;
            record.grants.permissions.clear();
            record.retained_grants.clear();
            *bytes = serde_json::to_vec(&record).map_err(|_| "INVALID_RECORD")?;
        }
        if parts.len() == 5 && parts[2] == "instances" && parts[4] == "preferences.json" {
            let mut prefs: instances::InstancePreferences =
                serde_json::from_slice(bytes).map_err(|_| "INVALID_RECORD")?;
            prefs.paused = true;
            prefs.restore = false;
            prefs.pinned = false;
            *bytes = serde_json::to_vec(&prefs).map_err(|_| "INVALID_RECORD")?;
        }
        if parts.len() == 5 && parts[2] == "instances" && parts[4] == "monitor.json" {
            let mut record: monitors::MonitorRecord =
                serde_json::from_slice(bytes).map_err(|_| "INVALID_RECORD")?;
            record.enabled = false;
            *bytes = serde_json::to_vec(&record).map_err(|_| "INVALID_RECORD")?;
        }
    }
    let instances = files
        .keys()
        .filter(|path| path.ends_with("/instance.json") && path.split('/').count() == 5)
        .cloned()
        .collect::<Vec<_>>();
    for path in instances {
        let path = path.replace("/instance.json", "/preferences.json");
        if !files.contains_key(&path) {
            files.insert(
                path,
                serde_json::to_vec(&instances::InstancePreferences {
                    generation: 1,
                    paused: true,
                    ..Default::default()
                })
                .map_err(|_| "INVALID_RECORD")?,
            );
        }
    }
    // Normalized content lives in a second owned staging directory; source bytes stay untouched.
    let normalized = ensure_directory(&destination, "normalized")?;
    ensure_directory(&normalized, "miniapps")?;
    write_files(&normalized, &files)?;
    validate(&workspace.path().join("normalized"))?;
    Ok(ImportSnapshot { workspace })
}

impl ImportSnapshot {
    pub fn database_path(&self) -> PathBuf {
        self.workspace.path().join("touchai.db")
    }
    pub fn publish(&self, data_root: &Path) -> InspectionResult<()> {
        let source = root(&self.workspace.path().join("normalized"))?;
        let data = Dir::open_ambient_dir(data_root, cap_std::ambient_authority())
            .map_err(|_| "MINIAPP_IO")?;
        let destination = ensure_directory(&data, "miniapps")?;
        let _lock = lock(&destination)?;
        let incoming = collect(&source)?;
        let folders = incoming
            .keys()
            .filter_map(|path| path.split('/').nth(1))
            .collect::<BTreeSet<_>>();
        let mut publish = Vec::new();
        for folder in folders {
            if missing(&destination, folder)? {
                publish.push(folder.to_owned());
                continue;
            }
            let mut existing = BTreeMap::new();
            inventory(
                &open_directory(&destination, folder)?,
                &format!("miniapps/{folder}"),
                &mut existing,
                &mut 0,
                1,
            )?;
            let expected = incoming
                .iter()
                .filter(|(path, _)| path.split('/').nth(1) == Some(folder))
                .collect::<Vec<_>>();
            if existing.len() != expected.len()
                || expected
                    .iter()
                    .any(|(path, bytes)| existing.get(*path) != Some(*bytes))
            {
                return Err("BACKUP_CONFLICT");
            }
        }
        let added = incoming
            .iter()
            .filter(|(path, _)| {
                path.split('/')
                    .nth(1)
                    .is_some_and(|folder| publish.iter().any(|item| item == folder))
            })
            .map(|(_, bytes)| bytes.len() as u64)
            .sum();
        capacity(&destination, added)?;
        let count = children(&destination, MAX_DIRECTORY_ENTRIES + 1, &mut budget())?
            .0
            .len();
        if count + publish.len() > MAX_DIRECTORY_ENTRIES + 1 {
            return Err("STORAGE_LIMIT");
        }
        for folder in publish {
            source
                .rename(&folder, &destination, &folder)
                .map_err(|_| "BACKUP_RESTORE_UNCERTAIN")?;
        }
        sync_directory(&destination).map_err(|_| "BACKUP_RESTORE_UNCERTAIN")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(data: &Path) -> String {
        let draft = drafts::save_draft(data, &serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.backup-test","name":"Backup test","version":"1.0.0","hostApi":"^1.0.0",
                "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["storage:instance"],
                "contributes":{"entries":[{"id":"main","title":"Backup test","defaultMode":"standalone_tool",
                    "modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}},
            "files":{"index.html":"<!doctype html><body>Backup test</body>"}
        })).unwrap()).unwrap();
        let app = drafts::publish_draft(data, &draft.draft_id, &draft.package.digest).unwrap();
        set_enabled(
            data,
            &EnableRequest {
                app_id: app.record.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["storage:instance".into()],
            },
        )
        .unwrap();
        let subject = instances::open_instance(data, &serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
        instances::write_state(
            data,
            &subject,
            instances::StateScope::Instance,
            0,
            json!({"saved":42}),
        )
        .unwrap();
        app.record.app_id
    }

    #[test]
    fn user_given_selected_search_files_when_reopening_and_restoring_then_original_bytes_survive_source_removal_and_grants_stay_required(
    ) {
        let source = tempfile::TempDir::new().unwrap();
        let draft = drafts::save_draft(source.path(), &serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.file-input","name":"File input","version":"1.0.0","hostApi":"^1.0.0",
            "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["files:read"],
            "contributes":{"entries":[{"id":"main","title":"File input","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}],
            "search":[{"id":"open","entryId":"main","mode":"standalone_tool","keywords":[],"accepts":["file"]}]}},
            "files":{"index.html":"<!doctype html><body>Files</body>"}
        })).unwrap()).unwrap();
        let app =
            drafts::publish_draft(source.path(), &draft.draft_id, &draft.package.digest).unwrap();
        set_enabled(
            source.path(),
            &EnableRequest {
                app_id: app.record.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["files:read".into()],
            },
        )
        .unwrap();
        let request: instances::OpenRequest = serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"standalone_tool","contributionId":"open","input":{"files":[{"id":"selected","name":"report.txt","kind":"file"}]}})).unwrap();
        let selected = vec![super::super::files::FileSnapshot {
            name: "report.txt".into(),
            bytes: std::sync::Arc::from(&b"captured bytes"[..]),
        }];
        let instance =
            instances::open_instance_with_files(source.path(), &request, &selected).unwrap();
        drop(selected);
        let prepared = instances::prepare_instance(source.path(), &instance).unwrap();
        assert_eq!(&*prepared.input_files[0].bytes, b"captured bytes");
        let bundle = source.path().join("files.touchai");
        let snapshot = prepare_export(source.path()).unwrap();
        std::fs::write(snapshot.database_path(), b"sqlite-fixture").unwrap();
        snapshot.finish(&bundle).unwrap();
        let target = tempfile::TempDir::new().unwrap();
        prepare_import(&bundle, target.path())
            .unwrap()
            .publish(target.path())
            .unwrap();
        assert_eq!(
            instances::prepare_instance(target.path(), &instance).unwrap_err(),
            "APP_DISABLED"
        );
        let app = list_installed(target.path()).unwrap().apps.remove(0);
        set_enabled(
            target.path(),
            &EnableRequest {
                app_id: app.record.app_id.clone(),
                expected_generation: app.record.generation,
                enabled: true,
                permissions: vec!["files:read".into()],
            },
        )
        .unwrap();
        let saved = instances::get_instance(target.path(), &instance.app_id, &instance.instance_id)
            .unwrap();
        instances::update_preferences(
            target.path(),
            &instances::PreferenceRequest {
                app_id: instance.app_id.clone(),
                instance_id: instance.instance_id.clone(),
                expected_generation: saved.preferences.generation,
                paused: false,
                restore: false,
                pinned: false,
                placement: None,
            },
        )
        .unwrap();
        assert_eq!(
            &*instances::prepare_instance(target.path(), &instance)
                .unwrap()
                .input_files[0]
                .bytes,
            b"captured bytes"
        );
        assert_eq!(
            instances::open_instance(source.path(), &request).unwrap_err(),
            "INPUT_UNSUPPORTED"
        );
    }

    #[test]
    fn user_given_no_installed_apps_when_restoring_a_complete_backup_then_the_database_is_available_and_the_catalog_stays_empty(
    ) {
        let source = tempfile::TempDir::new().unwrap();
        let bundle = source.path().join("empty.touchai");
        let snapshot = prepare_export(source.path()).unwrap();
        std::fs::write(snapshot.database_path(), b"sqlite-fixture").unwrap();
        snapshot.finish(&bundle).unwrap();
        let restored = tempfile::TempDir::new().unwrap();
        let snapshot = prepare_import(&bundle, restored.path()).unwrap();
        snapshot.publish(restored.path()).unwrap();
        assert_eq!(
            std::fs::read(snapshot.database_path()).unwrap(),
            b"sqlite-fixture"
        );
        assert!(list_installed(restored.path()).unwrap().apps.is_empty());
    }

    #[test]
    fn user_given_inconsistent_saved_parameters_when_exporting_then_the_invalid_backup_is_rejected_and_original_state_is_preserved(
    ) {
        let source = tempfile::TempDir::new().unwrap();
        let id = fixture(source.path());
        let subject = instances::list_instances(source.path(), &id)
            .unwrap()
            .instances
            .remove(0)
            .instance;
        let path = source.path().join(format!(
            "miniapps/{id}/instances/{}/instance.json",
            subject.instance_id
        ));
        let mut record = serde_json::to_value(&subject).unwrap();
        record["parameters"] = json!({"undeclared":42});
        let damaged = serde_json::to_vec(&record).unwrap();
        std::fs::write(&path, &damaged).unwrap();
        assert!(matches!(
            prepare_export(source.path()),
            Err("INVALID_RECORD")
        ));
        assert_eq!(std::fs::read(&path).unwrap(), damaged);
        std::fs::write(&path, serde_json::to_vec(&subject).unwrap()).unwrap();
        assert!(prepare_export(source.path()).is_ok());
    }

    #[test]
    fn user_given_saved_code_and_state_when_restoring_a_bundle_then_preserves_data_but_requires_local_reauthorization_and_retries_without_overwriting(
    ) {
        let source = tempfile::TempDir::new().unwrap();
        let id = fixture(source.path());
        let bundle = source.path().join("backup.touchai");
        let snapshot = prepare_export(source.path()).unwrap();
        std::fs::write(snapshot.database_path(), b"sqlite-fixture").unwrap();
        snapshot.finish(&bundle).unwrap();
        let restored = tempfile::TempDir::new().unwrap();
        let snapshot = prepare_import(&bundle, restored.path()).unwrap();
        assert_eq!(
            std::fs::read(snapshot.database_path()).unwrap(),
            b"sqlite-fixture"
        );
        snapshot.publish(restored.path()).unwrap();
        let installed = list_installed(restored.path()).unwrap();
        assert_eq!(installed.apps.len(), 1);
        assert!(!installed.apps[0].record.enabled);
        assert!(installed.apps[0].record.grants.permissions.is_empty());
        let original = instances::list_instances(source.path(), &id).unwrap();
        let copied = instances::list_instances(restored.path(), &id).unwrap();
        assert_eq!(original.instances[0].instance, copied.instances[0].instance);
        assert!(copied.instances[0].preferences.paused);
        assert!(!copied.instances[0].preferences.restore);
        let state_path = format!(
            "miniapps/{id}/instances/{}/state.json",
            copied.instances[0].instance.instance_id
        );
        assert_eq!(
            std::fs::read(source.path().join(&state_path)).unwrap(),
            std::fs::read(restored.path().join(&state_path)).unwrap()
        );
        prepare_import(&bundle, restored.path())
            .unwrap()
            .publish(restored.path())
            .unwrap();
        std::fs::write(restored.path().join(&state_path), b"newer-local-data").unwrap();
        assert!(matches!(
            prepare_import(&bundle, restored.path())
                .unwrap()
                .publish(restored.path()),
            Err("BACKUP_CONFLICT")
        ));
        assert_eq!(
            std::fs::read(restored.path().join(&state_path)).unwrap(),
            b"newer-local-data"
        );
    }

    #[test]
    fn user_given_a_malicious_or_incomplete_archive_when_restoring_then_no_application_is_published(
    ) {
        let root = tempfile::TempDir::new().unwrap();
        let target = root.path().join("restore");
        std::fs::create_dir(&target).unwrap();
        for name in [
            "../outside",
            "miniapps/../../outside",
            "miniapps/app/linked",
            "touchai.db",
        ] {
            let path = root.path().join("invalid.touchai");
            let mut archive = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(b"invalid").unwrap();
            archive.finish().unwrap();
            assert!(prepare_import(&path, &target).is_err());
            assert!(!target.join("miniapps").exists());
            assert!(!root.path().join("outside").exists());
        }
    }
}
