use super::*;
use sqlx::{Sqlite, SqliteConnection, Transaction};

impl StorageCleanupSelection {
    pub(crate) fn is_cache_only(&self) -> bool {
        !self.categories.is_empty()
            && self
                .categories
                .iter()
                .all(|category| CACHE_CATEGORIES.contains(category))
            && self.unused
            && self.unused_scopes.as_ref().is_some_and(|scopes| {
                self.categories
                    .iter()
                    .all(|category| scopes.contains_key(category))
            })
            && self.older_than_days.is_empty()
            && self.age_ranges.is_empty()
            && self.parts.is_empty()
            && self.items.is_empty()
            && self.excluded_items.is_empty()
            && self.item_periods.is_empty()
            && self.part_age_ranges.is_empty()
            && self.history.is_none()
            && self.log_scope.is_none()
    }

    pub(crate) fn validate(&self) -> Result<(), String> {
        let selection = self;
        if let Some(error) = selection
            .parts
            .values()
            .flatten()
            .chain(selection.items.keys())
            .chain(selection.excluded_items.keys())
            .chain(selection.item_periods.keys())
            .chain(selection.part_age_ranges.keys())
            .chain(
                selection
                    .unused_scopes
                    .iter()
                    .flat_map(|scopes| scopes.values().flatten()),
            )
            .find_map(|part| classification::cleanup_protection_error(*part))
        {
            return Err(error.into());
        }
        if selection.categories.len() > CATEGORIES.len()
            || (!selection.unused && selection.categories.is_empty())
            || (selection.history.is_some()
                && !selection.categories.contains(&StorageCategory::Database))
            || (selection.log_scope.is_some()
                && !selection.categories.contains(&StorageCategory::Logs))
            || selection.older_than_days.iter().any(|(category, days)| {
                !selection.categories.contains(category)
                    || matches!(
                        category,
                        StorageCategory::Database
                            | StorageCategory::Assets
                            | StorageCategory::Browser
                    )
                    || !matches!(days, 7 | 30 | 90)
            })
            || selection.age_ranges.iter().any(|(category, ranges)| {
                !selection.categories.contains(category)
                    || matches!(
                        category,
                        StorageCategory::Database
                            | StorageCategory::Assets
                            | StorageCategory::Browser
                            | StorageCategory::Thumbnails
                    )
                    || selection.older_than_days.contains_key(category)
                    || ranges.is_empty()
                    || ranges.len() > 4
                    || ranges
                        .iter()
                        .enumerate()
                        .any(|(index, range)| ranges[..index].contains(range))
            })
            || selection.parts.iter().any(|(category, parts)| {
                !selection.categories.contains(category)
                    || parts.is_empty()
                    || parts
                        .iter()
                        .enumerate()
                        .any(|(index, part)| parts[..index].contains(part))
                    || parts
                        .iter()
                        .any(|part| !classification::belongs_to(*category, *part))
            })
        {
            return Err("storage_invalid_path".into());
        }
        let selected_part = |part: StoragePart| {
            selection.categories.iter().any(|category| {
                classification::belongs_to(*category, part)
                    && selection.parts.get(category).is_none_or(|parts| {
                        parts
                            .iter()
                            .any(|selected| classification::includes(*selected, part))
                    })
            })
        };
        if selection.unused_scopes.as_ref().is_some_and(|scopes| {
            !selection.unused
                || scopes.iter().any(|(category, parts)| {
                    !SAFE_CATEGORIES.contains(category)
                        || !selection.categories.contains(category)
                        || parts.iter().enumerate().any(|(index, part)| {
                            !classification::belongs_to(*category, *part)
                                || !selected_part(*part)
                                || parts[..index].contains(part)
                        })
                })
        }) {
            return Err("storage_invalid_path".into());
        }
        if selection
            .items
            .iter()
            .chain(&selection.excluded_items)
            .any(|(part, ids)| {
                !selected_part(*part)
                    || ids.is_empty()
                    || ids.len() > MAX_ENTRIES
                    || ids.iter().any(|id| id.len() > 80)
                    || ids.iter().collect::<HashSet<_>>().len() != ids.len()
            })
            || selection.part_age_ranges.iter().any(|(part, ranges)| {
                !matches!(part, StoragePart::Sessions | StoragePart::Turns)
                    || !selected_part(*part)
                    || ranges.is_empty()
                    || ranges.len() > 4
                    || ranges
                        .iter()
                        .enumerate()
                        .any(|(index, range)| ranges[..index].contains(range))
            })
            || selection.item_periods.iter().any(|(part, periods)| {
                !selected_part(*part)
                    || periods.is_empty()
                    || periods.len() > 120
                    || periods.iter().any(|period| !period.valid())
                    || selection.part_age_ranges.contains_key(part)
                    || (classification::belongs_to(StorageCategory::Database, *part)
                        && !matches!(part, StoragePart::Sessions | StoragePart::Turns))
            })
        {
            return Err("storage_invalid_path".into());
        }
        if selection.items.iter().any(|(part, ids)| {
            selection.excluded_items.get(part).is_some_and(|excluded| {
                let excluded: HashSet<_> = excluded.iter().collect();
                ids.iter().any(|id| excluded.contains(id))
            })
        }) {
            return Err("storage_invalid_path".into());
        }
        Ok(())
    }
}

