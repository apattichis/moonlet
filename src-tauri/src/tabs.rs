//! Which of a terminal's tabs a chat is in, and how to go to it: a click should land on the chat, not just on the
//! window it's somewhere in. Windows Terminal is asked the way a screen reader asks it; Terminal and iTerm on a Mac by
//! the tab's own device; WezTerm, kitty, Konsole and tmux by their own commands, with what they told the agent.

use std::collections::BTreeMap;
use std::process::Command;

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default)]
pub struct Tab {
    /// A process in the tab that lives as long as it does (its pid, and when it started): its console is the tab's
    /// (Windows).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process: Option<(u32, u64)>,
    /// The tab's own device, e.g. "/dev/ttys003" (macOS, Linux).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tty: Option<String>,
    /// What the terminal told the agent about where it is.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub told: BTreeMap<String, String>,
}

/// The few words a terminal leaves for the programs in it that say which tab they're in. Nothing else is read.
const TOLD: &[&str] = &[
    "WEZTERM_PANE", "WEZTERM_UNIX_SOCKET", "WEZTERM_EXECUTABLE", "KITTY_WINDOW_ID", "KITTY_LISTEN_ON", "TMUX", "TMUX_PANE",
    "KONSOLE_DBUS_SERVICE", "KONSOLE_DBUS_SESSION", "KONSOLE_DBUS_WINDOW", "WINDOWID", "WARP_FOCUS_URL",
];

/// What the terminal told this process (a hook's, which has its agent's).
pub fn told() -> BTreeMap<String, String> {
    TOLD.iter().filter_map(|k| Some(((*k).to_owned(), std::env::var(k).ok().filter(|v| !v.is_empty() && v.len() < 300)?))).collect()
}

impl Tab {
    fn word(&self, key: &str) -> Option<&str> {
        self.told.get(key).map(String::as_str)
    }

    /// tmux's own socket and the pane in it. The terminal around it is another matter (`Client`).
    pub fn tmux(&self) -> Option<(&str, &str)> {
        let socket = self.word("TMUX")?.split(',').next().filter(|s| s.starts_with('/'))?;
        let pane = self.word("TMUX_PANE").filter(|p| p.strip_prefix('%').is_some_and(is_number))?;
        Some((socket, pane))
    }
}

fn is_number(s: &str) -> bool {
    !s.is_empty() && s.len() < 12 && s.chars().all(|c| c.is_ascii_digit())
}

/// A device's name is ours to put in a script only if it's plainly one.
#[cfg_attr(windows, allow(dead_code))]
fn is_device(tty: &str) -> bool {
    tty.strip_prefix("/dev/").is_some_and(|t| !t.is_empty() && t.len() < 40 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '/'))
}

/// One command: the program, then what to say to it.
pub type Say = Vec<String>;
fn say(words: &[&str]) -> Say {
    words.iter().map(|w| (*w).to_owned()).collect()
}

/// Terminal's tab with this device, then Terminal in front with it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn terminal_script(tty: &str) -> Option<String> {
    is_device(tty).then(|| {
        format!(
            "tell application \"Terminal\"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is \"{tty}\" then\nset selected of t to true\nset index of w to 1\nactivate\nreturn \"here\"\nend if\nend repeat\nend repeat\nend tell\nreturn \"no\""
        )
    })
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn iterm_script(tty: &str) -> Option<String> {
    is_device(tty).then(|| {
        format!(
            "tell application \"iTerm2\"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is \"{tty}\" then\nselect w\ntell t to select\ntell s to select\nactivate\nreturn \"here\"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn \"no\""
        )
    })
}

/// WezTerm's own program, beside the window's.
fn wezterm_program(tab: &Tab) -> String {
    let gui = tab.word("WEZTERM_EXECUTABLE").unwrap_or_default();
    match gui.rsplit_once(['/', '\\']) {
        Some((dir, _)) => format!("{dir}{}wezterm{}", if gui.contains('\\') { "\\" } else { "/" }, if gui.ends_with(".exe") { ".exe" } else { "" }),
        None => "wezterm".into(),
    }
}

