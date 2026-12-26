// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use reqwest::header::HeaderValue;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveCredentialRequest {
    pub app_id: String,
    pub revision_id: String,
    pub expected_generation: u64,
    pub origin: String,
    pub expected_version: Option<String>,
    pub token: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    pub origin: String,
    pub version: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialSnapshot {
    pub app_id: String,
    pub revision_id: String,
    pub generation: u64,
    pub credentials: Vec<CredentialStatus>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Secret {
    format_version: u32,
    version: String,
    token: String,
}

fn valid_token(token: &str) -> bool {
    let content = token.trim_end_matches('=');
    !content.is_empty()
        && token.len() <= 2048
        && content
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._~+/".contains(&c))
}

fn target(app: &Dir, app_id: &str, revision_id: &str, origin: &str) -> InspectionResult<String> {
    identity(app_id)?;
    let revision = digest(revision_id)?;
    if !super::super::network::valid_origin(origin) {
        return Err("INVALID_PARAMS");
    }
    let origin_hash: String = Sha256::digest(origin.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let metadata = app.dir_metadata().map_err(|_| "CREDENTIALS_UNAVAILABLE")?;
    let created = metadata
        .created()
        .map_err(|_| "CREDENTIALS_UNAVAILABLE")?
        .into_std()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "CREDENTIALS_UNAVAILABLE")?
        .as_nanos();
    let namespace: String =
        Sha256::digest(format!("{}:{}:{created}", metadata.dev(), metadata.ino()).as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
    Ok(format!(
        "TouchAI/Miniapp/v2/{namespace}/{app_id}/{revision}/{origin_hash}"
    ))
}

fn snapshot(app: &Dir, installed: &InstalledApp) -> InspectionResult<CredentialSnapshot> {
    let origins = installed.package.manifest["network"]["origins"].as_array();
    let credentials = origins
        .into_iter()
        .flatten()
        .map(|origin| {
            let origin = origin.as_str().ok_or("INVALID_MANIFEST")?;
            let secret = vault::read(&target(
                app,
                &installed.record.app_id,
                &installed.record.active_revision,
                origin,
            )?)?;
            Ok(CredentialStatus {
                origin: origin.into(),
                version: secret.map(|secret| secret.version),
            })
        })
        .collect::<InspectionResult<Vec<_>>>()?;
    Ok(CredentialSnapshot {
        app_id: installed.record.app_id.clone(),
        revision_id: installed.record.active_revision.clone(),
        generation: installed.record.generation,
        credentials,
    })
}

pub fn list(
    data_root: &Path,
    app_id: &str,
    expected_generation: u64,
) -> InspectionResult<CredentialSnapshot> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, installed) = current(&root, app_id, expected_generation)?;
    snapshot(&app, &installed)
}

pub fn save(
    data_root: &Path,
    request: &SaveCredentialRequest,
) -> InspectionResult<CredentialSnapshot> {
    if request
        .token
        .as_deref()
        .is_some_and(|token| !valid_token(token))
    {
        return Err("INVALID_PARAMS");
    }
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let (app, installed) = current(&root, &request.app_id, request.expected_generation)?;
    if installed.record.active_revision != request.revision_id {
        return Err("STALE_RESULT");
    }
    if installed.record.archived {
        return Err("APP_ARCHIVED");
    }
    if installed.package.manifest["network"]["origins"]
        .as_array()
        .is_none_or(|origins| !origins.iter().any(|origin| origin == &request.origin))
    {
        return Err("NETWORK_DENIED");
    }
    let key = target(&app, &request.app_id, &request.revision_id, &request.origin)?;
    let previous = vault::read(&key)?;
    if previous.as_ref().map(|secret| &secret.version) != request.expected_version.as_ref() {
        return Err("GENERATION_CONFLICT");
    }
    if let Some(token) = &request.token {
        vault::write(
            &key,
            &Secret {
                format_version: 1,
                version: Uuid::new_v4().to_string(),
                token: token.clone(),
            },
        )?;
    } else {
        vault::remove(&key)?;
    }
    snapshot(&app, &installed).map_err(|_| "ACTIVATION_UNCERTAIN")
}

pub(crate) fn authorization(
    data_root: &Path,
    subject: &instances::InstanceRecord,
    origin: &str,
) -> InspectionResult<Option<HeaderValue>> {
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    let key = target(&app, &subject.app_id, &subject.revision_id, origin)?;
    instances::authorize(&app, subject, "network:request")?;
    vault::read(&key)?
        .map(|secret| {
            let mut value = HeaderValue::from_str(&format!("Bearer {}", secret.token))
                .map_err(|_| "CREDENTIALS_UNAVAILABLE")?;
            value.set_sensitive(true);
            Ok(value)
        })
        .transpose()
}

