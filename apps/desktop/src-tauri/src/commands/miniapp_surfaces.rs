// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use miniapp::surfaces::{SurfaceCompletion, SurfaceJob, SurfaceSelection};
use serde_json::Value;
use std::time::Instant;

fn require_main<R: Runtime>(webview: &Webview<R>) -> Result<(), String> {
    if webview.label() != "main" || !trusted_host_caller(webview) {
        Err("MINIAPP_CALLER_DENIED".into())
    } else {
        Ok(())
    }
}

#[tauri::command]
pub async fn miniapp_claim_surface<R: Runtime>(
    webview: Webview<R>,
) -> Result<Option<SurfaceJob>, String> {
    require_main(&webview)?;
    let runtime = webview.state::<MiniappRuntime>();
    let job = runtime
        .surfaces
        .claim(Instant::now())
        .map_err(str::to_string)?;
    if let Some(job) = &job {
        if !runtime
            .surface_active(&job.id)
            .await
            .map_err(str::to_string)?
        {
            return Ok(None);
        }
    }
    Ok(job)
}
#[tauri::command]
pub async fn miniapp_surface_active<R: Runtime>(
    webview: Webview<R>,
    id: String,
) -> Result<bool, String> {
    require_main(&webview)?;
    webview
        .state::<MiniappRuntime>()
        .surface_active(&id)
        .await
        .map_err(str::to_string)
}
#[tauri::command]
pub async fn miniapp_launch_surface<R: Runtime>(
    webview: Webview<R>,
    id: String,
    selection: Option<SurfaceSelection>,
    theme: Value,
    locale: Option<String>,
) -> Result<Value, String> {
    require_main(&webview)?;
    let conversation = if let Some(selection) = &selection {
        if selection.session_id == 0 || selection.session_id > 9_007_199_254_740_991 {
            return Err("CONVERSATION_REQUIRED".into());
        }
        let database = webview.state::<crate::core::database::DatabaseRuntime>();
        let identity: Option<String> =
            sqlx::query_scalar("SELECT session_id FROM sessions WHERE id = ?")
                .bind(selection.session_id as i64)
                .fetch_optional(database.pool())
                .await
                .map_err(|_| "MINIAPP_IO")?;
        Some(identity.ok_or("CONVERSATION_REQUIRED")?)
    } else {
        None
    };
    webview
        .state::<MiniappRuntime>()
        .launch_surface(
            &webview,
            &id,
            selection,
            conversation,
            theme,
            locale.as_deref().unwrap_or("en-US"),
        )
        .await
        .map_err(str::to_string)
}
#[tauri::command]
pub async fn miniapp_complete_surface<R: Runtime>(
    webview: Webview<R>,
    id: String,
    result: SurfaceCompletion,
) -> Result<(), String> {
    require_main(&webview)?;
    let runtime = webview.state::<MiniappRuntime>();
    match result {
        SurfaceCompletion::Cancelled => runtime.surfaces.finish(&id,Some("SURFACE_CANCELLED"),Instant::now()),
        SurfaceCompletion::Failed => runtime.surfaces.finish(&id,Some("SURFACE_FAILED"),Instant::now()),
        SurfaceCompletion::Conversation { part_id } => {
            let reference = runtime.surfaces.reference(&id,Instant::now()).map_err(str::to_string)?;
            if part_id == 0 || part_id > 9_007_199_254_740_991 { return Err("INVALID_PARAMS".into()); }
            let database = webview.state::<crate::core::database::DatabaseRuntime>();
            let row: Option<(String,String)> = sqlx::query_as("SELECT p.data, s.session_id FROM message_parts p JOIN messages m ON m.id = p.message_id JOIN sessions s ON s.id = m.session_id WHERE p.id = ? AND p.type = 'miniapp' AND m.role = 'assistant'")
                .bind(part_id as i64).fetch_optional(database.pool()).await.map_err(|_| "MINIAPP_IO")?;
            let (data, identity) = row.ok_or("CONVERSATION_REQUIRED")?;
            if data.len() > 262144 || identity != reference.conversation_id
                || serde_json::from_str::<management::instances::ConversationReference>(&data).ok().as_ref() != Some(&reference) {
                return Err("CONVERSATION_REQUIRED".into());
            }
            runtime.surfaces.finish(&id,None,Instant::now())
        }
    }.map_err(str::to_string)
}
