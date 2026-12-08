//! Where a session runs: the window the agent lives in. That's a terminal for a CLI, an editor for an
//! extension or for Cursor, or the Claude or Codex desktop app. The hook process works it out, since it
//! runs as a child of the agent. The app keeps it on the session, and a click brings that window forward.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::tabs::{self, Tab};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Host {
    /// The process that shows the window; 0 when that isn't known (yet).
    pub pid: u32,
    /// Its program file, lower case, e.g. "cursor.exe".
    pub exe: String,
    /// A terminal's own window, when the agent runs in one (the console it shares with its hook).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<u64>,
    /// The chat's own id in the Claude or Codex app: an app's chats share one window, and a link with this opens the
    /// right one. The Codex app's starts with `codex:`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chat: Option<String>,
    /// The agent's own process (its pid, and when it started, since a pid can be reused): gone means its chat is over.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<(u32, u64)>,
    /// Which of its window's tabs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab: Option<Tab>,
}

/// The session's agent has closed. False when Moonlet can't tell.
pub fn closed(host: &Host) -> bool {
    #[cfg(windows)]
    {
        let Some((pid, started)) = host.agent.filter(|a| a.1 > 0) else {
            // Grok Build's app runs its chats itself: no app, no chat.
            return host.exe == "cursor.exe" && win::table().is_some_and(|t| t.get(&host.pid).is_none_or(|p| p.1 != host.exe));
        };
        match win::started(pid) {
            0 => win::table().is_some_and(|t| !t.contains_key(&pid)),
            now => now != started,
        }
    }
    #[cfg(unix)]
    {
        let Some((pid, started)) = host.agent.filter(|a| a.1 > 0) else { return false };
        unix::started(pid).is_ok_and(|now| now != Some(started))
    }
}

/// The process of Claude Code, or of Grok's terminal, among the hook's ancestors: the nearest, since Claude's desktop
/// app has the same name.
fn agent_pid(chain: &[(u32, String)]) -> Option<u32> {
    chain.iter().find(|(_, exe)| matches!(exe.trim_end_matches(".exe"), "claude" | "grok")).map(|(pid, _)| *pid)
}

/// The chat a Claude app session belongs to, from what the app tells its agent. A `claude` you start in a terminal
/// inside that chat inherits the id but not the entry point, so it isn't taken for the chat.
fn chat_id(entrypoint: &str, id: &str) -> Option<String> {
    let uuid = id.strip_prefix("local_")?;
    let plain = uuid.len() == 36 && uuid.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    (entrypoint == "claude-desktop" && plain).then(|| id.to_owned())
}

/// The Claude app chat this hook runs for, from its environment alone: free, so every event can carry it.
pub fn chat() -> Option<String> {
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    chat_id(&var("CLAUDE_CODE_ENTRYPOINT"), &var("CLAUDE_CODE_HOST_SESSION_ID"))
}

/// A place known by its chat alone.
pub fn only_chat(chat: &str) -> Option<Host> {
    chat_id("claude-desktop", chat).map(|id| Host { chat: Some(id), ..Host::default() })
}

/// A chat in the Codex app, by its session's id.
pub fn codex_app_chat(id: &str) -> Option<String> {
    let plain = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    plain.then(|| format!("codex:{id}"))
}

/// The link that opens a session's chat in its app, as the app itself writes it.
pub fn chat_link(host: &Host) -> Option<String> {
    host.chat.as_ref().map(|chat| match chat.strip_prefix("codex:") {
        Some(id) => format!("codex://threads/{id}"),
        None => format!("claude://claude.ai/epitaxy/{chat}"),
    })
}

// Picking the exact window a session runs in is Windows' way; on a Mac Moonlet finds the session's app from `ps`
// and brings the whole app forward (mod mac), so these are used on Windows only, and tested everywhere.
/// Processes whose windows are never where a session lives (the desktop, the system).
#[cfg_attr(not(windows), allow(dead_code))]
const NOT_HOSTS: &[&str] = &[
    "explorer.exe", "svchost.exe", "services.exe", "wininit.exe", "winlogon.exe", "csrss.exe", "smss.exe", "dwm.exe",
    "applicationframehost.exe", "launchd", "loginwindow", "finder", "systemd", "init",
];

/// A program table: pid -> (parent pid, program file in lower case).
type Table = HashMap<u32, (u32, String)>;

/// `pid`'s ancestors, nearest first. Stops at a loop (a reused pid) and after 32 steps.
#[cfg_attr(not(windows), allow(dead_code))]
fn ancestors(pid: u32, table: &Table) -> Vec<(u32, String)> {
    let mut out = Vec::new();
    let mut seen = HashSet::from([pid]);
    let mut cur = pid;
    while let Some(&(parent, _)) = table.get(&cur) {
        if parent == 0 || out.len() >= 32 || !seen.insert(parent) {
            break;
        }
        let Some((_, exe)) = table.get(&parent) else { break };
        out.push((parent, exe.clone()));
        cur = parent;
    }
    out
}

/// The nearest ancestor that shows a window, leaving out the system's own processes.
#[cfg_attr(not(windows), allow(dead_code))]
fn choose(chain: &[(u32, String)], windowed: &HashSet<u32>) -> Option<(u32, String)> {
    chain.iter().find(|(pid, exe)| windowed.contains(pid) && !NOT_HOSTS.contains(&exe.as_str())).cloned()
}

/// True when `name` appears in `title` as a whole name, not inside a longer one ("api" in "my-api - Cursor",
/// not in "rapid").
#[cfg_attr(not(windows), allow(dead_code))]
fn names(title: &str, name: &str) -> bool {
    let (title, name) = (title.to_lowercase(), name.to_lowercase());
    if name.is_empty() {
        return false;
    }
    let part = |c: char| c.is_alphanumeric() || c == '-' || c == '_' || c == '.';
    title.match_indices(&name).any(|(i, _)| {
        let before = title[..i].chars().next_back();
        let after = title[i + name.len()..].chars().next();
        !before.is_some_and(part) && !after.is_some_and(part)
    })
}

/// Which of a program's windows to bring forward. An editor shows one window per folder, so prefer the one
/// titled with the project, else the front-most. `windows` is (handle, title), front to back.
#[cfg_attr(not(windows), allow(dead_code))]
fn pick(windows: &[(u64, String)], project: &str) -> Option<u64> {
    windows.iter().find(|(_, title)| names(title, project)).or_else(|| windows.first()).map(|(h, _)| *h)
}

/// The agent program at the top of a hook's chain: the first that isn't the shell it ran the hook through.
#[cfg_attr(not(windows), allow(dead_code))]
fn agent_program(chain: &[(u32, String)]) -> Option<&str> {
    const SHELLS: &[&str] = &["pwsh.exe", "powershell.exe", "cmd.exe", "bash.exe", "sh.exe", "conhost.exe"];
    chain.iter().map(|(_, exe)| exe.as_str()).find(|exe| !SHELLS.contains(exe))
}

/// One of the agent's own client processes that sits somewhere you can see: when it started, where it is, and
/// that window's title.
#[cfg_attr(not(windows), allow(dead_code))]
struct Client {
    started: u64,
    host: Host,
    title: String,
}

/// Which client a hook from a background server belongs to: the one whose window names the project, else the
/// newest (a session starting is usually the client that was just started).
#[cfg_attr(not(windows), allow(dead_code))]
fn pick_client<'a>(clients: &'a [Client], project: &str) -> Option<&'a Client> {
    let named = clients.iter().filter(|c| names(&c.title, project)).max_by_key(|c| c.started);
    named.or_else(|| clients.iter().max_by_key(|c| c.started))
}

