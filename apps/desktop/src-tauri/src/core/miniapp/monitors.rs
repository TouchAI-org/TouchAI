// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::super::{monitor_protocol::MonitorDefinition, network::HttpResponse};
use super::instances::{self, InstanceRecord};
use super::*;

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reading {
    pub data: Value,
    pub fetched_at: u64,
    pub source_date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonitorRecord {
    pub format_version: u32,
    pub generation: u64,
    pub enabled: bool,
    pub last_success: Option<Reading>,
    pub last_attempt: Option<u64>,
    pub last_error: Option<String>,
    pub failures: u32,
    pub alert_active: bool,
}

impl Default for MonitorRecord {
    fn default() -> Self {
        Self {
            format_version: 1,
            generation: 0,
            enabled: false,
            last_success: None,
            last_attempt: None,
            last_error: None,
            failures: 0,
            alert_active: false,
        }
    }
}

pub struct PreparedMonitor {
    pub definition: MonitorDefinition,
    pub origins: Vec<String>,
    pub record: MonitorRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorSummary {
    pub record: MonitorRecord,
    pub interval_seconds: u32,
    pub running: bool,
}

#[derive(Default)]
pub struct MonitorCandidates {
    pub instances: Vec<InstanceRecord>,
    pub diagnostics: Vec<PackageDiagnostic>,
    pub truncated: bool,
}

/// Discovery reads metadata only. Each admitted worker verifies its retained package once.
pub fn candidates(data: &Path) -> InspectionResult<MonitorCandidates> {
    let mut result = MonitorCandidates::default();
    let data = match Dir::open_ambient_dir(data, cap_std::ambient_authority()) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(result),
        Err(_) => return Err("MINIAPP_IO"),
    };
    if missing(&data, "miniapps")? {
        return Ok(result);
    }
    let root = open_directory(&data, "miniapps")?;
    let _lock = lock(&root)?;
    let mut scan = budget();
    let (apps, truncated) = children(&root, MAX_DIRECTORY_ENTRIES + 1, &mut scan)?;
    result.truncated = truncated;
    'apps: for name in apps {
        if result.diagnostics.len() >= 64 || scan.check().is_err() {
            result.truncated = true;
            break;
        }
        let Some(id) = name.to_str().filter(|id| identity(id).is_ok()) else {
            continue;
        };
        let found = (|| {
            let app = open_directory(&root, id)?;
            if !super::read_record(&app, id)?.enabled || missing(&app, "instances")? {
                return Ok(None);
            }
            let (names, truncated) = children(&open_directory(&app, "instances")?, 64, &mut scan)?;
            result.truncated |= truncated;
            Ok(Some((app, names)))
        })();
        match found {
            Ok(Some((app, names))) => {
                for name in names {
                    if scan.check().is_err() || result.diagnostics.len() >= 64 {
                        result.truncated = true;
                        break 'apps;
                    }
                    let selected = (|| {
                        let subject = instances::read_instance(
                            &app,
                            id,
                            name.to_str().ok_or("INVALID_RECORD")?,
                        )?;
                        if !read_record(&app, &subject)?.enabled {
                            return Ok(None);
                        }
                        match authorize(&app, &subject) {
                            Ok(()) => Ok(Some(subject)),
                            Err("INSTANCE_PAUSED" | "PERMISSION_DENIED" | "APP_DISABLED") => {
                                Ok(None)
                            }
                            Err(code) => Err(code),
                        }
                    })();
                    match selected {
                        Ok(Some(subject)) => {
                            if result.instances.len() >= 16 {
                                result.truncated = true;
                                break 'apps;
                            }
                            result.instances.push(subject);
                        }
                        Ok(None) => {}
                        Err(code) => result.diagnostics.push(PackageDiagnostic {
                            package_path: format!("{id}/instances/{}", name.to_string_lossy()),
                            code,
                        }),
                    }
                }
            }
            Ok(None) => {}
            Err(code) => result.diagnostics.push(PackageDiagnostic {
                package_path: id.into(),
                code,
            }),
        }
    }
    Ok(result)
}

