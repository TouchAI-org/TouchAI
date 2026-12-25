use super::*;
use std::time::Instant;

const MAX_SNAPSHOTS: usize = 16;
pub(super) const MAX_BYTES: usize = 32 * 1024 * 1024;
const IDLE_TIMEOUT: Duration = Duration::from_secs(120);

pub(super) struct ItemScope {
    pub part: StoragePart,
    pub range: std::ops::Range<usize>,
    pub bytes: u64,
    pub unused_total: usize,
    pub unused_bytes: u64,
}

pub(super) struct ItemSnapshot {
    pub id: String,
    pub category: StorageCategory,
    pub part: Option<StoragePart>,
    pub parts: Vec<StoragePart>,
    pub items: Vec<StorageItem>,
    pub lowercase_names: Vec<bool>,
    pub by_size: Vec<u32>,
    pub by_date: Vec<u32>,
    pub scopes: Vec<ItemScope>,
    pub bytes: usize,
}

impl ItemSnapshot {
    pub fn new(
        category: StorageCategory,
        part: StoragePart,
        items: Vec<StorageItem>,
    ) -> Result<Self, String> {
        Self::build(category, Some(part), items, Vec::new())
    }

    pub fn files(
        category: StorageCategory,
        items: Vec<StorageItem>,
        parts: Vec<StoragePart>,
    ) -> Result<Self, String> {
        Self::build(category, None, items, parts)
    }

    fn build(
        category: StorageCategory,
        part: Option<StoragePart>,
        items: Vec<StorageItem>,
        parts: Vec<StoragePart>,
    ) -> Result<Self, String> {
        if items.len() > MAX_ENTRIES || (part.is_none() && parts.len() != items.len()) {
            return Err("storage_scan_incomplete".into());
        }
        let lowercase_names: Vec<_> = items
            .iter()
            .map(|item| item.name.to_lowercase() == item.name)
            .collect();
        let scope_parts: Vec<_> = parts
            .iter()
            .map(|part| {
                let mut part = *part;
                while let Some(parent) = classification::parent(part) {
                    part = parent;
                }
                part
            })
            .collect();
        let scope_part = |index: usize| part.unwrap_or_else(|| scope_parts[index]);
        let mut by_size: Vec<_> = (0..items.len() as u32).collect();
        if part.is_none() {
            by_size.sort_unstable_by_key(|index| scope_part(*index as usize) as u8);
        }
        let mut scopes: Vec<ItemScope> = Vec::new();
        for (position, index) in by_size.iter().enumerate() {
            let index = *index as usize;
            let scope = scope_part(index);
            if scopes.last().is_none_or(|entry| entry.part != scope) {
                scopes.push(ItemScope {
                    part: scope,
                    range: position..position,
                    bytes: 0,
                    unused_total: 0,
                    unused_bytes: 0,
                });
            }
            let entry = scopes
                .last_mut()
                .expect("scope inserted for the current item");
            entry.range.end = position + 1;
            entry.bytes = entry.bytes.saturating_add(items[index].bytes);
            if items[index].unused {
                entry.unused_total += 1;
                entry.unused_bytes = entry.unused_bytes.saturating_add(items[index].bytes);
            }
        }
        for scope in &scopes {
            by_size[scope.range.clone()].sort_unstable_by(|first, second| {
                items[*second as usize]
                    .bytes
                    .cmp(&items[*first as usize].bytes)
                    .then_with(|| items[*first as usize].id.cmp(&items[*second as usize].id))
            });
        }
        let mut by_date = by_size.clone();
        for scope in &scopes {
            by_date[scope.range.clone()].sort_unstable_by(|first, second| {
                items[*second as usize]
                    .modified_at
                    .cmp(&items[*first as usize].modified_at)
                    .then_with(|| items[*first as usize].id.cmp(&items[*second as usize].id))
            });
        }
        let bytes = std::mem::size_of::<Self>()
            + 36
            + items.capacity() * std::mem::size_of::<StorageItem>()
            + parts.capacity() * std::mem::size_of::<StoragePart>()
            + items
                .iter()
                .map(|item| item.id.capacity() + item.name.capacity())
                .sum::<usize>()
            + lowercase_names.capacity() * std::mem::size_of::<bool>()
            + scopes.capacity() * std::mem::size_of::<ItemScope>()
            + (by_size.capacity() + by_date.capacity()) * std::mem::size_of::<u32>();
        if items.len() > MAX_ENTRIES || bytes > MAX_BYTES {
            return Err("storage_scan_incomplete".into());
        }
        Ok(Self {
            id: uuid::Uuid::new_v4().to_string(),
            category,
            part,
            parts,
            items,
            lowercase_names,
            by_size,
            by_date,
            scopes,
            bytes,
        })
    }
}

