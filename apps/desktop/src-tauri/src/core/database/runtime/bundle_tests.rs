// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::{fs, io::Read, path::PathBuf};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

use super::super::DatabaseRuntime;
use crate::core::{
    analytics::ANALYTICS_STATE_SETTING,
    database::protocol::types::{DatabaseImportMode, DatabaseImportRequest},
};

const SAVED_BYTES: &[u8] = b"small immutable image fixture";

#[tokio::test]
async fn user_given_an_existing_backup_when_cancelling_compression_then_preserves_the_archive_and_source(
) {
    use crate::core::storage::operation::{OperationKind, OperationRuntime};
    let source = Installation::new().await;
    seed_history(&source).await;
    let archive = source.root.path().join("cancel-export.zip");
    fs::write(&archive, b"previous backup").unwrap();
    let operations = OperationRuntime::default();
    let control = operations.clone();
    operations
        .observe(move |status| {
            if status.phase == "compressing" && status.state == "running" {
                control.cancel(&status.id).unwrap();
            }
        })
        .unwrap();
    let result = operations
        .run(
            Some("cancel-export".into()),
            OperationKind::Export,
            source.runtime.export_full_backup(&archive, &source.cache),
            |_| false,
        )
        .await;
    assert_eq!(result.unwrap_err(), "storage_operation_cancelled");
    assert_eq!(fs::read(&archive).unwrap(), b"previous backup");
    assert_eq!(
        fs::read(attachment_path(&source.cache)).unwrap(),
        SAVED_BYTES
    );
    assert_eq!(operations.status().unwrap().unwrap().state, "cancelled");
    source.close().await;
}

#[tokio::test]
async fn user_given_a_valid_backup_when_cancelling_extraction_then_preserves_local_content_and_can_import_afterward(
) {
    use crate::core::storage::operation::{OperationKind, OperationRuntime};
    let source = Installation::new().await;
    seed_history(&source).await;
    let target = Installation::new().await;
    sqlx::query("INSERT INTO settings(key,value) VALUES('local-only','keep')")
        .execute(target.runtime.pool())
        .await
        .unwrap();
    let archive = source.root.path().join("cancel-import.zip");
    source
        .runtime
        .export_full_backup(&archive, &source.cache)
        .await
        .unwrap();
    let operations = OperationRuntime::default();
    let control = operations.clone();
    operations
        .observe(move |status| {
            if status.phase == "extracting" && status.state == "running" {
                control.cancel(&status.id).unwrap();
            }
        })
        .unwrap();
    let request = || DatabaseImportRequest {
        source_path: archive.to_string_lossy().into_owned(),
        mode: DatabaseImportMode::Full,
    };
    let result = operations
        .run(
            Some("cancel-import".into()),
            OperationKind::Import,
            target.runtime.import_full_backup(request(), &target.cache),
            |_| true,
        )
        .await;
    assert_eq!(result.unwrap_err(), "storage_operation_cancelled");
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key='local-only'")
            .fetch_one(target.runtime.pool())
            .await
            .unwrap(),
        "keep"
    );
    assert!(!attachment_path(&target.cache).exists());
    target
        .runtime
        .import_full_backup(request(), &target.cache)
        .await
        .unwrap();
    assert_eq!(
        fs::read(attachment_path(&target.cache)).unwrap(),
        SAVED_BYTES
    );
    target.close().await;
    source.close().await;
}

fn selected_scope(keys: &[&str]) -> DatabaseImportMode {
    let mut selection = json!({
        "preferences": false, "models": false, "tools": false,
        "mcp": false, "browser": false, "webSearch": false, "computerUse": false,
        "conversations": false, "searchHistory": false
    });
    for key in keys {
        selection[key] = json!(true);
    }
    serde_json::from_value(json!({"selected": selection})).unwrap()
}

#[tokio::test]
async fn user_given_only_queued_images_when_backing_up_and_restoring_then_keeps_order_text_and_readable_attachments_in_conversation_scopes(
) {
    let source = Installation::new().await;
    let original = source.cache.join("clipboard/29.png");
    let editor_doc = json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{"type": "text", "text": original.to_string_lossy()}]
        }]
    });
    let cached = attachment_path(&source.cache);
    fs::create_dir_all(original.parent().unwrap()).unwrap();
    fs::create_dir_all(cached.parent().unwrap()).unwrap();
    fs::write(&original, SAVED_BYTES).unwrap();
    fs::write(&cached, SAVED_BYTES).unwrap();
    sqlx::raw_sql("INSERT INTO providers(id,name,driver,api_endpoint,logo,api_key) VALUES(901,'Queue provider','openai','https://fixture.invalid','','queue-secret'); INSERT INTO sessions(id,session_id,title,model) VALUES(901,'queue-only','Queue','queue-model');")
        .execute(source.runtime.pool()).await.unwrap();
    sqlx::query("INSERT INTO attachments(hash,type,original_name,origin_path,size) VALUES(?,'image','queue.png','/unmanaged/original.png',?)")
        .bind(content_hash(SAVED_BYTES)).bind(SAVED_BYTES.len() as i64).execute(source.runtime.pool()).await.unwrap();
    for position in 0..12 {
        sqlx::query("INSERT INTO session_pending_messages(id,session_id,position,prompt,model_id,provider_id,payload_json) VALUES(?,901,?,?,'queue-model',901,?)")
            .bind(format!("queue-{position}"))
            .bind(position)
            .bind(original.to_string_lossy().as_ref())
            .bind(json!({"attachments":[{"hash":content_hash(SAVED_BYTES),"type":"image","name":"queue.png","originPath":original}],"editorDoc":editor_doc}).to_string())
            .execute(source.runtime.pool()).await.unwrap();
    }
    for mode in [
        DatabaseImportMode::Full,
        DatabaseImportMode::ChatOnly,
        selected_scope(&["conversations"]),
        DatabaseImportMode::SettingsOnly,
    ] {
        let target = Installation::new().await;
        let archive = target.root.path().join("queued.zip");
        source
            .runtime
            .export_scoped_backup(&archive, &source.cache, mode)
            .await
            .expect("export queue");
        for _ in 0..2 {
            target
                .runtime
                .import_full_backup(
                    DatabaseImportRequest {
                        source_path: archive.to_str().unwrap().into(),
                        mode,
                    },
                    &target.cache,
                )
                .await
                .expect("restore queue");
        }
        let rows: Vec<(i64, String, String, String)> = sqlx::query_as("SELECT pending.position,pending.prompt,pending.payload_json,provider.name FROM session_pending_messages pending JOIN providers provider ON provider.id=pending.provider_id ORDER BY pending.position")
            .fetch_all(target.runtime.pool()).await.unwrap();
        if mode == DatabaseImportMode::SettingsOnly {
            assert!(rows.is_empty());
            assert!(!attachment_path(&target.cache).exists());
        } else {
            assert_eq!(rows.len(), 12);
            assert_eq!(
                fs::read(attachment_path(&target.cache)).expect("restored queued bytes"),
                SAVED_BYTES
            );
            for (index, (position, prompt, payload, provider)) in rows.into_iter().enumerate() {
                assert_eq!(position, index as i64);
                assert_eq!(prompt, original.to_string_lossy());
                assert_eq!(provider, "Queue provider");
                let payload: Value = serde_json::from_str(&payload).unwrap();
                assert_eq!(payload["editorDoc"], editor_doc);
                let restored =
                    PathBuf::from(payload["attachments"][0]["originPath"].as_str().unwrap());
                assert!(restored.starts_with(fs::canonicalize(&target.cache).unwrap()));
                assert_eq!(
                    fs::read(restored).expect("restored queued original"),
                    SAVED_BYTES
                );
            }
        }
        target.close().await;
    }
    source.close().await;
}

