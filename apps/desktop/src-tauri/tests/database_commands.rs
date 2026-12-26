mod common;

use common::{build_test_app, invoke_command_err, invoke_command_ok, TestAppOptions};
use serde_json::json;

#[test]
fn user_given_a_host_lifetime_write_when_a_later_statement_fails_then_the_entire_batch_rolls_back_and_a_later_batch_commits(
) {
    let app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");
    let insert = json!({
        "sql":"INSERT INTO sessions (id,session_id,title,model) VALUES (1001,'unload-229','Saved','test')",
        "method":"run"
    });
    let failed = invoke_command_err(
        &app.main_webview,
        "database_batch",
        json!({"atomic":true,"requests":[insert.clone(),insert.clone()]}),
    );
    assert!(failed.as_str().unwrap().contains("UNIQUE"));
    let read = json!({"sql":"SELECT title FROM sessions WHERE id=1001","method":"all"});
    let rows: serde_json::Value = invoke_command_ok(
        &app.main_webview,
        "database_query",
        json!({"request":read.clone()}),
    );
    assert_eq!(rows["rows"], json!([]));
    let committed: serde_json::Value = invoke_command_ok(
        &app.main_webview,
        "database_batch",
        json!({"atomic":true,"requests":[insert,read.clone()]}),
    );
    assert_eq!(committed[0]["rowsAffected"], 1);
    assert_eq!(committed[1]["rows"], json!([{"title":"Saved"}]));
    let rows: serde_json::Value =
        invoke_command_ok(&app.main_webview, "database_query", json!({"request":read}));
    assert_eq!(rows["rows"], json!([{"title":"Saved"}]));
    assert!(invoke_command_err(
        &app.main_webview,
        "database_batch",
        json!({"atomic":true,"requests":[{"sql":"COMMIT","method":"run"}]}),
    )
    .as_str()
    .unwrap()
    .contains("Top-level"));
}

#[test]
fn database_query_returns_rows_from_sqlite_runtime() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");

    let response: serde_json::Value = invoke_command_ok(
        &test_app.main_webview,
        "database_query",
        json!({
            "request": {
                "sql": "SELECT 1 AS value",
                "method": "get"
            }
        }),
    );

    assert_eq!(
        response,
        json!({
            "rows": [
                { "value": 1 }
            ],
            "rowsAffected": 0,
            "lastInsertId": null
        })
    );
}

#[test]
fn database_query_rejects_top_level_transaction_sql() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");

    let error = invoke_command_err(
        &test_app.main_webview,
        "database_query",
        json!({
            "request": {
                "sql": "BEGIN IMMEDIATE",
                "method": "run"
            }
        }),
    );

    assert_eq!(
        error,
        json!("Top-level database_query 不允许直接发送事务控制 SQL")
    );
}

#[test]
fn database_transaction_commands_persist_changes_after_commit() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");

    let tx_id: String = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_begin",
        json!({
            "behavior": "immediate"
        }),
    );

    let insert_response: serde_json::Value = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_query",
        json!({
            "txId": tx_id,
            "request": {
                "sql": "INSERT INTO sessions (id, session_id, title, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                "params": [1001, "session_rust_test_1001", "rust-test-session", "gpt-test", "2026-05-16 00:00:00", "2026-05-16 00:00:00"],
                "method": "run"
            }
        }),
    );

    assert_eq!(insert_response["rowsAffected"], 1);

    let commit_response: () = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_commit",
        json!({
            "txId": tx_id
        }),
    );
    assert_eq!(commit_response, ());

    let persisted: serde_json::Value = invoke_command_ok(
        &test_app.main_webview,
        "database_query",
        json!({
            "request": {
                "sql": "SELECT title FROM sessions WHERE id = ?",
                "params": [1001],
                "method": "get"
            }
        }),
    );

    assert_eq!(
        persisted,
        json!({
            "rows": [
                { "title": "rust-test-session" }
            ],
            "rowsAffected": 0,
            "lastInsertId": null
        })
    );
}

