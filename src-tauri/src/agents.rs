//! Connecting Moonlet to an agent: a few hook entries in the agent's own config
//! and, for Claude Code, Moonlet in front of the status line (that's where Claude
//! Code reports cost and plan limits). Everything Moonlet adds carries its own
//! command, so disconnecting removes exactly that and nothing else. The config is
//! backed up before every change and written atomically, keeping its key order.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::hook::APPROVAL_WAIT_SECS;
use crate::paths::{data_dir, home, now_ms, write_atomic};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Agent {
    Claude,
    Codex,
    Cursor,
}

/// Agent versions Moonlet's hooks and log readers were last verified against (see COMPATIBILITY.md).
pub const TESTED_CLAUDE: &str = "2.1.329";
pub const TESTED_CODEX: &str = "0.173.0";
pub const TESTED_CURSOR: &str = "3.32.10";

/// Events Moonlet listens to, with each hook's timeout in seconds. A permission request
/// may wait for an answer in Moonlet, so its timeout covers that wait.
const CLAUDE_EVENTS: &[(&str, u64)] = &[
    ("SessionStart", 10),
    ("UserPromptSubmit", 10),
    ("PostToolUse", 10),
    ("PermissionRequest", APPROVAL_WAIT_SECS + 30),
    ("Stop", 10),
    ("SessionEnd", 2),
];
/// Codex limits `SessionEnd` and `Interrupt` hooks to three seconds.
const CODEX_EVENTS: &[(&str, u64)] = &[
    ("SessionStart", 10),
    ("UserPromptSubmit", 10),
    ("PostToolUse", 10),
    ("PermissionRequest", APPROVAL_WAIT_SECS + 30),
    ("Stop", 10),
    ("Interrupt", 2),
    ("SessionEnd", 2),
];
/// Cursor: only hooks that watch. Its permission hooks run before every command, not just the ones
/// Cursor would ask you about, so Moonlet leaves them alone and Cursor works exactly as before. `subagentStart` can
/// refuse a helper, but runs only when one starts, and Moonlet always answers "{}" (no opinion).
const CURSOR_EVENTS: &[(&str, u64)] = &[
    ("sessionStart", 10),
    ("beforeSubmitPrompt", 10),
    ("postToolUse", 10),
    ("afterAgentResponse", 10),
    ("subagentStart", 10),
    ("subagentStop", 10),
    ("stop", 10),
    ("sessionEnd", 5),
];

/// Grok Build's terminal has hooks of its own, in a file that's all Moonlet's. Only ones that watch, as for its app.
const GROK_EVENTS: &[(&str, u64)] = &[
    ("SessionStart", 10),
    ("UserPromptSubmit", 10),
    ("PostToolUse", 10),
    ("Notification", 10),
    ("Stop", 10),
    ("StopCancelled", 10),
    ("StopFailure", 10),
    ("SubagentStart", 10),
    ("SubagentStop", 10),
    ("SessionEnd", 2),
];

impl Agent {
    pub const ALL: [Agent; 3] = [Agent::Claude, Agent::Codex, Agent::Cursor];

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "claude" => Some(Agent::Claude),
            "codex" => Some(Agent::Codex),
            "cursor" => Some(Agent::Cursor),
            _ => None,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
            Agent::Cursor => "cursor",
        }
    }

    fn events(self) -> &'static [(&'static str, u64)] {
        match self {
            Agent::Claude => CLAUDE_EVENTS,
            Agent::Codex => CODEX_EVENTS,
            Agent::Cursor => CURSOR_EVENTS,
        }
    }

    fn tested(self) -> &'static str {
        match self {
            Agent::Claude => TESTED_CLAUDE,
            Agent::Codex => TESTED_CODEX,
            Agent::Cursor => TESTED_CURSOR,
        }
    }

    /// The agent's config file: global, or a project's own when `project` is given.
    pub fn config_path(self, project: Option<&Path>) -> PathBuf {
        let (folder, env, file) = match self {
            Agent::Claude => (".claude", Some("CLAUDE_CONFIG_DIR"), "settings.json"),
            Agent::Codex => (".codex", Some("CODEX_HOME"), "hooks.json"),
            Agent::Cursor => (".cursor", None, "hooks.json"),
        };
        let dir = match project {
            Some(p) => p.join(folder),
            None => env.and_then(std::env::var_os).map(PathBuf::from).unwrap_or_else(|| home().join(folder)),
        };
        dir.join(file)
    }

    /// Cursor lists each hook straight under its event; Claude Code and Codex group them.
    fn flat_hooks(self) -> bool {
        self == Agent::Cursor
    }
}

