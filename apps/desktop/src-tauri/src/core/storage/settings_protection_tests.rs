//! Given saved configuration and growing data, broad cleanup removes only data.
//! Given a legacy settings selection, cleanup refuses it without changing any content.
//! Given browser preferences, cleanup preserves them in default and configured profiles.

use super::*;

async fn seed_configuration(database: &DatabaseRuntime) {
    sqlx::raw_sql(
        "INSERT INTO settings(key,value) VALUES
            ('saved-preference','keep preference'),
            ('browser_settings','{\"headless\":false}'),
            ('search_settings','{\"apiKey\":\"synthetic-search-key\"}'),
            ('computer_use.driver','cua-driver');
         INSERT INTO providers(id,name,driver,api_endpoint,api_key,config_json,logo,is_builtin)
            VALUES(1001,'Saved provider','openai','https://example.invalid','synthetic-provider-key','{\"custom\":true}','',1);
         INSERT INTO models(id,provider_id,name,model_id,is_default,reasoning_options)
            VALUES(1001,1001,'Saved model','saved-model',1,'[\"high\"]');
         INSERT INTO mcp_servers(id,name,transport_type,url,headers)
            VALUES(1001,'Saved server','http','https://example.invalid','{\"Authorization\":\"synthetic-mcp-key\"}');
         INSERT INTO mcp_tools(server_id,name,input_schema,enabled)
            VALUES(1001,'Saved tool','{}',0);
         INSERT INTO built_in_tools(tool_id,display_name,enabled,config_json)
            VALUES('saved-tool','Saved builtin',0,'{\"approved\":false}');
         INSERT INTO llm_metadata(model_id,name,modalities)
            VALUES('saved-model','Saved metadata','{\"input\":[\"text\"]}');
         INSERT INTO llm_metadata_aliases(alias,model_id) VALUES('saved-alias','saved-model');
         INSERT INTO statistics(key,value) VALUES('model_metadata_source_etag','saved-etag');
         INSERT INTO touchai_meta(key,value) VALUES('saved-meta','keep identity');",
    )
    .execute(database.pool())
    .await
    .expect("saved configuration");
}

async fn configuration(database: &DatabaseRuntime) -> Vec<Vec<String>> {
    let mut result = Vec::new();
    for query in [
        "SELECT json_array(key,value) FROM settings ORDER BY key",
        "SELECT json_array(id,name,driver,api_endpoint,api_key,config_json,logo,enabled,is_builtin) FROM providers ORDER BY id",
        "SELECT json_array(id,provider_id,name,model_id,is_default,reasoning_options) FROM models ORDER BY id",
        "SELECT json_array(id,name,transport_type,url,headers,enabled) FROM mcp_servers ORDER BY id",
        "SELECT json_array(id,server_id,name,input_schema,enabled) FROM mcp_tools ORDER BY id",
        "SELECT json_array(id,tool_id,display_name,enabled,config_json) FROM built_in_tools ORDER BY id",
        "SELECT json_array(model_id,name,modalities) FROM llm_metadata ORDER BY model_id",
        "SELECT json_array(alias,model_id) FROM llm_metadata_aliases ORDER BY alias",
        "SELECT json_array(key,value) FROM statistics WHERE key LIKE 'model_metadata_%' ORDER BY key",
        "SELECT json_array(key,value) FROM touchai_meta ORDER BY key",
    ] {
        result.push(
            sqlx::query_scalar(query)
                .fetch_all(database.pool())
                .await
                .expect("persisted configuration"),
        );
    }
    result
}

