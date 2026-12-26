// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use serde_json::json;
use std::collections::HashSet;

const MAX_PRESETS: usize = 32;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub entry_id: String,
    pub mode: String,
    pub arguments: Value,
    pub fixed_bindings: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PresetRecord {
    pub format_version: u32,
    pub generation: u64,
    pub presets: Vec<Preset>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetSnapshot {
    pub app_id: String,
    pub revision_id: String,
    pub record: PresetRecord,
    pub unavailable_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavePresetRequest {
    pub app_id: String,
    pub revision_id: String,
    pub expected_generation: u64,
    pub preset_id: Option<String>,
    pub name: String,
    pub entry_id: String,
    pub mode: String,
    pub arguments: Value,
    pub fixed_bindings: Value,
}

fn validate_shape(preset: &Preset) -> InspectionResult<()> {
    identity(&preset.id)?;
    manifest::title(&json!(preset.name)).map_err(|_| "INVALID_PARAMS")?;
    if preset.entry_id.is_empty()
        || preset.entry_id.len() > 96
        || !["desktop_widget", "standalone_tool", "conversation_app"]
            .contains(&preset.mode.as_str())
        || !preset.arguments.is_object()
        || !preset.fixed_bindings.is_object()
    {
        return Err("INVALID_PARAMS");
    }
    parameters::bounded_json(&preset.arguments, "INVALID_PARAMS")?;
    parameters::bounded_json(&preset.fixed_bindings, "INVALID_PARAMS")
}

fn validate_parameters(preset: &Preset, manifest: &Value) -> InspectionResult<()> {
    let entry = manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == preset.entry_id))
        .filter(|entry| entry["modes"].get(&preset.mode).is_some())
        .ok_or("MODE_UNSUPPORTED")?;
    let empty = json!({"schema":{"type":"object","properties":{},"additionalProperties":false}});
    let specification = entry.get("parameters").unwrap_or(&empty);
    parameters::ParameterResolver::new(&specification["schema"], specification.get("defaults"))?
        .resolve(Some(&preset.arguments), Some(&preset.fixed_bindings))?;
    Ok(())
}

fn read_presets(app: &Dir) -> InspectionResult<PresetRecord> {
    if missing(app, "presets.json")? {
        return Ok(PresetRecord {
            format_version: 1,
            generation: 0,
            presets: Vec::new(),
        });
    }
    let record: PresetRecord = serde_json::from_value(instances::read_json(app, "presets.json")?)
        .map_err(|_| "INVALID_RECORD")?;
    if record.generation == 0
        || record.generation > MAX_GENERATION
        || record.presets.len() > MAX_PRESETS
    {
        return Err("INVALID_RECORD");
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for preset in &record.presets {
        validate_shape(preset).map_err(|_| "INVALID_RECORD")?;
        if !ids.insert(&preset.id) || !names.insert((&preset.entry_id, &preset.mode, &preset.name))
        {
            return Err("INVALID_RECORD");
        }
    }
    Ok(record)
}

fn snapshot(installed: &InstalledApp, record: PresetRecord) -> PresetSnapshot {
    let unavailable_ids = record
        .presets
        .iter()
        .filter(|preset| validate_parameters(preset, &installed.package.manifest).is_err())
        .map(|preset| preset.id.clone())
        .collect();
    PresetSnapshot {
        app_id: installed.record.app_id.clone(),
        revision_id: installed.record.active_revision.clone(),
        record,
        unavailable_ids,
    }
}

pub fn list_presets(
    data_root: &Path,
    app_id: &str,
    revision_id: &str,
) -> InspectionResult<PresetSnapshot> {
    identity(app_id)?;
    digest(revision_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, app_id)?;
    let installed = load_app(&app, app_id, &mut budget())?;
    if installed.record.active_revision != revision_id {
        return Err("STALE_RESULT");
    }
    Ok(snapshot(&installed, read_presets(&app)?))
}

pub fn save_preset(
    data_root: &Path,
    request: &SavePresetRequest,
) -> InspectionResult<PresetSnapshot> {
    identity(&request.app_id)?;
    digest(&request.revision_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &request.app_id)?;
    let installed = load_app(&app, &request.app_id, &mut budget())?;
    if installed.record.active_revision != request.revision_id {
        return Err("STALE_RESULT");
    }
    let mut record = read_presets(&app)?;
    if record.generation != request.expected_generation {
        return Err("GENERATION_CONFLICT");
    }
    if record.generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    let position = match &request.preset_id {
        Some(id) => Some(
            record
                .presets
                .iter()
                .position(|preset| preset.id == *id)
                .ok_or("INVALID_PARAMS")?,
        ),
        None => None,
    };
    if position.is_none() && record.presets.len() >= MAX_PRESETS {
        return Err("STORAGE_LIMIT");
    }
    let preset = Preset {
        id: request
            .preset_id
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        name: request.name.clone(),
        entry_id: request.entry_id.clone(),
        mode: request.mode.clone(),
        arguments: request.arguments.clone(),
        fixed_bindings: request.fixed_bindings.clone(),
    };
    validate_shape(&preset)?;
    validate_parameters(&preset, &installed.package.manifest)?;
    if record.presets.iter().any(|other| {
        other.id != preset.id
            && other.entry_id == preset.entry_id
            && other.mode == preset.mode
            && other.name == preset.name
    }) {
        return Err("INVALID_PARAMS");
    }
    if let Some(position) = position {
        record.presets[position] = preset;
    } else {
        record.presets.push(preset);
    }
    record.generation += 1;
    let encoded = serde_json::to_value(&record).map_err(|_| "INVALID_RECORD")?;
    parameters::bounded_json(&encoded, "INVALID_PARAMS")?;
    capacity(&root, MAX_MANIFEST_BYTES)?;
    instances::write_json(&app, &app, "presets.json", &encoded)?;
    Ok(snapshot(&installed, record))
}