impl StorageRuntime {
    pub async fn cleanup_selected(
        &self,
        selection: StorageCleanupSelection,
        extra: Vec<PathBuf>,
        _lease: StorageMaintenanceLease,
    ) -> Result<StorageCleanupResult, String> {
        selection.validate()?;
        operation::phase("scanning", None)?;
        let _database_lease = self.database.maintenance().await?;
        let database_ids = self.selected_database_ids(&selection).await?;
        let database_parts = selection.parts.get(&StorageCategory::Database).cloned();
        let history_parts = database_parts.as_ref().is_some_and(|parts| {
            parts
                .iter()
                .any(|part| matches!(part, StoragePart::Sessions | StoragePart::Turns))
        });
        let database_parts = database_parts.or_else(|| {
            (selection.categories.contains(&StorageCategory::Database)
                && selection.history.is_none())
            .then(|| {
                vec![
                    StoragePart::Sessions,
                    StoragePart::Turns,
                    StoragePart::Usage,
                ]
            })
        });
        let physical_cache = self.physical_cache_root().await?;
        let references =
            if selection.unused || selection.categories.contains(&StorageCategory::Clipboard) {
                self.references(extra.clone(), false, &physical_cache)
                    .await?
            } else {
                References {
                    protected: HashSet::new(),
                    orphan_ids: Vec::new(),
                }
            };
        let mut scanned_categories = selection.categories.clone();
        if selection.unused && selection.unused_scopes.is_none() {
            scanned_categories.extend(SAFE_CATEGORIES);
        }
        if selection.history.is_some() || history_parts {
            scanned_categories.extend([StorageCategory::Attachments, StorageCategory::Clipboard]);
        }
        let roots = self
            .managed_roots(&physical_cache, &scanned_categories)
            .await?;
        let (mut entries, warnings) =
            tokio::task::spawn_blocking(move || scan_entries(roots, &references.protected))
                .await
                .map_err(|_| "storage_io_failed")?;
        if !warnings.is_empty() {
            return Err("storage_scan_incomplete".into());
        }
        ensure_selected_items(&entries, &selection)?;
        let before = summarize(&entries, Vec::new(), false, 0, Vec::new());
        select_entries(
            &mut entries,
            &selection,
            selection.unused && selection.unused_scopes.is_none(),
            false,
            SystemTime::now(),
        );
        operation::check()?;
        let paths = entries
            .iter()
            .filter(|entry| entry.candidate)
            .map(|entry| path_key(&entry.path))
            .collect();
        let mut transaction = self
            .database
            .pool()
            .begin()
            .await
            .map_err(|_| "storage_io_failed")?;
        let mut clears: Vec<&str> = Vec::new();
        if let Some(kind) = selection.history {
            clears.push(match kind {
                HistoryKind::Sessions => "clear_sessions.sql",
                HistoryKind::Messages => "clear_messages.sql",
                HistoryKind::Turns => "clear_turns.sql",
            });
        }
        if let Some(parts) = database_parts.as_ref() {
            self.clear_database_scopes(&mut transaction, parts, &database_ids)
                .await?;
        }
        if !clears.is_empty() {
            let rollup = self.database.storage_artifact("rollup.sql")?;
            sqlx::raw_sql(sqlx::AssertSqlSafe(rollup))
                .execute(&mut *transaction)
                .await
                .map_err(|_| "storage_io_failed")?;
        }
        for artifact in clears {
            let clear = self.database.storage_artifact(artifact)?;
            sqlx::raw_sql(sqlx::AssertSqlSafe(clear))
                .execute(&mut *transaction)
                .await
                .map_err(|_| "storage_io_failed")?;
        }
        for id in references
            .orphan_ids
            .into_iter()
            .filter(|_| selection.unused && selection.unused_scopes.is_none())
        {
            sqlx::query("DELETE FROM attachments WHERE id = ? AND NOT EXISTS (SELECT 1 FROM message_parts WHERE attachment_id = ?)")
                    .bind(id).bind(id).execute(&mut *transaction).await.map_err(|_| "storage_io_failed")?;
        }
        self.prune_selected_references(&mut transaction, paths, &physical_cache)
            .await?;
        operation::commit("deleting")?;
        transaction
            .commit()
            .await
            .map_err(|_| "storage_io_failed")?;

        let context = operation::Operation::current();
        let removed = tokio::task::spawn_blocking(move || {
            operation::Operation::blocking(context, || {
                remove_entries(entries, &CATEGORIES, &physical_cache, false)
            })
        })
        .await;
        let (mut removed_files, mut released_bytes, mut pending_bytes, mut failures) = match removed
        {
            Ok(Ok(result)) => result,
            _ => (
                0,
                0,
                0,
                vec![StorageFailure {
                    path: self.cache.to_string_lossy().into_owned(),
                    code: "storage_io_failed".into(),
                }],
            ),
        };
        if selection.history.is_some() || history_parts {
            match self
                .cleanup_unlocked(
                    vec![StorageCategory::Attachments, StorageCategory::Clipboard],
                    extra.clone(),
                    true,
                    false,
                )
                .await
            {
                Ok(result) => {
                    removed_files += result.removed_files;
                    released_bytes = released_bytes.saturating_add(result.released_bytes);
                    pending_bytes = pending_bytes.saturating_add(result.pending_bytes);
                    failures.extend(result.failures);
                }
                Err(code) => failures.push(StorageFailure {
                    path: self.cache.to_string_lossy().into_owned(),
                    code,
                }),
            }
        }
        if selection.unused
            || selection.history.is_some()
            || history_parts
            || database_parts.is_some()
        {
            operation::phase("compacting", None)?;
            match self.compact_unlocked().await {
                Ok(result) => released_bytes = released_bytes.saturating_add(result.released_bytes),
                Err(code) => failures.push(StorageFailure {
                    path: self.database.database_path().to_string_lossy().into_owned(),
                    code,
                }),
            }
        }
        operation::phase("refreshing", None)?;
        let summary = match self.scan_unlocked(extra, false, None).await {
            Ok(summary) => summary,
            Err(code) => StorageSummary {
                warnings: vec![code, "storage_scan_incomplete".into()],
                ..before
            },
        };
        Ok(StorageCleanupResult {
            removed_files,
            released_bytes,
            pending_bytes,
            failed_files: failures.len(),
            failures,
            summary,
            restart_required: selection.categories.contains(&StorageCategory::Assets),
        })
    }

