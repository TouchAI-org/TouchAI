// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::InspectionResult;
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NotificationRequest {
    pub body: String,
}
impl NotificationRequest {
    pub fn validate(&self) -> InspectionResult<()> {
        if self.body.trim().is_empty()
            || self.body.len() > 4096
            || self.body.chars().count() > 1024
            || self
                .body
                .chars()
                .any(|c| c.is_control() && !['\n', '\r', '\t'].contains(&c))
        {
            Err("INVALID_PARAMS")
        } else {
            Ok(())
        }
    }
}

#[derive(Default)]
pub struct NotificationBudget(Mutex<BTreeMap<String, (Instant, u8)>>);
impl NotificationBudget {
    pub fn admit(&self, app_id: &str, now: Instant) -> InspectionResult<()> {
        let mut entries = self.0.lock().map_err(|_| "RUNTIME_UNAVAILABLE")?;
        entries.retain(|_, (start, _)| {
            now.saturating_duration_since(*start) < Duration::from_secs(60)
        });
        if entries.len() >= 64 && !entries.contains_key(app_id) {
            return Err("NOTIFICATION_RATE_LIMIT");
        }
        let (_, count) = entries.entry(app_id.into()).or_insert((now, 0));
        if *count >= 3 {
            return Err("NOTIFICATION_RATE_LIMIT");
        }
        *count += 1;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn user_given_notification_text_when_submitting_then_unicode_and_line_breaks_are_preserved_but_excessive_or_control_text_is_rejected(
    ) {
        assert!(NotificationRequest {
            body: "刷新完成\nPrice updated".into()
        }
        .validate()
        .is_ok());
        for body in [
            "".into(),
            "  \n".into(),
            "a\0b".into(),
            "x".repeat(1025),
            "字".repeat(1025),
        ] {
            assert_eq!(
                NotificationRequest { body }.validate(),
                Err("INVALID_PARAMS")
            );
        }
        assert!(serde_json::from_str::<NotificationRequest>(
            r#"{"body":"hi","title":"Another application"}"#
        )
        .is_err());
    }
    #[test]
    fn user_given_many_views_when_the_same_app_sends_notifications_then_the_shared_budget_recovers_after_a_minute(
    ) {
        let budget = NotificationBudget::default();
        let now = Instant::now();
        for _ in 0..3 {
            budget.admit("one-app", now).unwrap();
        }
        assert_eq!(
            budget.admit("one-app", now + Duration::from_secs(59)),
            Err("NOTIFICATION_RATE_LIMIT")
        );
        assert!(budget.admit("other-app", now).is_ok());
        assert!(budget
            .admit("one-app", now + Duration::from_secs(60))
            .is_ok());
        let full = NotificationBudget::default();
        for n in 0..64 {
            full.admit(&n.to_string(), now).unwrap();
        }
        assert_eq!(full.admit("extra", now), Err("NOTIFICATION_RATE_LIMIT"));
        assert!(full.admit("extra", now + Duration::from_secs(60)).is_ok());
    }
}
