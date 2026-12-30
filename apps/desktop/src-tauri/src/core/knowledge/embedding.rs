// Copyright (c) 2026. 千诚. Licensed under GPL v3.

//! Local embedding inference for the knowledge index.
//!
//! The installed model is loaded from the data root, never from a user path. Inference is
//! bounded per call so a background indexer cannot pin the CPU with an unbounded batch.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use tokenizers::{Encoding, PaddingParams, PaddingStrategy, Tokenizer, TruncationParams};

use super::models::{self, ModelSpec};

const MAX_TEXTS_PER_CALL: usize = 32;
const MAX_TEXT_CHARS: usize = 4_000;
const MAX_TOKENS: usize = 512;

#[derive(Clone)]
pub(super) struct KnowledgeEmbedderRuntime {
    sessions: Arc<HashMap<&'static str, Mutex<Option<Embedder>>>>,
}

impl Default for KnowledgeEmbedderRuntime {
    fn default() -> Self {
        let sessions = models::MODELS
            .iter()
            .map(|model| (model.id, Mutex::new(None)))
            .collect();
        Self {
            sessions: Arc::new(sessions),
        }
    }
}

impl KnowledgeEmbedderRuntime {
    pub fn embed(&self, model_id: &str, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        if texts.len() > MAX_TEXTS_PER_CALL {
            return Err("knowledge_embed_batch_too_large".into());
        }
        if texts
            .iter()
            .any(|text| text.chars().count() > MAX_TEXT_CHARS)
        {
            return Err("knowledge_embed_text_too_long".into());
        }
        let spec = models::find(model_id).ok_or_else(|| "knowledge_model_unknown".to_string())?;
        let mut session = self.session(spec)?;
        let embedder = match session.as_mut() {
            Some(embedder) => embedder,
            None => session.insert(Embedder::load(&models::installed_model_dir(spec)?)?),
        };
        embedder.embed(texts)
    }

    fn session(&self, spec: &ModelSpec) -> Result<MutexGuard<'_, Option<Embedder>>, String> {
        self.sessions
            .get(spec.id)
            .ok_or("knowledge_model_unknown")?
            .lock()
            .map_err(|_| "knowledge_embedder_unavailable".into())
    }

    pub(super) fn while_unloaded(
        &self,
        spec: &ModelSpec,
        remove: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut session = self.session(spec)?;
        *session = None;
        remove()
    }
}

struct Embedder {
    session: Session,
    tokenizer: Tokenizer,
}

impl Embedder {
    fn load(directory: &std::path::Path) -> Result<Self, String> {
        let mut tokenizer = Tokenizer::from_file(directory.join("tokenizer.json"))
            .map_err(|error| format!("knowledge_tokenizer_invalid: {error}"))?;
        tokenizer
            .with_truncation(Some(TruncationParams {
                max_length: MAX_TOKENS,
                ..Default::default()
            }))
            .map_err(|error| error.to_string())?;
        tokenizer.with_padding(Some(PaddingParams {
            strategy: PaddingStrategy::BatchLongest,
            ..Default::default()
        }));
        let session = Session::builder()
            .map_err(|error| error.to_string())?
            .with_intra_threads(inference_threads())
            .map_err(|error| error.to_string())?
            .with_inter_threads(1)
            .map_err(|error| error.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|error| error.to_string())?
            .commit_from_file(directory.join("onnx/model_q4.onnx"))
            .map_err(|error| format!("knowledge_model_load_failed: {error}"))?;
        Ok(Self { session, tokenizer })
    }

    fn embed(&mut self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        let encodings = self
            .tokenizer
            .encode_batch(texts.to_vec(), true)
            .map_err(|error| format!("knowledge_tokenize_failed: {error}"))?;
        let mut vectors = Vec::with_capacity(encodings.len());
        for encoding in &encodings {
            vectors.push(self.embed_one(encoding)?);
        }
        Ok(vectors)
    }

    fn embed_one(&mut self, encoding: &Encoding) -> Result<Vec<f32>, String> {
        let length = encoding.get_ids().len();
        if length == 0 {
            return Err("knowledge_tokenize_empty".into());
        }
        let mut tensors = Vec::with_capacity(self.session.inputs().len());
        for input in self.session.inputs() {
            let name = input.name();
            let tensor = match name {
                "image_features" | "audio_features" | "video_features" => {
                    let Some([_, width]) = input.dtype().tensor_shape().map(|shape| &shape[..])
                    else {
                        return Err("knowledge_embedding_shape_invalid".into());
                    };
                    if *width <= 0 {
                        return Err("knowledge_embedding_shape_invalid".into());
                    }
                    Tensor::<f32>::new(self.session.allocator(), [0, *width])
                        .map_err(|error| error.to_string())?
                        .into_dyn()
                }
                _ => {
                    let tokens = match name {
                        "input_ids" => encoding.get_ids(),
                        "attention_mask" => encoding.get_attention_mask(),
                        "token_type_ids" => encoding.get_type_ids(),
                        _ => return Err("knowledge_embedding_input_unsupported".into()),
                    };
                    let values = tokens.iter().copied().map(i64::from).collect::<Vec<_>>();
                    Tensor::from_array(([1usize, length], values))
                        .map_err(|error| error.to_string())?
                        .into_dyn()
                }
            };
            tensors.push((name.to_owned(), tensor));
        }
        let outputs = self
            .session
            .run(tensors)
            .map_err(|error| format!("knowledge_inference_failed: {error}"))?;
        let output = outputs
            .get("sentence_embedding")
            .ok_or_else(|| "knowledge_inference_empty".to_string())?;
        let (shape, values) = output
            .try_extract_tensor::<f32>()
            .map_err(|error| error.to_string())?;
        if shape.len() != 2 || shape[0] != 1 {
            return Err("knowledge_embedding_shape_invalid".into());
        }
        normalize(values).ok_or_else(|| "knowledge_embedding_empty".into())
    }
}

fn normalize(values: &[f32]) -> Option<Vec<f32>> {
    let norm = values.iter().map(|value| value * value).sum::<f32>().sqrt();
    if !norm.is_finite() || norm <= f32::EPSILON {
        return None;
    }
    Some(values.iter().map(|value| value / norm).collect())
}

fn inference_threads() -> usize {
    std::thread::available_parallelism()
        .map(|count| count.get().clamp(1, 4))
        .unwrap_or(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_rejects_zero_and_non_finite_vectors() {
        assert!(normalize(&[0.0, 0.0]).is_none());
        assert!(normalize(&[f32::NAN]).is_none());
        let vector = normalize(&[3.0, 4.0]).unwrap();
        assert!((vector[0] - 0.6).abs() < 1e-6);
        assert!((vector[1] - 0.8).abs() < 1e-6);
    }
}