#[tokio::test]
async fn user_given_all_content_when_exporting_individual_leaves_then_only_selected_content_is_restored(
) {
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    sqlx::raw_sql(
        "UPDATE providers SET api_key='private-provider-credential' WHERE name='Backup fixture provider';
         INSERT INTO mcp_servers (name,transport_type,env) VALUES ('Private tool','stdio','private-tool-credential');
         UPDATE built_in_tools SET config_json=(SELECT json_object('chain',json_array(json_object('providerId',id,'modelId','backup-fixture'))) FROM providers WHERE name='Backup fixture provider') WHERE tool_id='upgrade_model';
         INSERT INTO quick_search_click_stats (query_norm,path_norm,click_count) VALUES ('private-search','fixture/path',3);
         UPDATE built_in_tools SET config_json='private-builtin-config' WHERE tool_id='bash';
         UPDATE built_in_tools SET enabled=0 WHERE tool_id IN ('browser','web_search');
         UPDATE built_in_tools SET enabled=1 WHERE tool_id='computer_use';
         INSERT INTO settings (key,value) VALUES ('search_settings','private-search-credential'),
             ('browser_settings','private-browser-config'), ('computer_use.settings','private-computer-config');",
    ).execute(source.runtime.pool()).await.unwrap();
    for keys in [
        vec!["preferences"],
        vec!["models"],
        vec!["tools"],
        vec!["mcp"],
        vec!["browser"],
        vec!["webSearch"],
        vec!["computerUse"],
        vec!["conversations"],
        vec!["searchHistory"],
        vec!["models", "conversations"],
        vec!["tools", "conversations"],
        vec!["mcp", "conversations"],
        vec!["browser", "webSearch"],
        vec!["preferences", "searchHistory"],
    ] {
        let mode = selected_scope(&keys);
        let destination = Installation::new().await;
        let path = destination.root.path().join("selected.zip");
        source
            .runtime
            .export_scoped_backup(&path, &source.cache, mode)
            .await
            .unwrap();
        assert_eq!(
            DatabaseRuntime::backup_scope(path.clone()).await.unwrap(),
            mode
        );
        let manifest = archive_manifest(&path);
        assert_eq!(manifest["version"], 4);
        assert_eq!(
            manifest["files"].as_array().unwrap().is_empty(),
            !keys.contains(&"conversations")
        );
        let snapshot_name = format!("blobs/{}", manifest["database"].as_str().unwrap());
        let snapshot = archive_entries(&path)
            .into_iter()
            .find(|entry| entry.name == snapshot_name)
            .unwrap();
        let bytes = String::from_utf8_lossy(&snapshot.bytes);
        for (key, marker) in [
            ("models", "private-provider-credential"),
            ("tools", "private-builtin-config"),
            ("mcp", "private-tool-credential"),
            ("webSearch", "private-search-credential"),
            ("browser", "private-browser-config"),
            ("computerUse", "private-computer-config"),
            ("conversations", "backup-fixture-task"),
            ("searchHistory", "fixture/path"),
        ] {
            assert_eq!(
                bytes.contains(marker),
                keys.contains(&key),
                "{keys:?}: {marker}"
            );
        }
        sqlx::raw_sql(
            "INSERT INTO settings (key,value) VALUES ('keep','local');
             INSERT INTO providers (name,driver,api_endpoint,logo,api_key) VALUES ('Local','openai','https://local.invalid','','local-secret');
             INSERT INTO sessions (session_id,title,model) VALUES ('local-chat','Local','local');",
        ).execute(destination.runtime.pool()).await.unwrap();
        for _ in 0..2 {
            destination
                .runtime
                .import_full_backup(
                    DatabaseImportRequest {
                        source_path: path.to_str().unwrap().into(),
                        mode,
                    },
                    &destination.cache,
                )
                .await
                .unwrap();
            if keys.contains(&"conversations") {
                for sql in [TURN_USAGE, ATTEMPT_USAGE, DAILY_USAGE] {
                    assert_eq!(
                        usage_json(&destination, sql).await,
                        usage_json(&source, sql).await
                    );
                }
            }
        }
        assert_eq!(
            setting(&destination).await,
            if keys.contains(&"preferences") {
                "backup"
            } else {
                "local"
            }
        );
        for (key, sql) in [
            (
                "models",
                "SELECT count(*) FROM providers WHERE api_key='private-provider-credential'",
            ),
            (
                "mcp",
                "SELECT count(*) FROM mcp_servers WHERE env='private-tool-credential'",
            ),
            (
                "tools",
                "SELECT count(*) FROM built_in_tools WHERE config_json='private-builtin-config'",
            ),
            (
                "browser",
                "SELECT count(*) FROM settings WHERE key='browser_settings' AND value='private-browser-config'",
            ),
            (
                "webSearch",
                "SELECT count(*) FROM settings WHERE key='search_settings' AND value='private-search-credential'",
            ),
            (
                "computerUse",
                "SELECT count(*) FROM settings WHERE key='computer_use.settings' AND value='private-computer-config'",
            ),
            (
                "conversations",
                "SELECT count(*) FROM session_turns WHERE task_id='backup-fixture-task'",
            ),
            (
                "searchHistory",
                "SELECT count(*) FROM quick_search_click_stats WHERE query_norm='private-search'",
            ),
        ] {
            let count: i64 = sqlx::query_scalar(sql)
                .fetch_one(destination.runtime.pool())
                .await
                .unwrap();
            assert_eq!(count, i64::from(keys.contains(&key)), "{keys:?}: {key}");
        }
        for (key, tool_id, default_enabled) in [
            ("browser", "browser", true),
            ("webSearch", "web_search", true),
            ("computerUse", "computer_use", false),
        ] {
            let enabled: bool =
                sqlx::query_scalar("SELECT enabled FROM built_in_tools WHERE tool_id=?")
                    .bind(tool_id)
                    .fetch_one(destination.runtime.pool())
                    .await
                    .unwrap();
            assert_eq!(
                enabled,
                default_enabled != keys.contains(&key),
                "{keys:?}: {key}"
            );
        }
        assert_eq!(
            attachment_path(&destination.cache).exists(),
            keys.contains(&"conversations")
        );
        let local_secret: String =
            sqlx::query_scalar("SELECT api_key FROM providers WHERE name='Local'")
                .fetch_one(destination.runtime.pool())
                .await
                .unwrap();
        assert_eq!(local_secret, "local-secret");
        if keys.contains(&"tools") {
            let chain_provider: String = sqlx::query_scalar(
                "SELECT name FROM providers WHERE id=(SELECT json_extract(config_json,'$.chain[0].providerId') FROM built_in_tools WHERE tool_id='upgrade_model')"
            ).fetch_one(destination.runtime.pool()).await.unwrap();
            assert_eq!(chain_provider, "Backup fixture provider");
        }
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(destination.runtime.pool())
            .await
            .unwrap()
            .is_empty());
        destination.close().await;
    }
    assert_eq!(setting(&source).await, "backup");
    source.close().await;
}

#[tokio::test]
async fn user_given_a_legacy_combined_tools_archive_when_restoring_browser_then_other_tools_stay_local(
) {
    let source = Installation::new().await;
    sqlx::raw_sql(
        "INSERT INTO settings (key,value) VALUES ('browser_settings','restored-browser'), ('search_settings','restored-search');
         INSERT INTO mcp_servers (name,transport_type,env) VALUES ('Fixture','stdio','private-mcp-secret');"
    ).execute(source.runtime.pool()).await.unwrap();
    let archive = source.root.path().join("legacy-tools.zip");
    source
        .runtime
        .export_scoped_backup(
            &archive,
            &source.cache,
            selected_scope(&["tools", "mcp", "browser", "webSearch", "computerUse"]),
        )
        .await
        .unwrap();
    let mut entries = archive_entries(&archive);
    let manifest_entry = entries
        .iter_mut()
        .find(|entry| entry.name == "manifest.json")
        .unwrap();
    let mut manifest: Value = serde_json::from_slice(&manifest_entry.bytes).unwrap();
    manifest["version"] = json!(3);
    manifest["scope"] = json!({"selected": {
        "preferences": false, "models": false, "tools": true,
        "conversations": false, "searchHistory": false
    }});
    manifest_entry.bytes = serde_json::to_vec(&manifest).unwrap();
    write_entries(&archive, entries);
    assert_eq!(
        DatabaseRuntime::backup_scope(archive.clone())
            .await
            .unwrap(),
        selected_scope(&["tools", "mcp", "browser", "webSearch", "computerUse"])
    );
    let target = Installation::new().await;
    sqlx::raw_sql(
        "INSERT INTO settings (key,value) VALUES ('browser_settings','local-browser'), ('search_settings','local-search');
         INSERT INTO mcp_servers (name,transport_type,env) VALUES ('Fixture','stdio','local-mcp-secret');"
    ).execute(target.runtime.pool()).await.unwrap();
    target
        .runtime
        .import_full_backup(
            DatabaseImportRequest {
                source_path: archive.to_str().unwrap().into(),
                mode: selected_scope(&["browser"]),
            },
            &target.cache,
        )
        .await
        .unwrap();
    let values: Vec<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key IN ('browser_settings','search_settings') ORDER BY key")
        .fetch_all(target.runtime.pool()).await.unwrap();
    assert_eq!(values, ["restored-browser", "local-search"]);
    let credential: String = sqlx::query_scalar("SELECT env FROM mcp_servers WHERE name='Fixture'")
        .fetch_one(target.runtime.pool())
        .await
        .unwrap();
    assert_eq!(credential, "local-mcp-secret");
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_settings_and_history_when_exporting_one_scope_then_only_selected_content_travels(
) {
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    sqlx::query(
        "UPDATE providers SET api_key='fixture-private-key' WHERE name='Backup fixture provider'",
    )
    .execute(source.runtime.pool())
    .await
    .unwrap();
    for mode in [
        DatabaseImportMode::SettingsOnly,
        DatabaseImportMode::ChatOnly,
    ] {
        let settings_only = mode == DatabaseImportMode::SettingsOnly;
        let destination = Installation::new().await;
        let path = destination.root.path().join("selection.zip");
        source
            .runtime
            .export_scoped_backup(&path, &source.cache, mode)
            .await
            .unwrap();
        assert_eq!(
            DatabaseRuntime::backup_scope(path.clone()).await.unwrap(),
            mode
        );
        let manifest = archive_manifest(&path);
        assert_eq!(
            manifest["files"].as_array().unwrap().is_empty(),
            settings_only
        );
        let entry_name = format!("blobs/{}", manifest["database"].as_str().unwrap());
        let snapshot = archive_entries(&path)
            .into_iter()
            .find(|entry| entry.name == entry_name)
            .unwrap();
        let bytes = String::from_utf8_lossy(&snapshot.bytes);
        assert_eq!(bytes.contains("fixture-private-key"), settings_only);
        assert_eq!(bytes.contains("backup-fixture-task"), !settings_only);
        sqlx::raw_sql("INSERT INTO settings (key,value) VALUES ('keep','local'); INSERT INTO sessions (session_id,title,model) VALUES ('local-chat','Local','local');")
            .execute(destination.runtime.pool()).await.unwrap();
        let request = |mode| DatabaseImportRequest {
            source_path: path.to_str().unwrap().into(),
            mode,
        };
        let wrong = if settings_only {
            DatabaseImportMode::ChatOnly
        } else {
            DatabaseImportMode::SettingsOnly
        };
        assert!(destination
            .runtime
            .import_full_backup(request(wrong), &destination.cache)
            .await
            .is_err());
        destination
            .runtime
            .import_full_backup(request(mode), &destination.cache)
            .await
            .unwrap();
        let setting: String = sqlx::query_scalar("SELECT value FROM settings WHERE key='keep'")
            .fetch_one(destination.runtime.pool())
            .await
            .unwrap();
        assert_eq!(setting, if settings_only { "backup" } else { "local" });
        let turns: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM session_turns WHERE task_id='backup-fixture-task'",
        )
        .fetch_one(destination.runtime.pool())
        .await
        .unwrap();
        assert_eq!(turns, i64::from(!settings_only));
        assert_eq!(attachment_path(&destination.cache).exists(), !settings_only);
        let local: i64 =
            sqlx::query_scalar("SELECT count(*) FROM sessions WHERE session_id='local-chat'")
                .fetch_one(destination.runtime.pool())
                .await
                .unwrap();
        assert_eq!(local, 1);
        destination.close().await;
    }
    source.close().await;
}

