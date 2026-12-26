// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 数据库运行时状态与事务托管。

mod analytics_snapshot;
mod bundle;
mod executor;
mod import;
pub(crate) mod relocation;

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use log::{info, warn};
use sqlx::{Sqlite, SqlitePool};
use tokio::sync::{Mutex, OwnedRwLockReadGuard, OwnedRwLockWriteGuard, RwLock};

use crate::core::system::paths::{app_directory_path, AppDirectory};

use self::{
    executor::{execute_request, reject_top_level_transaction_sql},
    import::run_import_backup,
};
use super::{
    contract::{
        apply_seed, create_sqlite_pool, ensure_runtime_guards, migrate_database, now_millis,
        resolve_database_contract, DatabaseContractSource,
    },
    protocol::types::{
        DatabaseImportRequest, DatabaseQueryRequest, DatabaseQueryResponse,
        DatabaseTransactionBehavior,
    },
};

const DATABASE_FILE_NAME: &str = "touchai.db";
const TX_IDLE_TIMEOUT: Duration = Duration::from_secs(120);
const TX_CLEANUP_INTERVAL: Duration = Duration::from_secs(30);
const IMPORT_ADMISSION_TIMEOUT: Duration = Duration::from_secs(5);

type SharedTxEntry = Arc<Mutex<TransactionEntry>>;

/// 已开启事务在 Rust 运行时中的托管记录。
///
/// 这里不暴露业务语义，只保存事务归属窗口、独占连接和空闲过期时间。
struct TransactionEntry {
    window_label: String,
    connection: Option<sqlx::pool::PoolConnection<Sqlite>>,
    expires_at: Instant,
    _maintenance: OwnedRwLockReadGuard<()>,
    _admission: OwnedRwLockReadGuard<()>,
}

#[derive(Clone)]
/// 统一数据库运行时。
///
/// 前端通过 Drizzle 负责业务编排，Rust 只负责：
/// 1. 启动时初始化数据库
/// 2. 提供通用 query / batch / transaction 执行能力
/// 3. 提供导入导出等基础设施能力
pub struct DatabaseRuntime {
    inner: Arc<DatabaseRuntimeInner>,
}

struct DatabaseRuntimeInner {
    pool: SqlitePool,
    database_path: PathBuf,
    database_contract: DatabaseContractSource,
    tx_registry: Mutex<HashMap<String, SharedTxEntry>>,
    maintenance_gate: Arc<RwLock<()>>,
    import_admission: Arc<RwLock<()>>,
}

impl DatabaseRuntime {
    /// 启动期初始化数据库运行时。
    ///
    /// Rust 侧不会维护第二套 schema 定义，只执行 `src/database`
    /// 下的迁移与 SQL 工件，确保前端启动前数据库已经可用。
    pub async fn initialize(app: &tauri::App) -> Result<Self, String> {
        let database_path = app_directory_path(AppDirectory::Data)?.join(DATABASE_FILE_NAME);
        let database_contract = resolve_database_contract(app)?;
        Self::initialize_with_paths(database_path, database_contract, true).await
    }

    #[doc(hidden)]
    pub async fn initialize_for_tests(root: &std::path::Path) -> Result<Self, String> {
        let database_path = root.join(DATABASE_FILE_NAME);
        let database_contract = DatabaseContractSource::from_root(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .ok_or_else(|| "Failed to resolve project database contract directory".to_string())?
                .join("src")
                .join("database"),
        )?;
        Self::initialize_with_paths(database_path, database_contract, false).await
    }

    pub async fn query(
        &self,
        request: DatabaseQueryRequest,
    ) -> Result<DatabaseQueryResponse, String> {
        let _access = self.read_access().await;
        reject_top_level_transaction_sql(&request.sql)?;
        let _admission = self.inner.import_admission.read().await;
        execute_request(&self.inner.pool, request).await
    }

    /// The single shared SQLite pool over `touchai.db`.
    ///
    /// Crate-internal typed subsystems (analytics) run their own statements on
    /// this pool instead of opening a second connection or database.
    pub(crate) fn pool(&self) -> &SqlitePool {
        &self.inner.pool
    }

    pub(crate) fn database_path(&self) -> &Path {
        &self.inner.database_path
    }

    pub(crate) fn storage_artifact(&self, name: &str) -> Result<String, String> {
        super::contract::read_sql_artifact(
            &self.inner.database_contract,
            &["artifacts", "storage", name],
        )
    }

