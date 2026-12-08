//! What a chat's helpers use, from the logs they write for themselves.
//!
//! Claude Code keeps its helpers' logs in a folder beside the chat's own log, and copies them along when you fork a
//! chat. Copied lines keep their time, so only what a helper did since Moonlet first saw the chat counts: a copy
//! never does. Codex gives each helper, and its reviewer, a chat log that names its parent. Grok's own figures already
//! include helpers (grok.rs), so there's nothing to add there.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::agents::Agent;
use crate::helpers::{CodexChat, codex_chat};
use crate::prices::Tokens;
use crate::usage::Reader;

/// A log with nothing new for this many looks is looked at rarely: a long chat can have hundreds.
const QUIET: u32 = 40;
const RARELY: u32 = 24;
/// A folder's word for when a file last changed can be a little behind (ms).
const SLACK: u64 = 60_000;

struct Log {
    reader: Reader,
    quiet: u32,
}

pub struct HelperLogs {
    /// When Moonlet first saw the chat (ms).
    since: u64,
    logs: HashMap<PathBuf, Log>,
    looks: u32,
}

impl HelperLogs {
    pub fn new(since: u64) -> Self {
        HelperLogs { since, logs: HashMap::new(), looks: 0 }
    }

    /// The tokens the chat's helpers used since the last look. `log` is the chat's own; `last`: it's the last look.
    pub fn read(&mut self, agent: Agent, id: &str, log: &Path, last: bool) -> Vec<(String, Tokens)> {
        let found = match agent {
            Agent::Claude => claude(log),
            Agent::Codex => codex(id, log),
            Agent::Cursor => return Vec::new(),
        };
        for path in found.into_iter().filter(|(_, at)| at + SLACK >= self.since).map(|(path, _)| path) {
            self.logs.entry(path).or_insert_with(|| Log { reader: Reader::helper(self.since), quiet: 0 });
        }
        self.looks = self.looks.wrapping_add(1);
        let all = last || self.looks.is_multiple_of(RARELY);
        let mut tokens = Vec::new();
        for (path, log) in self.logs.iter_mut().filter(|(_, l)| all || l.quiet < QUIET) {
            let new = log.reader.read(agent, path).tokens;
            log.quiet = if new.is_empty() { log.quiet + 1 } else { 0 };
            tokens.extend(new);
        }
        tokens
    }
}

/// A folder's logs and when each last changed (ms).
fn logs_in(dir: &Path, deeper: u8, out: &mut Vec<(PathBuf, u64)>) {
    let Ok(files) = std::fs::read_dir(dir) else { return };
    for file in files.flatten() {
        let Ok(meta) = file.metadata() else { continue };
        let path = file.path();
        if meta.is_dir() {
            if deeper > 0 {
                logs_in(&path, deeper - 1, out);
            }
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            let at = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(u64::MAX / 2, |d| d.as_millis() as u64);
            out.push((path, at));
        }
    }
}

/// `<chat>.jsonl` has its helpers in `<chat>/subagents`, those of a workflow in a folder of their own there.
fn claude(log: &Path) -> Vec<(PathBuf, u64)> {
    let mut out = Vec::new();
    logs_in(&log.with_extension("").join("subagents"), 2, &mut out);
    out
}

