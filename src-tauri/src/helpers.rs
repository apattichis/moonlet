//! Helpers: agents a chat starts to work for it (Claude Code's subagents). They share the chat's id, so their steps
//! arrive as if they were the chat's own, marked with an `agent_id`. A helper never has a dot of its own: it's
//! counted on its chat, and a chat that stopped while helpers work for it isn't finished yet.
//!
//! Claude Code says which are still running when the chat stops (`background_tasks`), so the count corrects itself.
//! Grok's terminal tells when one starts and stops. Codex gives each a log of its own that names its parent, so
//! Moonlet looks at which of those are still going.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde_json::Value;

/// The helper an event comes from, or `None` for the chat's own.
pub fn helper(event: &Value) -> Option<&str> {
    event["agent_id"].as_str().filter(|id| !id.is_empty())
}

/// The helpers a chat has at work.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Helpers(HashSet<String>);

impl Helpers {
    pub fn count(&self) -> usize {
        self.0.len()
    }

    pub fn add(&mut self, id: &str) {
        self.0.insert(id.to_owned());
    }

    /// True if it was at work here.
    pub fn remove(&mut self, id: &str) -> bool {
        self.0.remove(id)
    }

    /// Exactly these are at work. True if that changes anything.
    pub fn set(&mut self, ids: HashSet<String>) -> bool {
        let changed = self.0 != ids;
        self.0 = ids;
        changed
    }

    /// Take in one event. A helper's step or start means it's at work; its stop means it isn't. When the chat itself
    /// stops, Claude Code's own list replaces the count, so a missed start or stop can't linger.
    pub fn note(&mut self, event: &Value) {
        let name = event["hook_event_name"].as_str().unwrap_or_default();
        match (name, helper(event)) {
            ("SubagentStop", Some(id)) => {
                self.0.remove(id);
            }
            ("SubagentStart" | "PreToolUse" | "PostToolUse", Some(id)) => {
                self.0.insert(id.to_owned());
            }
            ("Stop", None) => {
                if let Some(list) = event["background_tasks"].as_array() {
                    self.0 = list.iter().enumerate().filter(|(_, t)| t["type"] == "subagent" && t["status"] == "running").map(|(i, t)| t["id"].as_str().map_or_else(|| i.to_string(), str::to_owned)).collect();
                }
            }
            ("SessionEnd", _) => self.0.clear(),
            _ => {}
        }
    }
}

/// What a Codex log belongs to, by its first lines.
#[derive(Clone, Debug, PartialEq)]
pub enum CodexChat {
    Own,
    /// A helper, and the chat it works for.
    Helper { id: String, parent: String },
    /// Codex's own reviewer, which checks a step before it runs, and the chat it checks for: not a helper you'd see.
    Reviewer { parent: String },
}

pub fn codex_chat(path: &Path) -> CodexChat {
    codex_log(path).0
}

/// The log is of a chat in the Codex app (not its terminal, nor an editor's panel).
pub fn in_codex_app(path: &Path) -> bool {
    codex_log(path).1
}

/// Cached: a log's first lines never change.
fn codex_log(path: &Path) -> (CodexChat, bool) {
    static SEEN: Mutex<Option<HashMap<PathBuf, (CodexChat, bool)>>> = Mutex::new(None);
    if let Some(known) = SEEN.lock().unwrap().get_or_insert_with(HashMap::new).get(path) {
        return known.clone();
    }
    let Some(known) = std::fs::File::open(path).ok().and_then(|f| {
        // Its instructions make the first line long; a few lines in, in case one is damaged.
        BufReader::new(f.take(4 * 1024 * 1024)).lines().take(6).map_while(Result::ok).find_map(|l| {
            let entry = serde_json::from_str(&l).ok()?;
            Some((codex_meta(&entry)?, from_codex_app(&entry)))
        })
    }) else {
        return (CodexChat::Own, false); // not written yet: asked again next time
    };
    SEEN.lock().unwrap().get_or_insert_with(HashMap::new).insert(path.to_owned(), known.clone());
    known
}