#[tokio::test]
async fn user_given_current_and_legacy_backups_when_restoring_a_subset_then_only_selected_content_changes(
) {
    let source = Installation::new().await;
    seed_history(&source).await;
    sqlx::query("INSERT INTO quick_search_click_stats (query_norm,path_norm,click_count) VALUES ('private-search','fixture/path',3)")
        .execute(source.runtime.pool()).await.unwrap();
    for (scope, selected) in [
        (DatabaseImportMode::Full, selected_scope(&["preferences"])),
        (
            DatabaseImportMode::SettingsOnly,
            selected_scope(&["preferences"]),
        ),
        (
            DatabaseImportMode::ChatOnly,
            selected_scope(&["searchHistory"]),
        ),
        (
            selected_scope(&["preferences", "searchHistory"]),
            selected_scope(&["searchHistory"]),
        ),
    ] {
        let target = Installation::new().await;
        let archive = target.root.path().join("subset.zip");
        source
            .runtime
            .export_scoped_backup(&archive, &source.cache, scope)
            .await
            .unwrap();
        sqlx::query("INSERT INTO settings (key,value) VALUES ('keep','local')")
            .execute(target.runtime.pool())
            .await
            .unwrap();
        target
            .runtime
            .import_full_backup(
                DatabaseImportRequest {
                    source_path: archive.to_str().unwrap().into(),
                    mode: selected,
                },
                &target.cache,
            )
            .await
            .unwrap();
        assert_eq!(
            setting(&target).await,
            if selected.selection().preferences {
                "backup"
            } else {
                "local"
            }
        );
        let history: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
            .fetch_one(target.runtime.pool())
            .await
            .unwrap();
        assert_eq!(history, 0);
        let searches: i64 = sqlx::query_scalar("SELECT count(*) FROM quick_search_click_stats")
            .fetch_one(target.runtime.pool())
            .await
            .unwrap();
        assert_eq!(searches, i64::from(selected.selection().search_history));
        assert!(cache_contents(&target.cache).is_empty());
        for unavailable in [
            Some(selected_scope(&[])),
            (scope != DatabaseImportMode::Full).then_some(DatabaseImportMode::Full),
        ]
        .into_iter()
        .flatten()
        {
            let before = setting(&target).await;
            assert_eq!(
                target
                    .runtime
                    .import_full_backup(
                        DatabaseImportRequest {
                            source_path: archive.to_str().unwrap().into(),
                            mode: unavailable,
                        },
                        &target.cache
                    )
                    .await
                    .unwrap_err(),
                "database_backup_scope_unavailable"
            );
            assert_eq!(setting(&target).await, before);
            assert!(cache_contents(&target.cache).is_empty());
        }
        target.close().await;
    }
    let legacy = source.root.path().join("legacy.db");
    source
        .runtime
        .export_backup(legacy.to_str().unwrap())
        .await
        .unwrap();
    let target = Installation::new().await;
    target
        .runtime
        .import_backup(DatabaseImportRequest {
            source_path: legacy.to_str().unwrap().into(),
            mode: selected_scope(&["preferences"]),
        })
        .await
        .unwrap();
    assert_eq!(setting(&target).await, "backup");
    let history: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(target.runtime.pool())
        .await
        .unwrap();
    assert_eq!(history, 0);
    target.close().await;
    let empty = source.root.path().join("empty.zip");
    assert_eq!(
        source
            .runtime
            .export_scoped_backup(&empty, &source.cache, selected_scope(&[]))
            .await
            .unwrap_err(),
        "database_backup_scope_unavailable"
    );
    assert!(!empty.exists());
    source.close().await;
}

fn private_directory() -> tempfile::TempDir {
    #[cfg(unix)]
    let parent = fs::canonicalize(std::env::temp_dir()).expect("physical temporary root");
    #[cfg(not(unix))]
    let parent = std::env::temp_dir();
    tempfile::tempdir_in(parent).expect("private fixture directory")
}

struct Installation {
    root: tempfile::TempDir,
    runtime: DatabaseRuntime,
    cache: PathBuf,
}

impl Installation {
    async fn new() -> Self {
        let root = private_directory();
        let runtime = DatabaseRuntime::initialize_for_tests(&root.path().join("data"))
            .await
            .expect("synthetic database");
        let cache = root.path().join("cache");
        fs::create_dir(&cache).expect("private cache");
        Self {
            root,
            runtime,
            cache,
        }
    }

    async fn close(self) {
        self.runtime.pool().close().await;
        for (relative, _) in cache_contents(&self.cache) {
            let path = self.cache.join(relative);
            let metadata = fs::metadata(&path).expect("private fixture metadata");
            if metadata.permissions().readonly() {
                let mut permissions = metadata.permissions();
                permissions.set_readonly(false);
                fs::set_permissions(path, permissions).expect("test-only writable cleanup");
            }
        }
        self.root
            .close()
            .expect("closed SQLite handles permit cleanup");
    }
}

