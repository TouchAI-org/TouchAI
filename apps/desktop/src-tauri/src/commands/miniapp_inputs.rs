// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use crate::core::miniapp::files::{FileSnapshot, MAX_VIEW_FILES};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CachedSelection {
    id: String,
    attachment_id: u64,
    hash: String,
}

pub async fn capture<R: Runtime>(
    webview: &Webview<R>,
    request: &management::instances::OpenRequest,
    selected: Option<Vec<CachedSelection>>,
) -> Result<Vec<FileSnapshot>, String> {
    let selected = selected.unwrap_or_default();
    let input = request.input.as_ref().map_or(&[][..], |input| &input.files);
    if input.len() != selected.len() {
        return Err("INPUT_UNSUPPORTED".into());
    }
    if selected.is_empty() {
        return Ok(Vec::new());
    }
    if webview.label() != "main" || !trusted_host_caller(webview) {
        return Err("MINIAPP_CALLER_DENIED".into());
    }
    if selected.len() > MAX_VIEW_FILES {
        return Err("FILE_LIMIT".into());
    }
    let _permit = INSPECTIONS.try_acquire().map_err(|_| "MINIAPP_BUSY")?;
    let database = webview.state::<crate::core::database::DatabaseRuntime>();
    let cache = app_directory_path(AppDirectory::Cache).map_err(|_| "MINIAPP_IO")?;
    let mut files = Vec::new();
    for (selection, value) in selected.into_iter().zip(input) {
        let descriptor: management::instances::inputs::SelectedInput =
            serde_json::from_value(value.clone()).map_err(|_| "INVALID_PARAMS")?;
        descriptor.validate()?;
        if selection.id != descriptor.id
            || selection.attachment_id == 0
            || selection.attachment_id > 9_007_199_254_740_991
            || selection.hash.len() != 64
            || !selection
                .hash
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            return Err("INVALID_PARAMS".into());
        }
        let row: Option<(String, String)> =
            sqlx::query_as("SELECT hash, type FROM attachments WHERE id = ? AND length(hash) = 64")
                .bind(selection.attachment_id as i64)
                .fetch_optional(database.pool())
                .await
                .map_err(|_| "MINIAPP_IO")?;
        if row != Some((selection.hash.clone(), descriptor.kind.clone())) {
            return Err("FILE_CHANGED".into());
        }
        let path = cache
            .join("attachments")
            .join(if descriptor.kind == "image" {
                "images"
            } else {
                "files"
            })
            .join(&selection.hash[..3])
            .join(&selection.hash);
        let snapshot = tauri::async_runtime::spawn_blocking(move || {
            let mut file = FileSnapshot::capture(&path)?;
            if file.hash() != selection.hash {
                return Err("FILE_CHANGED");
            }
            file.name = descriptor.name;
            Ok::<_, &'static str>(file)
        })
        .await
        .map_err(|_| "MINIAPP_SCAN_ABORTED")??;
        files.push(snapshot);
    }
    Ok(files)
}
