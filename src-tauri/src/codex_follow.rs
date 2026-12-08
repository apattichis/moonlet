//! Chats in the Codex app that Moonlet hears nothing from, followed from Codex's own log instead. Codex loads its
//! hooks, and which of them are trusted, only when it starts, and its app runs for days (on a Mac, closing its window
//! doesn't quit it): connected while it was open, its chats would never be heard until it restarted. Each new line of
//! such a chat's log becomes the event its hook would have sent, and goes the same way (`sessions::on_hook`). Once its
//! hooks speak for a chat, its log is left alone.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use serde_json::{Value, json};

use crate::helpers::CodexChat;

/// A log written this lately is a chat that may be going on.
const FRESH: Duration = Duration::from_secs(120);
/// A followed chat's log untouched this long: it has ended, or rests, and is let go.
const LET_GO: Duration = Duration::from_secs(3600);

/// What's known of one chat's log.
struct Followed {
    id: String,
    cwd: String,
    /// Read up to here: the end of its last whole line.
    offset: u64,
}

#[derive(Default)]
pub struct Follow {
    logs: HashMap<PathBuf, Followed>,
    /// Chats told from their logs. A hook for one of them takes over.
    ours: HashSet<String>,
    /// Logs seen once and waiting a turn: a chat whose hooks do work is heard from them first.
    waiting: HashSet<PathBuf>,
    /// Whether Codex is connected, and when that was last read.
    connected: Option<(bool, Instant)>,
}

impl Follow {
    /// Whether Codex is connected: `read` asks its settings, at most every 30 seconds.
    pub fn connected(&mut self, read: impl FnOnce() -> bool) -> bool {
        match self.connected {
            Some((on, at)) if at.elapsed() < Duration::from_secs(30) => on,
            _ => {
                let on = read();
                self.connected = Some((on, Instant::now()));
                on
            }
        }
    }

    /// Whether this chat is one Moonlet knows only from its log.
    pub fn is_ours(&self, id: &str) -> bool {
        self.ours.contains(id)
    }

    /// Its hooks spoke: from now on they tell it.
    pub fn forget(&mut self, id: &str) {
        if self.ours.remove(id) {
            self.logs.retain(|_, f| f.id != id);
        }
    }

    /// Look at Codex's logs: the events to tell, in order. `heard`: chats Moonlet hears from their hooks (or saw end).
    pub fn poll(&mut self, sessions: &Path, now: SystemTime, heard: &HashSet<String>) -> Vec<Value> {
        let mut out = Vec::new();
        // Chats being followed: their new lines, however long a turn goes quiet. One untouched for an hour is let go.
        self.logs.retain(|path, _| written_within(path, now, LET_GO));
        for (path, f) in &mut self.logs {
            let (lines, offset) = read_from(path, f.offset);
            f.offset = offset;
            out.extend(lines.iter().filter_map(|l| event_of(l, &f.id, &f.cwd, path)));
        }
        // New ones: logs written lately.
        let fresh = fresh_logs(sessions, now);
        self.waiting.retain(|path| fresh.contains(path));
        for path in fresh {
            // Followed already, or heard from its hooks: known by the id in its name, without opening it (its first
            // line can be megabytes).
            if self.logs.contains_key(&path) || id_in_name(&path).is_some_and(|id| heard.contains(id)) {
                continue;
            }
            // A chat in the Codex app, its own (not a helper's), and not heard from its hooks.
            let Some((id, cwd)) = app_chat(&path) else { continue };
            if heard.contains(&id) {
                continue;
            }
            if self.waiting.insert(path.clone()) {
                continue; // once more, in a moment
            }
            self.waiting.remove(&path);
            // Told from here on; what's going on now, from its last lines.
            let len = std::fs::metadata(&path).map_or(0, |m| m.len());
            let (tail, offset) = read_from(&path, len.saturating_sub(512 * 1024));
            out.push(start(&id, &cwd, &path));
            if let Some(prompt) = going(&tail) {
                out.push(event(&id, &cwd, &path, "UserPromptSubmit", json!({ "prompt": prompt })));
            }
            self.ours.insert(id.clone());
            self.logs.insert(path, Followed { id, cwd, offset });
        }
        out
    }
}

/// By the time on the log's last line: on Windows a log Codex has open keeps the modified time of its opening.
fn written_within(path: &Path, now: SystemTime, within: Duration) -> bool {
    crate::helpers::codex_written_within(path, now, within)
}

/// Codex's logs written lately: today's and yesterday's.
fn fresh_logs(sessions: &Path, now: SystemTime) -> Vec<PathBuf> {
    let today = chrono::Local::now().date_naive();
    let mut out = Vec::new();
    for day in [Some(today), today.pred_opt()].into_iter().flatten() {
        let Ok(files) = std::fs::read_dir(sessions.join(day.format("%Y/%m/%d").to_string())) else { continue };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().is_some_and(|e| e == "jsonl") && written_within(&path, now, FRESH) {
                out.push(path);
            }
        }
    }
    out
}