fn content_hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn physical_path(path: &std::path::Path) -> String {
    fs::canonicalize(path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

fn attachment_path(cache: &std::path::Path) -> PathBuf {
    let hash = content_hash(SAVED_BYTES);
    cache.join("attachments/images").join(&hash[..3]).join(hash)
}

async fn seed_history(installation: &Installation) {
    let pool = installation.runtime.pool();
    let first = installation.cache.join("clipboard/17.png");
    let second = installation.cache.join("clipboard/18.png");
    fs::create_dir(installation.cache.join("clipboard")).expect("clipboard directory");
    fs::write(&first, SAVED_BYTES).expect("first retained original");
    fs::write(&second, SAVED_BYTES).expect("second retained original");
    fs::write(
        installation.cache.join("clipboard/unused.png"),
        b"not referenced",
    )
    .expect("unused clipboard image");
    let attachment = attachment_path(&installation.cache);
    fs::create_dir_all(attachment.parent().expect("attachment directory"))
        .expect("managed attachment directory");
    fs::write(&attachment, SAVED_BYTES).expect("managed attachment");

    let attachment_id: i64 = sqlx::query_scalar(
        "INSERT INTO attachments (hash, type, original_name, origin_path, mime_type, size)
         VALUES (?, 'image', 'fixture.png', ?, 'image/png', ?) RETURNING id",
    )
    .bind(content_hash(SAVED_BYTES))
    .bind(first.to_str().expect("fixture path"))
    .bind(SAVED_BYTES.len() as i64)
    .fetch_one(pool)
    .await
    .expect("attachment row");
    let mut first_message = 0;
    let mut first_session = 0;
    for (session_key, origin) in [("backup-first", &first), ("backup-second", &second)] {
        let session: i64 = sqlx::query_scalar(
            "INSERT INTO sessions (session_id, title, model) VALUES (?, 'Saved history', 'fixture') RETURNING id",
        )
        .bind(session_key)
        .fetch_one(pool)
        .await
        .expect("session");
        let message: i64 = sqlx::query_scalar(
            "INSERT INTO messages (session_id, role) VALUES (?, 'user') RETURNING id",
        )
        .bind(session)
        .fetch_one(pool)
        .await
        .expect("message");
        sqlx::query(
            "INSERT INTO message_parts (message_id, type, content, data, sort_order)
             VALUES (?, 'attachment', '', ?, 0)",
        )
        .bind(message)
        .bind(json!({"attachmentId": attachment_id, "originPath": origin}).to_string())
        .execute(pool)
        .await
        .expect("attachment part");
        if first_message == 0 {
            first_message = message;
            first_session = session;
        }
    }

    let provider: i64 = sqlx::query_scalar(
        "INSERT INTO providers (name, driver, api_endpoint, logo)
         VALUES ('Backup fixture provider', 'openai', 'https://fixture.invalid', '') RETURNING id",
    )
    .fetch_one(pool)
    .await
    .expect("provider");
    let model: i64 = sqlx::query_scalar(
        "INSERT INTO models (provider_id, name, model_id) VALUES (?, 'Fixture', 'backup-fixture') RETURNING id",
    )
    .bind(provider)
    .fetch_one(pool)
    .await
    .expect("model");
    let external = installation.root.path().join("external-source.txt");
    sqlx::query(
        "INSERT INTO session_turns (session_id, model_id, model_name, provider_name, task_id, prompt_snapshot_json, prompt_message_id)
         VALUES (?, ?, 'Fixture', 'Backup fixture provider', 'backup-fixture-task', ?, ?)",
    )
    .bind(first_session)
    .bind(model)
    .bind(json!({
        "attachments": [
            {"attachmentId": attachment_id, "originPath": first, "hash": content_hash(SAVED_BYTES)},
            {"originPath": external}
        ],
        "inputSnapshot": {"editorDoc": {"attrs": {"origin_path": second}}},
        "userPrompt": format!("{} is mentioned in prose", first.display())
    }).to_string())
    .bind(first_message)
    .execute(pool)
    .await
    .expect("prompt snapshot");
    sqlx::query("INSERT INTO settings (key, value) VALUES ('keep', 'backup')")
        .execute(pool)
        .await
        .expect("backup setting");
}

struct ArchiveEntry {
    name: String,
    bytes: Vec<u8>,
    options: SimpleFileOptions,
}

fn archive_entries(path: &std::path::Path) -> Vec<ArchiveEntry> {
    let mut archive =
        ZipArchive::new(fs::File::open(path).expect("archive file")).expect("fixture archive");
    (0..archive.len())
        .map(|index| {
            let mut entry = archive.by_index(index).expect("archive entry");
            let name = entry.name().expect("entry name").into_owned();
            let options = entry.options();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).expect("small entry bytes");
            ArchiveEntry {
                name,
                bytes,
                options,
            }
        })
        .collect()
}

fn archive_manifest(path: &std::path::Path) -> Value {
    let entries = archive_entries(path);
    serde_json::from_slice(
        &entries
            .iter()
            .find(|entry| entry.name == "manifest.json")
            .expect("manifest")
            .bytes,
    )
    .expect("manifest JSON")
}

fn write_entries(path: &std::path::Path, entries: Vec<ArchiveEntry>) {
    use std::io::Write;
    let mut archive = ZipWriter::new(fs::File::create(path).expect("private archive"));
    for entry in entries {
        archive
            .start_file(&entry.name, entry.options)
            .expect("entry header");
        archive.write_all(&entry.bytes).expect("entry payload");
    }
    drop(archive.finish().expect("complete archive"));
}

fn cache_contents(root: &std::path::Path) -> Vec<(PathBuf, Vec<u8>)> {
    fn visit(
        root: &std::path::Path,
        directory: &std::path::Path,
        files: &mut Vec<(PathBuf, Vec<u8>)>,
    ) {
        for entry in fs::read_dir(directory).expect("private directory") {
            let path = entry.expect("entry").path();
            if path.is_dir() {
                visit(root, &path, files);
            } else {
                files.push((
                    path.strip_prefix(root)
                        .expect("relative path")
                        .to_path_buf(),
                    fs::read(path).expect("private bytes"),
                ));
            }
        }
    }
    let mut files = Vec::new();
    visit(root, root, &mut files);
    files.sort_by(|left, right| left.0.cmp(&right.0));
    files
}

async fn restore(target: &Installation, source: &std::path::Path) -> Result<(), String> {
    target
        .runtime
        .import_full_backup(
            DatabaseImportRequest {
                source_path: source.to_str().expect("archive path").to_string(),
                mode: DatabaseImportMode::Full,
            },
            &target.cache,
        )
        .await
}

async fn setting(installation: &Installation) -> String {
    sqlx::query_scalar("SELECT value FROM settings WHERE key = 'keep'")
        .fetch_one(installation.runtime.pool())
        .await
        .expect("setting")
}

const TURN_USAGE: &str = "SELECT json_object('input',input_tokens,'output',output_tokens,'read',cache_read_tokens,'write',cache_write_tokens,'reasoning',reasoning_tokens,'cost',total_cost_micros,'unpriced',unpriced_calls,'ttft',ttft_ms,'firstText',first_text_ms,'calls',llm_call_count,'tools',tool_call_count,'switches',model_switch_count,'argumentErrors',tool_argument_error_count,'empty',empty_response_count,'ceiling',hit_iteration_ceiling,'kind',kind,'error',error_code,'retry',retry_scope,'breakdown',prompt_breakdown_json) FROM session_turns WHERE task_id='backup-fixture-task'";
const ATTEMPT_USAGE: &str = "SELECT json_object('input',input_tokens,'output',output_tokens,'read',cache_read_tokens,'write',cache_write_tokens,'reasoning',reasoning_tokens,'cost',total_cost_micros,'unpriced',unpriced_calls,'ttft',ttft_ms,'calls',llm_call_count) FROM session_turn_attempts";
const DAILY_USAGE: &str = "SELECT json_object('day',day,'model',model_name,'provider',provider_name,'requests',request_count,'successes',success_count,'input',input_tokens,'output',output_tokens,'read',cache_read_tokens,'write',cache_write_tokens,'reasoning',reasoning_tokens,'cost',total_cost_micros,'unpriced',unpriced_count,'ttft',sum_ttft_ms,'duration',sum_duration_ms,'samples',ttft_sample_count) FROM usage_daily_rollups";

async fn seed_usage(installation: &Installation) {
    sqlx::raw_sql("UPDATE session_turns SET status='completed',input_tokens=120,output_tokens=30,cache_read_tokens=5,cache_write_tokens=7,reasoning_tokens=11,total_cost_micros=250000,unpriced_calls=2,ttft_ms=80,first_text_ms=100,llm_call_count=3,tool_call_count=4,model_switch_count=1,tool_argument_error_count=2,empty_response_count=1,hit_iteration_ceiling=1,kind='chat',error_code='fixture',retry_scope='checkpoint',prompt_breakdown_json='{}',duration_ms=1500,created_at='2020-01-01 00:00:00'; INSERT INTO session_turn_attempts(turn_id,attempt_index,status,checkpoint_json,delivery_manifest_json,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,total_cost_micros,unpriced_calls,ttft_ms,llm_call_count) SELECT id,1,'completed','{}','{}',120,30,5,7,11,250000,2,80,3 FROM session_turns;")
        .execute(installation.runtime.pool()).await.expect("usage fixture");
    let rollup = installation
        .runtime
        .storage_artifact("rollup.sql")
        .expect("usage contract");
    sqlx::raw_sql(sqlx::AssertSqlSafe(rollup))
        .execute(installation.runtime.pool())
        .await
        .expect("source daily usage");
}

async fn usage_json(installation: &Installation, query: &'static str) -> Value {
    let json: String = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
        .fetch_one(installation.runtime.pool())
        .await
        .expect("observable usage");
    serde_json::from_str(&json).expect("usage JSON")
}

#[tokio::test]
async fn user_given_nonzero_usage_when_restoring_repeatedly_then_keeps_turn_attempt_and_daily_totals_in_both_import_modes(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    let turn = usage_json(&source, TURN_USAGE).await;
    let attempt = usage_json(&source, ATTEMPT_USAGE).await;
    let daily = usage_json(&source, DAILY_USAGE).await;
    let backup = backup_root.path().join("usage.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full usage backup");
    for full in [false, true] {
        let target = Installation::new().await;
        for _ in 0..2 {
            target
                .runtime
                .import_full_backup(
                    DatabaseImportRequest {
                        source_path: backup.to_string_lossy().into_owned(),
                        mode: if full {
                            DatabaseImportMode::Full
                        } else {
                            DatabaseImportMode::ChatOnly
                        },
                    },
                    &target.cache,
                )
                .await
                .expect("usage restore");
            assert_eq!(usage_json(&target, TURN_USAGE).await, turn);
            assert_eq!(usage_json(&target, ATTEMPT_USAGE).await, attempt);
            assert_eq!(usage_json(&target, DAILY_USAGE).await, daily);
        }
        target.close().await;
    }
    source.close().await;
}

#[tokio::test]
async fn user_given_cleared_call_details_when_restoring_then_keeps_archived_usage_in_both_import_modes(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    let daily = usage_json(&source, DAILY_USAGE).await;
    let storage =
        crate::core::storage::StorageRuntime::new(source.runtime.clone(), source.cache.clone());
    storage
        .clear_history(crate::core::storage::HistoryKind::Turns, Vec::new())
        .await
        .expect("clear call details");
    let backup = backup_root.path().join("archived-usage.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("archived usage backup");
    for full in [false, true] {
        let target = Installation::new().await;
        target
            .runtime
            .import_full_backup(
                DatabaseImportRequest {
                    source_path: backup.to_string_lossy().into_owned(),
                    mode: if full {
                        DatabaseImportMode::Full
                    } else {
                        DatabaseImportMode::ChatOnly
                    },
                },
                &target.cache,
            )
            .await
            .expect("restore archived usage");
        assert_eq!(usage_json(&target, DAILY_USAGE).await, daily);
        let rollup = target
            .runtime
            .storage_artifact("rollup.sql")
            .expect("usage contract");
        sqlx::raw_sql(sqlx::AssertSqlSafe(rollup))
            .execute(target.runtime.pool())
            .await
            .expect("later maintenance");
        assert_eq!(usage_json(&target, DAILY_USAGE).await, daily);
        target.close().await;
    }
    source.close().await;
}

#[tokio::test]
async fn user_given_overlapping_archived_usage_when_restoring_then_keeps_existing_data_instead_of_guessing_or_double_counting(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    let storage =
        crate::core::storage::StorageRuntime::new(source.runtime.clone(), source.cache.clone());
    storage
        .clear_history(crate::core::storage::HistoryKind::Turns, Vec::new())
        .await
        .expect("archive source detail");
    let backup = backup_root.path().join("overlapping-usage.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("backup");
    let target = Installation::new().await;
    seed_history(&target).await;
    seed_usage(&target).await;
    let before = usage_json(&target, DAILY_USAGE).await;
    let files = cache_contents(&target.cache);
    assert!(restore(&target, &backup)
        .await
        .expect_err("ambiguous archived usage is refused")
        .contains("database_import_usage_conflict"));
    assert_eq!(usage_json(&target, DAILY_USAGE).await, before);
    assert_eq!(cache_contents(&target.cache), files);
    assert_eq!(usage_json(&target, TURN_USAGE).await["input"], 120);
    sqlx::query("UPDATE settings SET value='local' WHERE key='keep'")
        .execute(target.runtime.pool())
        .await
        .unwrap();
    assert_eq!(
        DatabaseRuntime::backup_scope(backup.clone()).await.unwrap(),
        DatabaseImportMode::Full
    );
    target
        .runtime
        .import_full_backup(
            DatabaseImportRequest {
                source_path: backup.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::SettingsOnly,
            },
            &target.cache,
        )
        .await
        .expect("settings restore independently of usage");
    assert_eq!(setting(&target).await, "backup");
    assert_eq!(usage_json(&target, DAILY_USAGE).await, before);
    assert_eq!(usage_json(&target, TURN_USAGE).await["input"], 120);
    assert_eq!(cache_contents(&target.cache), files);
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_saved_model_options_and_prices_when_restoring_fully_then_keeps_future_request_configuration(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    sqlx::raw_sql("UPDATE models SET reasoning_options='[\"high\"]',upstream_metadata='{\"attachment\":1}'; INSERT INTO llm_metadata(model_id,name,attachment,modalities,open_weights,reasoning,release_date,temperature,tool_call,[limit],input_cost_per_million,output_cost_per_million,cache_read_cost_per_million,cache_write_cost_per_million,reasoning_cost_per_million,cost_currency,cost_tiers) VALUES('backup-fixture','Fixture',1,'{}',0,1,'2020-01-01',1,1,'{}','1','2','0.1','0.2','3','USD','[]');")
        .execute(source.runtime.pool()).await.expect("saved model configuration");
    let backup = backup_root.path().join("configuration.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("backup");
    let target = Installation::new().await;
    restore(&target, &backup).await.expect("full restore");
    let options: (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT reasoning_options, upstream_metadata FROM models WHERE model_id='backup-fixture'",
    )
    .fetch_one(target.runtime.pool())
    .await
    .expect("model options");
    assert_eq!(
        options,
        (Some("[\"high\"]".into()), Some("{\"attachment\":1}".into()))
    );
    let prices: (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>) = sqlx::query_as("SELECT input_cost_per_million,output_cost_per_million,cache_read_cost_per_million,cache_write_cost_per_million,reasoning_cost_per_million,cost_currency,cost_tiers FROM llm_metadata WHERE model_id='backup-fixture'")
        .fetch_one(target.runtime.pool()).await.expect("future call prices");
    assert_eq!(
        prices,
        (
            Some("1".into()),
            Some("2".into()),
            Some("0.1".into()),
            Some("0.2".into()),
            Some("3".into()),
            Some("USD".into()),
            Some("[]".into())
        )
    );
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_removed_model_configuration_when_backing_up_then_restores_detached_history_names_and_usage_in_both_formats(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    let expected = usage_json(&source, DAILY_USAGE).await;
    sqlx::query("DELETE FROM providers WHERE name='Backup fixture provider'")
        .execute(source.runtime.pool())
        .await
        .expect("remove configuration");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turns WHERE model_id IS NULL")
            .fetch_one(source.runtime.pool())
            .await
            .expect("detached history"),
        1
    );
    for zip in [false, true] {
        let backup = backup_root.path().join(if zip {
            "removed-model.zip"
        } else {
            "removed-model.db"
        });
        if zip {
            source
                .runtime
                .export_full_backup(&backup, &source.cache)
                .await
                .expect("ZIP export");
        } else {
            source
                .runtime
                .export_backup(backup.to_str().expect("path"))
                .await
                .expect("database export");
        }
        for full in [false, true] {
            let target = Installation::new().await;
            let request = DatabaseImportRequest {
                source_path: backup.to_string_lossy().into_owned(),
                mode: if full {
                    DatabaseImportMode::Full
                } else {
                    DatabaseImportMode::ChatOnly
                },
            };
            if zip {
                target
                    .runtime
                    .import_full_backup(request, &target.cache)
                    .await
                    .expect("ZIP restore");
            } else {
                target
                    .runtime
                    .import_backup(request)
                    .await
                    .expect("database restore");
            }
            let names: (Option<i64>, String, String) =
                sqlx::query_as("SELECT model_id,model_name,provider_name FROM session_turns")
                    .fetch_one(target.runtime.pool())
                    .await
                    .expect("retained names");
            assert_eq!(
                names,
                (None, "Fixture".into(), "Backup fixture provider".into())
            );
            assert_eq!(usage_json(&target, DAILY_USAGE).await, expected);
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turn_attempts")
                    .fetch_one(target.runtime.pool())
                    .await
                    .expect("retained attempts"),
                1
            );
            target.close().await;
        }
    }
    source.close().await;
}

#[tokio::test]
async fn user_given_a_model_deleted_after_restoring_when_importing_the_same_backup_then_does_not_duplicate_historical_calls(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    seed_usage(&source).await;
    let backup = backup_root.path().join("before-delete.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("backup");
    let target = Installation::new().await;
    restore(&target, &backup).await.expect("first restore");
    let before = usage_json(&target, DAILY_USAGE).await;
    sqlx::query("DELETE FROM models WHERE model_id='backup-fixture'")
        .execute(target.runtime.pool())
        .await
        .expect("delete model");
    restore(&target, &backup)
        .await
        .expect("restore after association changed");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turns")
            .fetch_one(target.runtime.pool())
            .await
            .expect("unique call"),
        1
    );
    assert_eq!(usage_json(&target, DAILY_USAGE).await, before);
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_cleared_messages_or_sessions_when_restoring_then_keeps_one_turn_and_its_usage()
{
    for kind in [
        crate::core::storage::HistoryKind::Messages,
        crate::core::storage::HistoryKind::Sessions,
    ] {
        let backup_root = private_directory();
        let source = Installation::new().await;
        seed_history(&source).await;
        seed_usage(&source).await;
        let expected = usage_json(&source, DAILY_USAGE).await;
        let expected_turn = usage_json(&source, TURN_USAGE).await;
        let expected_attempt = usage_json(&source, ATTEMPT_USAGE).await;
        let identity: (i64, String) = sqlx::query_as("SELECT id, task_id FROM session_turns")
            .fetch_one(source.runtime.pool())
            .await
            .expect("original turn identity");
        let backup = backup_root.path().join(format!("cleared-{kind:?}.zip"));
        source
            .runtime
            .export_full_backup(&backup, &source.cache)
            .await
            .expect("full backup");
        let storage =
            crate::core::storage::StorageRuntime::new(source.runtime.clone(), source.cache.clone());
        storage
            .clear_history(kind, Vec::new())
            .await
            .expect("clear detail");
        let retained: (i64, String, Option<i64>, Option<i64>) =
            sqlx::query_as("SELECT id, task_id, session_id, prompt_message_id FROM session_turns")
                .fetch_one(source.runtime.pool())
                .await
                .expect("retained turn without content links");
        assert_eq!(
            retained,
            (identity.0, identity.1.clone(), None, None),
            "{kind:?}"
        );
        for _ in 0..2 {
            restore(&source, &backup)
                .await
                .expect("restore into cleared installation");
            let identities: Vec<(i64, String)> =
                sqlx::query_as("SELECT id, task_id FROM session_turns")
                    .fetch_all(source.runtime.pool())
                    .await
                    .expect("retained turn identities");
            assert_eq!(identities, vec![identity.clone()], "{kind:?}");
            let links: (String, bool, String) = sqlx::query_as(
                "SELECT session.session_id, prompt.session_id = turn.session_id, prompt.role
                 FROM session_turns AS turn
                 JOIN sessions AS session ON session.id = turn.session_id
                 JOIN messages AS prompt ON prompt.id = turn.prompt_message_id
                 WHERE turn.id = ?",
            )
            .bind(identity.0)
            .fetch_one(source.runtime.pool())
            .await
            .expect("restored conversation and prompt links");
            assert_eq!(
                links,
                ("backup-first".into(), true, "user".into()),
                "{kind:?}"
            );
            assert_eq!(
                usage_json(&source, TURN_USAGE).await,
                expected_turn,
                "{kind:?}"
            );
            assert_eq!(
                usage_json(&source, ATTEMPT_USAGE).await,
                expected_attempt,
                "{kind:?}"
            );
            assert_eq!(usage_json(&source, DAILY_USAGE).await, expected, "{kind:?}");
        }
        source.close().await;
    }
}

#[tokio::test]
async fn user_given_an_attachment_referenced_only_by_its_saved_id_when_backing_up_then_restores_its_bytes_and_relationship(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let attachment_id: i64 = sqlx::query_scalar("SELECT id FROM attachments")
        .fetch_one(source.runtime.pool())
        .await
        .expect("saved attachment identity");
    sqlx::query("DELETE FROM message_parts")
        .execute(source.runtime.pool())
        .await
        .expect("remove other attachment owners");
    sqlx::query("UPDATE session_turns SET prompt_snapshot_json = ?")
        .bind(json!({"attachments": [{"attachmentId": attachment_id}]}).to_string())
        .execute(source.runtime.pool())
        .await
        .expect("retain only the prompt attachment identity");
    let mut backups = Vec::new();
    for mode in [DatabaseImportMode::Full, DatabaseImportMode::ChatOnly] {
        let archive = backup_root.path().join(format!("saved-id-{mode:?}.zip"));
        source
            .runtime
            .export_scoped_backup(&archive, &source.cache, mode)
            .await
            .expect("backup attachment retained by prompt identity");
        backups.push((archive, mode));
    }
    source.close().await;
    for (archive, mode) in backups {
        let target = Installation::new().await;
        let local_id: i64 = sqlx::query_scalar(
            "INSERT INTO attachments(hash,type,original_name,origin_path,mime_type,size)
             VALUES(?, 'file', 'local.txt', '/local', 'text/plain', 1) RETURNING id",
        )
        .bind(content_hash(b"unrelated local attachment"))
        .fetch_one(target.runtime.pool())
        .await
        .expect("unrelated attachment with the same source identity");
        assert_eq!(local_id, attachment_id);
        target
            .runtime
            .import_full_backup(
                DatabaseImportRequest {
                    source_path: archive.to_string_lossy().into_owned(),
                    mode,
                },
                &target.cache,
            )
            .await
            .expect("restore attachment retained by prompt identity");
        let restored: (i64, String) = sqlx::query_as(
            "SELECT attachment.id, attachment.hash
             FROM session_turns AS turn
             JOIN attachments AS attachment
               ON attachment.id = json_extract(turn.prompt_snapshot_json, '$.attachments[0].attachmentId')
             WHERE turn.task_id = 'backup-fixture-task'",
        )
        .fetch_one(target.runtime.pool())
        .await
        .expect("restored prompt owns its saved attachment");
        assert_eq!(restored.1, content_hash(SAVED_BYTES), "{mode:?}");
        assert_ne!(restored.0, local_id, "{mode:?}");
        assert_eq!(
            fs::read(attachment_path(&target.cache)).expect("readable restored attachment"),
            SAVED_BYTES,
            "{mode:?}"
        );
        target.close().await;
    }
}

#[tokio::test]
async fn user_given_a_duplicate_prompt_attachment_id_when_restoring_then_maps_it_to_the_restored_attachment(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("prompt-attachment.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    source.close().await;
    let target = Installation::new().await;
    sqlx::query("INSERT INTO attachments(hash,type,original_name,origin_path,mime_type,size) VALUES(?, 'file', 'local.txt', '/local', 'text/plain', 1)")
        .bind(content_hash(b"unrelated local attachment")).execute(target.runtime.pool()).await.expect("local attachment");
    restore(&target, &backup).await.expect("restore");
    let remapped: i64 = sqlx::query_scalar("SELECT json_extract(prompt_snapshot_json, '$.attachments[0].attachmentId') FROM session_turns")
        .fetch_one(target.runtime.pool()).await.expect("prompt attachment id");
    let restored: i64 = sqlx::query_scalar("SELECT id FROM attachments WHERE hash = ?")
        .bind(content_hash(SAVED_BYTES))
        .fetch_one(target.runtime.pool())
        .await
        .expect("restored attachment");
    assert_eq!(remapped, restored);
    assert_ne!(remapped, 1);
    target.close().await;
}

#[tokio::test]
async fn user_given_shared_content_when_exporting_then_gets_each_content_object_archived_once() {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");

    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");

    let manifest = archive_manifest(&backup);
    assert_eq!(manifest["format"], "touchai-full-backup");
    assert_eq!(manifest["version"], 1);
    assert_eq!(manifest["files"].as_array().expect("file map").len(), 3);
    assert_eq!(manifest["blobs"].as_array().expect("blob map").len(), 2);
    for file in manifest["files"].as_array().expect("files") {
        assert_eq!(file["blob"], content_hash(SAVED_BYTES));
        assert_ne!(file["path"], "clipboard/unused.png");
    }
    let names: Vec<_> = archive_entries(&backup)
        .into_iter()
        .map(|entry| entry.name)
        .collect();
    assert_eq!(names.len(), 3);
    assert_eq!(
        names
            .iter()
            .filter(|name| **name == format!("blobs/{}", content_hash(SAVED_BYTES)))
            .count(),
        1
    );
    source.close().await;
}

#[tokio::test]
async fn user_given_committed_history_when_exporting_then_gets_a_consistent_snapshot_without_analytics_identity(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let state = json!({
        "policyVersion": 1, "status": "disabled", "consentExplicit": 1,
        "installationId": "3f2504e0-4f89-41d3-9a0c-0305e82c3301", "consentEpoch": 7,
        "observationStartedDay": "2026-01-01", "firstSuccessDay": null,
        "lastObservedAppVersion": "1.2.2", "pendingUpdateJson": "{}",
        "deploymentKey": "https://fixture.invalid|fixture", "updatedAtMs": 1
    });
    sqlx::query("INSERT INTO settings (key, value) VALUES (?, ?)")
        .bind(ANALYTICS_STATE_SETTING)
        .bind(state.to_string())
        .execute(source.runtime.pool())
        .await
        .expect("source privacy state");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let manifest = archive_manifest(&backup);
    let entries = archive_entries(&backup);
    let database_entry = entries
        .iter()
        .find(|entry| {
            entry.name
                == format!(
                    "blobs/{}",
                    manifest["database"].as_str().expect("database hash")
                )
        })
        .expect("database blob");
    let snapshot = backup_root.path().join("snapshot.db");
    fs::write(&snapshot, &database_entry.bytes).expect("private snapshot");
    let mut connection = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(&snapshot)
            .read_only(true),
    )
    .await
    .expect("snapshot connection");
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&mut connection)
        .await
        .expect("snapshot history");
    assert_eq!(count, 2);
    let exported: String = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(ANALYTICS_STATE_SETTING)
        .fetch_one(&mut connection)
        .await
        .expect("exported state");
    let exported: Value = serde_json::from_str(&exported).expect("state JSON");
    assert_eq!(exported["installationId"], Value::Null);
    assert_eq!(exported["status"], "disabled");
    assert_eq!(exported["consentExplicit"], 1);
    assert_eq!(exported["consentEpoch"], 0);
    let unchanged: String = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
        .bind(ANALYTICS_STATE_SETTING)
        .fetch_one(source.runtime.pool())
        .await
        .expect("live state");
    assert_eq!(
        serde_json::from_str::<Value>(&unchanged).expect("live JSON"),
        state
    );
    connection.close().await.expect("close snapshot");
    source.close().await;
}

#[tokio::test]
async fn user_given_prompt_text_equal_to_a_managed_origin_when_restoring_then_preserves_prose_and_rebases_path_metadata(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let original = source.cache.join("clipboard/17.png");
    let editor_doc = json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{"type": "text", "text": original.to_string_lossy()}]
        }]
    });
    sqlx::query(
        "UPDATE session_turns
         SET prompt_snapshot_json = json_set(prompt_snapshot_json,
             '$.userPrompt', ?, '$.inputSnapshot.editorDoc', json(?))",
    )
    .bind(original.to_string_lossy().as_ref())
    .bind(editor_doc.to_string())
    .execute(source.runtime.pool())
    .await
    .expect("prompt prose exactly matches the managed original path");
    let archive = backup_root.path().join("exact-path-prose.zip");
    source
        .runtime
        .export_full_backup(&archive, &source.cache)
        .await
        .expect("backup exact-path prompt prose");
    source.close().await;
    let target = Installation::new().await;
    restore(&target, &archive).await.expect("restore prompt");
    let snapshot: String = sqlx::query_scalar(
        "SELECT prompt_snapshot_json FROM session_turns WHERE task_id = 'backup-fixture-task'",
    )
    .fetch_one(target.runtime.pool())
    .await
    .expect("restored prompt snapshot");
    let snapshot: Value = serde_json::from_str(&snapshot).expect("prompt JSON");
    assert_eq!(snapshot["userPrompt"], original.to_string_lossy().as_ref());
    assert_eq!(snapshot["inputSnapshot"]["editorDoc"], editor_doc);
    assert_eq!(
        snapshot["attachments"][0]["originPath"],
        physical_path(&target.cache.join("clipboard/17.png"))
    );
    assert_eq!(
        fs::read(target.cache.join("clipboard/17.png")).expect("readable remapped original"),
        SAVED_BYTES
    );
    target.close().await;
}

