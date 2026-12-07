//! Token counts, models and plan limits from the agents' own session logs, read
//! incrementally: only new lines are read, and a session's earlier history (from
//! before Moonlet saw it) is skipped, so nothing is counted twice or backdated.
//!
//! Claude Code writes one line per content block, repeating the message's usage, so
//! usage is counted once per message id. Codex writes running totals; the reader
//! turns them into the tokens each turn added.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agents::Agent;
use crate::prices::Tokens;

/// Most read in one go, so a huge log can't stall the reader.
const MAX_READ: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub left_pct: f64,
    /// When the window resets (ms since the epoch).
    pub resets_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub five_hour: Option<Window>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weekly: Option<Window>,
    /// Codex reports the plan it runs on ("plus", "pro", ...).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// When the numbers were read (ms), for a reading that can be old: Grok Build's comes from Grok Bot's last look.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub as_of: Option<u64>,
}

impl Limits {
    /// The windows as they stand now. One whose reset time has passed is full again, whether or not the agent has
    /// said so yet; its next reset comes with your next message, so it isn't known (0).
    pub fn current(&self, now: u64) -> Limits {
        let live = |w: Option<Window>| w.map(|w| if w.resets_at == 0 || w.resets_at > now { w } else { Window { left_pct: 100.0, resets_at: 0 } });
        Limits { five_hour: live(self.five_hour), weekly: live(self.weekly), plan: self.plan.clone(), as_of: self.as_of }
    }
}

#[derive(Default)]
pub struct Batch {
    pub tokens: Vec<(String, Tokens)>,
    /// What the chat's helpers used, on their own models (helper_logs.rs).
    pub helpers: Vec<(String, Tokens)>,
    pub limits: Option<Limits>,
    pub signs: Signs,
}

/// What a Claude Code chat's log says about the chat itself, so a missed hook puts itself right.
#[derive(Debug, Default, PartialEq)]
pub struct Signs {
    /// The chat's title, as the app or Claude Code named it.
    pub title: Option<String>,
    /// When it last wrote anything (ms).
    pub spoke_at: Option<u64>,
    /// When you stopped it (ms); Claude Code has no hook for that.
    pub stopped_at: Option<u64>,
    /// The step it's on (the tool and its input, and since when), or that the last one ended.
    pub step: Option<Option<(Value, u64)>>,
    /// When its turn ended, by its log (ms): a safety net for the hook that says so.
    pub ended_at: Option<u64>,
    /// How much of its context it uses (tokens), and how much it has when the log says.
    pub context: Option<(u64, Option<u64>)>,
}

impl Signs {
    fn read(&mut self, entry: &Value) {
        // A helper's lines are its own, not the chat's.
        if entry["isSidechain"] == true {
            return;
        }
        let at = time(entry);
        let content = &entry["message"]["content"];
        match entry["type"].as_str() {
            Some("custom-title") => self.title = entry["customTitle"].as_str().filter(|t| !t.is_empty()).map(str::to_owned).or(self.title.take()),
            Some("ai-title") if self.title.is_none() => self.title = entry["aiTitle"].as_str().filter(|t| !t.is_empty()).map(str::to_owned),
            Some("system") if entry["subtype"] == "stop_hook_summary" => self.ended_at = self.ended_at.max(at),
            Some("assistant") => {
                self.spoke_at = self.spoke_at.max(at);
                let u = &entry["message"]["usage"];
                let used: u64 = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
                if used > 0 {
                    self.context = Some((used, None));
                }
                if let (Some(tool), Some(at)) = (content.as_array().and_then(|c| c.iter().rfind(|b| b["type"] == "tool_use")), at) {
                    self.step = Some(Some((serde_json::json!({ "tool_name": tool["name"], "tool_input": tool["input"] }), at)));
                }
            }
            Some("user") => {
                let says = |text: &Value| text.as_str().is_some_and(|t| t.starts_with("[Request interrupted by user"));
                let blocks = content.as_array();
                if says(content) || blocks.is_some_and(|b| b.iter().any(|b| says(&b["text"]))) {
                    self.stopped_at = self.stopped_at.max(at);
                    self.step = Some(None);
                } else if blocks.is_some_and(|b| b.iter().any(|b| b["type"] == "tool_result")) {
                    self.step = Some(None);
                }
            }
            _ => {}
        }
    }

