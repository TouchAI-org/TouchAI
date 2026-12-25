use super::*;
use sqlx::{Column, Sqlite, Transaction};

const SESSIONS: &str = "SELECT s.id, coalesce(s.title,s.session_id) AS name, coalesce(unixepoch(coalesce(s.last_message_at,s.updated_at,s.created_at)),0) AS modified, length(CAST(coalesce(s.title,'') AS BLOB)) + coalesce(content.bytes,0) + coalesce(pending.bytes,0) AS bytes FROM sessions s LEFT JOIN (SELECT m.session_id, sum(length(CAST(coalesce(p.content,'') AS BLOB)) + length(CAST(coalesce(p.data,'') AS BLOB)) + 64) AS bytes FROM messages m LEFT JOIN message_parts p ON p.message_id=m.id GROUP BY m.session_id) content ON content.session_id=s.id LEFT JOIN (SELECT session_id,sum(length(CAST(payload_json AS BLOB))+length(CAST(prompt AS BLOB))) AS bytes FROM session_pending_messages GROUP BY session_id) pending ON pending.session_id=s.id LIMIT 100001";
const TURNS: &str = "SELECT t.id, coalesce(s.title,t.model_name,t.task_id) AS name, coalesce(unixepoch(t.created_at),0) AS modified, length(CAST(t.prompt_snapshot_json AS BLOB)) + length(CAST(coalesce(t.prompt_breakdown_json,'') AS BLOB)) + 256 + coalesce(attempts.bytes,0) AS bytes FROM session_turns t LEFT JOIN sessions s ON s.id=t.session_id LEFT JOIN (SELECT turn_id,sum(length(CAST(checkpoint_json AS BLOB))+length(CAST(delivery_manifest_json AS BLOB))+128) AS bytes FROM session_turn_attempts GROUP BY turn_id) attempts ON attempts.turn_id=t.id LIMIT 100001";

impl StorageRuntime {
    pub(super) async fn database_items(
        &self,
        part: StoragePart,
    ) -> Result<Vec<StorageItem>, String> {
        let (sql, prefix) = match part {
            StoragePart::Sessions => (SESSIONS, "session"),
            StoragePart::Turns => (TURNS, "turn"),
            _ => return Err("storage_invalid_path".into()),
        };
        let rows = sqlx::query(sql)
            .fetch_all(self.database.pool())
            .await
            .map_err(|_| "storage_io_failed")?;
        if rows.len() > MAX_ROWS {
            return Err("storage_scan_incomplete".into());
        }
        rows.into_iter()
            .map(|row| {
                Ok(StorageItem {
                    id: format!(
                        "{prefix}:{}",
                        row.try_get::<i64, _>("id")
                            .map_err(|_| "storage_io_failed")?
                    ),
                    name: row.try_get("name").map_err(|_| "storage_io_failed")?,
                    bytes: row
                        .try_get::<i64, _>("bytes")
                        .map_err(|_| "storage_io_failed")?
                        .max(0) as u64,
                    modified_at: row
                        .try_get::<i64, _>("modified")
                        .map_err(|_| "storage_io_failed")?
                        .max(0) as u64,
                    file_count: 1,
                    unused: false,
                    shared: false,
                })
            })
            .collect()
    }

