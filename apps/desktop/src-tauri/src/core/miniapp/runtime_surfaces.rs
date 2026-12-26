// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::surfaces::{wait_for_result, SurfaceRequest, SurfaceSelection};
use std::time::Instant;

struct RequestLease {
    runtime: MiniappRuntime,
    id: String,
}
impl Drop for RequestLease {
    fn drop(&mut self) {
        let _ = self
            .runtime
            .surfaces
            .finish(&self.id, Some("SURFACE_CANCELLED"), Instant::now());
    }
}
impl MiniappRuntime {
    pub async fn surface_active(&self, id: &str) -> InspectionResult<bool> {
        let _check = self
            .surface_checks
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "SURFACE_UNAVAILABLE")?;
        let Some(context) = self.surfaces.context(id, Instant::now())? else {
            return Ok(false);
        };
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let subject = context.subject.clone();
        let allowed = tauri::async_runtime::spawn_blocking(move || {
            instances::check_surface_authority(&root, &subject)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?;
        if allowed.is_err()
            || self
                .attachments
                .subject(&context.owner, &context.nonce)
                .is_err()
        {
            let _ = self
                .surfaces
                .finish(id, Some("SURFACE_CANCELLED"), Instant::now());
            return Ok(false);
        }
        Ok(self.surfaces.context(id, Instant::now())?.is_some())
    }
    pub(super) async fn dispatch_surface<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        owner: String,
        request: RpcRequest,
    ) -> InspectionResult<Value> {
        let subject = self.attachments.subject(&owner, &request.nonce)?;
        if request.method == "surface.cancel" {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase", deny_unknown_fields)]
            struct Cancel {
                request_id: String,
            }
            let params: Cancel =
                serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
            uuid::Uuid::parse_str(&params.request_id).map_err(|_| "INVALID_PARAMS")?;
            return Ok(
                json!({"cancelled":self.surfaces.cancel(&owner,&request.nonce,&params.request_id,Instant::now())?}),
            );
        }
        let params: SurfaceRequest =
            serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
        params.validate()?;
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let checked = subject.clone();
        let target = params.clone();
        tauri::async_runtime::spawn_blocking(move || {
            instances::prepare_surface_open(&root, &checked, &target)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.attachments.subject(&owner, &request.nonce)?;
        let (id, receive) = self.surfaces.begin(
            &owner,
            &request.nonce,
            &request.id,
            subject,
            params,
            Instant::now(),
        )?;
        let _lease = RequestLease {
            runtime: self.clone(),
            id: id.clone(),
        };
        app.emit_to("main", "miniapp-surface-requested", ())
            .map_err(|_| "SURFACE_UNAVAILABLE")?;
        wait_for_result(receive, || self.surface_active(&id)).await
    }
    pub async fn launch_surface<R: Runtime>(
        &self,
        caller: &Webview<R>,
        id: &str,
        selection: Option<SurfaceSelection>,
        conversation: Option<String>,
        theme: Value,
        locale: &str,
    ) -> InspectionResult<Value> {
        super::super::miniapp::theme::validate_runtime_theme(&theme)?;
        let (_permit, _lifecycle) = self.window_operation().await?;
        if !self.surface_active(id).await? {
            return Err("SURFACE_CANCELLED");
        }
        let context = self
            .surfaces
            .context(id, Instant::now())?
            .ok_or("SURFACE_CANCELLED")?;
        let mut target = context.job.request.clone();
        if target.mode == "conversation_app" {
            let selected = selection.ok_or("CONVERSATION_REQUIRED")?;
            if conversation.is_none() {
                return Err("CONVERSATION_REQUIRED");
            }
            target.arguments = selected.arguments;
            target.fixed_bindings = selected.fixed_bindings;
        } else if selection.is_some() || conversation.is_some() {
            return Err("INVALID_PARAMS");
        }
        target.validate()?;
        if target.mode != "conversation_app" {
            self.initialize(caller).await?;
        }
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let source = context.subject.clone();
        let mut request = tauri::async_runtime::spawn_blocking(move || {
            instances::prepare_surface_open(&root, &source, &target)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.attachments.subject(&context.owner, &context.nonce)?;
        self.surfaces.commit(id, Instant::now())?;
        let result = async {
            let root = crate::core::system::paths::app_directory_path(
                crate::core::system::paths::AppDirectory::Data,
            )
            .map_err(|_| "MINIAPP_IO")?;
            if request.mode == "conversation_app" {
                request.conversation_id = conversation;
                request.invocation_id = Some(id.into());
                let reference = tauri::async_runtime::spawn_blocking(move || {
                    let instance = instances::open_instance(&root, &request)?;
                    instances::create_conversation_reference(&root, &instance)
                })
                .await
                .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
                self.surfaces
                    .prepared(id, reference.clone(), Instant::now())?;
                return Ok(json!({"kind":"conversation","reference":reference}));
            }
            let (subject, prepared, preferences) =
                tauri::async_runtime::spawn_blocking(move || {
                    let subject = instances::open_instance(&root, &request)?;
                    let prepared = instances::prepare_instance(&root, &subject)?;
                    let preferences =
                        instances::get_instance(&root, &subject.app_id, &subject.instance_id)?
                            .preferences;
                    Ok::<_, &'static str>((subject, prepared, preferences))
                })
                .await
                .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
            self.attachments.subject(&context.owner, &context.nonce)?;
            if self.surfaces.context(id, Instant::now())?.is_none() {
                return Err("SURFACE_CANCELLED");
            }
            open_prepared_window(
                caller,
                self,
                subject,
                prepared,
                preferences,
                theme,
                true,
                locale,
            )
            .await?;
            self.surfaces.finish(id, None, Instant::now())?;
            Ok(json!({"kind":"window"}))
        }
        .await;
        if let Err(code) = &result {
            let _ = self.surfaces.finish(id, Some(code), Instant::now());
        }
        result
    }
}