/// Run in the hook process: where the agent that called it is running, `project` being its folder's name. A
/// few milliseconds.
pub fn detect(project: &str) -> Option<Host> {
    let chat = chat();
    // One look at the running programs serves both questions.
    #[cfg(windows)]
    let table = win::table();
    #[cfg(windows)]
    let agent = table.as_ref().and_then(|t| agent_pid(&ancestors(std::process::id(), t))).map(|pid| (pid, win::started(pid)));
    #[cfg(unix)]
    let all = unix::running().unwrap_or_default();
    #[cfg(unix)]
    let agent = agent_pid(&above(std::process::id(), &all)).and_then(|pid| Some((pid, unix::started(pid).ok()??)));
    let told = tabs::told();
    #[cfg(windows)]
    let found = table.and_then(|t| find(project, &t));
    #[cfg(unix)]
    let found = {
        let _ = project;
        unix::place(std::process::id(), &all)
    };
    match found {
        Some(host) => {
            let tab = Tab { told, ..host.tab.clone().unwrap_or_default() };
            Some(Host { chat, agent, tab: (tab != Tab::default()).then_some(tab), ..host })
        }
        // Not found now: knowing the agent (or its tmux) is enough to look again when you click (`find_again`).
        None => {
            let tab = Some(Tab { told, ..Tab::default() }).filter(|t| t.tmux().is_some());
            (agent.is_some() || tab.is_some()).then(|| Host { chat, agent, tab, ..Host::default() })
        }
    }
}

/// The window is known, or the chat has a link of its own.
pub fn known(host: &Host) -> bool {
    host.pid != 0 || host.chat.is_some()
}

/// Run in the app, when a click has nowhere to go: look for the window again, from the agent itself.
pub fn find_again(host: &Host) -> Option<Host> {
    #[cfg(windows)]
    {
        let (pid, started) = host.agent?;
        if started == 0 || win::started(pid) != started {
            return None;
        }
        let table = win::table()?;
        let shown = win::shown();
        let mut chain = vec![(pid, table.get(&pid)?.1.clone())];
        chain.extend(ancestors(pid, &table));
        let found = in_console(&chain, &shown, &table).or_else(|| {
            let windowed: HashSet<u32> = shown.iter().map(|s| s.pid).collect();
            choose(&chain, &windowed).map(|(pid, exe)| Host { pid, exe, ..Host::default() })
        })?;
        Some(Host { chat: host.chat.clone(), agent: host.agent, ..found })
    }
    #[cfg(unix)]
    {
        let all = unix::running()?;
        // tmux keeps its sessions itself, in no terminal at all: where one is shown is asked when you click.
        if let Some(client) = host.tab.as_ref().and_then(tabs::tmux_client) {
            let found = unix::place(client.pid, &all)?;
            return Some(Host { chat: host.chat.clone(), agent: host.agent, tab: host.tab.clone(), ..found });
        }
        // Otherwise from the agent, while it's the same program still running: the app it runs in.
        let (pid, started) = host.agent?;
        if unix::started(pid).ok()?? != started {
            return None;
        }
        let found = unix::place(pid, &all)?;
        Some(Host { chat: host.chat.clone(), agent: host.agent, tab: found.tab.clone().or_else(|| host.tab.clone()), ..found })
    }
}

/// The terminal window the chain runs in. An agent often starts its hooks in a hidden console of their own, so the
/// nearest console says nothing: the first one whose window you can see is the place.
#[cfg(windows)]
fn in_console(chain: &[(u32, String)], shown: &[win::Shown], table: &Table) -> Option<Host> {
    let seen: HashMap<u64, u32> = shown.iter().map(|s| (s.handle, s.pid)).collect();
    let window = visible_console(chain, &seen, console::root)?;
    let pid = seen[&window];
    // The last of them up the chain (the tab's shell) is there as long as the tab.
    let holder = chain.iter().rev().find(|(p, _)| console::root(*p) == Some(window)).map(|(p, _)| (*p, win::started(*p)));
    let tab = Tab { process: holder, ..Tab::default() };
    Some(Host { pid, exe: table.get(&pid).map(|t| t.1.clone()).unwrap_or_default(), window: Some(window), tab: Some(tab), ..Host::default() })
}

/// The terminal this process itself has a console in.
#[cfg(windows)]
fn own_console(shown: &[win::Shown], table: &Table) -> Option<Host> {
    let w = win::console_root().and_then(|h| shown.iter().find(|s| s.handle == h))?;
    Some(Host { pid: w.pid, exe: table.get(&w.pid).map(|t| t.1.clone()).unwrap_or_default(), window: Some(w.handle), ..Host::default() })
}

/// The first console up the chain with a window you can see. `root` gives a process's console window.
#[cfg_attr(not(windows), allow(dead_code))]
fn visible_console(chain: &[(u32, String)], shown: &HashMap<u64, u32>, root: impl Fn(u32) -> Option<u64>) -> Option<u64> {
    chain.iter().filter(|(_, exe)| !NOT_HOSTS.contains(&exe.as_str())).find_map(|(pid, _)| root(*pid).filter(|w| shown.contains_key(w)))
}

#[cfg(windows)]
fn find(project: &str, table: &Table) -> Option<Host> {
    {
        let shown = win::shown();
        // A terminal's own window: the console the agent runs in. Windows Terminal owns the hidden console window of
        // each tab, so its root owner is the terminal's window. (A hook with a console of its own is in it.)
        let mut chain = ancestors(std::process::id(), table);
        if let Some(host) = in_console(&chain, &shown, table).or_else(|| own_console(&shown, table)) {
            return Some(host);
        }
        chain.retain(|(_, exe)| !exe.is_empty());
        let windowed: HashSet<u32> = shown.iter().map(|s| s.pid).collect();
        if let Some((pid, exe)) = choose(&chain, &windowed) {
            return Some(Host { pid, exe, ..Host::default() });
        }
        // Nothing above the hook shows a window: a background server ran it. Codex's CLI hands its sessions to
        // a shared `codex app-server` that outlives any terminal, so the place you're working is the terminal
        // holding the agent's own client, a process of the same program whose console sits in a window you can
        // see. (The ChatGPT app's own codex processes have no such console, so they never count; Codex in VS
        // Code's terminal has a hidden one, and lands in VS Code by the usual fallback.)
        let program = agent_program(&chain)?;
        let above: HashSet<u32> = chain.iter().map(|(pid, _)| *pid).collect();
        let clients: Vec<Client> = table
            .iter()
            .filter(|(pid, (_, exe))| exe == program && !above.contains(pid))
            .filter_map(|(&pid, _)| {
                let w = console::root(pid).and_then(|h| shown.iter().find(|s| s.handle == h))?;
                let exe = table.get(&w.pid).map(|t| t.1.clone()).unwrap_or_default();
                Some(Client { started: win::started(pid), title: w.title.clone(), host: Host { pid: w.pid, exe, window: Some(w.handle), tab: Some(Tab { process: Some((pid, win::started(pid))), ..Tab::default() }), ..Host::default() } })
            })
            .collect();
        pick_client(&clients, project).map(|c| c.host.clone())
    }
}