    pub(super) async fn add_database_scopes(
        &self,
        parts: &mut Vec<StoragePartUsage>,
        pages: &HashMap<String, u64>,
    ) -> Result<(), String> {
        let settings_weights: (i64,i64) = sqlx::query_as("SELECT coalesce(sum(CASE WHEN key NOT IN ('browser_settings','search_settings') AND key NOT GLOB 'computer_use.*' THEN length(key)+length(coalesce(value,''))+1 ELSE 0 END),0),coalesce(sum(CASE WHEN key IN ('browser_settings','search_settings') OR key GLOB 'computer_use.*' THEN length(key)+length(coalesce(value,''))+1 ELSE 0 END),0) FROM settings")
            .fetch_one(self.database.pool()).await.map_err(|_| "storage_io_failed")?;
        let owned = |names: &[&str]| {
            names
                .iter()
                .filter_map(|name| pages.get(*name))
                .sum::<u64>()
        };
        let preferences = owned(&["settings"]) * settings_weights.0 as u64
            / (settings_weights.0 + settings_weights.1).max(1) as u64;
        for (id, bytes) in [
            (
                StoragePart::Preferences,
                preferences + owned(&["touchai_meta"]),
            ),
            (
                StoragePart::Models,
                owned(&[
                    "models",
                    "providers",
                    "llm_metadata",
                    "llm_metadata_aliases",
                    "attachment_remote_refs",
                ]),
            ),
            (
                StoragePart::ToolSettings,
                owned(&["settings"]).saturating_sub(preferences)
                    + owned(&["mcp_tools", "mcp_servers", "built_in_tools"]),
            ),
            (
                StoragePart::ModelUsage,
                owned(&["usage_daily_rollups", "statistics"]),
            ),
            (
                StoragePart::SearchUsage,
                owned(&["quick_search_click_stats"]),
            ),
        ] {
            parts.push(StoragePartUsage {
                id,
                parent: classification::parent(id),
                bytes,
                logical_bytes: bytes,
                shared_bytes: 0,
                unused_bytes: 0,
                reclaimable_bytes: 0,
                file_count: 0,
                unused_file_count: 0,
                older_than_days: HashMap::new(),
            });
        }
        for id in [StoragePart::Sessions, StoragePart::Turns] {
            let source = if id == StoragePart::Sessions {
                SESSIONS
            } else {
                TURNS
            };
            let query = format!("SELECT count(*), coalesce(sum(max(bytes,0)),0), coalesce(sum(CASE WHEN max(modified,0) <= ?1-604800 THEN max(bytes,0) ELSE 0 END),0), coalesce(sum(CASE WHEN max(modified,0) <= ?1-2592000 THEN max(bytes,0) ELSE 0 END),0), coalesce(sum(CASE WHEN max(modified,0) <= ?1-7776000 THEN max(bytes,0) ELSE 0 END),0) FROM ({source})");
            let (count, sum, week, month, quarter): (i64, i64, i64, i64, i64) =
                sqlx::query_as(sqlx::AssertSqlSafe(query.as_str()))
                    .bind(details::modified_at(SystemTime::now()) as i64)
                    .fetch_one(self.database.pool())
                    .await
                    .map_err(|_| "storage_io_failed")?;
            if count > MAX_ROWS as i64 {
                return Err("storage_scan_incomplete".into());
            }
            if let Some(part) = parts.iter_mut().find(|part| part.id == id) {
                part.file_count = count as usize;
                for (days, old) in [(7, week), (30, month), (90, quarter)] {
                    part.older_than_days.insert(
                        days,
                        if sum == 0 {
                            0
                        } else {
                            part.bytes.saturating_mul(old as u64) / sum as u64
                        },
                    );
                }
            }
        }
        Ok(())
    }

