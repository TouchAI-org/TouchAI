use super::{files, operation, path_key, MAX_ENTRIES};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

pub(crate) const DIRECTORIES: [&str; 6] =
    ["data", "cache", "logs", "assets", "computer-use", "skills"];
const CONFIG: &str = "data-location.json";
const MOVE_OWNER: &str = ".touchai-move-owner.json";
const MOVE_FILES: &str = ".touchai-move-files.json";

#[derive(Clone, Deserialize, Serialize)]
struct PreparedMove {
    path: PathBuf,
    target: PathBuf,
    token: String,
}

struct MoveDirectory {
    path: PathBuf,
    _temporary: Option<tempfile::TempDir>,
}

impl MoveDirectory {
    fn path(&self) -> &Path {
        &self.path
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LocationConfig {
    active: Option<PathBuf>,
    pending: Option<PathBuf>,
    notice: Option<String>,
    previous: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prepared: Option<PreparedMove>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataLocationInfo {
    current_path: PathBuf,
    pending_path: Option<PathBuf>,
    notice: Option<String>,
    previous_path: Option<PathBuf>,
}

pub struct DataLocationRuntime {
    base: PathBuf,
    current: PathBuf,
    config: Mutex<LocationConfig>,
    _lock: File,
}

fn read_config(base: &Path) -> Result<LocationConfig, String> {
    let path = base.join(CONFIG);
    files::validate_path(&path)?;
    match fs::metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(LocationConfig::default()),
        Ok(metadata) if metadata.len() <= 65_536 => {
            serde_json::from_reader(File::open(path).map_err(|_| "storage_io_failed")?)
                .map_err(|_| "storage_invalid_path".into())
        }
        _ => Err("storage_invalid_path".into()),
    }
}

fn write_config(base: &Path, config: &LocationConfig) -> Result<(), String> {
    files::validate_path(base)?;
    let mut temporary = tempfile::NamedTempFile::new_in(base).map_err(|_| "storage_io_failed")?;
    serde_json::to_writer(&mut temporary, config).map_err(|_| "storage_io_failed")?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|_| "storage_io_failed")?;
    let committed = temporary
        .persist(base.join(CONFIG))
        .map_err(|_| "storage_io_failed")?;
    committed.sync_all().map_err(|_| "storage_io_failed")?;
    sync_directory(base)?;
    Ok(())
}

fn sync_directory(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    File::open(path)
        .and_then(|directory| directory.sync_all())
        .map_err(|_| "storage_io_failed")?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn validate_destination(source: &Path, target: &Path) -> Result<(), String> {
    files::validate_path(target)?;
    let source_key = path_key(source);
    let target_key = path_key(target);
    if source_key == target_key
        || source_key.starts_with(&format!("{target_key}/"))
        || target_key.starts_with(&format!("{source_key}/"))
    {
        return Err("storage_move_overlap".into());
    }
    let parent = target.parent().ok_or("storage_invalid_path")?;
    if !parent.is_dir() {
        return Err("storage_invalid_path".into());
    }
    if target.exists()
        && (!target.is_dir()
            || fs::read_dir(target)
                .map_err(|_| "storage_io_failed")?
                .next()
                .is_some())
    {
        return Err("storage_move_not_empty".into());
    }
    Ok(())
}

fn source_files(source: &Path) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    for directory in DIRECTORIES {
        paths.extend(files::walk_entries(
            &source.join(directory),
            MAX_ENTRIES.saturating_sub(paths.len()),
            true,
        )?);
    }
    Ok(paths)
}

fn check_space(paths: &[PathBuf], target: &Path) -> Result<(), String> {
    let mut required = 32_u64 * 1024 * 1024;
    for path in paths {
        required = required
            .checked_add(fs::metadata(path).map_err(|_| "storage_io_failed")?.len())
            .ok_or("storage_insufficient_space")?;
    }
    if files::available_space(target.parent().ok_or("storage_invalid_path")?)?
        < required.saturating_mul(2)
    {
        return Err("storage_insufficient_space".into());
    }
    Ok(())
}

impl DataLocationRuntime {
    pub async fn initialize(base: PathBuf) -> Result<Self, String> {
        let logical_base = base.clone();
        let base = files::resolve_platform_path(&base)?;
        fs::create_dir_all(&base).map_err(|_| "storage_io_failed")?;
        let lock_path = base.join("data-location.lock");
        files::validate_path(&lock_path)?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(lock_path)
            .map_err(|_| "storage_io_failed")?;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            match lock.try_lock() {
                Ok(()) => break,
                Err(std::fs::TryLockError::WouldBlock)
                    if tokio::time::Instant::now() < deadline =>
                {
                    tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                }
                Err(std::fs::TryLockError::WouldBlock) => return Err("storage_busy".into()),
                Err(_) => return Err("storage_io_failed".into()),
            }
        }
        let mut config = read_config(&base)?;
        if config.previous.is_some() && config.notice.is_none() {
            config.notice = Some("storage_move_cleanup_pending".into());
        }
        let source = config.active.clone().unwrap_or_else(|| base.clone());
        files::validate_path(&source)?;
        if config.active.is_some() && !source.join("data/touchai.db").is_file() {
            return Err("storage_move_source_missing".into());
        }
        if let Some(target) = config.pending.take() {
            let logical_source = config.active.as_ref().unwrap_or(&logical_base).clone();
            match relocate(&base, &source, &logical_source, &target, &mut config).await {
                Ok(()) => {}
                Err(error) => {
                    config.notice = Some(if config.active.as_ref() == Some(&target) {
                        "storage_move_cleanup_pending".into()
                    } else {
                        error
                    });
                    if config.active.as_ref() != Some(&target) {
                        if let Some(prepared) = config.prepared.take() {
                            if !prepared.path.exists() && owns_prepared(&prepared, &target)? {
                                fs::rename(&target, &prepared.path)
                                    .map_err(|_| "storage_io_failed")?;
                            }
                            remove_prepared(&prepared)?;
                        }
                    }
                    write_config(&base, &config)?;
                }
            }
        } else if let Some(prepared) = config.prepared.take() {
            remove_prepared(&prepared)?;
            config.notice = Some("storage_operation_interrupted".into());
            write_config(&base, &config)?;
        }
        if let (Some(previous), Some(active)) = (&config.previous, &config.active) {
            if active.join(MOVE_FILES).is_file() {
                let previous = previous.clone();
                let active = active.clone();
                let cleaned =
                    tokio::task::spawn_blocking(move || resume_source_cleanup(&previous, &active))
                        .await
                        .map_err(|_| "storage_io_failed")??;
                if cleaned {
                    config.previous = None;
                    config.notice = None;
                    write_config(&base, &config)?;
                }
            }
        }
        let current = config.active.clone().unwrap_or(logical_base);
        Ok(Self {
            base,
            current,
            config: Mutex::new(config),
            _lock: lock,
        })
    }

