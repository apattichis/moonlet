//! Cursor's hooks, in the shape Moonlet's sessions read. Cursor names its events in
//! camelCase, sends its workspace rather than a working folder, and reports a turn's
//! tokens when the turn ends (with `stop`; not in Cursor's docs, found by testing).
//!
//! A helper's log sits in its chat's folder (`agent-transcripts/<chat>/subagents/<helper>.jsonl`), so its own events
//! can be told from a chat's. Its tokens come with its own `stop`, and for some accounts with `subagentStop` too.

use serde_json::{Value, json};

/// A Cursor hook event as the session logic reads it, or `None` for one Moonlet doesn't use.
/// `source_event` keeps Cursor's own name, which the Agents page shows.
pub fn normalize(event: &Value) -> Option<Value> {
    let original = event["hook_event_name"].as_str()?;
    if let Some((chat, helper)) = works_for(event["transcript_path"].as_str().unwrap_or_default()) {
        let mut out = json!({ "hook_event_name": "HelperNote", "source_event": original, "session_id": chat, "child": helper, "model": model(event) });
        match original {
            "stop" => out["tokens"] = tokens(event),
            "postToolUse" => out["tool_name"] = event["tool_name"].clone(),
            _ => {}
        }
        return Some(out);
    }
    if matches!(original, "subagentStart" | "subagentStop") {
        return helper_event(original, event);
    }
    let name = match original {
        "sessionStart" => "SessionStart",
        "beforeSubmitPrompt" => "UserPromptSubmit",
        "postToolUse" => "PostToolUse",
        "afterAgentResponse" => "AgentReply",
        "stop" => "Stop",
        "sessionEnd" => "SessionEnd",
        _ => return None,
    };
    let id = event["session_id"].as_str().or_else(|| event["conversation_id"].as_str()).filter(|s| !s.is_empty())?;
    let cwd = event["workspace_roots"][0].as_str().map(workspace_path).or_else(|| event["cwd"].as_str().map(str::to_owned));
    let mut out = json!({
        "hook_event_name": name,
        "source_event": original,
        "session_id": id,
        "cwd": cwd.unwrap_or_default(),
        "model": model(event),
    });
    match name {
        // A sessionStart is a new chat, so all of it is new work.
        "SessionStart" => out["source"] = json!("startup"),
        "UserPromptSubmit" => out["prompt"] = event["prompt"].clone(),
        "PostToolUse" => {
            out["tool_name"] = event["tool_name"].clone();
            out["tool_input"] = event["tool_input"].clone();
        }
        "AgentReply" => out["text"] = event["text"].clone(),
        "Stop" => {
            out["status"] = event["status"].clone();
            out["tokens"] = tokens(event);
        }
        _ => {}
    }
    Some(out)
}

/// A helper started for a chat, or one of them stopped.
fn helper_event(original: &str, event: &Value) -> Option<Value> {
    let first = |keys: &[&str]| keys.iter().find_map(|k| event[*k].as_str().filter(|v| !v.is_empty())).map(str::to_owned);
    let chat = first(&["parent_conversation_id", "conversation_id", "session_id"])?;
    let child = first(&["child_conversation_id"]);
    let helper = first(&["subagent_id", "tool_call_id"]).or_else(|| child.clone())?;
    let start = original == "subagentStart";
    let mut out = json!({ "hook_event_name": if start { "HelperStart" } else { "HelperStop" }, "source_event": original, "session_id": chat, "helper": helper });
    if !start && let Some(child) = child {
        out["child"] = json!(child);
        out["model"] = model(event);
        out["tokens"] = tokens(event);
    }
    Some(out)
}

/// The chat a helper works for and the helper, by where its log is.
fn works_for(transcript: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = transcript.split(['/', '\\']).collect();
    let at = parts.iter().rposition(|p| *p == "subagents")?;
    (at >= 2 && parts[at - 2] == "agent-transcripts").then_some(())?;
    let helper = parts.get(at + 1)?.rsplit_once('.')?.0;
    Some((parts[at - 1].to_owned(), helper.to_owned()))
}

/// The model a turn ran on. Cursor's Auto reports itself as "default".
fn model(event: &Value) -> Value {
    match event["model_id"].as_str().filter(|m| !m.is_empty()).or_else(|| event["model"].as_str()) {
        Some("default") => json!("auto"),
        Some(m) => json!(m),
        None => Value::Null,
    }
}

/// A turn's tokens. Cursor's `input_tokens` is the whole prompt, cached reads included (seen in real runs: it
/// stays near the context size while the cached part varies); Moonlet keeps the parts apart, as for the other
/// agents. Cache writes are taken to be inside it too, being part of the prompt; when the numbers show they
/// can't be (writes larger than what's left), only the cached reads come off.
fn tokens(event: &Value) -> Value {
    let n = |k: &str| event[k].as_u64().unwrap_or(0);
    let (input, read, write) = (n("input_tokens"), n("cache_read_tokens"), n("cache_write_tokens"));
    let fresh = input.checked_sub(read + write).unwrap_or_else(|| input.saturating_sub(read));
    json!({
        "input": fresh,
        "cache_read": read,
        "cache_write": write,
        "output": n("output_tokens"),
    })
}