/// Codex's logs of today and yesterday that work for this chat, or for a helper of its, and its reviews of either.
fn codex(id: &str, log: &Path) -> Vec<(PathBuf, u64)> {
    // sessions/2026/12/02/rollout-....jsonl
    let Some(sessions) = log.ancestors().nth(4) else { return Vec::new() };
    let today = chrono::Local::now().date_naive();
    let mut files = Vec::new();
    for day in [Some(today), today.pred_opt()].into_iter().flatten() {
        logs_in(&sessions.join(day.format("%Y/%m/%d").to_string()), 0, &mut files);
    }
    // When each was last written, by its last line: on Windows a log Codex has open keeps the time of its opening.
    let written = |(path, at): (PathBuf, u64)| {
        let at = crate::helpers::codex_written(&path).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(at, |d| d.as_millis() as u64);
        (path, at)
    };
    let mut helpers: Vec<(String, String, (PathBuf, u64))> = files
        .into_iter()
        .filter_map(|file| match codex_chat(&file.0) {
            CodexChat::Helper { id, parent } => Some((id, parent, written(file))),
            CodexChat::Reviewer { parent } => Some((String::new(), parent, written(file))),
            CodexChat::Own => None,
        })
        .collect();
    let mut family: HashSet<String> = HashSet::from([id.to_owned()]);
    let mut out = Vec::new();
    loop {
        let (theirs, rest): (Vec<_>, Vec<_>) = helpers.into_iter().partition(|(_, parent, _)| family.contains(parent));
        if theirs.is_empty() {
            return out;
        }
        for (helper, _, file) in theirs {
            // A reviewer has nobody working for it.
            if !helper.is_empty() {
                family.insert(helper);
            }
            out.push(file);
        }
        helpers = rest;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    const SEEN: &str = "2026-12-02T10:00:00.000Z";

    fn ms(at: &str) -> u64 {
        chrono::DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis() as u64
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("moonlet-helpers-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn write(path: &Path, lines: &[String]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap();
        lines.iter().for_each(|l| writeln!(f, "{l}").unwrap());
    }

    /// A helper's reply, with the fields Claude Code writes.
    fn reply(id: &str, at: &str, model: &str, output: u64) -> String {
        format!(
            r#"{{"isSidechain":true,"type":"assistant","timestamp":"{at}","message":{{"id":"{id}","model":"{model}","usage":{{"input_tokens":3,"cache_creation_input_tokens":10,"cache_read_input_tokens":100,"output_tokens":{output}}}}}}}"#
        )
    }

    fn output(tokens: &[(String, Tokens)]) -> u64 {
        tokens.iter().map(|(_, t)| t.output).sum()
    }

    #[test]
    fn a_claude_chat_counts_its_helpers_once_and_never_a_copy() {
        let d = dir("claude");
        let chat = d.join("c1.jsonl");
        let mut logs = HelperLogs::new(ms(SEEN));
        assert!(logs.read(Agent::Claude, "c1", &chat, false).is_empty(), "no helpers");
        // A copy, as a fork makes: all of it is older than the chat.
        write(&d.join("c1/subagents/agent-old.jsonl"), &[reply("m0", "2026-12-02T09:59:00.000Z", "claude-opus-5-5", 900)]);
        let helper = d.join("c1/subagents/agent-a1.jsonl");
        let line = reply("m1", "2026-12-02T10:00:05.000Z", "claude-sonnet-5-5", 50);
        write(&helper, &[r#"{"type":"user","timestamp":"2026-12-02T10:00:01.000Z"}"#.into(), line.clone(), line]);
        write(&d.join("c1/subagents/workflows/wf_1/agent-b1.jsonl"), &[reply("m2", "2026-12-02T10:00:06.000Z", "claude-haiku-5-5", 7)]);
        let got = logs.read(Agent::Claude, "c1", &chat, false);
        assert_eq!(output(&got), 57, "each message once, the copy not at all");
        assert!(got.contains(&("claude-sonnet-5-5".into(), Tokens { input: 3, cache_write: 10, cache_write_1h: 0, cache_read: 100, output: 50 })));
        assert!(logs.read(Agent::Claude, "c1", &chat, false).is_empty(), "nothing new");
        write(&helper, &[reply("m1", "2026-12-02T10:00:05.000Z", "claude-sonnet-5-5", 80), reply("m3", "2026-12-02T10:01:00.000Z", "claude-sonnet-5-5", 5)]);
        assert_eq!(output(&logs.read(Agent::Claude, "c1", &chat, false)), 35, "a message that grew, and the next one");
        // Quiet for long, then it speaks: seen on the last look at the latest.
        for _ in 0..=QUIET {
            logs.read(Agent::Claude, "c1", &chat, false);
        }
        write(&helper, &[reply("m4", "2026-12-02T10:30:00.000Z", "claude-sonnet-5-5", 11)]);
        assert_eq!(output(&logs.read(Agent::Claude, "c1", &chat, true)), 11);
        std::fs::remove_dir_all(d).unwrap();
    }

    fn total(at: &str, input: u64, out: u64, last: (u64, u64)) -> String {
        format!(
            r#"{{"timestamp":"{at}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{input},"cached_input_tokens":0,"output_tokens":{out}}},"last_token_usage":{{"input_tokens":{},"cached_input_tokens":0,"output_tokens":{}}}}},"rate_limits":{{}}}}}}"#,
            last.0, last.1
        )
    }

    #[test]
    fn a_codex_chat_counts_its_helpers_and_theirs() {
        let d = dir("codex");
        let day = d.join(chrono::Local::now().date_naive().format("%Y/%m/%d").to_string());
        let meta = |id: &str, parent: &str, source: &str| format!(r#"{{"type":"session_meta","payload":{{"id":"{id}","parent_thread_id":"{parent}","thread_source":"{source}"}}}}"#);
        let model = |m: &str| format!(r#"{{"type":"turn_context","payload":{{"model":"{m}"}}}}"#);
        let chat = day.join("rollout-c1.jsonl");
        write(&chat, &[r#"{"type":"session_meta","payload":{"id":"c1","thread_source":"user"}}"#.into()]);
        let at = "2026-12-02T10:00:10.000Z";
        write(&day.join("rollout-h1.jsonl"), &[meta("h1", "c1", "subagent"), model("gpt-6.2-astra"), total(at, 1000, 40, (1000, 40)), total(at, 2500, 70, (1500, 30))]);
        write(&day.join("rollout-h2.jsonl"), &[meta("h2", "h1", "subagent"), model("gpt-6.2-mini"), total(at, 300, 5, (300, 5))]);
        // One that starts with another's total, a review of a helper's step, and ones for another chat or none.
        write(&day.join("rollout-h3.jsonl"), &[meta("h3", "c1", "subagent"), model("gpt-6.2-astra"), total(at, 90_100, 702, (100, 2))]);
        write(&day.join("rollout-r1.jsonl"), &[meta("r1", "h1", "guardian_review"), model("codex-auto-review"), total(at, 800, 20, (800, 20))]);
        write(&day.join("rollout-r2.jsonl"), &[r#"{"type":"session_meta","payload":{"id":"r2","thread_source":"guardian_review"}}"#.into(), total(at, 5000, 500, (5000, 500))]);
        write(&day.join("rollout-x1.jsonl"), &[meta("x1", "c9", "subagent"), total(at, 5000, 500, (5000, 500))]);
        let mut logs = HelperLogs::new(ms(SEEN));
        let got = logs.read(Agent::Codex, "c1", &chat, false);
        let of = |m: &str| got.iter().filter(|(x, _)| x == m).fold((0, 0), |s, (_, t)| (s.0 + t.input, s.1 + t.output));
        assert_eq!((of("gpt-6.2-astra"), of("gpt-6.2-mini"), of("codex-auto-review"), got.len()), ((2600, 72), (300, 5), (800, 20), 5));
        assert!(logs.read(Agent::Codex, "c1", &chat, false).is_empty());
        // What it used before Moonlet saw the chat doesn't count; what it uses after does.
        let mut late = HelperLogs::new(ms("2026-12-02T10:00:20.000Z"));
        write(&day.join("rollout-h1.jsonl"), &[total("2026-12-02T10:00:30.000Z", 2600, 75, (100, 5))]);
        let got = late.read(Agent::Codex, "c1", &chat, false);
        assert_eq!(got.iter().map(|(_, t)| (t.input, t.output)).collect::<Vec<_>>(), vec![(100, 5)]);
        // A reviewer Codex has kept open since two hours before Moonlet saw the chat (Moonlet restarted, say): on Windows
        // its file still says when it was opened, yet what it does from then on counts.
        let mut restarted = HelperLogs::new(ms("2026-12-02T12:00:00.000Z"));
        let kept = day.join("rollout-r3.jsonl");
        write(&kept, &[meta("r3", "c1", "guardian_review"), model("codex-auto-review"), total("2026-12-02T12:00:30.000Z", 4000, 60, (4000, 60))]);
        let opened = std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms("2026-12-02T10:00:00.000Z"));
        std::fs::File::options().write(true).open(&kept).unwrap().set_modified(opened).unwrap();
        let got = restarted.read(Agent::Codex, "c1", &chat, false);
        assert!(got.iter().any(|(m, t)| m == "codex-auto-review" && (t.input, t.output) == (4000, 60)), "{got:?}");
        std::fs::remove_dir_all(d).unwrap();
    }
}