/// Where the hook program lives on Windows: one fixed copy of Moonlet in its data folder. Agents load their
/// hooks when they start (Codex's background server can run for days) and Codex trusts each exact command once,
/// so a hook command that changed with Moonlet's location (an update, a reinstall, a development build) went
/// unheard until every agent restarted and Codex was trusted again. With this, the command never changes.
#[cfg(windows)]
fn hook_home() -> PathBuf {
    data_dir().join("bin").join("moonlet.exe")
}

/// The program hooks run: the fixed copy once it's in place (Windows), else this program (macOS, where the app
/// stays in Applications and updates in place).
fn hook_path() -> PathBuf {
    #[cfg(windows)]
    {
        let home = hook_home();
        if home.exists() {
            return home;
        }
    }
    // An AppImage runs from a folder that's gone when it quits: the hooks run the file itself.
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_file()) {
        return image;
    }
    std::env::current_exe().unwrap_or_default()
}

/// Keep the fixed copy (`hook_home`) the same as this program. At startup, before `repair`. A hook that's
/// running holds the old copy open, so that one is moved aside (Windows lets a running program be renamed,
/// not replaced) and removed the next time.
pub fn install_hook_program() {
    #[cfg(windows)]
    {
        let (Ok(src), home) = (std::env::current_exe(), hook_home()) else { return };
        let aside = home.with_extension("old.exe");
        let _ = std::fs::remove_file(&aside);
        let stamp = |p: &Path| std::fs::metadata(p).ok().map(|m| (m.len(), m.modified().ok()));
        if stamp(&home).is_some() && stamp(&home) == stamp(&src) {
            return; // already this program (a copy keeps its modified time)
        }
        if let Some(dir) = home.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let fresh = home.with_extension("new.exe");
        if let Err(e) = std::fs::copy(&src, &fresh) {
            log::warn!("couldn't copy the hook program: {e}");
            return;
        }
        if home.exists() && std::fs::rename(&home, &aside).is_err() {
            let _ = std::fs::remove_file(&fresh);
            return;
        }
        if std::fs::rename(&fresh, &home).is_err() {
            let _ = std::fs::rename(&aside, &home);
        }
    }
}

fn exe() -> String {
    hook_path().to_string_lossy().replace('\\', "/")
}

/// Claude Code runs hooks through Git Bash or sh, where a quoted path is the safe form. On Windows,
/// Codex runs them through PowerShell (`pwsh -Command`) or `cmd /C`, and its escaping breaks any quote
/// inside the command (openai/codex#38168); Cursor runs them through PowerShell, where a quoted path
/// is a string rather than a program. So for both, the command has no quotes.
fn hook_command(agent: Agent) -> String {
    match agent {
        Agent::Codex | Agent::Cursor if cfg!(windows) => format!("{} hook {}", bare_exe(), agent.id()),
        _ => format!("\"{}\" hook {}", exe(), agent.id()),
    }
}

/// The hook program's path with no spaces, so it needs no quotes: as it is, or else its short 8.3 form.
fn bare_exe() -> String {
    let path = hook_path();
    let plain = path.to_string_lossy().into_owned();
    if !plain.contains(' ') {
        return plain;
    }
    short_path(&path).filter(|s| !s.contains(' ')).unwrap_or_else(|| {
        log::warn!("Moonlet's path has spaces and no short form; Codex may not be able to run its hooks");
        plain
    })
}

