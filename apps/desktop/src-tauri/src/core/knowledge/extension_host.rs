// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Per-user registration of the browser Native Messaging host.
//!
//! Chrome and Edge read one manifest path from a per-user registry key. Registration
//! never elevates, never writes machine-wide policy and never starts a browser. The host
//! executable must already be next to the running app; packaging that binary is a release
//! step, not something this module can invent.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

pub const HOST_NAME: &str = "com.touchai.knowledge";
/// Fixed public key id of the bundled extension. It is not a signature or a permission.
pub const EXTENSION_ID: &str = "fckfppimcpioohhbkckaaoioaaiklalg";

const HOST_FILE: &str = "touchai-native-host.exe";
const MANIFEST_FILE: &str = "com.touchai.knowledge.json";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionHostStatus {
    pub supported: bool,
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

fn host_path() -> Option<PathBuf> {
    let directory = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let path = directory.join(HOST_FILE);
    path.is_file().then_some(path)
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
        "path": host.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    })
    .to_string()
}

#[cfg(target_os = "windows")]
fn registered_browsers() -> Vec<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    BROWSERS
        .iter()
        .filter(|browser| {
            hkcu.open_subkey(browser.key)
                .and_then(|key| key.get_value::<String, _>(""))
                .is_ok()
        })
        .map(|browser| browser.label.to_string())
        .collect()
}

#[cfg(not(target_os = "windows"))]
fn registered_browsers() -> Vec<String> {
    Vec::new()
}

pub fn status() -> ExtensionHostStatus {
    let host = host_path();
    let manifest = manifest_path();
    ExtensionHostStatus {
        supported: cfg!(target_os = "windows"),
        registered_browsers: registered_browsers(),
        host_path: host.map(|path| path.to_string_lossy().to_string()),
        manifest_path: manifest.map(|path| path.to_string_lossy().to_string()),
        extension_id: EXTENSION_ID.to_string(),
    }
}

#[cfg(target_os = "windows")]
pub fn register() -> Result<ExtensionHostStatus, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let host = host_path().ok_or_else(|| "knowledge_native_host_missing".to_string())?;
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
        let _ = hkcu.delete_subkey(browser.key);
    }
    if let Some(manifest) = manifest_path() {
        let _ = fs::remove_file(manifest);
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
        assert!(value["path"].as_str().unwrap().ends_with(HOST_FILE));
    }

    #[test]
    fn the_bundled_extension_id_is_stable() {
        assert_eq!(EXTENSION_ID.len(), 32);
        assert!(EXTENSION_ID.chars().all(|c| ('a'..='p').contains(&c)));
    }
}