/// WezTerm's pane: the one with this device when it's known (inside tmux what it told is old), else the one it said.
fn wezterm(tab: &Tab, tty: Option<&str>, list: Option<&str>) -> Option<Say> {
    let by_device = || {
        let panes: serde_json::Value = serde_json::from_str(list?).ok()?;
        panes.as_array()?.iter().find(|p| p["tty_name"].as_str() == tty && tty.is_some())?["pane_id"].as_u64().map(|id| id.to_string())
    };
    let pane = by_device().or_else(|| tab.word("WEZTERM_PANE").filter(|p| is_number(p) && tab.tmux().is_none()).map(str::to_owned))?;
    Some(say(&[&wezterm_program(tab), "cli", "activate-pane", "--pane-id", &pane]))
}

/// kitty's window, when it listens to commands (its `listen_on` setting).
fn kitty(tab: &Tab, client: Option<u32>) -> Option<Say> {
    let to = tab.word("KITTY_LISTEN_ON").filter(|t| t.starts_with("unix:"))?;
    let which = match client {
        Some(pid) => format!("pid:{pid}"),
        None => format!("id:{}", tab.word("KITTY_WINDOW_ID").filter(|w| is_number(w))?),
    };
    Some(say(&["kitty", "@", "--to", to, "focus-window", "--match", &which]))
}

/// Warp's tab: each one gives the programs in it a link that goes straight back to it, no permission asked. Inside
/// tmux the link is old (the tab tmux started in), so it's left alone there.
fn warp(tab: &Tab) -> Option<&str> {
    let link = tab.word("WARP_FOCUS_URL").filter(|_| tab.tmux().is_none())?;
    let id = link.strip_prefix("warp://session/")?;
    (!id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')).then_some(link)
}

/// Konsole's tab, over D-Bus.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn konsole(tab: &Tab) -> Option<Say> {
    let service = tab.word("KONSOLE_DBUS_SERVICE").filter(|s| s.starts_with("org.kde.") || s.starts_with(':'))?;
    let session = tab.word("KONSOLE_DBUS_SESSION")?.strip_prefix("/Sessions/").filter(|s| is_number(s))?;
    let window = tab.word("KONSOLE_DBUS_WINDOW").filter(|w| w.strip_prefix("/Windows/").is_some_and(is_number))?;
    Some(say(&["qdbus", service, window, "org.kde.konsole.Window.setCurrentSession", session]))
}

/// Where a tmux session is shown: the terminal's process and device, and the session it shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Client {
    pub pid: u32,
    pub tty: String,
    pub session: String,
}

/// From `tmux list-clients -F '#{client_activity} #{client_pid} #{client_tty} #{client_session}'`: the one showing
/// `session`, or else the one you used last.
#[cfg_attr(windows, allow(dead_code))]
fn client(list: &str, session: &str) -> Option<Client> {
    let mut all: Vec<(u64, Client)> = list
        .lines()
        .filter_map(|l| {
            let mut it = l.splitn(4, ' ');
            let (used, pid, tty, shows) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?, it.next()?, it.next()?);
            is_device(tty).then(|| (used, Client { pid, tty: tty.to_owned(), session: shows.to_owned() }))
        })
        .collect();
    all.sort_by_key(|(used, c)| std::cmp::Reverse((c.session == session, *used)));
    all.into_iter().next().map(|(_, c)| c)
}

/// Run one, and give what it said. Never more than a moment: a terminal that doesn't answer is left alone.
fn run(words: &[String], env: &[(&str, &str)]) -> Option<String> {
    run_within(words, env, std::time::Duration::from_millis(1500))
}

fn run_within(words: &[String], env: &[(&str, &str)], wait: std::time::Duration) -> Option<String> {
    let (program, rest) = words.split_first()?;
    let mut cmd = Command::new(found(program));
    cmd.args(rest).envs(env.iter().copied()).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window of its own
    }
    let mut child = cmd.spawn().ok()?;
    let end = std::time::Instant::now() + wait;
    loop {
        match child.try_wait().ok()? {
            Some(status) => {
                let mut out = String::new();
                std::io::Read::read_to_string(&mut child.stdout.take()?, &mut out).ok()?;
                return status.success().then_some(out);
            }
            None if std::time::Instant::now() > end => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(std::time::Duration::from_millis(4)),
        }
    }
}