    /// The same from a Codex log.
    fn read_codex(&mut self, entry: &Value) {
        let at = time(entry);
        let p = &entry["payload"];
        match (entry["type"].as_str().unwrap_or_default(), p["type"].as_str().unwrap_or_default()) {
            // Not `task_started`: your own message writes that, sometimes before its hook has said so.
            ("event_msg", "item_completed") if p["item"]["type"] == "AgentMessage" => self.spoke_at = self.spoke_at.max(at),
            ("event_msg", "task_complete") => {
                self.ended_at = self.ended_at.max(at);
                self.step = Some(None);
            }
            ("event_msg", "turn_aborted") => {
                self.stopped_at = self.stopped_at.max(at);
                self.step = Some(None);
            }
            ("event_msg", "token_count") => {
                let info = &p["info"];
                if let Some(used) = info["last_token_usage"]["total_tokens"].as_u64().filter(|n| *n > 0) {
                    self.context = Some((used, info["model_context_window"].as_u64().filter(|n| *n > 0)));
                }
            }
            ("response_item", "custom_tool_call" | "function_call" | "local_shell_call") => {
                let name = p["name"].as_str().unwrap_or("shell");
                let args: Value = p["arguments"].as_str().and_then(|a| serde_json::from_str(a).ok()).unwrap_or_default();
                let command = args["cmd"].as_str().or_else(|| args["command"].as_str()).unwrap_or_default();
                let (tool, input) = match name {
                    "exec" | "exec_command" | "shell" | "shell_command" => ("Bash", serde_json::json!({ "command": command })),
                    other => (other, Value::Null),
                };
                if let Some(at) = at {
                    self.step = Some(Some((serde_json::json!({ "tool_name": tool, "tool_input": input }), at)));
                }
            }
            ("response_item", "custom_tool_call_output" | "function_call_output" | "local_shell_call_output") => self.step = Some(None),
            _ => {}
        }
    }
}

pub struct Reader {
    offset: u64,
    counted: HashMap<String, Tokens>,
    model: Option<String>,
    codex_total: Option<Tokens>,
    /// Codex: the chat carries on from another, and its totals start with the other's (seen in 0.171).
    carries_on: bool,
    /// A helper's log: only what it did since then counts (ms).
    since: Option<u64>,
}

fn time(entry: &Value) -> Option<u64> {
    entry["timestamp"].as_str().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).and_then(|t| u64::try_from(t.timestamp_millis()).ok())
}

impl Reader {
    /// A session Moonlet saw start fresh is read from its first line. Any other (resumed, forked,
    /// or already running when Moonlet started) is read from the end: only what happens from now on counts.
    pub fn new(agent: Agent, path: &Path, fresh: bool) -> Self {
        if fresh {
            // Codex's running totals start from zero, so its first turn counts in full.
            return Reader { codex_total: (agent == Agent::Codex).then(Tokens::default), ..Reader::empty() };
        }
        let len = std::fs::metadata(path).map_or(0, |m| m.len());
        let mut reader = Reader { offset: len, ..Reader::empty() };
        if agent == Agent::Codex {
            // Codex reports running totals: learn the latest one so the next turn counts only itself.
            let start = len.saturating_sub(512 * 1024);
            let mut scan = Reader { offset: start, ..Reader::empty() };
            scan.read_from(agent, path, len);
            reader.model = scan.model;
            reader.codex_total = scan.codex_total;
            reader.carries_on = scan.carries_on;
        }
        reader
    }

    fn empty() -> Self {
        Reader { offset: 0, counted: HashMap::new(), model: None, codex_total: None, carries_on: false, since: None }
    }

