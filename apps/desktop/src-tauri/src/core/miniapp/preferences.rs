// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstancePreferences {
    pub format_version: u32,
    pub generation: u64,
    pub paused: bool,
    pub restore: bool,
    pub pinned: bool,
    pub placement: Option<Placement>,
}

impl Default for InstancePreferences {
    fn default() -> Self {
        Self {
            format_version: 1,
            generation: 0,
            paused: false,
            restore: false,
            pinned: false,
            placement: None,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreferenceRequest {
    pub app_id: String,
    pub instance_id: String,
    pub expected_generation: u64,
    pub paused: bool,
    pub restore: bool,
    pub pinned: bool,
    pub placement: Option<Placement>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceSummary {
    pub instance: InstanceRecord,
    pub preferences: InstancePreferences,
    pub running: bool,
    pub widget_sizes: Vec<super::super::super::geometry::WidgetSize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub monitor: Option<super::super::monitors::MonitorSummary>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceList {
    pub instances: Vec<InstanceSummary>,
    pub diagnostics: Vec<PackageDiagnostic>,
    pub truncated: bool,
}

fn valid(value: &InstancePreferences, mode: &str) -> bool {
    value.generation <= MAX_GENERATION
        && (mode != "conversation_app"
            || (!value.restore && !value.pinned && value.placement.is_none()))
        && value.placement.as_ref().is_none_or(|p| {
            p.x.abs_diff(0) <= 200_000
                && p.y.abs_diff(0) <= 200_000
                && (240..=4096).contains(&p.width)
                && (240..=4096).contains(&p.height)
        })
}

pub(super) fn read_preferences(
    app: &Dir,
    subject: &InstanceRecord,
) -> InspectionResult<InstancePreferences> {
    let directory = open_directory(&open_directory(app, "instances")?, &subject.instance_id)?;
    if missing(&directory, "preferences.json")? {
        return Ok(InstancePreferences::default());
    }
    let value: InstancePreferences =
        serde_json::from_value(read_json(&directory, "preferences.json")?)
            .map_err(|_| "INVALID_RECORD")?;
    if value.generation == 0 || !valid(&value, &subject.mode) {
        return Err("INVALID_RECORD");
    }
    Ok(value)
}

pub fn get_instance(
    data_root: &Path,
    app_id: &str,
    instance_id: &str,
) -> InspectionResult<InstanceSummary> {
    identity(app_id)?;
    identity(instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, app_id)?;
    read_record(&app, app_id)?;
    let instance = read_instance(&app, app_id, instance_id)?;
    let preferences = read_preferences(&app, &instance)?;
    Ok(InstanceSummary {
        instance,
        preferences,
        running: false,
        widget_sizes: Vec::new(),
        monitor: None,
    })
}

pub fn list_instances(data_root: &Path, app_id: &str) -> InspectionResult<InstanceList> {
    identity(app_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, app_id)?;
    read_record(&app, app_id)?;
    let mut result = InstanceList::default();
    if missing(&app, "instances")? {
        return Ok(result);
    }
    let (names, truncated) = children(
        &open_directory(&app, "instances")?,
        MAX_INSTANCES,
        &mut budget(),
    )?;
    result.truncated = truncated;
    for name in names {
        let id = name.to_str().unwrap_or("");
        let summary = (|| {
            let instance = read_instance(&app, app_id, id)?;
            let preferences = read_preferences(&app, &instance)?;
            Ok(InstanceSummary {
                instance,
                preferences,
                running: false,
                widget_sizes: Vec::new(),
                monitor: None,
            })
        })();
        match summary {
            Ok(summary) => result.instances.push(summary),
            Err(code) => result.diagnostics.push(PackageDiagnostic {
                package_path: format!("{app_id}/instances/{}", name.to_string_lossy()),
                code,
            }),
        }
    }
    Ok(result)
}

/// Startup reads bounded metadata; executable bytes are verified at attachment.
pub fn restore_candidates(data_root: &Path) -> InspectionResult<InstanceList> {
    let mut result = InstanceList::default();
    let data = match Dir::open_ambient_dir(data_root, cap_std::ambient_authority()) {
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
        let selected = (|| {
            let app = open_directory(&root, id)?;
            let record = read_record(&app, id)?;
            if !record.enabled || missing(&app, "instances")? {
                return Ok(None);
            }
            let (names, truncated) = children(
                &open_directory(&app, "instances")?,
                MAX_INSTANCES,
                &mut scan,
            )?;
            result.truncated |= truncated;
            Ok(Some((app, names)))
        })();
        match selected {
            Ok(Some((app, names))) => {
                for name in names {
                    if result.diagnostics.len() >= 64 || scan.check().is_err() {
                        result.truncated = true;
                        break 'apps;
                    }
                    let summary = (|| {
                        let instance =
                            read_instance(&app, id, name.to_str().ok_or("INVALID_RECORD")?)?;
                        let preferences = read_preferences(&app, &instance)?;
                        Ok(InstanceSummary {
                            instance,
                            preferences,
                            running: false,
                            widget_sizes: Vec::new(),
                            monitor: None,
                        })
                    })();
                    match summary {
                        Ok(summary) => {
                            if summary.preferences.restore
                                && !summary.preferences.paused
                                && summary.instance.mode != "conversation_app"
                            {
                                if result.instances.len() >= 8 {
                                    result.truncated = true;
                                    break 'apps;
                                }
                                result.instances.push(summary);
                            }
                        }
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

pub fn update_preferences(
    data_root: &Path,
    request: &PreferenceRequest,
) -> InspectionResult<InstancePreferences> {
    identity(&request.app_id)?;
    identity(&request.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &request.app_id)?;
    read_record(&app, &request.app_id)?;
    let subject = read_instance(&app, &request.app_id, &request.instance_id)?;
    let previous = read_preferences(&app, &subject)?;
    if previous.generation != request.expected_generation {
        return Err("GENERATION_CONFLICT");
    }
    if previous.generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    let next = InstancePreferences {
        format_version: 1,
        generation: previous.generation + 1,
        paused: request.paused,
        restore: request.restore,
        pinned: request.pinned,
        placement: request.placement.clone(),
    };
    if !valid(&next, &subject.mode) {
        return Err("INVALID_PARAMS");
    }
    capacity(&root, MAX_MANIFEST_BYTES)?;
    let directory = open_directory(&open_directory(&app, "instances")?, &subject.instance_id)?;
    write_json(
        &app,
        &directory,
        "preferences.json",
        &serde_json::to_value(&next).map_err(|_| "INVALID_RECORD")?,
    )?;
    Ok(next)
}

/// Native window events merge placement with the latest user preferences under one lock.
pub fn capture_placement(
    data_root: &Path,
    subject: &InstanceRecord,
    placement: Placement,
) -> InspectionResult<InstancePreferences> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    read_record(&app, &subject.app_id)?;
    if read_instance(&app, &subject.app_id, &subject.instance_id)? != *subject
        || subject.mode == "conversation_app"
    {
        return Err("INVALID_RECORD");
    }
    let previous = read_preferences(&app, subject)?;
    if previous.placement.as_ref() == Some(&placement) {
        return Ok(previous);
    }
    if previous.generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    let next = InstancePreferences {
        generation: previous.generation + 1,
        placement: Some(placement),
        ..previous
    };
    if !valid(&next, &subject.mode) {
        return Err("INVALID_PARAMS");
    }
    capacity(&root, MAX_MANIFEST_BYTES)?;
    let directory = open_directory(&open_directory(&app, "instances")?, &subject.instance_id)?;
    write_json(
        &app,
        &directory,
        "preferences.json",
        &serde_json::to_value(&next).map_err(|_| "INVALID_RECORD")?,
    )?;
    Ok(next)
}
