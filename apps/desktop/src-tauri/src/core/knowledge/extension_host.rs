// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Per-user registration of the browser Native Messaging host.
//!
//! Chrome and Edge read one manifest path from a per-user registry key. Registration
//! never elevates, never writes machine-wide policy and never starts a browser.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::core::system::bundled::{self, VerifyError};

pub const HOST_NAME: &str = "com.touchai.knowledge";
/// Fixed public key id of the bundled extension. It is not a signature or a permission.
pub const EXTENSION_ID: &str = "fckfppimcpioohhbkckaaoioaaiklalg";

const MANIFEST_FILE: &str = "com.touchai.knowledge.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HostIntegrity {
    Verified,
    Missing,
    Mismatch,
    Unreadable,
    Unsupported,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionHostStatus {
    pub supported: bool,
    pub integrity: HostIntegrity,
    pub registered_browsers: Vec<String>,
    pub host_path: Option<String>,
    pub manifest_path: Option<String>,
    pub extension_id: String,
}

#[derive(Clone, Copy)]
struct BrowserRegistration {
    label: &'static str,
    key: &'static str,
}

const BROWSERS: [BrowserRegistration; 2] = [
    BrowserRegistration {
        label: "Chrome",
        key: "Software\\Google\\Chrome\\NativeMessagingHosts\\com.touchai.knowledge",
    },
    BrowserRegistration {
        label: "Edge",
        key: "Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.touchai.knowledge",
    },
];

fn integrity_from(error: &VerifyError) -> HostIntegrity {
    match error {
        VerifyError::Missing(_) => HostIntegrity::Missing,
        VerifyError::Mismatch { .. } => HostIntegrity::Mismatch,
        VerifyError::Unreadable { .. } => HostIntegrity::Unreadable,
    }
}

fn host_failure(error: &VerifyError) -> String {
    let integrity = match error {
        VerifyError::Missing(_) => "missing",
        VerifyError::Mismatch { .. } => "mismatch",
        VerifyError::Unreadable { .. } => "unreadable",
    };
    format!("knowledge_native_host_{integrity}")
}

fn expected_host_path(error: &VerifyError) -> &Path {
    match error {
        VerifyError::Missing(path)
        | VerifyError::Mismatch { path, .. }
        | VerifyError::Unreadable { path, .. } => path,
    }
}

fn browser_host_path(path: &Path) -> String {
    dunce::simplified(path).to_string_lossy().into_owned()
}

fn same_path(value: &str, expected: &Path) -> bool {
    if cfg!(windows) {
        let key = |path: &Path| {
            let normalized = browser_host_path(path);
            Path::new(&normalized)
                .iter()
                .map(|part| part.to_string_lossy().to_lowercase())
                .collect::<Vec<_>>()
                .join("\\")
        };
        key(Path::new(value)) == key(expected)
    } else {
        Path::new(value) == expected
    }
}

fn manifest_path() -> Option<PathBuf> {
    let root = std::env::var_os("LOCALAPPDATA")?;
    Some(
        PathBuf::from(root)
            .join("TouchAI")
            .join("extension")
            .join(MANIFEST_FILE),
    )
}

fn manifest_json(host: &Path) -> String {
    serde_json::json!({
        "name": HOST_NAME,
        "description": "TouchAI knowledge capture bridge",
        "path": browser_host_path(host),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    })
    .to_string()
}

fn manifest_is_expected(path: &Path, expected_host: Option<&Path>) -> bool {
    let Ok(contents) = fs::read_to_string(path) else {
        return false;
    };
    let Ok(document) = serde_json::from_str::<serde_json::Value>(&contents) else {
        return false;
    };
    document["name"] == HOST_NAME
        && document["type"] == "stdio"
        && document["allowed_origins"]
            == serde_json::json!([format!("chrome-extension://{EXTENSION_ID}/")])
        && expected_host.is_some_and(|host| {
            document["path"]
                .as_str()
                .is_some_and(|path| same_path(path, host))
        })
}

