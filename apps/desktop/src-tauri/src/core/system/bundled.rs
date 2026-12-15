// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Integrity check for the command tools packaged beside the executable.
//! Checking a file does not lock it: a local attacker can still swap it before exec.

use std::{
    fmt::Write as _,
    fs::File,
    io::Read as _,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use sha2::{Digest, Sha256};

const VERIFY_BLOCK_BYTES: usize = 64 * 1024;

static TOOLS_DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

pub fn initialize(resource_directory: PathBuf) {
    let _ = TOOLS_DIRECTORY.set(resource_directory.join("tools"));
}

fn tools_directory() -> Result<PathBuf, String> {
    if let Some(directory) = TOOLS_DIRECTORY.get() {
        return Ok(directory.clone());
    }
    // A source checkout has no installed copy, so the build script names its staging directory.
    if cfg!(any(dev, test)) {
        if let Some(directory) = option_env!("TOUCHAI_BUNDLED_TOOLS_DIR") {
            return Ok(PathBuf::from(directory));
        }
    }
    Err(
        "The packaged tools directory is not set; reinstall TouchAI from the official installer."
            .to_owned(),
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum VerifyError {
    Missing(PathBuf),
    Mismatch {
        path: PathBuf,
        expected: String,
        found: String,
    },
    Unreadable {
        path: PathBuf,
        reason: String,
    },
}

impl std::fmt::Display for VerifyError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Missing(path) => write!(
                formatter,
                "The packaged tool at {} is missing. \
                 Reinstall TouchAI from the official installer.",
                path.display()
            ),
            Self::Mismatch {
                path,
                expected,
                found,
            } => write!(
                formatter,
                "The packaged tool at {} does not match the digest built into TouchAI \
                 (expected {expected}, found {found}). \
                 Reinstall TouchAI from the official installer.",
                path.display()
            ),
            Self::Unreadable { path, reason } => write!(
                formatter,
                "The packaged tool at {} {reason}. \
                 Reinstall TouchAI from the official installer.",
                path.display()
            ),
        }
    }
}

/// Leaves the file exactly as found: no write, no download, no repair, no permission change.
pub(crate) fn verify_file(
    directory: &Path,
    filename: &str,
    expected_sha256: &str,
) -> Result<PathBuf, VerifyError> {
    let path = directory.join(filename);
    // Symbolic links and directories are not the file the build manifest declared.
    let metadata = std::fs::symlink_metadata(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            return VerifyError::Missing(path.clone());
        }
        VerifyError::Unreadable {
            path: path.clone(),
            reason: format!("cannot be opened ({error})"),
        }
    })?;
    if !metadata.file_type().is_file() {
        return Err(VerifyError::Unreadable {
            path: path.clone(),
            reason: "is not a regular file".to_owned(),
        });
    }
    let found = sha256_file(&path).map_err(|error| VerifyError::Unreadable {
        path: path.clone(),
        reason: format!("cannot be read ({error})"),
    })?;
    if !found.eq_ignore_ascii_case(expected_sha256) {
        return Err(VerifyError::Mismatch {
            path,
            expected: expected_sha256.to_owned(),
            found,
        });
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return Err(VerifyError::Unreadable {
                path,
                reason: "is not executable".to_owned(),
            });
        }
    }
    Ok(path)
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut block = vec![0_u8; VERIFY_BLOCK_BYTES];
    loop {
        let read = file.read(&mut block)?;
        if read == 0 {
            break;
        }
        hasher.update(&block[..read]);
    }
    let digest = hasher.finalize();
    let mut output = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut output, "{byte:02x}");
    }
    Ok(output)
}

fn verify_declared(
    tool: &str,
    filename: &str,
    expected_sha256: &str,
) -> Result<Option<PathBuf>, String> {
    if filename.is_empty() && expected_sha256.is_empty() {
        return Ok(None);
    }
    if filename.is_empty() || expected_sha256.is_empty() {
        return Err(format!(
            "The packaged {tool} is declared without a file name or a digest; \
             reinstall TouchAI from the official installer."
        ));
    }
    let directory = tools_directory()?;
    verify_file(&directory, filename, expected_sha256).map_err(|error| error.to_string())?;
    Ok(Some(directory))
}

pub fn get_bundled_rtk_directory() -> Result<Option<PathBuf>, String> {
    verify_declared(
        "rtk",
        super::embedded_rtk::BUNDLED_RTK_FILENAME,
        super::embedded_rtk::BUNDLED_RTK_SHA256,
    )
}

