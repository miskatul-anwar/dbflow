//! The whole natural-language request in one call: keywords, embeddings for what the keywords miss, scoring,
//! thresholds and the plan. The engine owns this flow; a backend supplies only the embedding model ([`Embedder`]).
//!
//! The anchor phrases are embedded once per model and anchor set and kept in memory ([`anchor_index`]).

use crate::nl::anchors::{anchors_hash, ANCHORS};
use crate::nl::resolver::{finalize_resolve, l2_normalize, prepare_resolve, EmbedError, Resolution, Thresholds};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// A sentence-embedding model.
pub trait Embedder {
    /// Names the model and its weights; part of the anchor cache key.
    fn id(&self) -> String;
    /// One vector per text, in order.
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f64>>, String>;
}

/// Every anchor phrase's vector: phrase `i` belongs to operation `owners[i]`.
#[derive(Debug)]
pub struct AnchorIndex {
    pub owners: Vec<String>,
    pub vectors: Vec<Vec<f64>>,
}

fn cache() -> &'static Mutex<HashMap<String, Arc<AnchorIndex>>> {
    static C: OnceLock<Mutex<HashMap<String, Arc<AnchorIndex>>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

fn usable(vectors: &[Vec<f64>], n: usize) -> bool {
    vectors.len() == n
        && vectors
            .iter()
            .all(|v| !v.is_empty() && v.len() == vectors[0].len() && v.iter().all(|x| x.is_finite()))
}

/// The anchor vectors for this model, embedded on first use.
pub fn anchor_index(embedder: &dyn Embedder) -> Result<Arc<AnchorIndex>, String> {
    let key = format!("{}|{}", embedder.id(), anchors_hash());
    if let Some(hit) = cache().lock().ok().and_then(|c| c.get(&key).cloned()) {
        return Ok(hit);
    }
    let (owners, phrases): (Vec<String>, Vec<String>) = ANCHORS
        .iter()
        .flat_map(|a| a.phrases.iter().map(move |p| (a.operation.to_string(), p.to_string())))
        .unzip();
    let vectors: Vec<Vec<f64>> = embedder.embed(&phrases)?.iter().map(|v| l2_normalize(v)).collect();
    if !usable(&vectors, phrases.len()) {
        return Err("Embedding model returned unusable anchor vectors".into());
    }
    let index = Arc::new(AnchorIndex { owners, vectors });
    if let Ok(mut c) = cache().lock() {
        c.insert(key, index.clone());
    }
    Ok(index)
}

/// Resolves a request to a plan. `mode` is `hybrid`, `lexical` or `embedding`. Without an embedder (or when it
/// fails) the result is keywords only, with the reason in the message; this never fails.
pub fn resolve(text: &str, mode: &str, thresholds: Thresholds, embedder: Option<&dyn Embedder>) -> Resolution {
    let prep = prepare_resolve(Some(text), mode);
    if prep.early_resolution.is_some() || !prep.need_embeddings {
        return finalize_resolve(prep, None, None, None, None, thresholds);
    }
    let embedded = embedder
        .ok_or_else(|| "Embeddings are disabled".to_string())
        .and_then(|e| {
            let index = anchor_index(e)?;
            let queries: Vec<Vec<f64>> = e.embed(&prep.queries)?.iter().map(|v| l2_normalize(v)).collect();
            if !usable(&queries, prep.queries.len()) || queries[0].len() != index.vectors[0].len() {
                return Err("Embedding model returned unusable vectors".to_string());
            }
            Ok((queries, index))
        });
    match embedded {
        Ok((queries, index)) => finalize_resolve(
            prep,
            Some(queries),
            Some(index.owners.clone()),
            Some(index.vectors.clone()),
            None,
            thresholds,
        ),
        Err(message) => finalize_resolve(
            prep,
            None,
            None,
            None,
            Some(EmbedError {
                unavailable: true,
                message,
            }),
            thresholds,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::nl::resolver::fake_embed;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Fake {
        calls: AtomicUsize,
    }
    impl Embedder for Fake {
        fn id(&self) -> String {
            "fake-bow-test".into()
        }
        fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f64>>, String> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            Ok(fake_embed(texts, 256))
        }
    }

    struct Broken;
    impl Embedder for Broken {
        fn id(&self) -> String {
            "broken".into()
        }
        fn embed(&self, _: &[String]) -> Result<Vec<Vec<f64>>, String> {
            Err("model missing".into())
        }
    }

    #[test]
    fn keywords_plan_without_any_model() {
        let r = resolve("convert it to 3NF", "hybrid", Thresholds::default(), None);
        assert!(r.targets.contains(&"3NF".to_string()), "{r:?}");
        assert!(
            r.plan.contains(&"2NF".to_string()),
            "the plan includes the prerequisites: {r:?}"
        );
    }

    #[test]
    fn a_failing_model_degrades_to_keywords_with_a_reason() {
        let r = resolve(
            "make the tables tidy please",
            "hybrid",
            Thresholds::default(),
            Some(&Broken),
        );
        assert_eq!(r.source, "lexical");
        assert!(r.message.unwrap_or_default().to_lowercase().contains("model") || r.confidence == "none");
    }

    #[test]
    fn anchors_are_embedded_once_per_model() {
        let fake = Fake {
            calls: AtomicUsize::new(0),
        };
        let first = anchor_index(&fake).unwrap();
        let again = anchor_index(&fake).unwrap();
        assert!(Arc::ptr_eq(&first, &again));
        assert_eq!(fake.calls.load(Ordering::Relaxed), 1);
        assert_eq!(first.owners.len(), first.vectors.len());
    }
}