    pub(crate) async fn read_access(&self) -> OwnedRwLockReadGuard<()> {
        self.inner.maintenance_gate.clone().read_owned().await
    }

    /// Long maintenance is refused rather than stalling a live transaction or task.
    pub(crate) async fn maintenance(&self) -> Result<OwnedRwLockWriteGuard<()>, String> {
        self.inner
            .maintenance_gate
            .clone()
            .try_write_owned()
            .map_err(|_| "storage_busy".to_string())
    }

    pub async fn batch(
        &self,
        requests: Vec<DatabaseQueryRequest>,
    ) -> Result<Vec<DatabaseQueryResponse>, String> {
        let mut responses = Vec::with_capacity(requests.len());
        for request in requests {
            responses.push(self.query(request).await?);
        }
        Ok(responses)
    }

    /// Own the transaction in native so renderer unload cannot interrupt its commit.
    pub async fn atomic_batch(
        &self,
        requests: Vec<DatabaseQueryRequest>,
    ) -> Result<Vec<DatabaseQueryResponse>, String> {
        for request in &requests {
            reject_top_level_transaction_sql(&request.sql)?;
        }
        let _admission = self.inner.import_admission.read().await;
        let mut transaction = self
            .inner
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| format!("Failed to begin sqlite batch: {error}"))?;
        let mut responses = Vec::with_capacity(requests.len());
        for request in requests {
            responses.push(execute_request(&mut *transaction, request).await?);
        }
        transaction
            .commit()
            .await
            .map_err(|error| format!("Failed to commit sqlite batch: {error}"))?;
        Ok(responses)
    }

    /// 为前端开启一个显式事务，并返回事务句柄。
    ///
    /// 事务生命周期由前端驱动控制，但实际连接由 Rust 托管，
    /// 从而避免通过普通 SQL 字符串模拟事务。
    pub async fn begin_transaction(
        &self,
        window_label: String,
        behavior: Option<DatabaseTransactionBehavior>,
    ) -> Result<String, String> {
        let maintenance = self.read_access().await;
        // Hold admission through COMMIT/ROLLBACK, including connection acquisition.
        let admission = self.inner.import_admission.clone().read_owned().await;
        let mut connection = self
            .inner
            .pool
            .acquire()
            .await
            .map_err(|error| format!("Failed to acquire sqlite connection: {error}"))?;

        sqlx::query(
            behavior
                .unwrap_or(DatabaseTransactionBehavior::Deferred)
                .begin_sql(),
        )
        .execute(&mut *connection)
        .await
        .map_err(|error| format!("Failed to begin sqlite transaction: {error}"))?;

        let tx_id = format!("tx_{}_{}", now_millis(), next_counter());
        let entry = Arc::new(Mutex::new(TransactionEntry {
            window_label,
            connection: Some(connection),
            expires_at: Instant::now() + TX_IDLE_TIMEOUT,
            _maintenance: maintenance,
            _admission: admission,
        }));

        self.inner
            .tx_registry
            .lock()
            .await
            .insert(tx_id.clone(), entry);
        Ok(tx_id)
    }

    pub async fn tx_query(
        &self,
        tx_id: &str,
        request: DatabaseQueryRequest,
    ) -> Result<DatabaseQueryResponse, String> {
        let entry = {
            let registry = self.inner.tx_registry.lock().await;
            registry
                .get(tx_id)
                .cloned()
                .ok_or_else(|| format!("Transaction '{tx_id}' was not found"))?
        };

        let mut guard = entry.lock().await;
        guard.expires_at = Instant::now() + TX_IDLE_TIMEOUT;
        let connection = guard
            .connection
            .as_mut()
            .ok_or_else(|| format!("Transaction '{tx_id}' is already closed"))?;
        execute_request(&mut **connection, request).await
    }

    pub async fn tx_batch(
        &self,
        tx_id: &str,
        requests: Vec<DatabaseQueryRequest>,
    ) -> Result<Vec<DatabaseQueryResponse>, String> {
        let mut responses = Vec::with_capacity(requests.len());
        for request in requests {
            responses.push(self.tx_query(tx_id, request).await?);
        }
        Ok(responses)
    }

    pub async fn commit_transaction(&self, tx_id: &str) -> Result<(), String> {
        self.finish_transaction(tx_id, "COMMIT").await
    }

    pub async fn rollback_transaction(&self, tx_id: &str) -> Result<(), String> {
        self.finish_transaction(tx_id, "ROLLBACK").await
    }

    /// 在窗口关闭或销毁时回收其遗留事务，避免悬挂写锁。
    pub async fn abort_transactions_for_window(&self, window_label: &str) {
        let tx_ids = {
            let registry = self.inner.tx_registry.lock().await;
            registry
                .iter()
                .filter_map(|(tx_id, entry)| {
                    entry.try_lock().ok().and_then(|guard| {
                        (guard.window_label == window_label).then_some(tx_id.clone())
                    })
                })
                .collect::<Vec<_>>()
        };

        for tx_id in tx_ids {
            if let Err(error) = self.rollback_transaction(&tx_id).await {
                warn!(
                    "Failed to rollback abandoned transaction {}: {}",
                    tx_id, error
                );
            }
        }
    }

    pub async fn export_backup(&self, target_path: &str) -> Result<(), String> {
        crate::core::storage::operation::phase("snapshot", None)?;
        let _access = self.read_access().await;
        let database_path = self.database_path().to_path_buf();
        let destination = PathBuf::from(target_path);
        let (database_path, destination) = tauri::async_runtime::spawn_blocking(move || {
            let source = crate::core::storage::files::resolve_platform_path(&database_path)?;
            let destination = crate::core::storage::files::resolve_platform_path(&destination)?;
            crate::core::storage::files::refuse_same_file(&source, &destination)?;
            Ok::<_, String>((source, destination))
        })
        .await
        .map_err(|_| "storage_io_failed")??;
        let _admission = self.inner.import_admission.read().await;
        // A snapshot taken by VACUUM INTO is transactionally consistent with the
        // live database and cannot race a checkpoint-then-copy. Analytics identity,
        // consent epoch and queued payloads are scrubbed from the offline copy,
        // never from the live tables, so the exported schema stays valid and
        // restorable while the explicit consent choice travels with the user.
        let parent = database_path
            .parent()
            .ok_or_else(|| "数据库路径没有父目录".to_string())?;
        let snapshot = tempfile::tempdir_in(parent)
            .map_err(|error| format!("Failed to create export workspace: {error}"))?;
        let snapshot_path = snapshot.path().join(DATABASE_FILE_NAME);
        sqlx::query("VACUUM INTO ?")
            .bind(snapshot_path.to_string_lossy().as_ref())
            .execute(&self.inner.pool)
            .await
            .map_err(|error| format!("Failed to snapshot database for export: {error}"))?;
        // The returned consent choice matters to an import, never to an export.
        let _ = analytics_snapshot::sanitize_analytics_snapshot(&snapshot_path).await?;
        let operation_context = crate::core::storage::operation::Operation::current();
        // The destination is replaced atomically, never truncated through an existing hard link.
        tauri::async_runtime::spawn_blocking(move || {
            crate::core::storage::operation::Operation::blocking(operation_context, || {
                let _access = _access;
                let _snapshot = snapshot;
                let parent = destination.parent().ok_or("storage_invalid_path")?;
                crate::core::storage::files::validate_path(&destination)?;
                let temporary =
                    tempfile::NamedTempFile::new_in(parent).map_err(|_| "storage_io_failed")?;
                crate::core::storage::operation::phase("copying", None)?;
                std::fs::copy(&snapshot_path, temporary.path()).map_err(|_| "storage_io_failed")?;
                temporary
                    .as_file()
                    .sync_all()
                    .map_err(|_| "storage_io_failed")?;
                crate::core::storage::operation::commit("publishing")?;
                temporary
                    .persist(&destination)
                    .map_err(|_| "storage_io_failed")?;
                Ok::<_, String>(())
            })
        })
        .await
        .map_err(|_| "storage_io_failed".to_string())?
    }

    pub(crate) async fn relocation_snapshot(&self, target: &Path) -> Result<(), String> {
        let _maintenance = self.maintenance().await?;
        sqlx::query("VACUUM INTO ?")
            .bind(target.to_string_lossy().as_ref())
            .execute(self.pool())
            .await
            .map_err(|_| "storage_io_failed".to_string())?;
        Ok(())
    }

    /// Drain existing frontend work and exclude new work until the merge finishes.
    pub async fn import_backup(&self, request: DatabaseImportRequest) -> Result<(), String> {
        if !self.inner.tx_registry.lock().await.is_empty() {
            return Err("当前仍有进行中的数据库事务，请稍后重试导入".to_string());
        }
        let _maintenance = self.maintenance().await?;
        let _admission = tokio::time::timeout(
            IMPORT_ADMISSION_TIMEOUT,
            self.inner.import_admission.write(),
        )
        .await
        .map_err(|_| "当前仍有进行中的数据库事务，请稍后重试导入".to_string())?;

        run_import_backup(
            self.inner.pool.clone(),
            self.inner.database_path.clone(),
            self.inner.database_contract.clone(),
            request,
        )
        .await
    }

    fn spawn_tx_cleanup(&self) {
        let runtime = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(TX_CLEANUP_INTERVAL).await;

                // 定期回收超时事务，避免异常路径一直占用连接和锁。
                let tx_ids = {
                    let registry = runtime.inner.tx_registry.lock().await;
                    registry
                        .iter()
                        .filter_map(|(tx_id, entry)| {
                            entry.try_lock().ok().and_then(|guard| {
                                (guard.expires_at <= Instant::now()).then_some(tx_id.clone())
                            })
                        })
                        .collect::<Vec<_>>()
                };

                for tx_id in tx_ids {
                    if let Err(error) = runtime.rollback_transaction(&tx_id).await {
                        warn!("Failed to cleanup expired transaction {}: {}", tx_id, error);
                    }
                }
            }
        });
    }

    async fn finish_transaction(&self, tx_id: &str, sql: &str) -> Result<(), String> {
        let entry = self
            .inner
            .tx_registry
            .lock()
            .await
            .remove(tx_id)
            .ok_or_else(|| format!("Transaction '{tx_id}' was not found"))?;

        let mut guard = entry.lock().await;
        let mut connection = guard
            .connection
            .take()
            .ok_or_else(|| format!("Transaction '{tx_id}' is already closed"))?;

        sqlx::query(sqlx::AssertSqlSafe(sql))
            .execute(&mut *connection)
            .await
            .map_err(|error| format!("Failed to finalize sqlite transaction '{tx_id}': {error}"))?;
        Ok(())
    }

    async fn initialize_with_paths(
        database_path: PathBuf,
        database_contract: DatabaseContractSource,
        spawn_tx_cleanup: bool,
    ) -> Result<Self, String> {
        let pool = create_sqlite_pool(&database_path).await?;

        // 数据库契约统一收敛在前端目录，release 直接读取 exe 内嵌资源。
        {
            let mut connection = pool
                .acquire()
                .await
                .map_err(|error| format!("Failed to acquire migration connection: {error}"))?;
            migrate_database(&mut connection, &database_contract).await?;
        }
        ensure_runtime_guards(&pool, &database_contract).await?;
        apply_seed(&pool, &database_contract).await?;

        let runtime = Self {
            inner: Arc::new(DatabaseRuntimeInner {
                pool,
                database_path,
                database_contract,
                tx_registry: Mutex::new(HashMap::new()),
                maintenance_gate: Arc::new(RwLock::new(())),
                import_admission: Arc::new(RwLock::new(())),
            }),
        };
        if spawn_tx_cleanup {
            runtime.spawn_tx_cleanup();
        }

        info!(
            "Database runtime initialized at {}",
            runtime.inner.database_path.display()
        );
        Ok(runtime)
    }
}

