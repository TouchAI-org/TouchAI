use super::*;
use crate::core::database::types::{DatabaseImportMode, DatabaseImportRequest};

#[tokio::test]
async fn user_given_monthly_logs_across_pages_when_combining_a_month_an_extra_file_and_an_exclusion_then_only_the_exact_selection_is_removed(
) {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("logs");
    fs::create_dir_all(&directory).unwrap();
    for index in 0..62 {
        let path = directory.join(format!("month-{index}.log"));
        fs::write(&path, vec![7; 8192]).unwrap();
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(
                SystemTime::UNIX_EPOCH
                    + Duration::from_secs(if index < 60 {
                        1_730_000_000
                    } else {
                        1_733_000_000
                    }),
            ))
            .unwrap();
    }
    let query = serde_json::from_value(serde_json::json!({
        "category":"logs", "part":"activity", "periodBoundaries":[1_729_000_000,1_732_000_000],
        "period":{"start":1_729_000_000,"end":1_732_000_000}
    }))
    .expect("calendar groups are a supported listing scope");
    let page = storage.list_items(query, Vec::new()).await.unwrap();
    let json = serde_json::to_value(&page).unwrap();
    assert_eq!(page.total, 60);
    assert_eq!(page.items.len(), 50);
    let month = json["groups"]
        .as_array()
        .unwrap()
        .iter()
        .find(|group| group["start"] == 1_729_000_000)
        .unwrap();
    assert_eq!(month["total"], 60);
    assert!(month["bytes"].as_u64().unwrap() > 0);
    let keep = &page.items[0];
    let recent = storage.list_items(serde_json::from_value(serde_json::json!({"category":"logs","part":"activity","period":{"start":1_732_000_000,"end":null}})).unwrap(), Vec::new()).await.unwrap();
    let extra = recent
        .items
        .iter()
        .find(|item| item.name == "month-60.log")
        .unwrap();
    let selection = serde_json::from_value(serde_json::json!({
        "unused":false,"categories":["logs"],"parts":{"logs":["activity"]},
        "itemPeriods":{"activity":[{"start":1_729_000_000,"end":1_732_000_000}]},
        "excludedItems":{"activity":[keep.id]}, "items":{"activity":[extra.id]}
    }))
    .expect("a calendar group can exclude an individual item");
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert!(directory.join(&keep.name).exists());
    assert!(!directory.join("month-60.log").exists());
    assert!(directory.join("month-61.log").exists());
    assert_eq!(fs::read_dir(directory).unwrap().count(), 2);
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_sessions_in_different_months_when_cleaning_one_month_then_keeps_other_conversations_and_settings(
) {
    let (_root, database, storage) = fixture().await;
    seed_project(&database).await;
    sqlx::query("UPDATE sessions SET last_message_at='2024-10-15 12:00:00' WHERE id=1")
        .execute(database.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE sessions SET last_message_at='2024-11-15 12:00:00' WHERE id=2")
        .execute(database.pool())
        .await
        .unwrap();
    let selection = serde_json::from_value(serde_json::json!({
        "unused":false,"categories":["database"],"parts":{"database":["sessions"]},
        "itemPeriods":{"sessions":[{"start":1727740800,"end":1730419200}]}
    }))
    .expect("month-scoped history cleanup is supported");
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT id FROM sessions")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        2
    );
    assert!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM settings")
            .fetch_one(database.pool())
            .await
            .unwrap()
            > 0
    );
    assert_integrity(&database).await;
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_skill_with_files_in_two_months_when_selecting_its_newest_month_then_removes_the_entire_skill(
) {
    let (root, database, storage) = fixture().await;
    let skill = root.path().join("skills/calendar-review");
    fs::create_dir_all(&skill).unwrap();
    for (name, timestamp) in [("SKILL.md", 1_730_000_000), ("reference.md", 1_733_000_000)] {
        let path = skill.join(name);
        fs::write(&path, b"fixture").unwrap();
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(timestamp)),
            )
            .unwrap();
    }
    let page = storage.list_items(serde_json::from_value(serde_json::json!({"category":"assets","part":"skills","periodBoundaries":[1_732_000_000]})).unwrap(), Vec::new()).await.unwrap();
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.items[0].file_count, 2);
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["assets"],"parts":{"assets":["skills"]},"itemPeriods":{"skills":[{"start":1_732_000_000,"end":null}]}})).unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert!(!skill.join("SKILL.md").exists());
    assert!(!skill.join("reference.md").exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_files_on_calendar_boundaries_when_cleaning_a_month_then_includes_its_start_but_preserves_the_next_month(
) {
    let (root, database, storage) = fixture().await;
    let directory = root.path().join("logs");
    fs::create_dir_all(&directory).unwrap();
    for (name, timestamp) in [
        ("before.log", 1_729_999_999),
        ("start.log", 1_730_000_000),
        ("end.log", 1_732_000_000),
    ] {
        let path = directory.join(name);
        fs::write(&path, b"boundary").unwrap();
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(timestamp)),
            )
            .unwrap();
    }
    let invalid = serde_json::from_value(serde_json::json!({"unused":false,"categories":["logs"],"parts":{"logs":["activity"]},"itemPeriods":{"activity":[{"start":20,"end":10}]}})).unwrap();
    assert!(storage
        .cleanup_selected(invalid, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .is_err());
    assert_eq!(fs::read_dir(&directory).unwrap().count(), 3);
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["logs"],"parts":{"logs":["activity"]},"itemPeriods":{"activity":[{"start":1_730_000_000,"end":1_732_000_000}]}})).unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert!(directory.join("before.log").exists());
    assert!(!directory.join("start.log").exists());
    assert!(directory.join("end.log").exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_custom_resource_locations_when_cleaning_old_drivers_then_keeps_active_versions_and_unrelated_files(
) {
    let (root, database, storage) = fixture().await;
    let custom = root.path().join("custom/computer-use-drivers");
    let driver = custom.join("cua-driver");
    for relative in ["1.0.0/driver.exe", "2.0.0/driver.exe"] {
        let path = driver.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![3; 8192]).unwrap();
    }
    fs::write(driver.join("current.json"), br#"{"version":"2.0.0"}"#).unwrap();
    fs::write(custom.join("personal-notes.txt"), b"keep").unwrap();
    sqlx::query("INSERT INTO settings(key,value) VALUES('computer_use.driver_directory',?)")
        .bind(custom.to_string_lossy().as_ref())
        .execute(database.pool())
        .await
        .unwrap();
    let summary = storage.scan(Vec::new()).await.unwrap();
    assert_eq!(
        summary
            .categories
            .iter()
            .find(|category| category.id == StorageCategory::Assets)
            .unwrap()
            .parts
            .iter()
            .find(|part| part.id == StoragePart::RetiredDrivers)
            .unwrap()
            .file_count,
        1
    );
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["assets"],"parts":{"assets":["retired_drivers"]}})).unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert!(!driver.join("1.0.0/driver.exe").exists());
    assert!(driver.join("2.0.0/driver.exe").exists());
    assert_eq!(
        fs::read(custom.join("personal-notes.txt")).unwrap(),
        b"keep"
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_model_usage_and_search_statistics_when_resetting_models_then_search_and_new_usage_remain_correct(
) {
    let (_root, database, storage) = fixture().await;
    seed_project(&database).await;
    cleanup_parts(&storage, vec![StoragePart::ModelUsage]).await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        database.storage_artifact("rollup.sql").unwrap(),
    ))
    .execute(database.pool())
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(click_count) FROM quick_search_click_stats")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        5
    );
    sqlx::query("INSERT INTO session_turns(task_id,prompt_snapshot_json,status,input_tokens,model_name,provider_name,created_at) VALUES('new','{}','completed',42,'Project model','Project provider','2020-01-01 00:00:00')").execute(database.pool()).await.unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        database.storage_artifact("rollup.sql").unwrap(),
    ))
    .execute(database.pool())
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        42
    );
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_reset_usage_in_a_backup_when_restoring_twice_then_never_subtracts_the_same_totals_twice(
) {
    let (root, database, storage) = fixture().await;
    seed_project(&database).await;
    cleanup_parts(&storage, vec![StoragePart::ModelUsage]).await;
    let archive = root.path().join("reset-usage.zip");
    database
        .export_scoped_backup(&archive, &storage.cache, DatabaseImportMode::ChatOnly)
        .await
        .unwrap();
    let (_target_root, target, target_storage) = fixture().await;
    target
        .import_full_backup(
            DatabaseImportRequest {
                source_path: archive.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::ChatOnly,
            },
            &target_storage.cache,
        )
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
            .fetch_one(target.pool())
            .await
            .unwrap(),
        0
    );
    let repeat = target
        .import_full_backup(
            DatabaseImportRequest {
                source_path: archive.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::ChatOnly,
            },
            &target_storage.cache,
        )
        .await;
    assert!(repeat.is_err());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
            .fetch_one(target.pool())
            .await
            .unwrap(),
        0
    );
    assert_integrity(&target).await;
    target.pool().close().await;
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_a_recording_spanning_dates_when_cleaning_old_tasks_then_keeps_the_entire_recent_task(
) {
    let (root, database, storage) = fixture().await;
    let run = storage
        .cache
        .join("computer-use-trajectories/cua-driver")
        .join(format!("recording-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&run).unwrap();
    for (name, days) in [("first.png", 100), ("last.png", 1)] {
        let path = run.join(name);
        fs::write(&path, vec![1; 8192]).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(SystemTime::now() - Duration::from_secs(days * 86400)),
            )
            .unwrap();
    }
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["recordings"],"ageRanges":{"recordings":["older_than_90"]}})).unwrap();
    let result = storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(result.removed_files, 0);
    assert!(run.join("first.png").exists());
    assert!(run.join("last.png").exists());
    database.pool().close().await;
    drop(root);
}

