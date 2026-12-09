use super::*;
use sqlx::{Connection, SqliteConnection};

#[tokio::test]
async fn user_given_a_directory_as_database_path_when_opening_then_gets_a_prompt_sqlite_error() {
    let root = tempfile::tempdir().expect("private database root");
    let database_path = root.path().join("touchai.db");
    fs::create_dir(&database_path).expect("directory at database path");

    let result = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        create_sqlite_pool(&database_path),
    )
    .await
    .expect("a directory path must fail promptly");
    let error = result.expect_err("a directory cannot be opened as a database");

    assert!(error.contains("Failed to connect sqlite pool"));
    assert!(database_path.is_dir(), "the invalid path must be preserved");
}

#[cfg(feature = "ui-preview-webdriver")]
#[tokio::test]
async fn user_given_a_preview_recorded_from_another_checkout_when_loading_storage_then_uses_its_bundled_schema(
) {
    let contract = DatabaseContractSource::resolve().expect("preview database contract");
    let mut connection = SqliteConnection::connect(":memory:")
        .await
        .expect("private preview database");
    migrate_database(&mut connection, &contract)
        .await
        .expect("preview migrations");
    sqlx::query("INSERT INTO session_turns(task_id,prompt_snapshot_json,model_name,provider_name) VALUES('preview','{}','Retained model','Retained provider')")
        .execute(&mut connection)
        .await
        .expect("preview retains historical names");
    sqlx::raw_sql(sqlx::AssertSqlSafe(
        contract
            .read_text(&["artifacts", "storage", "rollup.sql"])
            .expect("matching storage SQL"),
    ))
    .execute(&mut connection)
    .await
    .expect("preview usage refresh");
    let names: (String, String) = sqlx::query_as(
        "SELECT model_name,provider_name FROM session_turns WHERE task_id='preview'",
    )
    .fetch_one(&mut connection)
    .await
    .expect("retained history");
    assert_eq!(names, ("Retained model".into(), "Retained provider".into()));
    connection.close().await.expect("closed preview fixture");
}

fn current_contract() -> DatabaseContractSource {
    DatabaseContractSource::from_root(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("desktop root")
            .join("src/database"),
    )
    .expect("database contract")
}

#[tokio::test]
async fn user_given_an_untyped_catalog_when_upgrading_then_retains_prices_and_fetches_types_on_the_next_check(
) {
    let current = current_contract();
    let (_root, previous) = copied_contract(&current, 8, false);
    let mut connection = SqliteConnection::connect(":memory:").await.unwrap();
    migrate_database(&mut connection, &previous).await.unwrap();
    sqlx::raw_sql("INSERT INTO llm_metadata(model_id,name,modalities,input_cost_per_million) VALUES('vector','Vector','{}','0.02'); INSERT INTO statistics(key,value) VALUES('model_metadata_source_etag','old-etag'),('model_metadata_last_checked_at','2099-01-01'),('unrelated','keep');")
        .execute(&mut connection).await.unwrap();
    migrate_database(&mut connection, &current).await.unwrap();
    let row: (Option<String>, String) = sqlx::query_as(
        "SELECT model_type,input_cost_per_million FROM llm_metadata WHERE model_id='vector'",
    )
    .fetch_one(&mut connection)
    .await
    .unwrap();
    assert_eq!(row, (None, "0.02".into()));
    let markers: Vec<(String, String)> = sqlx::query_as("SELECT key,value FROM statistics")
        .fetch_all(&mut connection)
        .await
        .unwrap();
    assert_eq!(markers, vec![("unrelated".into(), "keep".into())]);
    sqlx::query("UPDATE llm_metadata SET model_type='embedding'")
        .execute(&mut connection)
        .await
        .unwrap();
    migrate_database(&mut connection, &current).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT model_type FROM llm_metadata")
            .fetch_one(&mut connection)
            .await
            .unwrap(),
        "embedding"
    );
    connection.close().await.unwrap();
}

#[tokio::test]
async fn user_given_an_interrupted_catalog_upgrade_when_retrying_then_keeps_the_previous_cache_until_success(
) {
    let current = current_contract();
    let (_root, previous) = copied_contract(&current, 8, false);
    let mut connection = SqliteConnection::connect(":memory:").await.unwrap();
    migrate_database(&mut connection, &previous).await.unwrap();
    sqlx::raw_sql("INSERT INTO llm_metadata(model_id,name,modalities) VALUES('vector','Vector','{}'); INSERT INTO statistics(key,value) VALUES('model_metadata_source_etag','old-etag');")
        .execute(&mut connection).await.unwrap();
    let (_broken_root, broken) = copied_contract(&current, 9, true);
    assert!(migrate_database(&mut connection, &broken)
        .await
        .unwrap_err()
        .contains("missing_migration_fixture"));
    assert_eq!(
        sqlx::query_scalar::<_, String>(
            "SELECT value FROM statistics WHERE key='model_metadata_source_etag'"
        )
        .fetch_one(&mut connection)
        .await
        .unwrap(),
        "old-etag"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM migrations")
            .fetch_one(&mut connection)
            .await
            .unwrap(),
        8
    );
    migrate_database(&mut connection, &current).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT model_type FROM llm_metadata WHERE model_id='vector'"
        )
        .fetch_one(&mut connection)
        .await
        .unwrap(),
        None
    );
    connection.close().await.unwrap();
}