    pub async fn cleanup_selected_cache(
        &self,
        selection: StorageCleanupSelection,
        extra: Vec<PathBuf>,
        _lease: StorageCacheLease,
    ) -> Result<StorageCleanupResult, String> {
        selection.validate()?;
        if !selection.is_cache_only() {
            return Err("storage_invalid_path".into());
        }
        operation::phase("scanning", None)?;
        let _database_access = self.database.read_access().await;
        let physical_cache = self.physical_cache_root().await?;
        let references = self
            .references(extra.clone(), false, &physical_cache)
            .await?;
        let roots = self
            .managed_roots(&physical_cache, &selection.categories)
            .await?;
        let (mut entries, warnings) =
            tokio::task::spawn_blocking(move || scan_entries(roots, &references.protected))
                .await
                .map_err(|_| "storage_io_failed")?;
        if !warnings.is_empty() {
            return Err("storage_scan_incomplete".into());
        }
        ensure_selected_items(&entries, &selection)?;
        let before = summarize(&entries, Vec::new(), false, 0, Vec::new());
        select_entries(&mut entries, &selection, false, true, SystemTime::now());
        operation::check()?;
        operation::commit("deleting")?;
        let categories = selection.categories.clone();
        let context = operation::Operation::current();
        let removed = tokio::task::spawn_blocking(move || {
            operation::Operation::blocking(context, || {
                remove_entries(entries, &categories, &physical_cache, false)
            })
        })
        .await;
        let (removed_files, released_bytes, pending_bytes, failures) = match removed {
            Ok(Ok(result)) => result,
            _ => (
                0,
                0,
                0,
                vec![StorageFailure {
                    path: self.cache.to_string_lossy().into_owned(),
                    code: "storage_io_failed".into(),
                }],
            ),
        };
        operation::phase("refreshing", None)?;
        let busy = self.activity_busy().await;
        let summary = match self.scan_unlocked(extra, busy, None).await {
            Ok(summary) => summary,
            Err(code) => StorageSummary {
                warnings: vec![code, "storage_scan_incomplete".into()],
                ..before
            },
        };
        Ok(StorageCleanupResult {
            removed_files,
            released_bytes,
            pending_bytes,
            failed_files: failures.len(),
            failures,
            summary,
            restart_required: false,
        })
    }

