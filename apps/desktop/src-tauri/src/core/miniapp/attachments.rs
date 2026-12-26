// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{
    document::prepare_document,
    files::{
        FileChunk, FileHandle, FileSnapshot, ReadRequest, MAX_FILE_BYTES, MAX_RETAINED_BYTES,
        MAX_VIEW_FILES,
    },
    management::instances::{InstanceRecord, PreparedInstance},
    InspectionResult,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use url::Url;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachedView {
    pub nonce: String,
    pub url: String,
    pub instance: InstanceRecord,
}

struct Attachment {
    owner: String,
    view: AttachedView,
    resources: BTreeMap<String, Arc<[u8]>>,
    bytes: usize,
    origin: String,
    rpc: bool,
    network_origins: Vec<String>,
    selected_files: BTreeMap<String, FileSnapshot>,
    widget_sizes: Vec<super::geometry::WidgetSize>,
    shell: Option<super::widget::WidgetShell>,
}

#[derive(Debug)]
pub struct AssetResponse {
    pub path: String,
    pub body: Arc<[u8]>,
    pub csp: String,
    pub connection_allowlist: String,
}

#[derive(Default)]
struct Registry {
    owners: BTreeMap<String, (Uuid, bool)>,
    entries: BTreeMap<String, Attachment>,
    network_limits: BTreeMap<String, (std::time::Instant, u32)>,
}

#[derive(Default)]
pub struct AttachmentRegistry(Mutex<Registry>);