/// Whether a running process of `program` ("codex.exe" on Windows, "codex" elsewhere) started before `since`, so it
/// loaded its hooks before they last changed.
pub fn started_before(program: &str, since: std::time::SystemTime) -> bool {
    #[cfg(windows)]
    {
        // Process start times count 100 ns steps from 1601; the clock counts from 1970.
        const FROM_1601: u64 = 116_444_736_000_000_000;
        let Ok(unix) = since.duration_since(std::time::UNIX_EPOCH) else { return false };
        let since = FROM_1601 + (unix.as_nanos() / 100) as u64;
        let Some(table) = win::table() else { return false };
        table.iter().filter(|(_, (_, exe))| exe == program).any(|(&pid, _)| {
            let started = win::started(pid);
            started > 0 && started < since
        })
    }
    #[cfg(not(windows))]
    {
        // Every program with when it started; the C locale keeps the date in one shape.
        let Ok(out) = std::process::Command::new("ps").env("LC_ALL", "C").args(["-axo", "lstart=,comm="]).output() else { return false };
        let since = chrono::DateTime::<chrono::Local>::from(since);
        String::from_utf8_lossy(&out.stdout).lines().any(|line| started_at(line, program).is_some_and(|at| at < since))
    }
}

/// When the program on a line of `ps -o lstart=,comm=` started, if it's `program` (by its file's name, any case):
/// "Mon Dec  7 10:13:11 2026 /Applications/Codex.app/Contents/MacOS/Codex".
#[cfg_attr(windows, allow(dead_code))]
fn started_at(line: &str, program: &str) -> Option<chrono::DateTime<chrono::Local>> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let path = words.get(5..)?.join(" ");
    if !path.rsplit('/').next()?.eq_ignore_ascii_case(program) {
        return None;
    }
    let when = chrono::NaiveDateTime::parse_from_str(&words.get(..5)?.join(" "), "%a %b %e %H:%M:%S %Y").ok()?;
    when.and_local_timezone(chrono::Local).earliest()
}

/// The session's window, while it's still open.
#[cfg(windows)]
fn window_of(host: &Host, project: &str) -> Option<u64> {
    // The program must still be the one that ran the session: a pid can be reused after it exits.
    let table = win::table()?;
    if table.get(&host.pid).map(|t| t.1.as_str()) != Some(host.exe.as_str()) {
        return None;
    }
    let shown = win::shown();
    // A terminal's own window, or nothing: its other windows hold other tabs, so guessing one would be wrong.
    if let Some(own) = host.window {
        // Its tab may have been dragged to another window since: the tab itself says where it is.
        let now = tab_process(host).and_then(console::root).filter(|w| shown.iter().any(|s| s.handle == *w));
        return now.or_else(|| shown.iter().any(|s| s.handle == own).then_some(own));
    }
    let theirs: Vec<(u64, String)> = shown.iter().filter(|s| s.pid == host.pid).map(|s| (s.handle, s.title.clone())).collect();
    pick(&theirs, project)
}

/// The session's window, while its program is still the one that ran it. None for a window of Wayland's own.
#[cfg(target_os = "linux")]
fn window_of(host: &Host, project: &str) -> Option<u64> {
    if !unix::is_still(host) {
        return None;
    }
    let shown = crate::linux::shown();
    // A terminal says which of its windows a chat is in; inside tmux that's where tmux was started, not where it is now.
    let told = host.tab.as_ref().filter(|t| t.tmux().is_none()).and_then(|t| t.told.get("WINDOWID")?.parse::<u64>().ok());
    if let Some(own) = told.filter(|w| shown.iter().any(|s| s.handle == *w && s.pid == host.pid)) {
        return Some(own);
    }
    let theirs: Vec<(u64, String)> = shown.into_iter().filter(|s| s.pid == host.pid).map(|s| (s.handle, s.title)).collect();
    pick(&theirs, project)
}

/// The process that holds the session's tab, while it's still the same one.
#[cfg(windows)]
fn tab_process(host: &Host) -> Option<u32> {
    let (pid, started) = host.tab.as_ref()?.process?;
    (started != 0 && win::started(pid) == started).then_some(pid)
}

/// Turn the session's window to its tab, and say whether it did in logs/chats.log: a click that lands on the window
/// but not the tab is easy to miss. Nothing is brought forward.
pub fn turn(host: &Host, project: &str) -> bool {
    let Some(tab) = &host.tab else { return false };
    let turned = turn_to(host, tab, project);
    crate::chatlog::write(if turned { "its tab: turned" } else { "its tab: not turned" });
    turned
}

fn turn_to(host: &Host, tab: &Tab, project: &str) -> bool {
    #[cfg(windows)]
    {
        // A tab that's gone has nothing to turn to.
        if tab.process.is_some() && tab_process(host).is_none() {
            return false;
        }
        tabs::select(&host.exe, tab, window_of(host, project))
    }
    #[cfg(not(windows))]
    {
        let _ = project;
        tabs::select(&host.exe, tab, None)
    }
}

/// Whether `focus` would find it: what a test copy asks, bringing nothing forward.
#[cfg_attr(not(windows), allow(unused_variables))]
pub fn there(host: &Host, project: &str) -> bool {
    #[cfg(windows)]
    {
        window_of(host, project).is_some()
    }
    #[cfg(target_os = "linux")]
    {
        unix::is_still(host)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        host.pid != 0
    }
}

/// Run in the app: bring the session's window forward. False when it's gone (the caller falls back to the folder).
pub fn focus(host: &Host, project: &str) -> bool {
    #[cfg(windows)]
    {
        let Some(window) = window_of(host, project) else { return false };
        // Its tab meanwhile: asking the terminal takes a moment, and the window shouldn't wait for it.
        let (chat, at) = (host.clone(), project.to_owned());
        std::thread::spawn(move || turn(&chat, &at));
        win::bring_forward(window)
    }
    #[cfg(target_os = "macos")]
    {
        // Only an app that's still there: asking a quit Terminal about its tabs would start it again.
        if host.pid == 0 || mac::app(host.pid).is_none() {
            return false;
        }
        // Its tab meanwhile, as on Windows: macOS may be asking you about it (Automation, once per terminal).
        let (chat, at) = (host.clone(), project.to_owned());
        std::thread::spawn(move || turn(&chat, &at));
        mac::activate(host.pid)
    }
    #[cfg(target_os = "linux")]
    {
        if !unix::is_still(host) {
            return false;
        }
        // Its tab first: kitty and WezTerm show their window with it, and may be out of X11's reach.
        let turned = turn(host, project);
        window_of(host, project).is_some_and(crate::linux::bring_forward) || turned
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = (host, project);
        false
    }
}

/// The programs the Codex app runs as, lower case.
#[cfg_attr(not(windows), allow(dead_code))]
const CODEX_APP: &[&str] = &["chatgpt.exe", "codex.exe"];

/// Bring the app a chat is in forward. A Codex app chat's hooks often can't see its window, so it's found by name.
/// False when it isn't open (its link starts it). Not on a Mac, where the chat's link brings its app forward.
#[cfg(not(target_os = "macos"))]
pub fn focus_app(host: &Host, project: &str) -> bool {
    if focus(host, project) {
        return true;
    }
    #[cfg(windows)]
    if host.chat.as_deref().is_some_and(|c| c.starts_with("codex:")) {
        let Some(table) = win::table() else { return false };
        let shown: Vec<(u64, u32)> = win::shown().iter().map(|s| (s.handle, s.pid)).collect();
        return app_window(&shown, &table, CODEX_APP).is_some_and(win::bring_forward);
    }
    false
}

/// The front-most window of any of these programs. `shown` is (handle, pid), front to back.
#[cfg_attr(not(windows), allow(dead_code))]
fn app_window(shown: &[(u64, u32)], table: &Table, programs: &[&str]) -> Option<u64> {
    shown.iter().find(|(_, pid)| table.get(pid).is_some_and(|(_, exe)| programs.contains(&exe.as_str()))).map(|(h, _)| *h)
}