fn next_counter() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(1);
    COUNTER.fetch_add(1, Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::analytics::ANALYTICS_STATE_SETTING;
    use crate::core::database::protocol::types::DatabaseImportMode;

    #[tokio::test]
    async fn user_given_a_background_update_when_restoring_then_waits_for_its_commit_and_imports_history(
    ) {
        let source_root = tempfile::tempdir().unwrap();
        let source = DatabaseRuntime::initialize_for_tests(source_root.path())
            .await
            .unwrap();
        sqlx::query("INSERT INTO sessions (session_id, title, model) VALUES ('restore-background', 'Saved history', 'test')")
            .execute(source.pool()).await.unwrap();
        let backup = source_root.path().join("backup.db");
        source
            .export_backup(backup.to_str().unwrap())
            .await
            .unwrap();

        let target_root = tempfile::tempdir().unwrap();
        let target = DatabaseRuntime::initialize_for_tests(target_root.path())
            .await
            .unwrap();
        let transaction = target
            .begin_transaction("main".into(), Some(DatabaseTransactionBehavior::Immediate))
            .await
            .unwrap();
        let restore = target.import_backup(DatabaseImportRequest {
            source_path: backup.to_string_lossy().into_owned(),
            mode: DatabaseImportMode::Full,
        });
        tokio::pin!(restore);
        let early = tokio::time::timeout(Duration::from_millis(50), &mut restore).await;
        assert!(
            early.is_err(),
            "Restore should wait for the active update, got {early:?}"
        );
        let next_update = target.begin_transaction(
            "settings".into(),
            Some(DatabaseTransactionBehavior::Immediate),
        );
        tokio::pin!(next_update);
        assert!(
            tokio::time::timeout(Duration::from_millis(50), &mut next_update)
                .await
                .is_err()
        );
        target.commit_transaction(&transaction).await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), restore)
            .await
            .expect("restore completes after the update")
            .expect("restore succeeds without retry");
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT title FROM sessions WHERE session_id='restore-background'"
            )
            .fetch_one(target.pool())
            .await
            .unwrap(),
            "Saved history"
        );
        let next_transaction = next_update.await.unwrap();
        target
            .rollback_transaction(&next_transaction)
            .await
            .unwrap();
        source.pool().close().await;
        target.pool().close().await;
    }

    #[tokio::test]
    async fn user_given_an_unfinished_update_when_restore_expires_then_keeps_data_and_can_restore_after_rollback(
    ) {
        let root = tempfile::tempdir().unwrap();
        let runtime = DatabaseRuntime::initialize_for_tests(root.path())
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO sessions (session_id, title, model) VALUES ('kept', 'Original', 'test')",
        )
        .execute(runtime.pool())
        .await
        .unwrap();
        let backup = root.path().join("backup.db");
        runtime
            .export_backup(backup.to_str().unwrap())
            .await
            .unwrap();
        let transaction = runtime
            .begin_transaction("main".into(), None)
            .await
            .unwrap();
        let request = || DatabaseImportRequest {
            source_path: backup.to_string_lossy().into_owned(),
            mode: DatabaseImportMode::Full,
        };
        assert!(runtime
            .import_backup(request())
            .await
            .unwrap_err()
            .contains("数据库事务"));
        runtime.rollback_transaction(&transaction).await.unwrap();
        runtime.import_backup(request()).await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT title FROM sessions WHERE session_id='kept'")
                .fetch_one(runtime.pool())
                .await
                .unwrap(),
            "Original"
        );
        runtime.pool().close().await;
    }

    #[tokio::test]
    async fn user_gets_an_exported_backup_without_analytics_identity_or_payloads() {
        let root = tempfile::tempdir().expect("temp dir");
        let runtime = DatabaseRuntime::initialize_for_tests(root.path())
            .await
            .expect("database runtime");
        let pool = runtime.pool();

        let state = serde_json::json!({
            "policyVersion": 1,
            "status": "disabled",
            "consentExplicit": 1,
            "installationId": "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
            "consentEpoch": 4,
            "observationStartedDay": "2026-01-01",
            "firstSuccessDay": null,
            "lastObservedAppVersion": "1.2.2",
            "pendingUpdateJson": null,
            "deploymentKey": "https://analytics.invalid/send|project",
            "updatedAtMs": 1
        });
        sqlx::query("INSERT INTO settings (key, value) VALUES (?, ?)")
            .bind(ANALYTICS_STATE_SETTING)
            .bind(state.to_string())
            .execute(pool)
            .await
            .expect("seed state");
        sqlx::query("INSERT INTO settings (key, value) VALUES ('keep', '1')")
            .execute(pool)
            .await
            .expect("seed settings");

        let target = root.path().join("exported.db");
        runtime
            .export_backup(target.to_string_lossy().as_ref())
            .await
            .expect("export");

        let exported = create_sqlite_pool(&target).await.expect("open export");
        let value: String = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
            .bind(ANALYTICS_STATE_SETTING)
            .fetch_one(&exported)
            .await
            .expect("exported state");
        let state: serde_json::Value = serde_json::from_str(&value).expect("state json");
        assert_eq!(state["status"], "disabled");
        assert_eq!(state["consentExplicit"], 1);
        assert_eq!(state["installationId"], serde_json::Value::Null);
        assert_eq!(state["consentEpoch"], 0);
        assert_eq!(state["deploymentKey"], "");
        assert_eq!(
            sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key = 'keep'")
                .fetch_one(&exported)
                .await
                .unwrap(),
            "1"
        );
        assert!(sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(&exported)
            .await
            .unwrap()
            .is_empty());
    }
}
