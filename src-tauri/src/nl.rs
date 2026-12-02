//! Natural-language requests, resolved entirely in the backend: the engine's flow (`dbe2_core::nl::service`) with
//! the native MiniLM model (`embed_model`) as its embedder. The WebView sends the sentence and shows the plan.

use crate::embed_model;
use dbe2_core::nl::resolver::{Resolution, Thresholds};
use dbe2_core::nl::service::{self, Embedder};
use tauri::AppHandle;

struct NativeMiniLm<'a>(&'a AppHandle);

impl Embedder for NativeMiniLm<'_> {
    fn id(&self) -> String {
        "all-MiniLM-L6-v2|f32|candle".into()
    }
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f64>>, String> {
        Ok(embed_model::embed(self.0, texts)?
            .into_iter()
            .map(|v| v.into_iter().map(f64::from).collect())
            .collect())
    }
}

/// Resolves a request to a plan. Without the native model (a build made without its weights), keywords only.
pub fn resolve(app: &AppHandle, text: &str, mode: &str) -> Resolution {
    service::resolve(text, mode, Thresholds::default(), Some(&NativeMiniLm(app)))
}

/// Loads the model and embeds the anchor phrases, so the first request is fast.
pub fn warm(app: &AppHandle) -> Result<(), String> {
    service::anchor_index(&NativeMiniLm(app)).map(|_| ())
}
