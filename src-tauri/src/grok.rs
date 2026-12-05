//! Grok Build's terminal (`grok`), in the shape Moonlet's sessions read. It names events like Claude Code and adds
//! its own fields. Moonlet has hooks of its own there (agents.rs); in folders you trust it also runs Claude Code's,
//! and those copies are dropped (ipc.rs), or its chats would count as Claude's too. Its hooks carry no tokens;
//! `grok usage <session>` does, per turn (a fifth of a second), so Moonlet asks when a turn ends.
//!
//! A turn's figure has the helpers in it that finished by its end, also one that worked in the background and then
//! woke its chat, and one that was stopped. Only a helper still at work when its chat closes is in nobody's figure:
//! its own log has what it used (`left_out`).

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

/// How long a finished turn's tokens may take to be saved (about a second when measured).
const USAGE_WAIT: Duration = Duration::from_secs(3);

/// The `grok` program, when it's installed.
pub fn program() -> Option<PathBuf> {
    let name = if cfg!(windows) { "grok.exe" } else { "grok" };
    Some(dirs::home_dir()?.join(".grok").join("bin").join(name)).filter(|p| p.is_file())
}

/// An event from Grok's terminal: its own fields, which Claude Code never sends.
pub fn is_grok(event: &Value) -> bool {
    event["hookEventName"].is_string() && event["workspaceRoot"].is_string()
}

/// The event as the session logic reads it, or `None` for one Moonlet doesn't use: a helper agent's own events,
/// and the second Stop that closing the window sends after SessionEnd.
pub fn normalize(event: &Value) -> Option<Value> {
    let original = event["hook_event_name"].as_str()?;
    if let ("SubagentStart" | "SubagentStop", Some(helper)) = (original, event["subagentId"].as_str().filter(|h| !h.is_empty())) {
        // Its start names the chat it works for; its stop only names itself.
        let name = if original == "SubagentStart" { "HelperStart" } else { "HelperStop" };
        let id = event["session_id"].as_str().or_else(|| event["sessionId"].as_str()).filter(|s| !s.is_empty())?;
        return Some(json!({ "hook_event_name": name, "source_event": original, "session_id": id, "helper": helper }));
    }
    if event["subagentType"].is_string() {
        return None;
    }
    let id = event["session_id"].as_str().or_else(|| event["sessionId"].as_str()).filter(|s| !s.is_empty())?;
    let cwd = event["cwd"].as_str().filter(|s| !s.is_empty()).or_else(|| event["workspaceRoot"].as_str()).unwrap_or_default();
    let mut out = json!({ "hook_event_name": original, "source_event": original, "session_id": id, "cwd": cwd });
    match original {
        "SessionStart" => out["source"] = json!("startup"),
        "UserPromptSubmit" => out["prompt"] = event["prompt"].clone(),
        "PostToolUse" => {
            out["tool_name"] = event.get("tool_name").unwrap_or(&event["toolName"]).clone();
            out["tool_input"] = event.get("tool_input").unwrap_or(&event["toolInput"]).clone();
        }
        "Stop" if event["reason"] == "shutdown" => return None,
        "Stop" => {
            out["last_assistant_message"] = event.get("last_assistant_message").unwrap_or(&event["lastAssistantMessage"]).clone();
            out["timestamp"] = event["timestamp"].clone();
        }
        // A turn you stopped, or that failed, used what it used.
        "StopCancelled" | "StopFailure" => {
            out["hook_event_name"] = json!("Stop");
            out["status"] = json!(if original == "StopCancelled" { "aborted" } else { "error" });
            out["timestamp"] = event["timestamp"].clone();
        }
        "Notification" => {
            out["notification_type"] = event.get("notification_type").unwrap_or(&event["notificationType"]).clone();
            out["message"] = event["message"].clone();
        }
        "SessionEnd" => {}
        _ => return None,
    }
    if let Some(log) = event["transcriptPath"].as_str().or_else(|| event["transcript_path"].as_str()) {
        let (title, context) = facts(Path::new(log));
        out["moonlet_title"] = json!(title);
        out["moonlet_context"] = json!(context);
        out["moonlet_log"] = json!(log);
    }
    Some(out)
}

