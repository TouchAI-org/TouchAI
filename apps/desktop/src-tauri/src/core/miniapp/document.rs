// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{parameters::bounded_json, InspectionResult};
use html5gum::{DefaultEmitter, Token, Tokenizer};
use serde_json::Value;

/// Insert only the host bootstrap. Security is enforced by native response headers.
pub fn prepare_document(source: &str, configuration: &Value) -> InspectionResult<String> {
    if source.is_empty() || source.len() > 1024 * 1024 {
        return Err("INVALID_DOCUMENT");
    }
    bounded_json(configuration, "INVALID_DOCUMENT")?;
    let mut emitter = DefaultEmitter::<usize>::new_with_span();
    emitter.naively_switch_states(true);
    let mut position = 0;
    let mut doctype = false;
    for (count, token) in Tokenizer::new_with_emitter(source, emitter).enumerate() {
        if count > 10000 {
            return Err("INVALID_DOCUMENT");
        }
        match token.map_err(|_| "INVALID_DOCUMENT")? {
            Token::Doctype(tag) => {
                doctype = true;
                position = tag.span.end;
            }
            Token::StartTag(tag) if tag.name.as_ref() == b"html" => position = tag.span.end,
            Token::StartTag(tag) if tag.name.as_ref() == b"head" => {
                position = tag.span.end;
                break;
            }
            Token::Comment(_) | Token::Error(_) => {}
            Token::String(text) if text.iter().all(|byte| byte.is_ascii_whitespace()) => {}
            _ => break,
        }
    }
    let data = serde_json::to_string(configuration)
        .map_err(|_| "INVALID_DOCUMENT")?
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let bootstrap = include_str!("../../../../src/components/miniapps/guest.js");
    let ui = include_str!(concat!(env!("OUT_DIR"), "/miniapp-ui.js"));
    let before = source.get(..position).ok_or("INVALID_DOCUMENT")?;
    let after = source.get(position..).ok_or("INVALID_DOCUMENT")?;
    Ok(format!(
        "{}{before}<script>{ui}</script><script data-miniapp-bootstrap=\"{data}\">{bootstrap}</script>{after}",
        if doctype { "" } else { "<!doctype html>" }
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn user_given_full_html_when_preparing_then_attributes_styles_and_scripts_are_preserved() {
        let html="<!DOCTYPE html><html lang=zh-CN><head data-test=1><title>App</title><style>body{margin:20px}</style><script>window.appRan=true</script></head><body><form><input value=3></form></body></html>";
        let result = prepare_document(
            html,
            &json!({"nonce":"test","parameters":{},"bindTheme":false}),
        )
        .unwrap();
        assert!(result.starts_with("<!DOCTYPE html><html lang=zh-CN><head data-test=1><script"));
        assert!(
            result.contains("<style>body{margin:20px}</style><script>window.appRan=true</script>")
        );
        assert!(result.ends_with("<body><form><input value=3></form></body></html>"));
    }

    #[test]
    fn user_given_hostile_parameter_text_when_preparing_then_it_remains_bootstrap_data() {
        let result = prepare_document(
            "<body>Demo</body>",
            &json!({"nonce":"test","parameters":{"value":"\"</script><script>alert(1)</script>&"}}),
        )
        .unwrap();
        assert!(result.starts_with("<!doctype html><script>"));
        assert!(!result.contains("<script>alert(1)</script>"));
        assert!(result.contains("&lt;/script&gt;"));
    }

    #[test]
    fn user_given_comments_or_fake_head_text_when_preparing_then_bootstrap_precedes_executable_content(
    ) {
        let source="<!doctype html><!-- <head> --><html><script>const s='<head>';</script><body>Hello</body>";
        let result = prepare_document(source, &json!({"nonce":"test","parameters":{}})).unwrap();
        assert!(result.find("data-miniapp-bootstrap").unwrap() < result.find("const s=").unwrap());
        assert!(result.contains("<!-- <head> -->"));
        assert_eq!(
            prepare_document(&"x".repeat(1024 * 1024 + 1), &json!({})).unwrap_err(),
            "INVALID_DOCUMENT"
        );
    }
}
