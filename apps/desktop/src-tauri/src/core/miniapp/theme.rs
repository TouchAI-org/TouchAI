// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{parameters::bounded_json, InspectionResult};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;

const SHARED_TOKENS: &[&str] = &[
    "--touchai-color-text-primary",
    "--touchai-color-text-secondary",
    "--touchai-color-text-tertiary",
    "--touchai-color-border",
    "--touchai-color-border-subtle",
    "--touchai-color-surface-raised",
    "--touchai-color-primary",
    "--touchai-color-success",
    "--touchai-color-warning",
    "--touchai-color-danger",
    "--touchai-color-focus",
    "--touchai-radius-control",
    "--touchai-radius-card",
    "--touchai-font-sans",
    "--touchai-font-mono",
];
const PUBLIC_TOKENS: &[&str] = &[
    "--touchai-color-canvas",
    "--touchai-color-surface",
    "--touchai-color-text",
    "--touchai-color-text-muted",
    "--touchai-color-border",
    "--touchai-color-accent",
    "--touchai-color-focus",
    "--touchai-font-sans",
    "--touchai-font-mono",
    "--touchai-radius-control",
    "--touchai-radius-card",
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    contract_version: u8,
    revision: String,
    mode: String,
    locale: String,
    #[serde(rename = "reducedMotion")]
    _reduced_motion: bool,
    tokens: BTreeMap<String, String>,
}

fn bounded_value(value: &str) -> bool {
    !value.is_empty() && value.encode_utf16().count() <= 512
}

/// Bound the trusted host transport; the guest also validates values with its CSS parser.
pub fn validate_runtime_theme(theme: &Value) -> InspectionResult<()> {
    bounded_json(theme, "INVALID_PARAMS")?;
    let values = theme.as_object().ok_or("INVALID_PARAMS")?;
    if values.len() > SHARED_TOKENS.len() + 1 {
        return Err("INVALID_PARAMS");
    }
    for (name, value) in values {
        if name == "$miniapp" {
            let snapshot: Snapshot =
                serde_json::from_value(value.clone()).map_err(|_| "INVALID_PARAMS")?;
            if snapshot.contract_version != 1
                || !matches!(snapshot.mode.as_str(), "light" | "dark")
                || snapshot.revision.is_empty()
                || snapshot.revision.len() > 96
                || !snapshot
                    .revision
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
                || !(2..=32).contains(&snapshot.locale.len())
                || !snapshot
                    .locale
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                || snapshot.tokens.iter().any(|(name, value)| {
                    !PUBLIC_TOKENS.contains(&name.as_str()) || !bounded_value(value)
                })
            {
                return Err("INVALID_PARAMS");
            }
        } else if !SHARED_TOKENS.contains(&name.as_str())
            || value.as_str().is_none_or(|value| !bounded_value(value))
        {
            return Err("INVALID_PARAMS");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn user_given_versioned_preferences_when_opening_then_receives_a_bounded_public_theme() {
        assert!(validate_runtime_theme(&json!({"$miniapp":{"contractVersion":1,"revision":"theme-1","mode":"dark","locale":"zh-CN","reducedMotion":true,"tokens":{"--touchai-color-canvas":"#123456"}}})).is_ok());
        assert!(validate_runtime_theme(&json!({"--touchai-font-sans":"serif"})).is_ok());
        assert!(validate_runtime_theme(&json!({})).is_ok());
    }

    #[test]
    fn user_given_invalid_metadata_when_updating_then_no_partial_theme_is_accepted() {
        let snapshot = json!({"contractVersion":1,"revision":"theme-1","mode":"light","locale":"en-US","reducedMotion":false,"tokens":{}});
        for (key, value) in [
            ("contractVersion", json!(2)),
            ("reducedMotion", json!("yes")),
            ("mode", json!("auto")),
            ("locale", json!("en_US")),
            ("revision", json!("x".repeat(97))),
            ("extra", json!(true)),
            ("tokens", json!({"--private":"value"})),
            ("tokens", json!({"--touchai-font-sans":"x".repeat(513)})),
        ] {
            let mut invalid = snapshot.clone();
            invalid[key] = value;
            assert_eq!(
                validate_runtime_theme(&json!({"$miniapp":invalid})),
                Err("INVALID_PARAMS")
            );
        }
        assert_eq!(
            validate_runtime_theme(&json!({"--private":"value"})),
            Err("INVALID_PARAMS")
        );
    }
}
