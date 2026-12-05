//! Moonlet's two global shortcuts, which you can change in Settings > Shortcuts: one goes to your chats the way Alt+Tab
//! goes to windows, one opens the hub. Everything else is keys in the panel and the hub (src/keyboard.ts). They're kept
//! in shortcuts.json in the data folder; what's missing there (or unreadable) is the default.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

use crate::paths::{data_dir, write_atomic};

/// Each action, and how Settings names it in a clash.
pub const ACTIONS: [(&str, &str); 2] = [("panel", "go to your chats"), ("hub", "open the hub")];

/// The default keys for an action, best first: the next is for when another app has the one before. The hub's is
/// beside the one for chats, and no app's menu letter; on a Mac, Option with a letter types.
fn choices(action: &str) -> Vec<&'static str> {
    if action == "panel" {
        // GNOME keeps Alt and the key above Tab for its own windows.
        return if cfg!(target_os = "linux") { vec![chats_key(), "alt+KeyQ"] } else { vec![chats_key()] };
    }
    let hub: &[&str] = if cfg!(target_os = "macos") { &["ctrl+alt+KeyH"] } else { &["alt+KeyQ", "ctrl+alt+KeyH"] };
    hub.iter().copied().filter(|k| !same(k, chats_key())).collect()
}

/// Alt and the key above Tab, beside the one you already use for windows. On a keyboard where Windows names that key
/// otherwise (a UK or German one), another key right there: the shortcut would land on a different key of it.
fn chats_key() -> &'static str {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MAPVK_VSC_TO_VK_EX, MapVirtualKeyW, VK_OEM_3};
        // SAFETY: reads what the current keyboard calls a key.
        if unsafe { MapVirtualKeyW(0x29, MAPVK_VSC_TO_VK_EX) } != u32::from(VK_OEM_3) {
            return "alt+KeyQ";
        }
    }
    "alt+Backquote"
}

#[derive(Default)]
pub struct Shortcuts(Mutex<Bindings>);

#[derive(Default)]
struct Bindings {
    keys: BTreeMap<String, String>,
    /// Actions whose keys another app holds.
    taken: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    action: &'static str,
    keys: String,
    default_keys: &'static str,
    /// Another app holds these keys, so they do nothing in Moonlet.
    taken: bool,
}

fn file() -> PathBuf {
    data_dir().join("shortcuts.json")
}

fn parse(keys: &str) -> Option<Shortcut> {
    keys.parse::<Shortcut>().ok()
}

fn same(a: &str, b: &str) -> bool {
    parse(a).is_some_and(|a| parse(b).is_some_and(|b| a.id() == b.id()))
}

/// The bindings you chose yourself, those that still parse. A file from before 3 December 2026 (it has an "approve")
/// also holds that time's defaults, which aren't your choice.
fn chosen(saved: BTreeMap<String, String>) -> BTreeMap<String, String> {
    let old = saved.contains_key("approve");
    let was = |action: &str, keys: &str| old && ((action == "panel" && same(keys, "ctrl+alt+m")) || (action == "hub" && same(keys, "ctrl+alt+h")));
    saved.into_iter().filter(|(a, k)| ACTIONS.iter().any(|(x, _)| x == a) && parse(k).is_some() && !was(a, k)).collect()
}

fn saved() -> BTreeMap<String, String> {
    chosen(std::fs::read(file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default())
}

/// Register every binding at startup: yours, or the first default no other app holds. One that can't be had is noted
/// for Settings.
pub fn register_all(app: &AppHandle) {
    let (mut keys, mut taken) = (BTreeMap::new(), Vec::new());
    let mine = saved();
    for (action, _) in ACTIONS {
        let tries: Vec<String> = mine.get(action).map_or_else(|| choices(action).into_iter().map(str::to_owned).collect(), |k| vec![k.clone()]);
        let got = tries.iter().find(|k| app.global_shortcut().register(k.as_str()).is_ok());
        if got.is_none() {
            taken.push(action.to_owned());
        }
        if let Some(k) = got.or(tries.first()) {
            keys.insert(action.to_owned(), k.clone());
        }
    }
    if !taken.is_empty() {
        log::warn!("shortcuts held by another app: {taken:?}");
    }
    *app.state::<Shortcuts>().0.lock().unwrap() = Bindings { keys, taken };
}

/// Which action a pressed shortcut is bound to.
pub fn action_for(app: &AppHandle, pressed: &Shortcut) -> Option<String> {
    let state = app.state::<Shortcuts>();
    let b = state.0.lock().unwrap();
    b.keys.iter().find(|(_, k)| parse(k).is_some_and(|s| s.id() == pressed.id())).map(|(a, _)| a.clone())
}

pub fn list(app: &AppHandle) -> Vec<Binding> {
    let state = app.state::<Shortcuts>();
    let b = state.0.lock().unwrap();
    ACTIONS
        .iter()
        .map(|(action, _)| Binding {
            action,
            keys: b.keys.get(*action).cloned().unwrap_or_else(|| choices(action)[0].to_owned()),
            default_keys: choices(action)[0],
            taken: b.taken.iter().any(|t| t == action),
        })
        .collect()
}

/// Bind `action` to `keys`. They need Ctrl, Alt or the Windows/Command key (Shift alone would catch typing), can't
/// be another action's, and must be free: if another app holds them, the old keys stay.
pub fn set(app: &AppHandle, action: &str, keys: &str) -> Result<Vec<Binding>, String> {
    let (action, _) = ACTIONS.iter().find(|(a, _)| *a == action).ok_or("unknown action")?;
    let new = parse(keys).ok_or("Moonlet can't use those keys")?;
    if !new.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
        return Err("Add Ctrl, Alt or the Windows key, so typing never sets it off".into());
    }
    {
        let state = app.state::<Shortcuts>();
        let mut b = state.0.lock().unwrap();
        if let Some((other, _)) = b.keys.iter().find(|(a, k)| a.as_str() != *action && parse(k).is_some_and(|s| s.id() == new.id())) {
            let label = ACTIONS.iter().find(|(a, _)| a == other).map_or("", |(_, l)| *l);
            return Err(format!("Already used to {label}"));
        }
        let old = b.keys.get(*action).cloned().unwrap_or_default();
        let _ = app.global_shortcut().unregister(old.as_str());
        if app.global_shortcut().register(new).is_err() {
            let _ = app.global_shortcut().register(old.as_str());
            return Err("Another app already uses these keys".into());
        }
        b.keys.insert((*action).to_owned(), keys.to_owned());
        b.taken.retain(|t| t != action);
        // Only what you chose: a default can still move to its next choice.
        let mut mine = saved();
        mine.insert((*action).to_owned(), keys.to_owned());
        let bytes = serde_json::to_vec_pretty(&mine).map_err(|e| e.to_string())?;
        write_atomic(&file(), &bytes).map_err(|e| format!("Couldn't save the shortcut: {e}"))?;
    }
    Ok(list(app))
}

