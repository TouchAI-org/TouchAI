// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Exercise the production filesystem owners with only application-directory resolution
//! replaced. Each test gets a separate root; no global app data or network is used.

#[path = "../src/core"]
mod core {
    pub mod download;

    pub mod knowledge {
        pub mod embedding;
        pub mod index_store;
        pub mod models;
    }

    pub mod system {
        pub mod paths {
            use std::cell::RefCell;
            use std::path::PathBuf;

            thread_local! {
                static ROOT: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
            }

            pub enum AppDirectory {
                Cache,
                Data,
            }

            pub fn app_directory_path(directory: AppDirectory) -> Result<PathBuf, String> {
                ROOT.with(|root| {
                    let root = root.borrow();
                    let root = root.as_ref().ok_or("fixture root was not set")?;
                    Ok(root.join(match directory {
                        AppDirectory::Cache => "cache",
                        AppDirectory::Data => "data",
                    }))
                })
            }

            pub fn isolated_root() -> tempfile::TempDir {
                let root = tempfile::tempdir().expect("isolated fixture directory");
                ROOT.with(|current| *current.borrow_mut() = Some(root.path().to_owned()));
                root
            }
        }
    }
}

use std::fs;
use std::path::Path;

use crate::core::knowledge::index_store;
use crate::core::knowledge::models::{self, KnowledgeModelRuntime};
use crate::core::system::paths::isolated_root;

fn write(root: &Path, path: &str, bytes: &[u8]) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

#[test]
fn user_cleans_orphan_indexes_without_a_download_directory_and_keeps_installed_data() {
    let directory = isolated_root();
    let root = directory.path();
    write(
        root,
        "cache/knowledge/index/granite-97m/index.bin",
        b"orphan",
    );
    write(
        root,
        "cache/knowledge/index/harrier-0.6b/index.bin",
        b"valid",
    );
    write(
        root,
        "data/knowledge/models/harrier-0.6b/manifest.json",
        b"{}",
    );
    write(root, "data/knowledge/models/harrier-0.6b/weights", b"model");
    write(root, "data/knowledge/originals/fixture", b"original");
    let runtime = KnowledgeModelRuntime::default();

    assert_eq!(runtime.cleanup_preview().unwrap(), 6);
    assert_eq!(runtime.cleanup().unwrap(), 6);
    assert!(!root.join("cache/knowledge/index/granite-97m").exists());
    assert_eq!(
        fs::read(root.join("cache/knowledge/index/harrier-0.6b/index.bin")).unwrap(),
        b"valid"
    );
    assert_eq!(
        fs::read(root.join("data/knowledge/models/harrier-0.6b/weights")).unwrap(),
        b"model"
    );
    assert_eq!(
        fs::read(root.join("data/knowledge/originals/fixture")).unwrap(),
        b"original"
    );
    assert_eq!(runtime.cleanup_preview().unwrap(), 0);
    assert_eq!(runtime.cleanup().unwrap(), 0);
}

#[test]
fn user_previews_cleanup_during_a_download_and_only_sees_idle_bytes() {
    let directory = isolated_root();
    let root = directory.path();
    write(
        root,
        "cache/temporary/knowledge/embedding-gemma/onnx/model.partial",
        b"active",
    );
    write(
        root,
        "cache/temporary/knowledge/granite-97m/onnx/model.partial",
        b"idle",
    );
    write(
        root,
        "cache/knowledge/index/granite-97m/index.bin",
        b"orphan",
    );
    let runtime = models::tests::downloading_model("embedding-gemma");

    assert_eq!(runtime.cleanup_preview().unwrap(), 10);
    assert_eq!(
        fs::read(root.join("cache/temporary/knowledge/embedding-gemma/onnx/model.partial"))
            .unwrap(),
        b"active"
    );
}

