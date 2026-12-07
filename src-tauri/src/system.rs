//! Small things Moonlet asks of the operating system.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

/// Don't flash a console window when running a command (Windows).
pub fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Run a command and return its standard output, giving up after `limit`. Its input is empty: an app
/// without a console has no usable input to pass on, and launchers like Codex's npm shim fail on that.
pub fn output_within(mut cmd: Command, limit: Duration) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let start = Instant::now();
    loop {
        if child.try_wait().ok()?.is_some() {
            let mut out = Vec::new();
            child.stdout.take()?.read_to_end(&mut out).ok()?;
            return Some(out);
        }
        if start.elapsed() > limit {
            let _ = child.kill();
            return None;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// True while a full-screen app, a game or a presentation is in front: cards stay quiet.
pub fn busy() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::{
            QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState,
        };
        let mut state = 0;
        // SAFETY: writes one value to `state`.
        let ok = unsafe { SHQueryUserNotificationState(&mut state) } == 0;
        ok && matches!(state, QUNS_BUSY | QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE)
    }
    #[cfg(target_os = "linux")]
    {
        crate::linux::full_screen()
    }
    #[cfg(target_os = "macos")]
    {
        mac_full_screen()
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    false
}

/// The app in front has a window over a whole screen, menu bar included: full screen, a presentation or a game. A
/// window only made as big as it goes stops at the menu bar. Asked of the window server, which needs no permission.
#[cfg(target_os = "macos")]
fn mac_full_screen() -> bool {
    use objc2_app_kit::NSWorkspace;
    use objc2_core_foundation::{CFArray, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGRect};
    use objc2_core_graphics::{
        CGDisplayBounds, CGError, CGGetActiveDisplayList, CGRectMakeWithDictionaryRepresentation, CGWindowListCopyWindowInfo,
        CGWindowListOption, kCGNullWindowID, kCGWindowBounds, kCGWindowLayer, kCGWindowOwnerPID,
    };
    let Some(front) = NSWorkspace::sharedWorkspace().frontmostApplication() else { return false };
    let pid = i64::from(front.processIdentifier());
    if pid <= 0 || pid == i64::from(std::process::id()) {
        return false;
    }
    let mut ids = [0u32; 16];
    let mut count = 0u32;
    // SAFETY: room for 16 screens, and where to write how many there are.
    if unsafe { CGGetActiveDisplayList(16, ids.as_mut_ptr(), &mut count) } != CGError::Success {
        return false;
    }
    let screens: Vec<CGRect> = ids[..(count as usize).min(16)].iter().map(|&id| CGDisplayBounds(id)).collect();
    let Some(list) = CGWindowListCopyWindowInfo(CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements, kCGNullWindowID) else {
        return false;
    };
    // SAFETY: the window server's list is of dictionaries keyed by strings.
    let windows: CFRetained<CFArray<CFDictionary<CFString, CFType>>> = unsafe { CFRetained::cast_unchecked(list) };
    let number = |w: &CFDictionary<CFString, CFType>, key: &CFString| w.get(key).and_then(|v| v.downcast::<CFNumber>().ok()).and_then(|n| n.as_i64());
    let covers = |a: CGRect, b: CGRect| {
        (a.origin.x - b.origin.x).abs() < 1.0 && (a.origin.y - b.origin.y).abs() < 1.0 && (a.size.width - b.size.width).abs() < 1.0 && (a.size.height - b.size.height).abs() < 1.0
    };
    // SAFETY: the window server's own keys, which live as long as the program.
    let (owner, layer, bounds) = unsafe { (kCGWindowOwnerPID, kCGWindowLayer, kCGWindowBounds) };
    windows.iter().any(|w| {
        if number(&w, owner) != Some(pid) || number(&w, layer) != Some(0) {
            return false;
        }
        let Some(dict) = w.get(bounds).and_then(|v| v.downcast::<CFDictionary>().ok()) else { return false };
        let mut rect = CGRect::default();
        // SAFETY: a window's bounds dictionary, read into a rect on the stack.
        let read = unsafe { CGRectMakeWithDictionaryRepresentation(Some(&*dict), &mut rect) };
        read && screens.iter().any(|&s| covers(s, rect))
    })
}

/// How long since the last keyboard or mouse input, when the system says (ms). Moonlet's own cards wait
/// while you're away and pick the moment you come back.
pub fn idle_ms() -> Option<u64> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: fills the one struct we pass, sized as the API expects.
        if unsafe { GetLastInputInfo(&mut info) } == 0 {
            return None;
        }
        // Both count milliseconds since boot and wrap every 49.7 days; the wrapping difference stays right.
        // SAFETY: plain Win32 call with no arguments.
        Some(u64::from(unsafe { GetTickCount() }.wrapping_sub(info.dwTime)))
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("ioreg");
        cmd.args(["-c", "IOHIDSystem", "-d", "4"]);
        let out = output_within(cmd, Duration::from_secs(1))?;
        hid_idle_ms(&String::from_utf8_lossy(&out))
    }
    #[cfg(target_os = "linux")]
    {
        crate::linux::idle_ms()
    }
}

