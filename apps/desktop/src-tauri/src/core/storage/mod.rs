//! App-owned storage accounting, publication and explicit maintenance.

mod classification;
mod details;
pub(crate) mod files;
mod item_cache;
pub(crate) mod location;
pub(crate) mod operation;
#[cfg(test)]
mod operation_tests;
mod preview;
mod progress;
mod scopes;
mod selection;
pub use details::{StorageItem, StorageItemPeriod, StorageItemsPage, StorageItemsQuery};
pub use progress::{StorageScanObserver, StorageScanProgress};

use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, SystemTime},
};

use futures::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::Row;
use tokio::sync::{
    Mutex, OwnedMutexGuard, OwnedRwLockReadGuard, OwnedRwLockWriteGuard, RwLock, Semaphore,
};

use crate::core::database::DatabaseRuntime;
use files::{FileIdentity, PhysicalFile};

const MAX_ENTRIES: usize = 100_000;
pub const MAX_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;
const MAX_ROWS: usize = 100_000;
const MAX_JSON_BYTES: usize = 4 * 1024 * 1024;
const MAX_ACTIVITIES: usize = 128;
const MAX_PIN_PATHS: usize = 256;
const MAX_PIN_BYTES: usize = 256 * 1024;
const TOTAL_PIN_BUDGET: usize = 8 * 1024 * 1024;
const UNUSED_GRACE: Duration = Duration::from_secs(24 * 60 * 60);
const THUMBNAIL_BUDGET: u64 = 256 * 1024 * 1024;
const CLIPBOARD_BUDGET: u64 = 256 * 1024 * 1024;
const CLIPBOARD_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageCategory {
    Attachments,
    Clipboard,
    Thumbnails,
    Temporary,
    Recordings,
    Logs,
    Database,
    Assets,
    Browser,
}