/// An app doesn't have your shell's PATH: look where these are installed.
fn found(program: &str) -> std::path::PathBuf {
    let plain = std::path::PathBuf::from(program);
    if cfg!(windows) || program.contains('/') {
        return plain;
    }
    let mut dirs: Vec<std::path::PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/run/current-system/sw/bin", "/Applications/kitty.app/Contents/MacOS", "/Applications/WezTerm.app/Contents/MacOS"].iter().map(Into::into).collect();
    dirs.push(crate::paths::home().join(".local/bin"));
    dirs.into_iter().map(|d| d.join(program)).find(|p| p.is_file()).unwrap_or(plain)
}

/// The terminal a tmux pane is shown in, if any, with tmux itself turned to that pane.
#[cfg(unix)]
pub fn tmux_client(tab: &Tab) -> Option<Client> {
    let (socket, pane) = tab.tmux()?;
    let tmux = |words: &[&str]| run(&[say(&["tmux", "-S", socket]), say(words)].concat(), &[]);
    let session = tmux(&["display-message", "-p", "-t", pane, "#{session_name}"])?.trim().to_owned();
    let client = client(&tmux(&["list-clients", "-F", "#{client_activity} #{client_pid} #{client_tty} #{client_session}"])?, &session)?;
    if client.session != session {
        tmux(&["switch-client", "-c", &client.tty, "-t", pane]);
    }
    tmux(&["select-window", "-t", pane]);
    tmux(&["select-pane", "-t", pane]);
    Some(client)
}

/// Go to the chat's tab. `app` is the terminal's program (its app's name on a Mac), `window` its window on Windows.
/// False when there's nothing to do, or no way to.
pub fn select(app: &str, tab: &Tab, window: Option<u64>) -> bool {
    #[cfg(unix)]
    let client = tab.tmux().and_then(|_| tmux_client(tab));
    #[cfg(not(unix))]
    let client: Option<Client> = None;
    if tab.tmux().is_some() && client.is_none() {
        return false;
    }
    let tty = client.as_ref().map(|c| c.tty.as_str()).or(tab.tty.as_deref());
    let socket: Vec<(&str, &str)> = tab.word("WEZTERM_UNIX_SOCKET").map(|s| ("WEZTERM_UNIX_SOCKET", s)).into_iter().collect();
    match app.trim_end_matches(".exe") {
        "wezterm" | "wezterm-gui" => {
            let list = tty.and_then(|_| run(&say(&[&wezterm_program(tab), "cli", "list", "--format", "json"]), &socket));
            wezterm(tab, tty, list.as_deref()).is_some_and(|c| run(&c, &socket).is_some())
        }
        "kitty" => kitty(tab, client.as_ref().map(|c| c.pid)).is_some_and(|c| run(&c, &[]).is_some()),
        // Warp's app is "Warp" or "WarpPreview" on a Mac, its program "warp" on Windows and "warp-terminal" on Linux.
        w if w.starts_with("warp") => warp(tab).is_some_and(|link| crate::system::open_link(link).is_ok()),
        #[cfg(target_os = "macos")]
        "terminal" => tty.and_then(terminal_script).is_some_and(osascript),
        #[cfg(target_os = "macos")]
        "iterm" | "iterm2" => tty.and_then(iterm_script).is_some_and(osascript),
        #[cfg(target_os = "linux")]
        "konsole" if client.is_none() => konsole(tab).is_some_and(|c| run(&c, &[]).is_some() || run(&[say(&["qdbus6"]), c[1..].to_vec()].concat(), &[]).is_some()),
        #[cfg(windows)]
        "windowsterminal" => {
            let (Some(window), Some((pid, _))) = (window, tab.process) else { return false };
            terminal::select(window, pid)
        }
        _ => {
            let _ = window;
            client.is_some()
        }
    }
}

/// The first time, macOS asks you whether Moonlet may control the terminal, and the script waits for your answer:
/// cut off in that moment, the tab you asked for is lost. It runs beside the window coming forward, so nothing waits.
#[cfg(target_os = "macos")]
fn osascript(script: String) -> bool {
    run_within(&say(&["osascript", "-e", &script]), &[], std::time::Duration::from_secs(60)).is_some_and(|out| out.trim() == "here")
}

