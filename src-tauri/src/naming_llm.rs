//! Native desktop relation-naming LLM inference using Candle (GGUF, pure Rust, multi-threaded CPU).
//!
//! Runs `SmolLM2-360M-Instruct` (Q4_K_M GGUF) outside the WebView so inference is not bound by
//! WebAssembly memory limits, single-threaded ORT-WASM, or ONNX-only weight formats.

use candle_core::quantized::gguf_file;
use candle_core::{Device, Tensor};
use candle_transformers::models::quantized_llama::ModelWeights;
use db2e_core::naming::{naming_messages, ChatMessage};
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
use tokenizers::Tokenizer;

pub const GGUF_FILE_NAME: &str = "SmolLM2-360M-Instruct-Q4_K_M.gguf";
pub const TOKENIZER_FILE_NAME: &str = "tokenizer.json";
const MODEL_SUBDIR: &str = "models/smollm2-360m-instruct";
const MAX_NEW_TOKENS: usize = 12;

struct LoadedModel {
    model: ModelWeights,
    tokenizer: Tokenizer,
    eos_ids: Vec<u32>,
}

static MODEL: OnceLock<Mutex<LoadedModel>> = OnceLock::new();

/// Formats ChatML messages matching `SmolLM2-360M-Instruct/tokenizer_config.json`.
pub fn format_chatml(messages: &[ChatMessage]) -> String {
    let mut out = String::new();
    for m in messages {
        out.push_str("<|im_start|>");
        out.push_str(&m.role);
        out.push('\n');
        out.push_str(&m.content);
        out.push_str("<|im_end|>\n");
    }
    out.push_str("<|im_start|>assistant\n");
    out
}

/// Locates the bundled GGUF and tokenizer directory (production resources or dev workspace).
fn resolve_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("resources").join(MODEL_SUBDIR));
        candidates.push(res.join(MODEL_SUBDIR));
    }
    // Dev fallback: `src-tauri/resources/models/smollm2-360m-instruct`
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("resources").join(MODEL_SUBDIR));
        candidates.push(cwd.join("src-tauri").join("resources").join(MODEL_SUBDIR));
    }
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    candidates.push(manifest_dir.join("resources").join(MODEL_SUBDIR));

    for dir in &candidates {
        if dir.join(GGUF_FILE_NAME).is_file() && dir.join(TOKENIZER_FILE_NAME).is_file() {
            return Ok(dir.clone());
        }
    }
    Err(format!(
        "native naming model not found ({GGUF_FILE_NAME} + {TOKENIZER_FILE_NAME}); run `node scripts/prepare-nl-assets.mjs`"
    ))
}

fn load_model(app: &AppHandle) -> Result<&'static Mutex<LoadedModel>, String> {
    if let Some(m) = MODEL.get() {
        return Ok(m);
    }
    let dir = resolve_model_dir(app)?;
    let gguf_path = dir.join(GGUF_FILE_NAME);
    let tok_path = dir.join(TOKENIZER_FILE_NAME);

    let mut file = File::open(&gguf_path).map_err(|e| format!("failed to open {}: {e}", gguf_path.display()))?;
    let content = gguf_file::Content::read(&mut file).map_err(|e| format!("failed to parse GGUF header: {e}"))?;
    let model = ModelWeights::from_gguf(content, &mut file, &Device::Cpu)
        .map_err(|e| format!("failed to load GGUF weights: {e}"))?;
    let tokenizer =
        Tokenizer::from_file(&tok_path).map_err(|e| format!("failed to load tokenizer {}: {e}", tok_path.display()))?;

    let mut eos_ids = Vec::new();
    for tok in ["<|im_end|>", "<|endoftext|>"] {
        if let Some(id) = tokenizer.token_to_id(tok) {
            if !eos_ids.contains(&id) {
                eos_ids.push(id);
            }
        }
    }
    if eos_ids.is_empty() {
        eos_ids.push(2);
    }

    let _ = MODEL.set(Mutex::new(LoadedModel {
        model,
        tokenizer,
        eos_ids,
    }));
    Ok(MODEL.get().expect("model just initialized"))
}