#[tokio::test]
async fn user_given_settings_and_usage_when_resetting_preferences_then_refuses_and_keeps_all_content(
) {
    let (_root, database, storage) = fixture().await;
    seed_project(&database).await;
    sqlx::raw_sql("INSERT INTO settings(key,value) VALUES('browser_settings','{}'),('computer_use.driver','cua-driver'); INSERT INTO providers(name,driver,api_endpoint,logo) VALUES('Saved provider','openai','https://example.invalid','');").execute(database.pool()).await.unwrap();
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["database"],"parts":{"database":["preferences"]}})).expect("legacy preferences payload");
    let error = storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .expect_err("preferences are protected");
    assert_eq!(error, "storage_settings_protected");
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT value FROM settings WHERE key='project-preference'"
        )
        .fetch_one(database.pool())
        .await
        .unwrap(),
        "source"
    );
    let mut connection = SqliteConnection::connect_with(
        &SqliteConnectOptions::new().filename(database.database_path()),
    )
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM settings WHERE key IN ('browser_settings','computer_use.driver')"
        )
        .fetch_one(&mut connection)
        .await
        .unwrap(),
        2
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM providers WHERE name='Saved provider'")
            .fetch_one(&mut connection)
            .await
            .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
            .fetch_one(&mut connection)
            .await
            .unwrap(),
        2
    );
    connection.close().await.unwrap();
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_usage_and_unselected_unused_files_when_clearing_usage_then_keeps_the_files() {
    let (root, database, storage) = fixture().await;
    seed_project(&database).await;
    let source = root.path().join("keep.txt");
    fs::write(&source, b"unselected attachment").unwrap();
    let published = storage
        .publish_attachment("file".into(), source, None)
        .await
        .unwrap();
    cleanup_parts(&storage, vec![StoragePart::Usage]).await;
    assert!(Path::new(&published.path).exists());
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_two_conversations_when_selecting_one_then_keeps_the_other_and_shared_files() {
    let (root, database, storage) = fixture().await;
    seed_project(&database).await;
    let source = root.path().join("shared.png");
    fs::write(&source, vec![2; 8192]).unwrap();
    let (attachment, path) = attach(&database, &storage, &source).await;
    for message in [1, 2] {
        sqlx::query("INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(?,'attachment','',?,1)")
        .bind(message).bind(serde_json::json!({"attachmentId":attachment}).to_string()).execute(database.pool()).await.unwrap();
    }
    let page = storage
        .list_items(
            serde_json::from_value(serde_json::json!({"category":"database","part":"sessions"}))
                .unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(page.total, 2);
    assert!(page.items.iter().all(|item| item.bytes > 0));
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["database"],"parts":{"database":["sessions"]},"items":{"sessions":["session:1"]}})).unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT id FROM sessions")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        2
    );
    assert!(path.exists());
    assert_integrity(&database).await;
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_old_and_recent_calls_when_cleaning_old_details_then_keeps_messages_and_daily_usage(
) {
    let (_root, database, storage) = fixture().await;
    seed_project(&database).await;
    sqlx::query("INSERT INTO session_turns(id,session_id,task_id,prompt_snapshot_json,status,input_tokens,model_name,provider_name) VALUES(2,2,'recent','{}','completed',80,'Project model','Project provider')").execute(database.pool()).await.unwrap();
    let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["database"],"parts":{"database":["turns"]},"partAgeRanges":{"turns":["older_than_90"]}})).unwrap();
    storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        database.storage_artifact("rollup.sql").unwrap(),
    ))
    .execute(database.pool())
    .await
    .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT id FROM session_turns")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        200
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM messages")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        2
    );
    assert_integrity(&database).await;
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_files_and_an_invalid_item_when_confirming_then_no_files_are_removed_and_a_valid_selection_can_follow(
) {
    let (root, database, storage) = fixture().await;
    let mut paths = Vec::new();
    for name in ["one", "two"] {
        let source = root.path().join(name);
        fs::write(&source, name).unwrap();
        paths.push(
            storage
                .publish_attachment("file".into(), source, None)
                .await
                .unwrap()
                .path,
        );
    }
    let page = storage
        .list_items(
            serde_json::from_value(
                serde_json::json!({"category":"attachments","part":"documents"}),
            )
            .unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(page.total, 2);
    for (id, valid) in [
        ("../../outside".to_string(), false),
        (page.items[0].id.clone(), true),
    ] {
        let selection = serde_json::from_value(serde_json::json!({"unused":false,"categories":["attachments"],"parts":{"attachments":["documents"]},"items":{"documents":[id]}})).unwrap();
        let result = storage
            .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
            .await;
        assert_eq!(result.is_ok(), valid);
        assert_eq!(
            paths.iter().filter(|path| Path::new(path).exists()).count(),
            if valid { 1 } else { 2 }
        );
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_images_and_documents_when_cleaning_two_time_bands_then_keeps_other_types_and_ages(
) {
    let (root, database, storage) = fixture().await;
    let mut saved = Vec::new();
    for (index, age, kind) in [
        (1, 1, "image"),
        (2, 14, "image"),
        (3, 50, "image"),
        (4, 100, "image"),
        (5, 100, "file"),
    ] {
        let source = root.path().join(format!("original-{index}"));
        fs::write(&source, vec![index as u8; 8192]).unwrap();
        let published = storage
            .publish_attachment(kind.into(), source.clone(), None)
            .await
            .unwrap();
        let path = PathBuf::from(published.path);
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(
                fs::FileTimes::new()
                    .set_modified(SystemTime::now() - Duration::from_secs(age * 86400)),
            )
            .unwrap();
        files::mark_immutable(&path).unwrap();
        saved.push((path, source, index));
    }
    let selection: StorageCleanupSelection = serde_json::from_value(serde_json::json!({
        "unused": false, "categories": ["attachments"], "parts": {"attachments": ["images"]},
        "ageRanges": {"attachments": ["days_7_to_30", "older_than_90"]}
    }))
    .expect("supported fine selection");
    let result = storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(result.failed_files, 0);
    assert_eq!(result.removed_files, 2);
    for (path, original, index) in saved {
        assert_eq!(path.exists(), ![2, 4].contains(&index));
        assert_eq!(fs::read(original).unwrap(), vec![index as u8; 8192]);
    }
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_browser_cache_and_login_data_when_cleaning_cache_then_keeps_login_history_and_preferences(
) {
    let (root, database, storage) = fixture().await;
    let names = [
        "Default/Cache/Cache_Data/item",
        "Default/Network/Cookies",
        "Default/History",
        "Default/Preferences",
    ];
    for name in names {
        let path = root.path().join("data/browser-data").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, name.as_bytes()).unwrap();
    }
    let selection: StorageCleanupSelection = serde_json::from_value(serde_json::json!({
        "unused": false, "categories": ["browser"], "parts": {"browser": ["browser_cache"]}
    }))
    .expect("supported browser category");
    let result = storage
        .cleanup_selected(selection, Vec::new(), storage.exclusive().await.unwrap())
        .await
        .unwrap();
    assert_eq!(result.removed_files, 1);
    for name in names.into_iter().skip(1) {
        assert_eq!(
            fs::read(root.path().join("data/browser-data").join(name)).unwrap(),
            name.as_bytes()
        );
    }
    database.pool().close().await;
}

async fn seed_project(database: &DatabaseRuntime) {
    sqlx::raw_sql(
        "INSERT INTO settings(key,value) VALUES('project-preference','source');
         INSERT INTO sessions(id,session_id,title,model) VALUES(1,'project-one','设计项目','fixture'),(2,'project-two','Research project','fixture');
         INSERT INTO messages(id,session_id,role) VALUES(1,1,'user'),(2,2,'assistant');
         INSERT INTO message_parts(message_id,type,content,sort_order) VALUES(1,'text','保留项目需求与分析',0),(2,'text','Keep project conclusions',0);
         INSERT INTO session_turns(id,session_id,task_id,prompt_snapshot_json,status,input_tokens,output_tokens,model_name,provider_name,created_at)
         VALUES(1,1,'project-turn','{}','completed',120,30,'Project model','Project provider','2020-01-01 00:00:00');
         INSERT INTO session_turn_attempts(turn_id,attempt_index,status,checkpoint_json,delivery_manifest_json,input_tokens,output_tokens)
         VALUES(1,1,'completed','{}','{}',120,30);
         INSERT INTO quick_search_click_stats(query_norm,path_norm,click_count) VALUES('project','/project/design',5);",
    )
    .execute(database.pool())
    .await
    .expect("realistic saved project");
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        database.storage_artifact("rollup.sql").unwrap(),
    ))
    .execute(database.pool())
    .await
    .expect("saved daily usage");
}

async fn cleanup_parts(storage: &StorageRuntime, parts: Vec<StoragePart>) -> StorageCleanupResult {
    storage
        .cleanup_selected(
            StorageCleanupSelection {
                categories: vec![StorageCategory::Database],
                parts: HashMap::from([(StorageCategory::Database, parts)]),
                ..Default::default()
            },
            Vec::new(),
            storage.exclusive().await.expect("maintenance lease"),
        )
        .await
        .expect("selected database scopes can be cleaned")
}

async fn assert_integrity(database: &DatabaseRuntime) {
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(database.pool())
        .await
        .expect("foreign keys")
        .is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
            .fetch_one(database.pool())
            .await
            .expect("database integrity"),
        "ok"
    );
}

