// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::super::super::files::{FileSnapshot, MAX_FILE_BYTES, MAX_VIEW_FILES};
use super::*;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SelectedInput {
    pub id: String,
    pub name: String,
    pub kind: String,
}

impl SelectedInput {
    pub fn validate(&self) -> InspectionResult<()> {
        if self.id.is_empty()
            || self.id.len() > 128
            || self.id.chars().any(char::is_control)
            || self.name.len() > 240
            || self.name.contains('/')
            || !["file", "image"].contains(&self.kind.as_str())
        {
            return Err("INVALID_PARAMS");
        }
        manifest::resource(&self.name).map_err(|_| "INVALID_PARAMS")
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SavedInput {
    id: String,
    name: String,
    kind: String,
    digest: String,
    size: usize,
}

fn saved(value: &Value) -> InspectionResult<SavedInput> {
    let file: SavedInput = serde_json::from_value(value.clone()).map_err(|_| "INVALID_RECORD")?;
    SelectedInput {
        id: file.id.clone(),
        name: file.name.clone(),
        kind: file.kind.clone(),
    }
    .validate()
    .map_err(|_| "INVALID_RECORD")?;
    digest(&file.digest).map_err(|_| "INVALID_RECORD")?;
    if file.size > MAX_FILE_BYTES {
        return Err("FILE_LIMIT");
    }
    Ok(file)
}

pub(super) fn canonical(
    input: &Option<LaunchInput>,
    files: &[FileSnapshot],
) -> InspectionResult<Option<LaunchInput>> {
    let Some(input) = input else {
        return if files.is_empty() {
            Ok(None)
        } else {
            Err("INPUT_UNSUPPORTED")
        };
    };
    if input.files.len() != files.len() {
        return Err("INPUT_UNSUPPORTED");
    }
    if files.len() > MAX_VIEW_FILES {
        return Err("FILE_LIMIT");
    }
    let mut ids = std::collections::BTreeSet::new();
    let mut values = Vec::new();
    for (value, file) in input.files.iter().zip(files) {
        let selected: SelectedInput =
            serde_json::from_value(value.clone()).map_err(|_| "INVALID_PARAMS")?;
        selected.validate()?;
        if selected.name != file.name || !ids.insert(selected.id.clone()) {
            return Err("INVALID_PARAMS");
        }
        if file.bytes.len() > MAX_FILE_BYTES {
            return Err("FILE_LIMIT");
        }
        values.push(
            serde_json::to_value(SavedInput {
                id: selected.id,
                name: selected.name,
                kind: selected.kind,
                digest: format!("sha256:{}", file.hash()),
                size: file.bytes.len(),
            })
            .map_err(|_| "INVALID_RECORD")?,
        );
    }
    Ok(Some(LaunchInput {
        text: input.text.clone(),
        files: values,
    }))
}

pub(super) fn validate(input: &Option<LaunchInput>) -> InspectionResult<()> {
    let Some(input) = input else {
        return Ok(());
    };
    if input.files.len() > MAX_VIEW_FILES
        || input.text.as_ref().is_some_and(|text| text.len() > 65536)
    {
        return Err("INVALID_RECORD");
    }
    let mut ids = std::collections::BTreeSet::new();
    for value in &input.files {
        if !ids.insert(saved(value)?.id) {
            return Err("INVALID_RECORD");
        }
    }
    Ok(())
}

pub(super) fn write(
    directory: &Dir,
    input: &Option<LaunchInput>,
    files: &[FileSnapshot],
) -> InspectionResult<()> {
    if files.is_empty() {
        return Ok(());
    }
    let input = input.as_ref().ok_or("INVALID_RECORD")?;
    let directory = ensure_directory(directory, "inputs")?;
    for (value, file) in input.files.iter().zip(files) {
        let record = saved(value)?;
        let name = digest(&record.digest)?;
        if missing(&directory, name)? {
            write_new(&directory, name, &file.bytes)?;
        }
    }
    sync_directory(&directory)
}

pub(super) fn read(app: &Dir, subject: &InstanceRecord) -> InspectionResult<Vec<FileSnapshot>> {
    validate(&subject.input)?;
    let Some(input) = &subject.input else {
        return Ok(Vec::new());
    };
    if input.files.is_empty() {
        return Ok(Vec::new());
    }
    let directory = open_directory(
        &open_directory(&open_directory(app, "instances")?, &subject.instance_id)?,
        "inputs",
    )?;
    input
        .files
        .iter()
        .map(|value| {
            let record = saved(value)?;
            let name = digest(&record.digest)?;
            let bytes = read_resource(
                &directory,
                name,
                name,
                MAX_FILE_BYTES as u64,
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
            let file = FileSnapshot {
                name: record.name,
                bytes: bytes.into(),
            };
            if file.bytes.len() != record.size || format!("sha256:{}", file.hash()) != record.digest
            {
                return Err("FILE_CHANGED");
            }
            Ok(file)
        })
        .collect()
}
