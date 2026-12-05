//! API prices per model, for estimating what agent work would cost at API rates.
//!
//! Sources, best first: the live lists the app refreshes daily (OpenRouter's public
//! models API, then LiteLLM's public price file), then the snapshot built into Moonlet.
//! A model no source lists yet is priced like the newest model of its family and
//! marked provisional. Costs are always computed from stored token counts, so when a
//! real price appears every total corrects itself. Claude Code reports its own exact
//! cost, which wins over any estimate (see stats.rs).

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::paths::{data_dir, write_atomic};

/// USD per million tokens.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Price {
    /// Input.
    pub i: f64,
    /// Output.
    pub o: f64,
    /// Cache read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r: Option<f64>,
    /// Cache write, 5 minutes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub w: Option<f64>,
    /// Cache write, 1 hour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h: Option<f64>,
}

/// Token counts by kind, as the agents report them.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct Tokens {
    pub input: u64,
    pub cache_write: u64,
    pub cache_write_1h: u64,
    pub cache_read: u64,
    pub output: u64,
}

impl Tokens {
    pub fn add(&mut self, t: &Tokens) {
        self.input += t.input;
        self.cache_write += t.cache_write;
        self.cache_write_1h += t.cache_write_1h;
        self.cache_read += t.cache_read;
        self.output += t.output;
    }

    /// What's in this beyond `before`.
    pub fn less(&self, before: &Tokens) -> Tokens {
        Tokens {
            input: self.input.saturating_sub(before.input),
            cache_write: self.cache_write.saturating_sub(before.cache_write),
            cache_write_1h: self.cache_write_1h.saturating_sub(before.cache_write_1h),
            cache_read: self.cache_read.saturating_sub(before.cache_read),
            output: self.output.saturating_sub(before.output),
        }
    }

    pub fn is_empty(&self) -> bool {
        *self == Tokens::default()
    }

    /// Cost in USD. Missing cache prices use the standard multiples of the input price.
    pub fn cost(&self, p: &Price) -> f64 {
        self.cost_parts(p).iter().sum()
    }

    /// What each kind is worth at API prices: new input, cache reads, cache writes (both kinds), output.
    pub fn cost_parts(&self, p: &Price) -> [f64; 4] {
        [
            self.input as f64 * p.i / 1e6,
            self.cache_read as f64 * p.r.unwrap_or(p.i * 0.1) / 1e6,
            (self.cache_write as f64 * p.w.unwrap_or(p.i * 1.25) + self.cache_write_1h as f64 * p.h.unwrap_or(p.i * 2.0)) / 1e6,
            self.output as f64 * p.o / 1e6,
        ]
    }
}

/// One spelling for every model name: "anthropic/claude-opus-5.5", "claude-opus-5-5"
/// and "claude-opus-5-5-20260401" are the same model.
pub fn normalize(model: &str) -> String {
    let base = model.rsplit('/').next().unwrap_or(model);
    let base = base.split([':', '@']).next().unwrap_or(base);
    let mut key = base.trim().to_ascii_lowercase().replace(['.', '_'], "-");
    if let Some((head, tail)) = key.rsplit_once('-')
        && tail.len() == 8
        && tail.chars().all(|c| c.is_ascii_digit())
    {
        key = head.to_owned();
    }
    key
}

/// "claude-opus-5-5" -> "claude-opus"; "gpt-6-2-astra" -> "gpt-astra".
fn family(key: &str) -> String {
    key.split('-').filter(|s| !s.chars().all(|c| c.is_ascii_digit())).collect::<Vec<_>>().join("-")
}

fn version(key: &str) -> Vec<u32> {
    key.split('-').filter_map(|s| s.parse().ok()).collect()
}

pub struct Prices {
    builtin: HashMap<String, Price>,
    live: HashMap<String, Price>,
    /// Which list each live price came from ("openrouter" or "litellm").
    sources: HashMap<String, String>,
}

#[derive(Deserialize)]
struct Snapshot {
    models: HashMap<String, Price>,
    #[serde(default)]
    sources: HashMap<String, String>,
}