fn copied_contract(
    current: &DatabaseContractSource,
    count: usize,
    fail_last: bool,
) -> (tempfile::TempDir, DatabaseContractSource) {
    let parent = fs::canonicalize(std::env::temp_dir()).expect("physical fixture root");
    let root = tempfile::tempdir_in(parent).expect("private contract fixture");
    fs::create_dir_all(root.path().join("drizzle/meta")).expect("journal directory");
    fs::create_dir(root.path().join("artifacts")).expect("artifact directory");
    let mut journal: serde_json::Value = serde_json::from_str(
        &current
            .read_text(&["drizzle", "meta", "_journal.json"])
            .expect("journal"),
    )
    .expect("journal JSON");
    journal["entries"]
        .as_array_mut()
        .expect("entries")
        .truncate(count);
    for (index, entry) in journal["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .enumerate()
    {
        let tag = entry["tag"].as_str().expect("tag");
        let file = format!("{tag}.sql");
        let mut sql = current
            .read_text(&["drizzle", &file])
            .expect("migration SQL")
            .into_owned();
        if fail_last && index + 1 == count {
            sql.push_str("\n--> statement-breakpoint\nSELECT * FROM missing_migration_fixture;\n");
        }
        fs::write(root.path().join("drizzle").join(file), sql).expect("private migration copy");
    }
    fs::write(
        root.path().join("drizzle/meta/_journal.json"),
        serde_json::to_vec(&journal).expect("journal bytes"),
    )
    .expect("private journal");
    let contract =
        DatabaseContractSource::from_root(root.path().to_path_buf()).expect("private contract");
    (root, contract)
}

#[tokio::test]
async fn user_given_old_or_typed_catalog_backups_when_restoring_then_preserves_models_without_rewriting_the_source(
) {
    use crate::core::database::{
        types::{DatabaseImportMode, DatabaseImportRequest},
        DatabaseRuntime,
    };
    for typed in [false, true] {
        let root = tempfile::tempdir().unwrap();
        let source_path = root.path().join("source.db");
        let current = current_contract();
        let (_contract_root, contract) =
            copied_contract(&current, if typed { 9 } else { 8 }, false);
        let mut source = SqliteConnection::connect_with(
            &SqliteConnectOptions::new()
                .filename(&source_path)
                .create_if_missing(true),
        )
        .await
        .unwrap();
        migrate_database(&mut source, &contract).await.unwrap();
        sqlx::raw_sql("INSERT INTO touchai_meta(key,value) VALUES('app_id','touchai'); INSERT INTO providers(id,name,driver,api_endpoint,logo) VALUES(1,'Gateway','openai','https://fixture.invalid',''); INSERT INTO models(provider_id,name,model_id,is_custom_metadata,context_limit) VALUES(1,'Manual','vector',1,400); INSERT INTO llm_metadata(model_id,name,modalities,input_cost_per_million) VALUES('vector','Vector','{}','0.02'); INSERT INTO statistics(key,value) VALUES('model_metadata_source_etag','source-etag');")
            .execute(&mut source).await.unwrap();
        if typed {
            sqlx::query("UPDATE llm_metadata SET model_type='embedding'")
                .execute(&mut source)
                .await
                .unwrap();
        }
        source.close().await.unwrap();
        let original_bytes = fs::read(&source_path).unwrap();
        let target = DatabaseRuntime::initialize_for_tests(&root.path().join("target"))
            .await
            .unwrap();
        target
            .import_backup(DatabaseImportRequest {
                source_path: source_path.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::Full,
            })
            .await
            .unwrap();
        let expected_type = typed.then(|| "embedding".to_string());
        assert_eq!(
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT model_type FROM llm_metadata WHERE model_id='vector'"
            )
            .fetch_one(target.pool())
            .await
            .unwrap(),
            expected_type
        );
        assert_eq!(fs::read(&source_path).unwrap(), original_bytes);
        let exported = root.path().join("exported.db");
        target
            .export_backup(exported.to_str().unwrap())
            .await
            .unwrap();
        let restored = DatabaseRuntime::initialize_for_tests(&root.path().join("restored"))
            .await
            .unwrap();
        restored
            .import_backup(DatabaseImportRequest {
                source_path: exported.to_string_lossy().into_owned(),
                mode: DatabaseImportMode::Full,
            })
            .await
            .unwrap();
        assert_eq!(sqlx::query_as::<_, (Option<String>, String)>("SELECT model_type,input_cost_per_million FROM llm_metadata WHERE model_id='vector'")
            .fetch_one(restored.pool()).await.unwrap(), (expected_type, "0.02".into()));
        assert_eq!(
            sqlx::query_as::<_, (i64, i64)>(
                "SELECT is_custom_metadata,context_limit FROM models WHERE model_id='vector'"
            )
            .fetch_one(restored.pool())
            .await
            .unwrap(),
            (1, 400)
        );
        restored.pool().close().await;
        target.pool().close().await;
    }
}

