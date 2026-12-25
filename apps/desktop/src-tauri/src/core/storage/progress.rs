use super::{
    classification, details, path_key, Entry, FileIdentity, StorageCategory, StoragePart,
    CATEGORIES,
};
use serde::Serialize;
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageScanCategory {
    pub id: StorageCategory,
    pub bytes: u64,
    pub logical_bytes: u64,
    pub shared_bytes: u64,
    pub file_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageScanProgress {
    pub categories: Vec<StorageScanCategory>,
    pub total_bytes: u64,
}

pub type StorageScanObserver = Box<dyn FnMut(StorageScanProgress) -> bool + Send>;

pub(super) struct ScanProgress {
    observer: Option<StorageScanObserver>,
    measured: StorageScanProgress,
    shared: HashSet<FileIdentity>,
    logical: HashSet<(StorageCategory, String, FileIdentity)>,
    last_sent: Option<Instant>,
    changed: bool,
}

impl ScanProgress {
    pub(super) fn new(observer: StorageScanObserver) -> Self {
        Self {
            observer: Some(observer),
            measured: StorageScanProgress {
                categories: CATEGORIES
                    .into_iter()
                    .map(|id| StorageScanCategory {
                        id,
                        bytes: 0,
                        logical_bytes: 0,
                        shared_bytes: 0,
                        file_count: 0,
                    })
                    .collect(),
                total_bytes: 0,
            },
            shared: HashSet::new(),
            logical: HashSet::new(),
            last_sent: None,
            changed: false,
        }
    }

    fn count(&mut self, entry: &Entry) {
        let logical_unique = if entry.category == StorageCategory::Recordings
            || classification::leaf(entry) == Some(StoragePart::Skills)
        {
            entry.physical.identity.as_ref().is_none_or(|identity| {
                self.logical.insert((
                    entry.category,
                    path_key(details::group_path(entry)),
                    identity.clone(),
                ))
            })
        } else {
            true
        };
        let unique = entry.physical.links <= 1
            || entry
                .physical
                .identity
                .as_ref()
                .is_none_or(|identity| self.shared.insert(identity.clone()));
        let category = self
            .measured
            .categories
            .iter_mut()
            .find(|category| category.id == entry.category)
            .expect("category");
        category.file_count += 1;
        if unique {
            category.bytes = category.bytes.saturating_add(entry.physical.allocated);
            self.measured.total_bytes = self
                .measured
                .total_bytes
                .saturating_add(entry.physical.allocated);
        }
        if logical_unique {
            category.logical_bytes = category
                .logical_bytes
                .saturating_add(entry.physical.allocated);
            if entry.physical.links > 1 {
                category.shared_bytes = category
                    .shared_bytes
                    .saturating_add(entry.physical.allocated);
            }
        }
        self.changed = true;
    }

    pub(super) fn observe(&mut self, entry: &Entry) {
        if self.observer.is_none() {
            return;
        }
        self.count(entry);
        self.publish(Instant::now(), false);
    }

    pub(super) fn reset(&mut self, entries: &[Entry]) {
        if self.observer.is_none() {
            return;
        }
        self.shared.clear();
        self.logical.clear();
        self.measured.total_bytes = 0;
        for category in &mut self.measured.categories {
            category.bytes = 0;
            category.logical_bytes = 0;
            category.shared_bytes = 0;
            category.file_count = 0;
        }
        for entry in entries {
            self.count(entry);
        }
        self.changed = true;
    }

    pub(super) fn publish(&mut self, now: Instant, finished: bool) {
        if !self.changed
            || (!finished
                && self
                    .last_sent
                    .is_some_and(|last| now.duration_since(last) < Duration::from_millis(120)))
        {
            return;
        }
        if let Some(observer) = self.observer.as_mut() {
            if !observer(self.measured.clone()) {
                self.observer = None;
                self.shared.clear();
            }
        }
        self.last_sent = Some(now);
        self.changed = false;
    }
}
