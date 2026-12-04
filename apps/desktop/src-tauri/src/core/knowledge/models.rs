// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Knowledge embedding model installation.
//!
//! The catalog is fixed in code: no user-supplied URL, revision or digest. Downloads go
//! through the existing resumable, size- and SHA-256-checked transfer, land in the
//! disposable cache, and are published to the persistent data root only after every file
//! verifies.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;

use crate::core::download::{download_to_path, DownloadError, DownloadRequest, DownloadTimeouts};
use crate::core::system::paths::{app_directory_path, AppDirectory};

use super::embedding::KnowledgeEmbedderRuntime;

const MODEL_ROOT: &str = "knowledge/models";
const TEMP_ROOT: &str = "temporary/knowledge";
const ACTIVE_MODEL: &str = "knowledge/active-model.json";
const MANIFEST: &str = "manifest.json";

#[derive(Clone, Copy)]
pub struct ModelFile {
    pub name: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

#[derive(Clone, Copy)]
pub struct ModelSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub role: &'static str,
    pub repository: &'static str,
    pub revision: &'static str,
    pub files: &'static [ModelFile],
}

pub const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "embedding-gemma",
        label: "EmbeddingGemma 270M",
        role: "default",
        repository: "onnx-community/embeddinggemma-2-ONNX",
        revision: "daa72c51243991dfcaf9f9137d2c573d8f7790c0",
        files: &[
            ModelFile {
                name: "onnx/model_q4.onnx",
                bytes: 490_742,
                sha256: "f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9",
            },
            ModelFile {
                name: "onnx/model_q4.onnx_data",
                bytes: 174_028_800,
                sha256: "c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49",
            },
            ModelFile {
                name: "tokenizer.json",
                bytes: 32_170_510,
                sha256: "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
            },
        ],
    },
    ModelSpec {
        id: "harrier-0.6b",
        label: "Harrier 0.6B",
        role: "quality",
        repository: "onnx-community/harrier-oss-v1-0.6b-ONNX",
        revision: "e4daffa011e666dcd2ff2a3c6c05084090ac314d",
        files: &[
            ModelFile {
                name: "onnx/model_q4.onnx",
                bytes: 389_110,
                sha256: "4a41218d088c2e31fd6a3953d838d08536a27e98cf987796104a9511f9d9a671",
            },
            ModelFile {
                name: "onnx/model_q4.onnx_data",
                bytes: 398_813_184,
                sha256: "5dee6d2aecd2657464eb80e833ce79593a94430c3abca3d0c1f5424f0713e59e",
            },
            ModelFile {
                name: "tokenizer.json",
                bytes: 9_117_473,
                sha256: "2320ebaed2032c36f5c539cb8531d0642a10024e164f1d81ebbe163b259e3ba5",
            },
        ],
    },
    ModelSpec {
        id: "granite-97m",
        label: "Granite 97M",
        role: "light",
        repository: "tooape/granite-embedding-97m-multilingual-r2-GBQ4-ONNX",
        revision: "54db88c5667bd79b4aea24ea6027a7ef45a7bbb5",
        files: &[
            ModelFile {
                name: "onnx/model_q4.onnx",
                bytes: 61_249_509,
                sha256: "66a0d68f2a56b5de8592ad5beeebe22cc230beb323f174ff2f353df0d581c35a",
            },
            ModelFile {
                name: "tokenizer.json",
                bytes: 25_301_671,
                sha256: "51947676cae1f991fa51c6b9a24e14ee5460e5f0b9f692f13bb3159829d1592a",
            },
        ],
    },
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub label: String,
    pub role: String,
    pub installed: bool,
    pub active: bool,
    pub total_bytes: u64,
    pub installed_bytes: u64,
    pub busy: bool,
}

#[derive(Clone, Default)]
pub struct KnowledgeModelRuntime {
    busy: Arc<Mutex<BTreeSet<&'static str>>>,
    embedder: KnowledgeEmbedderRuntime,
}

impl KnowledgeModelRuntime {
    fn busy_models(&self) -> Result<MutexGuard<'_, BTreeSet<&'static str>>, String> {
        self.busy
            .lock()
            .map_err(|_| "knowledge model state unavailable".into())
    }

    fn require_idle(&self) -> Result<MutexGuard<'_, BTreeSet<&'static str>>, String> {
        let busy = self.busy_models()?;
        if !busy.is_empty() {
            return Err("knowledge_model_busy".into());
        }
        Ok(busy)
    }

    fn begin(&self, id: &'static str) -> Result<(), String> {
        let mut busy = self.busy_models()?;
        if !busy.insert(id) {
            return Err("knowledge_model_busy".into());
        }
        Ok(())
    }

    fn finish(&self, id: &'static str) {
        if let Ok(mut busy) = self.busy.lock() {
            busy.remove(id);
        }
    }

