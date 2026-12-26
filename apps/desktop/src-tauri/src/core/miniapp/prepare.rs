// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{
    inspect_package, open_directory,
    parameters::{bounded_json, ParameterResolver},
    safe_name, InspectionResult, ScanBudget,
};
use cap_std::fs::Dir;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{ffi::OsString, path::Path, time::Instant};

// Missing objects mean {}, but explicit null must survive deserialization and fail validation.
fn supplied<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntryRequest {
    pub package_path: String,
    pub digest: String,
    pub entry_id: String,
    pub mode: String,
    #[serde(default, deserialize_with = "supplied")]
    pub arguments: Option<Value>,
    #[serde(default, deserialize_with = "supplied")]
    pub fixed_bindings: Option<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedEntry {
    pub digest: String,
    pub entry: String,
    pub html: String,
    pub parameters: Value,
    pub fixed_keys: Vec<String>,
}

/// A read-only snapshot for preview preparation, never an installed identity or execution grant.
pub fn prepare_entry(data_root: &Path, request: &EntryRequest) -> InspectionResult<PreparedEntry> {
    let segments: Vec<_> = request.package_path.split('/').collect();
    if segments.len() != 3
        || segments[1] != "revisions"
        || segments
            .iter()
            .any(|part| safe_name(&OsString::from(part), 96).is_none())
        || request.entry_id.is_empty()
        || request.entry_id.len() > 96
        || request.digest.len() != 71
        || !request.digest.starts_with("sha256:")
        || !request.digest[7..]
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err("INVALID_PARAMS");
    }
    if !["desktop_widget", "standalone_tool", "conversation_app"].contains(&request.mode.as_str()) {
        return Err("MODE_UNSUPPORTED");
    }
    for value in [&request.arguments, &request.fixed_bindings]
        .into_iter()
        .flatten()
    {
        bounded_json(value, "INVALID_PARAMS")?;
    }
    let data =
        Dir::open_ambient_dir(data_root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    let mut dir = open_directory(&data, "miniapps")?;
    for segment in segments {
        dir = open_directory(&dir, segment)?;
    }
    let mut snapshot = inspect_package(
        &dir,
        &mut ScanBudget {
            started: Instant::now(),
            bytes: 0,
            entries: 0,
        },
        true,
    )?;
    if snapshot.candidate.digest != request.digest {
        return Err("STALE_RESULT");
    }
    let manifest = &snapshot.candidate.manifest;
    bounded_json(manifest, "INVALID_MANIFEST")?;
    if manifest["manifestVersion"] != 1 || manifest["runtime"]["kind"] != "html" {
        return Err("INVALID_MANIFEST");
    }
    let entries = manifest["contributes"]["entries"]
        .as_array()
        .filter(|entries| entries.len() <= 32)
        .ok_or("INVALID_MANIFEST")?;
    let mut matches = entries
        .iter()
        .filter(|entry| entry["id"] == request.entry_id);
    let entry = matches.next().ok_or("MODE_UNSUPPORTED")?;
    if matches.next().is_some() {
        return Err("INVALID_MANIFEST");
    }
    let resource = entry["modes"][&request.mode]["entry"]
        .as_str()
        .ok_or("MODE_UNSUPPORTED")?;
    if !(resource.to_ascii_lowercase().ends_with(".html")
        || resource.to_ascii_lowercase().ends_with(".htm"))
    {
        return Err("INVALID_MANIFEST");
    }
    // Look up the retained bytes. Never reopen a path after checking its digest.
    let html = snapshot.assets.remove(resource).ok_or("INVALID_MANIFEST")?;
    if html.is_empty() || html.len() > 1024 * 1024 {
        return Err("INVALID_DOCUMENT");
    }
    let html = String::from_utf8(html).map_err(|_| "INVALID_DOCUMENT")?;
    let empty = json!({"schema":{"type":"object", "properties":{}, "additionalProperties":false}});
    let specification = entry.get("parameters").unwrap_or(&empty);
    let resolver = ParameterResolver::new(&specification["schema"], specification.get("defaults"))?;
    let parameters =
        resolver.resolve(request.arguments.as_ref(), request.fixed_bindings.as_ref())?;
    let mut fixed_keys = request
        .fixed_bindings
        .as_ref()
        .and_then(Value::as_object)
        .map(|value| value.keys().cloned().collect::<Vec<_>>())
        .unwrap_or_default();
    // Match JavaScript's UTF-16 key ordering at the IPC boundary.
    fixed_keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(PreparedEntry {
        digest: snapshot.candidate.digest,
        entry: resource.into(),
        html,
        parameters,
        fixed_keys,
    })
}