    /// A helper's own log, read from its first line; what it did before `since` (ms) doesn't count.
    pub fn helper(since: u64) -> Self {
        Reader { since: Some(since), ..Reader::empty() }
    }

    /// It happened before Moonlet first saw the chat this helper works for.
    fn early(&self, entry: &Value) -> bool {
        self.since.is_some_and(|since| time(entry).is_none_or(|at| at < since))
    }

    /// One line's tokens, already parsed: the same counting as `read`, for the year's look back (wrapped.rs),
    /// which reads the lines itself because it also needs their times and prompts.
    pub fn tokens_in(&mut self, agent: Agent, entry: &Value) -> Vec<(String, Tokens)> {
        let mut batch = Batch::default();
        match agent {
            Agent::Claude => self.claude_line(entry, &mut batch),
            Agent::Codex => self.codex_line(entry, &mut batch),
            Agent::Cursor => {}
        }
        batch.tokens
    }

    pub fn read(&mut self, agent: Agent, path: &Path) -> Batch {
        let len = std::fs::metadata(path).map_or(0, |m| m.len());
        if len < self.offset {
            self.offset = 0; // the log was replaced
        }
        self.read_from(agent, path, len)
    }

    fn read_from(&mut self, agent: Agent, path: &Path, len: u64) -> Batch {
        let mut batch = Batch::default();
        if len <= self.offset {
            return batch;
        }
        let Ok(mut file) = File::open(path) else { return batch };
        if file.seek(SeekFrom::Start(self.offset)).is_err() {
            return batch;
        }
        let mut bytes = Vec::new();
        if file.take((len - self.offset).min(MAX_READ)).read_to_end(&mut bytes).is_err() {
            return batch;
        }
        // Only whole lines; a line still being written is read next time.
        let Some(end) = bytes.iter().rposition(|&b| b == b'\n') else {
            // One line longer than a whole read (a huge tool output) can't be token usage: step over it.
            if bytes.len() as u64 == MAX_READ {
                self.offset += MAX_READ;
            }
            return batch;
        };
        self.offset += end as u64 + 1;
        for line in bytes[..end].split(|&b| b == b'\n') {
            // Most of a helper's lines are its work; only those that can say what it used are read.
            if self.since.is_some() && !std::str::from_utf8(line).is_ok_and(|l| ["\"usage\"", "\"token_count\"", "\"turn_context\""].iter().any(|w| l.contains(w))) {
                continue;
            }
            let Ok(entry) = serde_json::from_slice::<Value>(line) else { continue };
            match agent {
                Agent::Claude => {
                    batch.signs.read(&entry);
                    self.claude_line(&entry, &mut batch);
                }
                Agent::Codex => {
                    batch.signs.read_codex(&entry);
                    self.codex_line(&entry, &mut batch);
                }
                // Cursor's tokens arrive with its hooks; there's no log to read.
                Agent::Cursor => {}
            }
        }
        if self.counted.len() > 4000 {
            self.counted.clear(); // ids are only repeated within a message, so old ones can go
        }
        batch
    }

    fn claude_line(&mut self, entry: &Value, batch: &mut Batch) {
        if entry["type"] != "assistant" {
            return;
        }
        let message = &entry["message"];
        let (Some(id), usage) = (message["id"].as_str(), &message["usage"]) else { return };
        if !usage.is_object() {
            return;
        }
        let n = |v: &Value| v.as_u64().unwrap_or(0);
        let (five, hour) = match usage["cache_creation"].as_object() {
            Some(split) => (n(&split["ephemeral_5m_input_tokens"]), n(&split["ephemeral_1h_input_tokens"])),
            None => (n(&usage["cache_creation_input_tokens"]), 0),
        };
        let now = Tokens {
            input: n(&usage["input_tokens"]),
            cache_write: five,
            cache_write_1h: hour,
            cache_read: n(&usage["cache_read_input_tokens"]),
            output: n(&usage["output_tokens"]),
        };
        let before = self.counted.insert(id.to_owned(), now).unwrap_or_default();
        let delta = now.less(&before);
        if !delta.is_empty() && !self.early(entry) {
            let model = message["model"].as_str().map(str::to_owned).or_else(|| self.model.clone()).unwrap_or_else(|| "claude".into());
            self.model = Some(model.clone());
            batch.tokens.push((model, delta));
        }
    }

