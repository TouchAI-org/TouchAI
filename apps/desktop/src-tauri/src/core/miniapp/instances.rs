// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

//! Durable instances and bounded JSON state. The runtime supplies the authenticated subject.

use super::super::files::FileSnapshot;
use super::*;
use serde_json::json;

#[path = "inputs.rs"]
pub mod inputs;

#[path = "conversation.rs"]
mod conversation;
pub use conversation::{
    create_conversation_reference, read_conversation_reference, ConversationReference,
};
#[path = "results.rs"]
mod results;
pub use results::{
    list_results, publish_result, ConversationResults, PublishResult, ResultReceipt,
};
#[path = "preferences.rs"]
mod preferences;
pub use preferences::{
    capture_placement, get_instance, list_instances, restore_candidates, update_preferences,
    InstanceList, InstancePreferences, Placement, PreferenceRequest,
};

const MAX_INSTANCES: usize = 64;

fn supplied<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenRequest {
    pub app_id: String,
    pub revision_id: String,
    pub entry_id: String,
    pub mode: String,
    #[serde(default, deserialize_with = "supplied")]
    pub arguments: Option<Value>,
    #[serde(default, deserialize_with = "supplied")]
    pub fixed_bindings: Option<Value>,
    pub conversation_id: Option<String>,
    pub invocation_id: Option<String>,
    #[serde(default)]
    pub force_new: bool,
    pub contribution_id: Option<String>,
    pub input: Option<LaunchInput>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LaunchInput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub files: Vec<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstanceRecord {
    pub format_version: u32,
    pub generation: u64,
    pub instance_id: String,
    pub app_id: String,
    pub revision_id: String,
    pub entry_id: String,
    pub mode: String,
    pub parameters: Value,
    pub fixed_bindings: Value,
    pub conversation_id: Option<String>,
    pub invocation_id: Option<String>,
    pub schema_version: u32,
    pub restore: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<LaunchInput>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StateScope {
    Instance,
    App,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StateRecord {
    pub format_version: u32,
    pub schema_version: u32,
    pub generation: u64,
    pub value: Value,
}

#[derive(Debug)]
pub struct PreparedInstance {
    pub entry: String,
    pub resources: BTreeMap<String, Vec<u8>>,
    pub network_origins: Vec<String>,
    pub widget_sizes: Vec<super::super::geometry::WidgetSize>,
    pub display_name: String,
    pub input_files: Vec<FileSnapshot>,
}

pub fn prepare_instance(
    data_root: &Path,
    subject: &InstanceRecord,
) -> InspectionResult<PreparedInstance> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    let activation = read_record(&app, &subject.app_id)?;
    if !activation.enabled {
        return Err("APP_DISABLED");
    }
    let grants = revision_grants(&activation, &subject.revision_id)?;
    if read_instance(&app, &subject.app_id, &subject.instance_id)? != *subject {
        return Err("INVALID_RECORD");
    }
    if preferences::read_preferences(&app, subject)?.paused {
        return Err("INSTANCE_PAUSED");
    }
    let package = source(
        &root,
        &format!(
            "{}/revisions/{}",
            subject.app_id,
            digest(&subject.revision_id)?
        ),
        &subject.revision_id,
    )?;
    if package.candidate.manifest["permissions"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|permission| !grants.permissions.iter().any(|grant| permission == grant))
    {
        return Err("PERMISSION_DENIED");
    }
    let entry = package.candidate.manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == subject.entry_id))
        .and_then(|entry| entry["modes"][&subject.mode]["entry"].as_str())
        .ok_or("MODE_UNSUPPORTED")?
        .to_owned();
    Ok(PreparedInstance {
        input_files: inputs::read(&app, subject)?,
        entry,
        resources: package.assets,
        widget_sizes: super::super::geometry::widget_sizes(
            &package.candidate.manifest,
            &subject.entry_id,
            &subject.mode,
        )?,
        display_name: activation.display_name,
        network_origins: package.candidate.manifest["network"]["origins"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|origin| origin.as_str().map(str::to_owned))
            .collect(),
    })
}

pub(super) fn read_json(dir: &Dir, filename: &str) -> InspectionResult<Value> {
    let bytes = read_resource(
        dir,
        filename,
        filename,
        MAX_MANIFEST_BYTES,
        true,
        &mut Inventory {
            hash: Sha256::new(),
            files: Vec::new(),
            entries: 0,
            bytes: 0,
            assets: None,
        },
        &mut budget(),
    )?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "INVALID_RECORD")?;
    if value["formatVersion"] != 1 {
        return Err("UNSUPPORTED_RECORD");
    }
    parameters::bounded_json(&value, "INVALID_RECORD")?;
    Ok(value)
}

