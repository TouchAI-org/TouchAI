// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

//! Read-only package inspection. Candidates are not installed identities or grants.

pub mod ai;
pub mod attachments;
pub mod document;
pub mod files;
pub mod geometry;
pub mod management;
mod manifest;
pub mod monitor_jobs;
pub mod monitor_protocol;
pub mod network;
pub mod notifications;
pub mod parameters;
pub mod prepare;
pub mod surfaces;
pub mod theme;
pub mod widget;

use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, OpenOptions};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    io::{self, Read},
    path::Path,
    time::{Duration, Instant},
};

const MAX_PACKAGES: usize = 32;
const MAX_DIRECTORY_ENTRIES: usize = 64;
const MAX_PACKAGE_ENTRIES: usize = 1000;
const MAX_MANIFEST_BYTES: u64 = 256 * 1024;
const MAX_PACKAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_SCAN_BYTES: u64 = 64 * 1024 * 1024;
const MAX_SCAN_ENTRIES: usize = 8192;
const MAX_SCAN_DURATION: Duration = Duration::from_secs(5);

pub(crate) type InspectionResult<T> = Result<T, &'static str>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageCandidate {
    pub package_path: String,
    pub digest: String,
    pub manifest: Value,
    pub files: Vec<String>,
    pub total_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageDiagnostic {
    pub package_path: String,
    pub code: &'static str,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageInspection {
    pub packages: Vec<PackageCandidate>,
    pub diagnostics: Vec<PackageDiagnostic>,
    pub truncated: bool,
}

struct ScanBudget {
    started: Instant,
    bytes: u64,
    entries: usize,
}

impl ScanBudget {
    fn check(&self) -> InspectionResult<()> {
        if self.started.elapsed() >= MAX_SCAN_DURATION
            || self.entries > MAX_SCAN_ENTRIES
            || self.bytes > MAX_SCAN_BYTES
        {
            Err("SCAN_LIMIT")
        } else {
            Ok(())
        }
    }
}

impl PackageInspection {
    fn report(&mut self, package_path: &str, code: &'static str) {
        self.truncated |= code == "SCAN_LIMIT";
        self.diagnostics.push(PackageDiagnostic {
            package_path: package_path.into(),
            code,
        });
    }
}

/// This is an inventory of bytes read, not a launch snapshot or an installation decision.
pub fn inspect_packages(data_root: &Path) -> InspectionResult<PackageInspection> {
    let mut result = PackageInspection::default();
    let data = match Dir::open_ambient_dir(data_root, cap_std::ambient_authority()) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(result),
        Err(_) => return Err("MINIAPP_IO"),
    };
    if missing(&data, "miniapps")? {
        return Ok(result);
    }
    let root = match open_directory(&data, "miniapps") {
        Ok(root) => root,
        Err(code) => {
            result.report(".", code);
            return Ok(result);
        }
    };
    let mut budget = ScanBudget {
        started: Instant::now(),
        bytes: 0,
        entries: 0,
    };
    let (folders, truncated) =
        children(&root, MAX_DIRECTORY_ENTRIES, &mut budget).map_err(|_| "MINIAPP_IO")?;
    if truncated {
        result.report(".", "SCAN_LIMIT");
    }
    let mut examined = 0;
    'folders: for folder in folders {
        if folder == ".management.lock" {
            continue;
        }
        let Some(folder) = safe_name(&folder, 96) else {
            result.report(".", "UNSAFE_PACKAGE");
            continue;
        };
        if folder.starts_with("draft-") {
            continue;
        }
        let revisions =
            match open_directory(&root, folder).and_then(|app| open_directory(&app, "revisions")) {
                Ok(revisions) => revisions,
                Err(code) => {
                    result.report(folder, code);
                    continue;
                }
            };
        let (names, truncated) = match children(&revisions, MAX_PACKAGES, &mut budget) {
            Ok(names) => names,
            Err(code) => {
                result.report(folder, code);
                if code == "SCAN_LIMIT" {
                    break;
                }
                continue;
            }
        };
        if truncated {
            result.report(folder, "SCAN_LIMIT");
        }
        for name in names {
            if examined >= MAX_PACKAGES || budget.check().is_err() {
                result.report(".", "SCAN_LIMIT");
                break 'folders;
            }
            examined += 1;
            let Some(name) = safe_name(&name, 96) else {
                result.report(folder, "UNSAFE_PACKAGE");
                continue;
            };
            let package_path = format!("{folder}/revisions/{name}");
            match open_directory(&revisions, name)
                .and_then(|dir| inspect_package(&dir, &mut budget, false))
            {
                Ok(PackageBytes { mut candidate, .. }) => {
                    candidate.package_path = package_path;
                    result.packages.push(candidate);
                }
                Err(code) => {
                    result.report(&package_path, code);
                    if code == "SCAN_LIMIT" {
                        break 'folders;
                    }
                }
            }
        }
    }
    result
        .packages
        .sort_by(|a, b| a.package_path.cmp(&b.package_path));
    Ok(result)
}

