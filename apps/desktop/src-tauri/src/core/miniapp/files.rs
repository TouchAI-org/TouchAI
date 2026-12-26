// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{open_directory, read_resource, InspectionResult, Inventory, ScanBudget};
use base64::{engine::general_purpose::STANDARD, Engine};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

pub const MAX_FILE_BYTES: usize = 1024 * 1024;
pub const MAX_VIEW_FILES: usize = 8;
pub const MAX_RETAINED_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug)]
pub struct FileSnapshot {
    pub name: String,
    pub bytes: Arc<[u8]>,
}

#[derive(Debug, Serialize)]
pub struct FileHandle {
    pub handle: String,
    pub name: String,
    pub size: usize,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReadRequest {
    pub handle: String,
    #[serde(default)]
    pub offset: usize,
    #[serde(default = "chunk_size")]
    pub limit: usize,
}

fn chunk_size() -> usize {
    64 * 1024
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChunk {
    pub data: String,
    pub size: usize,
    pub next_offset: Option<usize>,
}

impl FileSnapshot {
    pub fn hash(&self) -> String {
        Sha256::digest(&self.bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }
    pub fn capture(path: &Path) -> InspectionResult<Self> {
        let (dir, name) = selected_parent(path).map_err(|_| "FILE_UNREADABLE")?;
        let bytes = read_resource(
            &dir,
            &name,
            &name,
            MAX_FILE_BYTES as u64,
            true,
            &mut Inventory {
                hash: Sha256::new(),
                files: Vec::new(),
                entries: 0,
                bytes: 0,
                assets: None,
            },
            &mut ScanBudget {
                started: Instant::now(),
                bytes: 0,
                entries: 0,
            },
        )
        .map_err(|code| match code {
            "PACKAGE_LIMIT" | "SCAN_LIMIT" => "FILE_LIMIT",
            _ => "FILE_UNREADABLE",
        })?;
        Ok(Self {
            name,
            bytes: bytes.into(),
        })
    }
    pub fn read(&self, request: &ReadRequest) -> InspectionResult<FileChunk> {
        if request.limit == 0 || request.limit > chunk_size() || request.offset > self.bytes.len() {
            return Err("INVALID_PARAMS");
        }
        let end = self.bytes.len().min(request.offset + request.limit);
        Ok(FileChunk {
            data: STANDARD.encode(&self.bytes[request.offset..end]),
            size: self.bytes.len(),
            next_offset: (end < self.bytes.len()).then_some(end),
        })
    }
}

// Resolve host-approved paths component by component without following links.
pub(super) fn selected_parent(path: &Path) -> InspectionResult<(Dir, String)> {
    if !path.is_absolute() {
        return Err("INVALID_PARAMS");
    }
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("INVALID_PARAMS")?;
    super::manifest::resource(name).map_err(|_| "INVALID_PARAMS")?;
    let mut root = PathBuf::new();
    let mut segments = Vec::new();
    for component in path.parent().ok_or("INVALID_PARAMS")?.components() {
        match component {
            Component::Prefix(prefix) => {
                #[cfg(windows)]
                if !matches!(
                    prefix.kind(),
                    std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)
                ) {
                    return Err("INVALID_PARAMS");
                }
                root.push(prefix.as_os_str());
            }
            Component::RootDir => root.push(component.as_os_str()),
            Component::Normal(name) => segments.push(name.to_str().ok_or("INVALID_PARAMS")?),
            _ => return Err("INVALID_PARAMS"),
        }
    }
    let mut dir =
        Dir::open_ambient_dir(root, cap_std::ambient_authority()).map_err(|_| "MINIAPP_IO")?;
    for segment in segments {
        dir = open_directory(&dir, segment)?;
    }
    Ok((dir, name.to_owned()))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HandleRequest {
    pub handle: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SelectRequest {}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExportRequest {
    pub name: String,
    pub data: String,
    pub encoding: Encoding,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Encoding {
    Utf8,
    Base64,
}

impl ExportRequest {
    pub fn decode(&self) -> InspectionResult<Vec<u8>> {
        if self.name.len() > 120 || self.name.contains('/') || self.data.len() > 180 * 1024 {
            return Err("INVALID_PARAMS");
        }
        super::manifest::resource(&self.name).map_err(|_| "INVALID_PARAMS")?;
        let bytes = match self.encoding {
            Encoding::Utf8 => self.data.as_bytes().to_vec(),
            Encoding::Base64 => STANDARD.decode(&self.data).map_err(|_| "INVALID_PARAMS")?,
        };
        if bytes.len() > 128 * 1024 {
            return Err("FILE_LIMIT");
        }
        Ok(bytes)
    }
}

pub fn export_new(path: &Path, bytes: &[u8]) -> InspectionResult<()> {
    if bytes.len() > 128 * 1024 {
        return Err("FILE_LIMIT");
    }
    let (dir, name) = selected_parent(path).map_err(|_| "FILE_UNWRITABLE")?;
    let mut options = OpenOptions::new();
    options
        .write(true)
        .create_new(true)
        .follow(FollowSymlinks::No);
    let mut file = dir.open_with(&name, &options).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "FILE_EXISTS"
        } else {
            "FILE_UNWRITABLE"
        }
    })?;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "FILE_EXPORT_UNCERTAIN")
}

#[derive(Default)]
pub struct DialogBudget(Mutex<BTreeMap<String, (Instant, usize)>>);
impl DialogBudget {
    pub fn admit(&self, app_id: &str, now: Instant) -> InspectionResult<()> {
        let mut entries = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        entries.retain(|_, (start, _)| now.duration_since(*start) < Duration::from_secs(60));
        if entries.len() >= 64 && !entries.contains_key(app_id) {
            return Err("FILE_RATE_LIMIT");
        }
        let (_, count) = entries.entry(app_id.to_owned()).or_insert((now, 0));
        if *count >= 3 {
            return Err("FILE_RATE_LIMIT");
        }
        *count += 1;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn user_given_export_content_when_saving_to_a_new_destination_then_receives_exact_bytes_and_existing_files_are_preserved(
    ) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report.txt");
        let request = ExportRequest {
            name: "report.txt".into(),
            data: "5rWL6K+V".into(),
            encoding: Encoding::Base64,
        };
        let bytes = request.decode().unwrap();
        assert_eq!(bytes, "测试".as_bytes());
        export_new(&path, &bytes).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(export_new(&path, b"replacement"), Err("FILE_EXISTS"));
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let text = ExportRequest {
            name: "report.txt".into(),
            data: "hello\nworld".into(),
            encoding: Encoding::Utf8,
        };
        assert_eq!(text.decode().unwrap(), b"hello\nworld");
        for name in [
            "../secret",
            "C:\\secret",
            "CON",
            "folder/file.txt",
            "invalid.",
        ] {
            assert_eq!(
                ExportRequest {
                    name: name.into(),
                    data: "".into(),
                    encoding: Encoding::Utf8
                }
                .decode(),
                Err("INVALID_PARAMS")
            );
        }
        assert_eq!(
            ExportRequest {
                name: "ok.bin".into(),
                data: "%%%".into(),
                encoding: Encoding::Base64
            }
            .decode(),
            Err("INVALID_PARAMS")
        );
        assert_eq!(
            ExportRequest {
                name: "ok.txt".into(),
                data: "a".repeat(128 * 1024 + 1),
                encoding: Encoding::Utf8
            }
            .decode(),
            Err("FILE_LIMIT")
        );
        assert!(serde_json::from_str::<ExportRequest>(
            r#"{"name":"ok.txt","data":"","encoding":"utf8","path":"private"}"#
        )
        .is_err());
        assert!(serde_json::from_str::<SelectRequest>(r#"{"path":"private"}"#).is_err());
    }

    #[test]
    fn user_given_a_busy_app_when_reopening_file_dialogs_then_the_shared_budget_requires_a_new_minute(
    ) {
        let budget = DialogBudget::default();
        let now = Instant::now();
        for _ in 0..3 {
            budget.admit("app", now).unwrap();
        }
        assert_eq!(
            budget.admit("app", now + Duration::from_secs(59)),
            Err("FILE_RATE_LIMIT")
        );
        assert!(budget.admit("another", now).is_ok());
        assert!(budget.admit("app", now + Duration::from_secs(60)).is_ok());
        let full = DialogBudget::default();
        for n in 0..64 {
            full.admit(&n.to_string(), now).unwrap();
        }
        assert_eq!(full.admit("extra", now), Err("FILE_RATE_LIMIT"));
    }

    #[test]
    fn user_given_a_selected_file_when_the_original_changes_then_reads_keep_the_captured_bytes_and_bounded_chunks(
    ) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("report.csv");
        fs::write(&path, b"abcdef").unwrap();
        let snapshot = FileSnapshot::capture(&path).unwrap();
        fs::write(&path, b"changed").unwrap();
        assert_eq!(snapshot.name, "report.csv");
        let request = ReadRequest {
            handle: uuid::Uuid::new_v4().to_string(),
            offset: 1,
            limit: 3,
        };
        assert_eq!(
            snapshot.read(&request).unwrap(),
            FileChunk {
                data: "YmNk".into(),
                size: 6,
                next_offset: Some(4)
            }
        );
        assert_eq!(
            snapshot
                .read(&ReadRequest {
                    offset: 6,
                    ..request
                })
                .unwrap()
                .next_offset,
            None
        );
        assert_eq!(
            snapshot
                .read(&ReadRequest {
                    handle: "unused".into(),
                    offset: 7,
                    limit: 3
                })
                .unwrap_err(),
            "INVALID_PARAMS"
        );
        assert_eq!(
            snapshot
                .read(&ReadRequest {
                    handle: "unused".into(),
                    offset: 0,
                    limit: 65537
                })
                .unwrap_err(),
            "INVALID_PARAMS"
        );
        assert_eq!(
            snapshot
                .read(&ReadRequest {
                    handle: "unused".into(),
                    offset: 0,
                    limit: 0
                })
                .unwrap_err(),
            "INVALID_PARAMS"
        );
    }

    #[test]
    fn user_given_an_unsafe_or_excessive_selection_when_capturing_then_no_file_content_is_returned()
    {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            FileSnapshot::capture(dir.path()).unwrap_err(),
            "FILE_UNREADABLE"
        );
        let path = dir.path().join("large.txt");
        fs::write(&path, vec![0; MAX_FILE_BYTES + 1]).unwrap();
        assert_eq!(FileSnapshot::capture(&path).unwrap_err(), "FILE_LIMIT");
        fs::write(&path, b"secret").unwrap();
        let link = dir.path().join("linked.txt");
        fs::hard_link(&path, &link).unwrap();
        assert_eq!(FileSnapshot::capture(&link).unwrap_err(), "FILE_UNREADABLE");
        #[cfg(unix)]
        {
            let symlink = dir.path().join("symlink.txt");
            std::os::unix::fs::symlink(&path, &symlink).unwrap();
            assert_eq!(
                FileSnapshot::capture(&symlink).unwrap_err(),
                "FILE_UNREADABLE"
            );
        }
    }
}