#[tokio::test]
async fn user_given_all_data_scopes_when_cleaning_each_subset_then_only_selected_content_is_removed(
) {
    let choices = [
        StoragePart::Usage,
        StoragePart::Turns,
        StoragePart::Sessions,
    ];
    for mask in 1..8 {
        let (_root, database, storage) = fixture().await;
        seed_project(&database).await;
        let selected: Vec<_> = choices
            .iter()
            .enumerate()
            .filter(|(index, _)| mask & (1 << index) != 0)
            .map(|(_, part)| *part)
            .collect();
        let result = cleanup_parts(&storage, selected.clone()).await;
        assert_eq!(result.failed_files, 0, "{selected:?}");
        assert!(!result.restart_required);
        let mut connection = SqliteConnection::connect_with(
            &SqliteConnectOptions::new()
                .filename(database.database_path())
                .read_only(true),
        )
        .await
        .expect("inspect persisted cleanup");
        for (scope, query, expected) in [
            (
                StoragePart::Settings,
                "SELECT count(*) FROM settings WHERE key='project-preference'",
                1,
            ),
            (StoragePart::Sessions, "SELECT count(*) FROM sessions", 2),
            (
                StoragePart::Sessions,
                "SELECT count(*) FROM message_parts WHERE type='text'",
                2,
            ),
            (StoragePart::Turns, "SELECT count(*) FROM session_turns", 1),
            (
                StoragePart::Turns,
                "SELECT count(*) FROM session_turn_attempts",
                1,
            ),
            (
                StoragePart::Usage,
                "SELECT coalesce(sum(input_tokens),0) FROM usage_daily_rollups",
                120,
            ),
            (
                StoragePart::Usage,
                "SELECT coalesce(sum(click_count),0) FROM quick_search_click_stats",
                5,
            ),
        ] {
            let actual: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(query))
                .fetch_one(&mut connection)
                .await
                .expect("persisted scope");
            assert_eq!(
                actual,
                if selected.contains(&scope) {
                    0
                } else {
                    expected
                },
                "{selected:?}: {query}"
            );
        }
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&mut connection)
            .await
            .unwrap()
            .is_empty());
        assert_eq!(
            sqlx::query_scalar::<_, String>("PRAGMA integrity_check")
                .fetch_one(&mut connection)
                .await
                .unwrap(),
            "ok"
        );
        connection.close().await.unwrap();
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_usage_excluded_when_clearing_history_then_keeps_usage_after_reopening() {
    let (_root, database, storage) = fixture().await;
    seed_project(&database).await;
    cleanup_parts(&storage, vec![StoragePart::Sessions, StoragePart::Turns]).await;
    let mut connection = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(database.database_path())
            .read_only(true),
    )
    .await
    .unwrap();
    let usage: (i64, i64) =
        sqlx::query_as("SELECT request_count,input_tokens FROM usage_daily_rollups")
            .fetch_one(&mut connection)
            .await
            .expect("unselected usage remains after restart");
    assert_eq!(usage, (1, 120));
    connection.close().await.unwrap();
    database.pool().close().await;
}