#[cfg(windows)]
fn short_path(path: &Path) -> Option<String> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut buf = vec![0u16; 1024];
    // SAFETY: `wide` is NUL-terminated and `buf` is valid for the length passed.
    let n = unsafe { GetShortPathNameW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) } as usize;
    (n > 0 && n < buf.len()).then(|| std::ffi::OsString::from_wide(&buf[..n]).to_string_lossy().into_owned())
}

#[cfg(not(windows))]
fn short_path(_: &Path) -> Option<String> {
    None
}

fn statusline_command() -> String {
    format!("\"{}\" statusline", exe())
}

/// The program of one of Moonlet's own commands (`<moonlet> hook <agent>`, `<moonlet> statusline`),
/// or `None` for anyone else's command.
fn moonlet_program(command: &str) -> Option<&str> {
    let program = [" hook claude", " hook codex", " hook cursor", " hook grok", " statusline"].iter().find_map(|tail| command.trim().strip_suffix(tail))?;
    let program = program.trim().trim_matches('"');
    // Both kinds of slash, wherever this runs: a Mac can find a command written on Windows (shared settings).
    let name = program.rsplit(['/', '\\']).next()?.to_ascii_lowercase();
    matches!(name.as_str(), "moonlet.exe" | "moonlet").then_some(program)
}

fn is_moonlet(command: &str) -> bool {
    moonlet_program(command).is_some()
}

/// Agents' configs are edited one change at a time (startup repair and a click in the hub can coincide).
pub(crate) static EDITING: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn read_config(path: &Path) -> Result<Value, String> {
    match std::fs::read(path) {
        Ok(bytes) => {
            let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
            if bytes.iter().all(u8::is_ascii_whitespace) {
                return Ok(json!({}));
            }
            let value: Value = serde_json::from_slice(bytes)
                .map_err(|e| format!("{} isn't valid JSON ({e}); Moonlet left it untouched", path.display()))?;
            if value.is_object() { Ok(value) } else { Err(format!("{} isn't a JSON object; Moonlet left it untouched", path.display())) }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// Write a config in place of the old one. A symlinked config (a dotfiles setup) is written
/// through to its target, so the link stays.
pub(crate) fn write_config(path: &Path, value: &Value) -> Result<(), String> {
    let mut text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    text.push('\n');
    write_file(path, text.as_bytes())
}

/// Write `bytes` to `path`, or to the file it links to when it's a link (dotfiles often are).
pub(crate) fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let is_link = std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink());
    let target = if is_link {
        std::fs::canonicalize(path).map_err(|e| format!("Couldn't follow {}: {e}", path.display()))?
    } else {
        path.to_path_buf()
    };
    write_atomic(&target, bytes).map_err(|e| format!("Couldn't write {}: {e}", path.display()))
}

/// Back up and write `config` if it differs from what's on disk (`before`).
fn save_config(agent: Agent, path: &Path, before: &Value, config: &Value) -> Result<(), String> {
    if config == before {
        return Ok(());
    }
    backup(agent, path)?;
    write_config(path, config)
}

/// Keep a copy of the config before changing it; the last ten per agent are kept.
fn backup(agent: Agent, path: &Path) -> Result<(), String> {
    backup_as(agent.id(), path)
}

/// Keep a copy of `path` before changing it, named after `tag`; the last ten per tag are kept.
pub(crate) fn backup_as(tag: &str, path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let dir = data_dir().join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = path.file_name().map_or_else(|| "config.json".into(), |n| n.to_string_lossy().into_owned());
    std::fs::copy(path, dir.join(format!("{tag}-{}-{name}", now_ms()))).map_err(|e| format!("Couldn't back up {}: {e}", path.display()))?;
    // Each tag keeps its own ten: "claude-" never matches "lean-claude-".
    let prefix = format!("{tag}-");
    let mut old: Vec<_> = std::fs::read_dir(&dir)
        .map(|it| {
            it.flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(&prefix))).collect()
        })
        .unwrap_or_default();
    old.sort();
    for stale in old.iter().rev().skip(10) {
        let _ = std::fs::remove_file(stale);
    }
    Ok(())
}

