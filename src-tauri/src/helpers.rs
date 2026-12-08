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

/// What's known of each of a few files, by path.
type ByFile<T> = Mutex<Option<HashMap<PathBuf, T>>>;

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
    static SEEN: ByFile<(CodexChat, bool)> = Mutex::new(None);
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
            let path = file.path();
            if path.extension().is_none_or(|e| e != "jsonl") || !codex_written_within(&path, now, Duration::from_secs(600)) {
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

/// Whether Codex's own reviewer decides this chat's requests now: "Approve for me" in the Codex app,
/// `approvals_reviewer = "auto_review"` (`"guardian_subagent"` before Codex 0.139). Then a request never waits for
/// you: the reviewer allows it, or denies it and the chat finds another way or stops and asks you in its own words.
/// Its log says, at each turn and at each change of its settings; the last word counts. Read on from where it was
/// last read, a whole line at a time.
pub fn codex_reviewer_decides(log: &Path) -> bool {
    static READ: ByFile<(u64, bool)> = Mutex::new(None);
    let (mut at, mut decides) = READ.lock().unwrap().get_or_insert_with(HashMap::new).get(log).copied().unwrap_or((0, false));
    let Ok(mut f) = std::fs::File::open(log) else { return decides };
    if f.metadata().map_or(0, |m| m.len()) < at {
        (at, decides) = (0, false); // written anew
    }
    if f.seek(SeekFrom::Start(at)).is_err() {
        return decides;
    }
    let (mut pending, mut buf) = (Vec::new(), vec![0; 1 << 20]);
    while let Ok(n @ 1..) = f.read(&mut buf) {
        pending.extend_from_slice(&buf[..n]);
        let Some(end) = pending.iter().rposition(|&b| b == b'\n') else { continue };
        if let Some(said) = last_reviewer(&pending[..end]) {
            decides = said;
        }
        at += end as u64 + 1;
        pending.drain(..=end);
    }
    READ.lock().unwrap().get_or_insert_with(HashMap::new).insert(log.to_owned(), (at, decides));
    decides
}

/// The last `"approvals_reviewer":"…"` in these lines: whether it names Codex's reviewer. (`"requested_approvals_reviewer"`
/// is what was asked for, before any rule of the user's organization; the one without the prefix is what holds.)
fn last_reviewer(lines: &[u8]) -> Option<bool> {
    const KEY: &[u8] = b"\"approvals_reviewer\"";
    let mut said = None;
    let mut from = 0;
    while let Some(i) = lines[from..].windows(KEY.len()).position(|w| w == KEY) {
        let rest = &lines[from + i + KEY.len()..];
        let value = rest.iter().position(|&b| b == b'"').filter(|&q| rest[..q].iter().all(|&b| b == b':' || b.is_ascii_whitespace())).and_then(|q| {
            let v = &rest[q + 1..];
            v.iter().position(|&b| b == b'"').map(|e| &v[..e])
        });
        if let Some(v) = value {
            said = Some(v == b"auto_review" || v == b"guardian_subagent");
        }
        from += i + KEY.len();
    }
    said
}

/// Whether Codex's reviewer has taken up a request this chat made at `asked`: a review for it begun since. Codex keeps
/// one reviewer for a while and hands it each request in turn, and it can begin some seconds after the chat asked
/// (longer when a new reviewer has to read the chat first), so whether one is going on right now can't say.
pub fn codex_review_taken(sessions: &Path, chat: &str, asked: SystemTime) -> bool {
    // The hook takes a moment to arrive: a review begun just before is this one's.
    let since = asked - Duration::from_secs(2);
    let today = chrono::Local::now().date_naive();
    for day in [Some(today), today.pred_opt()].into_iter().flatten() {
        let Ok(files) = std::fs::read_dir(sessions.join(day.format("%Y/%m/%d").to_string())) else { continue };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            if let CodexChat::Reviewer { parent } = codex_chat(&path)
                && parent == chat
                && tail(&path).is_some_and(|t| t.lines().any(|l| l.contains("\"task_started\"") && line_time(l.as_bytes()).is_some_and(|at| at >= since)))
            {
                return true;
            }
        }
    }
    false
}