#[test]
fn user_cleans_idle_files_during_a_download_and_keeps_the_active_transfer() {
    let directory = isolated_root();
    let root = directory.path();
    write(
        root,
        "cache/temporary/knowledge/embedding-gemma/onnx/model.partial",
        b"active",
    );
    write(
        root,
        "cache/temporary/knowledge/granite-97m/onnx/model.partial",
        b"idle",
    );
    write(
        root,
        "cache/knowledge/index/granite-97m/index.bin",
        b"orphan",
    );
    let runtime = models::tests::downloading_model("embedding-gemma");

    assert_eq!(runtime.cleanup().unwrap(), 10);
    assert_eq!(
        fs::read(root.join("cache/temporary/knowledge/embedding-gemma/onnx/model.partial"))
            .unwrap(),
        b"active"
    );
    assert!(!root.join("cache/temporary/knowledge/granite-97m").exists());
    assert!(!root.join("cache/knowledge/index/granite-97m").exists());
    assert!(runtime.status("embedding-gemma").unwrap().busy);
}

#[test]
fn user_cleans_an_empty_cache_and_gets_zero_reclaimed_bytes() {
    let _directory = isolated_root();
    let runtime = KnowledgeModelRuntime::default();
    assert_eq!(runtime.cleanup_preview().unwrap(), 0);
    assert_eq!(runtime.cleanup().unwrap(), 0);
}

#[test]
fn user_rebuilds_after_deleting_the_last_passage_and_no_saved_index_contains_its_text() {
    let _root = isolated_root();
    let model = models::find("granite-97m").unwrap();
    index_store::save(model, b"private passage", 1, "before").unwrap();
    assert!(index_store::load(model).unwrap().is_some());
    index_store::save(model, b"empty index", 0, "after").unwrap();
    assert_eq!(index_store::load(model).unwrap(), None);
    assert!(!index_store::status(model).unwrap().present);
    index_store::save(model, b"new passage", 1, "later").unwrap();
    assert_eq!(index_store::load(model).unwrap().unwrap(), b"new passage");
}

#[test]
fn user_gets_a_read_error_for_an_invalid_temporary_directory_and_keeps_its_contents() {
    let directory = isolated_root();
    let root = directory.path();
    write(root, "cache/temporary/knowledge", b"not a directory");
    let runtime = KnowledgeModelRuntime::default();

    assert!(runtime.cleanup_preview().is_err());
    assert!(runtime.cleanup().is_err());
    assert_eq!(
        fs::read(root.join("cache/temporary/knowledge")).unwrap(),
        b"not a directory"
    );
}

