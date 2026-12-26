// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{
    parameters::{bounded_json, ParameterResolver},
    InspectionResult, PackageCandidate,
};
use serde_json::Value;
use std::{collections::HashSet, sync::OnceLock};
use unicode_normalization::is_nfc;

fn text<'a>(value: &'a Value) -> InspectionResult<&'a str> {
    value.as_str().ok_or("INVALID_MANIFEST")
}

fn range(value: &Value) -> InspectionResult<node_semver::Range> {
    text(value)?.parse().map_err(|_| "INVALID_MANIFEST")
}

fn unique<'a>(values: impl Iterator<Item = &'a Value>) -> InspectionResult<()> {
    let mut seen = HashSet::new();
    for value in values {
        if !seen.insert(text(value)?) {
            return Err("INVALID_MANIFEST");
        }
    }
    Ok(())
}

pub(super) fn title(value: &Value) -> InspectionResult<()> {
    let value = text(value)?;
    if value.is_empty() || value.chars().count() > 160 {
        return Err("INVALID_MANIFEST");
    }
    // Match ECMAScript String.trim rather than Rust's broader Unicode whitespace.
    if value.trim_matches(|c| {
        matches!(c,
            '\u{0009}'..='\u{000d}' | '\u{0020}' | '\u{00a0}' | '\u{1680}' |
            '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' |
            '\u{205f}' | '\u{3000}' | '\u{feff}'
        )
    }) != value
    {
        return Err("INVALID_MANIFEST");
    }
    Ok(())
}

