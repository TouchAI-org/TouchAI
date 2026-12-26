// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use serde_json::{json, Map, Value};

type Result<T> = std::result::Result<T, &'static str>;
const MAX_JSON_BYTES: usize = 256 * 1024;

/// Match the frontend JSON boundary before a validator or serializer sees input.
pub fn bounded_json(value: &Value, error: &'static str) -> Result<()> {
    fn visit(value: &Value, depth: usize, nodes: &mut usize, bytes: &mut usize) -> bool {
        *nodes += 1;
        if depth > 32 || *nodes > 10_000 || *bytes > MAX_JSON_BYTES {
            return false;
        }
        match value {
            Value::String(text) => *bytes += text.len(),
            Value::Array(values) => {
                for child in values {
                    if !visit(child, depth + 1, nodes, bytes) {
                        return false;
                    }
                }
            }
            Value::Object(values) => {
                for (key, child) in values {
                    if key.is_empty()
                        || key.encode_utf16().count() > 128
                        || matches!(key.as_str(), "__proto__" | "prototype" | "constructor")
                        || key.chars().any(|c| c < ' ' || c == '\u{7f}')
                    {
                        return false;
                    }
                    *bytes += key.len();
                    if !visit(child, depth + 1, nodes, bytes) {
                        return false;
                    }
                }
            }
            _ => {}
        }
        *bytes <= MAX_JSON_BYTES
    }
    if !visit(value, 0, &mut 0, &mut 0)
        || serde_json::to_vec(value).map_err(|_| error)?.len() > MAX_JSON_BYTES
    {
        return Err(error);
    }
    Ok(())
}

fn object<'a>(value: &'a Value, error: &'static str) -> Result<&'a Map<String, Value>> {
    bounded_json(value, error)?;
    value.as_object().ok_or(error)
}

/// This is a supported-keyword policy, not a JSON Schema evaluator.
fn supported_schema(schema: &Value, depth: usize, nodes: &mut usize) -> Result<()> {
    *nodes += 1;
    if depth > 12 || *nodes > 256 {
        return Err("INVALID_SCHEMA");
    }
    let fields = schema.as_object().ok_or("INVALID_SCHEMA")?;
    let kind = schema["type"].as_str().ok_or("INVALID_SCHEMA")?;
    let keys: &[&str] = match kind {
        "object" => &[
            "properties",
            "required",
            "additionalProperties",
            "minProperties",
            "maxProperties",
        ],
        "array" => &["items", "minItems", "maxItems", "uniqueItems"],
        "string" => &["minLength", "maxLength", "enum", "const"],
        "number" | "integer" => &[
            "minimum",
            "maximum",
            "exclusiveMinimum",
            "exclusiveMaximum",
            "multipleOf",
            "enum",
            "const",
        ],
        "boolean" | "null" => &["enum", "const"],
        _ => return Err("INVALID_SCHEMA"),
    };
    if fields.keys().any(|key| {
        !["$schema", "type", "title", "description"].contains(&key.as_str())
            && !keys.contains(&key.as_str())
    }) {
        return Err("INVALID_SCHEMA");
    }
    if let Some(version) = fields.get("$schema") {
        if version != "https://json-schema.org/draft/2020-12/schema" {
            return Err("INVALID_SCHEMA");
        }
    }
    if let Some(values) = fields.get("enum") {
        let values = values.as_array().ok_or("INVALID_SCHEMA")?;
        if values.is_empty()
            || values.len() > 128
            || values
                .iter()
                .any(|value| value.is_object() || value.is_array())
            || values.iter().enumerate().any(|(index, value)| {
                values[..index].iter().any(|other| {
                    value == other
                        || (value.is_number()
                            && other.is_number()
                            && value.as_f64() == other.as_f64())
                })
            })
        {
            return Err("INVALID_SCHEMA");
        }
    }
    if fields
        .get("const")
        .is_some_and(|value| value.is_object() || value.is_array())
    {
        return Err("INVALID_SCHEMA");
    }
    if kind == "object" {
        if fields.get("additionalProperties") != Some(&Value::Bool(false)) {
            return Err("INVALID_SCHEMA");
        }
        let properties = schema["properties"].as_object().ok_or("INVALID_SCHEMA")?;
        if properties.len() > 128 {
            return Err("INVALID_SCHEMA");
        }
        if let Some(required) = fields.get("required") {
            for name in required.as_array().ok_or("INVALID_SCHEMA")? {
                if !properties.contains_key(name.as_str().ok_or("INVALID_SCHEMA")?) {
                    return Err("INVALID_SCHEMA");
                }
            }
        }
        for child in properties.values() {
            supported_schema(child, depth + 1, nodes)?;
        }
    }
    if kind == "array" {
        supported_schema(&schema["items"], depth + 1, nodes)?;
    }
    Ok(())
}

pub struct ParameterResolver {
    validator: jsonschema::Validator,
    defaults: Map<String, Value>,
}

impl ParameterResolver {
    pub fn new(schema: &Value, defaults: Option<&Value>) -> Result<Self> {
        object(schema, "INVALID_SCHEMA")?;
        if schema["type"] != "object" {
            return Err("INVALID_SCHEMA");
        }
        supported_schema(schema, 0, &mut 0)?;
        let empty = json!({});
        let defaults = object(defaults.unwrap_or(&empty), "INVALID_SCHEMA")?.clone();
        let options = jsonschema::options()
            .with_draft(jsonschema::Draft::Draft202012)
            .should_validate_formats(false);
        // File/HTTP retrieval is compiled out; the policy also rejects every reference keyword.
        let validator = options.build(schema).map_err(|_| "INVALID_SCHEMA")?;
        let mut partial = schema.clone();
        partial["required"] = json!([]);
        partial["minProperties"] = json!(0);
        let partial = options.build(&partial).map_err(|_| "INVALID_SCHEMA")?;
        if !partial.is_valid(&Value::Object(defaults.clone())) {
            return Err("INVALID_SCHEMA");
        }
        Ok(Self {
            validator,
            defaults,
        })
    }

    pub fn resolve(&self, arguments: Option<&Value>, fixed: Option<&Value>) -> Result<Value> {
        let empty = json!({});
        let arguments = object(arguments.unwrap_or(&empty), "INVALID_PARAMS")?;
        let fixed = object(fixed.unwrap_or(&empty), "INVALID_PARAMS")?;
        if fixed.keys().any(|key| arguments.contains_key(key)) {
            return Err("FIXED_PARAM");
        }
        let mut resolved = self.defaults.clone();
        resolved.extend(arguments.clone());
        resolved.extend(fixed.clone());
        let resolved = Value::Object(resolved);
        bounded_json(&resolved, "INVALID_PARAMS")?;
        if !self.validator.is_valid(&resolved) {
            return Err("INVALID_PARAMS");
        }
        Ok(resolved)
    }
}

#[cfg(test)]
#[path = "parameters_tests.rs"]
mod tests;