/// What Grok keeps beside a chat's log: its title, and how much of its context is used (tokens, of how many).
fn facts(log: &Path) -> (Option<String>, Option<(u64, u64)>) {
    let read = |name: &str| -> Value {
        let path = log.with_file_name(name);
        let small = std::fs::metadata(&path).is_ok_and(|m| m.len() < 256 * 1024);
        small.then(|| std::fs::read(&path).ok()).flatten().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    };
    let signals = read("signals.json");
    let context = signals["contextTokensUsed"].as_u64().zip(signals["contextWindowTokens"].as_u64()).filter(|(used, max)| *used > 0 && *max > 0);
    (read("summary.json")["generated_title"].as_str().filter(|t| !t.is_empty()).map(str::to_owned), context)
}

fn ms(time: &Value) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(time.as_str()?).ok().map(|t| t.timestamp_millis())
}

/// The turn that ended at `stop` (ms), from `grok usage`: its number, model and tokens, and those of helpers on
/// other models. A turn's own figure has its helpers in it, so they're told apart only by model.
fn turn(usage: &Value, stop: i64, counted: u64) -> Option<(u64, String, Value, Vec<Value>)> {
    let t = usage["turns"].as_array()?.iter().max_by_key(|t| t["turnNumber"].as_u64())?;
    let number = t["turnNumber"].as_u64()?;
    if number <= counted || ms(&t["endedAt"])? < stop - 2_000 {
        return None;
    }
    let model = t["primaryModelId"].as_str().unwrap_or("grok");
    let each = t["modelUsage"].as_object().filter(|m| m.contains_key(model));
    let helpers = each.map(|_| by_model(t, Some(model))).unwrap_or_default();
    Some((number, model.to_owned(), tokens(each.map_or(t, |m| &m[model])), helpers))
}

/// Tokens by the model they ran on, but for one.
fn by_model(usage: &Value, but: Option<&str>) -> Vec<Value> {
    let each = usage["modelUsage"].as_object().into_iter().flatten().filter(|(m, _)| Some(m.as_str()) != but);
    each.map(|(m, t)| {
        let mut used = tokens(t);
        used["model"] = json!(m);
        used
    })
    .collect()
}

/// A chat's log, as far as it's about turns and helpers: when (ms), and what.
fn updates(log: &Path) -> Vec<(u64, Value)> {
    let Ok(file) = std::fs::File::open(log) else { return Vec::new() };
    let about = |l: &String| ["\"turn_completed\"", "\"subagent_spawned\"", "\"subagent_finished\""].iter().any(|w| l.contains(w));
    let read = |l: String| -> Option<(u64, Value)> {
        let mut e: Value = serde_json::from_str(&l).ok()?;
        let at = e["timestamp_us"].as_u64().map(|us| us / 1000).or_else(|| e["timestamp"].as_u64().map(|s| s * 1000))?;
        Some((at, e["params"]["update"].take()))
    };
    BufReader::new(file).lines().map_while(Result::ok).filter(about).filter_map(read).collect()
}

/// What helpers used that's in no turn of their chat: those still at work when it closed. Only what they did since
/// `since` (ms). A helper's own helpers as well.
fn left_out(log: &Path, since: u64, deeper: u8) -> Vec<Value> {
    // Until when each helper's use is in its chat's figures: its latest end before a turn's.
    let (mut until, mut ended) = (HashMap::<String, u64>::new(), HashMap::<String, u64>::new());
    for (at, u) in updates(log) {
        let helper = u["child_session_id"].as_str().filter(|id| is_id(id)).map(str::to_owned);
        match (u["sessionUpdate"].as_str().unwrap_or_default(), helper) {
            ("subagent_spawned", Some(id)) => _ = until.entry(id).or_default(),
            ("subagent_finished", Some(id)) => _ = ended.insert(id, at),
            ("turn_completed", _) => until.extend(ended.drain()),
            _ => {}
        }
    }
    let Some(folder) = log.parent().and_then(Path::parent) else { return Vec::new() };
    let name = log.file_name().unwrap_or_default();
    let mut out = Vec::new();
    for (id, until) in until {
        let theirs = folder.join(id).join(name);
        for (at, u) in updates(&theirs) {
            if u["sessionUpdate"] == "turn_completed" && at > until && at >= since {
                out.extend(by_model(&u["usage"], None));
            }
        }
        if deeper > 0 {
            out.extend(left_out(&theirs, since, deeper - 1));
        }
    }
    out
}