/// The chat id Codex puts at the end of a log's name: "rollout-2026-12-07T12-00-00-<id>.jsonl".
fn id_in_name(path: &Path) -> Option<&str> {
    let stem = path.file_stem()?.to_str()?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    (id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')).then_some(id)
}

/// The chat a log is of, when it's the Codex app's own: its id and folder.
fn app_chat(path: &Path) -> Option<(String, String)> {
    if !crate::helpers::in_codex_app(path) || !matches!(crate::helpers::codex_chat(path), CodexChat::Own) {
        return None;
    }
    let first = BufReader::new(std::fs::File::open(path).ok()?.take(4 * 1024 * 1024));
    let meta = first.lines().take(6).map_while(Result::ok).find_map(|l| serde_json::from_str::<Value>(&l).ok().filter(|v| v["type"] == "session_meta"))?;
    let id = meta["payload"]["id"].as_str().filter(|s| !s.is_empty())?.to_owned();
    Some((id, meta["payload"]["cwd"].as_str().unwrap_or_default().to_owned()))
}

/// The whole lines from `offset` on, and where they end.
fn read_from(path: &Path, offset: u64) -> (Vec<Value>, u64) {
    let Ok(mut f) = std::fs::File::open(path) else { return (Vec::new(), offset) };
    let len = f.metadata().map_or(offset, |m| m.len());
    if len < offset {
        return (Vec::new(), len); // rewritten: start again from its end
    }
    let mut bytes = Vec::new();
    if f.seek(SeekFrom::Start(offset)).is_err() || f.take(len - offset).read_to_end(&mut bytes).is_err() {
        return (Vec::new(), offset);
    }
    // A line still being written waits for the next look.
    let whole = bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
    let lines = String::from_utf8_lossy(&bytes[..whole]).lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
    (lines, offset + whole as u64)
}

/// A turn going on now, by a log's last lines: what was asked for it.
fn going(tail: &[Value]) -> Option<String> {
    let mut asked = None;
    let mut on = false;
    for line in tail {
        if line["type"] != "event_msg" {
            continue;
        }
        match line["payload"]["type"].as_str() {
            Some("task_started") => on = true,
            Some("task_complete" | "turn_aborted") => on = false,
            Some("user_message") => asked = line["payload"]["message"].as_str().map(str::to_owned),
            _ => {}
        }
    }
    on.then(|| asked.unwrap_or_default())
}

fn event(id: &str, cwd: &str, path: &Path, name: &str, extra: Value) -> Value {
    let mut e = json!({
        "hook_event_name": name,
        "session_id": id,
        "cwd": cwd,
        "transcript_path": path.to_string_lossy(),
        "moonlet_from_log": true,
    });
    if let (Some(e), Value::Object(extra)) = (e.as_object_mut(), extra) {
        e.extend(extra);
    }
    e
}

fn start(id: &str, cwd: &str, path: &Path) -> Value {
    // Read from where it is: what came before was never seen, and isn't counted.
    event(id, cwd, path, "SessionStart", json!({ "source": "resume" }))
}

/// A line of a Codex log as the event its hook would have sent, if it stands for one.
fn event_of(line: &Value, id: &str, cwd: &str, path: &Path) -> Option<Value> {
    let p = &line["payload"];
    match (line["type"].as_str()?, p["type"].as_str()?) {
        ("event_msg", "user_message") => Some(event(id, cwd, path, "UserPromptSubmit", json!({ "prompt": p["message"] }))),
        ("event_msg", "task_complete") => Some(event(id, cwd, path, "Stop", json!({ "last_assistant_message": p["last_agent_message"] }))),
        ("event_msg", "turn_aborted") => Some(event(id, cwd, path, "Interrupt", json!({}))),
        ("response_item", "function_call" | "custom_tool_call") => Some(event(id, cwd, path, "PostToolUse", json!({ "tool_name": p["name"] }))),
        ("response_item", "local_shell_call") => Some(event(id, cwd, path, "PostToolUse", json!({ "tool_name": "shell" }))),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// A line as Codex writes it, stamped with when it was written.
    fn line(kind: &str, payload: Value) -> String {
        line_at(SystemTime::now(), kind, payload)
    }

    fn line_at(at: SystemTime, kind: &str, payload: Value) -> String {
        let time = chrono::DateTime::<chrono::Utc>::from(at).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        json!({ "timestamp": time, "type": kind, "payload": payload }).to_string() + "\n"
    }

    #[test]
    fn a_log_names_its_chat() {
        let id = |name: &str| id_in_name(Path::new(name)).map(str::to_owned);
        assert_eq!(id("/s/rollout-2026-12-07T12-00-00-01a23c50-13e8-70c1-a0c8-b6a0ceec8865.jsonl").as_deref(), Some("01a23c50-13e8-70c1-a0c8-b6a0ceec8865"));
        assert_eq!(id("/s/rollout-c1.jsonl"), None);
        assert_eq!(id("/s/rollout-2026-12-07T12-00-00-zzzzzzzz-13e8-70c1-a0c8-b6a0ceec8865.jsonl"), None, "only hex and dashes");
    }

    #[test]
    fn a_log_line_is_told_as_its_hook_would_tell_it() {
        let at = Path::new("/tmp/rollout.jsonl");
        let of = |l: String| event_of(&serde_json::from_str(&l).unwrap(), "c1", "/work/shop", at);
        let asked = of(line("event_msg", json!({ "type": "user_message", "message": "fix the cart" }))).unwrap();
        assert_eq!((asked["hook_event_name"].as_str(), asked["prompt"].as_str(), asked["moonlet_from_log"].as_bool()), (Some("UserPromptSubmit"), Some("fix the cart"), Some(true)));
        assert_eq!(of(line("event_msg", json!({ "type": "task_complete", "last_agent_message": "Fixed." }))).unwrap()["last_assistant_message"], "Fixed.");
        assert_eq!(of(line("response_item", json!({ "type": "function_call", "name": "apply_patch" }))).unwrap()["tool_name"], "apply_patch");
        assert_eq!(of(line("event_msg", json!({ "type": "turn_aborted" }))).unwrap()["hook_event_name"], "Interrupt");
        assert!(of(line("event_msg", json!({ "type": "token_count" }))).is_none());
        assert!(of(line("response_item", json!({ "type": "message" }))).is_none());
    }

    #[test]
    fn an_unheard_app_chat_is_followed_and_a_heard_one_left_alone() {
        let root = std::env::temp_dir().join(format!("moonlet-follow-{}", std::process::id()));
        let day = root.join(chrono::Local::now().date_naive().format("%Y/%m/%d").to_string());
        std::fs::create_dir_all(&day).unwrap();
        let log = day.join("rollout-2026-12-07T12-00-00-c1.jsonl");
        let meta = |id: &str, originator: &str| line("session_meta", json!({ "id": id, "originator": originator, "cwd": "/work/shop" }));
        std::fs::write(&log, meta("c1", "Codex Desktop") + &line("event_msg", json!({ "type": "task_started" })) + &line("event_msg", json!({ "type": "user_message", "message": "fix the cart" }))).unwrap();
        // The terminal's chats have working hooks: never followed.
        std::fs::write(day.join("rollout-2026-12-07T12-00-00-t1.jsonl"), meta("t1", "codex_cli_rs") + &line("event_msg", json!({ "type": "task_started" }))).unwrap();
        let mut follow = Follow::default();
        let none = HashSet::new();
        let names = |events: &[Value]| events.iter().map(|e| e["hook_event_name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
        assert!(follow.poll(&root, SystemTime::now(), &none).is_empty(), "a turn's wait, so working hooks speak first");
        let first = follow.poll(&root, SystemTime::now(), &none);
        assert_eq!(names(&first), ["SessionStart", "UserPromptSubmit"], "going on now: told as asked");
        assert_eq!((first[1]["session_id"].as_str(), first[1]["prompt"].as_str(), first[1]["cwd"].as_str()), (Some("c1"), Some("fix the cart"), Some("/work/shop")));
        assert!(follow.is_ours("c1"));
        // Its next lines, as they're written; a line still being written waits.
        let mut f = std::fs::OpenOptions::new().append(true).open(&log).unwrap();
        f.write_all(line("response_item", json!({ "type": "function_call", "name": "shell" })).as_bytes()).unwrap();
        f.write_all(br#"{"type":"event_msg","payload":{"type":"task_comp"#).unwrap();
        assert_eq!(names(&follow.poll(&root, SystemTime::now(), &none)), ["PostToolUse"]);
        f.write_all(b"lete\",\"last_agent_message\":\"Fixed.\"}}\n").unwrap();
        assert_eq!(names(&follow.poll(&root, SystemTime::now(), &none)), ["Stop"]);
        // A turn quiet for ten minutes (a long build) is still followed, and its end still told. Its file's modified
        // time says nothing: on Windows it's the time Codex opened it, an hour ago here.
        f.write_all(line_at(SystemTime::now() - Duration::from_secs(600), "event_msg", json!({ "type": "user_message", "message": "now build it" })).as_bytes()).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(3600)).unwrap();
        assert_eq!(names(&follow.poll(&root, SystemTime::now(), &none)), ["UserPromptSubmit"]);
        assert!(follow.poll(&root, SystemTime::now(), &none).is_empty());
        f.write_all(line("event_msg", json!({ "type": "task_complete", "last_agent_message": "Built." })).as_bytes()).unwrap();
        assert_eq!(names(&follow.poll(&root, SystemTime::now(), &none)), ["Stop"]);
        // Its hooks speak for it: left to them.
        follow.forget("c1");
        f.write_all(line("event_msg", json!({ "type": "user_message", "message": "and the tests" })).as_bytes()).unwrap();
        let heard: HashSet<String> = ["c1".to_owned()].into();
        assert!(follow.poll(&root, SystemTime::now(), &heard).is_empty());
        assert!(!follow.is_ours("c1"));
        std::fs::remove_dir_all(&root).ok();
    }
}
