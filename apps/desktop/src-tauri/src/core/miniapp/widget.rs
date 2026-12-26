// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{attachments::AssetResponse, parameters::bounded_json, InspectionResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use url::Url;

#[derive(Debug, Clone)]
pub struct WidgetShell {
    pub nonce: String,
    pub url: String,
    pub body: Arc<[u8]>,
    guest_origin: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WidgetMessage {
    pub channel: String,
    pub nonce: String,
    pub payload: WidgetAction,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum WidgetAction {
    Drag,
    Close,
    Move { direction: Direction },
    Style { radius: f64 },
    Ready { radius: f64 },
    Rpc { request: Value },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Left,
    Right,
    Up,
    Down,
}

impl WidgetShell {
    pub fn new(
        title: &str,
        locale: &str,
        theme: Value,
        guest_url: &str,
        guest_nonce: &str,
    ) -> InspectionResult<Self> {
        bounded_json(&theme, "INVALID_PARAMS")?;
        let nonce = uuid::Uuid::new_v4().to_string();
        let url = format!("https://miniapp-shell-{nonce}.invalid/index.html");
        let guest_origin = Url::parse(guest_url)
            .map_err(|_| "INVALID_DOCUMENT")?
            .origin()
            .ascii_serialization();
        let locale = if locale == "zh-CN" { "zh-CN" } else { "en-US" };
        let labels: Value =
            serde_json::from_str(include_str!("../../../../src/i18n/miniappChrome.json"))
                .map_err(|_| "INVALID_DOCUMENT")?;
        let data = serde_json::to_string(&json!({"nonce":nonce,"title":title,"locale":locale,"labels":labels[locale],"theme":theme,"guestUrl":guest_url,"guestNonce":guest_nonce}))
            .map_err(|_| "INVALID_DOCUMENT")?
            .replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;");
        let tokens = format!(
            "{}\n{}",
            include_str!("../../../../src/styles/tokens/primitive.css"),
            include_str!("../../../../src/styles/tokens/semantic.css")
        )
        .replace("@theme", ":root");
        let html = include_str!("../../../../src/components/miniapps/widgetShell.html")
            .replacen("<style>", &format!("<style>{tokens}</style><style>"), 1)
            .replacen(
                "</body>",
                &format!(
                    "<script data-widget-shell=\"{data}\">{}</script></body>",
                    include_str!("../../../../src/components/miniapps/widgetShell.js")
                ),
                1,
            );
        Ok(Self {
            nonce,
            url,
            body: html.into_bytes().into(),
            guest_origin,
        })
    }

    pub fn asset(&self) -> AssetResponse {
        AssetResponse {
            path: "index.html".into(), body: self.body.clone(),
            csp: format!("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src {}; connect-src 'none'; img-src 'none'; font-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'", self.guest_origin),
            connection_allowlist: format!("(\"{}/*\");webrtc=block;redirects=block", self.guest_origin),
        }
    }
}