pub fn describe(data: &Path, list: &mut instances::InstanceList) -> InspectionResult<()> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    let mut manifests = BTreeMap::new();
    let mut scan = budget();
    for item in &mut list.instances {
        let subject = &item.instance;
        let summary = (|| {
            let app = open_directory(&root, &subject.app_id)?;
            let cached = manifests
                .entry(subject.revision_id.clone())
                .or_insert_with(|| {
                    revision(&app, &subject.revision_id, &mut scan).map(|package| package.manifest)
                });
            let manifest = cached.as_ref().map_err(|code| *code)?;
            let entry = manifest["contributes"]["entries"]
                .as_array()
                .and_then(|items| items.iter().find(|entry| entry["id"] == subject.entry_id))
                .ok_or("INVALID_RECORD")?;
            let Some(declaration) = entry.get("monitor") else {
                return Ok(None);
            };
            let definition: MonitorDefinition =
                serde_json::from_value(declaration.clone()).map_err(|_| "INVALID_MANIFEST")?;
            Ok(Some(MonitorSummary {
                record: read_record(&app, subject)?,
                interval_seconds: definition.interval_seconds,
                running: false,
            }))
        })();
        match summary {
            Ok(monitor) => item.monitor = monitor,
            Err(code) => {
                list.truncated |= code == "SCAN_LIMIT" || list.diagnostics.len() >= 64;
                if list.diagnostics.len() < 64 {
                    list.diagnostics.push(PackageDiagnostic {
                        package_path: format!(
                            "{}/instances/{}/monitor.json",
                            subject.app_id, subject.instance_id
                        ),
                        code,
                    });
                }
            }
        }
    }
    Ok(())
}

fn directory(app: &Dir, subject: &InstanceRecord) -> InspectionResult<Dir> {
    if instances::read_instance(app, &subject.app_id, &subject.instance_id)? != *subject {
        return Err("INVALID_RECORD");
    }
    open_directory(&open_directory(app, "instances")?, &subject.instance_id)
}

pub(super) fn read_record(app: &Dir, subject: &InstanceRecord) -> InspectionResult<MonitorRecord> {
    let directory = directory(app, subject)?;
    if missing(&directory, "monitor.json")? {
        return Ok(MonitorRecord::default());
    }
    let record: MonitorRecord =
        serde_json::from_value(instances::read_json(&directory, "monitor.json")?)
            .map_err(|_| "INVALID_RECORD")?;
    if record.generation == 0
        || record.generation > MAX_GENERATION
        || record.failures > 32
        || record
            .last_attempt
            .is_some_and(|time| time > MAX_GENERATION)
        || record.last_error.as_ref().is_some_and(|error| {
            error.len() > 64
                || !error
                    .bytes()
                    .all(|byte| byte.is_ascii_uppercase() || byte == b'_')
        })
        || record.last_success.as_ref().is_some_and(|reading| {
            reading.fetched_at > MAX_GENERATION
                || reading
                    .source_date
                    .as_ref()
                    .is_some_and(|date| date.len() > 256)
        })
    {
        return Err("INVALID_RECORD");
    }
    Ok(record)
}

fn store(
    root: &Dir,
    app: &Dir,
    subject: &InstanceRecord,
    previous: &MonitorRecord,
    next: &mut MonitorRecord,
) -> InspectionResult<()> {
    if previous.generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    next.generation = previous.generation + 1;
    capacity(root, MAX_MANIFEST_BYTES)?;
    instances::write_json(
        app,
        &directory(app, subject)?,
        "monitor.json",
        &serde_json::to_value(next).map_err(|_| "INVALID_RECORD")?,
    )
}

fn authorize(app: &Dir, subject: &InstanceRecord) -> InspectionResult<()> {
    instances::authorize(app, subject, "network:request")?;
    instances::authorize(app, subject, "monitors:run")
}

fn definition(
    app: &Dir,
    subject: &InstanceRecord,
) -> InspectionResult<(MonitorDefinition, Vec<String>)> {
    let package = revision(app, &subject.revision_id, &mut budget())?;
    let entry = package.manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == subject.entry_id))
        .ok_or("INVALID_RECORD")?;
    let definition: MonitorDefinition =
        serde_json::from_value(entry.get("monitor").ok_or("MONITOR_UNAVAILABLE")?.clone())
            .map_err(|_| "INVALID_MANIFEST")?;
    definition.validate(&entry["parameters"]["schema"])?;
    let origins: Vec<String> =
        serde_json::from_value(package.manifest["network"]["origins"].clone())
            .map_err(|_| "INVALID_MANIFEST")?;
    definition.request(&subject.parameters, &origins)?;
    Ok((definition, origins))
}

pub fn read(data: &Path, subject: &InstanceRecord) -> InspectionResult<MonitorRecord> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    read_record(&open_directory(&root, &subject.app_id)?, subject)
}

pub fn read_guest(data: &Path, subject: &InstanceRecord) -> InspectionResult<MonitorRecord> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject)?;
    read_record(&app, subject)
}

