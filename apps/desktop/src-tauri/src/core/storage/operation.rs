use super::files;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    cell::RefCell,
    future::Future,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OperationKind {
    Export,
    Import,
    Cleanup,
    Move,
    Inspect,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationStatus {
    pub id: String,
    #[serde(default)]
    pub revision: u64,
    pub kind: OperationKind,
    pub state: String,
    pub phase: String,
    pub completed: u64,
    pub total: Option<u64>,
    pub cancellable: bool,
    pub error: Option<String>,
    pub result: Option<Value>,
}

impl OperationStatus {
    fn busy(&self) -> bool {
        matches!(
            self.state.as_str(),
            "running" | "cancelling" | "restart_required"
        )
    }
}

type Observer = Arc<dyn Fn(OperationStatus) + Send + Sync>;

enum Persistence {
    Required,
    Volatile,
    Terminal,
}

#[derive(Default)]
struct State {
    revision: u64,
    status: Option<OperationStatus>,
    last_sent: Option<Instant>,
    observer: Option<Observer>,
}

#[derive(Clone, Default)]
pub struct OperationRuntime {
    state: Arc<Mutex<State>>,
    journal: Option<PathBuf>,
}

#[derive(Clone)]
pub struct Operation {
    runtime: OperationRuntime,
    id: String,
}

tokio::task_local! {
    static CURRENT: Operation;
}

thread_local! {
    static BLOCKING: RefCell<Option<Operation>> = const { RefCell::new(None) };
}

impl OperationRuntime {
    pub fn open(path: PathBuf) -> Result<Self, String> {
        files::validate_path(&path)?;
        let mut status: Option<OperationStatus> = match std::fs::metadata(&path) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Ok(metadata) if metadata.len() <= 1024 * 1024 => serde_json::from_reader(
                std::fs::File::open(&path).map_err(|_| "storage_io_failed")?,
            )
            .map_err(|_| "storage_invalid_path")?,
            _ => return Err("storage_invalid_path".into()),
        };
        if let Some(status) = &mut status {
            if matches!(status.state.as_str(), "running" | "cancelling") {
                status.state = "interrupted".into();
                status.cancellable = false;
            } else if status.state == "restart_required" {
                status.state = "succeeded".into();
            }
        }
        let runtime = Self {
            state: Arc::new(Mutex::new(State {
                revision: status.as_ref().map_or(0, |status| status.revision),
                status,
                ..State::default()
            })),
            journal: Some(path),
        };
        runtime.persist(&runtime.status()?)?;
        Ok(runtime)
    }

    pub fn observe(
        &self,
        observer: impl Fn(OperationStatus) + Send + Sync + 'static,
    ) -> Result<(), String> {
        self.state.lock().map_err(|_| "storage_io_failed")?.observer = Some(Arc::new(observer));
        Ok(())
    }

    pub fn status(&self) -> Result<Option<OperationStatus>, String> {
        Ok(self
            .state
            .lock()
            .map_err(|_| "storage_io_failed")?
            .status
            .clone())
    }

    fn persist(&self, status: &Option<OperationStatus>) -> Result<(), String> {
        let Some(path) = &self.journal else {
            return Ok(());
        };
        files::validate_path(path)?;
        let mut temporary =
            tempfile::NamedTempFile::new_in(path.parent().ok_or("storage_invalid_path")?)
                .map_err(|_| "storage_io_failed")?;
        serde_json::to_writer(&mut temporary, status).map_err(|_| "storage_io_failed")?;
        temporary
            .as_file()
            .sync_all()
            .map_err(|_| "storage_io_failed")?;
        temporary.persist(path).map_err(|_| "storage_io_failed")?;
        Ok(())
    }

    pub fn begin(&self, id: &str, kind: OperationKind) -> Result<Operation, String> {
        if id.is_empty() || id.len() > 80 {
            return Err("storage_invalid_path".into());
        }
        let mut status = OperationStatus {
            revision: 0,
            id: id.into(),
            kind,
            state: "running".into(),
            phase: "preparing".into(),
            completed: 0,
            total: None,
            cancellable: true,
            error: None,
            result: None,
        };
        let observer = {
            let mut state = self.state.lock().map_err(|_| "storage_io_failed")?;
            if state.status.as_ref().is_some_and(OperationStatus::busy) {
                return Err("storage_busy".into());
            }
            state.revision += 1;
            status.revision = state.revision;
            self.persist(&Some(status.clone()))?;
            state.status = Some(status.clone());
            state.last_sent = Some(Instant::now());
            state.observer.clone()
        };
        if let Some(observer) = observer {
            observer(status);
        }
        Ok(Operation {
            runtime: self.clone(),
            id: id.into(),
        })
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let operation = Operation {
            runtime: self.clone(),
            id: id.into(),
        };
        operation.update(Persistence::Required, |status| {
            if !status.cancellable {
                return Err("storage_operation_not_cancellable".into());
            }
            status.state = "cancelling".into();
            status.cancellable = false;
            Ok(())
        })
    }

    pub fn acknowledge(&self, id: &str) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|_| "storage_io_failed")?;
        if let Some(status) = &state.status {
            if status.id != id || status.busy() {
                return Err("storage_busy".into());
            }
            self.persist(&None)?;
            state.status = None;
        }
        Ok(())
    }

    pub fn complete_prepared_move_cancel(&self, id: &str) -> Result<(), String> {
        Operation {
            runtime: self.clone(),
            id: id.into(),
        }
        .finish(Err("storage_operation_cancelled".into()), false)
    }

    pub fn complete_move(
        &self,
        id: &str,
        result: Result<Value, String>,
        restart: bool,
    ) -> Result<(), String> {
        Operation {
            runtime: self.clone(),
            id: id.into(),
        }
        .finish(result, restart)
    }

    pub async fn run<T: Serialize>(
        &self,
        id: Option<String>,
        kind: OperationKind,
        action: impl Future<Output = Result<T, String>>,
        restart: impl Fn(&T) -> bool,
    ) -> Result<T, String> {
        let operation = self.begin(
            &id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            kind,
        )?;
        let result = CURRENT.scope(operation.clone(), action).await;
        let needs_restart = result.as_ref().is_ok_and(restart)
            || result
                .as_ref()
                .is_err_and(|error| error.starts_with("database_import_committed:"));
        let published = result
            .as_ref()
            .map(|value| serde_json::to_value(value).unwrap_or(Value::Null))
            .map_err(Clone::clone);
        operation.finish(published, needs_restart)?;
        result
    }
}

