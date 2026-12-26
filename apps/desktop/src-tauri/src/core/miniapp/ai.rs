// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{
    management::instances::InstanceRecord, notifications::NotificationBudget, InspectionResult,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

pub const AI_DEADLINE: Duration = Duration::from_secs(180);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiRequest {
    pub prompt: String,
}
impl AiRequest {
    pub fn validate(&self) -> InspectionResult<()> {
        if self.prompt.trim().is_empty()
            || self.prompt.len() > 8192
            || self
                .prompt
                .chars()
                .any(|c| c.is_control() && !['\n', '\r', '\t'].contains(&c))
        {
            Err("INVALID_PARAMS")
        } else {
            Ok(())
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiJob {
    pub id: String,
    pub app_name: String,
    pub prompt: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum AiCompletion {
    Answer { text: String },
    Denied,
    Failed,
    Cancelled,
}

struct Pending {
    job: AiJob,
    owner: String,
    nonce: String,
    request_id: String,
    subject: InstanceRecord,
    claimed: bool,
    approved: bool,
    started: Instant,
    send: oneshot::Sender<InspectionResult<String>>,
}

#[derive(Default)]
pub struct AiBroker {
    pending: Mutex<Option<Pending>>,
    cancelled: Mutex<Vec<(String, String, String, Instant)>>,
    budget: NotificationBudget,
}
impl AiBroker {
    fn expire(pending: &mut Option<Pending>, now: Instant) {
        if pending
            .as_ref()
            .is_some_and(|job| now.saturating_duration_since(job.started) >= AI_DEADLINE)
        {
            if let Some(job) = pending.take() {
                let _ = job.send.send(Err("AI_TIMEOUT"));
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn begin(
        &self,
        owner: &str,
        nonce: &str,
        request_id: &str,
        subject: InstanceRecord,
        app_name: String,
        prompt: String,
        now: Instant,
    ) -> InspectionResult<(String, oneshot::Receiver<InspectionResult<String>>)> {
        AiRequest {
            prompt: prompt.clone(),
        }
        .validate()?;
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let mut cancelled = self.cancelled.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        cancelled.retain(|(_, _, _, at)| now.saturating_duration_since(*at) < AI_DEADLINE);
        if cancelled
            .iter()
            .any(|(o, n, r, _)| o == owner && n == nonce && r == request_id)
        {
            return Err("AI_CANCELLED");
        }
        drop(cancelled);
        if pending.is_some() {
            return Err("AI_BUSY");
        }
        self.budget.admit(&subject.app_id, now).map_err(|code| {
            if code == "NOTIFICATION_RATE_LIMIT" {
                "AI_RATE_LIMIT"
            } else {
                code
            }
        })?;
        let id = uuid::Uuid::new_v4().to_string();
        let (send, receive) = oneshot::channel();
        *pending = Some(Pending {
            job: AiJob {
                id: id.clone(),
                app_name,
                prompt,
            },
            owner: owner.into(),
            nonce: nonce.into(),
            request_id: request_id.into(),
            subject,
            claimed: false,
            approved: false,
            started: now,
            send,
        });
        Ok((id, receive))
    }
    pub fn claim(&self, now: Instant) -> InspectionResult<Option<AiJob>> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        Ok(pending.as_mut().filter(|job| !job.claimed).map(|job| {
            job.claimed = true;
            job.job.clone()
        }))
    }
    pub fn cancel_host(&self) -> InspectionResult<()> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        if let Some(job) = pending.take() {
            let _ = job.send.send(Err("AI_CANCELLED"));
        }
        Ok(())
    }
    pub fn subject(
        &self,
        id: &str,
        now: Instant,
    ) -> InspectionResult<Option<(String, String, InstanceRecord)>> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        Ok(pending
            .as_ref()
            .filter(|job| job.job.id == id)
            .map(|job| (job.owner.clone(), job.nonce.clone(), job.subject.clone())))
    }
    pub fn approve(&self, id: &str, now: Instant) -> InspectionResult<()> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let job = pending
            .as_mut()
            .filter(|job| job.job.id == id)
            .ok_or("AI_CANCELLED")?;
        if !job.claimed || job.approved {
            return Err("AI_NOT_APPROVED");
        }
        job.approved = true;
        Ok(())
    }
    pub fn complete(&self, id: &str, result: AiCompletion, now: Instant) -> InspectionResult<()> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::expire(&mut pending, now);
        let job = pending
            .as_ref()
            .filter(|job| job.job.id == id)
            .ok_or("AI_CANCELLED")?;
        if matches!(result, AiCompletion::Answer { .. }) && !job.approved {
            return Err("AI_NOT_APPROVED");
        }
        let outcome = match result {
            AiCompletion::Answer { text } if text.len() <= 32768 => Ok(text),
            AiCompletion::Answer { .. } => Err("AI_RESULT_LIMIT"),
            AiCompletion::Denied => Err("AI_DENIED"),
            AiCompletion::Failed => Err("AI_FAILED"),
            AiCompletion::Cancelled => Err("AI_CANCELLED"),
        };
        if let Some(job) = pending.take() {
            let _ = job.send.send(outcome);
        }
        Ok(())
    }
    pub fn cancel(&self, owner: &str, nonce: &str, request_id: &str) -> InspectionResult<bool> {
        let mut pending = self.pending.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let now = Instant::now();
        let mut cancelled = self.cancelled.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        cancelled.retain(|(_, _, _, at)| now.saturating_duration_since(*at) < AI_DEADLINE);
        if !cancelled
            .iter()
            .any(|(o, n, r, _)| o == owner && n == nonce && r == request_id)
        {
            if cancelled.len() >= 32 {
                return Err("AI_RATE_LIMIT");
            }
            cancelled.push((owner.into(), nonce.into(), request_id.into(), now));
        }
        if !pending.as_ref().is_some_and(|job| {
            job.owner == owner && job.nonce == nonce && job.request_id == request_id
        }) {
            return Ok(false);
        }
        if let Some(job) = pending.take() {
            let _ = job.send.send(Err("AI_CANCELLED"));
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn subject() -> InstanceRecord {
        serde_json::from_value(json!({"formatVersion":1,"generation":1,
            "instanceId":"5592a01f-f31a-4f40-8b1b-54fd0c28aa27","appId":"c5801587-a99a-4ef4-a671-7d590b2dfc8b",
            "revisionId":format!("sha256:{}","a".repeat(64)),"entryId":"main","mode":"standalone_tool",
            "parameters":{},"fixedBindings":{},"conversationId":null,"invocationId":null,"schemaVersion":1,"restore":false})).unwrap()
    }
    #[test]
    fn user_given_a_pending_ai_request_when_the_host_claims_and_approves_then_only_one_final_answer_is_delivered(
    ) {
        let broker = AiBroker::default();
        let now = Instant::now();
        let (id, mut result) = broker
            .begin(
                "main",
                "nonce",
                "rpc",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now,
            )
            .unwrap();
        assert!(broker
            .begin(
                "other",
                "other",
                "rpc",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now
            )
            .is_err());
        assert_eq!(broker.claim(now).unwrap().unwrap().prompt, "Explain");
        assert!(broker.claim(now).unwrap().is_none());
        assert_eq!(
            broker.complete(
                &id,
                AiCompletion::Answer {
                    text: "early".into()
                },
                now
            ),
            Err("AI_NOT_APPROVED")
        );
        broker.approve(&id, now).unwrap();
        assert_eq!(broker.approve(&id, now), Err("AI_NOT_APPROVED"));
        broker
            .complete(
                &id,
                AiCompletion::Answer {
                    text: "Answer".into(),
                },
                now,
            )
            .unwrap();
        assert_eq!(result.try_recv().unwrap().unwrap(), "Answer");
        assert!(broker.subject(&id, now).unwrap().is_none());
        assert_eq!(
            broker.complete(
                &id,
                AiCompletion::Answer {
                    text: "late".into()
                },
                now
            ),
            Err("AI_CANCELLED")
        );
    }
    #[test]
    fn user_given_a_waiting_ai_request_when_another_view_cancels_or_time_expires_then_only_the_original_view_can_cancel_and_capacity_recovers(
    ) {
        let broker = AiBroker::default();
        let now = Instant::now();
        let (id, mut result) = broker
            .begin(
                "main",
                "one",
                "rpc",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now,
            )
            .unwrap();
        assert!(!broker.cancel("other", "one", "rpc").unwrap());
        assert!(!broker.cancel("main", "two", "rpc").unwrap());
        assert!(broker.subject(&id, now).unwrap().is_some());
        assert!(broker.cancel("main", "one", "rpc").unwrap());
        assert_eq!(result.try_recv().unwrap(), Err("AI_CANCELLED"));
        let (next, mut result) = broker
            .begin(
                "main",
                "one",
                "rpc-next",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now,
            )
            .unwrap();
        assert!(broker.subject(&next, now + AI_DEADLINE).unwrap().is_none());
        assert_eq!(result.try_recv().unwrap(), Err("AI_TIMEOUT"));
        assert!(broker
            .begin(
                "main",
                "one",
                "rpc-last",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now + AI_DEADLINE
            )
            .is_ok());
    }
    #[test]
    fn user_given_cancellation_during_authorization_when_the_request_arrives_later_then_it_never_enters_review(
    ) {
        let broker = AiBroker::default();
        let now = Instant::now();
        broker.cancel("main", "one", "rpc").unwrap();
        assert!(matches!(
            broker.begin(
                "main",
                "one",
                "rpc",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now
            ),
            Err("AI_CANCELLED")
        ));
        assert!(broker.claim(now).unwrap().is_none());
        for _ in 0..3 {
            let (id, _) = broker
                .begin(
                    "main",
                    "one",
                    "other",
                    subject(),
                    "Tool".into(),
                    "Explain".into(),
                    now,
                )
                .unwrap();
            broker.complete(&id, AiCompletion::Denied, now).unwrap();
        }
        assert!(matches!(
            broker.begin(
                "main",
                "one",
                "other",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now
            ),
            Err("AI_RATE_LIMIT")
        ));
        assert!(broker
            .begin(
                "main",
                "one",
                "other",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now + Duration::from_secs(60)
            )
            .is_ok());
    }
    #[test]
    fn user_given_excessive_or_spoofed_ai_input_when_requesting_then_no_work_is_accepted_and_output_limits_remain_enforced(
    ) {
        assert!(
            serde_json::from_value::<AiRequest>(json!({"prompt":"Explain","sessionId":42}))
                .is_err()
        );
        for prompt in [" ".into(), "x".repeat(8193), "a\0b".into()] {
            assert_eq!(AiRequest { prompt }.validate(), Err("INVALID_PARAMS"));
        }
        let broker = AiBroker::default();
        let now = Instant::now();
        let (id, mut result) = broker
            .begin(
                "main",
                "one",
                "rpc",
                subject(),
                "Tool".into(),
                "Explain".into(),
                now,
            )
            .unwrap();
        broker.claim(now).unwrap();
        broker.approve(&id, now).unwrap();
        broker
            .complete(
                &id,
                AiCompletion::Answer {
                    text: "x".repeat(32769),
                },
                now,
            )
            .unwrap();
        assert_eq!(result.try_recv().unwrap(), Err("AI_RESULT_LIMIT"));
    }
}