    pub fn current(&self) -> &Path {
        &self.current
    }

    pub fn operation_path(&self) -> PathBuf {
        self.base.join("data-operation.json")
    }

    pub fn reconcile_operation(
        &self,
        operations: &operation::OperationRuntime,
    ) -> Result<(), String> {
        if let Some(status) = operations.status()? {
            if matches!(status.kind, operation::OperationKind::Move) {
                let info = self.info()?;
                if let Some(error) = info.notice {
                    operations.complete_move(
                        &status.id,
                        Err(error),
                        info.pending_path.is_some(),
                    )?;
                } else if info.pending_path.is_some() {
                    operations.complete_move(
                        &status.id,
                        Ok(serde_json::to_value(info).map_err(|_| "storage_io_failed")?),
                        true,
                    )?;
                } else if status.state == "interrupted"
                    && status.phase == "ready"
                    && self.relocated()
                {
                    operations.complete_move(
                        &status.id,
                        Ok(serde_json::to_value(info).map_err(|_| "storage_io_failed")?),
                        false,
                    )?;
                }
            }
        }
        Ok(())
    }

    pub fn relocated(&self) -> bool {
        self.config
            .lock()
            .map(|config| config.active.is_some())
            .unwrap_or(true)
    }

    pub fn info(&self) -> Result<DataLocationInfo, String> {
        let config = self.config.lock().map_err(|_| "storage_io_failed")?;
        Ok(DataLocationInfo {
            current_path: self.current.clone(),
            pending_path: config.pending.clone(),
            notice: config.notice.clone(),
            previous_path: config.previous.clone(),
        })
    }