fn missing(parent: &Dir, name: &str) -> InspectionResult<bool> {
    match parent.symlink_metadata(name) {
        Ok(_) => Ok(false),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(_) => Err("MINIAPP_IO"),
    }
}

fn safe_name(name: &OsString, max: usize) -> Option<&str> {
    let name = name.to_str()?;
    if name.is_empty()
        || name.len() > max
        || name == "."
        || name == ".."
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|c| c.is_control() || "\\/:%?#<>\"|*".contains(c))
    {
        return None;
    }
    Some(name)
}

fn ordinary(metadata: &Metadata) -> InspectionResult<()> {
    if metadata.is_symlink() {
        return Err("UNSAFE_PACKAGE");
    }
    #[cfg(windows)]
    {
        use cap_std::fs::MetadataExt as WindowsMetadataExt;
        // Reject every reparse point, including junctions and cloud placeholders.
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("UNSAFE_PACKAGE");
        }
    }
    if !metadata.is_file() && !metadata.is_dir() {
        return Err("UNSAFE_PACKAGE");
    }
    Ok(())
}

fn open_directory(parent: &Dir, name: &str) -> InspectionResult<Dir> {
    ordinary(
        &parent
            .symlink_metadata(name)
            .map_err(|_| "PACKAGE_UNREADABLE")?,
    )?;
    let dir = parent
        .open_dir_nofollow(name)
        .map_err(|_| "PACKAGE_UNREADABLE")?;
    ordinary(&dir.dir_metadata().map_err(|_| "PACKAGE_UNREADABLE")?)?;
    Ok(dir)
}

fn children(
    dir: &Dir,
    limit: usize,
    budget: &mut ScanBudget,
) -> InspectionResult<(Vec<OsString>, bool)> {
    let mut entries = Vec::new();
    let mut truncated = false;
    for entry in dir.entries().map_err(|_| "PACKAGE_UNREADABLE")? {
        budget.entries += 1;
        budget.check()?;
        if entries.len() == limit {
            truncated = true;
            break;
        }
        entries.push(entry.map_err(|_| "PACKAGE_UNREADABLE")?.file_name());
    }
    entries.sort();
    Ok((entries, truncated))
}

struct Inventory {
    hash: Sha256,
    files: Vec<String>,
    entries: usize,
    bytes: u64,
    assets: Option<BTreeMap<String, Vec<u8>>>,
}

struct PackageBytes {
    candidate: PackageCandidate,
    manifest_bytes: Vec<u8>,
    assets: BTreeMap<String, Vec<u8>>,
}

fn inspect_package(
    dir: &Dir,
    budget: &mut ScanBudget,
    retain: bool,
) -> InspectionResult<PackageBytes> {
    let mut inventory = Inventory {
        hash: Sha256::new(),
        files: Vec::new(),
        entries: 0,
        bytes: 0,
        assets: retain.then(BTreeMap::new),
    };
    inventory.hash.update(b"touchai-miniapp-package-v1\0");
    let manifest_bytes = read_resource(
        dir,
        "manifest.json",
        "manifest.json",
        MAX_MANIFEST_BYTES,
        true,
        &mut inventory,
        budget,
    )?;
    let manifest: Value =
        serde_json::from_slice(&manifest_bytes).map_err(|_| "INVALID_MANIFEST")?;
    if !manifest.is_object() {
        return Err("INVALID_MANIFEST");
    }
    let app = open_directory(dir, "app")?;
    visit_resources(&app, "", 0, &mut inventory, budget)?;
    inventory.files.sort();
    let digest = inventory
        .hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Ok(PackageBytes {
        manifest_bytes,
        candidate: PackageCandidate {
            package_path: String::new(),
            digest: format!("sha256:{digest}"),
            manifest,
            files: inventory.files,
            total_bytes: inventory.bytes,
        },
        assets: inventory.assets.unwrap_or_default(),
    })
}