pub(super) fn resource(path: &str) -> InspectionResult<()> {
    if path.is_empty()
        || path.encode_utf16().count() > 240
        || !is_nfc(path)
        || path
            .chars()
            .any(|c| c < ' ' || c == '\u{7f}' || "\\:%?#<>\"|*".contains(c))
    {
        return Err("INVALID_MANIFEST");
    }
    for segment in path.split('/') {
        let basename = segment
            .split('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let device = matches!(basename.as_str(), "con" | "prn" | "aux" | "nul")
            || ["com", "lpt"].iter().any(|prefix| {
                basename.strip_prefix(prefix).is_some_and(|suffix| {
                    suffix.chars().count() == 1
                        && suffix
                            .chars()
                            .all(|c| c.is_ascii_digit() || "¹²³".contains(c))
                })
            });
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.ends_with(['.', ' '])
            || device
        {
            return Err("INVALID_MANIFEST");
        }
    }
    Ok(())
}

pub fn validate(package: &PackageCandidate) -> InspectionResult<()> {
    static SHAPE: OnceLock<InspectionResult<jsonschema::Validator>> = OnceLock::new();
    let validator = SHAPE
        .get_or_init(|| {
            let schema: Value = serde_json::from_str(include_str!("manifest.schema.json"))
                .map_err(|_| "INVALID_MANIFEST")?;
            jsonschema::options()
                .with_draft(jsonschema::Draft::Draft202012)
                .build(&schema)
                .map_err(|_| "INVALID_MANIFEST")
        })
        .as_ref()
        .map_err(|code| *code)?;
    let m = &package.manifest;
    bounded_json(m, "INVALID_MANIFEST")?;
    if !validator.is_valid(m) || package.files.len() > 1000 {
        return Err("INVALID_MANIFEST");
    }
    title(&m["name"])?;
    if let Some(settings) = m["contributes"].get("settings") {
        ParameterResolver::new(&settings["schema"], settings.get("defaults"))
            .map_err(|_| "INVALID_MANIFEST")?;
    }
    if let Some(extensions) = m.get("extensions") {
        let names = extensions.as_object().ok_or("INVALID_MANIFEST")?;
        if serde_json::to_vec(extensions)
            .map_err(|_| "INVALID_MANIFEST")?
            .len()
            > 16384
            || names.keys().any(|name| {
                [
                    "org.touchai",
                    "org.touch-ai",
                    "com.touchai",
                    "com.touch-ai",
                    "touchai",
                ]
                .iter()
                .any(|reserved| name == reserved || name.starts_with(&format!("{reserved}.")))
            })
        {
            return Err("INVALID_MANIFEST");
        }
    }
    if let Some(network) = m.get("network") {
        if !m["permissions"].as_array().is_some_and(|permissions| {
            permissions
                .iter()
                .any(|permission| permission == "network:request")
        }) || network["origins"].as_array().is_none_or(|origins| {
            origins.iter().any(|origin| {
                origin
                    .as_str()
                    .is_none_or(|origin| !super::network::valid_origin(origin))
            })
        }) {
            return Err("INVALID_MANIFEST");
        }
    }
    let version = text(&m["version"])?;
    let parsed_version = semver::Version::parse(version).map_err(|_| "INVALID_MANIFEST")?;
    // npm semver.valid omits build metadata and bounds numeric release components.
    if parsed_version.to_string() != version
        || !parsed_version.build.is_empty()
        || [
            parsed_version.major,
            parsed_version.minor,
            parsed_version.patch,
        ]
        .into_iter()
        .any(|component| component > 9_007_199_254_740_991)
    {
        return Err("INVALID_MANIFEST");
    }
    range(&m["hostApi"])?;
    for key in ["requires", "optional"] {
        if let Some(dependencies) = m[key].as_object() {
            for (name, required) in dependencies {
                range(required)?;
                if key == "requires" && m["optional"].get(name).is_some() {
                    return Err("INVALID_MANIFEST");
                }
            }
        }
    }
    let mut filenames = HashSet::new();
    for file in &package.files {
        resource(file)?;
        if !filenames.insert(file.to_lowercase()) {
            return Err("INVALID_MANIFEST");
        }
    }
    let entries = m["contributes"]["entries"]
        .as_array()
        .ok_or("INVALID_MANIFEST")?;
    unique(entries.iter().map(|entry| &entry["id"]))?;
    for entry in entries {
        title(&entry["title"])?;
        let surfaces = entry["modes"].as_object().ok_or("INVALID_MANIFEST")?;
        if !surfaces.contains_key(text(&entry["defaultMode"])?) {
            return Err("INVALID_MANIFEST");
        }
        for surface in surfaces.values() {
            let path = text(&surface["entry"])?;
            resource(path)?;
            if !package.files.iter().any(|file| file == path)
                || !(path.to_ascii_lowercase().ends_with(".html")
                    || path.to_ascii_lowercase().ends_with(".htm"))
            {
                return Err("INVALID_MANIFEST");
            }
        }
        if let Some(parameters) = entry.get("parameters") {
            ParameterResolver::new(&parameters["schema"], parameters.get("defaults"))
                .map_err(|_| "INVALID_MANIFEST")?;
        }
        if let Some(value) = entry.get("monitor") {
            let definition: super::monitor_protocol::MonitorDefinition =
                serde_json::from_value(value.clone()).map_err(|_| "INVALID_MANIFEST")?;
            definition.validate(&entry["parameters"]["schema"])?;
            let permissions = m["permissions"].as_array().ok_or("INVALID_MANIFEST")?;
            if !["network:request", "monitors:run"]
                .iter()
                .all(|permission| permissions.iter().any(|value| value == permission))
                || m.get("network").is_none()
                || (definition.alert.is_some()
                    && !permissions
                        .iter()
                        .any(|value| value == "notifications:send"))
            {
                return Err("INVALID_MANIFEST");
            }
        }
    }
    if let Some(search) = m["contributes"]["search"].as_array() {
        unique(search.iter().map(|entry| &entry["id"]))?;
        for contribution in search {
            let target = entries
                .iter()
                .find(|entry| entry["id"] == contribution["entryId"])
                .ok_or("INVALID_MANIFEST")?;
            if target["modes"].get(text(&contribution["mode"])?).is_none() {
                return Err("INVALID_MANIFEST");
            }
        }
    }
    Ok(())
}

pub fn compatible(manifest: &Value) -> InspectionResult<()> {
    let inventory: Value = serde_json::from_str(include_str!(
        "../../../../src/modules/miniapps/host.v1.json"
    ))
    .map_err(|_| "HOST_INCOMPATIBLE")?;
    let host: node_semver::Version = text(&inventory["apiVersion"])?
        .parse()
        .map_err(|_| "HOST_INCOMPATIBLE")?;
    if !host.satisfies(&range(&manifest["hostApi"])?)
        || manifest["requires"].as_object().is_some_and(|services| {
            services.iter().any(|(name, required)| {
                inventory["services"][name]
                    .as_str()
                    .and_then(|value| value.parse::<node_semver::Version>().ok())
                    .zip(range(required).ok())
                    .is_none_or(|(version, requirement)| !version.satisfies(&requirement))
            })
        })
    {
        return Err("HOST_INCOMPATIBLE");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn user_given_implemented_services_when_installing_then_supported_ranges_are_accepted() {
        for name in [
            "storage.instance",
            "storage.app",
            "configuration.read",
            "configuration.subscribe",
            "theme.tokens",
            "theme.snapshot",
            "surface.open",
        ] {
            assert!(
                compatible(&serde_json::json!({"hostApi":"^1.0.0","requires":{name:"^1.0.0"}}))
                    .is_ok(),
                "{name}"
            );
            assert_eq!(
                compatible(&serde_json::json!({"hostApi":"^1.0.0","requires":{name:"^2.0.0"}})),
                Err("HOST_INCOMPATIBLE")
            );
        }
        assert_eq!(
            compatible(&serde_json::json!({"hostApi":"^1.0.0","requires":{"missing.service":"*"}})),
            Err("HOST_INCOMPATIBLE")
        );
    }
    #[test]
    fn user_gets_the_same_manifest_and_host_decisions_from_native_and_frontend_validation() {
        let corpus: Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/miniapps/manifests.v1.json"
        ))
        .unwrap();
        for case in corpus["cases"].as_array().unwrap() {
            let package = PackageCandidate {
                package_path: String::new(),
                digest: String::new(),
                manifest: case["manifest"].clone(),
                files: serde_json::from_value(case["files"].clone()).unwrap(),
                total_bytes: 0,
            };
            assert_eq!(
                validate(&package).is_ok(),
                case["valid"].as_bool().unwrap(),
                "{}",
                case["name"]
            );
            if case["valid"] == true {
                assert_eq!(
                    compatible(&package.manifest).is_ok(),
                    case["compatible"].as_bool().unwrap(),
                    "{}",
                    case["name"]
                );
            }
        }
    }
}