/// The commands in one entry under an event: a group's hooks (Claude Code, Codex) or the entry itself (Cursor).
fn entry_commands(entry: &Value) -> Vec<&str> {
    match entry["hooks"].as_array() {
        Some(list) => list.iter().filter_map(|h| h["command"].as_str()).collect(),
        None => entry["command"].as_str().into_iter().collect(),
    }
}

/// Remove every hook Moonlet added, leaving the rest exactly as it was: a group or event is only
/// dropped when removing Moonlet's entries is what emptied it.
fn strip_hooks(config: &mut Value) {
    let Some(hooks) = config.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    let mut emptied = Vec::new();
    for (event, groups) in hooks.iter_mut() {
        let Some(groups) = groups.as_array_mut() else { continue };
        let before = groups.len();
        groups.retain_mut(|group| {
            let Some(list) = group.get_mut("hooks").and_then(Value::as_array_mut) else {
                return !group["command"].as_str().is_some_and(is_moonlet);
            };
            let had = list.len();
            list.retain(|h| !h["command"].as_str().is_some_and(is_moonlet));
            !(list.len() < had && list.is_empty())
        });
        if groups.is_empty() && before > 0 {
            emptied.push(event.clone());
        }
    }
    let removed = !emptied.is_empty();
    for event in emptied {
        hooks.remove(&event);
    }
    if removed && hooks.is_empty() {
        config.as_object_mut().map(|c| c.remove("hooks"));
    }
}

fn statusline_file() -> PathBuf {
    data_dir().join("statusline.json")
}

/// The status line command the user had before Moonlet stepped in front of it.
pub fn original_statusline() -> Option<String> {
    let saved: Value = serde_json::from_slice(&std::fs::read(statusline_file()).ok()?).ok()?;
    saved["statusLine"]["command"].as_str().map(str::to_owned)
}

fn wrap_statusline(config: &mut Map<String, Value>) -> Result<(), String> {
    let current = config.get("statusLine").cloned();
    if !current.as_ref().and_then(|s| s["command"].as_str()).is_some_and(is_moonlet) {
        write_atomic(&statusline_file(), json!({ "statusLine": current }).to_string().as_bytes()).map_err(|e| e.to_string())?;
    }
    let mut line = current.filter(|s| s.is_object()).unwrap_or_else(|| json!({}));
    line["type"] = json!("command");
    line["command"] = json!(statusline_command());
    config.insert("statusLine".into(), line);
    Ok(())
}

fn unwrap_statusline(config: &mut Map<String, Value>) {
    if !config.get("statusLine").and_then(|s| s["command"].as_str()).is_some_and(is_moonlet) {
        return;
    }
    let saved = std::fs::read(statusline_file()).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    match saved.map(|s| s["statusLine"].clone()).filter(Value::is_object) {
        Some(original) => config.insert("statusLine".into(), original),
        None => config.remove("statusLine"),
    };
    let _ = std::fs::remove_file(statusline_file());
}

/// Add Moonlet's hooks (replacing any it added before). Only the global Claude Code
/// config also gets the status line; a project config is used for testing.
pub fn connect(agent: Agent, project: Option<&Path>) -> Result<PathBuf, String> {
    let _editing = EDITING.lock().unwrap_or_else(|e| e.into_inner());
    let path = agent.config_path(project);
    let before = read_config(&path)?;
    let mut config = before.clone();
    strip_hooks(&mut config);
    if agent.flat_hooks() && config.get("version").is_none() {
        // Cursor requires the schema version, first in the file.
        let mut with_version = Map::from_iter([("version".to_owned(), json!(1))]);
        with_version.extend(config.as_object().cloned().unwrap_or_default());
        config = Value::Object(with_version);
    }
    let root = config.as_object_mut().ok_or("not an object")?;
    let hooks = root.entry("hooks").or_insert_with(|| json!({}));
    let hooks =
        hooks.as_object_mut().ok_or_else(|| format!("\"hooks\" in {} isn't an object; Moonlet left it untouched", path.display()))?;
    for (event, timeout) in agent.events() {
        let groups = hooks.entry(*event).or_insert_with(|| json!([]));
        let entry = if agent.flat_hooks() {
            json!({ "command": hook_command(agent), "timeout": timeout })
        } else {
            json!({ "hooks": [{ "type": "command", "command": hook_command(agent), "timeout": timeout }] })
        };
        groups
            .as_array_mut()
            .ok_or_else(|| format!("\"{event}\" in {} isn't a list; Moonlet left it untouched", path.display()))?
            .push(entry);
    }
    if agent == Agent::Claude && project.is_none() {
        wrap_statusline(root)?;
    }
    save_config(agent, &path, &before, &config)?;
    if agent == Agent::Cursor
        && (project.is_some() || crate::grok::program().is_some())
        && let Err(e) = connect_grok(project)
    {
        log::warn!("couldn't add Grok's terminal hooks: {e}");
    }
    Ok(path)
}

