//! The app's end of the hand-off: a listener on 127.0.0.1 that only accepts
//! messages carrying this run's random token. Its port and token are written to
//! `ipc.json` in the data folder, where the hook command finds them.

use std::io::{BufRead, BufReader, Read};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::AppHandle;

use crate::agents::Agent;
use crate::host::Host;
use crate::paths::{data_dir, write_atomic};
use crate::sessions;

const MAX_MESSAGE: u64 = 4 * 1024 * 1024;
/// A hook sends one event and leaves; more connections than this at once are refused.
const MAX_OPEN: usize = 64;
static OPEN: AtomicUsize = AtomicUsize::new(0);

/// The event the Test button sends through the real hook command.
pub const PING: &str = "MoonletPing";
/// When the last ping arrived (ms).
pub static LAST_PING: AtomicU64 = AtomicU64::new(0);

/// Where the running app leaves its port and token for the hook command.
pub fn info_file() -> PathBuf {
    data_dir().join("ipc.json")
}

pub fn start(app: AppHandle) -> std::io::Result<()> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    write_atomic(&info_file(), json!({ "port": port, "token": token }).to_string().as_bytes())?;
    thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            if OPEN.fetch_add(1, Ordering::Relaxed) >= MAX_OPEN {
                OPEN.fetch_sub(1, Ordering::Relaxed);
                continue;
            }
            let (app, token) = (app.clone(), token.clone());
            thread::spawn(move || {
                handle(&app, conn, &token);
                OPEN.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    Ok(())
}

/// On quit: without the file, hooks see Moonlet isn't running and send nothing (not even to a
/// later program that happens to get the same port).
pub fn stop() {
    let _ = std::fs::remove_file(info_file());
}

fn handle(app: &AppHandle, conn: TcpStream, token: &str) {
    let _ = conn.set_read_timeout(Some(Duration::from_secs(2)));
    let mut line = String::new();
    if BufReader::new((&conn).take(MAX_MESSAGE)).read_line(&mut line).is_err() {
        return;
    }
    let Ok(mut msg) = serde_json::from_str::<Value>(&line) else { return };
    if msg["token"].as_str() != Some(token) {
        return;
    }
    if msg["kind"] == "key" {
        let action = msg["event"]["action"].as_str().unwrap_or_default().to_owned();
        let to = app.clone();
        let _ = app.run_on_main_thread(move || crate::pressed(&to, &action, None));
        return;
    }
    // Grok Build's terminal: the same agent as its app, with hooks of its own.
    if msg["agent"] == "grok" {
        if let Some(mut event) = crate::grok::normalize(&msg["event"]) {
            let host = serde_json::from_value::<Option<Host>>(msg["host"].clone()).ok().flatten();
            sessions::on_hook(app, Agent::Cursor, &event, host, Some(conn));
            // Grok saves a turn's tokens a moment after it ends, and a chat that closes stops its helpers: the orb
            // doesn't wait for either.
            crate::grok::add_usage(&mut event);
            crate::grok::closing(&mut event);
            sessions::late_tokens(app, Agent::Cursor, &event);
        }
        return;
    }
    let Some(agent) = msg["agent"].as_str().and_then(Agent::parse) else { return };
    if msg["event"]["hook_event_name"] == PING {
        LAST_PING.store(crate::paths::now_ms(), Ordering::Relaxed);
        return;
    }
    let host = serde_json::from_value::<Option<Host>>(msg["host"].clone()).ok().flatten();
    if let Some(chat) = msg["chat"].as_str().map(str::to_owned)
        && msg["event"].is_object()
    {
        msg["event"]["moonlet_chat"] = chat.into();
    }
    match msg["kind"].as_str() {
        Some("hook") if agent == Agent::Cursor => {
            if let Some(event) = crate::cursor::normalize(&msg["event"]) {
                sessions::on_hook(app, agent, &event, host, Some(conn));
            }
        }
        // Grok's terminal runs Claude Code's hooks too; its own already report the chat, so drop the copy.
        Some("hook") if agent == Agent::Claude && crate::grok::is_grok(&msg["event"]) => {}
        Some("hook") if agent == Agent::Claude && cursor_running_claude_hooks(&msg["event"]) => {}
        Some("hook") => sessions::on_hook(app, agent, &msg["event"], host, Some(conn)),
        Some("status") => sessions::on_status(app, &msg["event"]),
        _ => {}
    }
}

/// Cursor also runs Claude Code's hooks from `~/.claude/settings.json` (its third-party import, on by
/// default), so Moonlet's Claude Code hook fires for Cursor chats too. Those events carry Cursor's own
/// fields, which Claude Code never sends; Moonlet's Cursor hooks already report the chat, so drop the copy.
fn cursor_running_claude_hooks(event: &Value) -> bool {
    ["workspace_roots", "cursor_version"].iter().any(|k| event.get(*k).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cursor_chat_is_not_also_a_claude_code_session() {
        let from_cursor = json!({ "hook_event_name": "Stop", "session_id": "c1", "workspace_roots": ["/c:/p"] });
        let from_claude = json!({ "hook_event_name": "Stop", "session_id": "s1", "cwd": "C:\\p", "transcript_path": "x.jsonl" });
        assert!(cursor_running_claude_hooks(&from_cursor));
        assert!(!cursor_running_claude_hooks(&from_claude));
    }
}