/// The window in front, unless it's one of Moonlet's own; on a Mac, the app in front (its pid).
pub fn front() -> Option<u64> {
    #[cfg(windows)]
    {
        win::front()
    }
    #[cfg(target_os = "linux")]
    {
        crate::linux::front()
    }
    #[cfg(target_os = "macos")]
    {
        mac::front().map(u64::from)
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    None
}

/// That window is the one in front.
#[cfg_attr(not(windows), allow(unused_variables, dead_code))]
pub fn is_front(window: u64) -> bool {
    #[cfg(windows)]
    {
        win::is_front(window)
    }
    #[cfg(not(windows))]
    false
}

/// Bring a window `front` gave forward again (on a Mac, its app).
#[cfg_attr(not(windows), allow(unused_variables))]
pub fn give_back(window: u64) {
    #[cfg(windows)]
    win::bring_forward(window);
    #[cfg(target_os = "linux")]
    crate::linux::bring_forward(window);
    #[cfg(target_os = "macos")]
    {
        if let Ok(pid) = u32::try_from(window) {
            mac::hand_back(pid);
        }
    }
}

/// The pid in what `lsappinfo info -only pid` prints: `"pid"=1234`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn lsappinfo_pid(out: &str) -> Option<u32> {
    out.trim().strip_prefix("\"pid\"=")?.trim().parse().ok().filter(|p| *p > 0)
}

/// Another process's console, for `tabs`.
#[cfg(windows)]
pub mod console {
    pub use super::win::{console_root_of as root, console_title_of as title, set_console_title_of as set_title};
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    use windows_sys::Win32::Foundation::{BOOL, CloseHandle, FILETIME, HWND, INVALID_HANDLE_VALUE, LPARAM};
    use windows_sys::Win32::Storage::FileSystem::{FILE_TYPE_DISK, FILE_TYPE_PIPE, GetFileType};
    use windows_sys::Win32::System::Console::{
        ATTACH_PARENT_PROCESS, AttachConsole, FreeConsole, GetConsoleTitleW, GetConsoleWindow, GetStdHandle, STD_ERROR_HANDLE,
        STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetConsoleCtrlHandler, SetConsoleTitleW, SetStdHandle,
    };
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GA_ROOTOWNER, GW_OWNER, GWL_EXSTYLE, GetAncestor, GetForegroundWindow, GetWindow,
        GetWindowLongW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        SW_RESTORE, SetForegroundWindow, ShowWindow, WS_EX_TOOLWINDOW,
    };

    use super::Table;

    pub struct Shown {
        pub handle: u64,
        pub pid: u32,
        pub title: String,
    }

    fn hwnd(h: u64) -> HWND {
        h as usize as *mut c_void
    }

    /// Every running program with its parent, from one snapshot.
    pub fn table() -> Option<Table> {
        // SAFETY: a snapshot handle, read with a correctly sized entry, then closed.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut table = Table::new();
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut ok = Process32FirstW(snap, &mut entry);
            while ok != 0 {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();
                table.insert(entry.th32ProcessID, (entry.th32ParentProcessID, exe));
                ok = Process32NextW(snap, &mut entry);
            }
            CloseHandle(snap);
            Some(table)
        }
    }

    unsafe extern "system" fn collect(h: HWND, data: LPARAM) -> BOOL {
        // SAFETY: `data` is the `Vec<Shown>` passed by `shown`, alive for the whole enumeration.
        unsafe {
            let out = &mut *(data as *mut Vec<Shown>);
            let tool = GetWindowLongW(h, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0;
            let len = GetWindowTextLengthW(h);
            if IsWindowVisible(h) == 0 || !GetWindow(h, GW_OWNER).is_null() || tool || len <= 0 {
                return 1;
            }
            let mut buf = vec![0u16; len as usize + 1];
            let n = GetWindowTextW(h, buf.as_mut_ptr(), buf.len() as i32).max(0) as usize;
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            out.push(Shown { handle: h as usize as u64, pid, title: String::from_utf16_lossy(&buf[..n]) });
        }
        1
    }

    pub fn is_front(h: u64) -> bool {
        // SAFETY: asks which window is in front.
        unsafe { GetForegroundWindow() == hwnd(h) }
    }

    pub fn front() -> Option<u64> {
        let mut pid = 0;
        // SAFETY: asks which window is in front and whose it is.
        let w = unsafe {
            let w = GetForegroundWindow();
            GetWindowThreadProcessId(w, &mut pid);
            w
        };
        (!w.is_null() && pid != std::process::id()).then_some(w as usize as u64)
    }

    /// The windows you can see and switch to, front to back.
    pub fn shown() -> Vec<Shown> {
        let mut out: Vec<Shown> = Vec::new();
        // SAFETY: `collect` only reads windows and appends to `out`, which outlives the call.
        unsafe { EnumWindows(Some(collect), &mut out as *mut Vec<Shown> as LPARAM) };
        out
    }

    /// Borrowing a console is only safe when this process's output isn't a console handle: a hook answers
    /// a permission request on stdout, and letting a borrowed console go would close that answer's way out.
    fn may_borrow_console() -> bool {
        // SAFETY: reads this process's own standard handle and its type.
        unsafe {
            let out = GetStdHandle(STD_OUTPUT_HANDLE);
            out.is_null() || out == INVALID_HANDLE_VALUE || matches!(GetFileType(out), FILE_TYPE_PIPE | FILE_TYPE_DISK)
        }
    }

    /// The top-level window that owns the agent's console, if it has one. Release builds have no console of
    /// their own, so borrow the parent's (the agent's) just long enough to ask for its window.
    pub fn console_root() -> Option<u64> {
        // SAFETY: a console borrowed here is let go before returning.
        unsafe {
            if GetConsoleWindow().is_null() && may_borrow_console() { borrowed(ATTACH_PARENT_PROCESS, root_window) } else { root_window() }
        }
    }

    /// The top-level window that owns this process's console, if it has one.
    fn root_window() -> Option<u64> {
        // SAFETY: plain queries on a window handle.
        unsafe {
            let console = GetConsoleWindow();
            (!console.is_null()).then(|| {
                let root = GetAncestor(console, GA_ROOTOWNER);
                (if root.is_null() { console } else { root }) as usize as u64
            })
        }
    }

    /// In `whose` console for as long as `ask` takes. Attaching makes a console's handles this process's standard
    /// ones when it has none, and letting go leaves them there, closed: they're put back, or `may_borrow_console`
    /// would refuse every borrow after the first (the app has none, so tabs were never turned).
    unsafe fn borrowed<T>(whose: u32, ask: impl FnOnce() -> Option<T>) -> Option<T> {
        // SAFETY: this process's own standard handles, put back as they were.
        unsafe {
            let kept = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE].map(|n| (n, GetStdHandle(n)));
            if AttachConsole(whose) == 0 {
                return None;
            }
            let said = ask();
            FreeConsole();
            for (n, h) in kept {
                SetStdHandle(n, h);
            }
            said
        }
    }

    /// In `pid`'s console, for as long as `ask` takes. A process has only one, so one asks at a time, and only while this
    /// one has none of its own, which is how release builds run.
    pub fn in_console_of<T>(pid: u32, ask: impl FnOnce() -> Option<T>) -> Option<T> {
        static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        // SAFETY: as in `console_root`; the borrowed console is let go before returning.
        unsafe {
            if !GetConsoleWindow().is_null() || !may_borrow_console() {
                return None;
            }
            // A Ctrl+C typed there in this moment is for that terminal, not for us.
            SetConsoleCtrlHandler(None, 1);
            let said = borrowed(pid, ask);
            SetConsoleCtrlHandler(None, 0);
            said
        }
    }

    /// The top-level window that owns `pid`'s console, if it has one.
    pub fn console_root_of(pid: u32) -> Option<u64> {
        in_console_of(pid, root_window)
    }

    pub fn console_title_of(pid: u32) -> Option<String> {
        in_console_of(pid, || {
            let mut buf = [0u16; 512];
            // SAFETY: writes at most what the buffer holds.
            let n = unsafe { GetConsoleTitleW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
            (n > 0).then(|| String::from_utf16_lossy(&buf[..n.min(buf.len())]))
        })
    }

    pub fn set_console_title_of(pid: u32, title: &str) {
        let wide: Vec<u16> = title.encode_utf16().chain([0]).collect();
        // SAFETY: the string ends in a zero and outlives the call.
        in_console_of(pid, || Some(unsafe { SetConsoleTitleW(wide.as_ptr()) }));
    }

    /// When `pid` started, in 100 ns steps since 1601; 0 when Windows won't say.
    pub fn started(pid: u32) -> u64 {
        // SAFETY: a query-only process handle, closed before returning; the times are plain out-structs.
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return 0;
            }
            let (mut created, mut exited, mut kernel, mut user): (FILETIME, FILETIME, FILETIME, FILETIME) =
                (std::mem::zeroed(), std::mem::zeroed(), std::mem::zeroed(), std::mem::zeroed());
            let ok = GetProcessTimes(h, &mut created, &mut exited, &mut kernel, &mut user) != 0;
            CloseHandle(h);
            if ok { (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime) } else { 0 }
        }
    }

    /// Restore and bring a window to the front. Moonlet usually has the focus here (you just clicked it), so
    /// Windows allows it; if not, borrow the front window's input queue for the switch.
    pub fn bring_forward(h: u64) -> bool {
        let w = hwnd(h);
        // SAFETY: window calls on a handle that was just enumerated; the input queues are detached again.
        unsafe {
            if IsIconic(w) != 0 {
                ShowWindow(w, SW_RESTORE);
            }
            if SetForegroundWindow(w) != 0 {
                return true;
            }
            let front = GetForegroundWindow();
            let theirs = GetWindowThreadProcessId(front, std::ptr::null_mut());
            let mine = GetCurrentThreadId();
            let joined = theirs != 0 && theirs != mine && AttachThreadInput(mine, theirs, 1) != 0;
            BringWindowToTop(w);
            let ok = SetForegroundWindow(w) != 0;
            if joined {
                AttachThreadInput(mine, theirs, 0);
            }
            ok
        }
    }

    #[cfg(test)]
    mod tests {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};

        use windows_sys::Win32::System::Console::{FreeConsole, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle};

        const BORROW_FROM: &str = "MOONLET_BORROW_FROM";

        /// The app as the Start menu starts it: no console, no standard handles. Asks another console's title three
        /// times and says how many worked in its exit code, 10 and up (its output goes nowhere).
        #[test]
        #[ignore = "run by a_console_is_borrowed_again_and_again, in a process of its own"]
        fn borrow_three_times() {
            let Some(pid) = std::env::var(BORROW_FROM).ok().and_then(|p| p.parse().ok()) else { return };
            // SAFETY: this process's own console and handles, in a process that runs only this.
            unsafe {
                FreeConsole();
                for n in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
                    SetStdHandle(n, std::ptr::null_mut());
                }
            }
            let worked = (0..3).filter(|_| super::console_title_of(pid).is_some_and(|t| !t.is_empty())).count();
            std::process::exit(10 + worked as i32);
        }

        #[test]
        fn a_console_is_borrowed_again_and_again() {
            // A console of its own, out of sight.
            let mut other = Command::new("ping")
                .args(["-n", "30", "127.0.0.1"])
                .creation_flags(0x0800_0000) // no window
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .spawn()
                .unwrap();
            std::thread::sleep(std::time::Duration::from_millis(300));
            let status = Command::new(std::env::current_exe().unwrap())
                .args(["--ignored", "--exact", "host::win::tests::borrow_three_times"])
                .env(BORROW_FROM, other.id().to_string())
                .creation_flags(0x0000_0008) // no console
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap();
            let _ = other.kill();
            let _ = other.wait();
            assert_eq!(status.code(), Some(13), "borrows that worked, plus 10: the first borrow mustn't spoil the next");
        }
    }
}