pub(super) fn write_json(
    app: &Dir,
    destination: &Dir,
    filename: &str,
    value: &Value,
) -> InspectionResult<()> {
    parameters::bounded_json(value, "INVALID_PARAMS")?;
    let staging = ensure_directory(app, "staging")?;
    let (pending, truncated) = children(&staging, MAX_PACKAGES, &mut budget())?;
    if truncated || pending.len() >= MAX_PACKAGES {
        return Err("STORAGE_LIMIT");
    }
    let temporary = format!("{}.json", Uuid::new_v4());
    write_new(
        &staging,
        &temporary,
        &serde_json::to_vec(value).map_err(|_| "INVALID_PARAMS")?,
    )?;
    staging
        .rename(&temporary, destination, filename)
        .map_err(|_| "MINIAPP_IO")?;
    sync_directory(destination).map_err(|_| "ACTIVATION_UNCERTAIN")
}

pub(super) fn read_instance(
    app: &Dir,
    app_id: &str,
    instance_id: &str,
) -> InspectionResult<InstanceRecord> {
    identity(app_id)?;
    identity(instance_id)?;
    let directory = open_directory(&open_directory(app, "instances")?, instance_id)?;
    let record: InstanceRecord = serde_json::from_value(read_json(&directory, "instance.json")?)
        .map_err(|_| "INVALID_RECORD")?;
    if record.app_id != app_id
        || record.instance_id != instance_id
        || record.generation == 0
        || record.generation > MAX_GENERATION
        || digest(&record.revision_id).is_err()
        || !record.parameters.is_object()
        || !record.fixed_bindings.is_object()
        || record.schema_version == 0
        || record.schema_version > 2_147_483_647
        || !["desktop_widget", "standalone_tool", "conversation_app"]
            .contains(&record.mode.as_str())
    {
        return Err("INVALID_RECORD");
    }
    inputs::validate(&record.input)?;
    Ok(record)
}

/// Conversation ownership must be checked against the host's database before calling this API.
pub fn open_instance(data_root: &Path, request: &OpenRequest) -> InspectionResult<InstanceRecord> {
    open_instance_with_files(data_root, request, &[])
}

