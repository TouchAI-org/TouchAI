// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Approved original files for saved knowledge items.
//!
//! Files live under the data root, keyed by item id and content digest. The stored path is
//! relative so the database and backup stay portable across data-root moves.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::core::system::paths::{app_directory_path, AppDirectory};

const ORIGINAL_ROOT: &str = "knowledge/originals";
const MAX_ORIGINAL_BYTES: usize = 20 * 1024 * 1024;

const MIME_EXTENSIONS: &[(&str, &str)] = &[
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("image/gif", "gif"),
    ("application/pdf", "pdf"),
];

fn root() -> Result<PathBuf, String> {
    Ok(app_directory_path(AppDirectory::Data)
        .map_err(|error| error.to_string())?
        .join(ORIGINAL_ROOT))
}

fn valid_item_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
}

fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn extension_for(mime: &str) -> Result<&'static str, String> {
    MIME_EXTENSIONS
        .iter()
        .find(|(candidate, _)| *candidate == mime)
        .map(|(_, extension)| *extension)
        .ok_or_else(|| "knowledge_original_mime_unsupported".to_string())
}

/// Write one verified original and return its path relative to the data root.
pub fn save(item_id: &str, mime: &str, sha256: &str, bytes: &[u8]) -> Result<String, String> {
    if !valid_item_id(item_id) {
        return Err("knowledge_original_item_invalid".into());
    }
    if bytes.is_empty() || bytes.len() > MAX_ORIGINAL_BYTES {
        return Err("knowledge_original_size_invalid".into());
    }
    if sha256.len() != 64
        || !sha256
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Err("knowledge_original_sha256_invalid".into());
    }
    let actual = hex_digest(bytes);
    if !actual.eq_ignore_ascii_case(sha256) {
        return Err("knowledge_original_sha256_mismatch".into());
    }
    let extension = extension_for(mime)?;
    let directory = root()?.join(item_id);
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let name = format!("{}.{extension}", sha256.to_ascii_lowercase());
    let target = directory.join(&name);
    let temporary = directory.join(format!("{name}.tmp"));
    {
        let mut file = fs::File::create(&temporary).map_err(|error| error.to_string())?;
        file.write_all(bytes).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
    }
    fs::rename(&temporary, &target).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })?;
    Ok(format!("{ORIGINAL_ROOT}/{item_id}/{name}"))
}

pub fn delete(item_id: &str) -> Result<(), String> {
    if !valid_item_id(item_id) {
        return Err("knowledge_original_item_invalid".into());
    }
    let directory = root()?.join(item_id);
    if directory.exists() {
        fs::remove_dir_all(directory).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Remove item directories that no longer have a saved row.
pub fn cleanup_orphans(existing_ids: &[String]) -> Result<u64, String> {
    let root = root()?;
    if !root.exists() {
        return Ok(0);
    }
    let existing = existing_ids
        .iter()
        .collect::<std::collections::HashSet<_>>();
    let mut freed = 0_u64;
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let id = entry.file_name().to_string_lossy().to_string();
        if existing.contains(&id) {
            continue;
        }
        let path = entry.path();
        freed += directory_bytes(&path);
        fs::remove_dir_all(path).map_err(|error| error.to_string())?;
    }
    Ok(freed)
}

fn directory_bytes(path: &Path) -> u64 {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsupported_mime_and_bad_ids_are_rejected() {
        assert!(extension_for("text/html").is_err());
        assert!(extension_for("image/png").is_ok());
        assert!(save("", "image/png", &"a".repeat(64), b"x").is_err());
        assert!(save("../escape", "image/png", &"a".repeat(64), b"x").is_err());
    }

    #[test]
    fn mismatched_digest_is_rejected_before_writing() {
        assert!(save("item-1", "image/png", &"a".repeat(64), b"x").is_err());
    }
}
