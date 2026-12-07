//! What runs when an agent calls Moonlet: `moonlet hook <agent>` for hook events,
//! and `moonlet statusline` for Claude Code's status line. Both are short-lived
//! processes that never start the app; they hand the event to the running app
//! over 127.0.0.1. They must never get in the agent's way: they print nothing
//! (unless answering a permission request, or passing on the user's own status
//! line), always exit 0, and give up within a fraction of a second if the app
//! isn't running.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
#[cfg(windows)]
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde_json::{Value, json};

/// How long a permission request waits for an answer in Moonlet before the agent asks in its own window.
pub const APPROVAL_WAIT_SECS: u64 = 120;
const MAX_INPUT: u64 = 4 * 1024 * 1024;

/// The event the agent piped in. Read leniently: PowerShell may re-encode it or add a byte-order mark.
fn read_stdin() -> String {
    let mut bytes = Vec::new();
    let _ = std::io::stdin().take(MAX_INPUT).read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_owned()
}

/// Codex starts each hook with an empty environment (then adds back a filtered copy of the session's), and on
/// Windows a program without `SystemRoot` can't open any network socket, not even to 127.0.0.1: error 10106,
/// "the requested service provider could not be loaded". So the hook puts it back, from Windows itself, before
/// it talks to the app. Without this, every Codex event from the ChatGPT app was lost without a trace.
pub fn restore_environment() {
    #[cfg(windows)]
    if std::env::var_os("SystemRoot").is_none() {
        use windows_sys::Win32::System::SystemInformation::GetWindowsDirectoryW;
        let mut buf = [0u16; 260];
        // SAFETY: the buffer is valid for the length passed.
        let n = unsafe { GetWindowsDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
        let dir = if n > 0 && n < buf.len() { String::from_utf16_lossy(&buf[..n]) } else { r"C:\Windows".to_owned() };
        // SAFETY: the first thing a hook process does, on its only thread, before anything reads the environment.
        unsafe {
            std::env::set_var("SystemRoot", &dir);
            if std::env::var_os("windir").is_none() {
                std::env::set_var("windir", &dir);
            }
        }
    }
}

/// One line per event in Moonlet's data folder (logs/hooks.log): delivered, or why not. So "Moonlet didn't see
/// my session" always has an answer. Kept under 128 KB (the one before is hooks.old.log).
fn note(kind: &str, agent: &str, event: &Value, outcome: &str) {
    let path = crate::paths::data_dir().join("logs").join("hooks.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 128 * 1024) {
        let _ = std::fs::rename(&path, path.with_extension("old.log"));
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let name = event["hook_event_name"].as_str().unwrap_or(kind);
    // Which chat (the short id the chat log uses), and for Codex two marks that tell its app's own short chats apart:
    // a prompt that was one of its asks (sessions.rs `app_ask`), and a chat with no log of its own. Never a word of it.
    let id = event["session_id"].as_str().map(crate::chatlog::short).unwrap_or_default();
    let mut marks = String::new();
    if agent == "codex" {
        if event["prompt"].as_str().is_some_and(|p| p.trim_start().starts_with("This is an app-generated request")) {
            marks.push_str(" (app ask)");
        }
        if matches!(name, "SessionStart" | "UserPromptSubmit") && event["transcript_path"].as_str().is_none_or(str::is_empty) {
            marks.push_str(" (no log)");
        }
    }
    let line = format!("{} {agent} {id} {name}: {outcome}{marks}\n", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(line.as_bytes());
    }
}

/// Hand one event to the running app. `None` if it couldn't (the app isn't running, say), with the reason in the
/// hook log. `host` works out where the agent runs (so a click on the session can bring that window forward);
/// it's only called once the app is found.
fn send(kind: &str, agent: &str, event: &Value, host: impl FnOnce() -> Option<crate::host::Host>) -> Option<TcpStream> {
    let result = (|| -> Result<TcpStream, String> {
        let file = std::fs::read(crate::ipc::info_file()).map_err(|_| "Moonlet isn't running".to_owned())?;
        let info: Value = serde_json::from_slice(&file).map_err(|e| format!("unreadable ipc.json: {e}"))?;
        let port = info["port"].as_u64().and_then(|p| u16::try_from(p).ok()).ok_or("no port in ipc.json")?;
        let host = host();
        let mut stream = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(250))
            .map_err(|e| format!("couldn't reach Moonlet: {e}"))?;
        stream.set_write_timeout(Some(Duration::from_secs(1))).map_err(|e| e.to_string())?;
        writeln!(stream, "{}", json!({ "token": info["token"], "kind": kind, "agent": agent, "event": event, "host": host, "chat": crate::host::chat() }))
            .map_err(|e| format!("couldn't send: {e}"))?;
        Ok(stream)
    })();
    note(kind, agent, event, result.as_ref().map_or_else(String::as_str, |_| "delivered"));
    result.ok()
}

/// `moonlet chats`, `moonlet hub`: what the shortcut does, in the running app.
pub fn press(action: &str) -> i32 {
    match send("key", "", &json!({ "action": action }), || None) {
        Some(_) => 0,
        None => 1,
    }
}

/// Where the agent runs, on the events where that can change: a session starting or resuming, a new prompt,
/// a request, a turn ending. It takes about 55 ms, so tool calls and replies skip it, except just after Moonlet
/// started: it may have done so in the middle of a chat, and a click has to open the right place.
fn host_for(event: &Value) -> Option<crate::host::Host> {
    // The session's folder name picks its window when the agent has several (Codex's background server).
    let project = event["cwd"].as_str().and_then(|c| std::path::Path::new(c).file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    (wants_host(event) || just_started()).then(|| crate::host::detect(&project)).flatten()
}

/// Moonlet started a moment ago (it writes this file when it does).
fn just_started() -> bool {
    let written = std::fs::metadata(crate::ipc::info_file()).and_then(|m| m.modified());
    written.is_ok_and(|at| at.elapsed().is_ok_and(|e| e < Duration::from_secs(180)))
}

fn wants_host(event: &Value) -> bool {
    let name = event["hook_event_name"].as_str().unwrap_or_default();
    matches!(name, "SessionStart" | "UserPromptSubmit" | "PermissionRequest" | "Stop" | "sessionStart" | "beforeSubmitPrompt" | "stop")
}

pub fn run_hook(agent: &str) {
    if agent == "cursor" {
        return run_cursor_hook();
    }
    let Ok(event) = serde_json::from_str::<Value>(&read_stdin()) else { return };
    let Some(stream) = send("hook", agent, &event, || host_for(&event)) else { return };
    // A question or plan is the chat's to ask: nothing to wait for.
    if event["hook_event_name"] != "PermissionRequest" || crate::ask::read(&event).is_some() {
        return;
    }
    // The app replies at once unless approving from Moonlet is on for this agent.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(APPROVAL_WAIT_SECS + 5)));
    let mut line = String::new();
    if BufReader::new(stream).read_line(&mut line).is_err() {
        return;
    }
    let reply: Value = serde_json::from_str(&line).unwrap_or_default();
    let Some(decision) = decision(&event, &reply) else { return };
    print!("{}", json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } }));
    let _ = std::io::stdout().flush();
}