pub fn open_instance_with_files(
    data_root: &Path,
    request: &OpenRequest,
    files: &[FileSnapshot],
) -> InspectionResult<InstanceRecord> {
    identity(&request.app_id)?;
    digest(&request.revision_id)?;
    let input = inputs::canonical(&request.input, files)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &request.app_id)?;
    let installed = load_app(&app, &request.app_id, &mut budget())?;
    if !installed.record.enabled {
        return Err("APP_DISABLED");
    }
    if installed.record.active_revision != request.revision_id {
        return Err("STALE_RESULT");
    }
    let declared = installed.package.manifest["permissions"].as_array();
    if declared.into_iter().flatten().any(|permission| {
        !installed
            .record
            .grants
            .permissions
            .iter()
            .any(|grant| permission == grant)
    }) {
        return Err("PERMISSION_DENIED");
    }
    let manifest = &installed.package.manifest;
    let entry = manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == request.entry_id))
        .ok_or("MODE_UNSUPPORTED")?;
    let surface = entry["modes"]
        .get(&request.mode)
        .ok_or("MODE_UNSUPPORTED")?;
    if let Some(input) = &request.input {
        if input.text.as_ref().is_some_and(|text| text.len() > 65536) {
            return Err("INVALID_PARAMS");
        }
        if !input.files.is_empty()
            && !installed
                .record
                .grants
                .permissions
                .iter()
                .any(|grant| grant == "files:read")
        {
            return Err("PERMISSION_DENIED");
        }
        let contribution = request
            .contribution_id
            .as_ref()
            .and_then(|id| {
                manifest["contributes"]["search"]
                    .as_array()
                    .and_then(|items| items.iter().find(|item| item["id"] == *id))
            })
            .ok_or("INPUT_UNSUPPORTED")?;
        if input.text.is_some()
            && !contribution["accepts"]
                .as_array()
                .is_some_and(|items| items.iter().any(|item| item == "text"))
        {
            return Err("INPUT_UNSUPPORTED");
        }
        for file in &input.files {
            if !contribution["accepts"]
                .as_array()
                .is_some_and(|kinds| kinds.contains(&file["kind"]))
            {
                return Err("INPUT_UNSUPPORTED");
            }
        }
    }
    if let Some(contribution) = &request.contribution_id {
        if !manifest["contributes"]["search"]
            .as_array()
            .is_some_and(|items| {
                items.iter().any(|item| {
                    item["id"] == *contribution
                        && item["entryId"] == request.entry_id
                        && item["mode"] == request.mode
                })
            })
        {
            return Err("STALE_RESULT");
        }
    }
    if request.mode == "conversation_app" {
        let conversation = request
            .conversation_id
            .as_deref()
            .filter(|id| !id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control))
            .ok_or("CONVERSATION_REQUIRED")?;
        let _ = conversation;
        identity(request.invocation_id.as_deref().ok_or("INVALID_PARAMS")?)?;
        if request.force_new {
            return Err("INVALID_PARAMS");
        }
    } else if request.conversation_id.is_some() || request.invocation_id.is_some() {
        return Err("INVALID_PARAMS");
    }
    let empty = json!({"schema":{"type":"object","properties":{},"additionalProperties":false}});
    let specification = entry.get("parameters").unwrap_or(&empty);
    let resolver = parameters::ParameterResolver::new(
        &specification["schema"],
        specification.get("defaults"),
    )?;
    let effective =
        resolver.resolve(request.arguments.as_ref(), request.fixed_bindings.as_ref())?;
    let record = InstanceRecord {
        format_version: 1,
        generation: 1,
        instance_id: Uuid::new_v4().to_string(),
        app_id: request.app_id.clone(),
        revision_id: request.revision_id.clone(),
        entry_id: request.entry_id.clone(),
        mode: request.mode.clone(),
        parameters: effective,
        fixed_bindings: request.fixed_bindings.clone().unwrap_or_else(|| json!({})),
        conversation_id: request.conversation_id.clone(),
        invocation_id: request.invocation_id.clone(),
        schema_version: manifest["data"]["schemaVersion"]
            .as_u64()
            .ok_or("INVALID_MANIFEST")? as u32,
        restore: false,
        input,
    };
    let encoded = serde_json::to_value(&record).map_err(|_| "INVALID_PARAMS")?;
    parameters::bounded_json(&encoded, "INVALID_PARAMS")?;
    if !missing(&app, "instances")? {
        let instances = open_directory(&app, "instances")?;
        let (names, truncated) = children(&instances, MAX_INSTANCES, &mut budget())?;
        if truncated {
            return Err("STORAGE_LIMIT");
        }
        for name in &names {
            let previous = read_instance(
                &app,
                &request.app_id,
                name.to_str().ok_or("UNSAFE_PACKAGE")?,
            )?;
            let same_parameters = previous.parameters == record.parameters
                && previous.fixed_bindings == record.fixed_bindings
                && previous.input == record.input;
            let same_entry = previous.revision_id == record.revision_id
                && previous.entry_id == record.entry_id
                && previous.mode == record.mode;
            if request.mode == "conversation_app"
                && previous.conversation_id == record.conversation_id
                && previous.invocation_id == record.invocation_id
            {
                return if same_entry && same_parameters {
                    Ok(previous)
                } else {
                    Err("INVOCATION_CONFLICT")
                };
            }
            if request.mode != "conversation_app"
                && !request.force_new
                && surface["instancePolicy"] == "reuse"
                && same_entry
                && same_parameters
            {
                return Ok(previous);
            }
        }
        if names.len() >= MAX_INSTANCES {
            return Err("STORAGE_LIMIT");
        }
    }
    capacity(
        &root,
        MAX_MANIFEST_BYTES
            + files
                .iter()
                .map(|file| file.bytes.len() as u64)
                .sum::<u64>(),
    )?;
    let instances = ensure_directory(&app, "instances")?;
    instances
        .create_dir(&record.instance_id)
        .map_err(|_| "MINIAPP_IO")?;
    let directory = open_directory(&instances, &record.instance_id)?;
    inputs::write(&directory, &record.input, files)?;
    write_json(&app, &directory, "instance.json", &encoded)?;
    sync_directory(&instances)?;
    Ok(record)
}

pub(super) fn authorize(
    app: &Dir,
    subject: &InstanceRecord,
    permission: &str,
) -> InspectionResult<()> {
    let activation = read_record(app, &subject.app_id)?;
    if !activation.enabled {
        return Err("APP_DISABLED");
    }
    let grants = revision_grants(&activation, &subject.revision_id)?;
    if read_instance(app, &subject.app_id, &subject.instance_id)? != *subject {
        return Err("INVALID_RECORD");
    }
    if preferences::read_preferences(app, subject)?.paused {
        return Err("INSTANCE_PAUSED");
    }
    if !grants.permissions.iter().any(|grant| grant == permission) {
        return Err("PERMISSION_DENIED");
    }
    Ok(())
}