pub fn toggle(
    data: &Path,
    subject: &InstanceRecord,
    expected: u64,
    enabled: bool,
) -> InspectionResult<MonitorRecord> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    let previous = read_record(&app, subject)?;
    if previous.generation != expected {
        return Err("GENERATION_CONFLICT");
    }
    if previous.generation == 0 && !enabled {
        definition(&app, subject)?;
    }
    if enabled {
        authorize(&app, subject)?;
        definition(&app, subject)?;
    }
    let mut next = previous.clone();
    next.enabled = enabled;
    store(&root, &app, subject, &previous, &mut next)?;
    Ok(next)
}

pub fn prepare(data: &Path, subject: &InstanceRecord) -> InspectionResult<PreparedMonitor> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject)?;
    let record = read_record(&app, subject)?;
    if !record.enabled {
        return Err("MONITOR_DISABLED");
    }
    let (definition, origins) = definition(&app, subject)?;
    Ok(PreparedMonitor {
        definition,
        origins,
        record,
    })
}

pub fn check(data: &Path, subject: &InstanceRecord, generation: u64) -> InspectionResult<()> {
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject)?;
    let record = read_record(&app, subject)?;
    if !record.enabled {
        return Err("MONITOR_DISABLED");
    }
    if record.generation != generation {
        return Err("GENERATION_CONFLICT");
    }
    Ok(())
}

pub fn complete(
    data: &Path,
    subject: &InstanceRecord,
    generation: u64,
    definition: &MonitorDefinition,
    response: InspectionResult<HttpResponse>,
    now: u64,
) -> InspectionResult<(MonitorRecord, bool)> {
    if now > MAX_GENERATION {
        return Err("INVALID_PARAMS");
    }
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject)?;
    let previous = read_record(&app, subject)?;
    if !previous.enabled {
        return Err("MONITOR_DISABLED");
    }
    if previous.generation != generation {
        return Err("GENERATION_CONFLICT");
    }
    let mut next = previous.clone();
    next.last_attempt = Some(now);
    let response = response.and_then(|response| {
        if !(200..300).contains(&response.status) {
            return Err("MONITOR_HTTP_ERROR");
        }
        if response.body.len() > 128 * 1024 {
            return Err("NETWORK_RESPONSE_LIMIT");
        }
        let data: Value =
            serde_json::from_str(&response.body).map_err(|_| "MONITOR_RESPONSE_INVALID")?;
        parameters::bounded_json(&data, "MONITOR_RESPONSE_INVALID")?;
        let active = definition.alert_matches(&data, &subject.parameters)?;
        Ok((
            Reading {
                data,
                fetched_at: response.fetched_at,
                source_date: response.source_date,
            },
            active,
        ))
    });
    let mut notify = false;
    match response {
        Ok((reading, active)) => {
            notify = active && !previous.alert_active;
            next.last_success = Some(reading);
            next.last_error = None;
            next.failures = 0;
            next.alert_active = active;
        }
        Err(code) => {
            next.last_error = Some(code.into());
            next.failures = previous.failures.saturating_add(1).min(32);
        }
    }
    store(&root, &app, subject, &previous, &mut next)?;
    Ok((next, notify))
}