    #[cfg(test)]
    pub fn schedule(&self, target: PathBuf) -> Result<DataLocationInfo, String> {
        let target = files::resolve_platform_path(&target)?;
        let source = files::resolve_platform_path(&self.current)?;
        validate_destination(&source, &target)?;
        let paths = source_files(&source)?;
        check_space(&paths, &target)?;
        let mut config = self.config.lock().map_err(|_| "storage_io_failed")?;
        let next = LocationConfig {
            pending: Some(target),
            notice: None,
            ..config.clone()
        };
        write_config(&self.base, &next)?;
        *config = next;
        drop(config);
        self.info()
    }

    pub async fn prepare(
        &self,
        target: PathBuf,
        database: &crate::core::database::DatabaseRuntime,
    ) -> Result<DataLocationInfo, String> {
        let target = files::resolve_platform_path(&target)?;
        let source = files::resolve_platform_path(&self.current)?;
        validate_destination(&source, &target)?;
        let staging = tempfile::Builder::new()
            .prefix(".touchai-move-")
            .tempdir_in(target.parent().ok_or("storage_invalid_path")?)
            .map_err(|_| "storage_io_failed")?;
        let prepared = PreparedMove {
            path: staging.path().to_path_buf(),
            target: target.clone(),
            token: uuid::Uuid::new_v4().to_string(),
        };
        fs::write(staging.path().join(MOVE_OWNER), prepared.token.as_bytes())
            .map_err(|_| "storage_io_failed")?;
        {
            let mut config = self.config.lock().map_err(|_| "storage_io_failed")?;
            if config.pending.is_some() || config.prepared.is_some() {
                return Err("storage_busy".into());
            }
            let next = LocationConfig {
                prepared: Some(prepared.clone()),
                ..config.clone()
            };
            write_config(&self.base, &next)?;
            *config = next;
        }
        let path = staging.keep();
        let result = async {
            let source = source.clone();
            let destination = path.clone();
            let context = operation::Operation::current();
            tokio::task::spawn_blocking(move || {
                operation::Operation::blocking(context, || {
                    let paths = source_files(&source)?;
                    check_space(&paths, &target)?;
                    let paths: Vec<_> = paths
                        .into_iter()
                        .filter(|path| {
                            !path.starts_with(source.join("data"))
                                && !path.starts_with(source.join("logs"))
                        })
                        .collect();
                    let total = paths
                        .iter()
                        .filter_map(|path| fs::metadata(path).ok())
                        .filter(|metadata| metadata.is_file())
                        .map(|metadata| metadata.len())
                        .sum();
                    operation::phase("copying", Some(total))?;
                    for path in paths {
                        operation::check()?;
                        let output = destination.join(
                            path.strip_prefix(&source)
                                .map_err(|_| "storage_invalid_path")?,
                        );
                        if path.is_dir() {
                            fs::create_dir_all(output).map_err(|_| "storage_io_failed")?;
                        } else {
                            copy_file(&source, &path, &output)?;
                        }
                    }
                    Ok::<_, String>(())
                })
            })
            .await
            .map_err(|_| "storage_io_failed")??;
            operation::phase("snapshot", None)?;
            fs::create_dir_all(path.join("data")).map_err(|_| "storage_io_failed")?;
            database
                .relocation_snapshot(&path.join("data/touchai.db"))
                .await?;
            operation::commit("ready")?;
            let mut config = self.config.lock().map_err(|_| "storage_io_failed")?;
            let next = LocationConfig {
                pending: Some(prepared.target.clone()),
                notice: None,
                ..config.clone()
            };
            write_config(&self.base, &next)?;
            *config = next;
            Ok::<_, String>(())
        }
        .await;
        if let Err(error) = result {
            self.cancel()?;
            return Err(error);
        }
        self.info()
    }

