use super::item_cache::ItemSnapshot;
use super::*;
use sha2::{Digest, Sha256};
use std::time::Instant;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageItem {
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub modified_at: u64,
    pub file_count: usize,
    pub unused: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub shared: bool,
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StorageItemPeriod {
    pub start: u64,
    pub end: Option<u64>,
}

impl StorageItemPeriod {
    pub(super) fn valid(&self) -> bool {
        self.start <= 8_640_000_000_000
            && self
                .end
                .is_none_or(|end| end > self.start && end <= 8_640_000_000_000)
    }

    pub(super) fn contains(&self, timestamp: u64) -> bool {
        timestamp >= self.start && self.end.is_none_or(|end| timestamp < end)
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageItemGroup {
    pub start: u64,
    pub end: Option<u64>,
    pub total: usize,
    pub bytes: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StorageItemsQuery {
    pub category: StorageCategory,
    pub part: StoragePart,
    #[serde(default)]
    pub age_ranges: Vec<StorageAgeRange>,
    #[serde(default)]
    pub offset: usize,
    #[serde(default)]
    pub newest_first: bool,
    #[serde(default)]
    pub period_boundaries: Vec<u64>,
    #[serde(default)]
    pub period: Option<StorageItemPeriod>,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub snapshot: Option<String>,
    #[serde(default)]
    pub tracked_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageItemsPage {
    pub snapshot: String,
    pub items: Vec<StorageItem>,
    pub tracked_items: Vec<StorageItem>,
    pub total: usize,
    pub total_bytes: u64,
    pub unused_total: usize,
    pub unused_bytes: u64,
    pub groups: Vec<StorageItemGroup>,
}

pub(super) fn group_path(entry: &Entry) -> &Path {
    if entry.category == StorageCategory::Recordings {
        for ancestor in entry.path.ancestors() {
            if ancestor
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    name.strip_prefix("recording-")
                        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
                })
            {
                return ancestor;
            }
            if ancestor == entry.root {
                break;
            }
        }
    }
    if entry.category == StorageCategory::Assets && entry_part(entry) == Some(StoragePart::Skills) {
        for ancestor in entry.path.ancestors() {
            if ancestor.parent() == Some(entry.root.as_path()) {
                return ancestor;
            }
        }
    }
    &entry.path
}

pub(super) fn item_id(entry: &Entry) -> String {
    files::hex_digest(&path_digest(group_path(entry)))
}

fn path_digest(path: &Path) -> [u8; 32] {
    Sha256::digest(path_key(path).as_bytes()).into()
}

pub(super) fn normalize_recording_dates(entries: &mut [Entry]) {
    let mut latest = HashMap::new();
    for entry in entries.iter().filter(|entry| {
        entry.category == StorageCategory::Recordings
            || (entry.category == StorageCategory::Assets
                && entry_part(entry) == Some(StoragePart::Skills))
    }) {
        let modified = latest
            .entry(group_path(entry).to_path_buf())
            .or_insert(entry.modified);
        *modified = (*modified).max(entry.modified);
    }
    for entry in entries.iter_mut().filter(|entry| {
        entry.category == StorageCategory::Recordings
            || (entry.category == StorageCategory::Assets
                && entry_part(entry) == Some(StoragePart::Skills))
    }) {
        if let Some(modified) = latest.get(group_path(entry)) {
            entry.modified = *modified;
        }
    }
}

pub(super) fn identify_retired_drivers(entries: &mut [Entry]) {
    let active: Vec<_> = entries
        .iter()
        .filter(|entry| {
            entry.category == StorageCategory::Assets
                && entry
                    .path
                    .file_name()
                    .is_some_and(|name| name == "current.json")
                && entry
                    .path
                    .parent()
                    .and_then(Path::file_name)
                    .is_some_and(|name| name == "cua-driver" || name == "agent-desktop")
        })
        .filter_map(|entry| {
            if fs::metadata(&entry.path).ok()?.len() > 65536 {
                return None;
            }
            let pointer: Value =
                serde_json::from_str(&fs::read_to_string(&entry.path).ok()?).ok()?;
            let version = semver::Version::parse(pointer.get("version")?.as_str()?).ok()?;
            Some((entry.path.parent()?.to_path_buf(), version))
        })
        .collect();
    for entry in entries
        .iter_mut()
        .filter(|entry| entry.category == StorageCategory::Assets)
    {
        entry.retired_driver = active.iter().any(|(root, version)| {
            entry
                .path
                .strip_prefix(root)
                .ok()
                .and_then(|relative| relative.components().next())
                .and_then(|name| name.as_os_str().to_str())
                .and_then(|name| semver::Version::parse(name).ok())
                .is_some_and(|installed| installed < *version)
        });
    }
}

pub(super) fn modified_at(time: SystemTime) -> u64 {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl StorageRuntime {
    pub async fn list_items(
        &self,
        query: StorageItemsQuery,
        extra: Vec<PathBuf>,
    ) -> Result<StorageItemsPage, String> {
        if query.part == StoragePart::SystemSkills {
            return Err("storage_system_skills_protected".into());
        }
        if !classification::belongs_to(query.category, query.part)
            || query.offset > MAX_ENTRIES
            || query.age_ranges.len() > 4
            || query.period_boundaries.len() > 120
            || query
                .period_boundaries
                .iter()
                .any(|boundary| *boundary > 8_640_000_000_000)
            || query
                .period_boundaries
                .windows(2)
                .any(|pair| pair[0] >= pair[1])
            || query.period.as_ref().is_some_and(|period| !period.valid())
            || query.search.len() > 512
            || query.snapshot.as_ref().is_some_and(|id| id.len() > 80)
            || query.tracked_ids.len() > MAX_ENTRIES
            || query.tracked_ids.iter().any(|id| id.len() > 80)
        {
            return Err("storage_invalid_path".into());
        }
        let _request = self
            .item_requests
            .clone()
            .try_acquire_owned()
            .map_err(|_| "storage_busy")?;
        let _guard = self.access().await;
        let (cached, generation) = {
            let mut cache = self.item_cache.lock().await;
            (
                cache.get(
                    query.category,
                    query.part,
                    query.snapshot.as_deref(),
                    Instant::now(),
                )?,
                cache.generation,
            )
        };
        let snapshot = match cached {
            Some(snapshot) => snapshot,
            None => {
                let scan = Arc::new(self.item_scan.clone().lock_owned().await);
                let cached = {
                    let mut cache = self.item_cache.lock().await;
                    if cache.generation != generation {
                        return Err("storage_snapshot_expired".into());
                    }
                    cache.get(query.category, query.part, None, Instant::now())?
                };
                match cached {
                    Some(snapshot) => snapshot,
                    None => {
                        let snapshot = self
                            .read_items(query.category, query.part, extra, scan.clone())
                            .await?;
                        let mut cache = self.item_cache.lock().await;
                        if cache.generation != generation {
                            return Err("storage_snapshot_expired".into());
                        }
                        cache.insert(snapshot, Instant::now())
                    }
                }
            }
        };
        tokio::task::spawn_blocking(move || {
            let _request = _request;
            let _guard = _guard;
            list_snapshot(&snapshot, &query)
        })
        .await
        .map_err(|_| "storage_io_failed".into())
    }

    async fn read_items(
        &self,
        category: StorageCategory,
        part: StoragePart,
        extra: Vec<PathBuf>,
        scan: Arc<OwnedMutexGuard<()>>,
    ) -> Result<ItemSnapshot, String> {
        let _database = self.database.read_access().await;
        if category == StorageCategory::Database {
            let items = self.database_items(part).await?;
            tokio::task::spawn_blocking(move || {
                let _scan = scan;
                ItemSnapshot::new(category, part, items)
            })
            .await
            .map_err(|_| "storage_io_failed")?
        } else {
            let cache = self.physical_cache_root().await?;
            let protected = if SAFE_CATEGORIES.contains(&category) {
                self.references(extra, false, &cache).await?.protected
            } else {
                HashSet::new()
            };
            let roots = self.managed_roots(&cache, &[category]).await?;
            let names: HashMap<String, String> = if category == StorageCategory::Attachments {
                self.attachment_names().await?
            } else {
                HashMap::new()
            };
            tokio::task::spawn_blocking(move || {
                let _scan = scan;
                let (entries, warnings) = scan_entries(roots, &protected);
                if !warnings.is_empty() {
                    return Err("storage_scan_incomplete".to_string());
                }
                file_snapshots(&entries, &names, Some(category))?
                    .pop()
                    .ok_or_else(|| "storage_scan_incomplete".to_string())
            })
            .await
            .map_err(|_| "storage_io_failed")?
        }
    }

    pub(super) async fn attachment_names(&self) -> Result<HashMap<String, String>, String> {
        let rows = sqlx::query_as::<_, (String, String)>(
            "SELECT hash, substr(original_name,1,512) FROM attachments LIMIT 100001",
        )
        .fetch_all(self.database.pool())
        .await
        .map_err(|_| "storage_io_failed")?;
        if rows.len() > MAX_ROWS {
            return Err("storage_scan_incomplete".into());
        }
        Ok(rows.into_iter().collect())
    }

    pub(super) async fn managed_roots(
        &self,
        cache: &Path,
        categories: &[StorageCategory],
    ) -> Result<Vec<(PathBuf, StorageCategory)>, String> {
        let mut roots = self.roots(cache);
        roots.retain(|(_, category)| {
            categories.contains(category)
                || (categories.contains(&StorageCategory::Temporary)
                    && matches!(
                        category,
                        StorageCategory::Attachments | StorageCategory::Clipboard
                    ))
        });
        let settings: Vec<(String, String)> = sqlx::query_as("SELECT key, coalesce(value,'') FROM settings WHERE key IN ('computer_use.driver_directory','computer_use.recording_directory','computer_use.recording_directory.agent-desktop','browser_settings') AND length(value) <= 65536")
            .fetch_all(self.database.pool()).await.map_err(|_| "storage_io_failed")?;
        for (key, value) in settings {
            let category = if key == "browser_settings" {
                StorageCategory::Browser
            } else if key == "computer_use.driver_directory" {
                StorageCategory::Assets
            } else {
                StorageCategory::Recordings
            };
            if !categories.contains(&category) {
                continue;
            }
            let path = if key == "browser_settings" {
                serde_json::from_str::<Value>(&value)
                    .ok()
                    .and_then(|value| value.get("browserDataPath")?.as_str().map(PathBuf::from))
            } else {
                Some(PathBuf::from(value))
            };
            let Some(path) = path.filter(|path| {
                path.is_absolute()
                    && !path
                        .components()
                        .any(|part| matches!(part, std::path::Component::ParentDir))
            }) else {
                continue;
            };
            if key == "computer_use.driver_directory"
                && path
                    .file_name()
                    .is_some_and(|name| name == "computer-use-drivers")
            {
                for driver in ["cua-driver", "agent-desktop"] {
                    roots.push((path.join(driver), StorageCategory::Assets));
                }
            } else if key.starts_with("computer_use.recording_directory") {
                let directory = path.clone();
                let found = tokio::task::spawn_blocking(move || {
                    let mut found = Vec::new();
                    if !directory.exists() {
                        return Ok(found);
                    }
                    files::validate_path(&directory).map_err(|_| "storage_invalid_path")?;
                    for entry in fs::read_dir(directory).map_err(|_| "storage_io_failed")? {
                        let entry = entry.map_err(|_| "storage_io_failed")?;
                        if entry.file_name().to_str().is_some_and(|name| {
                            name.strip_prefix("recording-")
                                .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
                        }) {
                            found.push((entry.path(), StorageCategory::Recordings));
                        }
                        if found.len() > MAX_ENTRIES {
                            return Err("storage_scan_incomplete");
                        }
                    }
                    Ok::<_, &str>(found)
                })
                .await
                .map_err(|_| "storage_io_failed")??;
                roots.extend(found);
            } else if key == "browser_settings" {
                for name in [
                    "Default",
                    "Local State",
                    "ShaderCache",
                    "GrShaderCache",
                    "DawnGraphiteCache",
                ] {
                    roots.push((path.join(name), StorageCategory::Browser));
                }
            }
        }
        Ok(roots)
    }
}

pub(super) fn file_snapshots(
    entries: &[Entry],
    names: &HashMap<String, String>,
    category: Option<StorageCategory>,
) -> Result<Vec<ItemSnapshot>, String> {
    let categories: Vec<_> = category.map_or_else(
        || {
            CATEGORIES
                .into_iter()
                .filter(|category| {
                    !matches!(
                        category,
                        StorageCategory::Database | StorageCategory::Thumbnails
                    )
                })
                .collect()
        },
        |category| vec![category],
    );
    let mut grouped: HashMap<_, HashMap<[u8; 32], (StoragePart, StorageItem)>> = categories
        .into_iter()
        .map(|category| (category, HashMap::new()))
        .collect();
    let mut seen = HashSet::new();
    let mut previous_group = None;
    for entry in entries {
        let Some(items) = grouped.get_mut(&entry.category) else {
            continue;
        };
        let Some(part) = entry_part(entry).filter(|part| *part != StoragePart::SystemSkills) else {
            continue;
        };
        let path = group_path(entry);
        let digest = if entry.category != StorageCategory::Recordings && part != StoragePart::Skills
        {
            path_digest(path)
        } else {
            match previous_group {
                Some((previous, digest)) if previous == path => digest,
                _ => {
                    let digest = path_digest(path);
                    previous_group = Some((path, digest));
                    digest
                }
            }
        };
        let (_, item) = items.entry(digest).or_insert_with(|| {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let name = if entry.category == StorageCategory::Attachments {
                names.get(&name).cloned().unwrap_or(name)
            } else {
                name
            };
            (
                part,
                StorageItem {
                    id: files::hex_digest(&digest),
                    name,
                    bytes: 0,
                    modified_at: modified_at(entry.modified),
                    file_count: 0,
                    unused: entry.candidate && SAFE_CATEGORIES.contains(&entry.category),
                    shared: false,
                },
            )
        });
        item.file_count += 1;
        item.unused &= entry.candidate && SAFE_CATEGORIES.contains(&entry.category);
        item.modified_at = item.modified_at.max(modified_at(entry.modified));
        item.shared |= entry.physical.links > 1;
        if entry
            .physical
            .identity
            .as_ref()
            .is_none_or(|identity| seen.insert((digest, identity.clone())))
        {
            item.bytes = item.bytes.saturating_add(entry.physical.allocated);
        }
    }
    let mut snapshots = Vec::new();
    let mut retained = 0;
    for scope in CATEGORIES {
        let Some(items) = grouped.remove(&scope) else {
            continue;
        };
        let (parts, items) = items.into_values().unzip();
        match ItemSnapshot::files(scope, items, parts) {
            Ok(snapshot) if retained + snapshot.bytes <= item_cache::MAX_BYTES => {
                retained += snapshot.bytes;
                snapshots.push(snapshot);
            }
            Ok(_) => {}
            Err(error) if category.is_some() => return Err(error),
            Err(_) => {}
        }
    }
    Ok(snapshots)
}

fn list_snapshot(snapshot: &ItemSnapshot, query: &StorageItemsQuery) -> StorageItemsPage {
    let scope = snapshot
        .scopes
        .iter()
        .find(|scope| classification::includes(scope.part, query.part));
    let order = if query.newest_first {
        &snapshot.by_date
    } else {
        &snapshot.by_size
    };
    let order = scope.map_or(&[] as &[u32], |scope| &order[scope.range.clone()]);
    if let Some(scope) = scope.filter(|scope| {
        scope.part == query.part
            && query.search.is_empty()
            && query.age_ranges.is_empty()
            && query.period.is_none()
            && query.period_boundaries.is_empty()
            && query.tracked_ids.is_empty()
    }) {
        return StorageItemsPage {
            snapshot: snapshot.id.clone(),
            items: order
                .iter()
                .skip(query.offset)
                .take(50)
                .map(|index| snapshot.items[*index as usize].clone())
                .collect(),
            tracked_items: Vec::new(),
            total: order.len(),
            total_bytes: scope.bytes,
            unused_total: scope.unused_total,
            unused_bytes: scope.unused_bytes,
            groups: Vec::new(),
        };
    }
    let filter_part =
        snapshot.part.is_none() && scope.is_some_and(|scope| scope.part != query.part);
    let search = query.search.to_lowercase();
    let now = SystemTime::now();
    let mut starts = vec![0];
    starts.extend(
        query
            .period_boundaries
            .iter()
            .copied()
            .filter(|boundary| *boundary > 0),
    );
    let mut groups: Vec<_> = if query.period_boundaries.is_empty() {
        Vec::new()
    } else {
        starts
            .iter()
            .enumerate()
            .map(|(index, start)| StorageItemGroup {
                start: *start,
                end: starts.get(index + 1).copied(),
                total: 0,
                bytes: 0,
            })
            .collect()
    };
    let mut total = 0;
    let mut total_bytes = 0_u64;
    let mut unused_total = 0;
    let mut unused_bytes = 0_u64;
    let mut items = Vec::with_capacity(50);
    let mut tracked_ids: HashSet<&str> = query.tracked_ids.iter().map(String::as_str).collect();
    let mut tracked_items = Vec::with_capacity(tracked_ids.len().min(snapshot.items.len()));
    for index in order {
        let index = *index as usize;
        if filter_part && !classification::includes(query.part, snapshot.parts[index]) {
            continue;
        }
        let item = &snapshot.items[index];
        if !tracked_ids.is_empty() && tracked_ids.remove(item.id.as_str()) {
            tracked_items.push(item.clone());
        }
        if (!search.is_empty()
            && !(if snapshot.lowercase_names[index] {
                item.name.contains(&search)
            } else {
                item.name.to_lowercase().contains(&search)
            }))
            || (!query.age_ranges.is_empty()
                && !query.age_ranges.contains(&classification::age_range(
                    SystemTime::UNIX_EPOCH + Duration::from_secs(item.modified_at),
                    now,
                )))
        {
            continue;
        }
        if !groups.is_empty() {
            let index = starts
                .partition_point(|start| *start <= item.modified_at)
                .saturating_sub(1);
            groups[index].total += 1;
            groups[index].bytes = groups[index].bytes.saturating_add(item.bytes);
        }
        if query
            .period
            .as_ref()
            .is_some_and(|period| !period.contains(item.modified_at))
        {
            continue;
        }
        if total >= query.offset && items.len() < 50 {
            items.push(item.clone());
        }
        total += 1;
        total_bytes = total_bytes.saturating_add(item.bytes);
        if item.unused {
            unused_total += 1;
            unused_bytes = unused_bytes.saturating_add(item.bytes);
        }
    }
    groups.retain(|group| group.total > 0);
    StorageItemsPage {
        snapshot: snapshot.id.clone(),
        items,
        tracked_items,
        total,
        total_bytes,
        unused_total,
        unused_bytes,
        groups,
    }
}