fn status_from(
    integrity: HostIntegrity,
    expected_host: Option<PathBuf>,
    manifest: Option<PathBuf>,
    registered_browsers: Vec<String>,
) -> ExtensionHostStatus {
    ExtensionHostStatus {
        supported: integrity != HostIntegrity::Unsupported,
        integrity,
        registered_browsers,
        host_path: match (integrity, expected_host) {
            (HostIntegrity::Verified, Some(host)) => Some(host.to_string_lossy().to_string()),
            _ => None,
        },
        manifest_path: manifest.map(|path| path.to_string_lossy().to_string()),
        extension_id: EXTENSION_ID.to_string(),
    }
}

// A missing key may already be gone; anything else means the user is still registered.
fn discard_missing(result: std::io::Result<()>) -> Result<(), String> {
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn host_check() -> (HostIntegrity, Option<PathBuf>) {
    if cfg!(windows) {
        let outcome = bundled::get_bundled_native_host();
        return match outcome {
            Ok(host) => (HostIntegrity::Verified, Some(host)),
            Err(error) => (
                integrity_from(&error),
                Some(expected_host_path(&error).to_path_buf()),
            ),
        };
    }
    (HostIntegrity::Unsupported, None)
}

fn registration(manifest: Option<&Path>, expected_host: Option<&Path>) -> Vec<String> {
    let Some(path) = manifest else {
        return Vec::new();
    };
    if !manifest_is_expected(path, expected_host) {
        return Vec::new();
    }
    read_registered_browsers(path)
}

#[cfg(target_os = "windows")]
fn read_registered_browsers(manifest: &Path) -> Vec<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    BROWSERS
        .iter()
        .filter(|browser| {
            hkcu.open_subkey(browser.key)
                .and_then(|key| key.get_value::<String, _>(""))
                .is_ok_and(|value| same_path(&value, manifest))
        })
        .map(|browser| browser.label.to_string())
        .collect()
}

#[cfg(not(target_os = "windows"))]
fn read_registered_browsers(_: &Path) -> Vec<String> {
    Vec::new()
}

pub fn status() -> ExtensionHostStatus {
    let (integrity, expected_host) = host_check();
    let manifest = manifest_path();
    let registered = registration(manifest.as_deref(), expected_host.as_deref());
    status_from(integrity, expected_host, manifest, registered)
}

#[cfg(target_os = "windows")]
pub fn register() -> Result<ExtensionHostStatus, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let host = bundled::get_bundled_native_host().map_err(|error| host_failure(&error))?;
    let manifest = manifest_path().ok_or_else(|| "knowledge_manifest_path_missing".to_string())?;
    if let Some(parent) = manifest.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temporary = manifest.with_extension("json.tmp");
    fs::write(&temporary, manifest_json(&host)).map_err(|error| error.to_string())?;
    fs::rename(&temporary, &manifest).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })?;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for browser in BROWSERS {
        let (key, _) = hkcu
            .create_subkey(browser.key)
            .map_err(|error| error.to_string())?;
        key.set_value("", &manifest.to_string_lossy().to_string())
            .map_err(|error| error.to_string())?;
    }
    Ok(status())
}

#[cfg(not(target_os = "windows"))]
pub fn register() -> Result<ExtensionHostStatus, String> {
    Err("knowledge_native_host_unsupported".into())
}

#[cfg(target_os = "windows")]
pub fn unregister() -> Result<ExtensionHostStatus, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for browser in BROWSERS {
        discard_missing(hkcu.delete_subkey(browser.key))?;
    }
    if let Some(manifest) = manifest_path() {
        discard_missing(fs::remove_file(manifest))?;
    }
    Ok(status())
}