    pub fn cancel(&self) -> Result<DataLocationInfo, String> {
        let mut config = self.config.lock().map_err(|_| "storage_io_failed")?;
        if let Some(prepared) = &config.prepared {
            remove_prepared(prepared)?;
        }
        let next = LocationConfig {
            pending: None,
            prepared: None,
            ..config.clone()
        };
        write_config(&self.base, &next)?;
        *config = next;
        drop(config);
        self.info()
    }
}

#[derive(Deserialize, Serialize)]
struct CopiedFile {
    path: PathBuf,
    identity: files::FileIdentity,
    hash: String,
    #[serde(default)]
    target_hash: Option<String>,
}

fn verified_destination(source: &Path, target: &Path, file: &Path) -> Result<PathBuf, String> {
    let relative = file
        .strip_prefix(source)
        .map_err(|_| "storage_invalid_path")?;
    if relative.parent() == Some(Path::new("data"))
        && matches!(
            relative.file_name().and_then(|name| name.to_str()),
            Some("touchai.db-wal" | "touchai.db-shm" | "touchai.db-journal")
        )
    {
        Ok(target.join("data/touchai.db"))
    } else {
        Ok(target.join(relative))
    }
}

async fn relocate(
    base: &Path,
    source: &Path,
    logical_source: &Path,
    target: &Path,
    config: &mut LocationConfig,
) -> Result<(), String> {
    if let Some(prepared) = &config.prepared {
        if !prepared.path.exists() && owns_prepared(prepared, target)? {
            fs::rename(target, &prepared.path).map_err(|_| "storage_io_failed")?;
        }
    }
    validate_destination(source, target)?;
    let source_owned = source.to_path_buf();
    let target_owned = target.to_path_buf();
    let prepared = config.prepared.clone();
    let (staging, copied, mut directories) = tokio::task::spawn_blocking(move || {
        let paths = source_files(&source_owned)?;
        if let Some(prepared) = &prepared {
            if !owns_prepared(prepared, &prepared.path)? {
                return Err("storage_invalid_path".into());
            }
            let required = paths
                .iter()
                .try_fold(32_u64 * 1024 * 1024, |required, path| {
                    let destination = prepared.path.join(
                        path.strip_prefix(&source_owned)
                            .map_err(|_| "storage_invalid_path")?,
                    );
                    let source_size = fs::metadata(path).map_err(|_| "storage_io_failed")?.len();
                    let existing_size = fs::metadata(destination)
                        .map(|metadata| metadata.len())
                        .unwrap_or(0);
                    Ok::<_, String>(
                        required.saturating_add(source_size.saturating_sub(existing_size)),
                    )
                })?;
            if files::available_space(target_owned.parent().ok_or("storage_invalid_path")?)?
                < required
            {
                return Err("storage_insufficient_space".into());
            }
        } else {
            check_space(&paths, &target_owned)?;
        }
        if !source_owned.join("data/touchai.db").is_file() {
            return Err("storage_move_source_missing".into());
        }
        let staging = if let Some(prepared) = prepared {
            if !owns_prepared(&prepared, &prepared.path)? {
                return Err("storage_invalid_path".into());
            }
            let existing = source_files(&prepared.path)?;
            for path in existing.into_iter().rev() {
                let source_path = source_owned.join(
                    path.strip_prefix(&prepared.path)
                        .map_err(|_| "storage_invalid_path")?,
                );
                if !source_path.exists() {
                    if path.is_dir() {
                        fs::remove_dir(&path).map_err(|_| "storage_io_failed")?;
                    } else {
                        remove_staged(&prepared.path, &path)?;
                    }
                }
            }
            MoveDirectory {
                path: prepared.path,
                _temporary: None,
            }
        } else {
            let temporary = tempfile::Builder::new()
                .prefix(".touchai-move-")
                .tempdir_in(target_owned.parent().ok_or("storage_invalid_path")?)
                .map_err(|_| "storage_io_failed")?;
            MoveDirectory {
                path: temporary.path().to_path_buf(),
                _temporary: Some(temporary),
            }
        };
        let mut copied = Vec::new();
        let mut directories = Vec::new();
        let mut aliases = std::collections::HashMap::<files::FileIdentity, PathBuf>::new();
        for path in paths {
            let relative = path
                .strip_prefix(&source_owned)
                .map_err(|_| "storage_invalid_path")?;
            let destination = staging.path().join(relative);
            if fs::symlink_metadata(&path)
                .map_err(|_| "storage_io_failed")?
                .is_dir()
            {
                fs::create_dir_all(&destination).map_err(|_| "storage_io_failed")?;
                directories.push(path);
                continue;
            }
            fs::create_dir_all(destination.parent().ok_or("storage_invalid_path")?)
                .map_err(|_| "storage_io_failed")?;
            let identity = files::physical_file(&path)?
                .identity
                .ok_or("storage_invalid_path")?;
            if let Some(peer) = aliases.get(&identity) {
                if destination.exists() {
                    remove_staged(staging.path(), &destination)?;
                }
                if fs::hard_link(peer, &destination).is_ok() {
                    copied.push(CopiedFile {
                        path,
                        identity,
                        hash: files::sha256_file(peer)?,
                        target_hash: None,
                    });
                    continue;
                }
            }
            if destination.exists()
                && files::sha256_file(&destination)? == files::sha256_file(&path)?
            {
                aliases.insert(identity.clone(), destination);
                copied.push(CopiedFile {
                    path: path.clone(),
                    identity,
                    hash: files::sha256_file(&path)?,
                    target_hash: None,
                });
                continue;
            }
            if destination.exists() {
                remove_staged(staging.path(), &destination)?;
            }
            let mut input = files::open_owned(&source_owned, &path)?;
            let mut output = File::options()
                .create_new(true)
                .write(true)
                .open(&destination)
                .map_err(|_| "storage_io_failed")?;
            std::io::copy(&mut input, &mut output).map_err(|_| "storage_io_failed")?;
            output.flush().map_err(|_| "storage_io_failed")?;
            output.sync_all().map_err(|_| "storage_io_failed")?;
            let hash = files::sha256_file(&path)?;
            if files::sha256_file(&destination)? != hash
                || files::physical_file(&path)?.identity.as_ref() != Some(&identity)
            {
                return Err("storage_io_failed".into());
            }
            let metadata = fs::metadata(&path).map_err(|_| "storage_io_failed")?;
            output
                .set_times(
                    fs::FileTimes::new()
                        .set_modified(metadata.modified().map_err(|_| "storage_io_failed")?),
                )
                .map_err(|_| "storage_io_failed")?;
            drop(output);
            fs::set_permissions(&destination, metadata.permissions())
                .map_err(|_| "storage_io_failed")?;
            aliases.insert(identity.clone(), destination);
            copied.push(CopiedFile {
                path,
                identity,
                hash,
                target_hash: None,
            });
        }
        for copied in &copied {
            if files::physical_file(&copied.path)?.identity.as_ref() != Some(&copied.identity)
                || files::sha256_file(&copied.path)? != copied.hash
            {
                return Err("storage_busy".into());
            }
        }
        for directory in directories.iter().rev() {
            sync_directory(
                &staging.path().join(
                    directory
                        .strip_prefix(&source_owned)
                        .map_err(|_| "storage_invalid_path")?,
                ),
            )?;
        }
        sync_directory(staging.path())?;
        Ok::<_, String>((staging, copied, directories))
    })
    .await
    .map_err(|_| "storage_io_failed")??;

    crate::core::database::remap_storage_paths(
        &staging.path().join("data/touchai.db"),
        source,
        target,
    )
    .await?;
    if path_key(source) != path_key(logical_source) {
        crate::core::database::remap_storage_paths(
            &staging.path().join("data/touchai.db"),
            logical_source,
            target,
        )
        .await?;
    }
    let staged_path = staging.path().to_path_buf();
    let source_path = source.to_path_buf();
    let copied = tokio::task::spawn_blocking(move || {
        let mut copied = copied;
        for file in &mut copied {
            if files::physical_file(&file.path)?.identity.as_ref() != Some(&file.identity)
                || files::sha256_file(&file.path)? != file.hash
            {
                return Err("storage_busy".into());
            }
            file.target_hash = Some(files::sha256_file(&verified_destination(
                &source_path,
                &staged_path,
                &file.path,
            )?)?);
        }
        Ok::<_, String>(copied)
    })
    .await
    .map_err(|_| "storage_io_failed")??;
    files::validate_path(target)?;
    let manifest = serde_json::to_vec(&copied).map_err(|_| "storage_io_failed")?;
    let mut manifest_file =
        File::create(staging.path().join(MOVE_FILES)).map_err(|_| "storage_io_failed")?;
    manifest_file
        .write_all(&manifest)
        .map_err(|_| "storage_io_failed")?;
    manifest_file.sync_all().map_err(|_| "storage_io_failed")?;
    drop(manifest_file);
    if target.exists() {
        fs::remove_dir(target).map_err(|_| "storage_move_not_empty")?;
    }
    fs::rename(staging.path(), target).map_err(|_| "storage_io_failed")?;
    sync_directory(target.parent().ok_or("storage_invalid_path")?)?;
    let next = LocationConfig {
        active: Some(target.to_path_buf()),
        pending: None,
        notice: None,
        previous: Some(source.to_path_buf()),
        prepared: None,
    };
    if let Err(error) = write_config(base, &next) {
        let committed = read_config(base)?;
        if committed.active.as_deref() == Some(target) {
            *config = committed;
        }
        return Err(error);
    }
    *config = next;
    let source_owned = source.to_path_buf();
    let cleanup = tokio::task::spawn_blocking(move || {
        let mut failed = false;
        for copied in copied {
            let result = files::sha256_file(&copied.path).and_then(|hash| {
                if hash != copied.hash {
                    return Err("storage_io_failed".into());
                }
                files::remove_owned(&source_owned, &copied.path, &copied.identity)
            });
            if result.is_err() {
                failed = true;
            }
        }
        directories.sort_by_key(|path| std::cmp::Reverse(path.components().count()));
        for directory in directories {
            if files::validate_path(&directory).is_err()
                || !directory.starts_with(&source_owned)
                || directory == source_owned
            {
                failed = true;
                continue;
            }
            if fs::remove_dir(&directory).is_err() {
                failed = true;
            }
        }
        failed
    })
    .await
    .map_err(|_| "storage_io_failed")?;
    if cleanup {
        config.notice = Some("storage_move_cleanup_pending".into());
    } else {
        config.previous = None;
        fs::remove_file(target.join(MOVE_FILES)).map_err(|_| "storage_io_failed")?;
        if target.join(MOVE_OWNER).exists() {
            fs::remove_file(target.join(MOVE_OWNER)).map_err(|_| "storage_io_failed")?;
        }
    }
    write_config(base, config)?;
    Ok(())
}