async fn legacy_history(connection: &mut SqliteConnection, current: &DatabaseContractSource) {
    let (_root, previous) = copied_contract(current, 6, false);
    migrate_database(connection, &previous)
        .await
        .expect("previous schema");
    sqlx::raw_sql("INSERT INTO providers(id,name,driver,api_endpoint,logo) VALUES(1,'Historical provider','openai','http://fixture.invalid',''); INSERT INTO models(id,provider_id,name,model_id) VALUES(1,1,'Historical model','fixture'); INSERT INTO session_turns(id,model_id,task_id,prompt_snapshot_json,input_tokens,total_cost_micros) VALUES(55,1,'historical-task','{\"userPrompt\":\"retained prompt\"}',120,250000); INSERT INTO session_turn_attempts(id,turn_id,attempt_index,checkpoint_json,delivery_manifest_json) VALUES(77,55,1,'{\"iteration\":2}','{}'); UPDATE sqlite_sequence SET seq=1000 WHERE name='session_turns';")
        .execute(connection).await.expect("historical fixture");
}

#[tokio::test]
async fn user_given_existing_retry_records_when_upgrading_then_keeps_content_usage_and_identity_after_model_deletion(
) {
    let current = current_contract();
    let mut connection = SqliteConnection::connect(":memory:")
        .await
        .expect("private database");
    sqlx::query("PRAGMA foreign_keys=ON")
        .execute(&mut connection)
        .await
        .expect("foreign keys");
    legacy_history(&mut connection, &current).await;
    migrate_database(&mut connection, &current)
        .await
        .expect("upgrade");
    let turn: (i64, String, String, String, i64) = sqlx::query_as("SELECT id, model_name, provider_name, prompt_snapshot_json, input_tokens FROM session_turns")
        .fetch_one(&mut connection).await.expect("historical turn");
    assert_eq!(
        turn,
        (
            55,
            "Historical model".into(),
            "Historical provider".into(),
            "{\"userPrompt\":\"retained prompt\"}".into(),
            120
        )
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT count(*) FROM session_turn_attempts WHERE id=77 AND turn_id=55"
        )
        .fetch_one(&mut connection)
        .await
        .expect("retry metadata"),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
            .fetch_one(&mut connection)
            .await
            .expect("foreign-key enforcement"),
        1
    );
    sqlx::query("DELETE FROM providers WHERE id=1")
        .execute(&mut connection)
        .await
        .expect("delete configuration");
    let model: Option<i64> = sqlx::query_scalar("SELECT model_id FROM session_turns WHERE id=55")
        .fetch_one(&mut connection)
        .await
        .expect("detached model");
    assert_eq!(model, None);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turn_attempts")
            .fetch_one(&mut connection)
            .await
            .expect("preserved attempts"),
        1
    );
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&mut connection)
        .await
        .expect("integrity")
        .is_empty());
    let next: i64 = sqlx::query_scalar("INSERT INTO session_turns(model_id, task_id, prompt_snapshot_json) VALUES(NULL, 'next', '{}') RETURNING id").fetch_one(&mut connection).await.expect("new identity");
    assert!(next > 1000);
    connection.close().await.expect("closed fixture");
}

#[tokio::test]
async fn user_given_an_interrupted_upgrade_when_migration_fails_then_keeps_previous_rows_and_can_upgrade_again(
) {
    let current = current_contract();
    let mut connection = SqliteConnection::connect(":memory:")
        .await
        .expect("private database");
    sqlx::query("PRAGMA foreign_keys=ON")
        .execute(&mut connection)
        .await
        .expect("foreign keys");
    legacy_history(&mut connection, &current).await;
    let (_root, broken) = copied_contract(&current, 7, true);
    assert!(migrate_database(&mut connection, &broken)
        .await
        .expect_err("controlled failure")
        .contains("missing_migration_fixture"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turns")
            .fetch_one(&mut connection)
            .await
            .expect("previous turns"),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turn_attempts")
            .fetch_one(&mut connection)
            .await
            .expect("previous attempts"),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM migrations")
            .fetch_one(&mut connection)
            .await
            .expect("previous migration journal"),
        6
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
            .fetch_one(&mut connection)
            .await
            .expect("foreign keys restored"),
        1
    );
    migrate_database(&mut connection, &current)
        .await
        .expect("successful retry after rollback");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM session_turn_attempts")
            .fetch_one(&mut connection)
            .await
            .expect("retained attempts"),
        1
    );
    connection.close().await.expect("closed fixture");
}