/// When a Codex log was last written: the time on its last line. Its modified time can't say. On Windows a file keeps
/// the modified time it had when it was opened until it's closed ("the last write time is not fully updated until all
/// handles that are used for writing have been closed"), and Codex keeps a chat's log open for as long as the chat.
/// Read again only once the log has grown.
pub fn codex_written(path: &Path) -> Option<SystemTime> {
    static SEEN: ByFile<(u64, Option<SystemTime>)> = Mutex::new(None);
    let meta = std::fs::metadata(path).ok()?;
    let len = meta.len();
    if let Some(&(known, at)) = SEEN.lock().unwrap().get_or_insert_with(HashMap::new).get(path)
        && known == len
    {
        return at;
    }
    let at = last_line_time(path, len).or_else(|| meta.modified().ok());
    SEEN.lock().unwrap().get_or_insert_with(HashMap::new).insert(path.to_owned(), (len, at));
    at
}

/// Whether a Codex log was written in the last `within` before `now`.
pub fn codex_written_within(path: &Path, now: SystemTime, within: Duration) -> bool {
    codex_written(path).is_some_and(|at| now.duration_since(at).unwrap_or_default() < within)
}

/// The time at the start of a log's last line. A line can be long (a step's encrypted reasoning), so it looks further
/// back until a line starts in what it read.
fn last_line_time(path: &Path, len: u64) -> Option<SystemTime> {
    let mut f = std::fs::File::open(path).ok()?;
    for back in [64 * 1024, 1024 * 1024, 16 * 1024 * 1024] {
        let from = len.saturating_sub(back);
        f.seek(SeekFrom::Start(from)).ok()?;
        let mut bytes = Vec::new();
        f.by_ref().take(len - from).read_to_end(&mut bytes).ok()?;
        // What comes before the first line break is the end of a line that starts further back.
        let whole = if from == 0 { &bytes[..] } else { bytes.iter().position(|&b| b == b'\n').map_or(&[][..], |i| &bytes[i + 1..]) };
        if let Some(at) = whole.split(|&b| b == b'\n').rev().find_map(line_time) {
            return Some(at);
        }
        if from == 0 {
            break;
        }
    }
    None
}