impl Operation {
    pub fn current() -> Option<Self> {
        CURRENT
            .try_with(Clone::clone)
            .ok()
            .or_else(|| BLOCKING.with(|current| current.borrow().clone()))
    }

    pub fn blocking<T>(operation: Option<Self>, action: impl FnOnce() -> T) -> T {
        struct Restore(Option<Operation>);
        impl Drop for Restore {
            fn drop(&mut self) {
                BLOCKING.with(|current| *current.borrow_mut() = self.0.take());
            }
        }
        let _restore = Restore(BLOCKING.with(|current| current.replace(operation)));
        action()
    }

    fn update(
        &self,
        persistence: Persistence,
        change: impl FnOnce(&mut OperationStatus) -> Result<(), String>,
    ) -> Result<(), String> {
        let durable = !matches!(persistence, Persistence::Volatile);
        let notification = {
            let mut state = self.runtime.state.lock().map_err(|_| "storage_io_failed")?;
            let mut status = state
                .status
                .as_ref()
                .filter(|status| status.id == self.id)
                .ok_or("storage_invalid_path")?
                .clone();
            change(&mut status)?;
            status.revision = state.revision + 1;
            if durable {
                if let Err(error) = self.runtime.persist(&Some(status.clone())) {
                    if matches!(persistence, Persistence::Required) {
                        return Err(error);
                    }
                    log::error!("Completed data operation status could not be persisted: {error}");
                }
            }
            state.revision = status.revision;
            state.status = Some(status);
            let now = Instant::now();
            if durable
                || state
                    .last_sent
                    .is_none_or(|last| now.duration_since(last) >= Duration::from_millis(120))
            {
                state.last_sent = Some(now);
                state.observer.clone().zip(state.status.clone())
            } else {
                None
            }
        };
        if let Some((observer, status)) = notification {
            observer(status);
        }
        Ok(())
    }