fn from_codex_app(entry: &Value) -> bool {
    entry["payload"]["originator"] == "Codex Desktop"
}

fn codex_meta(entry: &Value) -> Option<CodexChat> {
    if entry["type"] != "session_meta" {
        return None;
    }
    let m = &entry["payload"];
    Some(match (m["parent_thread_id"].as_str(), m["thread_source"].as_str()) {
        (Some(parent), Some("subagent")) => CodexChat::Helper { id: m["id"].as_str().unwrap_or_default().to_owned(), parent: parent.to_owned() },
        (parent, Some("guardian_review")) => CodexChat::Reviewer { parent: parent.unwrap_or_default().to_owned() },
        // A chat you forked names its parent too, and is yours.
        _ => CodexChat::Own,
    })
}

/// A log's last turn hasn't ended.
fn codex_going(tail: &str) -> bool {
    let last = tail.lines().rev().find_map(|l| ["\"task_started\"", "\"task_complete\"", "\"turn_aborted\""].iter().position(|w| l.contains("\"event_msg\"") && l.contains(w)));
    last == Some(0)
}

/// Codex's helpers at work now, by the chat they work for: logs written lately that name a parent and haven't ended.
pub fn codex_at_work(sessions: &Path, now: SystemTime) -> HashMap<String, HashSet<String>> {
    let mut out: HashMap<String, HashSet<String>> = HashMap::new();
    let today = chrono::Local::now().date_naive();
    for day in [Some(today), today.pred_opt()].into_iter().flatten() {
        let Ok(files) = std::fs::read_dir(sessions.join(day.format("%Y/%m/%d").to_string())) else { continue };
        for file in files.flatten() {
            let fresh = file.metadata().and_then(|m| m.modified()).is_ok_and(|at| now.duration_since(at).unwrap_or_default() < Duration::from_secs(600));
            let path = file.path();
            if !fresh || path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            if let CodexChat::Helper { id, parent } = codex_chat(&path)
                && tail(&path).is_some_and(|t| codex_going(&t))
            {
                out.entry(parent).or_default().insert(id);
            }
        }
    }
    out
}

/// Codex's automatic review of a request in this chat (its reviewer runs as a session of its own, logged with the chat
/// it reviews for): `Some(true)` while one is going on, `Some(false)` once the last has ended, `None` when there's none.
pub fn codex_review(sessions: &Path, chat: &str, now: SystemTime) -> Option<bool> {
    let today = chrono::Local::now().date_naive();
    let mut seen = None;
    for day in [Some(today), today.pred_opt()].into_iter().flatten() {
        let Ok(files) = std::fs::read_dir(sessions.join(day.format("%Y/%m/%d").to_string())) else { continue };
        for file in files.flatten() {
            let fresh = file.metadata().and_then(|m| m.modified()).is_ok_and(|at| now.duration_since(at).unwrap_or_default() < Duration::from_secs(120));
            let path = file.path();
            if !fresh || path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            if let CodexChat::Reviewer { parent } = codex_chat(&path)
                && parent == chat
            {
                if tail(&path).is_some_and(|t| codex_going(&t)) {
                    return Some(true);
                }
                seen = Some(false);
            }
        }
    }
    seen
}