/// Grok's terminal reads every file in its hooks folder; this one is Moonlet's.
fn grok_hooks(project: Option<&Path>) -> PathBuf {
    project.map_or_else(home, Path::to_path_buf).join(".grok").join("hooks").join("moonlet.json")
}

/// Write Moonlet's hooks for Grok's terminal, if they aren't there already (called with `EDITING` held).
fn connect_grok(project: Option<&Path>) -> Result<(), String> {
    let path = grok_hooks(project);
    let command = format!("\"{}\" hook grok", exe());
    let hooks: Map<String, Value> =
        GROK_EVENTS.iter().map(|(event, timeout)| ((*event).to_owned(), json!([{ "hooks": [{ "type": "command", "command": command, "timeout": timeout }] }]))).collect();
    let wanted = json!({ "hooks": hooks });
    if read_config(&path)? == wanted {
        return Ok(());
    }
    std::fs::create_dir_all(path.parent().ok_or("no folder")?).map_err(|e| e.to_string())?;
    backup_as("grok", &path)?;
    write_config(&path, &wanted)
}

/// Take Moonlet's hooks out of its file, and the file with them when nothing of anyone's is left.
fn disconnect_grok(project: Option<&Path>) -> Result<(), String> {
    let path = grok_hooks(project);
    if !path.exists() {
        return Ok(());
    }
    let mut config = read_config(&path)?;
    strip_hooks(&mut config);
    if config.as_object().is_some_and(Map::is_empty) {
        return std::fs::remove_file(&path).map_err(|e| e.to_string());
    }
    write_config(&path, &config)
}

pub fn disconnect(agent: Agent, project: Option<&Path>) -> Result<PathBuf, String> {
    let _editing = EDITING.lock().unwrap_or_else(|e| e.into_inner());
    if agent == Agent::Cursor
        && let Err(e) = disconnect_grok(project)
    {
        log::warn!("couldn't remove Grok's terminal hooks: {e}");
    }
    let path = agent.config_path(project);
    if !path.exists() {
        return Ok(path);
    }
    let before = read_config(&path)?;
    let mut config = before.clone();
    strip_hooks(&mut config);
    if agent == Agent::Claude
        && project.is_none()
        && let Some(root) = config.as_object_mut()
    {
        unwrap_statusline(root);
    }
    save_config(agent, &path, &before, &config)?;
    Ok(path)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub agent: &'static str,
    pub config_path: String,
    /// Every event Moonlet needs is hooked.
    pub connected: bool,
    /// Some of Moonlet's hooks are there, but not all.
    pub partial: bool,
    /// The hooks point at this copy of Moonlet (not an old location).
    pub current: bool,
    /// Claude Code's status line runs through Moonlet (cost and limits).
    pub status_line: bool,
    pub tested_version: &'static str,
    /// The events Moonlet listens for, and the command connecting adds for each.
    pub hooks: Vec<&'static str>,
    pub command: String,
}

