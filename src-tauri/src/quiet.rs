//! "Only Moonlet notifies you". While Moonlet can reach you (it's running, its cards are on and the orb is
//! showing), the agents it's connected to stop sending their own notifications in the terminal; the moment it
//! can't, they get them back. Only connected agents are silenced, so nothing goes unannounced.
//!
//! Each agent's own setting: Claude Code's `preferredNotifChannel` in its settings.json (which wins over its
//! global one, and is read live), Codex's `[tui] notifications` in config.toml (read when Codex starts).
//!
//! The desktop apps (the Claude app, the Codex app, Cursor) can't be switched from outside: Windows keeps each
//! app's notification switch in its own notification service, which only its Settings app changes (writing the
//! registry value it mirrors to does nothing; tested). Settings offers a way there instead.
//!
//! Every original is saved (quiet.json) before the first change and put back exactly. A setting you change
//! yourself while it's silenced is yours: Moonlet stops managing it and never writes over it. If Moonlet closes
//! without putting things back (a crash, a power cut), its next start does.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::agents::{self, Agent};
use crate::paths::{data_dir, write_atomic};

/// Claude Code's value for "no notifications".
const CLAUDE_OFF: &str = "notifications_disabled";

/// One setting Moonlet can turn off and back on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Switch {
    /// Claude Code in a terminal: `preferredNotifChannel` in this settings.json.
    ClaudeChannel { path: PathBuf },
    /// Codex in a terminal: `notifications` under `[tui]` in this config.toml.
    CodexTui { path: PathBuf },
}

/// A switch Moonlet turned off: what it was before, and whether you've since taken it back.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Held {
    switch: Switch,
    /// The value before Moonlet changed it (None: it wasn't set).
    original: Option<String>,
    /// You changed it yourself while it was silenced: it's yours now, and Moonlet leaves it alone.
    #[serde(default)]
    yours: bool,
}

impl Switch {
    fn label(&self) -> String {
        match self {
            Switch::ClaudeChannel { .. } => "Claude Code".into(),
            Switch::CodexTui { .. } => "Codex".into(),
        }
    }

    /// The value that means "silent".
    fn off(&self) -> &'static str {
        match self {
            Switch::ClaudeChannel { .. } => CLAUDE_OFF,
            Switch::CodexTui { .. } => "false",
        }
    }

    /// The current value. Err: can't be read (a file Moonlet can't parse), so it isn't touched.
    fn read(&self) -> Result<Option<String>, String> {
        match self {
            Switch::ClaudeChannel { path } => Ok(agents::read_config(path)?.get("preferredNotifChannel").and_then(Value::as_str).map(str::to_owned)),
            Switch::CodexTui { path } => match std::fs::read_to_string(path) {
                Ok(text) if toml_unusual(&text) => Err("Codex's config sets tui in a form Moonlet doesn't edit".into()),
                Ok(text) => Ok(toml_get(&text)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(e.to_string()),
            },
        }
    }

    fn write(&self, value: Option<&str>) -> Result<(), String> {
        match self {
            Switch::ClaudeChannel { path } => {
                let _edit = agents::EDITING.lock().unwrap();
                let mut config = agents::read_config(path)?;
                let map = config.as_object_mut().ok_or("settings.json isn't an object")?;
                match value {
                    Some(v) => map.insert("preferredNotifChannel".into(), Value::String(v.into())),
                    None => map.remove("preferredNotifChannel"),
                };
                agents::backup_as("quiet-claude", path)?;
                agents::write_config(path, &config)
            }
            Switch::CodexTui { path } => {
                let text = std::fs::read_to_string(path).unwrap_or_default();
                agents::backup_as("quiet-codex", path)?;
                agents::write_file(path, toml_set(&text, value).as_bytes())
            }
        }
    }
}

/* ------------------------------------------------------------------ which switches an agent has */

fn switches(agent: Agent) -> Vec<Switch> {
    match agent {
        Agent::Claude => vec![Switch::ClaudeChannel { path: Agent::Claude.config_path(None) }],
        Agent::Codex => vec![Switch::CodexTui { path: Agent::Codex.config_path(None).with_file_name("config.toml") }],
        // Cursor's agent lives in its app, which can't be switched from outside.
        Agent::Cursor => Vec::new(),
    }
}

/* ------------------------------------------------------------------ holding and letting go */

fn file() -> PathBuf {
    data_dir().join("quiet.json")
}