fn owns_prepared(prepared: &PreparedMove, path: &Path) -> Result<bool, String> {
    files::validate_path(path)?;
    if prepared.path.parent() != prepared.target.parent()
        || !prepared
            .path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with(".touchai-move-"))
    {
        return Err("storage_invalid_path".into());
    }
    let marker = path.join(MOVE_OWNER);
    files::validate_path(&marker)?;
    if !marker.is_file() {
        return Ok(false);
    }
    if fs::metadata(&marker)
        .map_err(|_| "storage_io_failed")?
        .len()
        > 80
    {
        return Err("storage_invalid_path".into());
    }
    Ok(fs::read_to_string(marker).map_err(|_| "storage_io_failed")? == prepared.token)
}

fn remove_staged(root: &Path, path: &Path) -> Result<(), String> {
    let identity = files::physical_file(path)?
        .identity
        .ok_or("storage_invalid_path")?;
    files::remove_owned(root, path, &identity)
}

fn remove_prepared(prepared: &PreparedMove) -> Result<(), String> {
    if !prepared.path.exists() {
        return Ok(());
    }
    if !owns_prepared(prepared, &prepared.path)? {
        return Err("storage_invalid_path".into());
    }
    for path in files::walk_entries(&prepared.path, MAX_ENTRIES + 3, true)?
        .into_iter()
        .rev()
    {
        if path == prepared.path {
            continue;
        }
        if path.is_dir() {
            fs::remove_dir(&path).map_err(|_| "storage_io_failed")?;
        } else {
            remove_staged(&prepared.path, &path)?;
        }
    }
    fs::remove_dir(&prepared.path).map_err(|_| "storage_io_failed".into())
}