fn greedy_argmax(logits: &Tensor) -> Result<u32, String> {
    let logits = logits.squeeze(0).map_err(|e| e.to_string())?;
    let logits = if logits.dims().len() == 2 {
        let seq = logits.dim(0).map_err(|e| e.to_string())?;
        logits.get(seq - 1).map_err(|e| e.to_string())?
    } else {
        logits
    };
    let next = logits
        .argmax(0)
        .map_err(|e| e.to_string())?
        .to_scalar::<u32>()
        .map_err(|e| e.to_string())?;
    Ok(next)
}

fn generate_one(loaded: &mut LoadedModel, columns: &[String], cancel: &AtomicBool) -> Result<String, String> {
    let prompt = format_chatml(&naming_messages(columns));
    let encoding = loaded
        .tokenizer
        .encode(prompt, true)
        .map_err(|e| format!("tokenizer encode failed: {e}"))?;
    let prompt_tokens = encoding.get_ids();
    if prompt_tokens.is_empty() {
        return Ok(String::new());
    }

    let input = Tensor::new(prompt_tokens, &Device::Cpu)
        .map_err(|e| e.to_string())?
        .unsqueeze(0)
        .map_err(|e| e.to_string())?;
    let logits = loaded
        .model
        .forward(&input, 0)
        .map_err(|e| format!("prefill forward failed: {e}"))?;
    let mut next_token = greedy_argmax(&logits)?;

    let mut generated: Vec<u32> = Vec::with_capacity(MAX_NEW_TOKENS);

    for pos in (prompt_tokens.len()..).take(MAX_NEW_TOKENS) {
        if cancel.load(Ordering::Relaxed) {
            return Err("Processing was cancelled.".into());
        }
        if loaded.eos_ids.contains(&next_token) {
            break;
        }
        generated.push(next_token);

        // Stop early on newline since relation names are a single line.
        if let Ok(piece) = loaded.tokenizer.decode(&[next_token], true) {
            if piece.contains('\n') {
                break;
            }
        }

        let step_input = Tensor::new(&[next_token], &Device::Cpu)
            .map_err(|e| e.to_string())?
            .unsqueeze(0)
            .map_err(|e| e.to_string())?;
        let step_logits = loaded
            .model
            .forward(&step_input, pos)
            .map_err(|e| format!("decode forward failed: {e}"))?;
        next_token = greedy_argmax(&step_logits)?;
    }

    loaded
        .tokenizer
        .decode(&generated, true)
        .map_err(|e| format!("tokenizer decode failed: {e}"))
}

/// Names all requested relations using the native Rust GGUF model.
pub fn name_relations(
    app: &AppHandle,
    items: &[(String, Vec<String>)],
    cancel: &AtomicBool,
    on_progress: &dyn Fn(usize, usize),
) -> Result<HashMap<String, String>, String> {
    let mut answers = HashMap::with_capacity(items.len());
    if items.is_empty() {
        return Ok(answers);
    }

    let model_mutex = load_model(app)?;
    let mut loaded = model_mutex
        .lock()
        .map_err(|_| "native naming model lock poisoned".to_string())?;

    let total = items.len();
    for (idx, (key, columns)) in items.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Processing was cancelled.".into());
        }
        let raw = generate_one(&mut loaded, columns, cancel)?;
        answers.insert(key.clone(), raw);
        on_progress(idx + 1, total);
    }
    Ok(answers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chatml_prompt_matches_smollm2_template() {
        let msgs = naming_messages(&["artist_id".into(), "name".into()]);
        let formatted = format_chatml(&msgs);
        assert!(formatted.starts_with("<|im_start|>system\nYou name database tables.<|im_end|>\n"));
        assert!(formatted.contains("Database table columns: artist_id, name"));
        assert!(formatted.ends_with("<|im_start|>assistant\n"));
    }
}