#[tokio::test]
async fn user_given_an_independent_backup_when_restoring_elsewhere_then_reads_saved_bytes_and_remapped_originals_without_the_source_installation(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let old_first = source.cache.join("clipboard/17.png");
    let old_external = source.root.path().join("external-source.txt");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    fs::write(attachment_path(&source.cache), b"changed live attachment")
        .expect("mutate live data after backup");
    fs::write(&old_first, b"changed live original").expect("mutate original after backup");
    source.close().await;
    let target = Installation::new().await;

    restore(&target, &backup)
        .await
        .expect("restore independent backup");

    assert_eq!(
        fs::read(attachment_path(&target.cache)).expect("restored attachment"),
        SAVED_BYTES
    );
    for name in ["17.png", "18.png"] {
        assert_eq!(
            fs::read(target.cache.join("clipboard").join(name)).expect("restored original"),
            SAVED_BYTES
        );
    }
    assert_ne!(
        crate::core::storage::files::physical_file(&attachment_path(&target.cache))
            .expect("attachment identity")
            .identity,
        crate::core::storage::files::physical_file(&target.cache.join("clipboard/17.png"))
            .expect("original identity")
            .identity,
        "restored copies must not share an inode",
    );
    let origin: String = sqlx::query_scalar("SELECT origin_path FROM attachments")
        .fetch_one(target.runtime.pool())
        .await
        .expect("attachment origin");
    assert_eq!(
        origin,
        physical_path(&target.cache.join("clipboard/17.png"))
    );
    let origins: Vec<String> = sqlx::query_scalar("SELECT json_extract(data, '$.originPath') FROM message_parts WHERE type = 'attachment' ORDER BY id").fetch_all(target.runtime.pool()).await.expect("part origins");
    assert_eq!(
        origins,
        vec![
            physical_path(&target.cache.join("clipboard/17.png")),
            physical_path(&target.cache.join("clipboard/18.png"))
        ]
    );
    let snapshot: String = sqlx::query_scalar(
        "SELECT prompt_snapshot_json FROM session_turns WHERE task_id = 'backup-fixture-task'",
    )
    .fetch_one(target.runtime.pool())
    .await
    .expect("restored prompt");
    let snapshot: Value = serde_json::from_str(&snapshot).expect("prompt JSON");
    assert_eq!(
        snapshot["attachments"][0]["originPath"],
        physical_path(&target.cache.join("clipboard/17.png"))
    );
    assert_eq!(
        snapshot["inputSnapshot"]["editorDoc"]["attrs"]["origin_path"],
        physical_path(&target.cache.join("clipboard/18.png"))
    );
    assert_eq!(
        snapshot["attachments"][1]["originPath"],
        old_external.to_string_lossy().as_ref()
    );
    assert_eq!(
        snapshot["userPrompt"],
        format!("{} is mentioned in prose", old_first.display())
    );
    assert!(!old_external.exists());
    assert_eq!(setting(&target).await, "backup");
    target.close().await;
}