/// The idle time in `ioreg -c IOHIDSystem` output (macOS): its `"HIDIdleTime" = <nanoseconds>` line, in ms.
/// Plain text in, so it's tested on every system.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn hid_idle_ms(ioreg: &str) -> Option<u64> {
    let line = ioreg.lines().find(|l| l.contains("\"HIDIdleTime\""))?;
    let ns: u64 = line.rsplit('=').next()?.trim().parse().ok()?;
    Some(ns / 1_000_000)
}

/// Open a folder in the file browser, or in VS Code when `in_editor` and it's installed (a session's project).
pub fn open_folder(dir: &Path, in_editor: bool) -> Result<(), String> {
    launch(dir, if in_editor { vscode() } else { None })
}

/// Open a chat's link in the app it runs in, when that's known (a Mac app's bundle): with the Codex app and ChatGPT
/// both installed, a codex:// link would otherwise open in whichever macOS picks.
pub fn open_link_in(link: &str, app: Option<&str>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if let Some(app) = app {
        return Command::new("open").args(["-a", app, link]).spawn().map(drop).map_err(|e| format!("Couldn't open the chat: {e}"));
    }
    let _ = app;
    open_link(link)
}

/// Open a link in the app it belongs to.
pub fn open_link(link: &str) -> Result<(), String> {
    // Straight to the app it belongs to; starting a whole explorer.exe for it takes a moment you'd see.
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (open, target) = (wide("open"), wide(link));
        // SAFETY: both strings end in a zero and outlive the call.
        if unsafe { ShellExecuteW(std::ptr::null_mut(), open.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) } as usize > 32 {
            return Ok(());
        }
    }
    let opener = if cfg!(windows) { "explorer.exe" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    Command::new(opener).arg(link).spawn().map(drop).map_err(|e| format!("Couldn't open the chat: {e}"))
}

/// Open a session's folder when its window is gone. An editor only when that's where it ran (VS Code, or Cursor, which
/// is also the Cursor agent's own app); anything else opens in the file browser. Never an editor on a guess.
pub fn open_in_editor(dir: &Path, agent: &str, ran_in: Option<&str>) -> Result<(), String> {
    let editor = match editor_for(agent, ran_in) {
        Some(Editor::Cursor) => cursor().or_else(vscode),
        Some(Editor::VsCode) => vscode().or_else(cursor),
        None => None,
    };
    launch(dir, editor)
}

#[derive(Debug, PartialEq)]
enum Editor {
    Cursor,
    VsCode,
}

fn editor_for(agent: &str, ran_in: Option<&str>) -> Option<Editor> {
    match ran_in {
        // Cursor is Grok Build since 30 November 2026: its Mac app is named so, its program on Windows is still cursor.exe.
        Some(exe) if exe.starts_with("cursor") || exe.starts_with("grok build") => Some(Editor::Cursor),
        Some("code.exe" | "code" | "code - insiders.exe" | "visual studio code") => Some(Editor::VsCode),
        None if agent == "cursor" => Some(Editor::Cursor),
        _ => None,
    }
}