pub(super) fn validate_backup(app: &Dir, app_id: &str) -> InspectionResult<()> {
    if missing(app, "instances")? {
        return Ok(());
    }
    let (names, truncated) = children(
        &open_directory(app, "instances")?,
        MAX_INSTANCES,
        &mut budget(),
    )?;
    if truncated {
        return Err("STORAGE_LIMIT");
    }
    for name in names {
        let id = name.to_str().ok_or("INVALID_RECORD")?;
        let subject = read_instance(app, app_id, id)?;
        if subject.format_version != 1
            || preferences::read_preferences(app, &subject)?.format_version != 1
        {
            return Err("UNSUPPORTED_RECORD");
        }
        let package = revision(app, &subject.revision_id, &mut budget())?;
        inputs::read(app, &subject)?;
        if package.manifest["data"]["schemaVersion"].as_u64() != Some(subject.schema_version as u64)
        {
            return Err("DATA_SCHEMA_MISMATCH");
        }
        let entry = package.manifest["contributes"]["entries"]
            .as_array()
            .and_then(|entries| entries.iter().find(|entry| entry["id"] == subject.entry_id))
            .filter(|entry| entry["modes"].get(&subject.mode).is_some())
            .ok_or("INVALID_RECORD")?;
        let monitoring = super::monitors::read_record(app, &subject)?;
        if monitoring.generation > 0 && entry.get("monitor").is_none() {
            return Err("INVALID_RECORD");
        }
        let empty =
            json!({"schema":{"type":"object","properties":{},"additionalProperties":false}});
        let specification = entry.get("parameters").unwrap_or(&empty);
        let resolver = parameters::ParameterResolver::new(
            &specification["schema"],
            specification.get("defaults"),
        )?;
        let mut arguments = subject.parameters.clone();
        for key in subject
            .fixed_bindings
            .as_object()
            .ok_or("INVALID_RECORD")?
            .keys()
        {
            arguments
                .as_object_mut()
                .ok_or("INVALID_RECORD")?
                .remove(key);
        }
        if resolver
            .resolve(Some(&arguments), Some(&subject.fixed_bindings))
            .map_err(|_| "INVALID_RECORD")?
            != subject.parameters
        {
            return Err("INVALID_RECORD");
        }
        if subject.mode == "conversation_app" {
            identity(subject.invocation_id.as_deref().ok_or("INVALID_RECORD")?)?;
            if subject.conversation_id.as_ref().is_none_or(|id| {
                id.is_empty() || id.len() > 128 || id.chars().any(char::is_control)
            }) {
                return Err("INVALID_RECORD");
            }
        } else if subject.conversation_id.is_some() || subject.invocation_id.is_some() {
            return Err("INVALID_RECORD");
        }
        for scope in [StateScope::App, StateScope::Instance] {
            if current_state(app, &subject, scope)?.format_version != 1 {
                return Err("UNSUPPORTED_RECORD");
            }
        }
        let directory = open_directory(&open_directory(app, "instances")?, id)?;
        if !missing(&directory, "checkpoints")? {
            let checkpoint = conversation::read_checkpoint(app, id)?;
            if checkpoint.instance != subject
                || checkpoint.state.format_version != 1
                || checkpoint.state.schema_version != subject.schema_version
                || checkpoint.state.generation > MAX_GENERATION
                || (checkpoint.state.generation == 0 && !checkpoint.state.value.is_null())
            {
                return Err("INVALID_RECORD");
            }
            let reference = checkpoint.reference()?;
            if entry["title"] != reference.title {
                return Err("INVALID_RECORD");
            }
            results::read_results(app, &reference)?;
        } else if !missing(&directory, "results")? {
            return Err("INVALID_RECORD");
        }
    }
    Ok(())
}

pub fn check_capability(
    data_root: &Path,
    subject: &InstanceRecord,
    permission: &str,
) -> InspectionResult<()> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, permission)
}

pub fn prepare_surface_open(
    data_root: &Path,
    subject: &InstanceRecord,
    request: &super::super::surfaces::SurfaceRequest,
) -> InspectionResult<OpenRequest> {
    request.validate()?;
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, "surface:open")?;
    let installed = load_app(&app, &subject.app_id, &mut budget())?;
    if installed.record.active_revision != subject.revision_id {
        return Err("STALE_RESULT");
    }
    let entry = installed.package.manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == request.entry_id))
        .filter(|entry| entry["modes"].get(&request.mode).is_some())
        .ok_or("MODE_UNSUPPORTED")?;
    let empty = json!({"schema":{"type":"object","properties":{},"additionalProperties":false}});
    let specification = entry.get("parameters").unwrap_or(&empty);
    parameters::ParameterResolver::new(&specification["schema"], specification.get("defaults"))?
        .resolve(Some(&request.arguments), Some(&request.fixed_bindings))?;
    Ok(OpenRequest {
        app_id: subject.app_id.clone(),
        revision_id: subject.revision_id.clone(),
        entry_id: request.entry_id.clone(),
        mode: request.mode.clone(),
        arguments: Some(request.arguments.clone()),
        fixed_bindings: Some(request.fixed_bindings.clone()),
        conversation_id: None,
        invocation_id: None,
        force_new: request.mode != "conversation_app",
        contribution_id: None,
        input: None,
    })
}

