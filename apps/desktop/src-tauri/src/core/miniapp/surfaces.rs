// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{
    management::instances::{ConversationReference, InstanceRecord},
    notifications::NotificationBudget,
    parameters::bounded_json,
    InspectionResult,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

pub const SURFACE_DEADLINE: Duration = Duration::from_secs(180);

pub(crate) async fn wait_for_result<F, C>(
    mut receive: oneshot::Receiver<InspectionResult<Value>>,
    mut check_authority: C,
) -> InspectionResult<Value>
where
    F: std::future::Future<Output = InspectionResult<bool>>,
    C: FnMut() -> F,
{
    let wait = async {
        let mut check = tokio::time::interval(Duration::from_secs(1));
        loop {
            tokio::select! {
                biased;
                result = &mut receive => return result.map_err(|_| "SURFACE_CANCELLED")?,
                _ = check.tick() => {
                    if !check_authority().await? {
                        // Completion can retire the request while the authority read awaits I/O.
                        return receive.try_recv().map_err(|_| "SURFACE_CANCELLED")?;
                    }
                }
            }
        }
    };
    tokio::time::timeout(SURFACE_DEADLINE, wait)
        .await
        .map_err(|_| "SURFACE_TIMEOUT")?
}

fn empty() -> Value {
    json!({})
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SurfaceRequest {
    pub entry_id: String,
    pub mode: String,
    #[serde(default = "empty")]
    pub arguments: Value,
    #[serde(default = "empty")]
    pub fixed_bindings: Value,
}
impl SurfaceRequest {
    pub fn validate(&self) -> InspectionResult<()> {
        if self.entry_id.is_empty()
            || self.entry_id.len() > 96
            || !["standalone_tool", "desktop_widget", "conversation_app"]
                .contains(&self.mode.as_str())
            || !self.arguments.is_object()
            || !self.fixed_bindings.is_object()
        {
            return Err("INVALID_PARAMS");
        }
        bounded_json(
            &serde_json::to_value(self).map_err(|_| "INVALID_PARAMS")?,
            "INVALID_PARAMS",
        )
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceTarget {
    pub app_id: String,
    pub revision_id: String,
    pub entry_id: String,
    pub mode: String,
}
#[derive(Clone, Serialize)]
pub struct SurfaceJob {
    pub id: String,
    pub target: SurfaceTarget,
    pub request: SurfaceRequest,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SurfaceSelection {
    pub session_id: u64,
    pub arguments: Value,
    pub fixed_bindings: Value,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum SurfaceCompletion {
    Conversation {
        #[serde(rename = "partId")]
        part_id: u64,
    },
    Cancelled,
    Failed,
}
#[derive(Clone)]
pub struct SurfaceContext {
    pub job: SurfaceJob,
    pub owner: String,
    pub nonce: String,
    pub subject: InstanceRecord,
}
enum Phase {
    Waiting,
    Claimed,
    Committing,
    Prepared(ConversationReference),
}
struct Pending {
    context: SurfaceContext,
    request_id: String,
    phase: Phase,
    started: Instant,
    send: oneshot::Sender<InspectionResult<Value>>,
}
#[derive(Default)]
pub struct SurfaceBroker {
    pending: Mutex<Option<Pending>>,
    cancelled: Mutex<Vec<(String, String, String, Instant)>>,
    budget: NotificationBudget,
}
impl SurfaceBroker {
    fn expire(pending: &mut Option<Pending>, now: Instant) {
        if pending
            .as_ref()
            .is_some_and(|job| now.saturating_duration_since(job.started) >= SURFACE_DEADLINE)
        {
            if let Some(job) = pending.take() {
                let _ = job.send.send(Err("SURFACE_TIMEOUT"));
            }
        }
    }
    pub fn begin(
        &self,
        owner: &str,
        nonce: &str,
        request_id: &str,
        subject: InstanceRecord,
        request: SurfaceRequest,
        now: Instant,
    ) -> InspectionResult<(String, oneshot::Receiver<InspectionResult<Value>>)> {
        request.validate()?;
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let mut cancelled = self.cancelled.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        cancelled.retain(|(_, _, _, at)| now.saturating_duration_since(*at) < SURFACE_DEADLINE);
        if cancelled
            .iter()
            .any(|(o, n, r, _)| o == owner && n == nonce && r == request_id)
        {
            return Err("SURFACE_CANCELLED");
        }
        if pending.is_some() {
            return Err("SURFACE_BUSY");
        }
        self.budget.admit(&subject.app_id, now).map_err(|code| {
            if code == "NOTIFICATION_RATE_LIMIT" {
                "SURFACE_RATE_LIMIT"
            } else {
                code
            }
        })?;
        let id = uuid::Uuid::new_v4().to_string();
        let (send, receive) = oneshot::channel();
        *pending = Some(Pending {
            context: SurfaceContext {
                job: SurfaceJob {
                    id: id.clone(),
                    target: SurfaceTarget {
                        app_id: subject.app_id.clone(),
                        revision_id: subject.revision_id.clone(),
                        entry_id: request.entry_id.clone(),
                        mode: request.mode.clone(),
                    },
                    request,
                },
                owner: owner.into(),
                nonce: nonce.into(),
                subject,
            },
            request_id: request_id.into(),
            phase: Phase::Waiting,
            started: now,
            send,
        });
        Ok((id, receive))
    }
    pub fn claim(&self, now: Instant) -> InspectionResult<Option<SurfaceJob>> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        Ok(pending
            .as_mut()
            .filter(|p| matches!(p.phase, Phase::Waiting))
            .map(|p| {
                p.phase = Phase::Claimed;
                p.context.job.clone()
            }))
    }
    pub fn context(&self, id: &str, now: Instant) -> InspectionResult<Option<SurfaceContext>> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        Ok(pending
            .as_ref()
            .filter(|p| p.context.job.id == id)
            .map(|p| p.context.clone()))
    }
    pub fn commit(&self, id: &str, now: Instant) -> InspectionResult<SurfaceContext> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let job = pending
            .as_mut()
            .filter(|p| p.context.job.id == id)
            .ok_or("SURFACE_CANCELLED")?;
        if !matches!(job.phase, Phase::Claimed) {
            return Err("SURFACE_NOT_COMMITTED");
        }
        job.phase = Phase::Committing;
        Ok(job.context.clone())
    }
    pub fn prepared(
        &self,
        id: &str,
        reference: ConversationReference,
        now: Instant,
    ) -> InspectionResult<()> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let job = pending
            .as_mut()
            .filter(|p| p.context.job.id == id)
            .ok_or("SURFACE_CANCELLED")?;
        if !matches!(job.phase, Phase::Committing)
            || reference.invocation_id != id
            || reference.app_id != job.context.subject.app_id
            || reference.revision_id != job.context.subject.revision_id
            || reference.entry_id != job.context.job.request.entry_id
            || reference.mode != "conversation_app"
        {
            return Err("SURFACE_NOT_COMMITTED");
        }
        job.phase = Phase::Prepared(reference);
        Ok(())
    }
    pub fn reference(&self, id: &str, now: Instant) -> InspectionResult<ConversationReference> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        match pending
            .as_ref()
            .filter(|p| p.context.job.id == id)
            .map(|p| &p.phase)
        {
            Some(Phase::Prepared(reference)) => Ok(reference.clone()),
            Some(_) => Err("SURFACE_NOT_COMMITTED"),
            None => Err("SURFACE_CANCELLED"),
        }
    }
    pub fn finish(
        &self,
        id: &str,
        error: Option<&'static str>,
        now: Instant,
    ) -> InspectionResult<()> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let job = pending
            .as_ref()
            .filter(|p| p.context.job.id == id)
            .ok_or("SURFACE_CANCELLED")?;
        if error.is_none() && !matches!(job.phase, Phase::Committing | Phase::Prepared(_)) {
            return Err("SURFACE_NOT_COMMITTED");
        }
        if let Some(job) = pending.take() {
            let result = error.map_or_else(
                || Ok(json!({"opened":true,"mode":job.context.job.request.mode})),
                Err,
            );
            let _ = job.send.send(result);
        }
        Ok(())
    }
    pub fn cancel(
        &self,
        owner: &str,
        nonce: &str,
        request_id: &str,
        now: Instant,
    ) -> InspectionResult<bool> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let mut cancelled = self.cancelled.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        cancelled.retain(|(_, _, _, at)| now.saturating_duration_since(*at) < SURFACE_DEADLINE);
        if !cancelled
            .iter()
            .any(|(o, n, r, _)| o == owner && n == nonce && r == request_id)
        {
            if cancelled.len() >= 32 {
                return Err("SURFACE_RATE_LIMIT");
            }
            cancelled.push((owner.into(), nonce.into(), request_id.into(), now));
        }
        if !pending.as_ref().is_some_and(|p| {
            p.context.owner == owner && p.context.nonce == nonce && p.request_id == request_id
        }) {
            return Ok(false);
        }
        if let Some(job) = pending.take() {
            let _ = job.send.send(Err("SURFACE_CANCELLED"));
        }
        Ok(true)
    }
}