fn launch(dir: &Path, editor: Option<PathBuf>) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("{} isn't a folder", dir.display()));
    }
    let mut cmd = match &editor {
        Some(code) => Command::new(code),
        None if cfg!(windows) => Command::new("explorer"),
        None if cfg!(target_os = "macos") => Command::new("open"),
        None => Command::new("xdg-open"),
    };
    cmd.arg(dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn vscode() -> Option<PathBuf> {
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        let local = dirs::data_local_dir().unwrap_or_default();
        vec![local.join(r"Programs\Microsoft VS Code\Code.exe"), PathBuf::from(r"C:\Program Files\Microsoft VS Code\Code.exe")]
    } else if cfg!(target_os = "macos") {
        vec![PathBuf::from("/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code")]
    } else {
        vec![PathBuf::from("/usr/bin/code"), PathBuf::from("/snap/bin/code")]
    };
    candidates.into_iter().find(|p| p.is_file())
}

fn cursor() -> Option<PathBuf> {
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        vec![dirs::data_local_dir().unwrap_or_default().join(r"Programs\cursor\Cursor.exe")]
    } else if cfg!(target_os = "macos") {
        // Grok Build's app still has Cursor's command inside it.
        let apps = [PathBuf::from("/Applications"), crate::paths::home().join("Applications")];
        apps.iter().flat_map(|a| ["Grok Build.app", "Cursor.app"].map(|n| a.join(n).join("Contents/Resources/app/bin/cursor"))).collect()
    } else {
        vec![PathBuf::from("/usr/bin/cursor"), PathBuf::from("/opt/Cursor/cursor")]
    };
    candidates.into_iter().find(|p| p.is_file())
}

/// Command-line use (`moonlet status`): release builds have no console of their own,
/// so print to the terminal that started us. Output already going to a file or a pipe
/// (`moonlet host > out.txt`) stays there: attaching would send it to the console instead.
pub fn attach_console() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE};
        // SAFETY: plain Win32 calls; failing just means there's no parent console.
        unsafe {
            let out = GetStdHandle(STD_OUTPUT_HANDLE);
            if out.is_null() || out == INVALID_HANDLE_VALUE {
                AttachConsole(ATTACH_PARENT_PROCESS);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_editor_opens_only_for_a_chat_that_ran_in_it() {
        assert_eq!(editor_for("claude", Some("code.exe")), Some(Editor::VsCode));
        assert_eq!(editor_for("claude", Some("visual studio code")), Some(Editor::VsCode));
        assert_eq!(editor_for("cursor", Some("cursor.exe")), Some(Editor::Cursor));
        assert_eq!(editor_for("claude", Some("grok build")), Some(Editor::Cursor), "Cursor's Mac app is Grok Build now");
        assert_eq!(editor_for("cursor", None), Some(Editor::Cursor), "Cursor's agent lives there");
        for agent in ["claude", "codex"] {
            for ran_in in [None, Some("windowsterminal.exe"), Some("cmd.exe"), Some("pwsh.exe"), Some("claude.exe"), Some("chatgpt.exe"), Some("codex.exe"), Some("")] {
                assert_eq!(editor_for(agent, ran_in), None, "{agent} in {ran_in:?}");
            }
        }
    }

    #[test]
    fn reads_macos_idle_time_from_ioreg() {
        // Trimmed from real `ioreg -c IOHIDSystem -d 4` output: the idle time is in nanoseconds.
        let out = r#"+-o Root  <class IORegistryEntry, id 0x100000100, retain 26>
  +-o IOResources  <class IOResources, id 0x100000103>
    +-o IOHIDSystem  <class IOHIDSystem, id 0x1000004d5, registered, matched, active, busy 0>
        {
          "HIDParameters" = {"HIDClickTime"=500000000}
          "HIDIdleTime" = 372549021750
          "IOProviderClass" = "IOResources"
        }"#;
        assert_eq!(hid_idle_ms(out), Some(372_549));
        assert_eq!(hid_idle_ms("no idle line here"), None);
        assert_eq!(hid_idle_ms(r#"  "HIDIdleTime" = garbage"#), None);
    }
}