#[tokio::test]
async fn user_given_current_and_legacy_drivers_when_cleaning_one_resource_scope_then_keeps_every_other_resource(
) {
    for selected in [StoragePart::Fonts, StoragePart::Drivers] {
        let (root, database, storage) = fixture().await;
        let resources = [
            ("assets/font/SourceHanSerif.woff2", StoragePart::Fonts),
            ("assets/bin/rtk.exe", StoragePart::ToolBinaries),
            (
                "assets/bin/computer-use-drivers/cua-driver/1.0/driver.exe",
                StoragePart::Drivers,
            ),
            (
                "assets/bin/computer-use-drivers/agent-desktop/driver.exe",
                StoragePart::Drivers,
            ),
            ("computer-use/legacy/driver.exe", StoragePart::Drivers),
        ];
        for (relative, _) in resources {
            let path = root.path().join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, vec![23_u8; 8192]).unwrap();
        }
        let summary = storage.scan(Vec::new()).await.unwrap();
        let assets = summary
            .categories
            .iter()
            .find(|item| item.id == StorageCategory::Assets)
            .unwrap();
        assert_eq!(
            assets
                .parts
                .iter()
                .find(|part| part.id == StoragePart::Drivers)
                .unwrap()
                .file_count,
            3
        );
        assert_eq!(
            assets
                .parts
                .iter()
                .find(|part| part.id == StoragePart::Fonts)
                .unwrap()
                .file_count,
            1
        );
        let result = storage
            .cleanup_selected(
                StorageCleanupSelection {
                    categories: vec![StorageCategory::Assets],
                    parts: HashMap::from([(StorageCategory::Assets, vec![selected])]),
                    ..Default::default()
                },
                Vec::new(),
                storage.exclusive().await.unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(result.failed_files, 0);
        for (relative, owner) in resources {
            let path = root.path().join(relative);
            assert_eq!(path.exists(), owner != selected, "{selected:?}: {relative}");
            if owner != selected {
                assert_eq!(fs::read(path).unwrap(), vec![23_u8; 8192]);
            }
        }
        database.pool().close().await;
    }
}

