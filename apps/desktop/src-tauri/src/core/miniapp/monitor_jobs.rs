// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::InspectionResult;
use std::{collections::BTreeMap, sync::Mutex};
use tokio::sync::watch;
use uuid::Uuid;

struct Job {
    token: Uuid,
    cancel: watch::Sender<bool>,
}

#[derive(Default)]
pub struct MonitorJobs(Mutex<BTreeMap<(String, String), Job>>);

pub struct ActiveMonitor {
    pub token: Uuid,
    cancel: watch::Receiver<bool>,
}
impl ActiveMonitor {
    pub async fn cancelled(&mut self) {
        while !*self.cancel.borrow_and_update() {
            if self.cancel.changed().await.is_err() {
                break;
            }
        }
    }
}
impl MonitorJobs {
    pub fn start(
        &self,
        app_id: &str,
        instance_id: &str,
    ) -> InspectionResult<Option<ActiveMonitor>> {
        let mut jobs = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let key = (app_id.to_owned(), instance_id.to_owned());
        if jobs.contains_key(&key) {
            return Ok(None);
        }
        if jobs.len() >= 16 {
            return Err("MONITOR_LIMIT");
        }
        let token = Uuid::new_v4();
        let (cancel, receiver) = watch::channel(false);
        jobs.insert(key, Job { token, cancel });
        Ok(Some(ActiveMonitor {
            token,
            cancel: receiver,
        }))
    }
    pub fn running(&self, app_id: &str, instance_id: &str) -> InspectionResult<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .contains_key(&(app_id.to_owned(), instance_id.to_owned())))
    }
    pub fn stop(&self, app_id: &str, instance_id: Option<&str>) -> InspectionResult<()> {
        self.0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .retain(|(app, id), job| {
                if app == app_id && instance_id.is_none_or(|wanted| wanted == id) {
                    job.cancel.send_replace(true);
                    false
                } else {
                    true
                }
            });
        Ok(())
    }
    pub fn finish(&self, app_id: &str, instance_id: &str, token: Uuid) -> InspectionResult<()> {
        let mut jobs = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let key = (app_id.to_owned(), instance_id.to_owned());
        if jobs.get(&key).is_some_and(|job| job.token == token) {
            jobs.remove(&key);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn user_given_an_active_monitor_when_revoked_and_restarted_then_the_old_request_is_cancelled_without_stopping_the_new_worker(
    ) {
        let jobs = MonitorJobs::default();
        let mut old = jobs.start("app", "instance").unwrap().unwrap();
        assert!(jobs.start("app", "instance").unwrap().is_none());
        jobs.stop("app", Some("instance")).unwrap();
        old.cancelled().await;
        let next = jobs.start("app", "instance").unwrap().unwrap();
        jobs.finish("app", "instance", old.token).unwrap();
        assert!(jobs.running("app", "instance").unwrap());
        jobs.finish("app", "instance", next.token).unwrap();
        assert!(!jobs.running("app", "instance").unwrap());
    }

    #[tokio::test]
    async fn user_given_the_monitor_limit_when_an_app_is_disabled_then_its_jobs_cancel_and_capacity_becomes_available(
    ) {
        let jobs = MonitorJobs::default();
        let mut active = Vec::new();
        for id in 0..16 {
            active.push(jobs.start("app", &id.to_string()).unwrap().unwrap());
        }
        assert!(matches!(
            jobs.start("another", "extra"),
            Err("MONITOR_LIMIT")
        ));
        jobs.stop("app", None).unwrap();
        for job in &mut active {
            job.cancelled().await;
        }
        assert!(jobs.start("another", "extra").unwrap().is_some());
    }
}
