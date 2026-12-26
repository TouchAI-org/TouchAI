// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::geometry::{self, WidgetSize, WorkArea};
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct PlacementQueue {
    pending: BTreeMap<String, (instances::InstanceRecord, instances::Placement)>,
    running: bool,
}

pub(super) fn restore_visible<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    saved: Option<&instances::Placement>,
) -> InspectionResult<()> {
    let areas = window
        .available_monitors()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?
        .into_iter()
        .map(|monitor| {
            let area = monitor.work_area();
            WorkArea {
                x: area.position.x,
                y: area.position.y,
                width: area.size.width,
                height: area.size.height,
                scale: monitor.scale_factor(),
            }
        })
        .collect::<Vec<_>>();
    let size = window.outer_size().map_err(|_| "RUNTIME_UNAVAILABLE")?;
    if let Some((x, y)) = geometry::visible_position(saved, &areas, (size.width, size.height)) {
        window
            .set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
    }
    Ok(())
}

pub(super) fn current_placement<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> InspectionResult<instances::Placement> {
    let scale = window.scale_factor().map_err(|_| "RUNTIME_UNAVAILABLE")?;
    let position = window
        .outer_position()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?
        .to_logical::<i32>(scale);
    let size = window
        .inner_size()
        .map_err(|_| "RUNTIME_UNAVAILABLE")?
        .to_logical::<u32>(scale);
    Ok(instances::Placement {
        x: position.x,
        y: position.y,
        width: size.width.clamp(240, 4096),
        height: size.height.clamp(240, 4096),
    })
}

impl MiniappRuntime {
    pub fn capture_window<R: Runtime>(&self, app: &tauri::AppHandle<R>, label: &str) {
        let result = (|| {
            let (subject, _) = self.attachments.window_subject(label)?;
            let window = app.get_webview_window(label).ok_or("INSTANCE_CLOSED")?;
            if window.is_minimized().map_err(|_| "RUNTIME_UNAVAILABLE")?
                || window.is_maximized().map_err(|_| "RUNTIME_UNAVAILABLE")?
            {
                return Ok(());
            }
            let placement = current_placement(&window)?;
            let mut queue = self.placements.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
            if queue.pending.len() >= 16 && !queue.pending.contains_key(&subject.instance_id) {
                return Err("RUNTIME_LIMIT");
            }
            queue
                .pending
                .insert(subject.instance_id.clone(), (subject, placement));
            if queue.running {
                return Ok(());
            }
            queue.running = true;
            drop(queue);
            let runtime = self.clone();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                    let Ok(_lifecycle) = runtime.lifecycle.clone().acquire_owned().await else {
                        return;
                    };
                    let pending = {
                        let Ok(mut queue) = runtime.placements.lock() else {
                            return;
                        };
                        if queue.pending.is_empty() {
                            queue.running = false;
                            return;
                        }
                        std::mem::take(&mut queue.pending)
                    };
                    for (_, (subject, placement)) in pending {
                        let app_id = subject.app_id.clone();
                        let instance_id = subject.instance_id.clone();
                        let result = tauri::async_runtime::spawn_blocking(move || {
                            let root = crate::core::system::paths::app_directory_path(
                                crate::core::system::paths::AppDirectory::Data,
                            )
                            .map_err(|_| "MINIAPP_IO")?;
                            instances::capture_placement(&root, &subject, placement)
                        })
                        .await
                        .map_err(|_| "MINIAPP_SCAN_ABORTED")
                        .and_then(|result| result);
                        let error = result.err();
                        if let Some(code) = error {
                            log::warn!("Miniapp placement persistence failed: {code}");
                        }
                        if app
                            .emit(
                                "miniapp-instance-changed",
                                json!({"appId":app_id,"instanceId":instance_id,"error":error}),
                            )
                            .is_err()
                        {
                            log::warn!("Miniapp placement update notification failed");
                        }
                    }
                }
            });
            Ok(())
        })();
        if let Err(code) = result {
            if code != "INSTANCE_CLOSED" {
                log::warn!("Miniapp placement capture failed: {code}");
            }
        }
    }

    pub async fn resize_widget<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        app_id: &str,
        instance_id: &str,
        size: WidgetSize,
    ) -> InspectionResult<instances::InstancePreferences> {
        let (permit, _lifecycle) = self.window_operation().await?;
        let label = format!("miniapp-{instance_id}");
        let (subject, sizes) = self.attachments.window_subject(&label)?;
        if subject.app_id != app_id || subject.mode != "desktop_widget" || !sizes.contains(&size) {
            return Err("MODE_UNSUPPORTED");
        }
        let root = crate::core::system::paths::app_directory_path(
            crate::core::system::paths::AppDirectory::Data,
        )
        .map_err(|_| "MINIAPP_IO")?;
        let checked_root = root.clone();
        let checked_subject = subject.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            instances::prepare_instance(&checked_root, &checked_subject)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        self.attachments.window_subject(&label)?;
        let window = app.get_webview_window(&label).ok_or("INSTANCE_CLOSED")?;
        self.placements
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .pending
            .remove(instance_id);
        window
            .set_size(tauri::LogicalSize::new(size.pixels(), size.pixels()))
            .map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let placement = current_placement(&window)?;
        // Native resize completion can be asynchronous. Persist the requested preset size.
        let placement = instances::Placement {
            width: size.pixels(),
            height: size.pixels(),
            ..placement
        };
        tauri::async_runtime::spawn_blocking(move || {
            instances::capture_placement(&root, &subject, placement)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")?
    }
}