struct CachedItems {
    snapshot: Arc<ItemSnapshot>,
    used: Instant,
}

#[derive(Default)]
pub(super) struct ItemCache {
    entries: Vec<CachedItems>,
    pub generation: u64,
}

impl ItemCache {
    pub fn clear(&mut self) {
        self.entries.clear();
        self.generation = self.generation.wrapping_add(1);
    }

    pub fn expire(&mut self, now: Instant) {
        self.entries
            .retain(|entry| now.saturating_duration_since(entry.used) < IDLE_TIMEOUT);
    }

    pub fn get(
        &mut self,
        category: StorageCategory,
        part: StoragePart,
        id: Option<&str>,
        now: Instant,
    ) -> Result<Option<Arc<ItemSnapshot>>, String> {
        self.expire(now);
        let entry = self.entries.iter_mut().find(|entry| {
            entry.snapshot.category == category
                && entry.snapshot.part.is_none_or(|scope| scope == part)
                && id.is_none_or(|id| id == entry.snapshot.id)
        });
        if let Some(entry) = entry {
            entry.used = now;
            return Ok(Some(entry.snapshot.clone()));
        }
        if id.is_some() {
            return Err("storage_snapshot_expired".into());
        }
        Ok(None)
    }

    pub fn insert(&mut self, snapshot: ItemSnapshot, now: Instant) -> Arc<ItemSnapshot> {
        self.expire(now);
        while self.entries.len() >= MAX_SNAPSHOTS
            || self
                .entries
                .iter()
                .map(|entry| entry.snapshot.bytes)
                .sum::<usize>()
                + snapshot.bytes
                > MAX_BYTES
        {
            let Some(oldest) = self
                .entries
                .iter()
                .enumerate()
                .min_by_key(|(_, entry)| entry.used)
                .map(|(index, _)| index)
            else {
                break;
            };
            self.entries.swap_remove(oldest);
        }
        let snapshot = Arc::new(snapshot);
        self.entries.push(CachedItems {
            snapshot: snapshot.clone(),
            used: now,
        });
        snapshot
    }
}

impl StorageRuntime {
    pub async fn clear_items(&self) {
        self.item_cache.lock().await.clear();
    }

    pub(super) fn spawn_item_cache_expiration(&self) {
        let cache = Arc::downgrade(&self.item_cache);
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(30));
            loop {
                interval.tick().await;
                let Some(cache) = cache.upgrade() else {
                    break;
                };
                cache.lock().await.expire(Instant::now());
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(part: StoragePart, name: String) -> ItemSnapshot {
        ItemSnapshot::new(
            StorageCategory::Logs,
            part,
            vec![StorageItem {
                id: "sample".into(),
                name,
                bytes: 100,
                modified_at: 1000,
                file_count: 1,
                unused: false,
                shared: false,
            }],
        )
        .unwrap()
    }

    #[test]
    fn user_given_an_idle_snapshot_when_returning_after_expiry_then_must_refresh() {
        let now = Instant::now();
        let mut cache = ItemCache::default();
        let entry = cache.insert(snapshot(StoragePart::Activity, "sample.log".into()), now);
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Activity,
                Some(&entry.id),
                now + IDLE_TIMEOUT
            )
            .is_err());
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Activity,
                None,
                now + IDLE_TIMEOUT
            )
            .unwrap()
            .is_none());
    }

    #[test]
    fn user_given_full_cache_when_new_content_is_loaded_then_oldest_snapshot_is_evicted() {
        let now = Instant::now();
        let mut cache = ItemCache::default();
        let first = cache.insert(snapshot(StoragePart::Activity, "first.log".into()), now);
        for offset in 1..=MAX_SNAPSHOTS {
            cache.insert(
                snapshot(StoragePart::Crashes, format!("sample-{offset}")),
                now + Duration::from_millis(offset as u64),
            );
        }
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Activity,
                Some(&first.id),
                now
            )
            .is_err());
    }

    #[test]
    fn user_given_memory_budget_when_large_snapshots_arrive_then_older_results_are_evicted() {
        let now = Instant::now();
        let mut cache = ItemCache::default();
        let first = cache.insert(
            snapshot(StoragePart::Activity, "x".repeat(MAX_BYTES / 2)),
            now,
        );
        let next = cache.insert(
            snapshot(StoragePart::Crashes, "y".repeat(MAX_BYTES / 2)),
            now + Duration::from_millis(1),
        );
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Activity,
                Some(&first.id),
                now
            )
            .is_err());
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Crashes,
                Some(&next.id),
                now
            )
            .unwrap()
            .is_some());
        cache.clear();
        assert!(cache
            .get(
                StorageCategory::Logs,
                StoragePart::Crashes,
                Some(&next.id),
                now
            )
            .is_err());
    }
}
