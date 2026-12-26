// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::{
    miniapp::{
        management::{credentials, monitors},
        monitor_jobs::ActiveMonitor,
    },
    system::paths::{app_directory_path, AppDirectory},
};
use std::{
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

impl MiniappRuntime {
    pub async fn restore_monitors<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
    ) -> InspectionResult<monitors::MonitorCandidates> {
        let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
        let permit = self
            .monitor_checks
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let mut candidates = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            monitors::candidates(&root)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        for subject in &candidates.instances {
            if let Err(code) = self.start_monitor(app, subject.clone()).await {
                log::warn!("Miniapp monitor restoration failed: {code}");
                app.emit(
                    "miniapp-instance-changed",
                    json!({"appId":subject.app_id,"instanceId":subject.instance_id,"error":code}),
                )
                .map_err(|_| "RUNTIME_UNAVAILABLE")?;
                if candidates.diagnostics.len() < 64 {
                    candidates
                        .diagnostics
                        .push(super::super::miniapp::PackageDiagnostic {
                            package_path: format!(
                                "{}/instances/{}",
                                subject.app_id, subject.instance_id
                            ),
                            code,
                        });
                } else {
                    candidates.truncated = true;
                }
            }
        }
        Ok(candidates)
    }

    pub async fn start_monitor<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        subject: instances::InstanceRecord,
    ) -> InspectionResult<()> {
        if self
            .monitors
            .running(&subject.app_id, &subject.instance_id)?
        {
            return Ok(());
        }
        let root = app_directory_path(AppDirectory::Data).map_err(|_| "MINIAPP_IO")?;
        let prepared = {
            let root = root.clone();
            let subject = subject.clone();
            let permit = self
                .monitor_checks
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| "RUNTIME_UNAVAILABLE")?;
            tauri::async_runtime::spawn_blocking(move || {
                let _permit = permit;
                monitors::prepare(&root, &subject)
            })
            .await
            .map_err(|_| "MINIAPP_SCAN_ABORTED")??
        };
        let Some(mut active) = self.monitors.start(&subject.app_id, &subject.instance_id)? else {
            return Ok(());
        };
        let runtime = self.clone();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let result = runtime
                .monitor_loop(&app, &root, &subject, prepared, &mut active)
                .await;
            if runtime
                .monitors
                .finish(&subject.app_id, &subject.instance_id, active.token)
                .is_err()
            {
                log::warn!("Miniapp monitor cleanup failed");
            }
            if let Err(code) = result {
                log::warn!("Miniapp monitor stopped: {code}");
            }
            if app.emit("miniapp-instance-changed",json!({"appId":subject.app_id,"instanceId":subject.instance_id,"error":result.err()})).is_err() { log::warn!("Miniapp monitor status delivery failed"); }
        });
        Ok(())
    }

    async fn monitor_loop<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        root: &PathBuf,
        subject: &instances::InstanceRecord,
        mut prepared: monitors::PreparedMonitor,
        active: &mut ActiveMonitor,
    ) -> InspectionResult<()> {
        loop {
            let generation = prepared.record.generation;
            let operation = self.monitor_request(root, subject, &prepared);
            let response = tokio::select! {
                biased;
                _ = active.cancelled() => return Ok(()),
                result = tokio::time::timeout(Duration::from_secs(8),operation) => result.unwrap_or(Err("NETWORK_TIMEOUT")),
            };
            let lifecycle = tokio::select! {
                biased;
                _ = active.cancelled() => return Ok(()),
                result = self.lifecycle.clone().acquire_owned() => result.map_err(|_| "RUNTIME_UNAVAILABLE")?,
            };
            let write_root = root.clone();
            let write_subject = subject.clone();
            let definition = prepared.definition.clone();
            let notifications = self.notifications.clone();
            let identifier = app.config().identifier.clone();
            let permit = self
                .monitor_checks
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| "RUNTIME_UNAVAILABLE")?;
            // Completion and notification share the lifecycle permit with disable/pause/toggle.
            let completed = tauri::async_runtime::spawn_blocking(move || {
                let _lifecycle = lifecycle;
                let _permit = permit;
                let now = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_err(|_| "RUNTIME_UNAVAILABLE")?
                    .as_millis() as u64;
                let (mut record, alert) = monitors::complete(
                    &write_root,
                    &write_subject,
                    generation,
                    &definition,
                    response,
                    now,
                )?;
                if alert {
                    let delivered = (|| {
                        let name = instances::authorized_app_name(
                            &write_root,
                            &write_subject,
                            "notifications:send",
                        )?;
                        notifications.admit(&write_subject.app_id, std::time::Instant::now())?;
                        let body = &definition.alert.as_ref().ok_or("INVALID_MANIFEST")?.message;
                        #[cfg(windows)]
                        {
                            platform::send_notification(&identifier, &name, body)
                        }
                        #[cfg(not(windows))]
                        {
                            let _ = (identifier, name, body);
                            Err("RUNTIME_UNSUPPORTED")
                        }
                    })();
                    if let Err(code) = delivered {
                        record = match monitors::notification_failed(
                            &write_root,
                            &write_subject,
                            record.generation,
                            code,
                        ) {
                            Ok(saved) => saved,
                            Err(error) => {
                                log::warn!(
                                    "Miniapp notification error persistence failed: {error}"
                                );
                                return Ok((record, Some(error)));
                            }
                        };
                    }
                }
                Ok::<_, &'static str>((record, None))
            })
            .await
            .map_err(|_| "MINIAPP_SCAN_ABORTED")?;
            let error = match completed {
                Ok((record, error)) => {
                    prepared.record = record;
                    error
                }
                // A backup or foreground state write can hold the file lock. Skip this
                // sample and wait the normal interval; there is no retry/catch-up queue.
                Err("MINIAPP_SCAN_BUSY") => {
                    log::warn!("Miniapp monitor sample deferred: MINIAPP_SCAN_BUSY");
                    Some("MINIAPP_SCAN_BUSY")
                }
                Err(code) => return Err(code),
            };
            app.emit(
                "miniapp-instance-changed",
                json!({"appId":subject.app_id,"instanceId":subject.instance_id,"error":error}),
            )
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
            tokio::select! {
                biased;
                _ = active.cancelled() => return Ok(()),
                _ = tokio::time::sleep(Duration::from_secs(prepared.definition.delay_seconds(prepared.record.failures))) => {},
            }
        }
    }

    async fn monitor_request(
        &self,
        root: &PathBuf,
        subject: &instances::InstanceRecord,
        prepared: &monitors::PreparedMonitor,
    ) -> InspectionResult<network::HttpResponse> {
        let _permit = self
            .network_calls
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        self.attachments.admit_background_network(&subject.app_id)?;
        let request = prepared
            .definition
            .request(&subject.parameters, &prepared.origins)?;
        self.check_monitor(root, subject, prepared.record.generation)
            .await?;
        let resolved = network::resolve(request, &prepared.origins).await?;
        let origin = resolved.origin();
        let credential_root = root.clone();
        let credential_subject = subject.clone();
        let permit = self
            .monitor_checks
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let authorization = tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            credentials::authorization(&credential_root, &credential_subject, &origin)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.check_monitor(root, subject, prepared.record.generation)
            .await?;
        let response = network::send(resolved, authorization).await?;
        self.check_monitor(root, subject, prepared.record.generation)
            .await?;
        Ok(response)
    }

    async fn check_monitor(
        &self,
        root: &PathBuf,
        subject: &instances::InstanceRecord,
        generation: u64,
    ) -> InspectionResult<()> {
        let root = root.clone();
        let subject = subject.clone();
        let permit = self
            .monitor_checks
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            monitors::check(&root, &subject, generation)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    }
}
