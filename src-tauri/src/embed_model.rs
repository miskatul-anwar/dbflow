//! Native sentence embeddings for the natural-language workflow builder (desktop and Android), using Candle (pure Rust,
//! multi-threaded CPU).
//!
//! Runs `sentence-transformers/all-MiniLM-L6-v2` (BERT, fp32 safetensors) with mean pooling and L2 normalisation, the
//! same recipe as the WebView worker (`src/workers/embed.worker.ts`), which stays for browser builds and as
//! the fallback when the native model is missing.

use candle_core::{DType, Device, Tensor};
use candle_nn::VarBuilder;
use candle_transformers::models::bert::{BertModel, Config};
use std::fs::File;
use std::io::Read;
#[cfg(any(test, not(target_os = "android")))]
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};
use tokenizers::{PaddingParams, PaddingStrategy, Tokenizer, TruncationParams};

pub const WEIGHTS_FILE_NAME: &str = "model.safetensors";
pub const CONFIG_FILE_NAME: &str = "config.json";
pub const TOKENIZER_FILE_NAME: &str = "tokenizer.json";
const MODEL_SUBDIR: &str = "models/all-minilm-l6-v2";
/// Matches the bundled tokenizer's truncation (and the web worker).
const MAX_TOKENS: usize = 128;
/// Texts per forward pass; bounds peak memory when the anchor index is built.
const BATCH: usize = 64;

struct LoadedModel {
    model: BertModel,
    tokenizer: Tokenizer,
}

static MODEL: OnceLock<Result<LoadedModel, String>> = OnceLock::new();

/// Desktop and iOS: resources are ordinary files (installed app, or the dev workspace).
#[cfg(not(target_os = "android"))]
fn resolve_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("resources").join(MODEL_SUBDIR));
        candidates.push(res.join(MODEL_SUBDIR));
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("resources").join(MODEL_SUBDIR));
        candidates.push(cwd.join("src-tauri").join("resources").join(MODEL_SUBDIR));
    }
    candidates.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(MODEL_SUBDIR),
    );

    candidates
        .into_iter()
        .find(|d| {
            [WEIGHTS_FILE_NAME, CONFIG_FILE_NAME, TOKENIZER_FILE_NAME]
                .iter()
                .all(|f| d.join(f).is_file())
        })
        .ok_or_else(|| {
            format!("native embedding model not found under {MODEL_SUBDIR}; run `node scripts/prepare-nl-assets.mjs`")
        })
}

#[cfg(not(target_os = "android"))]
fn load_app(app: &AppHandle) -> Result<LoadedModel, String> {
    load_from(&resolve_model_dir(app)?)
}

/// Android: resources are APK assets (`asset://localhost/resources/...`), not files. The fs plugin copies an asset to
/// the app cache and hands back a real file, which is then memory-mapped like on desktop.
#[cfg(target_os = "android")]
fn load_app(app: &AppHandle) -> Result<LoadedModel, String> {
    use tauri::path::BaseDirectory;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    load_with(|name| {
        let path = app
            .path()
            .resolve(format!("resources/{MODEL_SUBDIR}/{name}"), BaseDirectory::Resource)
            .map_err(std::io::Error::other)?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        app.fs().open(path, opts)
    })
}

#[cfg(any(test, not(target_os = "android")))]
fn load_from(dir: &Path) -> Result<LoadedModel, String> {
    load_with(|name| File::open(dir.join(name)))
}

