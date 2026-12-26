use super::*;
use serde_json::{json, Value};

#[test]
fn user_gets_the_same_parameter_results_in_native_and_frontend_execution() {
    let corpus: Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/miniapps/parameters.v1.json"
    ))
    .expect("portable corpus");
    for case in corpus["cases"].as_array().expect("cases") {
        let profile = &corpus["profiles"][case["profile"].as_str().expect("profile")];
        let result = ParameterResolver::new(&profile["schema"], profile.get("defaults")).and_then(
            |resolver| resolver.resolve(case.get("arguments"), case.get("fixedBindings")),
        );
        if let Some(error) = case.get("error") {
            assert_eq!(
                result.unwrap_err(),
                error.as_str().expect("error"),
                "{}",
                case["name"]
            );
        } else {
            assert_eq!(
                result.expect("resolved"),
                case["expected"],
                "{}",
                case["name"]
            );
        }
    }
}

#[test]
fn user_cannot_pass_excessive_or_reserved_parameter_content_to_native_execution() {
    let schema = json!({"type":"object", "properties":{"text":{"type":"string"}}, "additionalProperties":false});
    let resolver = ParameterResolver::new(&schema, None).expect("resolver");
    for args in [
        json!({"text":"x".repeat(256 * 1024)}),
        json!({"__proto__": {}}),
    ] {
        assert_eq!(resolver.resolve(Some(&args), None), Err("INVALID_PARAMS"));
    }
    assert_eq!(
        resolver.resolve(Some(&json!({"text":"ok"})), None),
        Ok(json!({"text":"ok"}))
    );
}

#[test]
fn user_cannot_register_unsupported_or_ambiguous_parameter_schemas() {
    for property in [
        json!({"type":"string", "pattern":".*"}),
        json!({"type":["string","null"]}),
        json!({"type":"array"}),
        json!({"type":"object", "properties":{}, "additionalProperties":true}),
        json!({"type":"number", "minimum":"0"}),
        json!({"type":"boolean", "enum":[]}),
    ] {
        let schema =
            json!({"type":"object", "properties":{"value":property}, "additionalProperties":false});
        assert!(
            matches!(ParameterResolver::new(&schema, None), Err("INVALID_SCHEMA")),
            "{schema}"
        );
    }
    let undeclared = json!({"type":"object", "properties":{}, "required":["missing"], "additionalProperties":false});
    assert!(matches!(
        ParameterResolver::new(&undeclared, None),
        Err("INVALID_SCHEMA")
    ));
}