    pub fn check(&self) -> Result<(), String> {
        let state = self.runtime.state.lock().map_err(|_| "storage_io_failed")?;
        if state
            .status
            .as_ref()
            .is_some_and(|status| status.id == self.id && status.state == "cancelling")
        {
            Err("storage_operation_cancelled".into())
        } else {
            Ok(())
        }
    }

    pub fn phase(&self, phase: &str, total: Option<u64>) -> Result<(), String> {
        self.update(Persistence::Required, |status| {
            if status.state == "cancelling" {
                return Err("storage_operation_cancelled".into());
            }
            status.phase = phase.into();
            status.completed = 0;
            status.total = total;
            Ok(())
        })
    }

    pub fn advance(&self, amount: u64) {
        if let Err(error) = self.update(Persistence::Volatile, |status| {
            status.completed = status.completed.saturating_add(amount);
            Ok(())
        }) {
            log::warn!("Operation progress unavailable: {error}");
        }
    }

    pub fn commit(&self, phase: &str) -> Result<(), String> {
        self.update(Persistence::Required, |status| {
            if status.state == "cancelling" {
                return Err("storage_operation_cancelled".into());
            }
            status.cancellable = false;
            status.phase = phase.into();
            status.completed = 0;
            status.total = None;
            Ok(())
        })
    }

    pub fn finish(&self, result: Result<Value, String>, restart: bool) -> Result<(), String> {
        self.update(Persistence::Terminal, |status| {
            status.cancellable = false;
            status.state = if restart {
                "restart_required"
            } else if result.is_ok() {
                "succeeded"
            } else if result
                .as_ref()
                .is_err_and(|error| error == "storage_operation_cancelled")
            {
                "cancelled"
            } else {
                "failed"
            }
            .into();
            status.error = result.as_ref().err().map(|error| {
                if error.starts_with("storage_") && error.len() <= 80 {
                    error.clone()
                } else if error.starts_with("database_import_committed:") {
                    "DATABASE_BACKUP_COMMITTED".into()
                } else if error.starts_with("database_backup_scope_unavailable") {
                    "DATABASE_BACKUP_SCOPE_UNAVAILABLE".into()
                } else if error.starts_with("database_import_usage_conflict") {
                    "DATABASE_IMPORT_USAGE_CONFLICT".into()
                } else {
                    "storage_io_failed".into()
                }
            });
            status.result = result.ok();
            if let Some(result) = status.result.as_mut() {
                if let Some(failures) = result.get_mut("failures").and_then(Value::as_array_mut) {
                    failures.truncate(5);
                }
                if result
                    .get("failedFiles")
                    .and_then(Value::as_u64)
                    .is_some_and(|count| count > 0)
                    && !restart
                {
                    status.state = "partial".into();
                }
            }
            Ok(())
        })
    }
}

pub fn phase(name: &str, total: Option<u64>) -> Result<(), String> {
    Operation::current().map_or(Ok(()), |operation| operation.phase(name, total))
}

pub fn check() -> Result<(), String> {
    Operation::current().map_or(Ok(()), |operation| operation.check())
}

pub fn commit(name: &str) -> Result<(), String> {
    Operation::current().map_or(Ok(()), |operation| operation.commit(name))
}

pub fn advance(amount: u64) {
    if let Some(operation) = Operation::current() {
        operation.advance(amount);
    }
}