fn load() -> Vec<Held> {
    std::fs::read(file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn save(held: &[Held]) {
    let path = file();
    if held.is_empty() {
        let _ = std::fs::remove_file(path);
    } else if let Ok(bytes) = serde_json::to_vec_pretty(held) {
        let _ = write_atomic(&path, &bytes);
    }
}

/// Put one back, unless you changed it yourself in the meantime.
fn release(h: &Held) {
    if h.yours {
        return;
    }
    match h.switch.read() {
        Ok(now) if now.as_deref() == Some(h.switch.off()) => {
            if let Err(e) = h.switch.write(h.original.as_deref()) {
                log::warn!("couldn't give {} its notifications back: {e}", h.switch.label());
            }
        }
        _ => {}
    }
}

/// Silence exactly `wanted`: give back what's held but no longer wanted, silence what's wanted but not held, and
/// notice a held setting you've changed yourself (it becomes yours). Returns what's silenced now.
fn settle(mut held: Vec<Held>, wanted: &[Switch]) -> Vec<Held> {
    held.retain(|h| {
        let keep = wanted.contains(&h.switch);
        if !keep {
            release(h);
        }
        keep
    });
    for h in held.iter_mut().filter(|h| !h.yours) {
        if h.switch.read().ok().flatten().as_deref() != Some(h.switch.off()) {
            h.yours = true;
        }
    }
    for s in wanted {
        if held.iter().any(|h| &h.switch == s) {
            continue;
        }
        let Ok(original) = s.read() else { continue };
        if original.as_deref() != Some(s.off())
            && let Err(e) = s.write(Some(s.off()))
        {
            log::warn!("couldn't silence {}: {e}", s.label());
            continue;
        }
        held.push(Held { switch: s.clone(), original, yours: false });
    }
    held
}

/// Whether you've asked for it (the setting, with Moonlet's cards on). None until the windows say.
static WANT: Mutex<Option<bool>> = Mutex::new(None);
/// One settle at a time.
static SETTLING: Mutex<()> = Mutex::new(());

/// Bring everything in line with the setting, the orb and which agents are connected.
pub fn refresh() {
    let _one = SETTLING.lock().unwrap();
    let on = WANT.lock().unwrap().unwrap_or(false) && crate::ORB_SHOWN.load(std::sync::atomic::Ordering::Relaxed);
    let wanted: Vec<Switch> = if on { Agent::ALL.into_iter().filter(|a| agents::status(*a).connected).flat_map(switches).collect() } else { Vec::new() };
    let held = settle(load(), &wanted);
    save(&held);
}

/// The setting changed (or the windows started and said what it is).
pub fn set(on: bool) -> Vec<String> {
    *WANT.lock().unwrap() = Some(on);
    refresh();
    status()
}

/// What's silenced right now, by name.
pub fn status() -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for name in load().iter().filter(|h| !h.yours).map(|h| h.switch.label()) {
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// At start: if the windows don't say within a few seconds (they always do), give back anything a crash left off.
pub fn start(_app: &AppHandle) {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(20));
        if WANT.lock().unwrap().is_none() {
            refresh();
        }
    });
}

/// Moonlet is quitting: everything goes back.
pub fn stop() {
    let _one = SETTLING.lock().unwrap();
    save(&settle(load(), &[]));
}

/* ------------------------------------------------------------------ Codex's config.toml, edited as text */

/// `tui` set in a form other than a `[tui]` table (dotted keys or an inline table): left alone.
fn toml_unusual(text: &str) -> bool {
    text.lines().map(str::trim_start).any(|l| l.starts_with("tui.") || l.starts_with("tui =") || l.starts_with("tui="))
}

fn is_header(line: &str) -> bool {
    line.trim_start().starts_with('[')
}

fn is_tui_header(line: &str) -> bool {
    let l = line.trim();
    l.strip_prefix("[tui]").is_some_and(|rest| rest.trim().is_empty() || rest.trim_start().starts_with('#'))
}

fn is_notifications(line: &str) -> bool {
    let l = line.trim_start();
    l.strip_prefix("notifications").is_some_and(|rest| rest.trim_start().starts_with('='))
}

/// The line range of the `[tui]` table's body.
fn tui_body(lines: &[&str]) -> Option<(usize, usize)> {
    let start = lines.iter().position(|l| is_tui_header(l))? + 1;
    let end = lines[start..].iter().position(|l| is_header(l)).map_or(lines.len(), |i| start + i);
    Some((start, end))
}

/// `notifications` under `[tui]`, as written (`true`, `false`, a list).
fn toml_get(text: &str) -> Option<String> {
    let lines: Vec<&str> = text.lines().collect();
    let (start, end) = tui_body(&lines)?;
    lines[start..end].iter().find(|l| is_notifications(l)).map(|l| l.split_once('=').map_or("", |(_, v)| v).trim().to_owned())
}