fn live_file() -> std::path::PathBuf {
    data_dir().join("prices.json")
}

/// A downloaded price list, read into prices by model (done before taking any lock: LiteLLM's is several MB).
pub fn parse(source: &str, body: &str) -> Result<HashMap<String, Price>, String> {
    match source {
        "openrouter" => parse_openrouter(body),
        "litellm" => parse_litellm(body),
        other => Err(format!("unknown price source {other}")),
    }
}

impl Prices {
    pub fn load() -> Self {
        let builtin = serde_json::from_str::<Snapshot>(include_str!("prices.json")).map(|s| s.models).unwrap_or_default();
        let saved = std::fs::read(live_file()).ok().and_then(|b| serde_json::from_slice::<Snapshot>(&b).ok());
        let (live, sources) = saved.map(|s| (s.models, s.sources)).unwrap_or_default();
        let norm = |m: HashMap<String, Price>| m.into_iter().map(|(k, v)| (normalize(&k), v)).collect();
        Prices { builtin: norm(builtin), live: norm(live), sources }
    }

    /// Merge a parsed list. OpenRouter is the primary source; LiteLLM keeps the models OpenRouter
    /// doesn't list current. Returns how many models the list priced.
    pub fn merge(&mut self, source: &str, parsed: HashMap<String, Price>) -> Result<usize, String> {
        let count = parsed.len();
        for (key, price) in parsed {
            let from_openrouter = self.sources.get(&key).is_some_and(|s| s == "openrouter");
            if source == "openrouter" {
                // OpenRouter has no one-hour cache price: keep the one LiteLLM gave, if any.
                let keep_hour = self.live.get(&key).and_then(|p| p.h);
                self.live.insert(key.clone(), Price { h: price.h.or(keep_hour), ..price });
                self.sources.insert(key, source.to_owned());
            } else if from_openrouter {
                if let Some(p) = self.live.get_mut(&key) {
                    p.h = p.h.or(price.h);
                }
            } else {
                self.live.insert(key.clone(), price);
                self.sources.insert(key, source.to_owned());
            }
        }
        let doc = serde_json::json!({ "updated": crate::paths::now_ms(), "models": self.live, "sources": self.sources });
        write_atomic(&live_file(), doc.to_string().as_bytes()).map_err(|e| e.to_string())?;
        Ok(count)
    }

    /// The price for a model, and whether it's provisional (borrowed from its family).
    pub fn lookup(&self, model: &str) -> Option<(Price, bool)> {
        let mut key = normalize(model);
        // Grok Build calls its models "grok-4.7-build"; they cost what "grok-4.7" does (checked against its own cost).
        if key.starts_with("grok-")
            && let Some(base) = key.strip_suffix("-build")
        {
            key = base.to_owned();
        }
        if let Some(p) = self.live.get(&key).or_else(|| self.builtin.get(&key)) {
            return Some((*p, false));
        }
        // Codex's reviewer: free with a ChatGPT account, and no list prices it (help.openai.com/articles/20001106).
        if key == "codex-auto-review" {
            return Some((Price::default(), false));
        }
        let fam = family(&key);
        self.live
            .iter()
            .chain(self.builtin.iter())
            .filter(|(k, _)| family(k) == fam)
            .max_by(|a, b| version(a.0).cmp(&version(b.0)))
            .map(|(_, p)| (*p, true))
    }
}

/// A per-token price as dollars per million tokens, rounded off the float noise ("0.0000002" is 0.2, not 0.19999999999999998).
fn per_million(v: &Value) -> Option<f64> {
    let n = v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok()))?;
    (n > 0.0).then_some((n * 1e12).round() / 1e6)
}

fn parse_openrouter(body: &str) -> Result<HashMap<String, Price>, String> {
    let doc: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    let models = doc["data"].as_array().ok_or("unexpected OpenRouter response")?;
    Ok(models
        .iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?;
            // Grok Build runs xAI's and Google's models too.
            if !["anthropic/", "openai/", "x-ai/", "google/gemini"].iter().any(|v| id.starts_with(v)) || id.contains(':') {
                return None;
            }
            let p = &m["pricing"];
            Some((
                normalize(id),
                Price {
                    i: per_million(&p["prompt"])?,
                    o: per_million(&p["completion"])?,
                    r: per_million(&p["input_cache_read"]),
                    w: per_million(&p["input_cache_write"]),
                    h: None,
                },
            ))
        })
        .collect())
}

