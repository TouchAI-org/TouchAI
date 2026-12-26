// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{network, parameters::bounded_json, InspectionResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonitorDefinition {
    pub url_parameter: String,
    pub interval_seconds: u32,
    pub alert: Option<MonitorAlert>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonitorAlert {
    pub pointer: String,
    pub operator: String,
    pub parameter: String,
    pub message: String,
}

impl MonitorDefinition {
    pub fn validate(&self, schema: &Value) -> InspectionResult<()> {
        if !(60..=86400).contains(&self.interval_seconds)
            || self.url_parameter.is_empty()
            || self.url_parameter.chars().count() > 128
            || schema["properties"][&self.url_parameter]["type"] != "string"
        {
            return Err("INVALID_MANIFEST");
        }
        if let Some(alert) = &self.alert {
            let kind = schema["properties"][&alert.parameter]["type"]
                .as_str()
                .ok_or("INVALID_MANIFEST")?;
            if alert.pointer.chars().count() > 256
                || (!alert.pointer.is_empty() && !alert.pointer.starts_with('/'))
                || alert
                    .pointer
                    .split('~')
                    .skip(1)
                    .any(|part| !part.starts_with(['0', '1']))
                || !["eq", "gte", "lte"].contains(&alert.operator.as_str())
                || alert.parameter.is_empty()
                || alert.parameter.chars().count() > 128
                || !["string", "number", "integer", "boolean"].contains(&kind)
                || (alert.operator != "eq" && !["number", "integer"].contains(&kind))
                || alert.message.is_empty()
                || alert.message.chars().count() > 160
                || alert.message.chars().any(char::is_control)
            {
                return Err("INVALID_MANIFEST");
            }
        }
        Ok(())
    }

    pub fn request(
        &self,
        parameters: &Value,
        origins: &[String],
    ) -> InspectionResult<network::HttpRequest> {
        let request = network::HttpRequest {
            url: parameters[&self.url_parameter]
                .as_str()
                .ok_or("INVALID_PARAMS")?
                .into(),
            method: "GET".into(),
            body: None,
        };
        request.validate(origins)?;
        Ok(request)
    }

    pub fn alert_matches(&self, data: &Value, parameters: &Value) -> InspectionResult<bool> {
        bounded_json(data, "MONITOR_RESPONSE_INVALID")?;
        let Some(alert) = &self.alert else {
            return Ok(false);
        };
        let actual = data
            .pointer(&alert.pointer)
            .ok_or("MONITOR_RESPONSE_INVALID")?;
        let expected = parameters.get(&alert.parameter).ok_or("INVALID_PARAMS")?;
        match alert.operator.as_str() {
            "eq" if (actual.is_boolean() && expected.is_boolean())
                || (actual.is_string() && expected.is_string())
                || (actual.is_number() && expected.is_number()) =>
            {
                Ok(actual == expected
                    || (actual.is_number()
                        && expected.is_number()
                        && actual.as_f64() == expected.as_f64()))
            }
            "gte" | "lte" => {
                let actual = actual.as_f64().ok_or("MONITOR_RESPONSE_INVALID")?;
                let expected = expected.as_f64().ok_or("INVALID_PARAMS")?;
                Ok(if alert.operator == "gte" {
                    actual >= expected
                } else {
                    actual <= expected
                })
            }
            _ => Err("MONITOR_RESPONSE_INVALID"),
        }
    }

    pub fn delay_seconds(&self, failures: u32) -> u64 {
        let interval = u64::from(self.interval_seconds);
        interval
            .saturating_mul(1 << failures.min(4))
            .min(interval.max(900))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn user_given_a_declared_monitor_when_binding_parameters_then_only_the_declared_https_origin_is_requested(
    ) {
        let definition: MonitorDefinition = serde_json::from_value(json!({"urlParameter":"endpoint","intervalSeconds":60,"alert":{"pointer":"/price","operator":"gte","parameter":"threshold","message":"Threshold reached"}})).unwrap();
        let schema =
            json!({"properties":{"endpoint":{"type":"string"},"threshold":{"type":"number"}}});
        definition.validate(&schema).unwrap();
        let params = json!({"endpoint":"https://api.example.com/quote?symbol=TEST","threshold":42});
        let origins = vec!["https://api.example.com".into()];
        assert_eq!(
            definition.request(&params, &origins).unwrap().url,
            params["endpoint"]
        );
        assert!(definition
            .request(
                &json!({"endpoint":"https://other.example.com/private","threshold":42}),
                &origins
            )
            .is_err());
        assert_eq!(
            definition
                .alert_matches(&json!({"price":43}), &params)
                .unwrap(),
            true
        );
        assert_eq!(
            definition
                .alert_matches(&json!({"price":41}), &params)
                .unwrap(),
            false
        );
        assert!(definition
            .alert_matches(&json!({"error":"no quote"}), &params)
            .is_err());
    }

    #[test]
    fn user_given_reset_status_and_a_late_timer_when_evaluating_then_only_server_data_can_confirm_reset_and_failures_back_off(
    ) {
        let definition: MonitorDefinition = serde_json::from_value(json!({"urlParameter":"endpoint","intervalSeconds":60,"alert":{"pointer":"/resetConfirmed","operator":"eq","parameter":"confirmed","message":"Reset confirmed"}})).unwrap();
        let params = json!({"confirmed":true});
        assert!(!definition
            .alert_matches(&json!({"resetConfirmed":false,"resetAt":0}), &params)
            .unwrap());
        assert!(definition
            .alert_matches(&json!({"resetConfirmed":true}), &params)
            .unwrap());
        assert_eq!(
            definition
                .alert_matches(&json!({"resetConfirmed":"true"}), &params)
                .unwrap_err(),
            "MONITOR_RESPONSE_INVALID"
        );
        assert_eq!(definition.delay_seconds(0), 60);
        assert_eq!(definition.delay_seconds(1), 120);
        assert_eq!(definition.delay_seconds(20), 900);
    }
}