#[test]
fn quick_search_click_stats_upsert_uses_declared_conflict_target() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");
    let upsert_sql = "INSERT INTO quick_search_click_stats (query_norm, path_norm, click_count) \
        VALUES (?, ?, 1) \
        ON CONFLICT(query_norm, path_norm) DO UPDATE SET \
        click_count = quick_search_click_stats.click_count + 1";

    for _ in 0..2 {
        let response: serde_json::Value = invoke_command_ok(
            &test_app.main_webview,
            "database_query",
            json!({
                "request": {
                    "sql": upsert_sql,
                    "params": ["touch ai", "d:\\tool.lnk"],
                    "method": "run"
                }
            }),
        );

        assert_eq!(response["rowsAffected"], 1);
    }

    let row: serde_json::Value = invoke_command_ok(
        &test_app.main_webview,
        "database_query",
        json!({
            "request": {
                "sql": "SELECT query_norm, path_norm, click_count FROM quick_search_click_stats WHERE query_norm = ? AND path_norm = ?",
                "params": ["touch ai", "d:\\tool.lnk"],
                "method": "get"
            }
        }),
    );

    assert_eq!(
        row,
        json!({
            "rows": [
                {
                    "query_norm": "touch ai",
                    "path_norm": "d:\\tool.lnk",
                    "click_count": 2
                }
            ],
            "rowsAffected": 0,
            "lastInsertId": null
        })
    );
}

#[test]
fn database_tx_query_reports_missing_transactions() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");

    let error = invoke_command_err(
        &test_app.main_webview,
        "database_tx_query",
        json!({
            "txId": "tx_missing",
            "request": {
                "sql": "SELECT 1",
                "method": "get"
            }
        }),
    );

    assert_eq!(error, json!("Transaction 'tx_missing' was not found"));
}

#[test]
fn user_given_an_open_transaction_when_importing_then_is_refused_and_can_continue_the_transaction()
{
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");

    let tx_id: String = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_begin",
        json!({
            "behavior": "deferred"
        }),
    );

    let error = invoke_command_err(
        &test_app.main_webview,
        "database_import_backup",
        json!({
            "request": {
                "sourcePath": "D:/non-existent.db",
                "mode": "full"
            }
        }),
    );

    assert_eq!(error, json!("当前仍有进行中的数据库事务，请稍后重试导入"));

    let response: serde_json::Value = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_query",
        json!({
            "txId": tx_id,
            "request": { "sql": "SELECT 1 AS value", "method": "get" }
        }),
    );
    assert_eq!(response["rows"], json!([{ "value": 1 }]));

    let rollback_response: () = invoke_command_ok(
        &test_app.main_webview,
        "database_tx_rollback",
        json!({
            "txId": tx_id
        }),
    );
    assert_eq!(rollback_response, ());
}

#[test]
fn database_search_index_supports_contentless_delete_on_bundled_sqlite() {
    let test_app = build_test_app(TestAppOptions::with_database_runtime()).expect("test app");
    let query = |sql: &str, params: serde_json::Value, method: &str| -> serde_json::Value {
        invoke_command_ok(
            &test_app.main_webview,
            "database_query",
            json!({ "request": { "sql": sql, "params": params, "method": method } }),
        )
    };
    query(
        "INSERT INTO sessions (id, session_id, title, model) VALUES (1001, 'fts-test', 'Search', 'test')",
        json!([]),
        "run",
    );
    query(
        "INSERT INTO messages (id, session_id, role) VALUES (1001, 1001, 'assistant')",
        json!([]),
        "run",
    );
    for (kind, content, order) in [
        ("text", "中文", 0),
        ("reasoning", "Hidden thought", 1),
        ("text", "搜索", 2),
    ] {
        query(
            "INSERT INTO message_parts (message_id, type, content, sort_order) VALUES (1001, ?, ?, ?)",
            json!([kind, content, order]),
            "run",
        );
    }
    let search = || {
        query(
            "SELECT rowid, content FROM message_search_fts WHERE message_search_fts MATCH ?",
            json!(["\"中文搜\""]),
            "all",
        )
    };
    assert_eq!(
        search()["rows"],
        json!([{ "rowid": 1001, "content": null }])
    );
    assert_eq!(
        query(
            "SELECT rowid FROM message_search_fts WHERE message_search_fts MATCH ?",
            json!(["\"Hid\""]),
            "all",
        )["rows"],
        json!([])
    );
    query(
        "UPDATE message_parts SET content = '答案' WHERE message_id = 1001 AND sort_order = 2",
        json!([]),
        "run",
    );
    assert_eq!(search()["rows"], json!([]));
    query("DELETE FROM sessions WHERE id = 1001", json!([]), "run");
    assert_eq!(
        query("SELECT rowid FROM message_search_fts", json!([]), "all")["rows"],
        json!([])
    );
}