#[cfg(windows)]
mod vault {
    use super::*;
    use windows::{
        core::{HSTRING, PWSTR},
        Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*},
    };

    struct Allocation(*mut CREDENTIALW);
    impl Drop for Allocation {
        fn drop(&mut self) {
            unsafe { CredFree(self.0.cast()) }
        }
    }

    pub(super) fn read(key: &str) -> InspectionResult<Option<Secret>> {
        let mut pointer = std::ptr::null_mut();
        // Credential Manager owns this allocation until CredFree; no borrowed bytes escape.
        match unsafe { CredReadW(&HSTRING::from(key), CRED_TYPE_GENERIC, None, &mut pointer) } {
            Ok(()) => {}
            Err(error) if error.code() == windows::core::HRESULT::from_win32(ERROR_NOT_FOUND.0) => {
                return Ok(None)
            }
            Err(_) => return Err("CREDENTIALS_UNAVAILABLE"),
        }
        if pointer.is_null() {
            return Err("CREDENTIALS_UNAVAILABLE");
        }
        let allocation = Allocation(pointer);
        let credential = unsafe { &*allocation.0 };
        if credential.CredentialBlobSize == 0
            || credential.CredentialBlobSize > CRED_MAX_CREDENTIAL_BLOB_SIZE
            || credential.CredentialBlob.is_null()
        {
            return Err("CREDENTIALS_UNAVAILABLE");
        }
        let bytes = unsafe {
            std::slice::from_raw_parts(
                credential.CredentialBlob,
                credential.CredentialBlobSize as usize,
            )
        };
        let secret: Secret =
            serde_json::from_slice(bytes).map_err(|_| "CREDENTIALS_UNAVAILABLE")?;
        if secret.format_version != 1
            || identity(&secret.version).is_err()
            || !valid_token(&secret.token)
        {
            return Err("CREDENTIALS_UNAVAILABLE");
        }
        Ok(Some(secret))
    }
    pub(super) fn write(key: &str, secret: &Secret) -> InspectionResult<()> {
        let mut bytes = serde_json::to_vec(secret).map_err(|_| "INVALID_PARAMS")?;
        if bytes.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err("INVALID_PARAMS");
        }
        let mut name: Vec<u16> = key.encode_utf16().chain(std::iter::once(0)).collect();
        let mut user: Vec<u16> = "TouchAI".encode_utf16().chain(std::iter::once(0)).collect();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(name.as_mut_ptr()),
            UserName: PWSTR(user.as_mut_ptr()),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // The OS copies the bounded blob synchronously and encrypts it for this user.
        unsafe { CredWriteW(&credential, 0) }.map_err(|_| "CREDENTIALS_UNAVAILABLE")
    }
    pub(super) fn remove(key: &str) -> InspectionResult<()> {
        match unsafe { CredDeleteW(&HSTRING::from(key), CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(()),
            Err(error) if error.code() == windows::core::HRESULT::from_win32(ERROR_NOT_FOUND.0) => {
                Ok(())
            }
            Err(_) => Err("CREDENTIALS_UNAVAILABLE"),
        }
    }
}