    fn codex_line(&mut self, entry: &Value, batch: &mut Batch) {
        let payload = &entry["payload"];
        if entry["type"] == "session_meta" && (payload["history_base"].is_object() || payload["forked_from_id"].is_string()) {
            self.carries_on = true;
            self.codex_total = None;
            return;
        }
        if entry["type"] == "turn_context" {
            if let Some(model) = payload["model"].as_str() {
                self.model = Some(model.to_owned());
            }
            return;
        }
        if entry["type"] != "event_msg" || payload["type"] != "token_count" {
            return;
        }
        let total = &payload["info"]["total_token_usage"];
        if total.is_object() {
            let now = codex_tokens(total);
            // A helper's or a carried-on chat's first figure is all its own, less what it started with.
            let last = &payload["info"]["last_token_usage"];
            let start = ((self.since.is_some() || self.carries_on) && last.is_object()).then(|| codex_tokens(last));
            let before = self.codex_total.replace(now).or_else(|| start.map(|own| now.less(&own)));
            if let Some(before) = before {
                let delta = now.less(&before);
                if !delta.is_empty() && !self.early(entry) {
                    batch.tokens.push((self.model.clone().unwrap_or_else(|| "gpt".into()), delta));
                }
            }
        }
        let limits = &payload["rate_limits"];
        if limits.is_object() {
            let mut out = Limits { plan: limits["plan_type"].as_str().map(str::to_owned), ..Limits::default() };
            for window in [&limits["primary"], &limits["secondary"]] {
                let (Some(used), Some(minutes)) = (window["used_percent"].as_f64(), window["window_minutes"].as_u64()) else { continue };
                let w = Window { left_pct: (100.0 - used).clamp(0.0, 100.0), resets_at: window["resets_at"].as_u64().unwrap_or(0) * 1000 };
                if minutes <= 24 * 60 {
                    out.five_hour = Some(w);
                } else {
                    out.weekly = Some(w);
                }
            }
            batch.limits = Some(out);
        }
    }
}

fn codex_tokens(usage: &Value) -> Tokens {
    let n = |k: &str| usage[k].as_u64().unwrap_or(0);
    let cached = n("cached_input_tokens");
    Tokens { input: n("input_tokens").saturating_sub(cached), cache_write: n("cache_write_input_tokens"), cache_write_1h: 0, cache_read: cached, output: n("output_tokens") }
}