/// Moonlet's hook commands in a config, with the event each is hooked to.
fn moonlet_commands(config: &Value) -> Vec<(String, String)> {
    config["hooks"]
        .as_object()
        .map(|hooks| {
            hooks
                .iter()
                .flat_map(|(event, groups)| {
                    groups.as_array().into_iter().flatten().flat_map(move |g| {
                        entry_commands(g).into_iter().filter(|c| is_moonlet(c)).map(move |c| (event.clone(), c.to_owned()))
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Codex loads its hooks when it starts, and its background server can run for days: a Codex that was already
/// running when its hooks last changed hasn't loaded Moonlet's, and goes unheard until it's restarted.
pub fn needs_restart(agent: Agent) -> bool {
    agent == Agent::Codex
        && std::fs::metadata(agent.config_path(None))
            .and_then(|m| m.modified())
            // The app's background server and the CLI are both "codex" (on a Mac the app itself is "Codex" too).
            .is_ok_and(|changed| crate::host::started_before(if cfg!(windows) { "codex.exe" } else { "codex" }, changed))
}

pub fn status(agent: Agent) -> Status {
    let path = agent.config_path(None);
    let config = read_config(&path).unwrap_or_else(|_| json!({}));
    let commands = moonlet_commands(&config);
    let hooked = |event: &str| commands.iter().any(|(e, _)| e == event);
    let all = agent.events().iter().all(|(e, _)| hooked(e));
    let any = agent.events().iter().any(|(e, _)| hooked(e));
    let expected = hook_command(agent);
    Status {
        agent: agent.id(),
        config_path: path.display().to_string(),
        connected: all,
        partial: any && !all,
        current: commands.iter().all(|(_, c)| *c == expected),
        status_line: config["statusLine"]["command"].as_str().is_some_and(is_moonlet),
        tested_version: agent.tested(),
        hooks: agent.events().iter().map(|(e, _)| *e).collect(),
        command: expected,
    }
}

/// Keep Moonlet's own hooks in step: they point at the hook program, and events a newer Moonlet listens to are
/// added. With the fixed copy (Windows) every Moonlet shares one hook program, so hooks pointing anywhere else
/// move to it once and stay. Without it, hooks that point at another copy that still exists (a second install,
/// a development build) are left alone, so two copies never take turns rewriting them.
pub fn repair() {
    let here = std::fs::canonicalize(hook_path()).ok();
    #[cfg(windows)]
    let shared = hook_home().exists();
    #[cfg(not(windows))]
    let shared = false;
    for agent in Agent::ALL {
        let s = status(agent);
        if !(s.connected || s.partial) || (s.current && !s.partial) {
            continue;
        }
        let config = read_config(&agent.config_path(None)).unwrap_or_default();
        let ours_or_gone =
            moonlet_commands(&config).iter().filter_map(|(_, c)| moonlet_program(c)).all(|program| match std::fs::canonicalize(program) {
                Ok(path) => Some(path) == here,
                Err(_) => true,
            });
        if (shared || ours_or_gone) && let Err(e) = connect(agent, None) {
            log::warn!("couldn't repair {} hooks: {e}", agent.id());
        }
    }
    // Grok Build is connected, and its terminal was installed (or Moonlet learned to hear it) since.
    if status(Agent::Cursor).connected && crate::grok::program().is_some() {
        let _editing = EDITING.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(e) = connect_grok(None) {
            log::warn!("couldn't add Grok's terminal hooks: {e}");
        }
    }
}

/// The installed agent's version, e.g. "2.1.329". Runs `<agent> --version`.
pub fn installed_version(agent: Agent) -> Option<String> {
    let name = agent.id();
    // Codex and Cursor are often installed as .cmd shims, which only a shell can run.
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", name, "--version"]);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new(name);
        c.arg("--version");
        c
    };
    crate::system::no_window(&mut cmd);
    let output = crate::system::output_within(cmd, Duration::from_secs(5))?;
    String::from_utf8_lossy(&output)
        .split_whitespace()
        .find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit()) && w.contains('.'))
        .map(|w| w.trim_start_matches('v').to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hook_commands_suit_each_agents_shell() {
        // Git Bash needs the quotes; Codex's PowerShell and cmd wrapping breaks on them.
        assert!(hook_command(Agent::Claude).starts_with('"'));
        assert_eq!(hook_command(Agent::Codex).contains('"'), !cfg!(windows));
    }

    #[test]
    fn only_moonlets_own_commands_count_as_moonlets() {
        assert!(is_moonlet(r#""C:/Program Files/Moonlet/moonlet.exe" hook claude"#));
        assert!(is_moonlet(r"C:\Users\x\AppData\Local\Moonlet\moonlet.exe hook codex"));
        assert!(is_moonlet(r#""/usr/local/bin/moonlet" statusline"#));
        assert!(!is_moonlet("python ~/moonlet-tools/notify.py hook stop"));
        assert!(!is_moonlet("moonlet-helper hook claude"));
        assert!(!is_moonlet("echo moonlet hook claude && rm -rf build"));
    }

    #[test]
    fn disconnecting_leaves_everything_else_as_it_was() {
        let mut config = json!({ "hooks": {
            "Stop": [
                { "hooks": [{ "type": "command", "command": r"C:\M\moonlet.exe hook codex" }] },
                { "hooks": [{ "type": "command", "command": "notify-send done" }] },
            ],
            "SessionStart": [{ "hooks": [{ "type": "command", "command": r"C:\M\moonlet.exe hook codex" }] }],
            "PreCompact": [],
            "Notification": [{ "matcher": "x", "hooks": [] }],
        }});
        strip_hooks(&mut config);
        assert_eq!(
            config,
            json!({ "hooks": {
                "Stop": [{ "hooks": [{ "type": "command", "command": "notify-send done" }] }],
                "PreCompact": [],
                "Notification": [{ "matcher": "x", "hooks": [] }],
            }})
        );

        // Only Moonlet's hooks: the file goes back to having no hooks at all.
        let mut config = json!({ "model": "x", "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": r"C:\M\moonlet.exe hook claude" }] }] } });
        strip_hooks(&mut config);
        assert_eq!(config, json!({ "model": "x" }));
    }

    #[test]
    fn groks_terminal_gets_its_own_file_and_gives_it_back() {
        let dir = std::env::temp_dir().join(format!("moonlet-grok-{}", std::process::id()));
        let file = grok_hooks(Some(&dir));
        connect_grok(Some(&dir)).unwrap();
        let config = read_config(&file).unwrap();
        for (event, _) in GROK_EVENTS {
            let command = config["hooks"][event][0]["hooks"][0]["command"].as_str().unwrap();
            assert!(command.ends_with(" hook grok") && command.starts_with('"'), "{event}: {command}");
        }
        // Someone else's hook in the file stays when Moonlet's go; with nothing left, the file goes too.
        let ours = json!({ "hooks": [{ "type": "command", "command": "\"C:/M/moonlet.exe\" hook grok" }] });
        let theirs = json!({ "hooks": [{ "type": "command", "command": "their-tool" }] });
        write_config(&file, &json!({ "hooks": { "Stop": [ours.clone(), theirs.clone()], "SessionEnd": [ours.clone()] } })).unwrap();
        disconnect_grok(Some(&dir)).unwrap();
        assert_eq!(read_config(&file).unwrap(), json!({ "hooks": { "Stop": [theirs] } }));
        write_config(&file, &json!({ "hooks": { "Stop": [ours] } })).unwrap();
        disconnect_grok(Some(&dir)).unwrap();
        assert!(!file.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cursors_flat_hooks_keep_everyone_elses() {
        // Cursor lists hooks straight under each event, often alongside other tools' hooks.
        let theirs = json!({ "type": "command", "command": "C:/Python312/Scripts/othertool.EXE hook session-start" });
        let mut config = json!({ "version": 1, "hooks": {
            "sessionStart": [theirs.clone(), { "command": r"C:\M\moonlet.exe hook cursor", "timeout": 10 }],
            "stop": [{ "command": r"C:\M\moonlet.exe hook cursor", "timeout": 10 }],
        }});
        assert_eq!(moonlet_commands(&config).len(), 2);
        strip_hooks(&mut config);
        assert_eq!(config, json!({ "version": 1, "hooks": { "sessionStart": [theirs] } }));
        assert!(is_moonlet(r"C:\Users\x\AppData\Local\Moonlet\moonlet.exe hook cursor"));
        assert_eq!(hook_command(Agent::Cursor).contains('"'), !cfg!(windows));
    }
}