fn copy_file(root: &Path, source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination.parent().ok_or("storage_invalid_path")?)
        .map_err(|_| "storage_io_failed")?;
    let mut input = files::open_owned(root, source)?;
    let mut output = File::options()
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|_| "storage_io_failed")?;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        operation::check()?;
        let length = input.read(&mut buffer).map_err(|_| "storage_io_failed")?;
        if length == 0 {
            break;
        }
        output
            .write_all(&buffer[..length])
            .map_err(|_| "storage_io_failed")?;
        operation::advance(length as u64);
    }
    output.sync_all().map_err(|_| "storage_io_failed")?;
    if files::sha256_file(source)? != files::sha256_file(destination)? {
        return Err("storage_busy".into());
    }
    let metadata = fs::metadata(source).map_err(|_| "storage_io_failed")?;
    output
        .set_times(
            fs::FileTimes::new()
                .set_modified(metadata.modified().map_err(|_| "storage_io_failed")?),
        )
        .map_err(|_| "storage_io_failed")?;
    drop(output);
    fs::set_permissions(destination, metadata.permissions()).map_err(|_| "storage_io_failed".into())
}

fn resume_source_cleanup(source: &Path, target: &Path) -> Result<bool, String> {
    let manifest = target.join(MOVE_FILES);
    files::validate_path(&manifest)?;
    if fs::metadata(&manifest)
        .map_err(|_| "storage_io_failed")?
        .len()
        > 64 * 1024 * 1024
    {
        return Err("storage_invalid_path".into());
    }
    let copied: Vec<CopiedFile> =
        serde_json::from_reader(File::open(&manifest).map_err(|_| "storage_io_failed")?)
            .map_err(|_| "storage_invalid_path")?;
    if copied.len() > MAX_ENTRIES {
        return Err("storage_invalid_path".into());
    }
    let mut complete = true;
    for file in copied {
        let relative = file
            .path
            .strip_prefix(source)
            .map_err(|_| "storage_invalid_path")?;
        if !relative.components().next().is_some_and(|part| {
            DIRECTORIES
                .iter()
                .any(|directory| part.as_os_str() == *directory)
        }) {
            return Err("storage_invalid_path".into());
        }
        if !file.path.exists() {
            continue;
        }
        let destination = verified_destination(source, target, &file.path)?;
        if file
            .target_hash
            .as_ref()
            .is_none_or(|expected| files::sha256_file(&destination).as_ref() != Ok(expected))
        {
            complete = false;
            continue;
        }
        let result = files::sha256_file(&file.path).and_then(|hash| {
            if hash != file.hash {
                return Err("storage_busy".into());
            }
            files::remove_owned(source, &file.path, &file.identity)
        });
        if result.is_err() {
            complete = false;
        }
    }
    if complete {
        fs::remove_file(manifest).map_err(|_| "storage_io_failed")?;
        if target.join(MOVE_OWNER).exists() {
            fs::remove_file(target.join(MOVE_OWNER)).map_err(|_| "storage_io_failed")?;
        }
    }
    Ok(complete)
}

#[cfg(test)]
mod tests;