async fn seed_history(database: &DatabaseRuntime) {
    sqlx::raw_sql(
        "INSERT INTO sessions(id,session_id,title,model) VALUES(1,'saved','Saved conversation','saved-model');
         INSERT INTO messages(id,session_id,role) VALUES(1,1,'user');
         INSERT INTO message_parts(message_id,type,content,sort_order) VALUES(1,'text','conversation content',0);
         INSERT INTO session_pending_messages(id,session_id,position,prompt,payload_json)
            VALUES('queued',1,0,'pending content','{}');
         INSERT INTO session_turns(id,session_id,model_id,task_id,prompt_snapshot_json,status,input_tokens)
            VALUES(1,1,1001,'saved-turn','{}','completed',42);
         INSERT INTO session_turn_attempts(turn_id,attempt_index,checkpoint_json,delivery_manifest_json)
            VALUES(1,1,'{}','{}');
         INSERT INTO quick_search_click_stats(query_norm,path_norm,click_count) VALUES('saved','/saved',5);",
    )
    .execute(database.pool())
    .await
    .expect("saved history");
}

#[tokio::test]
async fn user_given_saved_configuration_when_cleaning_the_database_then_only_growing_data_is_removed(
) {
    for unused in [false, true] {
        let (_root, database, storage) = fixture().await;
        seed_configuration(&database).await;
        seed_history(&database).await;
        let before = configuration(&database).await;
        let result = storage
            .cleanup_selected(
                StorageCleanupSelection {
                    unused,
                    categories: vec![StorageCategory::Database],
                    ..Default::default()
                },
                Vec::new(),
                storage.exclusive().await.expect("lease"),
            )
            .await
            .expect("data cleanup");
        let mut inspection = SqliteConnection::connect_with(
            &SqliteConnectOptions::new()
                .filename(database.database_path())
                .read_only(true),
        )
        .await
        .expect("inspect persisted cleanup");
        let preference: Option<String> =
            sqlx::query_scalar("SELECT value FROM settings WHERE key='saved-preference'")
                .fetch_optional(&mut inspection)
                .await
                .expect("saved preference");
        inspection.close().await.expect("close inspection");
        assert_eq!(preference.as_deref(), Some("keep preference"));
        assert!(
            !result.restart_required,
            "data cleanup keeps configuration usable"
        );
        assert!(!database.pool().is_closed());
        assert_eq!(result.failed_files, 0);
        assert_eq!(configuration(&database).await, before);
        for table in [
            "sessions",
            "messages",
            "message_parts",
            "session_pending_messages",
            "session_turns",
            "session_turn_attempts",
            "usage_daily_rollups",
            "quick_search_click_stats",
        ] {
            let count: i64 =
                sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT count(*) FROM {table}")))
                    .fetch_one(database.pool())
                    .await
                    .expect("remaining data");
            assert_eq!(count, 0, "{table}");
        }
        let parts = &result
            .summary
            .categories
            .iter()
            .find(|category| category.id == StorageCategory::Database)
            .expect("database accounting")
            .parts;
        let settings = parts
            .iter()
            .find(|part| part.id == StoragePart::Settings)
            .expect("settings accounting");
        assert!(settings.bytes > 0);
        assert_eq!(settings.reclaimable_bytes, 0);
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_browser_settings_when_cleaning_all_browser_data_then_preferences_survive_in_each_location(
) {
    for custom in [false, true] {
        let (root, database, storage) = fixture().await;
        seed_configuration(&database).await;
        let browser = root.path().join(if custom {
            "configured-browser"
        } else {
            "data/browser-data"
        });
        if custom {
            sqlx::query("UPDATE settings SET value=? WHERE key='browser_settings'")
                .bind(serde_json::json!({"browserDataPath":browser,"headless":false}).to_string())
                .execute(database.pool())
                .await
                .expect("configured profile");
        }
        let before = configuration(&database).await;
        let preserved = [
            "Default/Preferences",
            "Default/Secure Preferences",
            "Local State",
            "Default/Bookmarks",
        ];
        let removed = [
            "Default/Cache/Cache_Data/data",
            "Default/Network/Cookies",
            "Default/History",
        ];
        for name in preserved.iter().chain(&removed) {
            let path = browser.join(name);
            fs::create_dir_all(path.parent().expect("parent")).expect("browser directory");
            fs::write(path, vec![7; 8192]).expect("browser file");
        }
        let summary = storage.scan(Vec::new()).await.expect("usage");
        let browser_usage = summary
            .categories
            .iter()
            .find(|category| category.id == StorageCategory::Browser)
            .expect("browser usage");
        let settings = browser_usage
            .parts
            .iter()
            .find(|part| part.id == StoragePart::BrowserPreferences)
            .expect("preferences usage");
        assert_eq!(settings.file_count, preserved.len());
        assert!(settings.bytes > 0);
        assert_eq!(settings.reclaimable_bytes, 0);
        let result = selected_cleanup(&storage, vec![StorageCategory::Browser])
            .await
            .expect("browser cleanup");
        for name in preserved {
            assert_eq!(
                fs::read(browser.join(name)).expect("browser preferences retained"),
                vec![7; 8192],
                "{name}"
            );
        }
        assert!(removed.iter().all(|name| !browser.join(name).exists()));
        assert_eq!(result.removed_files, removed.len());
        assert_eq!(result.failed_files, 0);
        assert_eq!(configuration(&database).await, before);
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_legacy_settings_parts_when_mixed_with_data_cleanup_then_the_entire_request_is_refused(
) {
    let (root, database, storage) = fixture().await;
    seed_configuration(&database).await;
    seed_history(&database).await;
    let before = configuration(&database).await;
    let preference = root.path().join("data/browser-data/Default/Preferences");
    let log = root.path().join("logs/TouchAI_saved.log");
    for path in [&preference, &log] {
        fs::create_dir_all(path.parent().expect("parent")).expect("directory");
        fs::write(path, b"retained content").expect("fixture file");
    }
    for (category, part) in [
        ("database", "settings"),
        ("database", "preferences"),
        ("database", "models"),
        ("database", "tool_settings"),
        ("browser", "browser_preferences"),
    ] {
        let mut parts = serde_json::Map::new();
        parts.insert(category.into(), serde_json::json!([part]));
        let selection = serde_json::from_value(serde_json::json!({
            "unused":true,"categories":["database","browser","logs"],"parts":parts
        }))
        .expect("legacy payload remains readable");
        let result = storage
            .cleanup_selected(
                selection,
                Vec::new(),
                storage.exclusive().await.expect("lease"),
            )
            .await;
        assert_eq!(
            result.expect_err("settings cannot be cleaned"),
            "storage_settings_protected",
            "{part}"
        );
        assert_eq!(configuration(&database).await, before);
        assert_eq!(
            fs::read(&preference).expect("preferences retained"),
            b"retained content"
        );
        assert_eq!(
            fs::read(&log).expect("uncommitted log cleanup"),
            b"retained content"
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
                .fetch_one(database.pool())
                .await
                .expect("history retained"),
            1
        );
    }
    selected_cleanup(&storage, vec![StorageCategory::Logs])
        .await
        .expect("valid cleanup after refusal");
    assert!(!log.exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_legacy_settings_item_filters_when_cleaning_then_the_settings_request_is_refused(
) {
    let (_root, database, storage) = fixture().await;
    seed_configuration(&database).await;
    let before = configuration(&database).await;
    for field in ["items", "excludedItems", "itemPeriods", "partAgeRanges"] {
        let value = match field {
            "itemPeriods" => serde_json::json!([{"start":0,"end":null}]),
            "partAgeRanges" => serde_json::json!(["last_7_days"]),
            _ => serde_json::json!(["legacy-preference"]),
        };
        let mut payload = serde_json::json!({"unused":false,"categories":["browser"]});
        payload[field] = serde_json::json!({"browser_preferences":value});
        let selection = serde_json::from_value(payload).expect("legacy filter payload");
        let result = storage
            .cleanup_selected(
                selection,
                Vec::new(),
                storage.exclusive().await.expect("lease"),
            )
            .await;
        assert_eq!(
            result.expect_err("settings cannot be cleaned"),
            "storage_settings_protected",
            "{field}"
        );
        assert_eq!(configuration(&database).await, before);
    }
    database.pool().close().await;
}