    pub(super) async fn selected_database_ids(
        &self,
        selection: &StorageCleanupSelection,
    ) -> Result<HashMap<StoragePart, Vec<i64>>, String> {
        let mut result = HashMap::new();
        for part in [StoragePart::Sessions, StoragePart::Turns] {
            if !selection.items.contains_key(&part)
                && !selection.excluded_items.contains_key(&part)
                && !selection.part_age_ranges.contains_key(&part)
                && !selection.item_periods.contains_key(&part)
            {
                continue;
            }
            let (query, prefix) = if part == StoragePart::Sessions {
                ("SELECT id, coalesce(unixepoch(coalesce(last_message_at,updated_at,created_at)),0) AS modified FROM sessions LIMIT 100001", "session")
            } else {
                ("SELECT id, coalesce(unixepoch(created_at),0) AS modified FROM session_turns LIMIT 100001", "turn")
            };
            let rows: Vec<(i64, i64)> = sqlx::query_as(query)
                .fetch_all(self.database.pool())
                .await
                .map_err(|_| "storage_io_failed")?;
            if rows.len() > MAX_ROWS {
                return Err("storage_scan_incomplete".into());
            }
            let items: Vec<_> = rows
                .into_iter()
                .map(|(id, modified)| (format!("{prefix}:{id}"), modified.max(0) as u64, id))
                .collect();
            if selection.items.contains_key(&part) || selection.excluded_items.contains_key(&part) {
                let available: HashSet<_> = items.iter().map(|(id, _, _)| id).collect();
                for ids in [
                    selection.items.get(&part),
                    selection.excluded_items.get(&part),
                ]
                .into_iter()
                .flatten()
                {
                    if ids.iter().any(|id| !available.contains(id)) {
                        return Err("storage_invalid_path".into());
                    }
                }
            }
            let selected: Option<HashSet<_>> =
                selection.items.get(&part).map(|ids| ids.iter().collect());
            let excluded: Option<HashSet<_>> = selection
                .excluded_items
                .get(&part)
                .map(|ids| ids.iter().collect());
            let now = SystemTime::now();
            let ids = items
                .into_iter()
                .filter(|(id, modified, _)| {
                    (match (selected.as_ref(), selection.item_periods.get(&part)) {
                        (None, None) => true,
                        (items, periods) => {
                            items.is_some_and(|ids| ids.contains(id))
                                || periods.is_some_and(|periods| {
                                    periods.iter().any(|period| period.contains(*modified))
                                })
                        }
                    }) && excluded.as_ref().is_none_or(|ids| !ids.contains(id))
                        && selection.part_age_ranges.get(&part).is_none_or(|ranges| {
                            ranges.contains(&classification::age_range(
                                SystemTime::UNIX_EPOCH + Duration::from_secs(*modified),
                                now,
                            ))
                        })
                })
                .map(|(_, _, id)| id)
                .collect();
            result.insert(part, ids);
        }
        Ok(result)
    }

    pub(super) async fn clear_database_scopes(
        &self,
        transaction: &mut Transaction<'_, Sqlite>,
        parts: &[StoragePart],
        ids: &HashMap<StoragePart, Vec<i64>>,
    ) -> Result<(), String> {
        if parts.iter().any(|part| classification::is_settings(*part)) {
            return Err("storage_settings_protected".into());
        }
        let selected = |part| {
            parts
                .iter()
                .any(|selected| classification::includes(*selected, part))
        };
        let rollup = self.database.storage_artifact("rollup.sql")?;
        sqlx::raw_sql(sqlx::AssertSqlSafe(rollup.as_str()))
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        for (part, artifact) in [
            (StoragePart::Turns, "clear_turns.sql"),
            (StoragePart::Sessions, "clear_sessions.sql"),
        ] {
            if !selected(part) {
                continue;
            }
            if let Some(ids) = ids.get(&part) {
                self.clear_database_items(transaction, part, ids).await?;
            } else {
                sqlx::raw_sql(sqlx::AssertSqlSafe(
                    self.database.storage_artifact(artifact)?,
                ))
                .execute(&mut **transaction)
                .await
                .map_err(|_| "storage_io_failed")?;
            }
        }
        if selected(StoragePart::ModelUsage) {
            self.rebase_usage(transaction, Vec::new()).await?;
        }
        if selected(StoragePart::SearchUsage) {
            sqlx::query("DELETE FROM quick_search_click_stats")
                .execute(&mut **transaction)
                .await
                .map_err(|_| "storage_io_failed")?;
        }
        Ok(())
    }

