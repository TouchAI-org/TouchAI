// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConversationReference {
    pub format_version: u32,
    pub app_id: String,
    pub revision_id: String,
    pub instance_id: String,
    pub entry_id: String,
    pub mode: String,
    pub invocation_id: String,
    pub conversation_id: String,
    pub checkpoint_id: String,
    pub title: String,
    pub parameters: Value,
    pub fixed_bindings: Value,
    pub schema_version: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConversationCheckpoint {
    format_version: u32,
    checkpoint_id: String,
    title: String,
    pub instance: InstanceRecord,
    pub state: StateRecord,
}

impl ConversationCheckpoint {
    pub(super) fn reference(&self) -> InspectionResult<ConversationReference> {
        let instance = &self.instance;
        if instance.mode != "conversation_app" {
            return Err("MODE_UNSUPPORTED");
        }
        identity(&self.checkpoint_id)?;
        Ok(ConversationReference {
            format_version: 1,
            app_id: instance.app_id.clone(),
            revision_id: instance.revision_id.clone(),
            instance_id: instance.instance_id.clone(),
            entry_id: instance.entry_id.clone(),
            mode: instance.mode.clone(),
            invocation_id: instance.invocation_id.clone().ok_or("INVALID_RECORD")?,
            conversation_id: instance.conversation_id.clone().ok_or("INVALID_RECORD")?,
            checkpoint_id: self.checkpoint_id.clone(),
            title: self.title.clone(),
            parameters: instance.parameters.clone(),
            fixed_bindings: instance.fixed_bindings.clone(),
            schema_version: instance.schema_version,
        })
    }
}

pub(super) fn read_checkpoint(
    app: &Dir,
    instance_id: &str,
) -> InspectionResult<ConversationCheckpoint> {
    let instance = open_directory(&open_directory(app, "instances")?, instance_id)?;
    let directory = open_directory(&instance, "checkpoints")?;
    serde_json::from_value(read_json(&directory, "initial.json")?).map_err(|_| "INVALID_RECORD")
}

pub fn create_conversation_reference(
    data_root: &Path,
    subject: &InstanceRecord,
) -> InspectionResult<ConversationReference> {
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    if subject.mode != "conversation_app" {
        return Err("MODE_UNSUPPORTED");
    }
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    let installed = load_app(&app, &subject.app_id, &mut budget())?;
    if !installed.record.enabled {
        return Err("APP_DISABLED");
    }
    if installed.record.active_revision != subject.revision_id {
        return Err("STALE_RESULT");
    }
    if read_instance(&app, &subject.app_id, &subject.instance_id)? != *subject {
        return Err("INVALID_RECORD");
    }
    let instance = open_directory(&open_directory(&app, "instances")?, &subject.instance_id)?;
    if !missing(&instance, "checkpoints")? {
        let directory = open_directory(&instance, "checkpoints")?;
        if !missing(&directory, "initial.json")? {
            let saved = read_checkpoint(&app, &subject.instance_id)?;
            if saved.instance != *subject {
                return Err("INVALID_RECORD");
            }
            return saved.reference();
        }
    }
    let title = installed.package.manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == subject.entry_id))
        .and_then(|entry| entry["title"].as_str())
        .ok_or("INVALID_RECORD")?
        .to_owned();
    let checkpoint = ConversationCheckpoint {
        format_version: 1,
        checkpoint_id: Uuid::new_v4().to_string(),
        title,
        instance: subject.clone(),
        state: current_state(&app, subject, StateScope::Instance)?,
    };
    let reference = checkpoint.reference()?;
    let encoded = serde_json::to_value(&checkpoint).map_err(|_| "INVALID_RECORD")?;
    parameters::bounded_json(&encoded, "INVALID_PARAMS")?;
    capacity(&root, MAX_MANIFEST_BYTES)?;
    let directory = ensure_directory(&instance, "checkpoints")?;
    write_json(&app, &directory, "initial.json", &encoded)?;
    Ok(reference)
}

pub fn read_conversation_reference(
    data_root: &Path,
    reference: &ConversationReference,
    conversation_id: &str,
) -> InspectionResult<ConversationCheckpoint> {
    if reference.format_version != 1 {
        return Err("UNSUPPORTED_RECORD");
    }
    if reference.conversation_id != conversation_id {
        return Err("CONVERSATION_REQUIRED");
    }
    identity(&reference.app_id)?;
    identity(&reference.instance_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &reference.app_id)?;
    let saved = read_checkpoint(&app, &reference.instance_id)?;
    if saved.reference() != Ok(reference.clone())
        || read_instance(&app, &reference.app_id, &reference.instance_id)? != saved.instance
    {
        return Err("INVALID_RECORD");
    }
    Ok(saved)
}