/// A line of `ps -axo pid=,ppid=,tty=,comm=`.
#[cfg_attr(windows, allow(dead_code))]
struct Running {
    parent: u32,
    tty: Option<String>,
    path: String,
}

impl Running {
    /// The program's own name, lower case.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    fn name(&self) -> String {
        self.path.rsplit('/').next().unwrap_or_default().to_lowercase()
    }
}

#[cfg_attr(windows, allow(dead_code))]
fn read_ps(ps: &str) -> HashMap<u32, Running> {
    ps.lines()
        .filter_map(|line| {
            let mut it = line.split_whitespace();
            let (pid, parent) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?);
            // "ttys003", "pts/4"; "??" or "?" for none.
            let tty = it.next().filter(|t| !t.starts_with('?') && *t != "-").map(|t| format!("/dev/{t}"));
            // Paths can hold spaces ("Visual Studio Code.app").
            let path: String = it.collect::<Vec<_>>().join(" ");
            Some((pid, Running { parent, tty, path }))
        })
        .collect()
}

/// `me` and its ancestors, nearest first.
#[cfg_attr(windows, allow(dead_code))]
fn line_up(me: u32, all: &HashMap<u32, Running>) -> Vec<u32> {
    let mut out = vec![me];
    while let Some(r) = all.get(out.last().expect("never empty")) {
        if r.parent == 0 || out.contains(&r.parent) || out.len() > 32 {
            break;
        }
        out.push(r.parent);
    }
    out
}

/// Its ancestors with their programs' names, for `agent_pid`.
#[cfg_attr(windows, allow(dead_code))]
fn above(me: u32, all: &HashMap<u32, Running>) -> Vec<(u32, String)> {
    line_up(me, all).into_iter().skip(1).filter_map(|p| Some((p, all.get(&p)?.name()))).collect()
}

/// The device the process runs at: its own, or the nearest one above it (hooks are often started without one).
#[cfg_attr(windows, allow(dead_code))]
fn device(me: u32, all: &HashMap<u32, Running>) -> Option<Tab> {
    line_up(me, all).iter().find_map(|p| all.get(p)?.tty.clone()).map(|tty| Tab { tty: Some(tty), ..Tab::default() })
}

/// The app the process `me` runs in (macOS): the nearest ancestor that is an app's main program, inside
/// `.app/Contents/MacOS/` and not one of its helpers. It's named by its app bundle ("visual studio code", "cursor",
/// "terminal"), because a main program's own name can be generic (VS Code's is "Electron"). Plain text in, so it's
/// tested on every system.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn app_of(me: u32, all: &HashMap<u32, Running>) -> Option<Host> {
    line_up(me, all).into_iter().skip(1).find_map(|pid| {
        let path = &all.get(&pid)?.path;
        let (bundle, program) = path.split_once(".app/Contents/MacOS/")?;
        if program.to_lowercase().contains("helper") {
            return None;
        }
        let app = bundle.rsplit('/').next().unwrap_or_default().to_lowercase();
        Some(Host { pid, exe: app, tab: device(me, all), ..Host::default() })
    })
}