    async fn prune_selected_references(
        &self,
        transaction: &mut Transaction<'_, Sqlite>,
        paths: HashSet<String>,
        physical_cache: &Path,
    ) -> Result<(), String> {
        let mut removed = RemovedReferences {
            paths,
            ids: HashSet::new(),
            hashes: HashSet::new(),
        };
        let mut cursor = 0_i64;
        let mut count = 0;
        loop {
            let rows = sqlx::query("SELECT id, hash, type, CASE WHEN length(CAST(origin_path AS BLOB)) <= 65536 THEN origin_path END AS origin_path, coalesce(mime_type = 'application/x-directory', 0) AS directory FROM attachments WHERE id > ? ORDER BY id LIMIT 32")
                .bind(cursor).fetch_all(&mut **transaction).await.map_err(|_| "storage_io_failed")?;
            if rows.is_empty() {
                break;
            }
            count += rows.len();
            if count > MAX_ROWS {
                return Err("storage_scan_incomplete".into());
            }
            for row in rows {
                cursor = row.try_get("id").map_err(|_| "storage_io_failed")?;
                if row
                    .try_get::<bool, _>("directory")
                    .map_err(|_| "storage_io_failed")?
                {
                    continue;
                }
                let hash: String = row.try_get("hash").map_err(|_| "storage_io_failed")?;
                let kind: String = row.try_get("type").map_err(|_| "storage_io_failed")?;
                let cached = files::attachment_path(physical_cache, &kind, &hash)?;
                if removed.paths.contains(&path_key(&cached)) {
                    removed.ids.insert(cursor);
                    removed.hashes.insert(hash);
                    removed.paths.insert(path_key(&cached));
                    sqlx::query("DELETE FROM attachments WHERE id = ?")
                        .bind(cursor)
                        .execute(&mut **transaction)
                        .await
                        .map_err(|_| "storage_io_failed")?;
                } else {
                    let origin: Option<String> = row
                        .try_get("origin_path")
                        .map_err(|_| "storage_io_failed")?;
                    let origin = origin.ok_or("storage_scan_incomplete")?;
                    if removed
                        .paths
                        .contains(&self.protection_key(Path::new(&origin), physical_cache))
                    {
                        sqlx::query("UPDATE attachments SET origin_path = ? WHERE id = ?")
                            .bind(cached.to_string_lossy().as_ref())
                            .bind(cursor)
                            .execute(&mut **transaction)
                            .await
                            .map_err(|_| "storage_io_failed")?;
                    }
                }
            }
        }
        if removed.paths.is_empty() && removed.ids.is_empty() {
            return Ok(());
        }
        let mut nodes = 1_000_000;
        for (table, column) in [
            ("message_parts", "data"),
            ("session_turns", "prompt_snapshot_json"),
            ("session_pending_messages", "payload_json"),
            ("session_turn_attempts", "checkpoint_json"),
            ("session_turn_attempts", "delivery_manifest_json"),
        ] {
            self.prune_json_rows(
                &mut **transaction,
                table,
                column,
                &removed,
                physical_cache,
                &mut nodes,
            )
            .await?;
        }
        Ok(())
    }