/// It goes on a command line and in a path: only an id, never an option or a folder.
fn is_id(id: &str) -> bool {
    !id.is_empty() && !id.starts_with('-') && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Each chat's log, and when Moonlet first saw the chat (ms).
static SEEN: Mutex<Option<HashMap<String, (u64, PathBuf)>>> = Mutex::new(None);
/// How long a closing chat may take to stop its helpers and write down what they used.
const CLOSING: Duration = Duration::from_secs(4);

/// Remember a chat's log, and when the chat closes, add what its helpers used that Grok leaves out. Blocks: not for
/// a hook that waits.
pub fn closing(event: &mut Value) {
    let Some(id) = event["session_id"].as_str().map(str::to_owned) else { return };
    let mut held = SEEN.lock().unwrap();
    let seen = held.get_or_insert_with(HashMap::new);
    if event["hook_event_name"] != "SessionEnd" {
        if let Some(log) = event["moonlet_log"].as_str() {
            seen.entry(id).or_insert_with(|| (crate::paths::now_ms(), PathBuf::from(log)));
        }
        return;
    }
    let Some((since, log)) = seen.remove(&id) else { return };
    drop(held);
    std::thread::sleep(CLOSING);
    event["helper_tokens"] = json!(left_out(&log, since, 2));
}

/// Grok's `inputTokens` is the whole prompt, cached parts included; Moonlet keeps the parts apart, as for the others.
fn tokens(t: &Value) -> Value {
    let n = |k: &str| t[k].as_u64().unwrap_or(0);
    let (read, write) = (n("cachedReadTokens"), n("cacheCreationTokens"));
    json!({ "input": n("inputTokens").saturating_sub(read + write), "cache_read": read, "cache_write": write, "output": n("outputTokens") })
}

/// The last turn counted in each session, so none counts twice.
static COUNTED: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

/// A finished turn's tokens, added to its Stop event once Grok has saved them. Blocks: not for a hook that waits.
pub fn add_usage(event: &mut Value) {
    let Some(program) = program() else { return };
    let id = event["session_id"].as_str().unwrap_or_default().to_owned();
    if event["hook_event_name"] != "Stop" || !is_id(&id) {
        return;
    }
    let Some(stop) = ms(&event["timestamp"]) else { return };
    let until = Instant::now() + USAGE_WAIT;
    loop {
        let mut c = Command::new(&program);
        c.args(["usage", &id]).stdin(Stdio::null()).stderr(Stdio::null());
        crate::system::no_window(&mut c);
        let usage = c.output().ok().and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok()).unwrap_or_default();
        {
            let mut held = COUNTED.lock().unwrap();
            let counted = held.get_or_insert_with(HashMap::new);
            if let Some((number, model, tokens, helpers)) = turn(&usage, stop, counted.get(&id).copied().unwrap_or(0)) {
                counted.insert(id, number);
                event["model"] = json!(model);
                event["tokens"] = tokens;
                event["helper_tokens"] = json!(helpers);
                return;
            }
        }
        if Instant::now() > until {
            // Not saved (it can leave out a turn that was stopped): the chat's log has it.
            let log = PathBuf::from(event["moonlet_log"].as_str().unwrap_or_default());
            let last = updates(&log).into_iter().rfind(|(at, u)| u["sessionUpdate"] == "turn_completed" && *at as i64 >= stop - 2_000);
            let mut used = last.map(|(_, u)| by_model(&u["usage"], None)).unwrap_or_default().into_iter();
            if let Some(first) = used.next() {
                event["model"] = first["model"].clone();
                event["tokens"] = first;
                event["helper_tokens"] = used.collect();
            }
            return;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(name: &str) -> Value {
        // The fields Grok 1.0.98 sends with every event.
        json!({ "hookEventName": "x", "hook_event_name": name, "sessionId": "s1", "session_id": "s1", "cwd": "C:\\p", "workspaceRoot": "C:\\p", "timestamp": "2026-12-02T08:58:45.591Z" })
    }

    #[test]
    fn a_grok_chat_is_not_a_claude_code_session() {
        assert!(is_grok(&event("Stop")));
        assert!(!is_grok(&json!({ "hook_event_name": "Stop", "session_id": "c1", "cwd": "C:\\p" })), "Claude Code");
        let mut e = event("UserPromptSubmit");
        e["prompt"] = json!("Fix the build");
        let n = normalize(&e).unwrap();
        assert_eq!((n["session_id"].as_str(), n["prompt"].as_str(), n["cwd"].as_str()), (Some("s1"), Some("Fix the build"), Some("C:\\p")));
    }

    #[test]
    fn each_turn_ends_once() {
        let mut e = event("Stop");
        e["reason"] = json!("end_turn");
        e["last_assistant_message"] = json!("ok");
        assert_eq!(normalize(&e).unwrap()["last_assistant_message"], "ok");
        e["reason"] = json!("shutdown");
        assert!(normalize(&e).is_none(), "closing the window");
        let stopped = normalize(&event("StopCancelled")).unwrap();
        assert_eq!((stopped["status"].as_str(), &stopped["timestamp"]), (Some("aborted"), &event("Stop")["timestamp"]), "its tokens are looked up too");
        assert_eq!(normalize(&event("StopFailure")).unwrap()["hook_event_name"], "Stop");
        let mut helper = event("SessionEnd");
        helper["subagentType"] = json!("explore");
        assert!(normalize(&helper).is_none());
        assert!(normalize(&event("PreCompact")).is_none());
    }

    #[test]
    fn helpers_and_what_grok_keeps_beside_a_chat() {
        let mut start = event("SubagentStart");
        start["subagentId"] = json!("h1");
        start["subagentType"] = json!("general-purpose");
        assert_eq!(normalize(&start).unwrap(), json!({ "hook_event_name": "HelperStart", "source_event": "SubagentStart", "session_id": "s1", "helper": "h1" }));
        let mut stop = start.clone();
        (stop["hook_event_name"], stop["session_id"]) = (json!("SubagentStop"), json!("child"));
        assert_eq!(normalize(&stop).unwrap()["hook_event_name"], "HelperStop");
        let dir = std::env::temp_dir().join(format!("moonlet-grok-facts-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("summary.json"), r#"{"generated_title":"Pricing section"}"#).unwrap();
        std::fs::write(dir.join("signals.json"), r#"{"contextTokensUsed":64000,"contextWindowTokens":256000}"#).unwrap();
        let mut e = event("Stop");
        e["transcriptPath"] = json!(dir.join("updates.jsonl"));
        let n = normalize(&e).unwrap();
        assert_eq!((n["moonlet_title"].as_str(), &n["moonlet_context"]), (Some("Pricing section"), &json!([64000, 256000])));
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(facts(&dir.join("updates.jsonl")), (None, None));
    }

    #[test]
    fn a_helper_cut_off_by_its_chat_closing_counts_once() {
        // As Grok 1.0.98 writes them, with made-up numbers.
        let dir = std::env::temp_dir().join(format!("moonlet-grok-left-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let write = |id: &str, lines: &[Value]| {
            std::fs::create_dir_all(dir.join(id)).unwrap();
            let all: String = lines.iter().map(|l| format!("{l}\n")).collect();
            std::fs::write(dir.join(id).join("updates.jsonl"), all).unwrap();
        };
        let line = |at: u64, update: Value| json!({ "timestamp": at / 1000, "timestamp_us": at * 1000, "method": "_x.ai/session/update", "params": { "sessionId": "x", "update": update } });
        let spawned = |at: u64, id: &str| line(at, json!({ "sessionUpdate": "subagent_spawned", "child_session_id": id }));
        let finished = |at: u64, id: &str, how: &str| line(at, json!({ "sessionUpdate": "subagent_finished", "child_session_id": id, "status": how }));
        let turn = |at: u64, model: &str, input: u64, read: u64, out: u64| {
            let used = json!({ "inputTokens": input, "cachedReadTokens": read, "cacheCreationTokens": 0, "outputTokens": out });
            line(at, json!({ "sessionUpdate": "turn_completed", "stop_reason": "cancelled", "usage": { "modelUsage": { model: used } } }))
        };
        // h1 finished in its turn, h2 woke its chat, h3 was stopped by it: all in the chat's turns. h4 was still at
        // work when the chat closed. h1 was then given more to do, and was cut off too.
        write("c1", &[
            spawned(1000, "h1"), finished(2000, "h1", "completed"), spawned(2500, "h2"), turn(3000, "grok-4.7-build", 9000, 0, 90),
            finished(4000, "h2", "completed"), turn(5000, "grok-4.7-build", 9000, 0, 90),
            spawned(5500, "h3"), finished(6000, "h3", "cancelled"), spawned(6500, "h4"), turn(7000, "grok-4.7-build", 9000, 0, 90),
            spawned(7500, "../c1"),
        ]);
        write("h1", &[turn(1900, "grok-4.7-build", 500, 0, 5), turn(8000, "grok-4.7-build", 40, 0, 4)]);
        write("h2", &[turn(3900, "grok-4.7-build", 500, 0, 5)]);
        write("h3", &[turn(5900, "grok-4.7-build", 500, 0, 5)]);
        write("h4", &[spawned(6600, "h5"), turn(8000, "grok-4.7-mini", 1000, 400, 7)]);
        write("h5", &[turn(8000, "grok-4.7-mini", 20, 0, 2)]);
        let log = dir.join("c1").join("updates.jsonl");
        let used = |since: u64| {
            let mut out: Vec<(String, u64, u64)> = left_out(&log, since, 2).iter().map(|t| (t["model"].as_str().unwrap().to_owned(), t["input"].as_u64().unwrap(), t["output"].as_u64().unwrap())).collect();
            out.sort();
            out
        };
        let of = |m: &str, i: u64, o: u64| (m.to_owned(), i, o);
        assert_eq!(used(0), vec![of("grok-4.7-build", 40, 4), of("grok-4.7-mini", 20, 2), of("grok-4.7-mini", 600, 7)]);
        assert_eq!(used(9000), vec![], "reopened later: what came before is not counted again");
        assert!(left_out(&dir.join("none").join("updates.jsonl"), 0, 2).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_turns_tokens_count_once_and_only_its_own() {
        let t = |n: u64, at: &str| json!({ "turnNumber": n, "endedAt": at, "inputTokens": 36622, "outputTokens": 156, "cachedReadTokens": 18816, "cacheCreationTokens": 0, "primaryModelId": "grok-4.7-build" });
        let usage = json!({ "turns": [t(1, "2026-12-02T08:50:00Z"), t(2, "2026-12-02T08:58:46.514Z")] });
        let stop = ms(&json!("2026-12-02T08:58:45.591Z")).unwrap();
        let (number, model, tokens, helpers) = turn(&usage, stop, 1).unwrap();
        assert!(helpers.is_empty());
        assert_eq!((number, model.as_str()), (2, "grok-4.7-build"));
        assert_eq!(tokens, json!({ "input": 17806, "cache_read": 18816, "cache_write": 0, "output": 156 }));
        // A helper on another model is in the turn's total: each counts at its own price, and nothing counts twice.
        let mut mixed = usage.clone();
        let of = |input: u64, read: u64, out: u64| json!({ "inputTokens": input, "outputTokens": out, "cachedReadTokens": read, "cacheCreationTokens": 0 });
        mixed["turns"][1]["modelUsage"] = json!({ "grok-4.7-build": of(30000, 10000, 100), "grok-4.7-mini": of(6622, 6000, 56) });
        let (_, _, tokens, helpers) = turn(&mixed, stop, 1).unwrap();
        assert_eq!(tokens, json!({ "input": 20000, "cache_read": 10000, "cache_write": 0, "output": 100 }));
        assert_eq!(helpers, vec![json!({ "model": "grok-4.7-mini", "input": 622, "cache_read": 6000, "cache_write": 0, "output": 56 })]);
        assert!(turn(&usage, stop, 2).is_none(), "already counted");
        assert!(turn(&json!({ "turns": [t(1, "2026-12-02T08:50:00Z")] }), stop, 0).is_none(), "an older turn: this one isn't saved yet");
    }
}