impl AttachmentRegistry {
    pub fn begin_owner(&self, owner: &str) -> InspectionResult<Uuid> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        if registry.owners.contains_key(owner) {
            return Err("MINIAPP_BUSY");
        }
        let epoch = Uuid::new_v4();
        registry.owners.insert(owner.into(), (epoch, false));
        Ok(epoch)
    }

    pub fn ready_owner(&self, owner: &str, epoch: Uuid) -> InspectionResult<()> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let state = registry
            .owners
            .get_mut(owner)
            .filter(|(value, _)| *value == epoch)
            .ok_or("INSTANCE_CLOSED")?;
        state.1 = true;
        Ok(())
    }

    pub fn owner_epoch(&self, owner: &str) -> InspectionResult<Uuid> {
        self.0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .owners
            .get(owner)
            .filter(|(_, ready)| *ready)
            .map(|(epoch, _)| *epoch)
            .ok_or("INSTANCE_CLOSED")
    }

    #[cfg(test)]
    fn attach(
        &self,
        owner: &str,
        instance: InstanceRecord,
        package: PreparedInstance,
        theme: Value,
    ) -> InspectionResult<AttachedView> {
        let epoch = match self.owner_epoch(owner) {
            Ok(epoch) => epoch,
            Err(_) => {
                let epoch = self.begin_owner(owner)?;
                self.ready_owner(owner, epoch)?;
                epoch
            }
        };
        self.attach_owned(owner, epoch, instance, package, theme)
    }

    pub fn attach_owned(
        &self,
        owner: &str,
        epoch: Uuid,
        instance: InstanceRecord,
        package: PreparedInstance,
        theme: Value,
    ) -> InspectionResult<AttachedView> {
        self.attach_document(owner, epoch, instance, package, theme, true)
    }

    pub fn attach_preview_owned(
        &self,
        owner: &str,
        epoch: Uuid,
        instance: InstanceRecord,
        package: PreparedInstance,
        theme: Value,
    ) -> InspectionResult<AttachedView> {
        self.attach_document(owner, epoch, instance, package, theme, false)
    }

    fn attach_document(
        &self,
        owner: &str,
        epoch: Uuid,
        instance: InstanceRecord,
        package: PreparedInstance,
        theme: Value,
        rpc: bool,
    ) -> InspectionResult<AttachedView> {
        super::theme::validate_runtime_theme(&theme)?;
        let nonce = Uuid::new_v4().to_string();
        // Remote HTTPS is intentional: registering a Tauri protocol would make it a local IPC origin.
        let origin = format!("https://miniapp-{nonce}.invalid");
        let mut url = Url::parse(&format!("{origin}/")).map_err(|_| "INVALID_PARAMS")?;
        {
            let mut segments = url.path_segments_mut().map_err(|_| "INVALID_PARAMS")?;
            segments.clear();
            for segment in package.entry.split('/') {
                segments.push(segment);
            }
        }
        if package.input_files.len() > MAX_VIEW_FILES
            || package
                .input_files
                .iter()
                .any(|file| file.bytes.len() > MAX_FILE_BYTES)
            || (!rpc && !package.input_files.is_empty())
            || package.input_files.len()
                != instance.input.as_ref().map_or(0, |input| input.files.len())
        {
            return Err("FILE_LIMIT");
        }
        let mut input = instance.input.clone();
        let mut selected_files = BTreeMap::new();
        if let Some(input) = &mut input {
            for (value, file) in input.files.iter_mut().zip(package.input_files) {
                let handle = Uuid::new_v4().to_string();
                *value = json!({"id":value["id"],"kind":value["kind"],"handle":handle,"name":file.name,"size":file.bytes.len()});
                selected_files.insert(handle, file);
            }
        }
        let configuration = json!({"nonce":nonce,"parameters":instance.parameters,"input":input,"mode":instance.mode,"fixedKeys":instance.fixed_bindings.as_object().map(|value|value.keys().collect::<Vec<_>>()).unwrap_or_default(),"bindTheme":true,"rpc":rpc,"theme":theme,
        "aliases":{
            "--touchai-color-surface":"--touchai-color-surface-raised","--touchai-color-text":"--touchai-color-text-primary",
            "--touchai-color-text-muted":"--touchai-color-text-secondary","--touchai-color-border":"--touchai-color-border-subtle",
            "--touchai-color-accent":"--touchai-color-primary","--touchai-color-focus":"--touchai-color-focus",
            "--touchai-font-sans":"--touchai-font-sans","--touchai-font-mono":"--touchai-font-mono",
            "--touchai-radius-control":"--touchai-radius-control","--touchai-radius-card":"--touchai-radius-card"
        }});
        let mut resources = BTreeMap::new();
        for (path, bytes) in package.resources {
            let suffix = path.to_ascii_lowercase();
            let bytes = if suffix.ends_with(".html") || suffix.ends_with(".htm") {
                prepare_document(
                    std::str::from_utf8(&bytes).map_err(|_| "INVALID_DOCUMENT")?,
                    &configuration,
                )?
                .into_bytes()
            } else {
                bytes
            };
            let mut asset = Url::parse(&format!("{origin}/")).map_err(|_| "INVALID_PARAMS")?;
            {
                let mut segments = asset.path_segments_mut().map_err(|_| "INVALID_PARAMS")?;
                segments.clear();
                for segment in path.split('/') {
                    segments.push(segment);
                }
            }
            resources.insert(asset.path().to_owned(), Arc::<[u8]>::from(bytes));
        }
        if !resources.contains_key(url.path()) {
            return Err("INVALID_DOCUMENT");
        }
        let bytes = resources.values().map(|value| value.len()).sum::<usize>();
        let view = AttachedView {
            nonce: nonce.clone(),
            url: url.to_string(),
            instance,
        };
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        if registry.owners.get(owner) != Some(&(epoch, true)) {
            return Err("INSTANCE_CLOSED");
        }
        let entries = &mut registry.entries;
        if entries
            .values()
            .flat_map(|entry| entry.selected_files.values())
            .chain(selected_files.values())
            .map(|file| file.bytes.len())
            .sum::<usize>()
            > MAX_RETAINED_BYTES
        {
            return Err("FILE_LIMIT");
        }
        if entries.len() >= 8
            || entries
                .values()
                .map(|entry| entry.bytes)
                .sum::<usize>()
                .saturating_add(bytes)
                > 64 * 1024 * 1024
        {
            return Err("RUNTIME_LIMIT");
        }
        entries.insert(
            nonce,
            Attachment {
                owner: owner.into(),
                view: view.clone(),
                resources,
                bytes,
                origin,
                rpc,
                network_origins: package.network_origins,
                selected_files,
                widget_sizes: package.widget_sizes,
                shell: None,
            },
        );
        Ok(view)
    }

    pub fn asset(&self, owner: &str, uri: &str) -> InspectionResult<AssetResponse> {
        let url = Url::parse(uri).map_err(|_| "INVALID_PARAMS")?;
        let nonce = url
            .host_str()
            .and_then(|host| host.strip_prefix("miniapp-"))
            .and_then(|host| host.strip_suffix(".invalid"))
            .ok_or("INVALID_PARAMS")?;
        let registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entries = &registry.entries;
        if nonce.starts_with("shell-") {
            let entry = entries
                .values()
                .find(|entry| entry.shell.as_ref().is_some_and(|shell| shell.url == uri))
                .ok_or("INSTANCE_CLOSED")?;
            if entry.owner != owner {
                return Err("MINIAPP_CALLER_DENIED");
            }
            return entry
                .shell
                .as_ref()
                .map(|shell| shell.asset())
                .ok_or("INSTANCE_CLOSED");
        }
        let entry = entries.get(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if url.scheme() != "https"
            || url.port().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("INVALID_PARAMS");
        }
        let body = entry
            .resources
            .get(url.path())
            .ok_or("RESOURCE_UNAVAILABLE")?
            .clone();
        let origin = &entry.origin;
        Ok(AssetResponse{path:url.path().into(),body,
            csp:format!("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' {origin}; style-src 'unsafe-inline' {origin}; img-src data: blob: {origin}; font-src data: {origin}; media-src blob: {origin}; connect-src {origin}; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"),
            connection_allowlist:format!("(\"{origin}/*\");webrtc=block;redirects=block")})
    }

    pub fn subject(&self, owner: &str, nonce: &str) -> InspectionResult<InstanceRecord> {
        let registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entries = &registry.entries;
        let entry = entries.get(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if !entry.rpc {
            return Err("PERMISSION_DENIED");
        }
        Ok(entry.view.instance.clone())
    }

    pub fn begin_network(
        &self,
        owner: &str,
        nonce: &str,
    ) -> InspectionResult<(InstanceRecord, Vec<String>)> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entry = registry.entries.get(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if !entry.rpc || entry.network_origins.is_empty() {
            return Err("PERMISSION_DENIED");
        }
        let subject = entry.view.instance.clone();
        let origins = entry.network_origins.clone();
        Self::admit_network(&mut registry, &subject.app_id)?;
        Ok((subject, origins))
    }

    pub fn admit_background_network(&self, app_id: &str) -> InspectionResult<()> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        Self::admit_network(&mut registry, app_id)
    }

    fn admit_network(registry: &mut Registry, app_id: &str) -> InspectionResult<()> {
        let now = std::time::Instant::now();
        registry.network_limits.retain(|_, (start, _)| {
            now.duration_since(*start) < std::time::Duration::from_secs(60)
        });
        if registry.network_limits.len() >= 64 && !registry.network_limits.contains_key(app_id) {
            return Err("NETWORK_RATE_LIMIT");
        }
        let (_, count) = registry
            .network_limits
            .entry(app_id.to_owned())
            .or_insert((now, 0));
        if *count >= 30 {
            return Err("NETWORK_RATE_LIMIT");
        }
        *count += 1;
        Ok(())
    }

    pub fn source_subject(
        &self,
        owner: &str,
        source: &str,
        nonce: &str,
    ) -> InspectionResult<InstanceRecord> {
        let url = Url::parse(source).map_err(|_| "INVALID_PARAMS")?;
        if url.host_str() != Some(format!("miniapp-{nonce}.invalid").as_str()) {
            return Err("MINIAPP_CALLER_DENIED");
        }
        self.asset(owner, source)?;
        self.subject(owner, nonce)
    }

    pub fn retain_selected_files(
        &self,
        owner: &str,
        nonce: &str,
        files: Vec<FileSnapshot>,
    ) -> InspectionResult<Vec<FileHandle>> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let retained: usize = registry
            .entries
            .values()
            .flat_map(|entry| entry.selected_files.values())
            .map(|file| file.bytes.len())
            .sum();
        let entry = registry.entries.get_mut(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if !entry.rpc {
            return Err("PERMISSION_DENIED");
        }
        if files.len() > MAX_VIEW_FILES
            || entry.selected_files.len() + files.len() > MAX_VIEW_FILES
            || files.iter().any(|file| file.bytes.len() > MAX_FILE_BYTES)
            || retained.saturating_add(files.iter().map(|file| file.bytes.len()).sum::<usize>())
                > MAX_RETAINED_BYTES
        {
            return Err("FILE_LIMIT");
        }
        let mut handles = Vec::new();
        for file in files {
            let handle = Uuid::new_v4().to_string();
            handles.push(FileHandle {
                handle: handle.clone(),
                name: file.name.clone(),
                size: file.bytes.len(),
            });
            entry.selected_files.insert(handle, file);
        }
        Ok(handles)
    }

    pub fn read_selected_file(
        &self,
        owner: &str,
        nonce: &str,
        request: &ReadRequest,
    ) -> InspectionResult<FileChunk> {
        let registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entry = registry.entries.get(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if !entry.rpc {
            return Err("PERMISSION_DENIED");
        }
        entry
            .selected_files
            .get(&request.handle)
            .ok_or("FILE_UNAVAILABLE")?
            .read(request)
    }

    pub fn release_selected_file(
        &self,
        owner: &str,
        nonce: &str,
        handle: &str,
    ) -> InspectionResult<()> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entry = registry.entries.get_mut(nonce).ok_or("INSTANCE_CLOSED")?;
        if entry.owner != owner {
            return Err("MINIAPP_CALLER_DENIED");
        }
        if !entry.rpc {
            return Err("PERMISSION_DENIED");
        }
        entry
            .selected_files
            .remove(handle)
            .ok_or("FILE_UNAVAILABLE")?;
        Ok(())
    }

    pub fn release(&self, owner: &str, nonce: &str) -> InspectionResult<()> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entries = &mut registry.entries;
        if let Some(entry) = entries.get(nonce) {
            if entry.owner != owner {
                return Err("MINIAPP_CALLER_DENIED");
            }
        }
        entries.remove(nonce);
        Ok(())
    }

    pub fn release_owner(&self, owner: &str) -> InspectionResult<()> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        registry.owners.remove(owner);
        registry.entries.retain(|_, entry| entry.owner != owner);
        Ok(())
    }

    pub fn revoke_app(&self, app_id: &str) -> InspectionResult<()> {
        self.0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .entries
            .retain(|_, entry| entry.view.instance.app_id != app_id);
        Ok(())
    }
    pub fn revoke_instance(
        &self,
        app_id: &str,
        instance_id: &str,
    ) -> InspectionResult<Vec<String>> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let owners = registry
            .entries
            .values()
            .filter(|entry| {
                entry.view.instance.app_id == app_id
                    && entry.view.instance.instance_id == instance_id
            })
            .map(|entry| entry.owner.clone())
            .collect::<std::collections::BTreeSet<_>>();
        registry.entries.retain(|_, entry| {
            entry.view.instance.app_id != app_id || entry.view.instance.instance_id != instance_id
        });
        Ok(owners.into_iter().collect())
    }
    pub fn instance_running(&self, app_id: &str, instance_id: &str) -> InspectionResult<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .entries
            .values()
            .any(|entry| {
                entry.view.instance.app_id == app_id
                    && entry.view.instance.instance_id == instance_id
            }))
    }
    pub fn owners_for_app(&self, app_id: &str) -> InspectionResult<Vec<String>> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .entries
            .values()
            .filter(|entry| entry.view.instance.app_id == app_id)
            .map(|entry| entry.owner.clone())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect())
    }
    pub fn window_theme_targets(&self) -> InspectionResult<Vec<(String, String)>> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .entries
            .values()
            .filter(|entry| entry.owner == format!("miniapp-{}", entry.view.instance.instance_id))
            .map(|entry| (entry.owner.clone(), entry.view.nonce.clone()))
            .collect())
    }

    pub fn configuration_targets(&self, app_id: &str) -> InspectionResult<Vec<(String, String)>> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "RUNTIME_UNAVAILABLE")?
            .entries
            .values()
            .filter(|entry| entry.rpc && entry.view.instance.app_id == app_id)
            .map(|entry| (entry.owner.clone(), entry.view.nonce.clone()))
            .collect())
    }

    pub fn window_subject(
        &self,
        owner: &str,
    ) -> InspectionResult<(InstanceRecord, Vec<super::geometry::WidgetSize>)> {
        let registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entry = registry
            .entries
            .values()
            .find(|entry| {
                entry.owner == owner
                    && entry.owner == format!("miniapp-{}", entry.view.instance.instance_id)
                    && entry.rpc
            })
            .ok_or("INSTANCE_CLOSED")?;
        Ok((entry.view.instance.clone(), entry.widget_sizes.clone()))
    }

    pub fn attach_widget_shell(
        &self,
        owner: &str,
        title: &str,
        locale: &str,
        theme: Value,
    ) -> InspectionResult<super::widget::WidgetShell> {
        let mut registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let used = registry
            .entries
            .values()
            .map(|entry| entry.bytes)
            .sum::<usize>();
        let entry = registry
            .entries
            .values_mut()
            .find(|entry| {
                entry.owner == owner
                    && entry.owner == format!("miniapp-{}", entry.view.instance.instance_id)
                    && entry.rpc
            })
            .ok_or("INSTANCE_CLOSED")?;
        if entry.view.instance.mode != "desktop_widget" {
            return Err("MODE_UNSUPPORTED");
        }
        if entry.shell.is_some() {
            return Err("MINIAPP_BUSY");
        }
        let shell = super::widget::WidgetShell::new(
            title,
            locale,
            theme,
            &entry.view.url,
            &entry.view.nonce,
        )?;
        if used.saturating_add(shell.body.len()) > 64 * 1024 * 1024 {
            return Err("RUNTIME_LIMIT");
        }
        entry.bytes += shell.body.len();
        entry.shell = Some(shell.clone());
        Ok(shell)
    }

    pub fn widget_subject(
        &self,
        owner: &str,
        source: &str,
        nonce: &str,
    ) -> InspectionResult<InstanceRecord> {
        let registry = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        let entry = registry
            .entries
            .values()
            .find(|entry| entry.owner == owner && entry.shell.is_some())
            .ok_or("INSTANCE_CLOSED")?;
        if !entry
            .shell
            .as_ref()
            .is_some_and(|shell| shell.url == source && shell.nonce == nonce)
        {
            return Err("MINIAPP_CALLER_DENIED");
        }
        Ok(entry.view.instance.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::super::management::instances::{InstanceRecord, PreparedInstance};
    use super::*;
    use serde_json::json;

    #[test]
    fn user_given_a_widget_when_opening_host_controls_then_only_its_current_shell_has_window_authority(
    ) {
        let registry = AttachmentRegistry::default();
        let mut record = subject();
        record.mode = "desktop_widget".into();
        let owner = format!("miniapp-{}", record.instance_id);
        let view = registry
            .attach(&owner, record, package(), json!({}))
            .unwrap();
        let shell = registry
            .attach_widget_shell(&owner, "Test", "zh-CN", json!({}))
            .unwrap();
        assert_ne!(shell.nonce, view.nonce);
        assert_ne!(
            Url::parse(&shell.url).unwrap().origin(),
            Url::parse(&view.url).unwrap().origin()
        );
        let asset = registry.asset(&owner, &shell.url).unwrap();
        assert!(asset.csp.contains("sandbox allow-scripts;"));
        assert!(asset.csp.contains("connect-src 'none'"));
        assert!(!asset.csp.contains("allow-same-origin"));
        assert!(registry
            .asset(&owner, &view.url)
            .unwrap()
            .csp
            .contains("frame-src 'none'"));
        assert_eq!(
            registry
                .widget_subject(&owner, &shell.url, &shell.nonce)
                .unwrap(),
            view.instance
        );
        for (source, nonce) in [(&view.url, &shell.nonce), (&shell.url, &view.nonce)] {
            assert_eq!(
                registry.widget_subject(&owner, source, nonce).unwrap_err(),
                "MINIAPP_CALLER_DENIED"
            );
        }
        assert_eq!(
            registry
                .widget_subject("main", &shell.url, &shell.nonce)
                .unwrap_err(),
            "INSTANCE_CLOSED"
        );
        assert_eq!(
            registry
                .source_subject(&owner, &shell.url, &view.nonce)
                .unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        registry.release_owner(&owner).unwrap();
        assert!(registry.asset(&owner, &shell.url).is_err());
        assert!(registry
            .widget_subject(&owner, &shell.url, &shell.nonce)
            .is_err());
    }

    #[test]
    fn user_given_a_tool_or_embedded_widget_when_requesting_host_controls_then_no_shell_is_created()
    {
        let registry = AttachmentRegistry::default();
        let record = subject();
        let owner = format!("miniapp-{}", record.instance_id);
        registry
            .attach(&owner, record, package(), json!({}))
            .unwrap();
        assert_eq!(
            registry
                .attach_widget_shell(&owner, "Test", "en-US", json!({}))
                .unwrap_err(),
            "MODE_UNSUPPORTED"
        );
        let mut record = subject();
        record.mode = "desktop_widget".into();
        registry
            .attach("main", record, package(), json!({}))
            .unwrap();
        assert!(registry
            .attach_widget_shell("main", "Test", "en-US", json!({}))
            .is_err());
    }

    #[test]
    fn user_given_background_and_open_views_when_the_app_exhausts_its_request_budget_then_both_share_the_same_limit(
    ) {
        let registry = AttachmentRegistry::default();
        let mut package = package();
        package.network_origins = vec!["https://api.example.com".into()];
        let view = registry
            .attach("main", subject(), package, json!({}))
            .unwrap();
        for _ in 0..29 {
            registry
                .admit_background_network(&view.instance.app_id)
                .unwrap();
        }
        registry.begin_network("main", &view.nonce).unwrap();
        assert_eq!(
            registry.admit_background_network(&view.instance.app_id),
            Err("NETWORK_RATE_LIMIT")
        );
        assert_eq!(
            registry.begin_network("main", &view.nonce).unwrap_err(),
            "NETWORK_RATE_LIMIT"
        );
        registry.release_owner("main").unwrap();
        assert_eq!(
            registry.admit_background_network(&view.instance.app_id),
            Err("NETWORK_RATE_LIMIT")
        );
    }

    #[test]
    fn user_given_selected_files_when_another_document_uses_a_handle_then_only_the_original_document_can_read_until_release(
    ) {
        let registry = AttachmentRegistry::default();
        let first = registry
            .attach("main", subject(), package(), json!({}))
            .unwrap();
        let second = registry
            .attach("main", subject(), package(), json!({}))
            .unwrap();
        let selected = registry
            .retain_selected_files(
                "main",
                &first.nonce,
                vec![FileSnapshot {
                    name: "report.txt".into(),
                    bytes: Arc::from(&b"abc"[..]),
                }],
            )
            .unwrap();
        let request = ReadRequest {
            handle: selected[0].handle.clone(),
            offset: 0,
            limit: 3,
        };
        assert_eq!(
            registry
                .read_selected_file("main", &first.nonce, &request)
                .unwrap()
                .data,
            "YWJj"
        );
        assert_eq!(
            registry
                .read_selected_file("main", &second.nonce, &request)
                .unwrap_err(),
            "FILE_UNAVAILABLE"
        );
        assert_eq!(
            registry
                .read_selected_file("settings", &first.nonce, &request)
                .unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        registry
            .release_selected_file("main", &first.nonce, &request.handle)
            .unwrap();
        assert_eq!(
            registry
                .read_selected_file("main", &first.nonce, &request)
                .unwrap_err(),
            "FILE_UNAVAILABLE"
        );
        registry.release_owner("main").unwrap();
        assert_eq!(
            registry
                .read_selected_file("main", &first.nonce, &request)
                .unwrap_err(),
            "INSTANCE_CLOSED"
        );
    }

    #[test]
    fn user_given_full_file_capacity_when_a_view_closes_then_the_other_view_can_select_files_without_partial_admission(
    ) {
        let registry = AttachmentRegistry::default();
        let first = registry
            .attach("main", subject(), package(), json!({}))
            .unwrap();
        let second = registry
            .attach("main", subject(), package(), json!({}))
            .unwrap();
        let make_file = || FileSnapshot {
            name: "report.txt".into(),
            bytes: vec![0; MAX_FILE_BYTES].into(),
        };
        let selected = registry
            .retain_selected_files("main", &first.nonce, (0..8).map(|_| make_file()).collect())
            .unwrap();
        assert_eq!(
            registry
                .retain_selected_files("main", &second.nonce, vec![make_file()])
                .unwrap_err(),
            "FILE_LIMIT"
        );
        let request = ReadRequest {
            handle: selected[0].handle.clone(),
            offset: 0,
            limit: 1,
        };
        assert_eq!(
            registry
                .read_selected_file("main", &first.nonce, &request)
                .unwrap()
                .size,
            MAX_FILE_BYTES
        );
        registry.release("main", &first.nonce).unwrap();
        assert_eq!(
            registry
                .retain_selected_files("main", &second.nonce, vec![make_file()])
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            registry
                .retain_selected_files(
                    "main",
                    &second.nonce,
                    (0..8)
                        .map(|_| FileSnapshot {
                            name: "empty".into(),
                            bytes: Arc::from(&b""[..])
                        })
                        .collect()
                )
                .unwrap_err(),
            "FILE_LIMIT"
        );
        assert_eq!(
            registry
                .retain_selected_files(
                    "main",
                    &second.nonce,
                    (0..7)
                        .map(|_| FileSnapshot {
                            name: "empty".into(),
                            bytes: Arc::from(&b""[..])
                        })
                        .collect()
                )
                .unwrap()
                .len(),
            7
        );
    }

    #[test]
    fn user_given_a_network_enabled_package_when_opening_multiple_views_then_requests_share_the_app_budget_and_keep_exact_origin_policy(
    ) {
        let registry = AttachmentRegistry::default();
        let record = subject();
        let mut first = package();
        first.network_origins = vec!["https://api.example.com".into()];
        let one = registry
            .attach("main", record.clone(), first, json!({}))
            .unwrap();
        let mut second = package();
        second.network_origins = vec!["https://other.example.com".into()];
        let two = registry.attach("main", record, second, json!({})).unwrap();
        for _ in 0..30 {
            let (subject, origins) = registry.begin_network("main", &one.nonce).unwrap();
            assert_eq!(subject, one.instance);
            assert_eq!(origins, vec!["https://api.example.com"]);
        }
        assert_eq!(
            registry.begin_network("main", &two.nonce).unwrap_err(),
            "NETWORK_RATE_LIMIT"
        );
        assert_eq!(
            registry.begin_network("settings", &one.nonce).unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        registry.revoke_app(&one.instance.app_id).unwrap();
        assert_eq!(
            registry.begin_network("main", &one.nonce).unwrap_err(),
            "INSTANCE_CLOSED"
        );
    }

    fn subject() -> InstanceRecord {
        serde_json::from_value(json!({"formatVersion":1,"generation":1,
            "instanceId":uuid::Uuid::new_v4().to_string(),"appId":uuid::Uuid::new_v4().to_string(),
            "revisionId":format!("sha256:{}","a".repeat(64)),"entryId":"main","mode":"standalone_tool",
            "parameters":{"currency":"CNY"},"fixedBindings":{},"conversationId":null,"invocationId":null,"schemaVersion":1,"restore":false
        })).unwrap()
    }

    fn package() -> PreparedInstance {
        PreparedInstance {
            input_files: Vec::new(),
            entry: "nested/index.html".into(),
            network_origins: Vec::new(),
            widget_sizes: Vec::new(),
            display_name: "Test".into(),
            resources: [
                (
                    "nested/index.html".into(),
                    b"<!doctype html><html><head></head><body>Hello</body></html>".to_vec(),
                ),
                ("nested/dep.js".into(), b"export const value=42".to_vec()),
            ]
            .into(),
        }
    }

    #[test]
    fn user_given_a_closed_owner_when_preparation_finishes_late_then_a_reopened_window_gets_no_old_view(
    ) {
        let registry = AttachmentRegistry::default();
        let epoch = registry.begin_owner("settings").unwrap();
        registry.ready_owner("settings", epoch).unwrap();
        registry.release_owner("settings").unwrap();
        let replacement = registry.begin_owner("settings").unwrap();
        registry.ready_owner("settings", replacement).unwrap();
        assert_eq!(
            registry
                .attach_owned("settings", epoch, subject(), package(), json!({}))
                .unwrap_err(),
            "INSTANCE_CLOSED"
        );
        assert!(registry
            .attach_owned("settings", replacement, subject(), package(), json!({}))
            .is_ok());
    }

    #[test]
    fn user_given_two_view_owners_when_requesting_another_attachment_then_no_assets_or_subject_escape(
    ) {
        let registry = AttachmentRegistry::default();
        let view = registry
            .attach("settings", subject(), package(), json!({}))
            .unwrap();
        assert_eq!(
            registry.asset("main", &view.url).unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        assert_eq!(
            registry.subject("main", &view.nonce).unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        let resource = registry.asset("settings", &view.url).unwrap();
        assert!(String::from_utf8_lossy(&resource.body).contains("data-miniapp-bootstrap"));
        assert!(resource.csp.contains("sandbox allow-scripts;"));
        assert!(resource.connection_allowlist.contains("webrtc=block"));
        let sibling = view.url.replace("index.html", "dep.js");
        assert_eq!(
            &*registry.asset("settings", &sibling).unwrap().body,
            b"export const value=42"
        );
    }

    #[test]
    fn user_given_an_attached_app_when_revoked_then_all_existing_handles_lose_access() {
        let registry = AttachmentRegistry::default();
        let record = subject();
        let id = record.app_id.clone();
        let view = registry
            .attach("settings", record, package(), json!({}))
            .unwrap();
        registry.revoke_app(&id).unwrap();
        registry.revoke_app(&id).unwrap();
        assert_eq!(
            registry.asset("settings", &view.url).unwrap_err(),
            "INSTANCE_CLOSED"
        );
        assert_eq!(
            registry.subject("settings", &view.nonce).unwrap_err(),
            "INSTANCE_CLOSED"
        );
    }

    #[test]
    fn user_given_two_instances_of_one_app_when_pausing_one_then_the_other_retains_its_assets_and_storage_authority(
    ) {
        let registry = AttachmentRegistry::default();
        let first = subject();
        let mut second = first.clone();
        second.instance_id = Uuid::new_v4().to_string();
        let one = registry
            .attach("main", first, package(), json!({}))
            .unwrap();
        let two = registry
            .attach("main", second, package(), json!({}))
            .unwrap();
        assert_eq!(
            registry
                .revoke_instance(&one.instance.app_id, &one.instance.instance_id)
                .unwrap(),
            vec!["main"]
        );
        assert_eq!(
            registry.asset("main", &one.url).unwrap_err(),
            "INSTANCE_CLOSED"
        );
        assert_eq!(
            registry.subject("main", &one.nonce).unwrap_err(),
            "INSTANCE_CLOSED"
        );
        assert!(!registry
            .instance_running(&one.instance.app_id, &one.instance.instance_id)
            .unwrap());
        assert!(registry.asset("main", &two.url).is_ok());
        assert_eq!(registry.subject("main", &two.nonce).unwrap(), two.instance);
        assert!(registry
            .instance_running(&two.instance.app_id, &two.instance.instance_id)
            .unwrap());
    }

    #[test]
    fn user_given_window_and_embedded_views_when_theme_changes_then_only_current_independent_documents_receive_native_messages(
    ) {
        let registry = AttachmentRegistry::default();
        let record = subject();
        let label = format!("miniapp-{}", record.instance_id);
        let window = registry
            .attach(&label, record, package(), json!({}))
            .unwrap();
        registry
            .attach("main", subject(), package(), json!({}))
            .unwrap();
        assert_eq!(
            registry.window_theme_targets().unwrap(),
            vec![(label.clone(), window.nonce.clone())]
        );
        registry.release_owner(&label).unwrap();
        assert!(registry.window_theme_targets().unwrap().is_empty());
    }

    #[test]
    fn user_given_the_active_view_limit_when_opening_more_then_existing_views_remain_usable() {
        let registry = AttachmentRegistry::default();
        let first = registry
            .attach("settings", subject(), package(), json!({}))
            .unwrap();
        for _ in 1..8 {
            registry
                .attach("settings", subject(), package(), json!({}))
                .unwrap();
        }
        assert_eq!(
            registry
                .attach("settings", subject(), package(), json!({}))
                .unwrap_err(),
            "RUNTIME_LIMIT"
        );
        assert!(registry.asset("settings", &first.url).is_ok());
        registry.release("settings", &first.nonce).unwrap();
        assert!(registry
            .attach("settings", subject(), package(), json!({}))
            .is_ok());
    }

    #[test]
    fn user_given_two_guests_in_one_owner_when_forging_a_nonce_then_source_identity_is_enforced() {
        let registry = AttachmentRegistry::default();
        let first = registry
            .attach("settings", subject(), package(), json!({}))
            .unwrap();
        let second = registry
            .attach("settings", subject(), package(), json!({}))
            .unwrap();
        assert_eq!(
            registry
                .source_subject("settings", &first.url, &second.nonce)
                .unwrap_err(),
            "MINIAPP_CALLER_DENIED"
        );
        assert_eq!(
            registry
                .source_subject("settings", &first.url, &first.nonce)
                .unwrap(),
            first.instance
        );
        registry.release_owner("settings").unwrap();
        assert_eq!(
            registry
                .source_subject("settings", &first.url, &first.nonce)
                .unwrap_err(),
            "INSTANCE_CLOSED"
        );
    }

    #[test]
    fn user_given_preview_code_when_requesting_production_storage_then_the_draft_has_no_subject_authority(
    ) {
        let registry = AttachmentRegistry::default();
        let epoch = registry.begin_owner("settings").unwrap();
        registry.ready_owner("settings", epoch).unwrap();
        let view = registry
            .attach_preview_owned("settings", epoch, subject(), package(), json!({}))
            .unwrap();
        assert!(registry.asset("settings", &view.url).is_ok());
        assert_eq!(
            registry.subject("settings", &view.nonce).unwrap_err(),
            "PERMISSION_DENIED"
        );
    }
}