pub fn get_bundled_rg_directory() -> Result<Option<PathBuf>, String> {
    verify_declared(
        "ripgrep",
        super::embedded_rg::BUNDLED_RG_FILENAME,
        super::embedded_rg::BUNDLED_RG_SHA256,
    )
}

// A failed check still names the file the manifest declared, which registration compares against.
pub(crate) fn get_bundled_native_host() -> Result<PathBuf, VerifyError> {
    let filename = super::embedded_native_host::BUNDLED_NATIVE_HOST_FILENAME;
    let directory = tools_directory().map_err(|_| VerifyError::Unreadable {
        path: PathBuf::from(filename),
        reason: "cannot be verified because the packaged tools directory is not set".to_owned(),
    })?;
    verify_file(
        &directory,
        filename,
        super::embedded_native_host::BUNDLED_NATIVE_HOST_SHA256,
    )
}

pub async fn resolve_bundled_rtk_directory() -> Result<Option<PathBuf>, String> {
    resolve_off_loop(get_bundled_rtk_directory, "rtk").await
}

pub async fn resolve_bundled_rg_directory() -> Result<Option<PathBuf>, String> {
    resolve_off_loop(get_bundled_rg_directory, "ripgrep").await
}

async fn resolve_off_loop(
    verify: fn() -> Result<Option<PathBuf>, String>,
    tool: &str,
) -> Result<Option<PathBuf>, String> {
    // Hashing a packaged binary is file IO, so it never runs on the async worker.
    tokio::task::spawn_blocking(verify).await.map_err(|error| {
        format!(
            "The {tool} integrity check did not finish: {error}. \
             Reinstall TouchAI from the official installer."
        )
    })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::download::sha256_hex;

    const TOOL_BYTES: &[u8] = b"expected binary";
    // The published SHA-256 of the three bytes "abc", an oracle no helper in this crate produces.
    const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn declared_tool(directory: &Path, filename: &str, bytes: &[u8]) -> String {
        let file = directory.join(filename);
        std::fs::create_dir_all(file.parent().expect("declared tool directory"))
            .expect("tools directory");
        std::fs::write(&file, bytes).expect("packaged tool");
        #[cfg(unix)]
        make_executable(&file);
        sha256_hex(bytes)
    }

    #[cfg(unix)]
    fn make_executable(file: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755))
            .expect("executable tool");
    }

    #[test]
    fn user_gets_the_packaged_tool_reused_without_touching_its_file() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let file = tools.join("rtk");
        let digest = declared_tool(&tools, "rtk", TOOL_BYTES);
        let stamped = std::time::UNIX_EPOCH + std::time::Duration::from_secs(946_684_800);
        std::fs::OpenOptions::new()
            .write(true)
            .open(&file)
            .expect("packaged tool")
            .set_modified(stamped)
            .expect("set modification time");

        assert_eq!(
            verify_file(&tools, "rtk", &digest).expect("verified tool"),
            file
        );
        assert_eq!(
            std::fs::metadata(&file)
                .expect("tool metadata")
                .modified()
                .expect("modification time"),
            stamped
        );
    }

    #[test]
    fn user_gets_a_tool_matched_by_the_digest_published_for_its_bytes() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        declared_tool(&tools, "rtk", b"abc");

        assert_eq!(
            verify_file(&tools, "rtk", ABC_SHA256).expect("verified tool"),
            tools.join("rtk")
        );
    }

    #[test]
    fn user_gets_a_tool_larger_than_one_read_block_matched_whole() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let bytes: Vec<u8> = (0_u8..=255).cycle().take(VERIFY_BLOCK_BYTES * 3).collect();
        let digest = declared_tool(&tools, "rtk", &bytes);

        assert!(verify_file(&tools, "rtk", &digest).is_ok());
    }

    #[test]
    fn user_gets_a_missing_tool_refused_without_a_file_being_created() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let digest = sha256_hex(TOOL_BYTES);

        let error = verify_file(&tools, "rtk", &digest).expect_err("missing tool is refused");

        assert_eq!(error, VerifyError::Missing(tools.join("rtk")));
        assert!(error.to_string().contains("rtk"), "{error}");
        assert!(!tools.join("rtk").exists());
        assert!(!tools.exists());
    }

    #[test]
    fn user_gets_a_tool_with_the_wrong_digest_refused_without_repair() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let file = tools.join("rtk");
        std::fs::create_dir_all(&tools).expect("tools directory");
        std::fs::write(&file, b"tampered binary").expect("packaged tool");
        let digest = sha256_hex(TOOL_BYTES);

        let error = verify_file(&tools, "rtk", &digest).expect_err("wrong digest is refused");

        assert_eq!(
            error,
            VerifyError::Mismatch {
                path: file.clone(),
                expected: digest,
                found: sha256_hex(b"tampered binary"),
            }
        );
        assert_eq!(
            std::fs::read(&file).expect("tool after refusal"),
            b"tampered binary"
        );
    }

    #[test]
    fn user_gets_a_tool_swapped_after_verification_refused_on_the_next_call() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let digest = declared_tool(&tools, "rtk", TOOL_BYTES);
        assert!(verify_file(&tools, "rtk", &digest).is_ok());

        std::fs::write(tools.join("rtk"), b"swapped binary").expect("swapped tool");

        assert!(matches!(
            verify_file(&tools, "rtk", &digest),
            Err(VerifyError::Mismatch { .. })
        ));
    }

    #[test]
    fn user_gets_a_tool_verified_from_a_directory_named_with_spaces_and_other_scripts() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("安装 工具");
        let digest = declared_tool(&tools, "rtk", TOOL_BYTES);

        assert_eq!(
            verify_file(&tools, "rtk", &digest).expect("verified tool"),
            tools.join("rtk")
        );
    }

    #[test]
    fn user_gets_a_tool_declared_under_a_subdirectory_of_the_packaged_tools_verified() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let declared = "native-host/touchai-native-host.exe";
        let digest = declared_tool(&tools, declared, TOOL_BYTES);

        assert_eq!(
            verify_file(&tools, declared, &digest).expect("verified tool"),
            tools.join("native-host").join("touchai-native-host.exe")
        );
    }

    #[test]
    fn user_gets_a_tool_replaced_by_a_folder_refused() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        std::fs::create_dir_all(tools.join("rtk")).expect("tool directory");
        let digest = sha256_hex(TOOL_BYTES);

        let error = verify_file(&tools, "rtk", &digest).expect_err("directory is refused");

        assert!(matches!(error, VerifyError::Unreadable { .. }));
        assert!(error.to_string().contains("regular file"), "{error}");
    }

    #[test]
    fn user_gets_a_target_without_a_declared_tool_reported_as_unsupported() {
        assert_eq!(verify_declared("rtk", "", ""), Ok(None));
    }

    #[test]
    fn user_gets_a_half_declared_tool_named_in_the_refusal() {
        let digest = sha256_hex(TOOL_BYTES);

        let cases = [
            (
                "rtk",
                verify_declared("rtk", "rtk", "").expect_err("missing digest"),
            ),
            (
                "ripgrep",
                verify_declared("ripgrep", "", &digest).expect_err("missing file name"),
            ),
        ];
        for (tool, error) in cases {
            assert!(error.contains(tool), "{error}");
            assert!(
                error.contains("declared without a file name or a digest"),
                "{error}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn user_gets_a_tool_without_an_executable_bit_refused() {
        use std::os::unix::fs::PermissionsExt;

        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        let digest = declared_tool(&tools, "rtk", TOOL_BYTES);
        std::fs::set_permissions(tools.join("rtk"), std::fs::Permissions::from_mode(0o644))
            .expect("non-executable tool");

        let error = verify_file(&tools, "rtk", &digest).expect_err("non-executable is refused");

        assert!(matches!(error, VerifyError::Unreadable { .. }));
        assert!(error.to_string().contains("not executable"), "{error}");
    }

    #[cfg(unix)]
    #[test]
    fn user_gets_a_tool_replaced_by_a_link_refused() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let tools = temp.path().join("tools");
        std::fs::create_dir_all(&tools).expect("tools directory");
        std::fs::write(tools.join("elsewhere"), TOOL_BYTES).expect("linked target");
        std::os::unix::fs::symlink(tools.join("elsewhere"), tools.join("rtk")).expect("tool link");
        let digest = sha256_hex(TOOL_BYTES);

        let error = verify_file(&tools, "rtk", &digest).expect_err("symlink is refused");

        assert!(matches!(error, VerifyError::Unreadable { .. }));
        assert!(error.to_string().contains("regular file"), "{error}");
    }
}