fn publish_model(root: &Path, id: &str) {
    let directory = root.join("data/knowledge/models").join(id);
    for file in models::find(id).unwrap().files {
        let path = directory.join(file.name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::File::create(path).unwrap().set_len(file.bytes).unwrap();
    }
    fs::write(directory.join("manifest.json"), b"{}").unwrap();
}

#[test]
fn user_reinstalls_a_removed_active_model_and_must_enable_it_again() {
    let directory = isolated_root();
    let root = directory.path();
    let runtime = KnowledgeModelRuntime::default();
    let model = models::find("granite-97m").unwrap();
    publish_model(root, model.id);
    runtime.select(model.id).unwrap();
    index_store::save(model, b"vectors", 1, "2026-12-02").unwrap();
    write(root, "data/knowledge/originals/fixture", b"original");

    runtime.remove(model.id).unwrap();
    assert!(models::installed_model_dir(model).is_err());
    assert_eq!(index_store::load(model).unwrap(), None);
    assert_eq!(
        fs::read(root.join("data/knowledge/originals/fixture")).unwrap(),
        b"original"
    );
    publish_model(root, model.id);
    let reinstalled = runtime.status(model.id).unwrap();
    assert!(reinstalled.installed && !reinstalled.active);
    runtime.select(model.id).unwrap();
    assert!(runtime.status(model.id).unwrap().active);
}

#[test]
fn user_removes_an_inactive_model_and_keeps_the_other_choice_and_index() {
    let directory = isolated_root();
    let root = directory.path();
    let active = models::find("harrier-0.6b").unwrap();
    let runtime = KnowledgeModelRuntime::default();
    publish_model(root, active.id);
    publish_model(root, "granite-97m");
    index_store::save(active, b"vectors", 1, "2026-12-02").unwrap();
    runtime.select(active.id).unwrap();

    runtime.remove("granite-97m").unwrap();
    assert!(runtime.status(active.id).unwrap().active);
    assert_eq!(
        index_store::load(active).unwrap().as_deref(),
        Some(&b"vectors"[..])
    );
}

#[test]
fn user_can_retry_removing_a_still_installed_model_after_an_index_error() {
    let directory = isolated_root();
    let root = directory.path();
    let runtime = KnowledgeModelRuntime::default();
    let model = models::find("granite-97m").unwrap();
    publish_model(root, model.id);
    runtime.select(model.id).unwrap();
    let index_path = "cache/knowledge/index/granite-97m";
    write(root, index_path, b"not a directory");

    assert!(runtime.remove(model.id).is_err());
    assert!(runtime.status(model.id).unwrap().active);
    fs::remove_file(root.join(index_path)).unwrap();
    runtime.remove(model.id).unwrap();
    assert!(models::installed_model_dir(model).is_err());
    assert!(!runtime.status(model.id).unwrap().installed);
}

#[test]
fn user_cannot_remove_another_installed_model_during_a_download() {
    let directory = isolated_root();
    let model = models::find("granite-97m").unwrap();
    publish_model(directory.path(), model.id);
    KnowledgeModelRuntime::default().select(model.id).unwrap();
    let runtime = models::tests::downloading_model("embedding-gemma");

    assert_eq!(
        runtime.remove(model.id).unwrap_err(),
        "knowledge_model_busy"
    );
    assert!(runtime.status(model.id).unwrap().active);
}

#[test]
fn user_cannot_switch_the_active_model_in_another_window_during_a_download() {
    let directory = isolated_root();
    publish_model(directory.path(), "granite-97m");
    publish_model(directory.path(), "harrier-0.6b");
    KnowledgeModelRuntime::default()
        .select("granite-97m")
        .unwrap();
    let runtime = models::tests::downloading_model("embedding-gemma");

    assert_eq!(
        runtime.select("harrier-0.6b").unwrap_err(),
        "knowledge_model_busy"
    );
    assert!(runtime.status("granite-97m").unwrap().active);
}

#[test]
fn user_gets_a_storage_error_and_keeps_the_model_uninstalled_when_staging_is_unwritable() {
    let root = isolated_root();
    write(root.path(), "cache/temporary/knowledge", b"occupied");
    let runtime = KnowledgeModelRuntime::default();
    assert_eq!(
        runtime.install("granite-97m").unwrap_err(),
        "knowledge_model_storage_failed"
    );
    let status = runtime.status("granite-97m").unwrap();
    assert!(!status.installed && !status.busy);
    assert_eq!(
        fs::read(root.path().join("cache/temporary/knowledge")).unwrap(),
        b"occupied"
    );
}

#[test]
#[ignore = "requires pinned model bundles under TOUCHAI_TEST_KNOWLEDGE_MODELS"]
fn user_can_embed_chinese_and_english_with_each_model_until_it_is_removed() {
    let bundles = std::env::var_os("TOUCHAI_TEST_KNOWLEDGE_MODELS").expect("pinned test bundles");
    let directory = isolated_root();
    let runtime = KnowledgeModelRuntime::default();
    let texts = [
        "离线搜索我的笔记。".to_string(),
        "Search my notes offline.".to_string(),
    ];
    for (id, dimensions) in [
        ("embedding-gemma", 768),
        ("harrier-0.6b", 1024),
        ("granite-97m", 384),
    ] {
        let spec = models::find(id).unwrap();
        let source = Path::new(&bundles).join(id);
        let installed = directory.path().join("data/knowledge/models").join(id);
        for file in spec.files {
            let target = installed.join(file.name);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::copy(source.join(file.name), target).unwrap();
        }
        fs::write(installed.join("manifest.json"), b"{}").unwrap();
        runtime.select(id).unwrap();
        let vectors = runtime.embed(id, &texts).unwrap();
        assert_eq!(vectors.len(), texts.len(), "{id}");
        for vector in &vectors {
            assert_eq!(vector.len(), dimensions, "{id}");
            let norm_squared: f32 = vector.iter().map(|value| value * value).sum();
            assert!((norm_squared - 1.0).abs() < 1e-4, "{id}: {norm_squared}");
        }
        assert_ne!(vectors[0], vectors[1], "{id}");
        runtime.remove(id).unwrap();
        assert_eq!(
            runtime.embed(id, &texts).err().as_deref(),
            Some("knowledge_model_not_installed"),
            "{id}"
        );
    }
}