/// The time a Codex log line was written: `{"timestamp":"2026-12-08T01:28:33.123Z",…}`.
fn line_time(line: &[u8]) -> Option<SystemTime> {
    let rest = line.strip_prefix(br#"{"timestamp":""#)?;
    let end = rest.iter().position(|&b| b == b'"')?;
    let at = chrono::DateTime::parse_from_rfc3339(std::str::from_utf8(&rest[..end]).ok()?).ok()?;
    Some(SystemTime::from(at))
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

    /// A folder for one test's Codex logs, today's day folder inside it.
    fn codex_dir(name: &str) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("moonlet-codex-{name}-{}", std::process::id()));
        std::fs::remove_dir_all(&root).ok();
        let day = root.join(chrono::Local::now().date_naive().format("%Y/%m/%d").to_string());
        std::fs::create_dir_all(&day).unwrap();
        (root, day)
    }

    /// A line as Codex writes it: its time first.
    fn at_line(at: SystemTime, kind: &str, payload: &Value) -> String {
        let time = chrono::DateTime::<chrono::Utc>::from(at).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        format!("{}\n", json!({ "timestamp": time, "type": kind, "payload": payload }))
    }

    fn append(path: &Path, text: &str) {
        use std::io::Write;
        std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap().write_all(text.as_bytes()).unwrap();
    }

    #[test]
    fn who_decides_a_codex_chats_requests_is_read_from_its_log() {
        let (root, day) = codex_dir("decides");
        let log = day.join("rollout-2026-12-08T02-07-27-c1.jsonl");
        let now = SystemTime::now();
        let settings = |reviewer: &str, requested: &str| at_line(now, "event_msg", &json!({ "type": "thread_settings_applied", "thread_settings": { "approval_policy": "on-request", "approvals_reviewer": reviewer, "requested_approvals_reviewer": requested } }));
        append(&log, &at_line(now, "session_meta", &json!({ "id": "c1", "thread_source": "user" })));
        append(&log, &at_line(now, "turn_context", &json!({ "approval_policy": "on-request", "approvals_reviewer": "user" })));
        assert!(!codex_reviewer_decides(&log), "you decide");
        // "Approve for me", as Codex 0.174 writes it.
        append(&log, &settings("auto_review", "auto_review"));
        assert!(codex_reviewer_decides(&log));
        // A line still being written isn't read yet; once whole, it's the last word.
        append(&log, r#"{"timestamp":"2026-12-08T01:40:00.000Z","type":"turn_context","payload":{"approvals_reviewer":"us"#);
        assert!(codex_reviewer_decides(&log));
        append(&log, "er\"}}\n");
        assert!(!codex_reviewer_decides(&log), "switched back to you");
        // What was asked for isn't what holds: an organization's rule can keep you deciding.
        append(&log, &settings("user", "auto_review"));
        assert!(!codex_reviewer_decides(&log));
        // Its name before Codex 0.139.
        append(&log, &at_line(now, "turn_context", &json!({ "approvals_reviewer": "guardian_subagent" })));
        assert!(codex_reviewer_decides(&log));
        // A log written anew, shorter: read from its start.
        std::fs::write(&log, at_line(now, "turn_context", &json!({ "approvals_reviewer": "user" }))).unwrap();
        assert!(!codex_reviewer_decides(&log));
        assert!(!codex_reviewer_decides(&day.join("missing.jsonl")));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_request_is_the_reviewers_once_it_begins_a_review_after_the_ask() {
        // As on 2026-12-08: one reviewer kept for several requests, beginning each a few seconds after the chat asked.
        let (root, day) = codex_dir("taken");
        let asked = SystemTime::now() - Duration::from_secs(30);
        let started = |at: SystemTime| at_line(at, "event_msg", &json!({ "type": "task_started" }));
        let done = |at: SystemTime| at_line(at, "event_msg", &json!({ "type": "task_complete", "last_agent_message": "{\"outcome\":\"allow\"}" }));
        let reviewer = day.join("rollout-2026-12-08T02-27-01-r1.jsonl");
        append(&reviewer, &at_line(asked - Duration::from_secs(90), "session_meta", &json!({ "id": "r1", "thread_source": "guardian_review", "parent_thread_id": "c1" })));
        append(&reviewer, &(started(asked - Duration::from_secs(90)) + &done(asked - Duration::from_secs(87))));
        assert!(!codex_review_taken(&root, "c1", asked), "an earlier request's review");
        // Another chat's reviewer, at work right then: not this chat's.
        let other = day.join("rollout-2026-12-08T02-28-00-r2.jsonl");
        append(&other, &at_line(asked, "session_meta", &json!({ "id": "r2", "thread_source": "guardian_review", "parent_thread_id": "c2" })));
        append(&other, &started(asked + Duration::from_secs(1)));
        assert!(!codex_review_taken(&root, "c1", asked));
        // The kept reviewer begins on it seven seconds on: taken, before it has even decided.
        append(&reviewer, &started(asked + Duration::from_secs(7)));
        assert!(codex_review_taken(&root, "c1", asked));
        // A review begun a moment before the hook arrived is this request's.
        assert!(codex_review_taken(&root, "c1", asked + Duration::from_secs(8)));
        assert!(!codex_review_taken(&root, "c1", asked + Duration::from_secs(10)), "a request after it");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_codex_log_was_written_when_its_last_line_says() {
        // On Windows a log Codex keeps open keeps the modified time of its opening: an hour old here.
        let (root, day) = codex_dir("written");
        let now = SystemTime::now();
        let log = day.join("rollout-2026-12-08T01-05-08-h1.jsonl");
        append(&log, &at_line(now - Duration::from_secs(3600), "session_meta", &json!({ "id": "h1", "thread_source": "subagent", "parent_thread_id": "c1" })));
        append(&log, &at_line(now - Duration::from_secs(20), "event_msg", &json!({ "type": "task_started" })));
        let frozen = |path: &Path| std::fs::File::options().write(true).open(path).unwrap().set_modified(now - Duration::from_secs(3600)).unwrap();
        frozen(&log);
        assert!(codex_written_within(&log, now, Duration::from_secs(120)));
        assert!(codex_at_work(&root, now).get("c1").is_some_and(|h| h.contains("h1")), "a helper at work for an hour is still counted");
        // A last line longer than a first look (a step's encrypted reasoning), begun a second ago.
        append(&log, &at_line(now - Duration::from_secs(1), "response_item", &json!({ "type": "reasoning", "encrypted_content": "x".repeat(300_000) })));
        frozen(&log);
        let at = codex_written(&log).unwrap();
        assert!(now.duration_since(at).unwrap_or_default() < Duration::from_secs(2));
        // Once it ends, it's no longer at work.
        append(&log, &at_line(now, "event_msg", &json!({ "type": "task_complete" })));
        assert!(codex_at_work(&root, now).is_empty());
        // A log without times (an older Codex): its modified time is all there is.
        let plain = day.join("rollout-2026-12-08T00-00-00-p1.jsonl");
        append(&plain, "{\"type\":\"session_meta\",\"payload\":{}}\n");
        frozen(&plain);
        assert!(!codex_written_within(&plain, now, Duration::from_secs(120)));
        std::fs::remove_dir_all(&root).ok();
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