fn visit_resources(
    dir: &Dir,
    prefix: &str,
    depth: usize,
    inventory: &mut Inventory,
    budget: &mut ScanBudget,
) -> InspectionResult<()> {
    if depth > 16 {
        return Err("PACKAGE_LIMIT");
    }
    let (names, truncated) = children(dir, MAX_PACKAGE_ENTRIES - inventory.entries, budget)?;
    if truncated {
        return Err("PACKAGE_LIMIT");
    }
    inventory.entries += names.len();
    for name in names {
        budget.check()?;
        let name = safe_name(&name, 240).ok_or("UNSAFE_PACKAGE")?;
        let path = format!("{prefix}{name}");
        if path.len() > 240 {
            return Err("PACKAGE_LIMIT");
        }
        let metadata = dir
            .symlink_metadata(name)
            .map_err(|_| "PACKAGE_UNREADABLE")?;
        ordinary(&metadata)?;
        if metadata.is_dir() {
            visit_resources(
                &open_directory(dir, name)?,
                &format!("{path}/"),
                depth + 1,
                inventory,
                budget,
            )?;
        } else {
            let bytes = read_resource(
                dir,
                name,
                &format!("app/{path}"),
                MAX_PACKAGE_BYTES,
                inventory.assets.is_some(),
                inventory,
                budget,
            )?;
            if let Some(assets) = &mut inventory.assets {
                assets.insert(path.clone(), bytes);
            }
            inventory.files.push(path);
        }
    }
    Ok(())
}

fn read_resource(
    dir: &Dir,
    name: &str,
    digest_path: &str,
    limit: u64,
    retain: bool,
    inventory: &mut Inventory,
    budget: &mut ScanBudget,
) -> InspectionResult<Vec<u8>> {
    ordinary(
        &dir.symlink_metadata(name)
            .map_err(|_| "PACKAGE_UNREADABLE")?,
    )?;
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_fs_ext::OpenOptionsSyncExt;
        // Prevent a concurrent FIFO replacement from blocking at open.
        options.nonblock(true);
    }
    let mut file = dir
        .open_with(name, &options)
        .map_err(|_| "PACKAGE_UNREADABLE")?;
    let metadata = file.metadata().map_err(|_| "PACKAGE_UNREADABLE")?;
    ordinary(&metadata)?;
    if !metadata.is_file() {
        return Err("UNSAFE_PACKAGE");
    }
    if metadata.nlink() != 1 {
        return Err("UNSAFE_PACKAGE");
    }
    let allowed = limit.min(MAX_PACKAGE_BYTES - inventory.bytes);
    if metadata.len() > allowed {
        return Err("PACKAGE_LIMIT");
    }
    if metadata.len() > MAX_SCAN_BYTES - budget.bytes {
        return Err("SCAN_LIMIT");
    }
    let mut buffer = [0u8; 64 * 1024];
    let mut bytes = Vec::new();
    let mut length = 0u64;
    let mut hash = Sha256::new();
    loop {
        budget.check()?;
        let capacity = buffer
            .len()
            .min((allowed - length + 1) as usize)
            .min((MAX_SCAN_BYTES - budget.bytes + 1) as usize);
        let count = file
            .read(&mut buffer[..capacity])
            .map_err(|_| "PACKAGE_UNREADABLE")?;
        if count == 0 {
            break;
        }
        length += count as u64;
        budget.bytes += count as u64;
        if length > allowed {
            return Err("PACKAGE_LIMIT");
        }
        if budget.bytes > MAX_SCAN_BYTES {
            return Err("SCAN_LIMIT");
        }
        hash.update(&buffer[..count]);
        if retain {
            bytes.extend_from_slice(&buffer[..count]);
        }
    }
    let after = file.metadata().map_err(|_| "PACKAGE_UNREADABLE")?;
    if metadata.len() != length
        || after.len() != length
        || metadata.modified().ok() != after.modified().ok()
    {
        return Err("PACKAGE_UNREADABLE");
    }
    inventory
        .hash
        .update((digest_path.len() as u64).to_le_bytes());
    inventory.hash.update(digest_path.as_bytes());
    inventory.hash.update(length.to_le_bytes());
    inventory.hash.update(hash.finalize());
    inventory.bytes += length;
    Ok(bytes)
}

#[cfg(test)]
mod draft_tests;
#[cfg(test)]
mod instance_tests;
#[cfg(test)]
mod management_tests;
#[cfg(test)]
mod surface_tests;
#[cfg(test)]
mod tests;
