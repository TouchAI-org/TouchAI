// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;

const MAX_RESULTS: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishResult {
    pub submission_id: String,
    pub text: String,
}

impl PublishResult {
    fn validate(&self) -> InspectionResult<()> {
        identity(&self.submission_id)?;
        if self.text.trim().is_empty()
            || self.text.len() > 32 * 1024
            || self.text.chars().count() > 16384
            || self
                .text
                .chars()
                .any(|c| c.is_control() && !['\r', '\n', '\t'].contains(&c))
        {
            return Err("INVALID_PARAMS");
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResultRecord {
    pub format_version: u32,
    pub submission_id: String,
    pub checkpoint_id: String,
    pub sequence: u32,
    pub text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultReceipt {
    pub reference: ConversationReference,
    pub result: ResultRecord,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationResults {
    pub reference: ConversationReference,
    pub results: Vec<ResultRecord>,
}

pub(super) fn read_results(
    app: &Dir,
    reference: &ConversationReference,
) -> InspectionResult<Vec<ResultRecord>> {
    let instance = open_directory(&open_directory(app, "instances")?, &reference.instance_id)?;
    if missing(&instance, "results")? {
        return Ok(Vec::new());
    }
    let directory = open_directory(&instance, "results")?;
    let (names, truncated) = children(&directory, MAX_RESULTS, &mut budget())?;
    if truncated {
        return Err("RESULT_LIMIT");
    }
    let mut results = Vec::new();
    let mut sequence = std::collections::BTreeSet::new();
    for name in names {
        let name = name.to_str().ok_or("INVALID_RECORD")?;
        let record: ResultRecord =
            serde_json::from_value(read_json(&directory, name)?).map_err(|_| "INVALID_RECORD")?;
        PublishResult {
            submission_id: record.submission_id.clone(),
            text: record.text.clone(),
        }
        .validate()
        .map_err(|_| "INVALID_RECORD")?;
        if record.format_version != 1
            || record.checkpoint_id != reference.checkpoint_id
            || name != format!("{}.json", record.submission_id)
            || record.sequence == 0
            || record.sequence > MAX_RESULTS as u32
            || !sequence.insert(record.sequence)
        {
            return Err("INVALID_RECORD");
        }
        results.push(record);
    }
    results.sort_by_key(|record| record.sequence);
    if results
        .iter()
        .enumerate()
        .any(|(i, record)| record.sequence != i as u32 + 1)
    {
        return Err("INVALID_RECORD");
    }
    Ok(results)
}

pub fn list_results(
    data_root: &Path,
    reference: &ConversationReference,
) -> InspectionResult<ConversationResults> {
    read_conversation_reference(data_root, reference, &reference.conversation_id)?;
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &reference.app_id)?;
    // Recheck the immutable checkpoint under the same lock as the result inventory.
    if conversation::read_checkpoint(&app, &reference.instance_id)?.reference()? != *reference {
        return Err("INVALID_RECORD");
    }
    Ok(ConversationResults {
        reference: reference.clone(),
        results: read_results(&app, reference)?,
    })
}

pub fn publish_result(
    data_root: &Path,
    subject: &InstanceRecord,
    request: &PublishResult,
) -> InspectionResult<ResultReceipt> {
    request.validate()?;
    identity(&subject.app_id)?;
    identity(&subject.instance_id)?;
    if subject.mode != "conversation_app" {
        return Err("CONVERSATION_REQUIRED");
    }
    let root = root(data_root)?;
    let _lock = lock(&root)?;
    let app = open_directory(&root, &subject.app_id)?;
    authorize(&app, subject, "conversation:result")?;
    let checkpoint = conversation::read_checkpoint(&app, &subject.instance_id)?;
    if checkpoint.instance != *subject {
        return Err("INVALID_RECORD");
    }
    let reference = checkpoint.reference()?;
    let existing = read_results(&app, &reference)?;
    if let Some(previous) = existing
        .iter()
        .find(|result| result.submission_id == request.submission_id)
    {
        if previous.text != request.text {
            return Err("RESULT_CONFLICT");
        }
        return Ok(ResultReceipt {
            reference,
            result: previous.clone(),
        });
    }
    if existing.len() >= MAX_RESULTS {
        return Err("RESULT_LIMIT");
    }
    let receipt = ResultReceipt {
        result: ResultRecord {
            format_version: 1,
            submission_id: request.submission_id.clone(),
            checkpoint_id: reference.checkpoint_id.clone(),
            sequence: existing.len() as u32 + 1,
            text: request.text.clone(),
        },
        reference,
    };
    parameters::bounded_json(
        &serde_json::to_value(&receipt).map_err(|_| "INVALID_PARAMS")?,
        "INVALID_PARAMS",
    )?;
    capacity(&root, MAX_MANIFEST_BYTES)?;
    let instance = open_directory(&open_directory(&app, "instances")?, &subject.instance_id)?;
    let directory = ensure_directory(&instance, "results")?;
    write_json(
        &app,
        &directory,
        &format!("{}.json", request.submission_id),
        &serde_json::to_value(&receipt.result).map_err(|_| "INVALID_PARAMS")?,
    )?;
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(data: &Path) -> (InstalledApp, InstanceRecord, ConversationReference) {
        let draft = drafts::save_draft(data, &serde_json::from_value(json!({
            "manifest":{"manifestVersion":1,"id":"local.results-test","name":"Results","version":"1.0.0","hostApi":"^1.0.0",
                "runtime":{"kind":"html"},"data":{"schemaVersion":1},"permissions":["conversation:result"],
                "contributes":{"entries":[{"id":"main","title":"Results","defaultMode":"conversation_app",
                    "modes":{"conversation_app":{"entry":"index.html","instancePolicy":"per_invocation"}}}]}},
            "files":{"index.html":"<!doctype html><body>Result</body>"}
        })).unwrap()).unwrap();
        let app = drafts::publish_draft(data, &draft.draft_id, &draft.package.digest).unwrap();
        let app = set_enabled(
            data,
            &EnableRequest {
                app_id: app.record.app_id.clone(),
                expected_generation: 1,
                enabled: true,
                permissions: vec!["conversation:result".into()],
            },
        )
        .unwrap();
        let subject = open_instance(data, &serde_json::from_value(json!({"appId":app.record.app_id,"revisionId":app.record.active_revision,"entryId":"main","mode":"conversation_app","invocationId":Uuid::new_v4().to_string(),"conversationId":"trusted-session"})).unwrap()).unwrap();
        let reference = create_conversation_reference(data, &subject).unwrap();
        (app, subject, reference)
    }

    #[test]
    fn user_given_an_accepted_conversation_result_when_retrying_or_recovering_then_keeps_one_immutable_result_in_the_original_order(
    ) {
        let data = tempfile::tempdir().unwrap();
        let (_, subject, reference) = fixture(data.path());
        let mut request = PublishResult {
            submission_id: Uuid::new_v4().to_string(),
            text: "Payment: 42 CNY".into(),
        };
        let first = publish_result(data.path(), &subject, &request).unwrap();
        assert_eq!(first.reference, reference);
        assert_eq!(first.result.sequence, 1);
        assert_eq!(
            publish_result(data.path(), &subject, &request)
                .unwrap()
                .result,
            first.result
        );
        request.text = "different".into();
        assert_eq!(
            publish_result(data.path(), &subject, &request).unwrap_err(),
            "RESULT_CONFLICT"
        );
        request.submission_id = Uuid::new_v4().to_string();
        let second = publish_result(data.path(), &subject, &request).unwrap();
        assert_eq!(second.result.sequence, 2);
        assert_eq!(
            list_results(data.path(), &reference).unwrap().results,
            vec![first.result, second.result]
        );
        let mut forged = reference.clone();
        forged.conversation_id = "another-session".into();
        assert_eq!(
            list_results(data.path(), &forged).unwrap_err(),
            "INVALID_RECORD"
        );
    }

    #[test]
    fn user_given_a_revoked_or_invalid_result_when_publishing_then_preserves_previous_results_without_accepting_new_data(
    ) {
        let data = tempfile::tempdir().unwrap();
        let (app, subject, reference) = fixture(data.path());
        let request = PublishResult {
            submission_id: Uuid::new_v4().to_string(),
            text: "Saved output".into(),
        };
        publish_result(data.path(), &subject, &request).unwrap();
        for text in [
            "".into(),
            "\0".into(),
            "x".repeat(16385),
            "字".repeat(12000),
        ] {
            assert_eq!(
                publish_result(
                    data.path(),
                    &subject,
                    &PublishResult {
                        submission_id: Uuid::new_v4().to_string(),
                        text
                    }
                )
                .unwrap_err(),
                "INVALID_PARAMS"
            );
        }
        assert!(serde_json::from_value::<PublishResult>(
            json!({"submissionId":request.submission_id,"text":"data","conversationId":"another"})
        )
        .is_err());
        let mut tool = subject.clone();
        tool.mode = "standalone_tool".into();
        assert_eq!(
            publish_result(data.path(), &tool, &request).unwrap_err(),
            "CONVERSATION_REQUIRED"
        );
        update_preferences(
            data.path(),
            &PreferenceRequest {
                app_id: subject.app_id.clone(),
                instance_id: subject.instance_id.clone(),
                expected_generation: 0,
                paused: true,
                pinned: false,
                restore: false,
                placement: None,
            },
        )
        .unwrap();
        assert_eq!(
            publish_result(data.path(), &subject, &request).unwrap_err(),
            "INSTANCE_PAUSED"
        );
        set_enabled(
            data.path(),
            &EnableRequest {
                app_id: app.record.app_id,
                expected_generation: 2,
                enabled: false,
                permissions: vec![],
            },
        )
        .unwrap();
        assert_eq!(
            publish_result(data.path(), &subject, &request).unwrap_err(),
            "APP_DISABLED"
        );
        assert_eq!(
            list_results(data.path(), &reference).unwrap().results.len(),
            1
        );
        let path = data.path().join(format!(
            "miniapps/{}/instances/{}/results/{}.json",
            subject.app_id, subject.instance_id, request.submission_id
        ));
        let future = br#"{"formatVersion":99,"future":true}"#;
        std::fs::write(&path, future).unwrap();
        assert_eq!(
            list_results(data.path(), &reference).unwrap_err(),
            "UNSUPPORTED_RECORD"
        );
        assert_eq!(std::fs::read(path).unwrap(), future);
    }

    #[test]
    fn user_given_a_full_result_history_when_publishing_again_then_can_retry_existing_results_without_pruning_or_overwriting(
    ) {
        let data = tempfile::tempdir().unwrap();
        let (_, subject, reference) = fixture(data.path());
        let first = PublishResult {
            submission_id: Uuid::new_v4().to_string(),
            text: "First".into(),
        };
        publish_result(data.path(), &subject, &first).unwrap();
        for index in 1..64 {
            publish_result(
                data.path(),
                &subject,
                &PublishResult {
                    submission_id: Uuid::new_v4().to_string(),
                    text: index.to_string(),
                },
            )
            .unwrap();
        }
        assert_eq!(
            publish_result(data.path(), &subject, &first)
                .unwrap()
                .result
                .sequence,
            1
        );
        assert_eq!(
            publish_result(
                data.path(),
                &subject,
                &PublishResult {
                    submission_id: Uuid::new_v4().to_string(),
                    text: "Overflow".into()
                }
            )
            .unwrap_err(),
            "RESULT_LIMIT"
        );
        assert_eq!(
            list_results(data.path(), &reference).unwrap().results.len(),
            64
        );
    }
}