/// Set (or with None, remove) `notifications` under `[tui]`, touching nothing else. A `[tui]` table Moonlet adds
/// and then empties again is taken out too, so the file ends as it began.
fn toml_set(text: &str, value: Option<&str>) -> String {
    const MARK: &str = "# added by Moonlet while it notifies you; it removes this when it stops";
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    match (tui_body(&refs), value) {
        (Some((start, end)), Some(v)) => match (start..end).find(|&i| is_notifications(&lines[i])) {
            Some(i) => lines[i] = format!("notifications = {v}"),
            None => lines.insert(start, format!("notifications = {v}")),
        },
        (Some((start, end)), None) => {
            if let Some(i) = (start..end).find(|&i| is_notifications(&lines[i])) {
                lines.remove(i);
                // The table was Moonlet's alone: take it out, with the blank line before it.
                let header = start - 1;
                let empty = lines.get(header + 1).is_none_or(|l| l.trim().is_empty() || is_header(l));
                if empty && lines[header].contains(MARK) {
                    lines.remove(header);
                    if header > 0 && lines.get(header - 1).is_some_and(|l| l.trim().is_empty()) {
                        lines.remove(header - 1);
                    }
                }
            }
        }
        (None, Some(v)) => {
            if lines.last().is_some_and(|l| !l.trim().is_empty()) {
                lines.push(String::new());
            }
            lines.push(format!("[tui] {MARK}"));
            lines.push(format!("notifications = {v}"));
        }
        (None, None) => {}
    }
    let mut out = lines.join("\n");
    if text.ends_with('\n') || value.is_some() {
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_tui_edits_touch_nothing_else() {
        let start = "model = \"gpt\"\n\n[tui]\nscreen_reader_detection_done = true\n\n[hooks.state]\nx = 1\n";
        assert_eq!(toml_get(start), None);
        let off = toml_set(start, Some("false"));
        assert_eq!(off, "model = \"gpt\"\n\n[tui]\nnotifications = false\nscreen_reader_detection_done = true\n\n[hooks.state]\nx = 1\n");
        assert_eq!(toml_get(&off).as_deref(), Some("false"));
        assert_eq!(toml_set(&off, None), start, "back exactly as it was");
        // An existing value is replaced in place, and put back as written.
        let mine = "[tui]\nnotifications = [\"agent-turn-complete\"]\n";
        assert_eq!(toml_get(mine).as_deref(), Some("[\"agent-turn-complete\"]"));
        let off = toml_set(mine, Some("false"));
        assert_eq!(toml_set(&off, Some("[\"agent-turn-complete\"]")), mine);
        // No [tui] table: Moonlet adds one, and takes it out again.
        let bare = "model = \"gpt\"\n";
        let off = toml_set(bare, Some("false"));
        assert_eq!(toml_get(&off).as_deref(), Some("false"));
        assert_eq!(toml_set(&off, None), bare);
        // A notifications key in another table isn't the one.
        assert_eq!(toml_get("[other]\nnotifications = true\n[tui]\n"), None);
        assert!(toml_unusual("tui.notifications = true\n") && !toml_unusual(start));
    }

    #[test]
    fn claude_and_your_own_changes_are_respected() {
        let dir = std::env::temp_dir().join(format!("moonlet-quiet-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        std::fs::write(&path, "{\n  \"theme\": \"dark\",\n  \"preferredNotifChannel\": \"terminal_bell\"\n}\n").unwrap();
        let s = Switch::ClaudeChannel { path: path.clone() };
        // Silenced, then given back exactly.
        let held = settle(Vec::new(), std::slice::from_ref(&s));
        assert_eq!(s.read().unwrap().as_deref(), Some(CLAUDE_OFF));
        assert!(settle(held, &[]).is_empty());
        assert_eq!(s.read().unwrap().as_deref(), Some("terminal_bell"));
        // Silenced, then you pick a channel yourself: it's yours, and stays when Moonlet lets go.
        let held = settle(Vec::new(), std::slice::from_ref(&s));
        s.write(Some("iterm2")).unwrap();
        let held = settle(held, std::slice::from_ref(&s));
        assert!(held[0].yours, "noticed your change");
        let held = settle(held, std::slice::from_ref(&s));
        assert_eq!(s.read().unwrap().as_deref(), Some("iterm2"), "never silenced again over your choice");
        settle(held, &[]);
        assert_eq!(s.read().unwrap().as_deref(), Some("iterm2"));
        // Not set at all before: removed again, not left behind.
        std::fs::write(&path, "{\"theme\": \"dark\"}").unwrap();
        let held = settle(Vec::new(), std::slice::from_ref(&s));
        settle(held, &[]);
        assert_eq!(s.read().unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