#[cfg(not(windows))]
mod vault {
    use super::*;
    pub(super) fn read(_: &str) -> InspectionResult<Option<Secret>> {
        Err("CREDENTIALS_UNAVAILABLE")
    }
    pub(super) fn write(_: &str, _: &Secret) -> InspectionResult<()> {
        Err("CREDENTIALS_UNAVAILABLE")
    }
    pub(super) fn remove(_: &str) -> InspectionResult<()> {
        Err("CREDENTIALS_UNAVAILABLE")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    struct Cleanup(String);
    #[cfg(windows)]
    impl Drop for Cleanup {
        fn drop(&mut self) {
            if vault::remove(&self.0).is_err() {
                eprintln!("Temporary Miniapp test credential cleanup failed");
            }
        }
    }
    #[test]
    fn user_given_a_bearer_token_when_saving_then_rejects_header_injection_and_oversized_values() {
        for invalid in [
            "",
            "Bearer already-prefixed",
            "key\r\nX-Injected: yes",
            "key=tail",
            &"a".repeat(2049),
        ] {
            assert!(!valid_token(invalid));
        }
        assert!(valid_token("AbC-d_ef.+/~09=="));
    }
    #[cfg(windows)]
    #[test]
    fn user_given_an_isolated_os_credential_when_reopening_then_secret_survives_and_cannot_be_read_under_another_revision(
    ) {
        let app = Uuid::new_v4().to_string();
        let directory = tempfile::TempDir::new().unwrap();
        let dir = Dir::open_ambient_dir(directory.path(), cap_std::ambient_authority()).unwrap();
        let key = target(
            &dir,
            &app,
            &format!("sha256:{}", "a".repeat(64)),
            "https://api.example.com",
        )
        .unwrap();
        let _cleanup = Cleanup(key.clone());
        assert!(vault::read(&key).unwrap().is_none());
        let version = Uuid::new_v4().to_string();
        vault::write(
            &key,
            &Secret {
                format_version: 1,
                version: version.clone(),
                token: "fixture-token".into(),
            },
        )
        .unwrap();
        let read = vault::read(&key).unwrap().unwrap();
        assert_eq!(read.version, version);
        assert_eq!(read.token, "fixture-token");
        let other = target(
            &dir,
            &app,
            &format!("sha256:{}", "b".repeat(64)),
            "https://api.example.com",
        )
        .unwrap();
        assert!(vault::read(&other).unwrap().is_none());
        vault::remove(&key).unwrap();
        assert!(vault::read(&key).unwrap().is_none());
    }

    #[cfg(windows)]
    #[test]
    fn user_given_a_saved_api_token_when_requests_or_settings_are_stale_then_native_keeps_the_existing_secret_and_enforces_current_grants(
    ) {
        let root = tempfile::TempDir::new().unwrap();
        let saved = drafts::save_draft(root.path(),&serde_json::from_value(serde_json::json!({
            "manifest":{"manifestVersion":1,"id":"local.secret-test","name":"Secret test","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["network:request"],"network":{"origins":["https://api.example.com"]},
            "contributes":{"entries":[{"id":"main","title":"Secret test","defaultMode":"standalone_tool","modes":{"standalone_tool":{"entry":"index.html","instancePolicy":"reuse"}}}]}},
            "files":{"index.html":"<!doctype html><body>Test</body>"}
        })).unwrap()).unwrap();
        let app =
            drafts::publish_draft(root.path(), &saved.draft_id, &saved.package.digest).unwrap();
        let origin = "https://api.example.com";
        let dir = Dir::open_ambient_dir(
            root.path().join("miniapps").join(&app.record.app_id),
            cap_std::ambient_authority(),
        )
        .unwrap();
        let _cleanup = Cleanup(
            target(
                &dir,
                &app.record.app_id,
                &app.record.active_revision,
                origin,
            )
            .unwrap(),
        );
        let mut change = SaveCredentialRequest {
            app_id: app.record.app_id.clone(),
            revision_id: app.record.active_revision.clone(),
            expected_generation: 1,
            origin: origin.into(),
            expected_version: None,
            token: Some("fixture-token".into()),
        };
        assert!(list(root.path(), &change.app_id, 1).unwrap().credentials[0]
            .version
            .is_none());
        let configured = save(root.path(), &change).unwrap();
        let restored = tempfile::TempDir::new().unwrap();
        fn copy_fixture(from: &Path, to: &Path) {
            std::fs::create_dir_all(to).unwrap();
            for entry in std::fs::read_dir(from).unwrap() {
                let entry = entry.unwrap();
                if entry.file_type().unwrap().is_dir() {
                    copy_fixture(&entry.path(), &to.join(entry.file_name()));
                } else {
                    std::fs::copy(entry.path(), to.join(entry.file_name())).unwrap();
                }
            }
        }
        copy_fixture(
            &root.path().join("miniapps").join(&change.app_id),
            &restored.path().join("miniapps").join(&change.app_id),
        );
        assert!(
            list(restored.path(), &change.app_id, 1)
                .unwrap()
                .credentials[0]
                .version
                .is_none(),
            "copied data must not inherit OS credentials"
        );
        assert_eq!(
            list(root.path(), &change.app_id, 1).unwrap().credentials[0].version,
            configured.credentials[0].version
        );
        assert!(!serde_json::to_string(&configured)
            .unwrap()
            .contains("fixture-token"));
        assert_eq!(
            save(root.path(), &change).unwrap_err(),
            "GENERATION_CONFLICT"
        );
        change.expected_version = configured.credentials[0].version.clone();
        change.token = Some("bad\r\nAuthorization: forged".into());
        assert_eq!(save(root.path(), &change).unwrap_err(), "INVALID_PARAMS");
        change.token = None;
        change.origin = "https://other.example.com".into();
        assert_eq!(save(root.path(), &change).unwrap_err(), "NETWORK_DENIED");
        change.origin = origin.into();
        set_enabled(
            root.path(),
            &EnableRequest {
                app_id: change.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["network:request".into()],
            },
        )
        .unwrap();
        let subject = instances::open_instance(root.path(),&serde_json::from_value(serde_json::json!({"appId":change.app_id,"revisionId":change.revision_id,"entryId":"main","mode":"standalone_tool"})).unwrap()).unwrap();
        let header = authorization(root.path(), &subject, origin)
            .unwrap()
            .unwrap();
        assert_eq!(header.to_str().unwrap(), "Bearer fixture-token");
        assert!(header.is_sensitive());
        assert_eq!(
            save(root.path(), &change).unwrap_err(),
            "GENERATION_CONFLICT"
        );
        set_enabled(
            root.path(),
            &EnableRequest {
                app_id: change.app_id.clone(),
                expected_generation: 2,
                enabled: false,
                permissions: vec![],
            },
        )
        .unwrap();
        assert_eq!(
            authorization(root.path(), &subject, origin).unwrap_err(),
            "APP_DISABLED"
        );
        change.expected_generation = 3;
        assert!(save(root.path(), &change).unwrap().credentials[0]
            .version
            .is_none());
    }
}