fn tail(path: &Path) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(512 * 1024))).ok()?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Codex's chat titles (its index file: one line per change, the last one wins).
pub fn codex_titles(index: &str) -> HashMap<String, String> {
    let row = |l: &str| -> Option<(String, String)> {
        let v: Value = serde_json::from_str(l).ok()?;
        Some((v["id"].as_str()?.to_owned(), v["thread_name"].as_str().filter(|t| !t.is_empty())?.to_owned()))
    };
    index.lines().filter_map(row).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn codex_logs_say_whose_they_are() {
        // The fields Codex 0.166 writes, with made-up ids.
        let meta = |source: &str, parent: Option<&str>| json!({ "type": "session_meta", "payload": { "id": "h1", "thread_source": source, "parent_thread_id": parent } });
        assert_eq!(codex_meta(&meta("user", None)), Some(CodexChat::Own));
        assert_eq!(codex_meta(&meta("subagent", Some("p1"))), Some(CodexChat::Helper { id: "h1".into(), parent: "p1".into() }));
        assert_eq!(codex_meta(&meta("guardian_review", Some("p1"))), Some(CodexChat::Reviewer { parent: "p1".into() }));
        assert_eq!(codex_meta(&meta("user", Some("p1"))), Some(CodexChat::Own), "a chat you forked");
        assert_eq!(codex_meta(&json!({ "type": "event_msg" })), None);
        // Where it runs, as each of them writes it.
        let from = |originator: &str| from_codex_app(&json!({ "type": "session_meta", "payload": { "originator": originator, "source": "vscode" } }));
        assert_eq!(["Codex Desktop", "codex-tui", "codex_exec", "codex_vscode"].map(from), [true, false, false, false]);
        let l = |t: &str| format!(r#"{{"type":"event_msg","payload":{{"type":"{t}"}}}}"#);
        assert!(codex_going(&[l("task_started"), l("token_count")].join("\n")));
        assert!(!codex_going(&[l("task_started"), l("task_complete")].join("\n")));
        assert!(codex_going(&[l("task_complete"), l("task_started")].join("\n")));
        assert!(!codex_going(""));
        let t = codex_titles("{\"id\":\"a\",\"thread_name\":\"Old\"}\nbroken\n{\"id\":\"a\",\"thread_name\":\"New\"}\n{\"id\":\"b\",\"thread_name\":\"\"}");
        assert_eq!((t.get("a").map(String::as_str), t.len()), (Some("New"), 1));
    }

    fn event(name: &str, helper: Option<&str>) -> Value {
        // A helper's step as Claude Code sends it: its chat's session, plus its own id and type.
        match helper {
            Some(id) => json!({ "hook_event_name": name, "session_id": "c1", "agent_id": id, "agent_type": "general-purpose" }),
            None => json!({ "hook_event_name": name, "session_id": "c1" }),
        }
    }

    fn after(events: &[Value]) -> usize {
        let mut h = Helpers::default();
        events.iter().for_each(|e| h.note(e));
        h.count()
    }

    #[test]
    fn helpers_are_counted_on_their_chat() {
        assert_eq!(helper(&event("PostToolUse", None)), None, "the chat's own step");
        assert_eq!(helper(&event("PostToolUse", Some("a1"))), Some("a1"));
        assert_eq!(after(&[event("SubagentStart", Some("a1")), event("SubagentStart", Some("a2"))]), 2);
        assert_eq!(after(&[event("SubagentStart", Some("a1")), event("PostToolUse", Some("a1"))]), 1, "one helper, however many steps");
        assert_eq!(after(&[event("SubagentStart", Some("a1")), event("SubagentStop", Some("a1"))]), 0);
    }

    #[test]
    fn the_chats_own_list_corrects_the_count() {
        let stop = |tasks: Value| json!({ "hook_event_name": "Stop", "session_id": "c1", "background_tasks": tasks });
        let running = json!({ "id": "a1", "type": "subagent", "status": "running" });
        assert_eq!(after(&[stop(json!([running]))]), 1, "a start Moonlet missed");
        assert_eq!(after(&[event("SubagentStart", Some("a1")), stop(json!([]))]), 0, "a stop Moonlet missed");
        // A background command isn't a helper, and a finished one isn't at work.
        assert_eq!(after(&[stop(json!([{ "id": "b1", "type": "shell", "status": "running" }, { "id": "a2", "type": "subagent", "status": "completed" }]))]), 0);
        assert_eq!(after(&[event("SubagentStart", Some("a1")), event("Stop", None)]), 1, "an older Claude Code sends no list");
        assert_eq!(after(&[event("SubagentStart", Some("a1")), event("SessionEnd", None)]), 0);
    }
}