    async fn clear_database_items(
        &self,
        transaction: &mut Transaction<'_, Sqlite>,
        part: StoragePart,
        ids: &[i64],
    ) -> Result<(), String> {
        let values = serde_json::to_string(ids).map_err(|_| "storage_io_failed")?;
        if part == StoragePart::Sessions {
            for sql in [
                "UPDATE session_turn_attempts SET checkpoint_json='{}',delivery_manifest_json='{}',error_message=NULL WHERE turn_id IN (SELECT id FROM session_turns WHERE session_id IN (SELECT value FROM json_each(?)))",
                "UPDATE session_turns SET prompt_snapshot_json='{}',error_message=NULL,prompt_message_id=NULL,response_message_id=NULL,session_id=NULL WHERE session_id IN (SELECT value FROM json_each(?))",
                "DELETE FROM sessions WHERE id IN (SELECT value FROM json_each(?))",
            ] { sqlx::query(sql).bind(&values).execute(&mut **transaction).await.map_err(|_| "storage_io_failed")?; }
        } else {
            let totals = read_usage(transaction).await?;
            for sql in [
                "DELETE FROM message_parts WHERE type='llm_call' AND message_id IN (SELECT response_message_id FROM session_turns WHERE id IN (SELECT value FROM json_each(?)))",
                "UPDATE sessions SET status_badge_dismissed_turn_id=NULL WHERE status_badge_dismissed_turn_id IN (SELECT value FROM json_each(?))",
                "DELETE FROM session_turns WHERE id IN (SELECT value FROM json_each(?))",
            ] { sqlx::query(sql).bind(&values).execute(&mut **transaction).await.map_err(|_| "storage_io_failed")?; }
            self.rebase_usage(transaction, totals).await?;
        }
        Ok(())
    }

    async fn rebase_usage(
        &self,
        transaction: &mut Transaction<'_, Sqlite>,
        totals: Vec<Value>,
    ) -> Result<(), String> {
        sqlx::query("DELETE FROM statistics WHERE key='usage_rollup_baseline'")
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        sqlx::query("DELETE FROM usage_daily_rollups")
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        let rollup = self.database.storage_artifact("rollup.sql")?;
        sqlx::raw_sql(sqlx::AssertSqlSafe(rollup.as_str()))
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        let live = read_usage(transaction).await?;
        let key = |value: &Value| {
            (
                value["day"].to_string(),
                value["model_name"].to_string(),
                value["provider_name"].to_string(),
            )
        };
        let mut baseline: HashMap<_, _> = totals
            .into_iter()
            .map(|value| (key(&value), value))
            .collect();
        for value in live {
            let entry = baseline.entry(key(&value)).or_insert_with(|| {
                let mut entry = value.clone();
                for (_, metric) in entry.as_object_mut().expect("usage row") {
                    if metric.is_number() {
                        *metric = Value::from(0);
                    }
                }
                entry
            });
            for (name, metric) in value.as_object().ok_or("storage_io_failed")? {
                if let Some(amount) = metric.as_i64() {
                    entry[name] = Value::from(
                        entry[name]
                            .as_i64()
                            .unwrap_or_default()
                            .saturating_sub(amount),
                    );
                }
            }
        }
        let baseline: Vec<_> = baseline.into_values().collect();
        sqlx::query("INSERT INTO statistics(key,value) VALUES('usage_rollup_baseline',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
            .bind(serde_json::to_string(&baseline).map_err(|_| "storage_io_failed")?).execute(&mut **transaction).await.map_err(|_| "storage_io_failed")?;
        sqlx::query("DELETE FROM usage_daily_rollups")
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        sqlx::raw_sql(sqlx::AssertSqlSafe(rollup.as_str()))
            .execute(&mut **transaction)
            .await
            .map_err(|_| "storage_io_failed")?;
        Ok(())
    }
}

async fn read_usage(transaction: &mut Transaction<'_, Sqlite>) -> Result<Vec<Value>, String> {
    let rows = sqlx::query("SELECT * FROM usage_daily_rollups LIMIT 100001")
        .fetch_all(&mut **transaction)
        .await
        .map_err(|_| "storage_io_failed")?;
    if rows.len() > MAX_ROWS {
        return Err("storage_scan_incomplete".into());
    }
    rows.into_iter()
        .map(|row| {
            let mut value = serde_json::Map::new();
            for column in row.columns() {
                let name = column.name();
                if matches!(name, "day" | "model_name" | "provider_name") {
                    value.insert(
                        name.into(),
                        Value::from(
                            row.try_get::<String, _>(name)
                                .map_err(|_| "storage_io_failed")?,
                        ),
                    );
                } else if name != "updated_at" {
                    value.insert(
                        name.into(),
                        Value::from(
                            row.try_get::<i64, _>(name)
                                .map_err(|_| "storage_io_failed")?,
                        ),
                    );
                }
            }
            Ok(Value::Object(value))
        })
        .collect()
}