const CATEGORIES: [StorageCategory; 9] = [
    StorageCategory::Attachments,
    StorageCategory::Clipboard,
    StorageCategory::Thumbnails,
    StorageCategory::Temporary,
    StorageCategory::Recordings,
    StorageCategory::Logs,
    StorageCategory::Database,
    StorageCategory::Assets,
    StorageCategory::Browser,
];
const SAFE_CATEGORIES: [StorageCategory; 4] = [
    StorageCategory::Attachments,
    StorageCategory::Clipboard,
    StorageCategory::Thumbnails,
    StorageCategory::Temporary,
];
const CACHE_CATEGORIES: [StorageCategory; 3] = [
    StorageCategory::Clipboard,
    StorageCategory::Thumbnails,
    StorageCategory::Temporary,
];

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StoragePart {
    Images,
    Documents,
    Originals,
    Referenced,
    Unreferenced,
    Screenshots,
    TemporaryFiles,
    CuaRecordings,
    AgentDesktopRecordings,
    OtherRecordings,
    Fonts,
    Drivers,
    CuaDriver,
    AgentDesktopDriver,
    LegacyDrivers,
    RetiredDrivers,
    ToolBinaries,
    Skills,
    SystemSkills,
    OtherResources,
    BrowserCache,
    BrowserSiteData,
    BrowserHistory,
    BrowserPreferences,
    Activity,
    Crashes,
    Settings,
    Preferences,
    Models,
    ToolSettings,
    Sessions,
    Turns,
    Usage,
    ModelUsage,
    SearchUsage,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoragePartUsage {
    pub id: StoragePart,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<StoragePart>,
    pub bytes: u64,
    pub logical_bytes: u64,
    pub shared_bytes: u64,
    pub unused_bytes: u64,
    pub reclaimable_bytes: u64,
    pub file_count: usize,
    pub unused_file_count: usize,
    pub older_than_days: HashMap<u32, u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageCategoryUsage {
    pub id: StorageCategory,
    pub bytes: u64,
    pub logical_bytes: u64,
    pub shared_bytes: u64,
    pub unused_bytes: u64,
    pub reclaimable_bytes: u64,
    pub file_count: usize,
    pub unused_file_count: usize,
    pub older_than_days: HashMap<u32, u64>,
    pub parts: Vec<StoragePartUsage>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageSummary {
    pub categories: Vec<StorageCategoryUsage>,
    pub total_bytes: u64,
    pub reclaimable_bytes: u64,
    pub database_free_bytes: u64,
    pub warnings: Vec<String>,
    pub busy: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageFailure {
    pub path: String,
    pub code: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageCleanupResult {
    pub removed_files: usize,
    pub released_bytes: u64,
    pub pending_bytes: u64,
    pub failed_files: usize,
    pub failures: Vec<StorageFailure>,
    pub summary: StorageSummary,
    pub restart_required: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StorageCleanupSelection {
    pub unused: bool,
    pub categories: Vec<StorageCategory>,
    #[serde(default)]
    pub unused_scopes: Option<HashMap<StorageCategory, Vec<StoragePart>>>,
    #[serde(default)]
    pub older_than_days: HashMap<StorageCategory, u32>,
    #[serde(default)]
    pub age_ranges: HashMap<StorageCategory, Vec<StorageAgeRange>>,
    #[serde(default)]
    pub parts: HashMap<StorageCategory, Vec<StoragePart>>,
    #[serde(default)]
    pub items: HashMap<StoragePart, Vec<String>>,
    #[serde(default)]
    pub excluded_items: HashMap<StoragePart, Vec<String>>,
    #[serde(default)]
    pub item_periods: HashMap<StoragePart, Vec<StorageItemPeriod>>,
    #[serde(default)]
    pub part_age_ranges: HashMap<StoragePart, Vec<StorageAgeRange>>,
    #[serde(default)]
    pub history: Option<HistoryKind>,
    #[serde(default)]
    pub log_scope: Option<LogScope>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum StorageAgeRange {
    #[serde(rename = "last_7_days")]
    Last7Days,
    #[serde(rename = "days_7_to_30")]
    Days7To30,
    #[serde(rename = "days_30_to_90")]
    Days30To90,
    #[serde(rename = "older_than_90")]
    OlderThan90,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogScope {
    Activity,
    Crashes,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageCompactionResult {
    pub before_bytes: u64,
    pub after_bytes: u64,
    pub released_bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedAttachment {
    pub hash: String,
    pub path: String,
    pub size: u64,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HistoryKind {
    Sessions,
    Messages,
    Turns,
}

struct Activity {
    window: String,
    generation: u64,
    _guard: Option<OwnedRwLockReadGuard<()>>,
    paths: Vec<PathBuf>,
    cache_ready: bool,
}

#[derive(Debug)]
pub(crate) struct StorageMaintenanceLease {
    _activity: OwnedRwLockWriteGuard<()>,
    _files: OwnedRwLockWriteGuard<()>,
}

#[derive(Debug)]
pub(crate) struct StorageCacheLease {
    _files: OwnedRwLockWriteGuard<()>,
    _pins: OwnedRwLockWriteGuard<()>,
}

#[derive(Clone)]
pub struct StorageRuntime {
    database: DatabaseRuntime,
    cache: PathBuf,
    activity_gate: Arc<RwLock<()>>,
    file_gate: Arc<RwLock<()>>,
    pin_gate: Arc<RwLock<()>>,
    activities: Arc<Mutex<HashMap<String, Activity>>>,
    activity_generations: Arc<HashMap<&'static str, AtomicU64>>,
    item_cache: Arc<Mutex<item_cache::ItemCache>>,
    item_scan: Arc<Mutex<()>>,
    item_requests: Arc<Semaphore>,
    publication_requests: Arc<Semaphore>,
    publication_bytes: Arc<Semaphore>,
    publication_workers: Arc<Semaphore>,
    preview_workers: Arc<Semaphore>,
    preview_locks: Arc<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>>,
}

struct AttachmentRow {
    id: i64,
    hash: String,
    kind: String,
    origin: String,
    directory: bool,
    expired: bool,
}

struct References {
    protected: HashSet<String>,
    orphan_ids: Vec<i64>,
}

struct Entry {
    root: PathBuf,
    path: PathBuf,
    category: StorageCategory,
    physical: PhysicalFile,
    candidate: bool,
    protected: bool,
    modified: SystemTime,
    retired_driver: bool,
}

fn path_key(path: &Path) -> String {
    let normalized: PathBuf = path
        .components()
        .filter(|part| !matches!(part, std::path::Component::CurDir))
        .collect();
    let value = normalized.to_string_lossy().replace('\\', "/");
    #[cfg(windows)]
    {
        let value = if let Some(unc) = value.strip_prefix("//?/UNC/") {
            format!("//{unc}")
        } else {
            value.strip_prefix("//?/").unwrap_or(&value).to_string()
        };
        value.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        value
    }
}

fn validate_pin_paths(
    cache: &Path,
    physical_cache: &Path,
    paths: Vec<PathBuf>,
) -> Result<Vec<PathBuf>, String> {
    if paths.len() > MAX_PIN_PATHS {
        return Err("storage_busy".into());
    }
    let bytes: usize = paths.iter().map(|path| path.as_os_str().len()).sum();
    if bytes > MAX_PIN_BYTES {
        return Err("storage_busy".into());
    }
    let roots = [path_key(cache), path_key(physical_cache)];
    Ok(paths
        .into_iter()
        .filter(|path| {
            let key = path_key(path);
            roots
                .iter()
                .any(|root| key.starts_with(&format!("{}/", root.trim_end_matches('/'))))
                && !path
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir))
        })
        .collect())
}

fn preview_path(cache: &Path, hash: &str) -> Result<PathBuf, String> {
    if !files::is_hash(hash, 64) {
        return Err("storage_invalid_path".into());
    }
    Ok(cache
        .join("thumbnails")
        .join(format!("{}.png", &hash[..32])))
}

const PREVIEW_WRITE_ATTEMPTS: usize = 3;

fn cached_preview(path: &Path) -> Result<bool, String> {
    files::validate_path(path)?;
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err("storage_io_failed".into()),
    };
    if !metadata.is_file()
        || metadata.len() == 0
        || metadata.len() > preview::MAX_PREVIEW_CACHE_BYTES
    {
        return Ok(false);
    }
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err("storage_io_failed".into()),
    };
    Ok(preview::is_valid_preview(&bytes))
}

fn write_preview(cache: &Path, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("storage_invalid_path")?;
    files::validate_path(path)?;
    fs::create_dir_all(parent).map_err(|_| "storage_io_failed")?;
    let mut temporary = tempfile::Builder::new()
        .prefix("preview-")
        .tempfile_in(parent)
        .map_err(|_| "storage_io_failed")?;
    temporary
        .write_all(bytes)
        .map_err(|_| "storage_io_failed")?;
    temporary
        .as_file()
        .sync_all()
        .map_err(|_| "storage_io_failed")?;
    for attempt in 0..PREVIEW_WRITE_ATTEMPTS {
        match temporary.persist_noclobber(path) {
            Ok(_) => return Ok(()),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temporary = error.file;
                if cached_preview(path)? {
                    return Ok(());
                }
                if attempt + 1 == PREVIEW_WRITE_ATTEMPTS {
                    break;
                }
                let identity = files::physical_file(path)?
                    .identity
                    .ok_or("storage_io_failed")?;
                files::remove_owned(cache, path, &identity)?;
            }
            Err(_) => return Err("storage_io_failed".into()),
        }
    }
    Err("storage_io_failed".into())
}

fn read_original_image(cache: &Path, hash: &str) -> Result<Vec<u8>, String> {
    let path = files::attachment_path(cache, "image", hash)?;
    let input = files::open_owned(cache, &path)?;
    let mut bytes = Vec::new();
    input
        .take(MAX_ATTACHMENT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "storage_io_failed".to_string())?;
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err("storage_payload_too_large".into());
    }
    if files::hex_digest(&Sha256::digest(&bytes)) != hash {
        return Err("storage_corrupt_attachment".into());
    }
    Ok(bytes)
}

impl StorageRuntime {
    pub fn new(database: DatabaseRuntime, cache: PathBuf) -> Self {
        Self {
            database,
            cache,
            activity_gate: Arc::new(RwLock::new(())),
            file_gate: Arc::new(RwLock::new(())),
            pin_gate: Arc::new(RwLock::new(())),
            activities: Arc::new(Mutex::new(HashMap::new())),
            activity_generations: Arc::new(HashMap::from([
                ("main", AtomicU64::new(0)),
                ("settings", AtomicU64::new(0)),
            ])),
            item_cache: Arc::new(Mutex::new(item_cache::ItemCache::default())),
            item_scan: Arc::new(Mutex::new(())),
            item_requests: Arc::new(Semaphore::new(32)),
            publication_requests: Arc::new(Semaphore::new(32)),
            publication_bytes: Arc::new(Semaphore::new(2 * MAX_ATTACHMENT_BYTES)),
            publication_workers: Arc::new(Semaphore::new(2)),
            preview_workers: Arc::new(Semaphore::new(2)),
            preview_locks: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn cache_root(&self) -> &Path {
        &self.cache
    }

    async fn lock_preview(&self, path: &Path) -> OwnedMutexGuard<()> {
        let lock = {
            let mut locks = self.preview_locks.lock().await;
            Arc::clone(
                locks
                    .entry(path.to_path_buf())
                    .or_insert_with(|| Arc::new(Mutex::new(()))),
            )
        };
        lock.lock_owned().await
    }

    pub async fn image_preview(&self, hash: &str) -> Result<String, String> {
        let _guard = self.access().await;
        let cache = self.physical_cache_root().await?;
        let target = preview_path(&cache, hash)?;
        let check = target.clone();
        if tokio::task::spawn_blocking(move || cached_preview(&check))
            .await
            .map_err(|_| "storage_io_failed".to_string())??
        {
            return Ok(target.to_string_lossy().into_owned());
        }
        let _preview_guard = self.lock_preview(&target).await;
        let hash = hash.to_owned();
        let _permit = self
            .preview_workers
            .acquire()
            .await
            .map_err(|_| "storage_io_failed".to_string())?;
        tokio::task::spawn_blocking(move || {
            if cached_preview(&target)? {
                return Ok(target.to_string_lossy().into_owned());
            }
            let bytes = read_original_image(&cache, &hash)?;
            let encoded = preview::image_preview_png(&bytes)?;
            write_preview(&cache, &target, &encoded)?;
            Ok(target.to_string_lossy().into_owned())
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    pub async fn copy_original_image(
        &self,
        hash: &str,
        clipboard: crate::core::system::clipboard::ClipboardRuntime,
    ) -> Result<(), String> {
        self.with_original_image(hash, move |bytes| {
            clipboard.write_image(preview::decode_original(bytes)?)
        })
        .await
    }

    async fn with_original_image<T: Send + 'static>(
        &self,
        hash: &str,
        use_bytes: impl FnOnce(&[u8]) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        if !files::is_hash(hash, 64) {
            return Err("storage_invalid_path".into());
        }
        let _guard = self.access().await;
        let cache = self.physical_cache_root().await?;
        let hash = hash.to_owned();
        let _permit = self
            .preview_workers
            .acquire()
            .await
            .map_err(|_| "storage_io_failed".to_string())?;
        tokio::task::spawn_blocking(move || {
            let bytes = read_original_image(&cache, &hash)?;
            use_bytes(&bytes)
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    async fn physical_cache_root(&self) -> Result<PathBuf, String> {
        let cache = self.cache.clone();
        tokio::task::spawn_blocking(move || files::resolve_platform_path(&cache))
            .await
            .map_err(|_| "storage_io_failed".to_string())?
    }

    fn protection_key(&self, path: &Path, physical_cache: &Path) -> String {
        let key = path_key(path);
        let logical = format!("{}/", path_key(&self.cache).trim_end_matches('/'));
        if let Some(relative) = key.strip_prefix(&logical) {
            format!(
                "{}/{relative}",
                path_key(physical_cache).trim_end_matches('/')
            )
        } else {
            key
        }
    }

    pub(crate) async fn access(&self) -> OwnedRwLockReadGuard<()> {
        self.file_gate.clone().read_owned().await
    }

    pub(crate) fn blocking_access(&self) -> tokio::sync::RwLockReadGuard<'_, ()> {
        self.file_gate.blocking_read()
    }

    pub(crate) async fn exclusive(&self) -> Result<StorageMaintenanceLease, String> {
        let activity = self
            .activity_gate
            .clone()
            .try_write_owned()
            .map_err(|_| "storage_busy".to_string())?;
        let files = self
            .file_gate
            .clone()
            .try_write_owned()
            .map_err(|_| "storage_busy".to_string())?;
        self.clear_items().await;
        Ok(StorageMaintenanceLease {
            _activity: activity,
            _files: files,
        })
    }

    pub(crate) async fn exclusive_cache(&self) -> Result<StorageCacheLease, String> {
        let files = self.file_gate.clone().write_owned().await;
        let pins = self.pin_gate.clone().write_owned().await;
        if self
            .activities
            .lock()
            .await
            .values()
            .any(|activity| activity._guard.is_some() && !activity.cache_ready)
        {
            return Err("storage_busy".into());
        }
        self.clear_items().await;
        Ok(StorageCacheLease {
            _files: files,
            _pins: pins,
        })
    }

    #[cfg(test)]
    pub async fn hold(&self, window: &str) -> Result<String, String> {
        self.hold_with_paths(window, None).await
    }

    pub async fn hold_with_paths(
        &self,
        window: &str,
        paths: Option<Vec<PathBuf>>,
    ) -> Result<String, String> {
        let owner_generation = self
            .activity_generations
            .get(window)
            .ok_or("storage_invalid_path")?;
        let generation = owner_generation.load(Ordering::Acquire);
        let _pin = self.pin_gate.read().await;
        let paths = match paths {
            Some(paths) => {
                let physical_cache = self.physical_cache_root().await?;
                Some(validate_pin_paths(&self.cache, &physical_cache, paths)?)
            }
            None => None,
        };
        let guard = self
            .activity_gate
            .clone()
            .try_read_owned()
            .map_err(|_| "storage_busy")?;
        let mut activities = self.activities.lock().await;
        let cache_ready = paths.is_some();
        let paths = paths.unwrap_or_default();
        let retained: usize = activities
            .values()
            .flat_map(|activity| &activity.paths)
            .map(|path| path.as_os_str().len())
            .sum();
        if retained.saturating_add(
            paths
                .iter()
                .map(|path| path.as_os_str().len())
                .sum::<usize>(),
        ) > TOTAL_PIN_BUDGET
        {
            return Err("storage_busy".into());
        }
        if activities.len() >= MAX_ACTIVITIES
            || owner_generation.load(Ordering::Acquire) != generation
        {
            return Err("storage_busy".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        activities.insert(
            id.clone(),
            Activity {
                window: window.to_string(),
                generation,
                _guard: Some(guard),
                paths,
                cache_ready,
            },
        );
        Ok(id)
    }

    pub async fn pin_paths(&self, window: &str, paths: Vec<PathBuf>) -> Result<String, String> {
        let owner_generation = self
            .activity_generations
            .get(window)
            .ok_or("storage_invalid_path")?;
        let generation = owner_generation.load(Ordering::Acquire);
        let _pin = self.pin_gate.read().await;
        let physical_cache = self.physical_cache_root().await?;
        let paths = validate_pin_paths(&self.cache, &physical_cache, paths)?;
        let mut activities = self.activities.lock().await;
        if activities.len() >= MAX_ACTIVITIES
            || owner_generation.load(Ordering::Acquire) != generation
            || !activities.values().any(|activity| {
                activity.window == window
                    && activity.generation == generation
                    && activity._guard.is_some()
            })
        {
            return Err("storage_busy".into());
        }
        let retained: usize = activities
            .values()
            .flat_map(|activity| &activity.paths)
            .map(|path| path.as_os_str().len())
            .sum();
        let bytes: usize = paths.iter().map(|path| path.as_os_str().len()).sum();
        if retained.saturating_add(bytes) > TOTAL_PIN_BUDGET {
            return Err("storage_busy".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        activities.insert(
            id.clone(),
            Activity {
                window: window.to_string(),
                generation,
                _guard: None,
                paths,
                cache_ready: true,
            },
        );
        Ok(id)
    }

    pub async fn release(&self, window: &str, id: &str) -> Result<(), String> {
        let mut activities = self.activities.lock().await;
        if activities
            .get(id)
            .is_none_or(|activity| activity.window != window)
        {
            return Err("storage_invalid_path".into());
        }
        activities.remove(id);
        Ok(())
    }

    pub fn abort_window(
        &self,
        window: &str,
    ) -> impl std::future::Future<Output = ()> + Send + 'static {
        let retired_generation = self
            .activity_generations
            .get(window)
            .map(|generation| generation.fetch_add(1, Ordering::AcqRel));
        let owner = self.clone();
        let window = window.to_string();
        async move {
            let Some(retired_generation) = retired_generation else {
                return;
            };
            owner.clear_items().await;
            owner.activities.lock().await.retain(|_, activity| {
                activity.window != window || activity.generation > retired_generation
            });
        }
    }

    #[cfg(test)]
    pub async fn publish_attachment(
        &self,
        kind: String,
        source: PathBuf,
        expected_hash: Option<String>,
    ) -> Result<PublishedAttachment, String> {
        self.publish_with_alias(kind, source, expected_hash, None)
            .await
    }

    pub async fn publish_with_alias(
        &self,
        kind: String,
        source: PathBuf,
        expected_hash: Option<String>,
        alias_source: Option<PathBuf>,
    ) -> Result<PublishedAttachment, String> {
        let guard = self.access().await;
        let cache = self.cache.clone();
        tokio::task::spawn_blocking(move || {
            let _guard = guard;
            let (hash, path, size) =
                files::publish_attachment(&cache, &kind, &source, expected_hash.as_deref())?;
            if let Err(error) = files::reuse_managed_alias(
                &cache,
                alias_source.as_deref().unwrap_or(&source),
                &path,
            ) {
                log::warn!("Attachment alias optimization unavailable: {error}");
            }
            let physical_cache = files::resolve_platform_path(&cache)?;
            let staging = physical_cache.join("attachments/.staging");
            let managed_source = source
                .strip_prefix(&cache)
                .map(|relative| physical_cache.join(relative))
                .unwrap_or_else(|_| source.clone());
            if managed_source.starts_with(&staging) {
                match files::physical_file(&managed_source).and_then(|file| {
                    let identity = file.identity.ok_or("storage_invalid_path")?;
                    files::remove_owned(&staging, &managed_source, &identity)
                }) {
                    Ok(()) => {}
                    Err(error) => log::warn!("Attachment staging cleanup deferred: {error}"),
                }
            }
            Ok(PublishedAttachment {
                hash,
                path: path.to_string_lossy().into_owned(),
                size,
            })
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    pub async fn publish_bytes(
        &self,
        kind: String,
        bytes: Vec<u8>,
        alias_source: Option<PathBuf>,
    ) -> Result<PublishedAttachment, String> {
        if !matches!(kind.as_str(), "image" | "file") {
            return Err("storage_invalid_path".into());
        }
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err("storage_payload_too_large".into());
        }
        let permit = self
            .publication_requests
            .clone()
            .try_acquire_owned()
            .map_err(|_| "storage_busy")?;
        let byte_permit = self
            .publication_bytes
            .clone()
            .try_acquire_many_owned(bytes.len().max(1) as u32)
            .map_err(|_| "storage_busy")?;
        // Normal multi-image submissions wait within a bounded byte/request budget.
        let worker = self
            .publication_workers
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "storage_busy")?;
        let guard = self.access().await;
        let cache = self.cache.clone();
        tokio::task::spawn_blocking(move || {
            let _guard = guard;
            let _permit = permit;
            let _byte_permit = byte_permit;
            let _worker = worker;
            let (hash, path, size) = files::publish_attachment_bytes(&cache, &kind, &bytes)?;
            if let Some(source) = alias_source {
                if let Err(error) = files::reuse_managed_alias(&cache, &source, &path) {
                    log::warn!("Attachment alias optimization unavailable: {error}");
                }
            }
            Ok(PublishedAttachment {
                hash,
                path: path.to_string_lossy().into_owned(),
                size,
            })
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    pub async fn scan(&self, extra: Vec<PathBuf>) -> Result<StorageSummary, String> {
        self.scan_with_progress(extra, None).await
    }

    async fn activity_busy(&self) -> bool {
        self.activities
            .lock()
            .await
            .values()
            .any(|activity| activity._guard.is_some())
    }

    pub async fn scan_with_progress(
        &self,
        extra: Vec<PathBuf>,
        progress: Option<StorageScanObserver>,
    ) -> Result<StorageSummary, String> {
        let _request = self
            .item_requests
            .try_acquire()
            .map_err(|_| "storage_busy")?;
        let _guard = self.access().await;
        let scan = Arc::new(self.item_scan.clone().lock_owned().await);
        let generation = {
            let mut cache = self.item_cache.lock().await;
            cache.clear();
            cache.generation
        };
        let _database_access = self.database.read_access().await;
        let busy = self.activity_busy().await;
        self.scan_unlocked_with_progress(extra, busy, Some((generation, scan.clone())), progress)
            .await
    }

    async fn scan_unlocked(
        &self,
        extra: Vec<PathBuf>,
        busy: bool,
        scan: Option<(u64, Arc<OwnedMutexGuard<()>>)>,
    ) -> Result<StorageSummary, String> {
        self.scan_unlocked_with_progress(extra, busy, scan, None)
            .await
    }

    async fn scan_unlocked_with_progress(
        &self,
        extra: Vec<PathBuf>,
        busy: bool,
        scan: Option<(u64, Arc<OwnedMutexGuard<()>>)>,
        progress: Option<StorageScanObserver>,
    ) -> Result<StorageSummary, String> {
        let database_parts = self.database_part_usage().await?;
        let physical_cache = self.physical_cache_root().await?;
        let references = self.references(extra, false, &physical_cache).await?;
        let free_pages: i64 = sqlx::query_scalar("PRAGMA freelist_count")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        let page_size: i64 = sqlx::query_scalar("PRAGMA page_size")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        let roots = self.managed_roots(&physical_cache, &CATEGORIES).await?;
        let names = if scan.is_some() {
            self.attachment_names().await?
        } else {
            HashMap::new()
        };
        let scan_lease = scan.as_ref().map(|(_, lease)| lease.clone());
        let (summary, entries) = tokio::task::spawn_blocking(move || {
            let _scan = scan_lease;
            let (entries, warnings) =
                scan_entries_with_progress(roots, &references.protected, progress);
            let complete = warnings.is_empty() && _scan.is_some();
            let summary = summarize(
                &entries,
                warnings,
                busy,
                (free_pages.max(0) as u64).saturating_mul(page_size.max(0) as u64),
                database_parts,
            );
            (summary, complete.then_some(entries))
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?;
        if let (Some((generation, scan)), Some(entries)) = (scan, entries) {
            let cache = self.item_cache.clone();
            tokio::spawn(async move {
                if cache.lock().await.generation != generation {
                    return;
                }
                let scan_lease = scan.clone();
                let prepared = tokio::task::spawn_blocking(move || {
                    let _scan = scan_lease;
                    details::file_snapshots(&entries, &names, None)
                })
                .await;
                let mut cache = cache.lock().await;
                if cache.generation != generation {
                    return;
                }
                match prepared {
                    Ok(Ok(snapshots)) => {
                        for snapshot in snapshots {
                            cache.insert(snapshot, std::time::Instant::now());
                        }
                    }
                    _ => log::warn!("Storage listing preparation failed; next listing will rescan"),
                }
                drop(scan);
            });
        }
        Ok(summary)
    }

    async fn database_part_usage(&self) -> Result<Vec<StoragePartUsage>, String> {
        let rows = sqlx::query(
            "SELECT coalesce(schema.tbl_name, stat.name) AS owner, sum(stat.pgsize) AS bytes              FROM dbstat AS stat              LEFT JOIN sqlite_schema AS schema ON schema.name = stat.name              WHERE stat.aggregate = TRUE AND stat.name IS NOT NULL              GROUP BY owner",
        )
        .fetch_all(self.database.pool())
        .await
        .map_err(|_| "storage_io_failed")?;
        let mut pages = HashMap::<String, u64>::new();
        for row in rows {
            let owner: Option<String> = row.try_get("owner").map_err(|_| "storage_io_failed")?;
            let bytes: i64 = row.try_get("bytes").map_err(|_| "storage_io_failed")?;
            if let Some(owner) = owner {
                pages.insert(owner, u64::try_from(bytes).unwrap_or_default());
            }
        }
        let owned = |names: &[&str]| {
            names
                .iter()
                .filter_map(|name| pages.get(*name))
                .copied()
                .sum::<u64>()
        };
        let search = pages
            .iter()
            .filter(|(name, _)| name.starts_with("message_search_fts"))
            .map(|(_, bytes)| *bytes)
            .sum::<u64>();
        let messages = owned(&["messages", "message_parts", "session_pending_messages"]) + search;
        let settings = owned(&[
            "settings",
            "touchai_meta",
            "providers",
            "models",
            "mcp_servers",
            "mcp_tools",
            "built_in_tools",
            "llm_metadata",
            "llm_metadata_aliases",
            "attachment_remote_refs",
        ]);
        let usage = owned(&[
            "statistics",
            "usage_daily_rollups",
            "quick_search_click_stats",
        ]);
        let part = |id, bytes, file_count| StoragePartUsage {
            id,
            parent: None,
            bytes,
            logical_bytes: bytes,
            shared_bytes: 0,
            unused_bytes: 0,
            reclaimable_bytes: 0,
            file_count,
            unused_file_count: 0,
            older_than_days: HashMap::new(),
        };
        let rows = |name: &str| {
            if pages.contains_key(name) {
                1
            } else {
                0
            }
        };
        let mut parts = vec![
            part(StoragePart::Settings, settings, 0),
            part(
                StoragePart::Sessions,
                owned(&["sessions"]) + messages,
                rows("sessions") + rows("messages"),
            ),
            part(
                StoragePart::Turns,
                owned(&["session_turns", "session_turn_attempts"]),
                rows("session_turns"),
            ),
            part(StoragePart::Usage, usage, 0),
        ];
        self.add_database_scopes(&mut parts, &pages).await?;
        Ok(parts)
    }

    #[cfg(test)]
    pub async fn cleanup(
        &self,
        categories: Vec<StorageCategory>,
        extra: Vec<PathBuf>,
    ) -> Result<StorageCleanupResult, String> {
        self.cleanup_with_snapshot(categories, move || Ok(extra))
            .await
    }

    #[cfg(test)]
    pub async fn cleanup_with_snapshot<F>(
        &self,
        categories: Vec<StorageCategory>,
        snapshot: F,
    ) -> Result<StorageCleanupResult, String>
    where
        F: FnOnce() -> Result<Vec<PathBuf>, String> + Send + 'static,
    {
        let owner = self.clone();
        tokio::spawn(async move {
            let _guard = owner.exclusive().await?;
            let _database_guard = owner.database.maintenance().await?;
            let extra = snapshot()?;
            owner
                .cleanup_unlocked(categories, extra, false, false)
                .await
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    async fn cleanup_unlocked(
        &self,
        categories: Vec<StorageCategory>,
        extra: Vec<PathBuf>,
        force_orphans: bool,
        automatic: bool,
    ) -> Result<StorageCleanupResult, String> {
        if categories.iter().any(|category| {
            !SAFE_CATEGORIES.contains(category)
                && !matches!(
                    category,
                    StorageCategory::Recordings | StorageCategory::Logs
                )
        }) {
            return Err("storage_invalid_path".into());
        }
        let physical_cache = self.physical_cache_root().await?;
        let references = self
            .references(extra.clone(), force_orphans, &physical_cache)
            .await?;
        let roots = self.managed_roots(&physical_cache, &categories).await?;
        let protected = references.protected.clone();
        let (entries, warnings) =
            tokio::task::spawn_blocking(move || scan_entries(roots, &protected))
                .await
                .map_err(|_| "storage_io_failed")?;
        if !warnings.is_empty() {
            return Err("storage_scan_incomplete".into());
        }
        let before = summarize(&entries, Vec::new(), false, 0, Vec::new());
        // A complete filesystem plan precedes the metadata transaction; live writers are excluded.
        if !automatic && categories.contains(&StorageCategory::Attachments) {
            let mut transaction = self
                .database
                .pool()
                .begin()
                .await
                .map_err(|_| "storage_io_failed")?;
            for id in &references.orphan_ids {
                sqlx::query("DELETE FROM attachments WHERE id = ? AND NOT EXISTS (SELECT 1 FROM message_parts WHERE attachment_id = ?)")
                    .bind(id).bind(id).execute(&mut *transaction).await.map_err(|_| "storage_io_failed")?;
            }
            transaction
                .commit()
                .await
                .map_err(|_| "storage_io_failed")?;
        }
        let removed = tokio::task::spawn_blocking(move || {
            remove_entries(entries, &categories, &physical_cache, automatic)
        })
        .await
        .map_err(|_| "storage_io_failed")??;
        let summary = match self.scan_unlocked(extra, false, None).await {
            Ok(summary) => summary,
            Err(code) => StorageSummary {
                warnings: vec![code, "storage_scan_incomplete".into()],
                ..before
            },
        };
        Ok(StorageCleanupResult {
            removed_files: removed.0,
            released_bytes: removed.1,
            pending_bytes: removed.2,
            failed_files: removed.3.len(),
            failures: removed.3,
            summary,
            restart_required: false,
        })
    }

    #[cfg(test)]
    pub async fn compact_database(&self) -> Result<StorageCompactionResult, String> {
        let owner = self.clone();
        tokio::spawn(async move { owner.compact_owned().await })
            .await
            .map_err(|_| "storage_io_failed".to_string())?
    }

    #[cfg(test)]
    async fn compact_owned(&self) -> Result<StorageCompactionResult, String> {
        let _guard = self.exclusive().await?;
        let _database_guard = self.database.maintenance().await?;
        self.compact_unlocked().await
    }

    async fn compact_unlocked(&self) -> Result<StorageCompactionResult, String> {
        let path = self.database.database_path().to_path_buf();
        let page_count: i64 = sqlx::query_scalar("PRAGMA page_count")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        let page_size: i64 = sqlx::query_scalar("PRAGMA page_size")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        let logical = (page_count.max(0) as u64).saturating_mul(page_size.max(0) as u64);
        let (path, before, available) = tokio::task::spawn_blocking(move || {
            let path = files::resolve_platform_path(&path)?;
            Ok::<_, String>((
                path.clone(),
                files::database_allocated(&path)?,
                files::available_space(path.parent().ok_or("storage_invalid_path")?)?,
            ))
        })
        .await
        .map_err(|_| "storage_io_failed")??;
        // Admission uses the committed logical page count, including pages still in WAL.
        if available < logical.saturating_mul(2).saturating_add(16 * 1024 * 1024) {
            return Err("storage_insufficient_space".into());
        }
        let checkpoint: (i64, i64, i64) = sqlx::query_as("PRAGMA wal_checkpoint(TRUNCATE)")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        if checkpoint.0 != 0 {
            return Err("storage_busy".into());
        }
        sqlx::query("VACUUM")
            .execute(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        let checkpoint: (i64, i64, i64) = sqlx::query_as("PRAGMA wal_checkpoint(TRUNCATE)")
            .fetch_one(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        if checkpoint.0 != 0 {
            return Err("storage_busy".into());
        }
        let after = tokio::task::spawn_blocking(move || files::database_allocated(&path))
            .await
            .map_err(|_| "storage_io_failed")??;
        Ok(StorageCompactionResult {
            before_bytes: before,
            after_bytes: after,
            released_bytes: before.saturating_sub(after),
        })
    }

    #[cfg(test)]
    pub async fn clear_history(
        &self,
        kind: HistoryKind,
        extra: Vec<PathBuf>,
    ) -> Result<(), String> {
        self.clear_history_with_snapshot(kind, move || Ok(extra))
            .await
    }

    pub async fn clear_history_with_snapshot<F>(
        &self,
        kind: HistoryKind,
        snapshot: F,
    ) -> Result<(), String>
    where
        F: FnOnce() -> Result<Vec<PathBuf>, String> + Send + 'static,
    {
        let owner = self.clone();
        tokio::spawn(async move { owner.clear_history_owned(kind, snapshot).await })
            .await
            .map_err(|_| "storage_io_failed".to_string())?
    }

    async fn clear_history_owned<F>(&self, kind: HistoryKind, snapshot: F) -> Result<(), String>
    where
        F: FnOnce() -> Result<Vec<PathBuf>, String> + Send,
    {
        let _guard = self.exclusive().await?;
        let _database_guard = self.database.maintenance().await?;
        let extra = snapshot()?;
        let rollup = self.database.storage_artifact("rollup.sql")?;
        let clear = self.database.storage_artifact(match kind {
            HistoryKind::Sessions => "clear_sessions.sql",
            HistoryKind::Messages => "clear_messages.sql",
            HistoryKind::Turns => "clear_turns.sql",
        })?;
        let mut transaction = self
            .database
            .pool()
            .begin()
            .await
            .map_err(|_| "storage_io_failed")?;
        sqlx::raw_sql(sqlx::AssertSqlSafe(rollup))
            .execute(&mut *transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        sqlx::raw_sql(sqlx::AssertSqlSafe(clear))
            .execute(&mut *transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        transaction
            .commit()
            .await
            .map_err(|_| "storage_io_failed")?;
        // Content deletion has committed. Never hide an incomplete filesystem reclamation.
        let result = self
            .cleanup_unlocked(
                vec![StorageCategory::Attachments, StorageCategory::Clipboard],
                extra,
                true,
                false,
            )
            .await
            .map_err(|error| format!("storage_history_committed:{error}"))?;
        if result.failed_files > 0 {
            return Err("storage_history_committed:storage_io_failed".into());
        }
        Ok(())
    }

    pub fn spawn_cache_maintenance<R: tauri::Runtime>(&self, app: tauri::AppHandle<R>) {
        self.spawn_item_cache_expiration();
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(60 * 60));
            interval.tick().await;
            loop {
                interval.tick().await;
                let Ok(_guard) = runtime.exclusive_cache().await else {
                    continue;
                };
                let Ok(_database_guard) = runtime.database.maintenance().await else {
                    continue;
                };
                use tauri::Manager;
                let extra =
                    match app.try_state::<crate::core::system::clipboard::ClipboardRuntime>() {
                        Some(clipboard) => match clipboard.protected_paths() {
                            Ok(paths) => paths,
                            Err(_) => continue,
                        },
                        None => continue,
                    };
                if let Err(error) = runtime
                    .cleanup_unlocked(
                        vec![
                            StorageCategory::Clipboard,
                            StorageCategory::Thumbnails,
                            StorageCategory::Temporary,
                        ],
                        extra,
                        false,
                        true,
                    )
                    .await
                {
                    log::warn!("Storage cache maintenance failed: {error}");
                }
            }
        });
    }

    fn roots(&self, cache: &Path) -> Vec<(PathBuf, StorageCategory)> {
        let root = cache.parent().unwrap_or(cache);
        vec![
            (cache.join("attachments"), StorageCategory::Attachments),
            (cache.join("originals"), StorageCategory::Attachments),
            (cache.join("clipboard"), StorageCategory::Clipboard),
            (cache.join("icons"), StorageCategory::Thumbnails),
            (cache.join("thumbnails"), StorageCategory::Thumbnails),
            (cache.join("temporary"), StorageCategory::Temporary),
            (
                cache.join("computer-use-trajectories"),
                StorageCategory::Recordings,
            ),
            (root.join("logs"), StorageCategory::Logs),
            (
                self.database.database_path().to_path_buf(),
                StorageCategory::Database,
            ),
            (
                self.database
                    .database_path()
                    .with_file_name("touchai.db-wal"),
                StorageCategory::Database,
            ),
            (
                self.database
                    .database_path()
                    .with_file_name("touchai.db-shm"),
                StorageCategory::Database,
            ),
            (root.join("assets"), StorageCategory::Assets),
            (root.join("skills"), StorageCategory::Assets),
            (root.join("computer-use"), StorageCategory::Assets),
            (root.join("data/browser-data"), StorageCategory::Browser),
        ]
    }

    async fn references(
        &self,
        extra: Vec<PathBuf>,
        force_orphans: bool,
        physical_cache: &Path,
    ) -> Result<References, String> {
        let mut rows = Vec::new();
        let mut stream = sqlx::query("SELECT id, hash, type, origin_path, mime_type, coalesce(julianday(created_at) < julianday('now', '-1 day'), 0) AS expired FROM attachments LIMIT ?")
            .bind((MAX_ROWS + 1) as i64).fetch(self.database.pool());
        while let Some(row) = stream
            .try_next()
            .await
            .map_err(|_| "storage_scan_incomplete")?
        {
            if rows.len() >= MAX_ROWS {
                return Err("storage_scan_incomplete".into());
            }
            rows.push(AttachmentRow {
                id: row.try_get("id").map_err(|_| "storage_scan_incomplete")?,
                hash: row.try_get("hash").map_err(|_| "storage_scan_incomplete")?,
                kind: row.try_get("type").map_err(|_| "storage_scan_incomplete")?,
                origin: row
                    .try_get("origin_path")
                    .map_err(|_| "storage_scan_incomplete")?,
                directory: row
                    .try_get::<Option<String>, _>("mime_type")
                    .map_err(|_| "storage_scan_incomplete")?
                    .as_deref()
                    == Some("application/x-directory"),
                expired: row
                    .try_get::<i64, _>("expired")
                    .map_err(|_| "storage_scan_incomplete")?
                    != 0,
            });
        }
        drop(stream);
        let mut ids = HashSet::new();
        let mut hashes = HashSet::new();
        let mut persistent_paths = HashSet::new();
        let mut protected: HashSet<String> = extra
            .iter()
            .map(|path| self.protection_key(path, physical_cache))
            .collect();
        for activity in self.activities.lock().await.values() {
            protected.extend(
                activity
                    .paths
                    .iter()
                    .map(|path| self.protection_key(path, physical_cache)),
            );
        }
        let mut nodes = 1_000_000_usize;
        for query in [
            "SELECT CASE WHEN length(CAST(data AS BLOB)) <= ? THEN data END AS value FROM message_parts WHERE type IN ('attachment', 'tool_call') LIMIT ?",
            "SELECT CASE WHEN length(CAST(prompt_snapshot_json AS BLOB)) <= ? THEN prompt_snapshot_json END AS value FROM session_turns LIMIT ?",
            "SELECT CASE WHEN length(CAST(payload_json AS BLOB)) <= ? THEN payload_json END AS value FROM session_pending_messages LIMIT ?",
        ] {
            let mut count = 0;
            let mut stream = sqlx::query(query).bind(MAX_JSON_BYTES as i64)
                .bind((MAX_ROWS + 1) as i64).fetch(self.database.pool());
            while let Some(row) = stream.try_next().await.map_err(|_| "storage_scan_incomplete")? {
                count += 1;
                if count > MAX_ROWS { return Err("storage_scan_incomplete".into()); }
                let raw: Option<String> = row.try_get("value").map_err(|_| "storage_scan_incomplete")?;
                let value: Value = serde_json::from_str(raw.as_deref().ok_or("storage_scan_incomplete")?)
                    .map_err(|_| "storage_scan_incomplete")?;
                collect_references(
                    &value,
                    &mut ids,
                    &mut hashes,
                    &mut persistent_paths,
                    &mut nodes,
                    0,
                )?;
            }
        }
        protected.extend(
            persistent_paths
                .iter()
                .map(|path| self.protection_key(Path::new(path), physical_cache)),
        );
        let mut orphan_ids = Vec::new();
        for row in rows {
            if !row.directory
                && !files::is_hash(&row.hash, 64)
                && !ids.contains(&row.id)
                && !hashes.contains(&row.hash)
                && (force_orphans || row.expired)
            {
                // Bad unreferenced metadata owns no recognized hash path; never infer a filename.
                orphan_ids.push(row.id);
                continue;
            }
            let cache_path = if row.directory {
                None
            } else {
                Some(files::attachment_path(
                    physical_cache,
                    &row.kind,
                    &row.hash,
                )?)
            };
            let live = ids.contains(&row.id)
                || hashes.contains(&row.hash)
                || cache_path
                    .as_ref()
                    .is_some_and(|path| protected.contains(&path_key(path)))
                || (!force_orphans && !row.expired);
            if live {
                if let Some(path) = cache_path {
                    protected.insert(path_key(&path));
                }
                let origin = Path::new(&row.origin);
                if origin.is_absolute() {
                    protected.insert(self.protection_key(origin, physical_cache));
                }
            } else {
                orphan_ids.push(row.id);
            }
        }
        Ok(References {
            protected,
            orphan_ids,
        })
    }
}

fn collect_references(
    value: &Value,
    ids: &mut HashSet<i64>,
    hashes: &mut HashSet<String>,
    paths: &mut HashSet<String>,
    nodes: &mut usize,
    depth: usize,
) -> Result<(), String> {
    if *nodes == 0 || depth > 64 || paths.len() > MAX_ROWS {
        return Err("storage_scan_incomplete".into());
    }
    *nodes -= 1;
    match value {
        Value::Object(object) => {
            if let Some(id) = object.get("attachmentId").and_then(Value::as_i64) {
                ids.insert(id);
            }
            if let Some(hash) = object.get("hash").and_then(Value::as_str) {
                if files::is_hash(hash, 64) {
                    hashes.insert(hash.to_string());
                }
            }
            for child in object.values() {
                collect_references(child, ids, hashes, paths, nodes, depth + 1)?;
            }
        }
        Value::Array(array) => {
            for child in array {
                collect_references(child, ids, hashes, paths, nodes, depth + 1)?;
            }
        }
        Value::String(value) if value.len() <= 65_536 && Path::new(value).is_absolute() => {
            paths.insert(path_key(Path::new(value)));
        }
        _ => {}
    }
    Ok(())
}

fn recognized(path: &Path, root: &Path, category: StorageCategory) -> bool {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    match category {
        StorageCategory::Attachments
            if root.file_name().is_some_and(|name| name == "originals") =>
        {
            files::is_hash(name, 64)
        }
        StorageCategory::Attachments => path.strip_prefix(root).ok().is_some_and(|relative| {
            let parts: Vec<_> = relative
                .components()
                .filter_map(|part| part.as_os_str().to_str())
                .collect();
            matches!(parts.as_slice(), ["images" | "files", shard, hash]
                if files::is_hash(hash, 64) && *shard == &hash[..3])
        }),
        StorageCategory::Clipboard => {
            path.parent() == Some(root)
                && name.rsplit_once('.').is_some_and(|(stem, ext)| {
                    stem.bytes().all(|byte| byte.is_ascii_digit())
                        && !stem.is_empty()
                        && matches!(ext, "png" | "svg")
                })
        }
        StorageCategory::Thumbnails => {
            path.parent() == Some(root)
                && name.rsplit_once('.').is_some_and(|(stem, ext)| {
                    files::is_hash(stem, 32) && matches!(ext, "png" | "jpeg")
                })
        }
        StorageCategory::Temporary => {
            (name.starts_with("browser-screenshot-") && name.ends_with(".png"))
                || (name == "alias"
                    && path.components().any(|part| {
                        part.as_os_str()
                            .to_str()
                            .is_some_and(|name| name.starts_with(".attachment-alias-"))
                    }))
                || (path.components().any(|part| part.as_os_str() == ".staging")
                    && (name.starts_with("image-") || name.starts_with("attachment-")))
        }
        StorageCategory::Recordings => path.strip_prefix(root).ok().is_some_and(|relative| {
            relative.components().any(|component| {
                component.as_os_str().to_str().is_some_and(|name| {
                    name.strip_prefix("recording-")
                        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
                })
            })
        }),
        StorageCategory::Logs => {
            (name.starts_with("TouchAI_") && name.ends_with(".log"))
                || (path.parent() == Some(root.join("crashes").as_path()) && name.ends_with(".txt"))
        }
        _ => false,
    }
}

fn scan_entries(
    roots: Vec<(PathBuf, StorageCategory)>,
    protected: &HashSet<String>,
) -> (Vec<Entry>, Vec<String>) {
    scan_entries_with_progress(roots, protected, None)
}

fn scan_entries_with_progress(
    roots: Vec<(PathBuf, StorageCategory)>,
    protected: &HashSet<String>,
    observer: Option<StorageScanObserver>,
) -> (Vec<Entry>, Vec<String>) {
    let mut progress = observer.map(progress::ScanProgress::new);
    let mut entries = Vec::new();
    let mut warnings = Vec::new();
    let mut seen_paths = HashSet::new();
    for (root, category) in roots {
        let root = if matches!(
            category,
            StorageCategory::Database | StorageCategory::Browser
        ) {
            match files::resolve_platform_path(&root) {
                Ok(physical) => physical,
                Err(error) => {
                    warnings.push(error);
                    warnings.push("storage_scan_incomplete".into());
                    continue;
                }
            }
        } else {
            root
        };
        let found = files::scan_files(
            &root,
            MAX_ENTRIES.saturating_sub(entries.len()),
            |path, result| {
                let key = path_key(&path);
                if seen_paths.contains(&key) {
                    return None;
                }
                let category = if classification::is_system_skill(&root, &path) {
                    StorageCategory::Assets
                } else if category == StorageCategory::Attachments
                    && path.strip_prefix(&root).ok().is_some_and(|relative| {
                        relative
                            .components()
                            .next()
                            .is_some_and(|part| part.as_os_str() == ".staging")
                    })
                    || path.strip_prefix(&root).ok().is_some_and(|relative| {
                        relative.components().any(|part| {
                            part.as_os_str()
                                .to_str()
                                .is_some_and(|name| name.starts_with(".attachment-alias-"))
                        })
                    })
                {
                    StorageCategory::Temporary
                } else {
                    category
                };
                let (physical, modified) = match result {
                    Ok(value) => value,
                    Err(error) => {
                        warnings.push(error);
                        warnings.push("storage_scan_incomplete".into());
                        return None;
                    }
                };
                if physical.identity.is_none() {
                    warnings.push("storage_scan_incomplete".into());
                }
                let old = SystemTime::now()
                    .duration_since(modified)
                    .unwrap_or_default()
                    >= UNUSED_GRACE;
                let referenced = protected.contains(&key);
                let candidate = recognized(&path, &root, category)
                    && !referenced
                    && (!matches!(
                        category,
                        StorageCategory::Clipboard | StorageCategory::Temporary
                    ) || old);
                let entry = Entry {
                    root: root.clone(),
                    path,
                    category,
                    physical,
                    candidate,
                    protected: referenced,
                    modified,
                    retired_driver: false,
                };
                if let Some(progress) = progress.as_mut() {
                    progress.observe(&entry);
                }
                Some((key, entry))
            },
        );
        match found {
            Ok(found) => {
                for (key, entry) in found.into_iter().flatten() {
                    seen_paths.insert(key);
                    entries.push(entry);
                }
            }
            Err(error) => {
                warnings.push(error);
                warnings.push("storage_scan_incomplete".into());
                if let Some(progress) = progress.as_mut() {
                    progress.reset(&entries);
                }
            }
        }
    }
    warnings.sort();
    warnings.dedup();
    details::normalize_recording_dates(&mut entries);
    details::identify_retired_drivers(&mut entries);
    if let Some(progress) = progress.as_mut() {
        progress.publish(std::time::Instant::now(), true);
    }
    (entries, warnings)
}

fn entry_part(entry: &Entry) -> Option<StoragePart> {
    classification::leaf(entry)
}

fn default_parts(category: StorageCategory) -> Vec<StoragePartUsage> {
    classification::parts(category)
        .iter()
        .map(|id| StoragePartUsage {
            id: *id,
            parent: classification::parent(*id),
            bytes: 0,
            logical_bytes: 0,
            shared_bytes: 0,
            unused_bytes: 0,
            reclaimable_bytes: 0,
            file_count: 0,
            unused_file_count: 0,
            older_than_days: HashMap::from([(7, 0), (30, 0), (90, 0)]),
        })
        .collect()
}

fn summarize(
    entries: &[Entry],
    warnings: Vec<String>,
    busy: bool,
    database_free_bytes: u64,
    database_parts: Vec<StoragePartUsage>,
) -> StorageSummary {
    struct PhysicalGroup<'entry> {
        first: &'entry Entry,
        count: usize,
        unused: bool,
    }

    let mut categories: Vec<_> = CATEGORIES
        .into_iter()
        .map(|id| StorageCategoryUsage {
            id,
            bytes: 0,
            logical_bytes: 0,
            shared_bytes: 0,
            unused_bytes: 0,
            reclaimable_bytes: 0,
            file_count: 0,
            unused_file_count: 0,
            older_than_days: HashMap::from([(7, 0), (30, 0), (90, 0)]),
            parts: default_parts(id),
        })
        .collect();
    let now = SystemTime::now();
    let mut groups: HashMap<&FileIdentity, PhysicalGroup<'_>> = HashMap::new();
    let mut logical_seen: HashSet<(StorageCategory, String, FileIdentity)> = HashSet::new();
    for entry in entries {
        let usage = categories
            .iter_mut()
            .find(|usage| usage.id == entry.category)
            .expect("category");
        usage.file_count += 1;
        let unused = entry.candidate && SAFE_CATEGORIES.contains(&entry.category);
        usage.unused_file_count += usize::from(unused);
        let unique =
            entry
                .physical
                .identity
                .as_ref()
                .is_none_or(|identity| match groups.entry(identity) {
                    std::collections::hash_map::Entry::Vacant(group) => {
                        group.insert(PhysicalGroup {
                            first: entry,
                            count: 1,
                            unused,
                        });
                        true
                    }
                    std::collections::hash_map::Entry::Occupied(mut group) => {
                        let group = group.get_mut();
                        group.count += 1;
                        group.unused &= unused;
                        false
                    }
                });
        let leaf = entry_part(entry);
        let logical_unique =
            if entry.category == StorageCategory::Recordings || leaf == Some(StoragePart::Skills) {
                entry.physical.identity.as_ref().is_none_or(|identity| {
                    logical_seen.insert((
                        entry.category,
                        path_key(details::group_path(entry)),
                        identity.clone(),
                    ))
                })
            } else {
                true
            };
        if logical_unique {
            usage.logical_bytes = usage.logical_bytes.saturating_add(entry.physical.allocated);
            if unused {
                usage.unused_bytes = usage.unused_bytes.saturating_add(entry.physical.allocated);
            }
            if entry.physical.links > 1 {
                usage.shared_bytes = usage.shared_bytes.saturating_add(entry.physical.allocated);
            }
        }
        let age = now
            .duration_since(entry.modified)
            .unwrap_or_default()
            .as_secs()
            / 86_400;
        if unique {
            usage.bytes = usage.bytes.saturating_add(entry.physical.allocated);
            for (days, bytes) in &mut usage.older_than_days {
                if age >= u64::from(*days) {
                    *bytes = bytes.saturating_add(entry.physical.allocated);
                }
            }
        }
        let mut current_part = leaf;
        while let Some(part_id) = current_part {
            let part = usage
                .parts
                .iter_mut()
                .find(|part| part.id == part_id)
                .expect("part");
            part.file_count += 1;
            part.unused_file_count += usize::from(unused);
            if unique {
                part.bytes = part.bytes.saturating_add(entry.physical.allocated);
                for (days, bytes) in &mut part.older_than_days {
                    if age >= u64::from(*days) {
                        *bytes = bytes.saturating_add(entry.physical.allocated);
                    }
                }
            }
            if logical_unique {
                part.logical_bytes = part.logical_bytes.saturating_add(entry.physical.allocated);
                if unused {
                    part.unused_bytes = part.unused_bytes.saturating_add(entry.physical.allocated);
                }
                if entry.physical.links > 1 {
                    part.shared_bytes = part.shared_bytes.saturating_add(entry.physical.allocated);
                }
            }
            current_part = classification::parent(part_id);
        }
    }
    for group in groups.values() {
        if group.unused && group.first.physical.links == group.count as u64 {
            let usage = categories
                .iter_mut()
                .find(|usage| usage.id == group.first.category)
                .expect("category");
            usage.reclaimable_bytes = usage
                .reclaimable_bytes
                .saturating_add(group.first.physical.allocated);
            let mut current_part = entry_part(group.first);
            while let Some(part_id) = current_part {
                let part = usage
                    .parts
                    .iter_mut()
                    .find(|part| part.id == part_id)
                    .expect("part");
                part.reclaimable_bytes = part
                    .reclaimable_bytes
                    .saturating_add(group.first.physical.allocated);
                current_part = classification::parent(part_id);
            }
        }
    }
    let total_bytes = categories.iter().map(|usage| usage.bytes).sum();
    let reclaimable_bytes = categories.iter().map(|usage| usage.reclaimable_bytes).sum();
    if let Some(database) = categories
        .iter_mut()
        .find(|usage| usage.id == StorageCategory::Database)
    {
        database.parts = database_parts;
    }
    StorageSummary {
        categories,
        total_bytes,
        reclaimable_bytes,
        database_free_bytes,
        warnings,
        busy,
    }
}

type Removal = (usize, u64, u64, Vec<StorageFailure>);

fn remove_entries(
    mut entries: Vec<Entry>,
    categories: &[StorageCategory],
    cache: &Path,
    automatic: bool,
) -> Result<Removal, String> {
    operation::phase(
        "deleting",
        Some(
            entries
                .iter()
                .filter(|entry| entry.candidate && categories.contains(&entry.category))
                .count() as u64,
        ),
    )?;
    files::validate_path(cache)?;
    fs::create_dir_all(cache).map_err(|_| "storage_io_failed")?;
    let available_before = files::available_space(cache)?;
    entries.sort_by_key(|entry| entry.modified);
    let mut thumbnail_bytes: u64 = entries
        .iter()
        .filter(|entry| entry.category == StorageCategory::Thumbnails)
        .map(|entry| entry.physical.allocated)
        .sum();
    let mut clipboard_bytes: u64 = entries
        .iter()
        .filter(|entry| entry.category == StorageCategory::Clipboard && entry.candidate)
        .map(|entry| entry.physical.allocated)
        .sum();
    let mut removed_files = 0;
    let mut failures = Vec::new();
    let mut removed: HashMap<FileIdentity, (usize, u64, u64)> = HashMap::new();
    for entry in entries {
        if !entry.candidate
            || !categories.contains(&entry.category)
            || entry_part(&entry)
                .and_then(classification::cleanup_protection_error)
                .is_some()
        {
            continue;
        }
        if automatic
            && entry.category == StorageCategory::Thumbnails
            && thumbnail_bytes <= THUMBNAIL_BUDGET
        {
            continue;
        }
        if automatic
            && entry.category == StorageCategory::Clipboard
            && clipboard_bytes <= CLIPBOARD_BUDGET
            && SystemTime::now()
                .duration_since(entry.modified)
                .unwrap_or_default()
                < CLIPBOARD_TTL
        {
            continue;
        }
        let Some(id) = entry.physical.identity else {
            continue;
        };
        match files::remove_owned(&entry.root, &entry.path, &id) {
            Ok(()) => {
                removed_files += 1;
                let group = removed.entry(id).or_insert((
                    0,
                    entry.physical.links,
                    entry.physical.allocated,
                ));
                group.0 += 1;
                if entry.category == StorageCategory::Thumbnails {
                    thumbnail_bytes = thumbnail_bytes.saturating_sub(entry.physical.allocated);
                }
                if entry.category == StorageCategory::Clipboard {
                    clipboard_bytes = clipboard_bytes.saturating_sub(entry.physical.allocated);
                }
            }
            Err(code) => failures.push(StorageFailure {
                path: entry.path.to_string_lossy().into_owned(),
                code,
            }),
        }
        operation::advance(1);
    }
    let expected: u64 = removed
        .values()
        .filter(|(count, links, _)| *count as u64 == *links)
        .map(|(_, _, bytes)| *bytes)
        .sum();
    // A removed name may still have an open handle; report only the observed allocation return.
    let observed = match files::available_space(cache) {
        Ok(available) => available.saturating_sub(available_before).min(expected),
        Err(code) => {
            failures.push(StorageFailure {
                path: cache.to_string_lossy().into_owned(),
                code,
            });
            0
        }
    };
    Ok((
        removed_files,
        observed,
        expected.saturating_sub(observed),
        failures,
    ))
}

#[cfg(test)]
mod tests;