fn parse_litellm(body: &str) -> Result<HashMap<String, Price>, String> {
    let doc: Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    let models = doc.as_object().ok_or("unexpected LiteLLM file")?;
    Ok(models
        .iter()
        .filter(|(k, v)| {
            // Anthropic's and OpenAI's own names: claude-*, gpt-*, codex*, and the o-series (o1, o3, o4-mini).
            let o_series = k.strip_prefix('o').is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()));
            !k.contains('/')
                && (k.starts_with("claude-") || k.starts_with("gpt-") || k.starts_with("codex") || o_series)
                && v["mode"].as_str().is_none_or(|m| m == "chat" || m == "responses")
        })
        .filter_map(|(k, v)| {
            Some((
                normalize(k),
                Price {
                    i: per_million(&v["input_cost_per_token"])?,
                    o: per_million(&v["output_cost_per_token"])?,
                    r: per_million(&v["cache_read_input_token_cost"]),
                    w: per_million(&v["cache_creation_input_token_cost"]),
                    h: per_million(&v["cache_creation_input_token_cost_above_1hr"]),
                },
            ))
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_normalize() {
        assert_eq!(normalize("anthropic/claude-opus-5.5"), "claude-opus-5-5");
        assert_eq!(normalize("claude-opus-4-5-20251101"), "claude-opus-4-5");
        assert_eq!(normalize("openai/gpt-6.2-astra"), "gpt-6-2-astra");
        assert_eq!(normalize("anthropic/claude-haiku-5.5:batch"), "claude-haiku-5-5");
    }

    #[test]
    fn openrouter_prices_grok_builds_models() {
        let body = r#"{"data":[
            {"id":"x-ai/grok-4.7","pricing":{"prompt":"0.000002","completion":"0.000006","input_cache_read":"0.0000005"}},
            {"id":"x-ai/grok-4.7:batch","pricing":{"prompt":"0.0000016","completion":"0.0000048"}},
            {"id":"google/gemini-3-pro","pricing":{"prompt":"0.000002","completion":"0.000012"}},
            {"id":"mistralai/large","pricing":{"prompt":"0.000002","completion":"0.000006"}}]}"#;
        let p = parse_openrouter(body).unwrap();
        assert_eq!((p["grok-4-7"].i, p["grok-4-7"].o), (2.0, 6.0));
        assert!(p.contains_key("gemini-3-pro"));
        assert_eq!(p.len(), 2, "batch prices and other makers stay out");
        let prices = Prices { builtin: HashMap::new(), live: p, sources: HashMap::new() };
        assert_eq!(prices.lookup("grok-4.7-build").map(|(p, provisional)| (p.i, provisional)), Some((2.0, false)));
    }

    #[test]
    fn unknown_models_borrow_their_family_price() {
        let prices = Prices::load();
        let (known, provisional) = prices.lookup("gpt-6.2-astra").expect("in the snapshot");
        assert!(!provisional);
        let (guess, provisional) = prices.lookup("gpt-6.9-astra").expect("family match");
        assert!(provisional);
        assert!(guess.i > 0.0 && known.i > 0.0);
        assert!(prices.lookup("totally-new-model").is_none());
        assert_eq!(prices.lookup("codex-auto-review"), Some((Price::default(), false)), "free");
    }

    #[test]
    fn cost_uses_cache_rates() {
        let p = Price { i: 4.0, o: 20.0, r: Some(0.2), w: Some(5.0), h: Some(8.0) };
        let t = Tokens { input: 1_000_000, cache_write: 1_000_000, cache_write_1h: 1_000_000, cache_read: 1_000_000, output: 1_000_000 };
        assert!((t.cost(&p) - 37.2).abs() < 1e-9);
    }
}