/// The keys that make it a shortcut (Alt, Ctrl) are all down right now.
fn held(mods: Modifiers) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT};
        // SAFETY: reads whether a key is down.
        let down = |keys: &[u16]| keys.iter().any(|k| unsafe { GetAsyncKeyState(i32::from(*k)) } < 0);
        [(Modifiers::ALT, &[VK_MENU][..]), (Modifiers::CONTROL, &[VK_CONTROL]), (Modifiers::SHIFT, &[VK_SHIFT]), (Modifiers::SUPER, &[VK_LWIN, VK_RWIN])]
            .iter()
            .all(|(m, keys)| !mods.contains(*m) || down(keys))
    }
    #[cfg(target_os = "macos")]
    {
        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGEventSourceFlagsState(state: i32) -> u64;
        }
        // SAFETY: reads which modifier keys are down.
        let flags = unsafe { CGEventSourceFlagsState(0) };
        [(Modifiers::ALT, 0x0008_0000), (Modifiers::CONTROL, 0x0004_0000), (Modifiers::SHIFT, 0x0002_0000), (Modifiers::SUPER, 0x0010_0000)]
            .iter()
            .all(|(m, bit)| !mods.contains(*m) || flags & bit != 0)
    }
    #[cfg(target_os = "linux")]
    {
        crate::linux::held(mods.contains(Modifiers::ALT), mods.contains(Modifiers::CONTROL), mods.contains(Modifiers::SHIFT), mods.contains(Modifiers::SUPER))
    }
}

/// Tell the panel when you let go of the shortcut's Alt: that opens the chat you moved to. Looks only until then.
pub fn until_released(app: &AppHandle, shortcut: &Shortcut) {
    static WATCHING: AtomicBool = AtomicBool::new(false);
    if WATCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let (app, mods) = (app.clone(), shortcut.mods);
    std::thread::spawn(move || {
        let start = Instant::now();
        while held(mods) && start.elapsed() < Duration::from_secs(60) {
            std::thread::sleep(Duration::from_millis(12));
        }
        WATCHING.store(false, Ordering::SeqCst);
        let _ = app.emit_to("main", "moonlet:key-up", ());
    });
}

/// While Settings records new keys, Moonlet's own shortcuts are off, so pressing one types it instead of firing it.
pub fn pause(app: &AppHandle, paused: bool) {
    let state = app.state::<Shortcuts>();
    let b = state.0.lock().unwrap();
    for (action, keys) in &b.keys {
        if b.taken.iter().any(|t| t == action) {
            continue;
        }
        let _ = if paused { app.global_shortcut().unregister(keys.as_str()) } else { app.global_shortcut().register(keys.as_str()) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_and_recorded_keys_parse() {
        for keys in ["alt+Backquote", "alt+KeyQ", "ctrl+alt+KeyH"].into_iter().chain(ACTIONS.iter().flat_map(|(a, _)| choices(a))) {
            assert!(parse(keys).is_some(), "{keys}");
        }
        assert!(choices("hub").iter().all(|k| !same(k, chats_key())), "never the same keys for both");
        // What Settings records: lower-case modifiers and the key's code.
        for keys in ["ctrl+alt+KeyK", "ctrl+shift+Digit5", "alt+super+F7", "ctrl+alt+ArrowUp", "ctrl+Space"] {
            assert!(parse(keys).is_some(), "{keys}");
        }
        assert_eq!(parse("ctrl+alt+KeyM").map(|s| s.id()), parse("ctrl+alt+m").map(|s| s.id()), "the same keys, spelled two ways");
        let file = |pairs: &[(&str, &str)]| chosen(pairs.iter().map(|(a, k)| ((*a).to_owned(), (*k).to_owned())).collect());
        assert!(file(&[("panel", "ctrl+alt+m"), ("hub", "ctrl+alt+h"), ("orb", "ctrl+alt+o"), ("approve", "ctrl+alt+enter")]).is_empty(), "the old defaults aren't a choice");
        assert_eq!(file(&[("panel", "ctrl+alt+k"), ("approve", "ctrl+alt+enter")]).len(), 1, "one of your own is kept");
        assert_eq!(file(&[("hub", "ctrl+alt+h")]).len(), 1, "chosen since then");
    }
}