    pub fn status(&self, id: &'static str) -> Result<ModelStatus, String> {
        let spec = find(id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        let busy = self.busy_models()?;
        let dir = model_dir(spec)?;
        let total = spec.files.iter().map(|file| file.bytes).sum();
        let installed_bytes = spec
            .files
            .iter()
            .filter(|file| {
                fs::metadata(dir.join(file.name)).is_ok_and(|meta| meta.len() == file.bytes)
            })
            .map(|file| file.bytes)
            .sum();
        let installed = installed_bytes == total && dir.join(MANIFEST).is_file();
        Ok(ModelStatus {
            id: spec.id.into(),
            label: spec.label.into(),
            role: spec.role.into(),
            installed,
            active: installed && selected_model_id()? == Some(spec.id),
            total_bytes: total,
            installed_bytes,
            busy: busy.contains(id),
        })
    }

    pub fn install(&self, id: &'static str) -> Result<(), String> {
        self.begin(id)?;
        let result = install_inner(id);
        self.finish(id);
        result
    }

    pub fn remove(&self, id: &'static str) -> Result<(), String> {
        let spec = find(id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        let _idle = self.require_idle()?;
        let dir = model_dir(spec)?;
        let selected = selected_model_id()? == Some(id);
        self.embedder.while_unloaded(spec, || {
            super::index_store::remove(spec)?;
            if selected {
                fs::remove_file(active_model_path()?).map_err(|error| error.to_string())?;
            }
            match fs::remove_dir_all(dir) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error.to_string()),
            }
        })
    }

    pub fn embed(&self, model_id: &str, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        self.embedder.embed(model_id, texts)
    }

    pub fn select(&self, id: &str) -> Result<(), String> {
        let _idle = self.require_idle()?;
        set_active_model(id)
    }

    pub fn cleanup_preview(&self) -> Result<u64, String> {
        let busy = self.busy_models()?;
        let mut temporary = 0;
        for path in inactive_temporary_paths(&busy)? {
            temporary += directory_bytes(&path)?;
        }
        Ok(temporary + super::index_store::orphan_bytes()?)
    }

    pub fn cleanup(&self) -> Result<u64, String> {
        // Hold admission closed until deletion finishes, so an idle directory cannot
        // become a live download between enumeration and removal.
        let busy = self.busy_models()?;
        let mut freed = 0_u64;
        for path in inactive_temporary_paths(&busy)? {
            freed += directory_bytes(&path)?;
            fs::remove_dir_all(path).map_err(|error| error.to_string())?;
        }
        freed += super::index_store::cleanup_orphans()?;
        Ok(freed)
    }
}

pub fn find(id: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|spec| spec.id == id)
}

fn active_model_path() -> Result<PathBuf, String> {
    Ok(app_directory_path(AppDirectory::Data)
        .map_err(|error| error.to_string())?
        .join(ACTIVE_MODEL))
}

fn selected_model_id() -> Result<Option<&'static str>, String> {
    let text = match fs::read_to_string(active_model_path()?) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|error| error.to_string())?;
    Ok(value
        .get("id")
        .and_then(|id| id.as_str())
        .and_then(find)
        .map(|spec| spec.id))
}

/// Enable one installed model. Downloading alone never changes the active choice.
fn set_active_model(id: &str) -> Result<(), String> {
    let spec = find(id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
    installed_model_dir(spec)?;
    let path = active_model_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temporary = path.with_extension("json.tmp");
    fs::write(
        &temporary,
        serde_json::json!({ "format": 1, "id": spec.id }).to_string(),
    )
    .map_err(|error| error.to_string())?;
    fs::rename(&temporary, &path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })
}

pub fn installed_model_dir(spec: &ModelSpec) -> Result<PathBuf, String> {
    let directory = model_dir(spec)?;
    if !directory.join(MANIFEST).is_file() {
        return Err("knowledge_model_not_installed".into());
    }
    Ok(directory)
}

fn model_dir(spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(app_directory_path(AppDirectory::Data)
        .map_err(|error| error.to_string())?
        .join(MODEL_ROOT)
        .join(spec.id))
}

fn temp_dir(spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(app_directory_path(AppDirectory::Cache)
        .map_err(|error| error.to_string())?
        .join(TEMP_ROOT)
        .join(spec.id))
}

fn install_storage_error(error: io::Error) -> String {
    match error.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => "knowledge_model_storage_full",
        _ => "knowledge_model_storage_failed",
    }
    .into()
}

fn install_download_error(error: DownloadError) -> String {
    match error {
        DownloadError::Io(error) => return install_storage_error(error),
        DownloadError::Http(error) if error.is_status() => "knowledge_model_download_failed",
        DownloadError::Http(_) | DownloadError::ResponseBody(_) => "knowledge_model_network_failed",
        DownloadError::InvalidRange(_)
        | DownloadError::InvalidLength { .. }
        | DownloadError::TooLarge { .. }
        | DownloadError::SizeMismatch { .. }
        | DownloadError::ChecksumMismatch => "knowledge_model_verification_failed",
        DownloadError::InvalidUrl(_)
        | DownloadError::InvalidRequest(_)
        | DownloadError::Status(_) => "knowledge_model_download_failed",
    }
    .into()
}