#[cfg(not(target_os = "windows"))]
pub fn unregister() -> Result<ExtensionHostStatus, String> {
    Err("knowledge_native_host_unsupported".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io;

    fn declared_host() -> PathBuf {
        Path::new("native-host").join("touchai-native-host.exe")
    }

    #[test]
    fn user_gets_the_packaged_host_path_only_after_it_verifies() {
        let host = declared_host();
        let manifest = host.with_extension("json");
        for integrity in [
            HostIntegrity::Missing,
            HostIntegrity::Mismatch,
            HostIntegrity::Unreadable,
        ] {
            let status = status_from(
                integrity,
                Some(host.clone()),
                Some(manifest.clone()),
                Vec::new(),
            );
            assert!(status.supported, "{integrity:?}");
            assert_eq!(status.integrity, integrity);
            assert_eq!(status.host_path, None, "{integrity:?} must not name a host");
        }

        let verified = status_from(
            HostIntegrity::Verified,
            Some(host.clone()),
            Some(manifest),
            Vec::new(),
        );
        assert_eq!(
            verified.host_path.as_deref(),
            Some(host.to_string_lossy().as_ref())
        );
    }

    #[test]
    fn user_gets_a_damaged_host_still_listed_as_registered_when_its_configuration_matches() {
        let status = status_from(
            HostIntegrity::Mismatch,
            Some(declared_host()),
            Some(declared_host().with_extension("json")),
            vec!["Chrome".to_string()],
        );

        assert_eq!(status.registered_browsers, vec!["Chrome".to_string()]);
        assert_eq!(status.host_path, None);
    }

    #[test]
    fn user_gets_an_unsupported_platform_without_a_host_or_a_registration_read() {
        let status = status_from(HostIntegrity::Unsupported, None, None, Vec::new());

        assert!(!status.supported);
        assert_eq!(status.integrity, HostIntegrity::Unsupported);
        assert!(status.registered_browsers.is_empty());
        assert_eq!(status.host_path, None);
        assert_eq!(status.extension_id, EXTENSION_ID);
    }

    #[test]
    fn user_gets_the_integrity_serialized_in_lowercase_for_the_interface() {
        for (integrity, text) in [
            (HostIntegrity::Verified, "verified"),
            (HostIntegrity::Missing, "missing"),
            (HostIntegrity::Mismatch, "mismatch"),
            (HostIntegrity::Unreadable, "unreadable"),
            (HostIntegrity::Unsupported, "unsupported"),
        ] {
            assert_eq!(serde_json::to_value(integrity).unwrap(), text);
        }
        let value = serde_json::to_value(status_from(
            HostIntegrity::Verified,
            Some(declared_host()),
            None,
            Vec::new(),
        ))
        .expect("status serializes");
        assert_eq!(value["integrity"], "verified");
        assert_eq!(value["registeredBrowsers"], json!([]));
    }

    #[test]
    fn user_gets_a_manifest_written_for_another_host_or_extension_rejected() {
        let temp = tempfile::TempDir::new().expect("manifest directory");
        let manifest = temp.path().join(MANIFEST_FILE);
        let host = temp.path().join(declared_host());
        let mut document = serde_json::from_str::<serde_json::Value>(&manifest_json(&host))
            .expect("generated manifest");

        fs::write(&manifest, &document.to_string()).expect("write manifest");
        assert!(manifest_is_expected(&manifest, Some(&host)));

        for (key, value) in [
            ("name", json!("com.other.knowledge")),
            ("type", json!("raw")),
            ("path", json!("C:\\Other\\touchai-native-host.exe")),
            (
                "allowed_origins",
                json!(["chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"]),
            ),
        ] {
            document[key] = value;
            fs::write(&manifest, document.to_string()).expect("mutate manifest");
            assert!(!manifest_is_expected(&manifest, Some(&host)), "{key}");
            document = serde_json::from_str(&manifest_json(&host)).expect("reset manifest");
        }

        fs::write(&manifest, "not json").expect("write manifest");
        assert!(!manifest_is_expected(&manifest, Some(&host)));
        assert!(!manifest_is_expected(
            &temp.path().join("gone.json"),
            Some(&host)
        ));

        fs::write(&manifest, manifest_json(&host)).expect("restore manifest");
        assert!(!manifest_is_expected(&manifest, None));
    }

    #[test]
    fn user_gets_a_damaged_packaged_host_refused_with_a_stable_code() {
        let host = declared_host();
        for (error, integrity, code) in [
            (
                VerifyError::Missing(host.clone()),
                HostIntegrity::Missing,
                "knowledge_native_host_missing",
            ),
            (
                VerifyError::Mismatch {
                    path: host.clone(),
                    expected: "a".to_owned(),
                    found: "b".to_owned(),
                },
                HostIntegrity::Mismatch,
                "knowledge_native_host_mismatch",
            ),
            (
                VerifyError::Unreadable {
                    path: host.clone(),
                    reason: "is not a regular file".to_owned(),
                },
                HostIntegrity::Unreadable,
                "knowledge_native_host_unreadable",
            ),
        ] {
            assert_eq!(integrity_from(&error), integrity);
            assert_eq!(host_failure(&error), code);
            assert_eq!(expected_host_path(&error), host.as_path());
        }
    }

    #[test]
    fn user_gets_the_declared_host_path_and_a_different_one_refused() {
        let host = declared_host();

        assert!(same_path(&host.to_string_lossy(), &host));
        assert!(!same_path("native-host\\other.exe", &host));
        assert!(!same_path("", &host));
    }

    #[cfg(windows)]
    #[test]
    fn user_gets_a_registered_host_matched_across_separators_and_case() {
        let host = Path::new("C:\\TouchAI\\tools").join(declared_host());

        assert!(same_path(
            &host.to_string_lossy().replace('\\', "/").to_lowercase(),
            &host
        ));
        assert!(!same_path(
            "C:\\TouchAI\\tools\\native-host\\other.exe",
            &host
        ));
    }

    #[test]
    fn user_gets_an_unregister_that_only_ignores_an_absent_entry() {
        assert!(discard_missing(Ok(())).is_ok());
        assert!(discard_missing(Err(io::Error::from(io::ErrorKind::NotFound))).is_ok());
        assert!(discard_missing(Err(io::Error::from(io::ErrorKind::PermissionDenied))).is_err());
    }

    #[test]
    fn manifest_allows_only_the_bundled_extension() {
        let json = manifest_json(Path::new("C:\\TouchAI\\touchai-native-host.exe"));
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["name"], HOST_NAME);
        assert_eq!(value["type"], "stdio");
        assert_eq!(
            value["allowed_origins"],
            serde_json::json!([format!("chrome-extension://{EXTENSION_ID}/")])
        );
        assert!(value["path"]
            .as_str()
            .unwrap()
            .ends_with("touchai-native-host.exe"));
    }

    #[cfg(windows)]
    #[test]
    fn user_gets_a_launchable_path_given_a_verbatim_windows_path_when_registering_the_host() {
        for (host, expected) in [
            (
                r"\\?\D:\TouchAI\tools\touchai-native-host.exe",
                r"D:\TouchAI\tools\touchai-native-host.exe",
            ),
            (
                r"\\?\UNC\server\share\TouchAI\tools\touchai-native-host.exe",
                r"\\?\UNC\server\share\TouchAI\tools\touchai-native-host.exe",
            ),
        ] {
            let host = Path::new(host);
            let manifest = serde_json::from_str::<serde_json::Value>(&manifest_json(host))
                .expect("generated manifest");
            let path = manifest["path"].as_str().expect("host path");

            assert_eq!(path, expected);
            #[cfg(windows)]
            {
                assert!(same_path(path, host));
                assert!(same_path(
                    host.to_string_lossy().as_ref(),
                    Path::new(expected)
                ));
            }
        }
    }

    #[test]
    fn the_bundled_extension_id_is_stable() {
        assert_eq!(EXTENSION_ID.len(), 32);
        assert!(EXTENSION_ID.chars().all(|c| ('a'..='p').contains(&c)));
    }
}