#[tokio::test]
async fn user_given_a_legacy_database_when_exporting_and_importing_then_keeps_the_database_only_contract_and_import_modes(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("legacy.db");
    source
        .runtime
        .export_backup(backup.to_str().expect("legacy path"))
        .await
        .expect("legacy export");
    assert!(fs::read(&backup)
        .expect("legacy bytes")
        .starts_with(b"SQLite format 3\0"));
    source.close().await;
    let target = Installation::new().await;
    sqlx::query("INSERT INTO settings (key, value) VALUES ('keep', 'local')")
        .execute(target.runtime.pool())
        .await
        .expect("local setting");
    for (mode, expected_setting) in [
        (DatabaseImportMode::ChatOnly, "local"),
        (DatabaseImportMode::Full, "backup"),
    ] {
        target
            .runtime
            .import_backup(DatabaseImportRequest {
                source_path: backup.to_str().expect("backup path").to_string(),
                mode,
            })
            .await
            .expect("legacy import");
        assert_eq!(setting(&target).await, expected_setting);
        let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
            .fetch_one(target.runtime.pool())
            .await
            .expect("legacy history");
        assert_eq!(sessions, 2);
        assert!(cache_contents(&target.cache).is_empty());
    }
    target.close().await;
}

#[tokio::test]
async fn user_given_distinct_original_and_normalized_bytes_when_restoring_then_reads_both_saved_versions(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let original_bytes = b"retained original before image normalization";
    fs::write(source.cache.join("clipboard/17.png"), original_bytes)
        .expect("distinct original fixture");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    source.close().await;
    let target = Installation::new().await;

    restore(&target, &backup)
        .await
        .expect("restore both versions");

    assert_eq!(
        fs::read(attachment_path(&target.cache)).expect("normalized attachment"),
        SAVED_BYTES
    );
    assert_eq!(
        fs::read(target.cache.join("clipboard/17.png")).expect("retained original"),
        original_bytes
    );
    assert_eq!(
        archive_manifest(&backup)["blobs"]
            .as_array()
            .expect("blobs")
            .len(),
        3
    );
    target.close().await;
}

#[tokio::test]
async fn user_given_foreign_root_labels_when_restoring_then_reads_originals_in_the_current_cache() {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let native_backup = backup_root.path().join("native.zip");
    source
        .runtime
        .export_full_backup(&native_backup, &source.cache)
        .await
        .expect("native backup");
    let mut entries = archive_entries(&native_backup);
    let mut manifest = archive_manifest(&native_backup);
    let old_database_hash = manifest["database"]
        .as_str()
        .expect("database hash")
        .to_string();
    let database_index = entries
        .iter()
        .position(|entry| entry.name == format!("blobs/{old_database_hash}"))
        .expect("database blob");
    let snapshot = backup_root.path().join("foreign.db");
    fs::write(&snapshot, &entries[database_index].bytes).expect("private foreign snapshot");
    let mut connection =
        SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&snapshot))
            .await
            .expect("foreign snapshot connection");
    let first = r"C:\OldMachine\cache\clipboard\17.png";
    let second = r"\\?\C:\OldMachine\cache\clipboard\18.png";
    for (relative, foreign) in [("clipboard/17.png", first), ("clipboard/18.png", second)] {
        let old = manifest["origins"]
            .as_array()
            .unwrap()
            .iter()
            .find(|origin| origin["path"] == relative)
            .unwrap()["source"]
            .as_str()
            .unwrap();
        sqlx::query("UPDATE attachments SET origin_path = ? WHERE origin_path = ?")
            .bind(foreign)
            .bind(old)
            .execute(&mut connection)
            .await
            .expect("foreign attachment origin");
        let updated = sqlx::query("UPDATE message_parts SET data = json_set(data, '$.originPath', ?) WHERE json_extract(data, '$.originPath') = ?")
            .bind(foreign).bind(old)
            .execute(&mut connection).await.expect("foreign part origin");
        assert_eq!(updated.rows_affected(), 1);
    }
    sqlx::query("UPDATE session_turns SET prompt_snapshot_json = json_set(prompt_snapshot_json, '$.attachments[0].originPath', ?, '$.inputSnapshot.editorDoc.attrs.origin_path', ?)")
        .bind(first).bind(second).execute(&mut connection).await.expect("foreign prompt origins");
    connection
        .close()
        .await
        .expect("close foreign snapshot before reading its bytes");
    entries[database_index].bytes = fs::read(&snapshot).expect("foreign snapshot bytes");
    let database_hash = content_hash(&entries[database_index].bytes);
    entries[database_index].name = format!("blobs/{database_hash}");
    for blob in manifest["blobs"].as_array_mut().expect("blobs") {
        if blob["sha256"] == old_database_hash {
            blob["sha256"] = json!(database_hash);
            blob["bytes"] = json!(entries[database_index].bytes.len());
        }
    }
    manifest["database"] = json!(database_hash);
    manifest["cacheRoot"] = json!(r"c:\OldMachine\cache");
    manifest["windowsPaths"] = json!(true);
    for origin in manifest["origins"].as_array_mut().expect("origins") {
        origin["source"] = if origin["path"] == "clipboard/17.png" {
            json!(first)
        } else {
            json!(second)
        };
    }
    entries
        .iter_mut()
        .find(|entry| entry.name == "manifest.json")
        .expect("manifest entry")
        .bytes = serde_json::to_vec(&manifest).expect("foreign manifest");
    let foreign_backup = backup_root.path().join("foreign.zip");
    write_entries(&foreign_backup, entries);
    source.close().await;
    let target = Installation::new().await;

    restore(&target, &foreign_backup)
        .await
        .expect("restore foreign path labels without their source installation");

    for name in ["17.png", "18.png"] {
        assert_eq!(
            fs::read(target.cache.join("clipboard").join(name)).expect("restored original"),
            SAVED_BYTES
        );
    }
    let origins: Vec<String> = sqlx::query_scalar("SELECT json_extract(data, '$.originPath') FROM message_parts WHERE type = 'attachment' ORDER BY id").fetch_all(target.runtime.pool()).await.expect("current part origins");
    assert_eq!(
        origins
            .iter()
            .map(|origin| physical_path(std::path::Path::new(origin)))
            .collect::<Vec<_>>(),
        vec![
            physical_path(&target.cache.join("clipboard/17.png")),
            physical_path(&target.cache.join("clipboard/18.png"))
        ]
    );
    target.close().await;
}

