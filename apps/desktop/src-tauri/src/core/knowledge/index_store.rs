// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Rebuildable semantic index files under the disposable cache root.
//!
//! The payload is opaque to Rust: TypeScript owns the chunk/vector format and Rust only
//! bounds its size, validates the model id and publishes atomically.

use std::fs;
use std::io::Write;
use std::path::PathBuf;

use serde::Serialize;

use crate::core::system::paths::{app_directory_path, AppDirectory};

use super::models::{self, ModelSpec};

const INDEX_ROOT: &str = "knowledge/index";
const INDEX_META: &str = "index.meta.json";
const MAX_INDEX_BYTES: usize = 512 * 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub present: bool,
    pub chunks: Option<u32>,
    pub built_at: Option<String>,
    pub bytes: u64,
}

pub fn index_dir(spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(app_directory_path(AppDirectory::Cache)
        .map_err(|error| error.to_string())?
        .join(INDEX_ROOT)
        .join(spec.id))
}

pub fn load(spec: &ModelSpec) -> Result<Option<Vec<u8>>, String> {
    let path = index_dir(spec)?.join("index.bin");
    match fs::metadata(&path) {
        Ok(metadata) if metadata.len() > MAX_INDEX_BYTES as u64 => {
            return Err("knowledge_index_too_large".into());
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    }
    fs::read(path).map(Some).map_err(|error| error.to_string())
}

pub fn save(spec: &ModelSpec, payload: &[u8], chunks: u32, built_at: &str) -> Result<(), String> {
    if payload.len() > MAX_INDEX_BYTES {
        return Err("knowledge_index_too_large".into());
    }
    if chunks == 0 {
        return remove(spec);
    }
    let directory = index_dir(spec)?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let target = directory.join("index.bin");
    let temporary = directory.join("index.bin.tmp");
    {
        let mut file = fs::File::create(&temporary).map_err(|error| error.to_string())?;
        file.write_all(payload).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
    }
    fs::rename(&temporary, &target).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })?;
    let meta = directory.join(INDEX_META);
    let temporary_meta = directory.join("index.meta.json.tmp");
    fs::write(
        &temporary_meta,
        serde_json::json!({
            "format": 1,
            "modelId": spec.id,
            "chunks": chunks,
            "builtAt": built_at,
            "bytes": payload.len(),
        })
        .to_string(),
    )
    .map_err(|error| error.to_string())?;
    fs::rename(&temporary_meta, &meta).map_err(|error| {
        let _ = fs::remove_file(&temporary_meta);
        error.to_string()
    })
}

pub fn status(spec: &ModelSpec) -> Result<IndexStatus, String> {
    let directory = index_dir(spec)?;
    let path = directory.join("index.bin");
    let bytes = match fs::metadata(&path) {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(IndexStatus {
                present: false,
                chunks: None,
                built_at: None,
                bytes: 0,
            });
        }
        Err(error) => return Err(error.to_string()),
    };
    let (chunks, built_at) = fs::read_to_string(directory.join(INDEX_META))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .map(|value| {
            (
                value
                    .get("chunks")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as u32),
                value
                    .get("builtAt")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
            )
        })
        .unwrap_or((None, None));
    Ok(IndexStatus {
        present: true,
        chunks,
        built_at,
        bytes,
    })
}

pub fn remove(spec: &ModelSpec) -> Result<(), String> {
    match fs::remove_dir_all(index_dir(spec)?) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

pub fn orphan_bytes() -> Result<u64, String> {
    let root = app_directory_path(AppDirectory::Cache)
        .map_err(|error| error.to_string())?
        .join(INDEX_ROOT);
    if !root.exists() {
        return Ok(0);
    }
    let mut total = 0_u64;
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let id = entry.file_name().to_string_lossy().to_string();
        let installed = models::find(&id)
            .and_then(|spec| models::installed_model_dir(spec).ok())
            .is_some();
        if installed {
            continue;
        }
        total += directory_bytes(&entry.path());
    }
    Ok(total)
}

pub fn cleanup_orphans() -> Result<u64, String> {
    let root = app_directory_path(AppDirectory::Cache)
        .map_err(|error| error.to_string())?
        .join(INDEX_ROOT);
    if !root.exists() {
        return Ok(0);
    }
    let mut freed = 0_u64;
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let id = entry.file_name().to_string_lossy().to_string();
        let installed = models::find(&id)
            .and_then(|spec| models::installed_model_dir(spec).ok())
            .is_some();
        if installed {
            continue;
        }
        let path = entry.path();
        freed += directory_bytes(&path);
        fs::remove_dir_all(path).map_err(|error| error.to_string())?;
    }
    Ok(freed)
}

fn directory_bytes(path: &std::path::Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    }
    fs::read_dir(path)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| directory_bytes(&entry.path()))
                .sum::<u64>()
        })
        .unwrap_or(0)
}

pub fn remove_by_id(id: &str) -> Result<(), String> {
    let spec = models::find(id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
    remove(spec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_model_is_rejected() {
        assert!(remove_by_id("not-a-model").is_err());
    }
}
