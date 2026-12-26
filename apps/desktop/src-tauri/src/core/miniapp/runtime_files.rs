// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::files;
use tauri_plugin_dialog::DialogExt;

impl MiniappRuntime {
    pub(super) async fn dispatch_files<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        owner: String,
        request: RpcRequest,
    ) -> InspectionResult<Value> {
        let subject = self.attachments.subject(&owner, &request.nonce)?;
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        if matches!(request.method.as_str(), "files.read" | "files.release") {
            let lifecycle = self
                .lifecycle
                .clone()
                .try_acquire_owned()
                .map_err(|_| "MINIAPP_BUSY")?;
            let attachments = self.attachments.clone();
            return tauri::async_runtime::spawn_blocking(move || {
                let _lifecycle = lifecycle;
                instances::check_capability(&root, &subject, "files:read")?;
                if request.method == "files.read" {
                    let params: files::ReadRequest =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    serde_json::to_value(attachments.read_selected_file(
                        &owner,
                        &request.nonce,
                        &params,
                    )?)
                    .map_err(|_| "INVALID_RECORD")
                } else {
                    let params: files::HandleRequest =
                        serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
                    attachments.release_selected_file(&owner, &request.nonce, &params.handle)?;
                    Ok(json!({"released": true}))
                }
            })
            .await
            .map_err(|_| "MINIAPP_SCAN_ABORTED")?;
        }

        let export = if request.method == "files.export" {
            let params: files::ExportRequest =
                serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
            let bytes = params.decode()?;
            Some((params.name, bytes))
        } else {
            let _: files::SelectRequest =
                serde_json::from_value(request.params).map_err(|_| "INVALID_PARAMS")?;
            None
        };
        let permission = if export.is_some() {
            "files:export"
        } else {
            "files:read"
        };
        let checked_root = root.clone();
        let checked_subject = subject.clone();
        let name = tauri::async_runtime::spawn_blocking(move || {
            instances::authorized_app_name(&checked_root, &checked_subject, permission)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.attachments.subject(&owner, &request.nonce)?;
        let window = app.get_webview_window(&owner).ok_or("INSTANCE_CLOSED")?;
        let permit = self
            .file_dialogs
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        self.file_budget
            .admit(&subject.app_id, std::time::Instant::now())?;
        let (send, receive) = tokio::sync::oneshot::channel();
        let dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(format!("TouchAI · {name}"));
        if let Some((name, _)) = &export {
            dialog.set_file_name(name).save_file(move |selected| {
                // Keep admission until the OS closes the dialog, even if the request is gone.
                let _ = send.send((selected.map(|path| vec![path]), permit));
            });
        } else {
            dialog.pick_files(move |selected| {
                let _ = send.send((selected, permit));
            });
        }
        let (selected, permit) = receive.await.map_err(|_| "FILE_DIALOG_UNAVAILABLE")?;
        self.attachments.subject(&owner, &request.nonce)?;
        let Some(selected) = selected else {
            return Ok(Value::Null);
        };
        if selected.is_empty() || selected.len() > files::MAX_VIEW_FILES {
            return Err("FILE_LIMIT");
        }
        let paths = selected
            .into_iter()
            .map(|path| path.into_path().map_err(|_| "FILE_UNREADABLE"))
            .collect::<InspectionResult<Vec<_>>>()?;
        let lifecycle = self
            .lifecycle
            .clone()
            .try_acquire_owned()
            .map_err(|_| "MINIAPP_BUSY")?;
        let attachments = self.attachments.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            let _lifecycle = lifecycle;
            instances::check_capability(&root, &subject, permission)?;
            attachments.subject(&owner, &request.nonce)?;
            if let Some((_, bytes)) = export {
                files::export_new(&paths[0], &bytes)?;
                Ok(json!({"saved": true}))
            } else {
                let snapshots = paths
                    .iter()
                    .map(|path| files::FileSnapshot::capture(path))
                    .collect::<InspectionResult<Vec<_>>>()?;
                // Snapshot capture can take time; a detached document must receive no handles.
                instances::check_capability(&root, &subject, permission)?;
                serde_json::to_value(attachments.retain_selected_files(
                    &owner,
                    &request.nonce,
                    snapshots,
                )?)
                .map_err(|_| "INVALID_RECORD")
            }
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    }
}