/// Cursor writes Windows folders as URI paths ("/c:/Users/me/app"); this gives back "C:\Users\me\app".
fn workspace_path(root: &str) -> String {
    let b = root.as_bytes();
    let path = if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
        format!("{}{}", root[1..2].to_ascii_uppercase(), &root[2..])
    } else {
        root.to_owned()
    };
    if cfg!(windows) { path.replace('/', "\\") } else { path }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_turn_reads_like_any_agents_turn() {
        // Fields as Cursor 3.28.7 sends them.
        let stop = json!({
            "hook_event_name": "stop", "conversation_id": "c1", "session_id": "c1", "generation_id": "g1",
            "model": "default", "model_id": "default", "status": "completed", "loop_count": 0,
            "input_tokens": 39804, "output_tokens": 127, "cache_read_tokens": 8448, "cache_write_tokens": 0,
            "workspace_roots": ["/c:/Users/me/storefront"], "transcript_path": "c:\\x.jsonl"
        });
        let e = normalize(&stop).unwrap();
        assert_eq!(e["hook_event_name"], "Stop");
        assert_eq!(e["source_event"], "stop");
        assert_eq!(e["session_id"], "c1");
        assert_eq!(e["model"], "auto");
        assert_eq!(e["tokens"], json!({ "input": 31356, "cache_read": 8448, "cache_write": 0, "output": 127 }));
        // Never a transcript to read: Cursor's tokens come with its hooks.
        assert!(e.get("transcript_path").is_none());
        let cwd = e["cwd"].as_str().unwrap();
        assert!(cwd.starts_with("C:") && cwd.ends_with("storefront"));
    }

    #[test]
    fn cache_writes_come_off_only_when_they_fit() {
        let stop = |input: u64, read: u64, write: u64| {
            json!({ "hook_event_name": "stop", "session_id": "c1", "input_tokens": input, "cache_read_tokens": read, "cache_write_tokens": write, "output_tokens": 10 })
        };
        // Writes inside the prompt figure: both parts come off.
        assert_eq!(normalize(&stop(40_000, 8_000, 12_000)).unwrap()["tokens"]["input"], 20_000);
        // Writes that can't be inside it: only the cached reads come off, never a silent zero.
        assert_eq!(normalize(&stop(10_000, 8_000, 30_000)).unwrap()["tokens"]["input"], 2_000);
    }

    #[test]
    fn a_helper_is_its_chats() {
        // Fields as Cursor 3.32.25 sends them.
        let start = json!({
            "hook_event_name": "subagentStart", "conversation_id": "c1", "session_id": "c1", "parent_conversation_id": "c1", "generation_id": "g1",
            "model": "grok-4.7", "subagent_id": "call_1", "subagent_type": "explore", "task": "Find it", "tool_call_id": "call_1",
            "is_parallel_worker": false, "transcript_path": r"c:\Users\me\.cursor\projects\x\agent-transcripts\c1\c1.jsonl"
        });
        assert_eq!(normalize(&start).unwrap(), json!({ "hook_event_name": "HelperStart", "source_event": "subagentStart", "session_id": "c1", "helper": "call_1" }));
        let mut stop = start.clone();
        stop["hook_event_name"] = json!("subagentStop");
        let quiet = normalize(&stop).unwrap();
        assert_eq!((quiet["hook_event_name"].as_str(), quiet["helper"].as_str(), quiet.get("tokens")), (Some("HelperStop"), Some("call_1"), None));
        for (k, v) in [("child_conversation_id", json!("h1")), ("input_tokens", json!(1000)), ("cache_read_tokens", json!(400)), ("output_tokens", json!(30))] {
            stop[k] = v;
        }
        let told = normalize(&stop).unwrap();
        assert_eq!((told["child"].as_str(), &told["tokens"]), (Some("h1"), &json!({ "input": 600, "cache_read": 400, "cache_write": 0, "output": 30 })));
        // Its own events, on either system: never a chat of its own.
        for log in [r"c:\Users\me\.cursor\projects\x\agent-transcripts\c1\subagents\h1.jsonl", "/Users/me/.cursor/projects/x/agent-transcripts/c1/subagents/h1.jsonl"] {
            let e = normalize(&json!({ "hook_event_name": "stop", "session_id": "h1", "conversation_id": "h1", "model_id": "grok-4.7", "input_tokens": 1000, "cache_read_tokens": 400, "output_tokens": 30, "transcript_path": log })).unwrap();
            assert_eq!(e, json!({ "hook_event_name": "HelperNote", "source_event": "stop", "session_id": "c1", "child": "h1", "model": "grok-4.7", "tokens": { "input": 600, "cache_read": 400, "cache_write": 0, "output": 30 } }));
        }
        assert_eq!(works_for(r"C:\work\subagents\notes.jsonl"), None, "a project of yours that has such a folder");
    }

    #[test]
    fn events_moonlet_doesnt_use_are_ignored() {
        assert!(normalize(&json!({ "hook_event_name": "afterAgentThought", "session_id": "c1" })).is_none());
        assert!(normalize(&json!({ "hook_event_name": "stop" })).is_none());
        let e = normalize(&json!({ "hook_event_name": "beforeSubmitPrompt", "session_id": "c1", "model_id": "claude-opus-4-7", "prompt": "Fix the build" })).unwrap();
        assert_eq!((e["hook_event_name"].as_str(), e["model"].as_str(), e["prompt"].as_str()), (Some("UserPromptSubmit"), Some("claude-opus-4-7"), Some("Fix the build")));
    }
}