/// Terminals and editors on Linux, by the name `ps` gives them (15 letters at most).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const LINUX_HOSTS: &[(&str, &str)] = &[
    ("konsole", "konsole"), ("gnome-terminal", "gnome-terminal"), ("kitty", "kitty"), ("wezterm-gui", "wezterm-gui"), ("alacritty", "alacritty"),
    ("foot", "foot"), ("ghostty", "ghostty"), ("xfce4-terminal", "xfce4-terminal"), ("tilix", "tilix"), ("terminator", "terminator"),
    ("xterm", "xterm"), ("ptyxis", "ptyxis"), ("kgx", "kgx"), ("code", "code"), ("cursor", "cursor"),
];

/// Programs on Linux whose windows are never where a session lives: the desktop and its panels.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const LINUX_DESKTOP: &[&str] = &[
    "gnome-shell", "plasmashell", "kwin_x11", "kwin_wayland", "xfce4-panel", "xfdesktop", "xfwm4", "cinnamon", "mate-panel", "marco",
    "sway", "hyprland", "systemd", "init", "login", "sshd",
];

/// A terminal or editor Moonlet knows, by its process's name.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn linux_host(name: &str) -> Option<&'static str> {
    LINUX_HOSTS.iter().find(|(start, _)| name == *start || (*start == "gnome-terminal" && name.starts_with(start))).map(|(_, exe)| *exe)
}

/// The terminal or editor the process `me` runs in (Linux): the nearest ancestor that shows a window, or that's known
/// to be one (Wayland's own windows are out of sight).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn terminal_of(me: u32, all: &HashMap<u32, Running>, windowed: &HashSet<u32>) -> Option<Host> {
    let chain = above(me, all);
    let at = chain.iter().position(|(pid, name)| !LINUX_DESKTOP.contains(&name.as_str()) && (windowed.contains(pid) || linux_host(name).is_some()))?;
    // An editor is several processes of one name: the one above them all shows the windows.
    let name = &chain[at].1;
    let pid = chain[at..].iter().take_while(|(_, n)| n == name).map(|(pid, _)| *pid).last()?;
    Some(Host { pid, exe: linux_host(name).map_or_else(|| name.clone(), str::to_owned), tab: device(me, all), ..Host::default() })
}

#[cfg(unix)]
mod unix {
    use std::collections::HashMap;
    use std::process::Command;

    use super::{Host, Running};

    /// Every running program.
    pub fn running() -> Option<HashMap<u32, Running>> {
        let out = Command::new("ps").args(["-axo", "pid=,ppid=,tty=,comm="]).output().ok()?;
        Some(super::read_ps(&String::from_utf8_lossy(&out.stdout)))
    }

    /// Where a process runs.
    pub fn place(pid: u32, all: &HashMap<u32, Running>) -> Option<Host> {
        #[cfg(target_os = "macos")]
        {
            super::app_of(pid, all)
        }
        #[cfg(not(target_os = "macos"))]
        {
            super::terminal_of(pid, all, &crate::linux::shown().iter().map(|s| s.pid).filter(|p| *p != 0).collect())
        }
    }

    /// When it started, as a number that tells two processes of one pid apart. None once it's gone; an error when it
    /// can't be asked.
    #[cfg(target_os = "linux")]
    pub fn started(pid: u32) -> std::io::Result<Option<u64>> {
        match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
            // The 22nd field; the 2nd is the name in brackets, which can hold spaces.
            Ok(stat) => Ok(stat.rsplit(')').next().and_then(|s| s.split_whitespace().nth(19)?.parse().ok())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn started(pid: u32) -> std::io::Result<Option<u64>> {
        let out = Command::new("ps").env("LC_ALL", "C").args(["-o", "lstart=", "-p", &pid.to_string()]).output()?;
        let at = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        Ok((!at.is_empty()).then(|| at.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))))
    }

    /// The program that showed the session is still the one with its pid.
    #[cfg(target_os = "linux")]
    pub fn is_still(host: &Host) -> bool {
        let Ok(name) = std::fs::read_to_string(format!("/proc/{}/comm", host.pid)) else { return false };
        let name = name.trim().to_lowercase();
        host.pid != 0 && (name == host.exe || super::linux_host(&name) == Some(host.exe.as_str()))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_running_process_is_told_from_one_thats_gone() {
            let me = std::process::id();
            let now = started(me).unwrap();
            assert!(now.is_some());
            assert_eq!(started(me).unwrap(), now);
            let mut child = Command::new("true").spawn().unwrap();
            let pid = child.id();
            child.wait().unwrap();
            assert_eq!(started(pid).unwrap(), None);
            assert!(running().unwrap().contains_key(&me));
        }
    }
}

/// The Mac app a session runs in (its bundle), while it still runs. A Codex app chat whose app Moonlet didn't see
/// (followed from its log) goes to the Codex app if it's open: with ChatGPT installed too, macOS may pick that for
/// codex:// links. Elsewhere none: the link's own app.
pub fn app_bundle(host: &Host) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let own = (host.pid != 0).then(|| mac::app(host.pid)).flatten();
        own.or_else(|| host.chat.as_deref().is_some_and(|c| c.starts_with("codex:")).then(|| mac::running("Codex.app")).flatten())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = host;
        None
    }
}

/// The app bundle a Mac program belongs to: "/Applications/Ghostty.app" for ".../Ghostty.app/Contents/MacOS/ghostty".
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn bundle_of(program: &str) -> Option<&str> {
    program.find(".app/Contents/MacOS/").map(|end| &program[..end + 4]).filter(|b| b.starts_with('/'))
}

#[cfg(target_os = "macos")]
mod mac {
    use std::process::Command;

    /// The app in front, unless it's Moonlet. Asked of Launch Services, which needs no permission.
    pub fn front() -> Option<u32> {
        let asn = Command::new("lsappinfo").arg("front").output().ok()?;
        let asn = String::from_utf8_lossy(&asn.stdout).trim().to_owned();
        if asn.is_empty() {
            return None;
        }
        let out = Command::new("lsappinfo").args(["info", "-only", "pid", &asn]).output().ok()?;
        super::lsappinfo_pid(&String::from_utf8_lossy(&out.stdout)).filter(|pid| *pid != std::process::id())
    }

    /// Bring an app forward just as it was left. Not `open -a`: that makes an app with no window open one (Finder,
    /// after a click on the desktop). Asked while Moonlet is in front, which macOS lets hand over; no permission.
    pub fn hand_back(pid: u32) -> bool {
        use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
        let Ok(pid) = i32::try_from(pid) else { return false };
        NSRunningApplication::runningApplicationWithProcessIdentifier(pid).is_some_and(|app| app.activateWithOptions(NSApplicationActivationOptions::empty()))
    }

    /// An app that's running now, by its bundle's name ("Codex.app"): its bundle.
    pub fn running(bundle: &str) -> Option<String> {
        let out = Command::new("ps").args(["-axo", "comm="]).output().ok()?;
        let inside = format!("/{bundle}/Contents/MacOS/");
        String::from_utf8_lossy(&out.stdout).lines().find(|p| p.contains(&inside)).and_then(|p| super::bundle_of(p.trim())).map(str::to_owned)
    }

    /// The app a running process is, by its bundle; None once it has quit.
    pub fn app(pid: u32) -> Option<String> {
        let out = Command::new("ps").args(["-o", "comm=", "-p", &pid.to_string()]).output().ok()?;
        super::bundle_of(String::from_utf8_lossy(&out.stdout).trim()).map(str::to_owned)
    }