/// Loads the model from the three bundled files, whichever way the platform opens them.
fn load_with(open: impl Fn(&str) -> std::io::Result<File>) -> Result<LoadedModel, String> {
    let read = |name: &str| -> Result<Vec<u8>, String> {
        let mut buf = Vec::new();
        open(name)
            .and_then(|mut f| f.read_to_end(&mut buf))
            .map_err(|e| format!("{name}: {e}"))?;
        Ok(buf)
    };
    let config: Config = serde_json::from_slice(&read(CONFIG_FILE_NAME)?).map_err(|e| format!("config.json: {e}"))?;

    let mut tokenizer =
        Tokenizer::from_bytes(read(TOKENIZER_FILE_NAME)?).map_err(|e| format!("tokenizer.json: {e}"))?;
    // The bundled tokenizer pads every input to a fixed 128; pad to the batch's longest instead (pooling is masked,
    // so the vectors are the same, only faster).
    tokenizer.with_padding(Some(PaddingParams {
        strategy: PaddingStrategy::BatchLongest,
        ..Default::default()
    }));
    tokenizer
        .with_truncation(Some(TruncationParams {
            max_length: MAX_TOKENS,
            ..Default::default()
        }))
        .map_err(|e| format!("tokenizer truncation: {e}"))?;

    let weights = open(WEIGHTS_FILE_NAME).map_err(|e| format!("{WEIGHTS_FILE_NAME}: {e}"))?;
    // SAFETY: the file is a bundled, read-only resource (or the plugin's private cache copy of one) that is not
    // modified while mapped. The mapping only lives until the weights are copied into tensors below.
    let mmap = unsafe { memmap2::Mmap::map(&weights) }.map_err(|e| format!("{WEIGHTS_FILE_NAME}: {e}"))?;
    let vb = VarBuilder::from_slice_safetensors(&mmap, DType::F32, &Device::Cpu)
        .map_err(|e| format!("{WEIGHTS_FILE_NAME}: {e}"))?;
    let model = BertModel::load(vb, &config).map_err(|e| format!("failed to load BERT weights: {e}"))?;
    Ok(LoadedModel { model, tokenizer })
}

fn loaded(app: &AppHandle) -> Result<&'static LoadedModel, String> {
    MODEL.get_or_init(|| load_app(app)).as_ref().map_err(Clone::clone)
}

fn embed_batch(m: &LoadedModel, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
    let enc = m
        .tokenizer
        .encode_batch(texts.to_vec(), true)
        .map_err(|e| format!("tokenizer: {e}"))?;
    let stack = |f: &dyn Fn(&tokenizers::Encoding) -> &[u32]| -> candle_core::Result<Tensor> {
        let rows = enc
            .iter()
            .map(|e| Tensor::new(f(e), &Device::Cpu))
            .collect::<candle_core::Result<Vec<_>>>()?;
        Tensor::stack(&rows, 0)
    };
    let run = || -> candle_core::Result<Vec<Vec<f32>>> {
        let ids = stack(&|e| e.get_ids())?;
        let types = stack(&|e| e.get_type_ids())?;
        let mask = stack(&|e| e.get_attention_mask())?;
        let hidden = m.model.forward(&ids, &types, Some(&mask))?; // (batch, seq, dim)
                                                                  // Mean over real tokens only, then L2-normalise (sentence-transformers' recipe for this model).
        let mask = mask.to_dtype(DType::F32)?.unsqueeze(2)?;
        let summed = hidden.broadcast_mul(&mask)?.sum(1)?;
        let counts = mask.sum(1)?.maximum(1e-9)?;
        let mean = summed.broadcast_div(&counts)?;
        let norm = mean.sqr()?.sum_keepdim(1)?.sqrt()?.maximum(1e-12)?;
        mean.broadcast_div(&norm)?.to_vec2::<f32>()
    };
    run().map_err(|e| format!("embedding forward failed: {e}"))
}

/// Embeds `texts` (one 384-dim unit vector each, in order).
pub fn embed(app: &AppHandle, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    let m = loaded(app)?;
    let mut out = Vec::with_capacity(texts.len());
    for chunk in texts.chunks(BATCH) {
        out.extend(embed_batch(m, chunk)?);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dev_dir() -> Option<PathBuf> {
        let d = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(MODEL_SUBDIR);
        d.join(WEIGHTS_FILE_NAME).is_file().then_some(d)
    }

    fn cos(a: &[f32], b: &[f32]) -> f32 {
        a.iter().zip(b).map(|(x, y)| x * y).sum()
    }

    /// Skipped when the weights have not been fetched (`node scripts/prepare-nl-assets.mjs`).
    #[test]
    fn embeddings_are_unit_length_and_semantic() {
        let Some(dir) = dev_dir() else { return };
        let m = load_from(&dir).expect("model loads");
        let texts: Vec<String> = [
            "convert it to 1NF",
            "normalize to first normal form",
            "export the ER diagram",
        ]
        .map(String::from)
        .to_vec();
        let v = embed_batch(&m, &texts).unwrap();
        assert_eq!(v.len(), 3);
        for x in &v {
            assert_eq!(x.len(), 384);
            assert!((cos(x, x) - 1.0).abs() < 1e-4);
        }
        assert!(cos(&v[0], &v[1]) > cos(&v[0], &v[2]));
        // Padding must not change a vector: the same text alone and in a batch with a longer one.
        let alone = embed_batch(&m, &texts[..1]).unwrap();
        assert!(cos(&alone[0], &v[0]) > 0.9999);
    }
}