pub fn notification_failed(
    data: &Path,
    subject: &InstanceRecord,
    generation: u64,
    code: &str,
) -> InspectionResult<MonitorRecord> {
    if code.is_empty()
        || code.len() > 64
        || !code
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte == b'_')
    {
        return Err("INVALID_PARAMS");
    }
    let root = root(data)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject)?;
    let previous = read_record(&app, subject)?;
    if previous.generation != generation || !previous.enabled {
        return Err("GENERATION_CONFLICT");
    }
    let mut next = previous.clone();
    next.last_error = Some(code.into());
    store(&root, &app, subject, &previous, &mut next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> (tempfile::TempDir, InstanceRecord) {
        let root = tempfile::TempDir::new().unwrap();
        let draft = drafts::save_draft(root.path(), &serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.monitor","name":"Monitor","version":"1.0.0","hostApi":"^1.0.0","runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["network:request","monitors:run","notifications:send"],"network":{"origins":["https://api.example.com"]},
            "contributes":{"entries":[{"id":"main","title":"Monitor","defaultMode":"desktop_widget","modes":{"desktop_widget":{"entry":"index.html","instancePolicy":"reuse","sizePresets":["square-small"]}},
            "parameters":{"schema":{"type":"object","properties":{"endpoint":{"type":"string"},"threshold":{"type":"number"}},"required":["endpoint","threshold"],"additionalProperties":false}},
            "monitor":{"urlParameter":"endpoint","intervalSeconds":60,"alert":{"pointer":"/price","operator":"gte","parameter":"threshold","message":"Threshold reached"}}}]}},
            "files":{"index.html":"<!doctype html><body>Monitor</body>"}
        })).unwrap()).unwrap();
        let app =
            drafts::publish_draft(root.path(), &draft.draft_id, &draft.package.digest).unwrap();
        set_enabled(
            root.path(),
            &EnableRequest {
                app_id: app.record.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec![
                    "network:request".into(),
                    "monitors:run".into(),
                    "notifications:send".into(),
                ],
            },
        )
        .unwrap();
        let instance = instances::open_instance(root.path(),&serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"desktop_widget","arguments":{"endpoint":"https://api.example.com/quote","threshold":42}})).unwrap()).unwrap();
        (root, instance)
    }

    #[test]
    fn user_given_a_damaged_monitor_when_listing_instances_then_can_still_pause_the_instance_and_sees_a_diagnostic(
    ) {
        let (root, instance) = fixture();
        std::fs::write(
            root.path()
                .join("miniapps")
                .join(&instance.app_id)
                .join("instances")
                .join(&instance.instance_id)
                .join("monitor.json"),
            b"broken",
        )
        .unwrap();
        let mut list = instances::list_instances(root.path(), &instance.app_id).unwrap();
        describe(root.path(), &mut list).unwrap();
        assert_eq!(list.instances.len(), 1);
        assert!(list.instances[0].monitor.is_none());
        assert_eq!(list.diagnostics.len(), 1);
        assert_eq!(list.diagnostics[0].code, "INVALID_RECORD");
    }

    #[test]
    fn user_given_an_opted_in_monitor_when_readings_fail_or_repeat_then_preserves_last_success_and_notifies_only_on_a_new_threshold_crossing(
    ) {
        let (root, instance) = fixture();
        let off = read(root.path(), &instance).unwrap();
        assert!(!off.enabled);
        let enabled = toggle(root.path(), &instance, 0, true).unwrap();
        let config = prepare(root.path(), &instance).unwrap();
        let response = |price| HttpResponse {
            status: 200,
            body: json!({"price":price}).to_string(),
            content_type: Some("application/json".into()),
            source_date: Some("Tue, 10 Nov 2026 09:00:00 GMT".into()),
            fetched_at: 1000,
        };
        let (first, alert) = complete(
            root.path(),
            &instance,
            enabled.generation,
            &config.definition,
            Ok(response(43)),
            1000,
        )
        .unwrap();
        assert!(alert);
        let (failed, alert) = complete(
            root.path(),
            &instance,
            first.generation,
            &config.definition,
            Err("NETWORK_TIMEOUT"),
            2000,
        )
        .unwrap();
        assert!(!alert);
        assert_eq!(
            failed.last_success.as_ref().unwrap().data,
            json!({"price":43})
        );
        assert_eq!(failed.last_error.as_deref(), Some("NETWORK_TIMEOUT"));
        let (same, alert) = complete(
            root.path(),
            &instance,
            failed.generation,
            &config.definition,
            Ok(response(44)),
            3000,
        )
        .unwrap();
        assert!(!alert);
        let (lower, _) = complete(
            root.path(),
            &instance,
            same.generation,
            &config.definition,
            Ok(response(40)),
            4000,
        )
        .unwrap();
        assert!(
            complete(
                root.path(),
                &instance,
                lower.generation,
                &config.definition,
                Ok(response(45)),
                5000
            )
            .unwrap()
            .1
        );
        let selected = candidates(root.path()).unwrap();
        assert_eq!(selected.instances, vec![instance.clone()]);
        assert!(!selected.truncated);
        let archive = root.path().join("monitor.touchai");
        let backup = backup::prepare_export(root.path()).unwrap();
        std::fs::write(backup.database_path(), b"sqlite-fixture").unwrap();
        backup.finish(&archive).unwrap();
        let restored = tempfile::TempDir::new().unwrap();
        backup::prepare_import(&archive, restored.path())
            .unwrap()
            .publish(restored.path())
            .unwrap();
        let copied = read(restored.path(), &instance).unwrap();
        assert!(!copied.enabled);
        assert_eq!(
            copied.last_success,
            read(root.path(), &instance).unwrap().last_success
        );
        assert!(candidates(restored.path()).unwrap().instances.is_empty());
        let current = read(root.path(), &instance).unwrap();
        let stopped = toggle(root.path(), &instance, current.generation, false).unwrap();
        assert_eq!(
            complete(
                root.path(),
                &instance,
                current.generation,
                &config.definition,
                Ok(response(99)),
                6000
            )
            .unwrap_err(),
            "MONITOR_DISABLED"
        );
        assert_eq!(read(root.path(), &instance).unwrap(), stopped);
    }
}
