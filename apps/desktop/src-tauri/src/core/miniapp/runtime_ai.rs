// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::ai::{AiCompletion, AiRequest, AI_DEADLINE};
use std::time::Instant;

struct RequestLease {
    runtime: MiniappRuntime,
    id: String,
}
impl Drop for RequestLease {
    fn drop(&mut self) {
        let _ = self
            .runtime
            .ai
            .complete(&self.id, AiCompletion::Cancelled, Instant::now());
    }
}

impl MiniappRuntime {
    pub async fn ai_active(&self, id: &str) -> InspectionResult<bool> {
        let _check = self
            .ai_checks
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "AI_UNAVAILABLE")?;
        let Some((owner, nonce, subject)) = self.ai.subject(id, Instant::now())? else {
            return Ok(false);
        };
        if self.attachments.subject(&owner, &nonce).is_err() {
            let _ = self
                .ai
                .complete(id, AiCompletion::Cancelled, Instant::now());
            return Ok(false);
        }
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let allowed = tauri::async_runtime::spawn_blocking(move || {
            instances::check_capability(&root, &subject, "ai:request")
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?;
        if allowed.is_err() {
            let _ = self
                .ai
                .complete(id, AiCompletion::Cancelled, Instant::now());
            return Ok(false);
        }
        Ok(self.ai.subject(id, Instant::now())?.is_some()
            && self.attachments.subject(&owner, &nonce).is_ok())
    }

    pub(super) async fn dispatch_ai<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        owner: String,
        request: RpcRequest,
    ) -> InspectionResult<Value> {
        let subject = self.attachments.subject(&owner, &request.nonce)?;
        if request.method == "ai.cancel" {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase", deny_unknown_fields)]
            struct Cancel {
                request_id: String,
            }
            let params: Cancel =
                serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
            if uuid::Uuid::parse_str(&params.request_id).is_err() {
                return Err("INVALID_PARAMS");
            }
            return Ok(
                json!({"cancelled":self.ai.cancel(&owner, &request.nonce, &params.request_id)?}),
            );
        }
        let params: AiRequest =
            serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
        params.validate()?;
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let checked = subject.clone();
        let name = tauri::async_runtime::spawn_blocking(move || {
            instances::authorized_app_name(&root, &checked, "ai:request")
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.attachments.subject(&owner, &request.nonce)?;
        let (id, receive) = self.ai.begin(
            &owner,
            &request.nonce,
            &request.id,
            subject,
            name,
            params.prompt,
            Instant::now(),
        )?;
        let _lease = RequestLease {
            runtime: self.clone(),
            id: id.clone(),
        };
        app.emit_to("main", "miniapp-ai-requested", ())
            .map_err(|_| "AI_UNAVAILABLE")?;
        let wait = async {
            tokio::pin!(receive);
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(1));
            loop {
                tokio::select! {
                    biased;
                    result = &mut receive => return result.map_err(|_| "AI_CANCELLED")?,
                    _ = interval.tick() => {
                        if self.attachments.subject(&owner, &request.nonce).is_err() { return Err("AI_CANCELLED"); }
                    }
                }
            }
        };
        let text = tokio::time::timeout(AI_DEADLINE, wait)
            .await
            .map_err(|_| "AI_TIMEOUT")??;
        Ok(json!({"text":text}))
    }
}