/// Which tab it is, by its name: one, or too many (or none) to say.
#[derive(Debug, PartialEq)]
#[cfg_attr(not(windows), allow(dead_code))]
enum Named {
    One(usize),
    Unsure,
}

#[cfg_attr(not(windows), allow(dead_code))]
fn named(tabs: &[String], title: &str) -> Named {
    let mut same = tabs.iter().enumerate().filter(|(_, t)| *t == title).map(|(i, _)| i);
    match (same.next(), same.next()) {
        (Some(i), None) => Named::One(i),
        _ => Named::Unsure,
    }
}

/// A title nobody sees a difference in, that no other tab has.
#[cfg_attr(not(windows), allow(dead_code))]
fn marked(title: &str) -> String {
    format!("{title}\u{200b}\u{2060}\u{200b}")
}

#[cfg(windows)]
mod terminal {
    use std::time::{Duration, Instant};

    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationSelectionItemPattern, TreeScope_Descendants, UIA_ControlTypePropertyId,
        UIA_SelectionItemPatternId, UIA_TabItemControlTypeId,
    };

    use super::{Named, marked, named};
    use crate::host::console;

    struct Tabs {
        items: Vec<IUIAutomationElement>,
    }

    impl Tabs {
        fn of(auto: &IUIAutomation, window: u64) -> windows::core::Result<Tabs> {
            // SAFETY: plain calls on a window handle; every object is counted and let go by its wrapper.
            unsafe {
                let root = auto.ElementFromHandle(HWND(window as usize as *mut _))?;
                let is_tab = auto.CreatePropertyCondition(UIA_ControlTypePropertyId, &UIA_TabItemControlTypeId.0.into())?;
                let all = root.FindAll(TreeScope_Descendants, &is_tab)?;
                let items = (0..all.Length()?).filter_map(|i| all.GetElement(i).ok()).collect();
                Ok(Tabs { items })
            }
        }

        fn names(&self) -> Vec<String> {
            // SAFETY: as above.
            self.items.iter().map(|t| unsafe { t.CurrentName() }.map(|n| n.to_string()).unwrap_or_default()).collect()
        }

        fn select(&self, i: usize) -> bool {
            // SAFETY: as above.
            unsafe { self.items[i].GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId).and_then(|p| p.Select()) }.is_ok()
        }
    }

    /// The Windows Terminal tab whose console `pid` is in. By its title; when several tabs have that title, by marking
    /// this one's for a moment with a mark nobody sees.
    pub fn select(window: u64, pid: u32) -> bool {
        // SAFETY: COM for this thread only, left again before it ends.
        unsafe {
            let entered = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let done = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok().and_then(|auto: IUIAutomation| pick(&auto, window, pid));
            if entered {
                CoUninitialize();
            }
            done.unwrap_or(false)
        }
    }

    fn pick(auto: &IUIAutomation, window: u64, pid: u32) -> Option<bool> {
        let tabs = Tabs::of(auto, window).ok()?;
        match tabs.items.len() {
            0 => return None,
            1 => return Some(true),
            _ => {}
        }
        let title = console::title(pid)?;
        if let Named::One(i) = named(&tabs.names(), &title) {
            return Some(tabs.select(i));
        }
        let mark = marked(&title);
        let end = Instant::now() + Duration::from_millis(500);
        let mut done = None;
        while done.is_none() && Instant::now() < end {
            // Again each time: what runs there may set its own title meanwhile.
            console::set_title(pid, &mark);
            std::thread::sleep(Duration::from_millis(25));
            if let Named::One(i) = named(&tabs.names(), &mark) {
                done = Some(tabs.select(i));
            }
        }
        if console::title(pid).as_deref() == Some(mark.as_str()) {
            console::set_title(pid, &title);
        }
        done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(told: &[(&str, &str)]) -> Tab {
        Tab { told: told.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(), ..Tab::default() }
    }

    #[test]
    fn a_tab_is_known_by_its_name_only_when_one_has_it() {
        let names = ["pwsh", "Fix the login", "claude", "claude"].map(str::to_owned);
        assert_eq!(named(&names, "Fix the login"), Named::One(1));
        assert_eq!(named(&names, "claude"), Named::Unsure, "two of them");
        assert_eq!(named(&names, "gone"), Named::Unsure);
        assert_ne!(marked("claude"), "claude");
        assert!(marked("claude").starts_with("claude"), "what you see doesn't change");
        assert_eq!(marked("claude").chars().filter(|c| !c.is_control() && c.is_alphanumeric()).count(), 6);
    }

    #[test]
    fn a_macs_tabs_are_found_by_their_device_and_nothing_else_gets_into_a_script() {
        let t = terminal_script("/dev/ttys003").unwrap();
        assert!(t.contains("tell application \"Terminal\"") && t.contains("tty of t is \"/dev/ttys003\"") && t.contains("set selected of t to true"));
        assert!(iterm_script("/dev/ttys012").unwrap().contains("tell t to select"));
        for bad in ["", "ttys003", "/dev/", "/dev/x\" then do shell script \"y", "/dev/tty s", "/etc/passwd"] {
            assert_eq!((terminal_script(bad), iterm_script(bad)), (None, None), "{bad}");
        }
    }

    #[test]
    fn warp_goes_by_the_link_its_tab_was_given() {
        let link = "warp://session/0f6c1c8e-3b1a-4c55-9a51-2f0e8f6d7a10";
        assert_eq!(warp(&tab(&[("WARP_FOCUS_URL", link)])), Some(link));
        for bad in ["warp://session/", "warp://action/new_tab?path=/tmp", "https://x.dev/warp://session/1", "warp://session/a b", "warp://session/0f6c;rm"] {
            assert_eq!(warp(&tab(&[("WARP_FOCUS_URL", bad)])), None, "{bad}");
        }
        // Inside tmux, what it told is the tab that started tmux, which may not be this one.
        assert_eq!(warp(&tab(&[("WARP_FOCUS_URL", link), ("TMUX", "/tmp/tmux-501/default,1,0"), ("TMUX_PANE", "%3")])), None);
        assert!(TOLD.contains(&"WARP_FOCUS_URL"), "the hook keeps it");
    }

    #[test]
    fn wezterm_goes_by_its_device_or_by_what_it_told() {
        let t = tab(&[("WEZTERM_PANE", "4"), ("WEZTERM_EXECUTABLE", "/Applications/WezTerm.app/Contents/MacOS/wezterm-gui")]);
        let program = "/Applications/WezTerm.app/Contents/MacOS/wezterm";
        assert_eq!(wezterm(&t, None, None), Some(say(&[program, "cli", "activate-pane", "--pane-id", "4"])));
        let list = r#"[{"pane_id":1,"tty_name":"/dev/ttys001"},{"pane_id":9,"tty_name":"/dev/ttys009"}]"#;
        assert_eq!(wezterm(&t, Some("/dev/ttys009"), Some(list)).unwrap()[4], "9");
        let in_tmux = tab(&[("WEZTERM_PANE", "4"), ("TMUX", "/tmp/tmux-501/default,88,0"), ("TMUX_PANE", "%3")]);
        assert_eq!(wezterm(&in_tmux, Some("/dev/ttys777"), Some(list)), None, "what it told is from before tmux");
        let win = tab(&[("WEZTERM_PANE", "2"), ("WEZTERM_EXECUTABLE", r"C:\Program Files\WezTerm\wezterm-gui.exe")]);
        assert_eq!(wezterm(&win, None, None).unwrap()[0], r"C:\Program Files\WezTerm\wezterm.exe");
        assert_eq!(wezterm(&tab(&[("WEZTERM_PANE", "2; rm")]), None, None), None);
    }

    #[test]
    fn kitty_and_konsole_go_by_what_they_told() {
        let k = tab(&[("KITTY_WINDOW_ID", "7"), ("KITTY_LISTEN_ON", "unix:/tmp/kitty-88")]);
        assert_eq!(kitty(&k, None), Some(say(&["kitty", "@", "--to", "unix:/tmp/kitty-88", "focus-window", "--match", "id:7"])));
        assert_eq!(kitty(&k, Some(512)).unwrap()[6], "pid:512", "through tmux: the window with its client");
        assert_eq!(kitty(&tab(&[("KITTY_WINDOW_ID", "7")]), None), None, "it isn't listening");
        let o = tab(&[("KONSOLE_DBUS_SERVICE", "org.kde.konsole-91"), ("KONSOLE_DBUS_SESSION", "/Sessions/3"), ("KONSOLE_DBUS_WINDOW", "/Windows/1")]);
        assert_eq!(konsole(&o), Some(say(&["qdbus", "org.kde.konsole-91", "/Windows/1", "org.kde.konsole.Window.setCurrentSession", "3"])));
        assert_eq!(konsole(&tab(&[("KONSOLE_DBUS_SERVICE", "org.evil"), ("KONSOLE_DBUS_SESSION", "/Sessions/3"), ("KONSOLE_DBUS_WINDOW", "/Windows/1")])), None);
    }

    #[test]
    fn tmux_is_shown_where_you_used_it_last() {
        let t = tab(&[("TMUX", "/private/tmp/tmux-501/default,4242,0"), ("TMUX_PANE", "%12")]);
        assert_eq!(t.tmux(), Some(("/private/tmp/tmux-501/default", "%12")));
        assert_eq!(tab(&[("TMUX", "/tmp/x,1,0"), ("TMUX_PANE", "%12;kill")]).tmux(), None);
        let list = "100 11 /dev/ttys001 work\n300 12 /dev/ttys002 play\n200 13 /dev/ttys003 work\n";
        assert_eq!(client(list, "work").map(|c| c.pid), Some(13), "the one showing it, used last");
        assert_eq!(client(list, "other").map(|c| c.pid), Some(12), "none shows it: the one used last, to switch");
        assert_eq!(client("", "work"), None, "nothing shows tmux");
        assert_eq!(client("1 2 /dev/tty\" x work", "work"), None);
    }

    /// Two real tmux windows, when tmux is here (the Mac and Linux checks): the chat's one comes forward.
    #[cfg(unix)]
    #[test]
    fn a_real_tmux_turns_to_the_chats_window() {
        let socket = std::env::temp_dir().join(format!("moonlet-tmux-{}", std::process::id()));
        let tmux = |words: &[&str]| run(&[say(&["tmux", "-S", &socket.to_string_lossy()]), say(words)].concat(), &[]);
        if tmux(&["-f", "/dev/null", "new-session", "-d", "-s", "work", "-n", "one", "sleep 60"]).is_none() {
            return; // no tmux here
        }
        let pane = tmux(&["list-panes", "-t", "work:one", "-F", "#{pane_id}"]).unwrap().trim().to_owned();
        tmux(&["new-window", "-t", "work", "-n", "two", "sleep 60"]);
        let active = || tmux(&["display-message", "-p", "-t", "work", "#{window_name}"]).unwrap().trim().to_owned();
        assert_eq!(active(), "two");
        let t = tab(&[("TMUX", &format!("{},1,0", socket.to_string_lossy())), ("TMUX_PANE", &pane)]);
        // Shown in a terminal of its own: `script` gives it a device.
        let mut shown = Command::new("script");
        if cfg!(target_os = "macos") {
            shown.args(["-q", "/dev/null"]).arg(found("tmux")).args(["-S", &socket.to_string_lossy(), "attach", "-t", "work"]);
        } else {
            shown.args(["-q", "-c", &format!("{} -S {} attach -t work", found("tmux").display(), socket.display()), "/dev/null"]);
        }
        let mut shown = shown.env("TERM", "xterm").stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().unwrap();
        let mut client = None;
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(100));
            client = tmux_client(&t);
            if client.is_some() {
                break;
            }
        }
        let now = active();
        let _ = shown.kill();
        let _ = shown.wait();
        tmux(&["kill-server"]);
        let _ = std::fs::remove_file(&socket);
        assert!(client.is_some_and(|c| c.session == "work" && is_device(&c.tty)));
        assert_eq!(now, "one");
    }
}