/// What the hook tells the agent, from the app's reply: your answer, or nothing (the agent asks in its own window).
/// Never anything for a question or plan, whatever the app says.
fn decision(event: &Value, reply: &Value) -> Option<Value> {
    if crate::ask::read(event).is_some() {
        return None;
    }
    match reply["decision"].as_str() {
        Some("allow") => Some(json!({ "behavior": "allow" })),
        // The agent tells the model why, so it looks for another way instead of retrying.
        Some("deny") => Some(json!({ "behavior": "deny", "message": "Denied from Moonlet" })),
        _ => None,
    }
}

/// Cursor reads every hook's output as JSON, so this always answers "carry on", first and whether
/// or not Moonlet is running. Moonlet only uses Cursor hooks that watch, never ones that decide.
fn run_cursor_hook() {
    let event: Value = serde_json::from_str(&read_stdin()).unwrap_or_default();
    print!("{}", if event["hook_event_name"] == "beforeSubmitPrompt" { r#"{"continue":true}"# } else { "{}" });
    let _ = std::io::stdout().flush();
    if event.is_object() {
        let _ = send("hook", "cursor", &event, || host_for(&event));
    }
}

/// Claude Code's status line: hand Moonlet the cost, model and limits, then run the
/// user's own status line command unchanged and pass its output through.
pub fn run_statusline() {
    let input = read_stdin();
    if let Ok(event) = serde_json::from_str::<Value>(&input) {
        let _ = send("status", "claude", &event, || None);
    }
    let Some(original) = crate::agents::original_statusline() else { return };
    if let Some(output) = run_shell(&original, &input) {
        print!("{output}");
        let _ = std::io::stdout().flush();
    }
}

/// Run a status line command the way Claude Code does.
fn run_shell(command: &str, input: &str) -> Option<String> {
    let mut cmd = shell(command);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    crate::system::no_window(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        // A script that never reads its input closes the pipe early; its output still counts.
        let _ = stdin.write_all(input.as_bytes());
    }
    let output = child.wait_with_output().ok()?;
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Claude Code on Windows runs status line commands through Git Bash when it's
/// installed, and through PowerShell otherwise.
#[cfg(windows)]
fn shell(command: &str) -> Command {
    if let Some(bash) = git_bash() {
        let mut cmd = Command::new(bash);
        cmd.args(["-c", command]);
        return cmd;
    }
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-Command", command]);
    cmd
}

#[cfg(not(windows))]
fn shell(command: &str) -> Command {
    let mut cmd = Command::new("sh");
    cmd.args(["-c", command]);
    cmd
}

#[cfg(windows)]
fn git_bash() -> Option<PathBuf> {
    let from_git = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|dir| dir.join("git.exe").is_file())
        .filter_map(|dir| dir.parent().map(|root| root.join("bin").join("bash.exe")));
    std::env::var_os("CLAUDE_CODE_GIT_BASH_PATH")
        .map(PathBuf::from)
        .into_iter()
        .chain(from_git)
        .chain([r"C:\Program Files\Git\bin\bash.exe", r"C:\Program Files (x86)\Git\bin\bash.exe"].map(PathBuf::from))
        .find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_real_approval_passes_your_answer_on() {
        let bash = json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": { "command": "npm test" } });
        assert_eq!(decision(&bash, &json!({ "decision": "allow" })), Some(json!({ "behavior": "allow" })));
        assert_eq!(decision(&bash, &json!({ "decision": "deny" })), Some(json!({ "behavior": "deny", "message": "Denied from Moonlet" })));
        assert_eq!(decision(&bash, &json!({})), None);
    }

    #[test]
    fn a_question_or_plan_is_never_answered_by_the_hook() {
        for tool in ["AskUserQuestion", "ExitPlanMode"] {
            let event = json!({ "hook_event_name": "PermissionRequest", "tool_name": tool, "tool_input": {} });
            assert_eq!(decision(&event, &json!({ "decision": "allow" })), None, "{tool}");
            assert_eq!(decision(&event, &json!({ "decision": "deny" })), None, "{tool}");
        }
    }

    #[test]
    fn only_events_where_the_window_can_change_look_for_it() {
        for name in ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Stop", "sessionStart", "beforeSubmitPrompt", "stop"] {
            assert!(wants_host(&json!({ "hook_event_name": name })), "{name}");
        }
        for name in ["PostToolUse", "postToolUse", "afterAgentResponse", "SessionEnd", "Interrupt", "MoonletPing"] {
            assert!(!wants_host(&json!({ "hook_event_name": name })), "{name}");
        }
    }
}