#[tokio::test]
async fn user_given_unreferenced_missing_cache_metadata_when_exporting_then_backs_up_valid_history_without_changing_live_rows(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    sqlx::query("INSERT INTO attachments(hash,type,original_name,origin_path) VALUES(?, 'file', 'unused', '/unused')")
        .bind(content_hash(b"orphan metadata without a file")).execute(source.runtime.pool()).await.expect("orphan row");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("valid history backup");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachments")
            .fetch_one(source.runtime.pool())
            .await
            .expect("live rows"),
        2
    );
    let target = Installation::new().await;
    restore(&target, &backup)
        .await
        .expect("restore valid references");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachments")
            .fetch_one(target.runtime.pool())
            .await
            .expect("restored rows"),
        1
    );
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_a_retained_browser_original_when_restoring_then_reads_it_at_the_new_cache_root()
{
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let original = source
        .cache
        .join("temporary/touchai-browser-artifacts-fixture/browser-screenshot-1-2.png");
    fs::create_dir_all(original.parent().expect("parent")).expect("browser original directory");
    fs::write(&original, b"full browser original").expect("original");
    sqlx::query("UPDATE session_turns SET prompt_snapshot_json = json_set(prompt_snapshot_json, '$.browser.originPath', ?)")
        .bind(original.to_str().expect("path")).execute(source.runtime.pool()).await.expect("original reference");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let target = Installation::new().await;
    restore(&target, &backup).await.expect("restore");
    let path = target
        .cache
        .join("temporary/touchai-browser-artifacts-fixture/browser-screenshot-1-2.png");
    assert_eq!(
        fs::read(&path).expect("restored original"),
        b"full browser original"
    );
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT json_extract(prompt_snapshot_json, '$.browser.originPath') FROM session_turns"
        )
        .fetch_one(target.runtime.pool())
        .await
        .expect("new path"),
        physical_path(&path)
    );
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_editable_original_bytes_when_restoring_then_changes_the_copy_without_mutating_history(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let editable = source.cache.join("clipboard/editable.bin");
    fs::write(&editable, SAVED_BYTES).expect("editable original");
    sqlx::query("UPDATE session_turns SET prompt_snapshot_json = json_set(prompt_snapshot_json, '$.editable.path', ?)")
        .bind(editable.to_str().expect("path")).execute(source.runtime.pool()).await.expect("reference");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("backup");
    let target = Installation::new().await;
    restore(&target, &backup).await.expect("restore");
    fs::write(
        target.cache.join("clipboard/editable.bin"),
        b"edited independently",
    )
    .expect("edit copied output");
    assert_eq!(
        fs::read(attachment_path(&target.cache)).expect("history bytes"),
        SAVED_BYTES
    );
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_missing_managed_content_when_exporting_then_preserves_the_previous_backup() {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    fs::write(&backup, b"previous independent backup").expect("previous backup");
    fs::remove_file(attachment_path(&source.cache)).expect("remove controlled attachment");

    let error = source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect_err("missing attachment is refused");

    assert!(error.contains("missing"), "{error}");
    assert_eq!(
        fs::read(&backup).expect("previous backup"),
        b"previous independent backup"
    );
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(source.runtime.pool())
        .await
        .expect("unchanged history");
    assert_eq!(sessions, 2);
    fs::write(attachment_path(&source.cache), SAVED_BYTES).expect("repair controlled attachment");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("subsequent export");
    assert_eq!(archive_manifest(&backup)["version"], 1);
    source.close().await;
}

#[tokio::test]
async fn user_given_an_absent_cache_when_restoring_then_gets_readable_managed_files() {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let target = Installation::new().await;
    fs::remove_dir(&target.cache).expect("absent target cache");

    restore(&target, &backup)
        .await
        .expect("restore into absent cache");

    assert_eq!(
        fs::read(attachment_path(&target.cache)).expect("restored attachment"),
        SAVED_BYTES
    );
    assert_eq!(cache_contents(&target.cache).len(), 3);
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_an_external_original_when_restoring_then_keeps_external_bytes_and_locations_unchanged(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let external = source.root.path().join("external-source.txt");
    fs::write(&external, b"external original").expect("private external original");
    sqlx::query("UPDATE attachments SET origin_path = ?")
        .bind(external.to_str().expect("external path"))
        .execute(source.runtime.pool())
        .await
        .expect("external attachment origin");
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    fs::write(&external, b"changed external original").expect("external content changes");
    let target = Installation::new().await;

    restore(&target, &backup)
        .await
        .expect("restore managed content");

    assert_eq!(
        fs::read(&external).expect("external content"),
        b"changed external original"
    );
    let snapshot: String = sqlx::query_scalar(
        "SELECT prompt_snapshot_json FROM session_turns WHERE task_id = 'backup-fixture-task'",
    )
    .fetch_one(target.runtime.pool())
    .await
    .expect("restored prompt");
    let snapshot: Value = serde_json::from_str(&snapshot).expect("prompt JSON");
    let origin: String = sqlx::query_scalar("SELECT origin_path FROM attachments")
        .fetch_one(target.runtime.pool())
        .await
        .expect("restored external origin");
    assert_eq!(origin, external.to_str().expect("external path"));
    assert_eq!(
        snapshot["attachments"][1]["originPath"],
        external.to_string_lossy().as_ref()
    );
    assert_eq!(cache_contents(&target.cache).len(), 3);
    target.close().await;
    source.close().await;
}

#[derive(Clone, Copy, Debug)]
enum Damage {
    BlobHash,
    DatabaseContent,
    ManifestTraversal,
    ArchiveTraversal,
    AbsoluteArchivePath,
    WindowsArchivePath,
    BackslashArchivePath,
    DuplicateEntry,
    DuplicateManagedPath,
    DuplicateOriginal,
    SymbolicLink,
    ReparseEntry,
    UnsupportedVersion,
    EntryBudget,
    ExpandedBudget,
    MissingOriginal,
}

impl Damage {
    fn error_fragment(self) -> &'static str {
        match self {
            Self::BlobHash => "SHA-256 verification",
            Self::DatabaseContent => "database",
            Self::ManifestTraversal
            | Self::ArchiveTraversal
            | Self::AbsoluteArchivePath
            | Self::WindowsArchivePath
            | Self::BackslashArchivePath => "unsafe relative path",
            Self::DuplicateEntry => "duplicate entries",
            Self::DuplicateManagedPath => "duplicate managed paths",
            Self::DuplicateOriginal => "duplicate original path",
            Self::SymbolicLink | Self::ReparseEntry => "non-regular entries",
            Self::UnsupportedVersion => "Unsupported full backup manifest",
            Self::EntryBudget => "entry count budget",
            Self::ExpandedBudget => "expanded size budget",
            Self::MissingOriginal => "original path mapping",
        }
    }
}

fn damaged_archive(source: &std::path::Path, destination: &std::path::Path, damage: Damage) {
    let mut entries = archive_entries(source);
    let manifest_index = entries
        .iter()
        .position(|entry| entry.name == "manifest.json")
        .expect("manifest index");
    let mut manifest: Value =
        serde_json::from_slice(&entries[manifest_index].bytes).expect("manifest JSON");
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .unix_permissions(0o600);
    match damage {
        Damage::BlobHash => {
            let blob = entries
                .iter_mut()
                .find(|entry| entry.name == format!("blobs/{}", content_hash(SAVED_BYTES)))
                .expect("shared blob");
            blob.bytes[0] ^= 0xff;
        }
        Damage::DatabaseContent => {
            let old_hash = manifest["database"]
                .as_str()
                .expect("database hash")
                .to_string();
            let entry = entries
                .iter_mut()
                .find(|entry| entry.name == format!("blobs/{old_hash}"))
                .expect("database blob");
            entry.bytes[0] ^= 0xff;
            let hash = content_hash(&entry.bytes);
            entry.name = format!("blobs/{hash}");
            for blob in manifest["blobs"].as_array_mut().expect("blobs") {
                if blob["sha256"] == old_hash {
                    blob["sha256"] = json!(hash);
                }
            }
            manifest["database"] = json!(hash);
        }
        Damage::ManifestTraversal => manifest["files"][0]["path"] = json!("../escape.txt"),
        Damage::ArchiveTraversal => entries.push(ArchiveEntry {
            name: "../escape.txt".to_string(),
            bytes: b"escape".to_vec(),
            options,
        }),
        Damage::AbsoluteArchivePath | Damage::WindowsArchivePath | Damage::BackslashArchivePath => {
            entries.push(ArchiveEntry {
                name: match damage {
                    Damage::AbsoluteArchivePath => "/escape.txt",
                    Damage::WindowsArchivePath => r"C:\escape.txt",
                    _ => r"..\escape.txt",
                }
                .to_string(),
                bytes: b"escape".to_vec(),
                options,
            })
        }
        Damage::DuplicateEntry => entries.push(ArchiveEntry {
            name: "repeated.json".to_string(),
            bytes: b"{}".to_vec(),
            options,
        }),
        Damage::DuplicateManagedPath => {
            let duplicate = manifest["files"][0].clone();
            manifest["files"]
                .as_array_mut()
                .expect("files")
                .push(duplicate);
        }
        Damage::DuplicateOriginal => {
            let duplicate = manifest["origins"][0].clone();
            manifest["origins"]
                .as_array_mut()
                .expect("origins")
                .push(duplicate);
        }
        Damage::SymbolicLink => {
            entries[manifest_index].options = options
                .system(zip::System::Unix)
                .external_attributes(0o120777 << 16)
        }
        Damage::ReparseEntry => {
            entries[manifest_index].options =
                options.system(zip::System::Dos).external_attributes(0x400)
        }
        Damage::UnsupportedVersion => manifest["version"] = json!(999),
        Damage::EntryBudget => {}
        Damage::ExpandedBudget => {
            for index in 0..6 {
                entries.push(ArchiveEntry {
                    name: format!("blobs/{}", content_hash(&[index])),
                    bytes: vec![index],
                    options,
                });
            }
        }
        Damage::MissingOriginal => {
            let files = manifest["files"].as_array_mut().expect("files");
            let index = files
                .iter()
                .position(|file| file["path"] == "clipboard/18.png")
                .expect("second original");
            files.remove(index);
        }
    }
    entries[manifest_index].bytes = serde_json::to_vec(&manifest).expect("mutated manifest");
    write_entries(destination, entries);
    if matches!(damage, Damage::DuplicateEntry) {
        let mut bytes = fs::read(destination).expect("archive bytes");
        for offset in 0..=bytes.len() - b"repeated.json".len() {
            if bytes[offset..].starts_with(b"repeated.json") {
                bytes[offset..offset + b"manifest.json".len()].copy_from_slice(b"manifest.json");
            }
        }
        fs::write(destination, bytes).expect("duplicate local and central names");
    }
    if matches!(damage, Damage::EntryBudget) {
        let mut bytes = fs::read(destination).expect("archive bytes");
        let end = bytes.len() - 22;
        let count = 50_003_u16.to_le_bytes();
        bytes[end + 8..end + 10].copy_from_slice(&count);
        bytes[end + 10..end + 12].copy_from_slice(&count);
        fs::write(destination, bytes).expect("oversized entry declaration");
    }
    if matches!(damage, Damage::ExpandedBudget) {
        let archive = ZipArchive::new(fs::File::open(destination).expect("fixture archive"))
            .expect("archive metadata");
        let offsets: Vec<_> = (0..archive.len())
            .filter_map(|index| {
                let entry = archive.by_index_data(index).expect("entry metadata");
                (entry.name().expect("entry name") != "manifest.json")
                    .then_some(entry.central_header_start() as usize)
            })
            .collect();
        drop(archive);
        let mut bytes = fs::read(destination).expect("archive bytes");
        for offset in offsets {
            bytes[offset + 24..offset + 28]
                .copy_from_slice(&(3_u32 * 1024 * 1024 * 1024).to_le_bytes());
        }
        fs::write(destination, bytes).expect("oversized expansion declaration");
    }
}

#[tokio::test]
async fn user_given_an_invalid_archive_when_restoring_then_keeps_database_files_and_external_locations_unchanged(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let valid = backup_root.path().join("valid.zip");
    source
        .runtime
        .export_full_backup(&valid, &source.cache)
        .await
        .expect("valid export");
    let target = Installation::new().await;
    fs::create_dir(target.cache.join("clipboard")).expect("existing original directory");
    fs::write(target.cache.join("clipboard/keep.png"), b"local original")
        .expect("existing original");
    sqlx::query("INSERT INTO settings (key, value) VALUES ('keep', 'local')")
        .execute(target.runtime.pool())
        .await
        .expect("local setting");
    let before = cache_contents(&target.cache);
    for damage in [
        Damage::BlobHash,
        Damage::DatabaseContent,
        Damage::ManifestTraversal,
        Damage::ArchiveTraversal,
        Damage::AbsoluteArchivePath,
        Damage::WindowsArchivePath,
        Damage::BackslashArchivePath,
        Damage::DuplicateEntry,
        Damage::DuplicateManagedPath,
        Damage::DuplicateOriginal,
        Damage::SymbolicLink,
        Damage::ReparseEntry,
        Damage::UnsupportedVersion,
        Damage::EntryBudget,
        Damage::ExpandedBudget,
        Damage::MissingOriginal,
    ] {
        let damaged = backup_root.path().join("damaged.zip");
        damaged_archive(&valid, &damaged, damage);
        let error = restore(&target, &damaged)
            .await
            .expect_err("invalid archive is refused");
        assert!(
            error.contains(damage.error_fragment()),
            "{damage:?}: {error}"
        );
        assert_eq!(cache_contents(&target.cache), before, "{damage:?}: {error}");
        assert_eq!(setting(&target).await, "local", "{damage:?}");
        let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
            .fetch_one(target.runtime.pool())
            .await
            .expect("unchanged history");
        assert_eq!(sessions, 0, "{damage:?}");
        assert!(!backup_root.path().join("escape.txt").exists());
        assert!(!target.root.path().join("escape.txt").exists());
    }
    restore(&target, &valid)
        .await
        .expect("valid restore after validation errors");
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_a_conflicting_retained_original_when_restoring_then_keeps_local_bytes_and_database_unchanged(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let target = Installation::new().await;
    fs::create_dir(target.cache.join("clipboard")).expect("existing original directory");
    fs::write(
        target.cache.join("clipboard/17.png"),
        b"different retained original",
    )
    .expect("conflicting original");
    sqlx::query("INSERT INTO settings (key, value) VALUES ('keep', 'local')")
        .execute(target.runtime.pool())
        .await
        .expect("local setting");
    let before = cache_contents(&target.cache);

    let error = restore(&target, &backup)
        .await
        .expect_err("conflicting original is refused");

    assert!(error.contains("conflict"), "{error}");
    assert_eq!(cache_contents(&target.cache), before);
    assert_eq!(setting(&target).await, "local");
    target.close().await;
    source.close().await;
}

#[tokio::test]
async fn user_given_a_failed_database_merge_when_restoring_then_removes_only_new_files_and_can_restore_again(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let target = Installation::new().await;
    fs::create_dir(target.cache.join("clipboard")).expect("existing original directory");
    fs::write(target.cache.join("clipboard/17.png"), SAVED_BYTES)
        .expect("matching pre-existing original");
    sqlx::raw_sql(
        "INSERT INTO settings (key, value) VALUES ('keep', 'local');
         CREATE TRIGGER refuse_fixture_import BEFORE INSERT ON sessions
         WHEN NEW.session_id = 'backup-first'
         BEGIN SELECT RAISE(ABORT, 'fixture import refused'); END;",
    )
    .execute(target.runtime.pool())
    .await
    .expect("controlled import failure");
    let before = cache_contents(&target.cache);

    let error = restore(&target, &backup)
        .await
        .expect_err("database merge is refused");

    assert!(error.contains("fixture import refused"), "{error}");
    assert_eq!(cache_contents(&target.cache), before);
    assert_eq!(setting(&target).await, "local");
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(target.runtime.pool())
        .await
        .expect("rolled-back history");
    assert_eq!(sessions, 0);
    assert!(fs::read_dir(target.root.path().join("data"))
        .expect("database directory")
        .all(|entry| !entry.expect("entry").path().is_dir()));
    sqlx::query("DROP TRIGGER refuse_fixture_import")
        .execute(target.runtime.pool())
        .await
        .expect("remove controlled failure");
    restore(&target, &backup).await.expect("subsequent restore");
    assert_eq!(
        fs::read(attachment_path(&target.cache)).expect("restored attachment"),
        SAVED_BYTES
    );
    assert_eq!(
        fs::read(target.cache.join("clipboard/17.png")).expect("preserved original"),
        SAVED_BYTES
    );
    assert_eq!(
        fs::read(target.cache.join("clipboard/18.png")).expect("published original"),
        SAVED_BYTES
    );
    target.close().await;
    source.close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_relocated_platform_directories_when_backing_up_then_restores_managed_originals_through_logical_paths(
) {
    let backup_root = private_directory();
    let mut source = Installation::new().await;
    seed_history(&source).await;
    let logical = backup_root.path().join("source-platform");
    #[cfg(unix)]
    std::os::unix::fs::symlink(source.root.path(), &logical).expect("platform redirect");
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd")
        .args(["/D", "/C", "mklink", "/J"])
        .arg(&logical)
        .arg(source.root.path())
        .output()
        .expect("platform junction")
        .status
        .success());
    source.runtime.pool().close().await;
    source.runtime = DatabaseRuntime::initialize_for_tests(&logical.join("data"))
        .await
        .expect("logical database path");
    source.cache = logical.join("cache");
    let logical_origin = source.cache.join("clipboard/17.png");
    sqlx::query("UPDATE attachments SET origin_path = ?")
        .bind(logical_origin.to_string_lossy().as_ref())
        .execute(source.runtime.pool())
        .await
        .expect("logical original reference");
    let backup = backup_root.path().join("platform.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("platform backup");
    let mut target = Installation::new().await;
    let logical_target = backup_root.path().join("target-platform");
    #[cfg(unix)]
    std::os::unix::fs::symlink(target.root.path(), &logical_target).expect("target redirect");
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd")
        .args(["/D", "/C", "mklink", "/J"])
        .arg(&logical_target)
        .arg(target.root.path())
        .output()
        .expect("target junction")
        .status
        .success());
    target.runtime.pool().close().await;
    target.runtime = DatabaseRuntime::initialize_for_tests(&logical_target.join("data"))
        .await
        .expect("logical target database");
    target
        .runtime
        .import_full_backup(
            DatabaseImportRequest {
                source_path: backup.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::Full,
            },
            &logical_target.join("cache"),
        )
        .await
        .expect("restore through platform ancestor");
    let origin: String = sqlx::query_scalar("SELECT origin_path FROM attachments")
        .fetch_one(target.runtime.pool())
        .await
        .expect("restored original");
    assert_eq!(
        fs::read(origin).expect("readable remapped original"),
        SAVED_BYTES
    );
    assert_eq!(
        fs::read(attachment_path(&logical_target.join("cache"))).expect("logical attachment path"),
        SAVED_BYTES
    );
    source.runtime.pool().close().await;
    target.runtime.pool().close().await;
    source.cache = source.root.path().join("cache");
    #[cfg(unix)]
    {
        fs::remove_file(&logical).expect("remove private link");
        fs::remove_file(&logical_target).expect("remove private link");
    }
    #[cfg(windows)]
    {
        fs::remove_dir(&logical).expect("remove private junction");
        fs::remove_dir(&logical_target).expect("remove private junction");
    }
    target.close().await;
    source.close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_a_redirected_managed_directory_when_restoring_then_never_writes_external_files()
{
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let target = Installation::new().await;
    let external = backup_root.path().join("outside");
    fs::create_dir(&external).expect("private external directory");
    fs::write(external.join("keep.txt"), b"external content").expect("external file");
    fs::create_dir(target.cache.join("attachments")).expect("managed attachment root");
    let redirected = target.cache.join("attachments/images");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&external, &redirected).expect("controlled symbolic link");
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(&external, &redirected)
        .expect("Windows CI permits controlled reparse fixtures");

    let error = restore(&target, &backup)
        .await
        .expect_err("redirected managed directory is refused");

    assert!(
        error.contains("link") || error.contains("reparse"),
        "{error}"
    );
    assert_eq!(
        fs::read(external.join("keep.txt")).expect("external content"),
        b"external content"
    );
    assert_eq!(
        fs::read_dir(&external).expect("external directory").count(),
        1
    );
    let sessions: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(target.runtime.pool())
        .await
        .expect("unchanged history");
    assert_eq!(sessions, 0);
    #[cfg(unix)]
    fs::remove_file(&redirected).expect("remove fixture link");
    #[cfg(windows)]
    fs::remove_dir(&redirected).expect("remove fixture reparse directory");
    target.close().await;
    source.close().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn user_given_a_redirected_cache_root_when_restoring_then_does_not_follow_it_or_change_external_files(
) {
    let backup_root = private_directory();
    let source = Installation::new().await;
    seed_history(&source).await;
    let backup = backup_root.path().join("full.zip");
    source
        .runtime
        .export_full_backup(&backup, &source.cache)
        .await
        .expect("full backup");
    let mut target = Installation::new().await;
    let external = backup_root.path().join("outside");
    fs::create_dir(&external).expect("external directory");
    fs::write(external.join("keep.txt"), b"external content").expect("external file");
    fs::remove_dir(&target.cache).expect("empty cache");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&external, &target.cache).expect("controlled symbolic link");
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(&external, &target.cache)
        .expect("Windows CI permits controlled reparse fixtures");

    let error = restore(&target, &backup)
        .await
        .expect_err("redirected cache is refused");

    assert!(
        error.contains("link") || error.contains("reparse"),
        "{error}"
    );
    assert_eq!(
        fs::read(external.join("keep.txt")).expect("external content"),
        b"external content"
    );
    assert_eq!(
        fs::read_dir(&external).expect("external directory").count(),
        1
    );
    #[cfg(unix)]
    fs::remove_file(&target.cache).expect("remove fixture link");
    #[cfg(windows)]
    fs::remove_dir(&target.cache).expect("remove fixture reparse directory");
    target.cache = target.root.path().join("cache");
    fs::create_dir(&target.cache).expect("real cache");
    restore(&target, &backup)
        .await
        .expect("restore after removing redirected root");
    target.close().await;
    source.close().await;
}