pub fn check_surface_authority(data_root: &Path, subject: &InstanceRecord) -> InspectionResult<()> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, "surface:open")?;
    if read_record(&app, &subject.app_id)?.active_revision != subject.revision_id {
        return Err("STALE_RESULT");
    }
    Ok(())
}

pub fn authorized_app_name(
    data_root: &Path,
    subject: &InstanceRecord,
    permission: &str,
) -> InspectionResult<String> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, permission)?;
    Ok(read_record(&app, &subject.app_id)?.display_name)
}

fn state_permission(scope: StateScope) -> &'static str {
    match scope {
        StateScope::Instance => "storage:instance",
        StateScope::App => "storage:app",
    }
}

fn revision_grants<'a>(
    activation: &'a ActivationRecord,
    revision: &str,
) -> InspectionResult<&'a Grants> {
    if !activation.enabled {
        return Err("APP_DISABLED");
    }
    if activation.active_revision == revision {
        Ok(&activation.grants)
    } else {
        activation
            .retained_grants
            .iter()
            .find(|grant| grant.revision == revision)
            .ok_or("PERMISSION_DENIED")
    }
}

fn state_directory(
    app: &Dir,
    subject: &InstanceRecord,
    scope: StateScope,
    create: bool,
) -> InspectionResult<Option<(Dir, &'static str)>> {
    match scope {
        StateScope::Instance => Ok(Some((
            open_directory(&open_directory(app, "instances")?, &subject.instance_id)?,
            "state.json",
        ))),
        StateScope::App => {
            if missing(app, "state")? && !create {
                return Ok(None);
            }
            Ok(Some((
                if create {
                    ensure_directory(app, "state")?
                } else {
                    open_directory(app, "state")?
                },
                "app.json",
            )))
        }
    }
}

fn current_state(
    app: &Dir,
    subject: &InstanceRecord,
    scope: StateScope,
) -> InspectionResult<StateRecord> {
    if let Some((directory, filename)) = state_directory(app, subject, scope, false)? {
        if !missing(&directory, filename)? {
            let state: StateRecord = serde_json::from_value(read_json(&directory, filename)?)
                .map_err(|_| "INVALID_RECORD")?;
            if state.generation == 0 || state.generation > MAX_GENERATION {
                return Err("INVALID_RECORD");
            }
            if state.schema_version != subject.schema_version {
                return Err("DATA_SCHEMA_MISMATCH");
            }
            return Ok(state);
        }
    }
    Ok(StateRecord {
        format_version: 1,
        schema_version: subject.schema_version,
        generation: 0,
        value: Value::Null,
    })
}

pub fn read_state(
    data_root: &Path,
    subject: &InstanceRecord,
    scope: StateScope,
) -> InspectionResult<StateRecord> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, state_permission(scope))?;
    current_state(&app, subject, scope)
}

pub fn write_state(
    data_root: &Path,
    subject: &InstanceRecord,
    scope: StateScope,
    expected_generation: u64,
    value: Value,
) -> InspectionResult<StateRecord> {
    parameters::bounded_json(&value, "INVALID_PARAMS")?;
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, state_permission(scope))?;
    let previous = current_state(&app, subject, scope)?;
    if expected_generation != previous.generation {
        return Err("GENERATION_CONFLICT");
    }
    if expected_generation >= MAX_GENERATION {
        return Err("STORAGE_LIMIT");
    }
    let next = StateRecord {
        format_version: 1,
        schema_version: subject.schema_version,
        generation: expected_generation + 1,
        value,
    };
    let encoded = serde_json::to_value(&next).map_err(|_| "INVALID_PARAMS")?;
    parameters::bounded_json(&encoded, "INVALID_PARAMS")?;
    capacity(&root, MAX_MANIFEST_BYTES)?;
    let (directory, filename) = state_directory(&app, subject, scope, true)?.ok_or("MINIAPP_IO")?;
    write_json(&app, &directory, filename, &encoded)?;
    Ok(next)
}