fn download_model_file(file: &ModelFile, url: &str, destination: &Path) -> Result<(), String> {
    download_to_path(
        &DownloadRequest {
            url,
            destination,
            expected_size: file.bytes,
            expected_sha256: Some(file.sha256),
            resume: true,
            timeouts: DownloadTimeouts {
                connect: Duration::from_secs(20),
                operation: Duration::from_secs(120),
            },
        },
        None,
    )
    .map(|_| ())
    .map_err(install_download_error)
}

fn install_inner(id: &'static str) -> Result<(), String> {
    let spec = find(id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
    let target = model_dir(spec)?;
    let temp = temp_dir(spec)?;
    if temp.exists() {
        fs::remove_dir_all(&temp).map_err(install_storage_error)?;
    }
    fs::create_dir_all(&temp).map_err(install_storage_error)?;

    let result = (|| {
        for file in spec.files {
            let destination = temp.join(file.name);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).map_err(install_storage_error)?;
            }
            let url = format!(
                "https://huggingface.co/{}/resolve/{}/{}",
                spec.repository, spec.revision, file.name
            );
            download_model_file(file, &url, &destination)?;
        }
        fs::write(
            temp.join(MANIFEST),
            serde_json::json!({
                "format": 1,
                "id": spec.id,
                "repository": spec.repository,
                "revision": spec.revision,
                "files": spec.files.iter().map(|file| serde_json::json!({
                    "name": file.name,
                    "bytes": file.bytes,
                    "sha256": file.sha256,
                })).collect::<Vec<_>>(),
            })
            .to_string(),
        )
        .map_err(install_storage_error)?;
        if target.exists() {
            fs::remove_dir_all(&target).map_err(install_storage_error)?;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(install_storage_error)?;
        }
        publish_dir(&temp, &target).map_err(install_storage_error)?;
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_dir_all(&temp);
    }
    result
}

fn publish_dir(source: &Path, target: &Path) -> io::Result<()> {
    match fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            copy_dir(source, target)?;
            fs::remove_dir_all(source)
        }
    }
}

fn copy_dir(source: &Path, target: &Path) -> io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let to = target.join(entry.file_name());
        if from.is_dir() {
            copy_dir(&from, &to)?;
        } else {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

fn inactive_temporary_paths(busy: &BTreeSet<&'static str>) -> Result<Vec<PathBuf>, String> {
    let root = app_directory_path(AppDirectory::Cache)
        .map_err(|error| error.to_string())?
        .join(TEMP_ROOT);
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut paths = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if busy.contains(entry.file_name().to_string_lossy().as_ref()) {
            continue;
        }
        paths.push(entry.path());
    }
    Ok(paths)
}

fn directory_bytes(path: &Path) -> Result<u64, String> {
    if path.is_file() {
        return fs::metadata(path)
            .map(|meta| meta.len())
            .map_err(|error| error.to_string());
    }
    fs::read_dir(path)
        .map_err(|error| error.to_string())?
        .try_fold(0, |total, entry| {
            let entry = entry.map_err(|error| error.to_string())?;
            Ok(total + directory_bytes(&entry.path())?)
        })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::core::download::tests::server;

    #[test]
    fn user_receives_different_recovery_codes_for_an_interrupted_or_corrupt_model_download() {
        let root = tempfile::tempdir().unwrap();
        let file = ModelFile {
            name: "model.onnx",
            bytes: 4,
            sha256: "0000000000000000000000000000000000000000000000000000000000000000",
        };
        for (body, expected) in [
            ("ab", "knowledge_model_network_failed"),
            ("abcd", "knowledge_model_verification_failed"),
        ] {
            let (url, worker) = server(vec![format!(
                "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n{body}"
            )]);
            let result = download_model_file(&file, &url, &root.path().join(expected));
            worker.join().unwrap();
            assert_eq!(result.unwrap_err(), expected);
        }
    }

    #[test]
    fn user_is_told_to_free_space_when_the_file_system_rejects_a_model_write_for_lack_of_space() {
        let error = DownloadError::Io(io::ErrorKind::StorageFull.into());
        assert_eq!(
            install_download_error(error),
            "knowledge_model_storage_full"
        );
    }

    pub(crate) fn downloading_model(id: &'static str) -> KnowledgeModelRuntime {
        let runtime = KnowledgeModelRuntime::default();
        runtime.begin(id).expect("fixture download starts");
        runtime
    }

    #[test]
    fn every_model_has_a_complete_pinned_manifest() {
        for model in MODELS {
            assert!(!model.repository.is_empty());
            assert_eq!(model.revision.len(), 40);
            assert!(model.revision.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(!model.files.is_empty());
            for file in model.files {
                assert_eq!(file.sha256.len(), 64);
                assert!(file.bytes > 0);
            }
        }
    }

    #[test]
    fn ids_and_file_sets_are_unique() {
        let mut ids = BTreeSet::new();
        for model in MODELS {
            assert!(ids.insert(model.id));
            let mut names = BTreeSet::new();
            for file in model.files {
                assert!(names.insert(file.name));
            }
        }
    }
}