/// Plan limits from Claude Code's status line input.
pub fn claude_limits(status: &Value) -> Option<Limits> {
    let limits = &status["rate_limits"];
    if !limits.is_object() {
        return None;
    }
    let window = |w: &Value| {
        w["used_percentage"]
            .as_f64()
            .map(|used| Window { left_pct: (100.0 - used).clamp(0.0, 100.0), resets_at: w["resets_at"].as_u64().unwrap_or(0) * 1000 })
    };
    let (five_hour, weekly) = (window(&limits["five_hour"]), window(&limits["seven_day"]));
    // An empty report says nothing new; it mustn't wipe the last good reading.
    (five_hour.is_some() || weekly.is_some()).then_some(Limits { five_hour, weekly, ..Limits::default() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logs_say_how_full_a_chat_is() {
        let mut s = Signs::default();
        s.read(&serde_json::from_str(r#"{"type":"assistant","timestamp":"2026-12-02T09:00:01Z","message":{"content":[],"usage":{"input_tokens":46,"cache_creation_input_tokens":1127,"cache_read_input_tokens":98827,"output_tokens":392}}}"#).unwrap());
        assert_eq!(s.context, Some((100_000, None)), "Claude Code says how much, not of how much");
        s.read(&serde_json::from_str(r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-12-02T09:00:02Z","message":{"usage":{"input_tokens":5}}}"#).unwrap());
        assert_eq!(s.context, Some((100_000, None)), "a helper's context isn't the chat's");
        s.read(&serde_json::from_str(r#"{"type":"system","subtype":"stop_hook_summary","timestamp":"2026-12-02T09:00:03Z"}"#).unwrap());
        assert_eq!(s.ended_at, Some(1_796_202_003_000));
        let mut c = Signs::default();
        let mut line = |l: &str| c.read_codex(&serde_json::from_str(l).unwrap());
        line(r#"{"type":"event_msg","timestamp":"2026-12-02T09:00:01Z","payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":64600},"model_context_window":258400}}}"#);
        line(r#"{"type":"response_item","timestamp":"2026-12-02T09:00:02Z","payload":{"type":"function_call","name":"exec_command","arguments":"{\"cmd\":\"npm test\"}"}}"#);
        assert_eq!((c.context, c.step.clone().flatten().map(|s| s.0["tool_input"]["command"].clone())), (Some((64_600, Some(258_400))), Some("npm test".into())));
        let mut line = |l: &str| c.read_codex(&serde_json::from_str(l).unwrap());
        line(r#"{"type":"response_item","timestamp":"2026-12-02T09:00:03Z","payload":{"type":"function_call_output"}}"#);
        line(r#"{"type":"event_msg","timestamp":"2026-12-02T09:00:04Z","payload":{"type":"turn_aborted"}}"#);
        line(r#"{"type":"event_msg","timestamp":"2026-12-02T09:00:05Z","payload":{"type":"task_complete"}}"#);
        assert_eq!((c.step, c.stopped_at, c.ended_at), (Some(None), Some(1_796_202_004_000), Some(1_796_202_005_000)));
    }

    #[test]
    fn a_chats_log_says_what_its_doing() {
        let read = |lines: &[&str]| {
            let mut s = Signs::default();
            lines.iter().for_each(|l| s.read(&serde_json::from_str(l).unwrap()));
            s
        };
        let step = r#"{"type":"assistant","timestamp":"2026-12-02T09:00:01Z","message":{"content":[{"type":"text","text":"x"},{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}]}}"#;
        let done = r#"{"type":"user","timestamp":"2026-12-02T09:00:09Z","message":{"content":[{"type":"tool_result"}]}}"#;
        let s = read(&[r#"{"type":"custom-title","customTitle":"Fix the login"}"#, r#"{"type":"ai-title","aiTitle":"Other"}"#, step]);
        assert_eq!((s.title.as_deref(), s.spoke_at), (Some("Fix the login"), Some(1_796_202_001_000)));
        assert_eq!(s.step.unwrap().unwrap().0["tool_input"]["command"], "npm test");
        assert_eq!(read(&[step, done]).step, Some(None), "it ended");
        let stopped = read(&[step, r#"{"type":"user","timestamp":"2026-12-02T09:00:05Z","message":{"content":[{"type":"text","text":"[Request interrupted by user for tool use]"}]}}"#]);
        assert_eq!(stopped.stopped_at, Some(1_796_202_005_000));
        // A helper's lines, and words of yours that only mention it.
        assert_eq!(read(&[&step.replace(r#""type":"assistant""#, r#""type":"assistant","isSidechain":true"#)]), Signs::default());
        assert_eq!(read(&[r#"{"type":"user","timestamp":"2026-12-02T09:00:05Z","message":{"content":"why [Request interrupted by user]?"}}"#]).stopped_at, None);
    }
    use std::io::Write;

    /// A log file of its own for each test (they run in parallel).
    fn log(lines: &[&str]) -> std::path::PathBuf {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("moonlet-usage-{}-{n}.jsonl", std::process::id()));
        let mut f = File::create(&path).unwrap();
        for l in lines {
            writeln!(f, "{l}").unwrap();
        }
        path
    }

    #[test]
    fn claude_counts_each_message_once() {
        let path = log(&[]);
        let mut reader = Reader::new(Agent::Claude, &path, false);
        let line = r#"{"type":"assistant","message":{"id":"m1","model":"claude-opus-5-5","usage":{"input_tokens":2,"cache_read_input_tokens":100,"output_tokens":50,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":10}}}}"#;
        let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "{line}\n{line}").unwrap();
        let batch = reader.read(Agent::Claude, &path);
        assert_eq!(batch.tokens.len(), 1);
        assert_eq!(batch.tokens[0].1, Tokens { input: 2, cache_write: 0, cache_write_1h: 10, cache_read: 100, output: 50 });
        let _ = std::fs::remove_file(path);
    }

    fn codex_total(input: u64, cached: u64, out: u64) -> String {
        format!(
            r#"{{"type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{input},"cached_input_tokens":{cached},"output_tokens":{out}}}}},"rate_limits":{{"plan_type":"plus","primary":{{"used_percent":3.0,"window_minutes":10080,"resets_at":1796299975}}}}}}}}"#
        )
    }

    #[test]
    fn a_fresh_codex_session_counts_its_first_turn() {
        // Codex names its log only after the first turn starts, so the reader can begin a turn late.
        let path = log(&[r#"{"type":"turn_context","payload":{"model":"gpt-6.2-astra"}}"#, &codex_total(22500, 0, 37)]);
        let mut reader = Reader::new(Agent::Codex, &path, true);
        let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "{}", codex_total(45098, 22528, 48)).unwrap();
        let batch = reader.read(Agent::Codex, &path);
        let sum = batch.tokens.iter().fold(Tokens::default(), |mut t, (_, d)| {
            t.add(d);
            t
        });
        assert_eq!(sum, Tokens { input: 22570, cache_write: 0, cache_write_1h: 0, cache_read: 22528, output: 48 });
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_codex_chat_that_carries_on_another_counts_only_its_own() {
        // Codex 0.171's fields: its totals start where the other chat's ended.
        let meta = r#"{"type":"session_meta","payload":{"id":"n1","thread_source":"user","history_base":{"thread_id":"o1","end_byte_offset":10}}}"#;
        let turn = |total: (u64, u64), last: (u64, u64)| {
            format!(
                r#"{{"type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{},"cached_input_tokens":0,"output_tokens":{}}},"last_token_usage":{{"input_tokens":{},"cached_input_tokens":0,"output_tokens":{}}}}}}}}}"#,
                total.0, total.1, last.0, last.1
            )
        };
        for fresh in [true, false] {
            let path = log(&[meta]);
            let mut reader = Reader::new(Agent::Codex, &path, fresh);
            let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
            writeln!(f, "{}
{}", turn((795_941_380, 3_065_797), (210_206, 430)), turn((796_000_000, 3_066_000), (58_620, 203))).unwrap();
            let sum = reader.read(Agent::Codex, &path).tokens.iter().fold((0, 0), |s, (_, t)| (s.0 + t.input, s.1 + t.output));
            assert_eq!(sum, (268_826, 633), "fresh: {fresh}");
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn codex_turns_totals_into_deltas() {
        let total = codex_total;
        let path = log(&[r#"{"type":"turn_context","payload":{"model":"gpt-6.2-astra"}}"#, &total(1000, 800, 50)]);
        let mut reader = Reader::new(Agent::Codex, &path, false);
        let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "{}", total(1500, 1100, 80)).unwrap();
        let batch = reader.read(Agent::Codex, &path);
        assert_eq!(
            batch.tokens,
            vec![("gpt-6.2-astra".to_owned(), Tokens { input: 200, cache_write: 0, cache_write_1h: 0, cache_read: 300, output: 30 })]
        );
        let limits = batch.limits.unwrap();
        assert_eq!(limits.plan.as_deref(), Some("plus"));
        assert_eq!(limits.weekly.unwrap().left_pct, 97.0);
        let _ = std::fs::remove_file(path);
    }
}