#[tokio::test]
async fn user_given_mixed_age_logs_when_selecting_each_type_and_range_then_preserves_unselected_files(
) {
    for days in [7_u32, 30, 90] {
        for scope in [None, Some(LogScope::Activity), Some(LogScope::Crashes)] {
            let (root, database, storage) = fixture().await;
            let mut logs = Vec::new();
            for age in [1_u64, 8, 31, 91] {
                for crash in [false, true] {
                    let path = root.path().join(if crash {
                        format!("logs/crashes/TouchAI_{age}.txt")
                    } else {
                        format!("logs/TouchAI_{age}.log")
                    });
                    fs::create_dir_all(path.parent().unwrap()).unwrap();
                    fs::write(&path, vec![age as u8; 8192]).unwrap();
                    fs::File::options()
                        .write(true)
                        .open(&path)
                        .unwrap()
                        .set_times(
                            fs::FileTimes::new()
                                .set_modified(SystemTime::now() - Duration::from_secs(age * 86400)),
                        )
                        .unwrap();
                    logs.push((path, age, crash));
                }
            }
            let keep = storage.cache.join("computer-use-trajectories/saved.json");
            fs::create_dir_all(keep.parent().unwrap()).unwrap();
            fs::write(&keep, b"saved task").unwrap();
            let result = storage
                .cleanup_selected(
                    StorageCleanupSelection {
                        categories: vec![StorageCategory::Logs],
                        older_than_days: HashMap::from([(StorageCategory::Logs, days)]),
                        log_scope: scope,
                        ..Default::default()
                    },
                    Vec::new(),
                    storage.exclusive().await.unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(result.failed_files, 0);
            let mut expected_removed = 0;
            for (path, age, crash) in logs {
                let selected_type = match scope {
                    None => true,
                    Some(LogScope::Activity) => !crash,
                    Some(LogScope::Crashes) => crash,
                };
                let removed = age > u64::from(days) && selected_type;
                assert_eq!(path.exists(), !removed, "{days}: {scope:?}: {path:?}");
                if removed {
                    expected_removed += 1;
                } else {
                    assert_eq!(fs::read(path).unwrap(), vec![age as u8; 8192]);
                }
            }
            assert_eq!(result.removed_files, expected_removed);
            assert_eq!(fs::read(keep).unwrap(), b"saved task");
            database.pool().close().await;
        }
    }
}

#[tokio::test]
async fn user_given_a_shared_project_when_backing_up_cleaning_and_restoring_twice_then_can_move_it_again_without_losing_content(
) {
    let (root, database, storage) = fixture().await;
    seed_project(&database).await;
    let source = root.path().join("用户原件.png");
    let bytes = vec![67_u8; 2 * 1024 * 1024];
    fs::write(&source, &bytes).unwrap();
    let (attachment, cached) = attach(&database, &storage, &source).await;
    for message in [1, 2] {
        sqlx::query(
            "INSERT INTO message_parts(message_id,type,content,data,sort_order) VALUES(?,'attachment','',?,1)",
        )
        .bind(message)
        .bind(serde_json::json!({"attachmentId": attachment}).to_string())
        .execute(database.pool())
        .await
        .unwrap();
    }
    let hash = cached.file_name().unwrap().to_string_lossy();
    for position in 0..12 {
        sqlx::query("INSERT INTO session_pending_messages(id,session_id,position,prompt,payload_json) VALUES(?,1,?,? ,?)")
            .bind(format!("project-queued-{position}")).bind(position).bind(format!("后续任务 {position}"))
            .bind(serde_json::json!({"attachments":[{"hash":hash,"type":"image","name":"项目.png","originPath":source}]}).to_string())
            .execute(database.pool()).await.unwrap();
    }
    let archive = root.path().join("项目备份.zip");
    database
        .export_scoped_backup(&archive, &storage.cache, DatabaseImportMode::Full)
        .await
        .unwrap();
    let archive_hash = files::sha256_file(&archive).unwrap();
    cleanup_parts(
        &storage,
        vec![
            StoragePart::Sessions,
            StoragePart::Turns,
            StoragePart::Usage,
        ],
    )
    .await;
    sqlx::query("UPDATE settings SET value='local-newer' WHERE key='project-preference'")
        .execute(database.pool())
        .await
        .unwrap();
    for _ in 0..2 {
        database
            .import_full_backup(
                DatabaseImportRequest {
                    source_path: archive.to_string_lossy().into_owned(),
                    mode: DatabaseImportMode::ChatOnly,
                },
                &storage.cache,
            )
            .await
            .unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions")
                .fetch_one(database.pool())
                .await
                .unwrap(),
            2
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turns")
                .fetch_one(database.pool())
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT sum(input_tokens) FROM usage_daily_rollups")
                .fetch_one(database.pool())
                .await
                .unwrap(),
            120
        );
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT value FROM settings WHERE key='project-preference'"
            )
            .fetch_one(database.pool())
            .await
            .unwrap(),
            "local-newer"
        );
        let prompts: Vec<(i64, String)> = sqlx::query_as(
            "SELECT position,prompt FROM session_pending_messages ORDER BY position",
        )
        .fetch_all(database.pool())
        .await
        .unwrap();
        assert_eq!(
            prompts,
            (0..12)
                .map(|position| (position, format!("后续任务 {position}")))
                .collect::<Vec<_>>()
        );
        assert_eq!(fs::read(&cached).unwrap(), bytes);
        assert_integrity(&database).await;
    }
    assert_eq!(files::sha256_file(&archive).unwrap(), archive_hash);
    assert_eq!(fs::read(&source).unwrap(), bytes);
    selected_cleanup(&storage, vec![StorageCategory::Attachments])
        .await
        .unwrap();
    assert!(!cached.exists());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM message_parts WHERE type='text'")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_pending_messages")
            .fetch_one(database.pool())
            .await
            .unwrap(),
        12
    );
    let cleaned = root.path().join("清理后备份.zip");
    database
        .export_scoped_backup(&cleaned, &storage.cache, DatabaseImportMode::ChatOnly)
        .await
        .unwrap();
    let (_target_root, target, target_storage) = fixture().await;
    target
        .import_full_backup(
            DatabaseImportRequest {
                source_path: cleaned.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::ChatOnly,
            },
            &target_storage.cache,
        )
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM attachments")
            .fetch_one(target.pool())
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM message_parts WHERE type='text'")
            .fetch_one(target.pool())
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_pending_messages")
            .fetch_one(target.pool())
            .await
            .unwrap(),
        12
    );
    assert_integrity(&target).await;
    target.pool().close().await;
    database.pool().close().await;
}