    async fn prune_json_rows(
        &self,
        connection: &mut SqliteConnection,
        table: &str,
        column: &str,
        removed: &RemovedReferences,
        physical_cache: &Path,
        nodes: &mut usize,
    ) -> Result<(), String> {
        let query = format!("SELECT rowid, CASE WHEN length(CAST({column} AS BLOB)) <= ? THEN {column} END FROM {table} WHERE rowid > ? ORDER BY rowid LIMIT 8");
        let update = format!("UPDATE {table} SET {column} = ? WHERE rowid = ?");
        let mut cursor = 0_i64;
        let mut count = 0;
        loop {
            let rows: Vec<(i64, Option<String>)> =
                sqlx::query_as(sqlx::AssertSqlSafe(query.as_str()))
                    .bind(MAX_JSON_BYTES as i64)
                    .bind(cursor)
                    .fetch_all(&mut *connection)
                    .await
                    .map_err(|_| "storage_io_failed")?;
            if rows.is_empty() {
                break;
            }
            count += rows.len();
            if count > MAX_ROWS {
                return Err("storage_scan_incomplete".into());
            }
            for (id, raw) in rows {
                cursor = id;
                let raw = raw.ok_or("storage_scan_incomplete")?;
                let mut value: Value =
                    serde_json::from_str(&raw).map_err(|_| "storage_scan_incomplete")?;
                let mut changed = false;
                prune_json(
                    &mut value,
                    removed,
                    &|path| self.protection_key(Path::new(path), physical_cache),
                    nodes,
                    0,
                    &mut changed,
                )?;
                if changed {
                    sqlx::query(sqlx::AssertSqlSafe(update.as_str()))
                        .bind(value.to_string())
                        .bind(id)
                        .execute(&mut *connection)
                        .await
                        .map_err(|_| "storage_io_failed")?;
                }
            }
        }
        Ok(())
    }
}

fn ensure_selected_items(
    entries: &[Entry],
    selection: &StorageCleanupSelection,
) -> Result<(), String> {
    for (part, ids) in selection.items.iter().chain(&selection.excluded_items) {
        if matches!(part, StoragePart::Sessions | StoragePart::Turns) {
            continue;
        }
        let available: HashSet<_> = entries
            .iter()
            .filter(|entry| {
                entry_part(entry).is_some_and(|leaf| classification::includes(*part, leaf))
            })
            .map(details::item_id)
            .collect();
        if ids.iter().any(|id| !available.contains(id)) {
            return Err("storage_invalid_path".into());
        }
    }
    Ok(())
}