    /// Bring a running app forward the way the Dock does (Launch Services), which needs no permission: it works from
    /// the first click. System Events, which needs one (Automation, asked once), only if that fails. False when the app
    /// has quit; true while it runs, so a click never opens the folder over a chat that's still there.
    pub fn activate(pid: u32) -> bool {
        let Some(bundle) = app(pid) else { return false };
        if Command::new("open").args(["-a", &bundle]).status().is_ok_and(|s| s.success()) {
            return true;
        }
        let script = format!("tell application \"System Events\" to set frontmost of (first process whose unix id is {pid}) to true");
        if !Command::new("osascript").args(["-e", &script]).output().is_ok_and(|o| o.status.success()) {
            log::warn!("couldn't bring {bundle} forward");
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(rows: &[(u32, u32, &str)]) -> Table {
        rows.iter().map(|&(pid, parent, exe)| (pid, (parent, exe.to_owned()))).collect()
    }

    #[test]
    fn a_closed_agent_is_told_from_a_running_one() {
        // hook <- shell <- Claude Code <- the Claude app (same program name)
        let chain = [(8, "bash.exe".to_owned()), (7, "claude.exe".to_owned()), (6, "claude.exe".to_owned())];
        assert_eq!(agent_pid(&chain), Some(7));
        assert_eq!(agent_pid(&chain[..1]), None);
        let host = |agent| Host { pid: 1, exe: "claude.exe".into(), agent, ..Host::default() };
        assert!(!closed(&host(None)), "can't tell");
        #[cfg(windows)]
        {
            let me = std::process::id();
            assert!(!closed(&host(Some((me, win::started(me))))), "still running");
            assert!(closed(&host(Some((me, 1)))), "another program took its pid");
        }
    }

    #[test]
    fn only_the_claude_apps_own_chats_have_a_link() {
        let id = "local_0a1b2c3d-0000-4000-8000-00000000abcd";
        let host = |chat| Host { pid: 1, exe: "claude.exe".into(), chat, ..Host::default() };
        assert_eq!(chat_link(&host(chat_id("claude-desktop", id))).as_deref(), Some("claude://claude.ai/epitaxy/local_0a1b2c3d-0000-4000-8000-00000000abcd"));
        assert_eq!(chat_id("cli", id), None, "a terminal inside the chat");
        for bad in ["", "local_", "0a1b2c3d-0000-4000-8000-00000000abcd", "local_0a1b2c3d-0000-4000-8000-00000000ab/d"] {
            assert_eq!(chat_id("claude-desktop", bad), None, "{bad}");
        }
        assert_eq!(chat_link(&host(None)), None);
    }

    #[test]
    fn a_codex_app_chat_has_a_link_of_its_own() {
        let id = "01a23c50-13e8-70c1-a0c8-b6a0ceec8865";
        let host = Host { chat: codex_app_chat(id), ..Host::default() };
        assert_eq!(chat_link(&host).as_deref(), Some("codex://threads/01a23c50-13e8-70c1-a0c8-b6a0ceec8865"));
        for bad in ["", "01a23c50", "01a23c50-13e8-70c1-a0c8-b6a0ceec88/5", "01a23c50-13e8-70c1-a0c8-b6a0ceec8865?x"] {
            assert_eq!(codex_app_chat(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_terminal_is_found_past_the_hidden_console_a_hook_runs_in() {
        // As it was on 3 December: hook <- cmd (hidden console) <- claude <- cmd <- explorer, in a Windows Terminal window.
        let chain = [(50, "cmd.exe".to_owned()), (40, "claude.exe".to_owned()), (30, "cmd.exe".to_owned()), (10, "explorer.exe".to_owned())];
        let root = |pid: u32| match pid {
            50 => Some(5),
            40 | 30 => Some(9),
            10 => Some(7),
            _ => None,
        };
        assert_eq!(visible_console(&chain, &HashMap::from([(9, 108), (7, 10)]), root), Some(9), "its own console's window");
        assert_eq!(visible_console(&chain, &HashMap::from([(7, 10)]), root), None, "never the desktop's");
        assert_eq!(visible_console(&chain, &HashMap::new(), root), None, "a console nobody sees (a desktop app's) is no place");
    }

    #[test]
    fn a_place_is_known_by_its_window_or_its_chat() {
        let host = |pid, chat: Option<&str>| Host { pid, chat: chat.map(str::to_owned), agent: Some((1, 1)), ..Host::default() };
        assert!(known(&host(7, None)) && known(&host(0, Some("codex:x"))));
        assert!(!known(&host(0, None)), "only its agent: a click looks again");
    }

    #[test]
    fn the_codex_app_is_found_by_its_own_window() {
        let t = table(&[(40, 1, "chatgpt.exe"), (41, 40, "codex.exe"), (50, 1, "code.exe"), (60, 1, "msedge.exe")]);
        assert_eq!(app_window(&[(9, 60), (8, 50), (7, 40)], &t, CODEX_APP), Some(7), "behind others, still it");
        assert_eq!(app_window(&[(9, 60), (8, 50)], &t, CODEX_APP), None, "not open: nothing else comes forward");
    }

    #[test]
    fn walks_up_to_the_nearest_program_with_a_window() {
        // hook <- claude.exe (the CLI, no window) <- pwsh <- WindowsTerminal (window) <- explorer (window)
        let t = table(&[(50, 40, "moonlet.exe"), (40, 30, "claude.exe"), (30, 20, "pwsh.exe"), (20, 10, "windowsterminal.exe"), (10, 4, "explorer.exe")]);
        let windowed = HashSet::from([20, 10]);
        assert_eq!(choose(&ancestors(50, &t), &windowed), Some((20, "windowsterminal.exe".into())));
    }

    #[test]
    fn skips_an_app_s_helper_processes_to_reach_its_window() {
        // Cursor: hook <- shell <- Cursor helper (no window) <- Cursor main (windows)
        let t = table(&[(9, 8, "moonlet.exe"), (8, 7, "powershell.exe"), (7, 6, "cursor.exe"), (6, 1, "cursor.exe")]);
        assert_eq!(choose(&ancestors(9, &t), &HashSet::from([6])), Some((6, "cursor.exe".into())));
    }

    #[test]
    fn finds_the_mac_app_a_session_runs_in_by_its_bundle_name() {
        // Terminal: hook <- claude (node) <- zsh <- Terminal.app. The hook has no device of its own; its agent has.
        let terminal = "    1     0 ??       /sbin/launchd
  401     1 ??       /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal
  402   401 ttys003  /usr/bin/login
  403   402 ttys003  -zsh
  404   403 ttys003  node
  405   404 ??       /Applications/Moonlet.app/Contents/MacOS/moonlet";
        let app_from_ps = |ps: &str, me| app_of(me, &read_ps(ps));
        let host = app_from_ps(terminal, 405).unwrap();
        assert_eq!((host.pid, host.exe.as_str()), (401, "terminal"));
        assert_eq!(host.tab.and_then(|t| t.tty).as_deref(), Some("/dev/ttys003"));
        // VS Code's terminal: the shell's parent is a Code Helper; the main program is "Electron".
        let vscode = "    1     0 ??       /sbin/launchd
  500     1 ??       /Applications/Visual Studio Code.app/Contents/MacOS/Electron
  510   500 ??       /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)
  520   510 ttys007  /bin/zsh
  530   520 ttys007  node
  540   530 ??       /Applications/Moonlet.app/Contents/MacOS/moonlet";
        let host = app_from_ps(vscode, 540).unwrap();
        assert_eq!((host.pid, host.exe.as_str()), (500, "visual studio code"));
        // What a click brings forward: the app's bundle, as the Dock opens it.
        assert_eq!(bundle_of("/Applications/Visual Studio Code.app/Contents/MacOS/Electron"), Some("/Applications/Visual Studio Code.app"));
        assert_eq!(bundle_of("/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"), Some("/System/Applications/Utilities/Terminal.app"));
        assert_eq!(bundle_of("node"), None);
        assert_eq!(bundle_of("-zsh"), None);
        // When a program started, as `ps` says it: Codex's app or its terminal, opened before its hooks changed.
        let at = started_at("Mon Dec  7 10:13:11 2026 /Applications/Codex.app/Contents/MacOS/Codex", "codex").unwrap();
        assert_eq!(at.format("%Y-%m-%d %H:%M:%S").to_string(), "2026-12-07 10:13:11");
        assert!(started_at("Tue Dec 15 09:05:00 2026 /opt/homebrew/bin/codex", "codex").is_some(), "the CLI, a two-digit day");
        assert!(started_at("Mon Dec  7 10:13:11 2026 /Applications/Codex Helper.app/Contents/MacOS/Codex Helper", "codex").is_none());
        assert!(started_at("Mon Dec  7 10:13:11 2026 codex", "codex").is_some(), "Linux gives the name alone");
        assert!(started_at("garbage", "codex").is_none());
        // The app in front, as Launch Services says it, to go back to after the panel.
        assert_eq!(lsappinfo_pid("\"pid\"=1234\n"), Some(1234));
        assert_eq!(lsappinfo_pid("\"pid\"=[ NULL ]"), None);
        assert_eq!(lsappinfo_pid(""), None);
        // Nothing app-like above it (ssh, or tmux, which keeps its sessions itself): no host.
        assert_eq!(app_from_ps("    1     0 ??       /sbin/launchd
   60     1 ??       /usr/sbin/sshd
   70    60 ??       /Applications/Moonlet.app/Contents/MacOS/moonlet", 70), None);
    }

    #[test]
    fn finds_the_linux_terminal_a_session_runs_in_and_its_device() {
        let konsole = "    1     0 ?        systemd
  900     1 ?        systemd
 2101   900 ?        konsole
 2110  2101 pts/4    bash
 2150  2110 pts/4    claude
 2160  2150 ?        sh
 2161  2160 ?        moonlet";
        let terminal_from_ps = |ps: &str, me| terminal_of(me, &read_ps(ps), &HashSet::new());
        let host = terminal_from_ps(konsole, 2161).unwrap();
        assert_eq!((host.pid, host.exe.as_str()), (2101, "konsole"));
        assert_eq!(host.tab.and_then(|t| t.tty).as_deref(), Some("/dev/pts/4"));
        // `ps` cuts names at fifteen letters.
        let gnome = "    1     0 ?        systemd
 3000     1 ?        gnome-terminal-
 3010  3000 pts/1    zsh
 3020  3010 pts/1    codex
 3030  3020 ?        moonlet";
        assert_eq!(terminal_from_ps(gnome, 3030).map(|h| (h.pid, h.exe)), Some((3000, "gnome-terminal".into())));
        let code = "    1     0 ?        systemd
 4000     1 ?        code
 4010  4000 ?        code
 4020  4010 pts/2    bash
 4030  4020 pts/2    claude
 4040  4030 ?        moonlet";
        assert_eq!(terminal_from_ps(code, 4040).map(|h| (h.pid, h.exe)), Some((4000, "code".into())), "the one that shows the windows");
        // One Moonlet doesn't know, by the window it shows; the desktop's own windows never count.
        let other = "    1     0 ?        systemd
 6000     1 ?        gnome-shell
 6010  6000 ?        rio
 6020  6010 pts/3    zsh
 6030  6020 pts/3    claude
 6040  6030 ?        moonlet";
        assert_eq!(terminal_of(6040, &read_ps(other), &HashSet::from([6000, 6010])).map(|h| (h.pid, h.exe)), Some((6010, "rio".into())));
        assert_eq!(terminal_of(6040, &read_ps(other), &HashSet::from([6000])), None);
        assert_eq!(agent_pid(&above(6040, &read_ps(other))), Some(6030));
        let tmux = "    1     0 ?        systemd
 5000     1 ?        tmux: server
 5010  5000 pts/7    bash
 5020  5010 pts/7    claude
 5030  5020 ?        moonlet";
        assert_eq!(terminal_from_ps(tmux, 5030), None, "where tmux is shown is asked when you click");
    }

    #[test]
    fn never_picks_the_desktop() {
        // A CLI in a classic console started from Explorer: no terminal app among the ancestors.
        let t = table(&[(9, 8, "moonlet.exe"), (8, 7, "codex.exe"), (7, 3, "cmd.exe"), (3, 1, "explorer.exe")]);
        assert_eq!(choose(&ancestors(9, &t), &HashSet::from([3])), None);
    }

    #[test]
    fn stops_at_a_loop_of_reused_pids() {
        let t = table(&[(5, 6, "a.exe"), (6, 5, "b.exe")]);
        assert_eq!(ancestors(5, &t), vec![(6, "b.exe".into())]);
    }

    #[test]
    fn picks_the_editor_window_titled_with_the_project() {
        let windows = vec![(1, "notes.md - rapid - Cursor".to_owned()), (2, "page.tsx - landing-page - Cursor".to_owned()), (3, "api - Cursor".to_owned())];
        assert_eq!(pick(&windows, "landing-page"), Some(2));
        assert_eq!(pick(&windows, "api"), Some(3), "a whole name, not the 'api' inside 'rapid'");
        assert_eq!(pick(&windows, "storefront"), Some(1), "no match: the front-most window");
        assert_eq!(pick(&[], "storefront"), None);
    }

    #[test]
    fn a_hook_from_codexs_background_server_finds_its_client() {
        // Codex's CLI runs hooks from its shared app server, through the session's PowerShell: the agent is the
        // first program above the hook that isn't that shell.
        let chain = [(30, "pwsh.exe".to_owned()), (20, "codex.exe".to_owned())];
        assert_eq!(agent_program(&chain), Some("codex.exe"));
        assert_eq!(agent_program(&[(5, "cmd.exe".to_owned())]), None);

        let client = |started: u64, window: u64, title: &str| Client {
            started,
            host: Host { pid: 7, exe: "windowsterminal.exe".into(), window: Some(window), ..Host::default() },
            title: title.into(),
        };
        let clients = [client(100, 1, "codex"), client(300, 2, "Windows PowerShell"), client(200, 3, "storefront - codex")];
        // The terminal titled with the project wins; otherwise the newest client, the one that just started.
        assert_eq!(pick_client(&clients, "storefront").map(|c| c.host.window), Some(Some(3)));
        assert_eq!(pick_client(&clients, "billing").map(|c| c.host.window), Some(Some(2)));
        assert!(pick_client(&[], "billing").is_none());
    }

    #[test]
    fn host_travels_as_json_and_older_hooks_still_parse() {
        let h = Host { pid: 7, exe: "code.exe".into(), ..Host::default() };
        let v = serde_json::to_value(&h).unwrap();
        assert!(v.get("window").is_none());
        assert_eq!(serde_json::from_value::<Host>(v).unwrap(), h);
        assert!(serde_json::from_value::<Option<Host>>(serde_json::Value::Null).unwrap().is_none());
    }
}
