// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! 内置二进制 provisioning。
//!
//! 编译时通过 build.rs 把外部工具二进制嵌入可执行文件，
//! 运行时首次调用释放到 assets/bin 目录，供 bash 工具直接调用。
//!
//! 每个二进制通过 embedded_* 子模块提供三常量（FILENAME / SHA256 / BYTES），
//! 本模块的 `resolve` 统一处理验证、释放和目录缓存。

use std::{path::PathBuf, sync::OnceLock};

use sha2::{Digest, Sha256};

use super::paths::{app_directory_path, AppDirectory};

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

/// 一次性验证并释放嵌入的二进制到 assets/bin。
///
/// 返回二进制所在目录路径，可直接追加到 PATH。
/// 如果嵌入字节为空（当前平台不在清单中）或写入失败，返回 None。
fn resolve(filename: &str, sha256: &str, bytes: &[u8]) -> Option<PathBuf> {
    if bytes.is_empty() || filename.is_empty() {
        return None;
    }

    let bin_dir = match app_directory_path(AppDirectory::AssetsBin) {
        Ok(dir) => dir,
        Err(_) => return None,
    };
    resolve_in_directory(bin_dir, filename, sha256, bytes)
}

fn resolve_in_directory(
    bin_dir: PathBuf,
    filename: &str,
    sha256: &str,
    bytes: &[u8],
) -> Option<PathBuf> {
    if sha256_hex(bytes) != sha256 {
        return None;
    }

    if std::fs::create_dir_all(&bin_dir).is_err() {
        return None;
    }
    let binary_path = bin_dir.join(filename);

    let needs_write = if binary_path.exists() {
        match std::fs::read(&binary_path) {
            Ok(existing) => sha256_hex(&existing) != sha256,
            Err(_) => true,
        }
    } else {
        true
    };

    if needs_write {
        if std::fs::write(&binary_path, bytes).is_err() {
            return None;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(&binary_path) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = std::fs::set_permissions(&binary_path, perms);
            }
        }
    }

    Some(bin_dir)
}

// ── rtk ───────────────────────────────────────────────────────────────

static RTK_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();

/// 获取已验证的 rtk 二进制目录（带 OnceLock 缓存，仅首次调用时执行验证）。
///
/// 返回的目录路径可直接追加到 PATH，使 rtk 对 bash 工具可见。
/// 不支持的平台或验证失败时返回 None。
pub fn get_bundled_rtk_directory() -> Option<&'static PathBuf> {
    RTK_DIR
        .get_or_init(|| {
            resolve(
                super::embedded_rtk::BUNDLED_RTK_FILENAME,
                super::embedded_rtk::BUNDLED_RTK_SHA256,
                super::embedded_rtk::BUNDLED_RTK_BYTES,
            )
        })
        .as_ref()
}

pub async fn resolve_bundled_rtk_directory() -> Option<&'static PathBuf> {
    if let Some(directory) = RTK_DIR.get() {
        return directory.as_ref();
    }

    match tokio::task::spawn_blocking(get_bundled_rtk_directory).await {
        Ok(directory) => directory,
        Err(error) => {
            log::warn!("Failed to prepare bundled RTK: {error}");
            None
        }
    }
}

pub async fn resolve_bundled_rg_directory() -> Option<&'static PathBuf> {
    static RG_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    if let Some(directory) = RG_DIR.get() {
        return directory.as_ref();
    }
    match tokio::task::spawn_blocking(|| {
        RG_DIR
            .get_or_init(|| {
                resolve(
                    super::embedded_rg::BUNDLED_RG_FILENAME,
                    super::embedded_rg::BUNDLED_RG_SHA256,
                    super::embedded_rg::BUNDLED_RG_BYTES,
                )
            })
            .as_ref()
    })
    .await
    {
        Ok(directory) => directory,
        Err(error) => {
            log::warn!("Failed to prepare bundled ripgrep: {error}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_hex_matches_known_digest() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn sha256_hex_produces_64_char_lowercase() {
        let result = sha256_hex(b"hello world");
        assert_eq!(result.len(), 64);
        assert!(result
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
    }

    #[test]
    fn sha256_hex_different_inputs_differ() {
        assert_ne!(sha256_hex(b"aaa"), sha256_hex(b"bbb"));
    }

    #[test]
    fn resolve_returns_none_for_empty_bytes() {
        assert!(resolve("rg", "abc", &[]).is_none());
    }

    #[test]
    fn resolve_returns_none_for_empty_filename() {
        assert!(resolve("", "abc", b"data").is_none());
    }

    #[test]
    fn user_gets_a_mismatched_embedded_binary_rejected_without_a_file() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let bin_dir = temp.path().join("bin");
        let expected_hash = sha256_hex(b"expected binary");

        assert!(
            resolve_in_directory(bin_dir.clone(), "rtk.exe", &expected_hash, b"wrong binary")
                .is_none()
        );
        assert!(!bin_dir.join("rtk.exe").exists());
    }

    #[test]
    fn user_gets_a_mismatched_embedded_binary_rejected_without_replacing_an_existing_file() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let bin_dir = temp.path().join("bin");
        let binary_path = bin_dir.join("rtk.exe");
        let existing_bytes = b"existing binary";
        std::fs::create_dir_all(&bin_dir).expect("bin directory");
        std::fs::write(&binary_path, existing_bytes).expect("existing binary");

        let expected_hash = sha256_hex(b"expected binary");
        assert!(
            resolve_in_directory(bin_dir, "rtk.exe", &expected_hash, b"wrong binary").is_none()
        );
        assert_eq!(
            std::fs::read(&binary_path).expect("existing binary after rejection"),
            existing_bytes
        );
    }

    #[test]
    fn user_gets_a_matching_embedded_binary_provisioned_and_reused() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let bin_dir = temp.path().join("bin");
        let binary_path = bin_dir.join("rtk.exe");
        let bytes = b"expected binary";
        let expected_hash = sha256_hex(bytes);

        assert_eq!(
            resolve_in_directory(bin_dir.clone(), "rtk.exe", &expected_hash, bytes),
            Some(bin_dir.clone())
        );
        assert_eq!(std::fs::read(&binary_path).expect("binary file"), bytes);

        let original_modified = std::time::UNIX_EPOCH + std::time::Duration::from_secs(946_684_800);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&binary_path)
            .expect("existing binary")
            .set_modified(original_modified)
            .expect("set modification time");
        let modified_before_reuse = std::fs::metadata(&binary_path)
            .expect("binary metadata")
            .modified()
            .expect("modification time");

        assert_eq!(
            resolve_in_directory(bin_dir.clone(), "rtk.exe", &expected_hash, bytes),
            Some(bin_dir)
        );
        assert_eq!(
            std::fs::metadata(&binary_path)
                .expect("binary metadata after reuse")
                .modified()
                .expect("modification time after reuse"),
            modified_before_reuse
        );
    }
}