fn select_entries(
    entries: &mut [Entry],
    selection: &StorageCleanupSelection,
    implicit_unused: bool,
    cache_only: bool,
    now: SystemTime,
) {
    let selected_items: HashMap<_, HashSet<_>> = selection
        .items
        .iter()
        .map(|(part, ids)| (*part, ids.iter().collect()))
        .collect();
    let excluded_items: HashMap<_, HashSet<_>> = selection
        .excluded_items
        .iter()
        .map(|(part, ids)| (*part, ids.iter().collect()))
        .collect();
    for entry in entries {
        let leaf = entry_part(entry);
        let item_id = std::cell::OnceCell::new();
        let identifier = || item_id.get_or_init(|| details::item_id(entry));
        let unused_scope = selection
            .unused_scopes
            .as_ref()
            .and_then(|scopes| scopes.get(&entry.category))
            .is_some_and(|parts| {
                parts.is_empty()
                    || leaf.is_some_and(|actual| {
                        parts
                            .iter()
                            .any(|part| classification::includes(*part, actual))
                    })
            });
        let unused_candidate = unused_scope && entry.candidate;
        let explicit_item = unused_scope
            && leaf.is_some_and(|actual| {
                selected_items.iter().any(|(part, ids)| {
                    classification::includes(*part, actual) && ids.contains(identifier())
                })
            });
        let mut in_range = selection
            .older_than_days
            .get(&entry.category)
            .is_none_or(|days| {
                now.duration_since(entry.modified).unwrap_or_default()
                    >= Duration::from_secs(u64::from(*days) * 86_400)
            });
        if let Some(ranges) = selection.age_ranges.get(&entry.category) {
            in_range &= ranges.contains(&classification::age_range(entry.modified, now));
        }
        if entry.category == StorageCategory::Logs {
            let crash = entry
                .path
                .strip_prefix(&entry.root)
                .ok()
                .is_some_and(|relative| {
                    relative
                        .components()
                        .any(|part| part.as_os_str() == "crashes")
                });
            in_range &= match selection.log_scope {
                Some(LogScope::Crashes) => crash,
                Some(LogScope::Activity) => !crash,
                None => true,
            };
        }
        if entry.category != StorageCategory::Database {
            if let Some(parts) = selection.parts.get(&entry.category) {
                in_range &= leaf.is_some_and(|actual| {
                    parts
                        .iter()
                        .any(|part| classification::includes(*part, actual))
                });
            }
            for (part, ids) in &selected_items {
                if leaf.is_some_and(|leaf| classification::includes(*part, leaf)) {
                    in_range &= unused_candidate
                        || ids.contains(identifier())
                        || selection.item_periods.get(part).is_some_and(|periods| {
                            periods
                                .iter()
                                .any(|period| period.contains(details::modified_at(entry.modified)))
                        });
                }
            }
        }
        for (part, ids) in &excluded_items {
            if leaf.is_some_and(|leaf| classification::includes(*part, leaf)) {
                in_range &= !ids.contains(identifier());
            }
        }
        for (part, periods) in &selection.item_periods {
            if leaf.is_some_and(|leaf| classification::includes(*part, leaf)) {
                in_range &= periods
                    .iter()
                    .any(|period| period.contains(details::modified_at(entry.modified)))
                    || selected_items
                        .get(part)
                        .is_some_and(|ids| ids.contains(identifier()));
            }
        }
        entry.candidate = entry.category != StorageCategory::Database
            && leaf
                .and_then(classification::cleanup_protection_error)
                .is_none()
            && (if selection.categories.contains(&entry.category) {
                in_range
                    && if cache_only {
                        unused_candidate
                    } else {
                        !unused_scope || unused_candidate || explicit_item
                    }
            } else {
                implicit_unused && SAFE_CATEGORIES.contains(&entry.category) && entry.candidate
            });
    }
}

struct RemovedReferences {
    paths: HashSet<String>,
    ids: HashSet<i64>,
    hashes: HashSet<String>,
}

fn prune_json(
    value: &mut Value,
    removed: &RemovedReferences,
    normalize: &impl Fn(&str) -> String,
    nodes: &mut usize,
    depth: usize,
    changed: &mut bool,
) -> Result<bool, String> {
    if *nodes == 0 || depth > 64 {
        return Err("storage_scan_incomplete".into());
    }
    *nodes -= 1;
    match value {
        Value::Array(array) => {
            let mut retained = Vec::with_capacity(array.len());
            for mut child in std::mem::take(array) {
                if !prune_json(&mut child, removed, normalize, nodes, depth + 1, changed)? {
                    retained.push(child);
                }
            }
            *array = retained;
        }
        Value::Object(object) => {
            if object
                .get("attachmentId")
                .and_then(Value::as_i64)
                .is_some_and(|id| removed.ids.contains(&id))
                || (matches!(
                    object.get("type").and_then(Value::as_str),
                    Some("image" | "file")
                ) && object
                    .get("hash")
                    .and_then(Value::as_str)
                    .is_some_and(|hash| removed.hashes.contains(hash)))
            {
                object.clear();
                *changed = true;
                return Ok(true);
            }
            let keys: Vec<_> = object.keys().cloned().collect();
            for key in keys {
                let child = object.get_mut(&key).ok_or("storage_scan_incomplete")?;
                let deleted_path = matches!(
                    key.as_str(),
                    "originPath"
                        | "origin_path"
                        | "path"
                        | "sourcePath"
                        | "source_path"
                        | "filePath"
                        | "file_path"
                ) && child
                    .as_str()
                    .is_some_and(|path| removed.paths.contains(&normalize(path)));
                if deleted_path || prune_json(child, removed, normalize, nodes, depth + 1, changed)?
                {
                    object.remove(&key);
                    *changed = true;
                }
            }
        }
        _ => {}
    }
    Ok(false)
}
