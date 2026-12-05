//! What Moonlet asks a Linux desktop. It runs as an X11 program everywhere (through XWayland on Wayland), so the windows
//! it can see and bring forward are X11's: on Wayland the others are out of any program's reach. Where the desktop says
//! nothing, Moonlet takes you to be there and leaves windows alone.

use gtk::gio;
use gtk::prelude::*;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::WebviewWindow;
use x11rb::connection::Connection;
use x11rb::protocol::screensaver::ConnectionExt as _;
use x11rb::protocol::xproto::{AtomEnum, ClientMessageEvent, ConnectionExt as _, EventMask, KeyButMask, Window};
use x11rb::rust_connection::RustConnection;

/// Before anything is drawn. Wayland lets no program place its own window, and the orb sits where you put it: so it runs
/// through XWayland, which every Wayland desktop has. WebKit hands its frames over in plain memory: some graphics drivers
/// show its window blank otherwise, and drawing without the graphics card at all leaves the last frame behind the next.
pub fn prepare() {
    for (key, value) in [("GDK_BACKEND", "x11"), ("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1")] {
        if std::env::var_os(key).is_none() {
            // SAFETY: called first thing in `main`, while this is the only thread.
            unsafe { std::env::set_var(key, value) };
        }
    }
}

/// Only these areas of the window catch clicks (logical px); the rest go to what's behind it. Told to the desktop once,
/// since a program isn't told where the pointer is while it's over someone else's window.
pub fn clickable(window: &WebviewWindow, rects: &[[f64; 4]]) {
    let areas: Vec<[i32; 4]> = rects.iter().map(|r| area(*r)).collect();
    let w = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(gtk) = w.gtk_window() else { return };
        // Nothing to click: a single point, in the window's empty corner.
        let areas = if areas.is_empty() { vec![[0, 0, 1, 1]] } else { areas };
        let region = gtk::cairo::Region::create();
        for [x, y, width, height] in areas {
            let _ = region.union_rectangle(&gtk::cairo::RectangleInt::new(x, y, width, height));
        }
        gtk.input_shape_combine_region(Some(&region));
    });
}

/// The whole pixels an area touches.
fn area([x, y, width, height]: [f64; 4]) -> [i32; 4] {
    let (left, top) = (x.floor(), y.floor());
    [left as i32, top as i32, ((x + width).ceil() - left).max(1.0) as i32, ((y + height).ceil() - top).max(1.0) as i32]
}

struct Screen {
    x: RustConnection,
    root: Window,
}

impl Screen {
    fn open() -> Option<Screen> {
        let (x, n) = x11rb::connect(None).ok()?;
        let root = x.setup().roots.get(n)?.root;
        Some(Screen { x, root })
    }

    fn atom(&self, name: &str) -> Option<u32> {
        let atom = self.x.intern_atom(true, name.as_bytes()).ok()?.reply().ok()?.atom;
        (atom != 0).then_some(atom)
    }

    fn property(&self, window: Window, name: &str) -> Option<x11rb::protocol::xproto::GetPropertyReply> {
        self.x.get_property(false, window, self.atom(name)?, AtomEnum::ANY, 0, 4096).ok()?.reply().ok()
    }

    fn numbers(&self, window: Window, name: &str) -> Vec<u32> {
        self.property(window, name).and_then(|p| p.value32().map(Iterator::collect)).unwrap_or_default()
    }

    fn title(&self, window: Window) -> String {
        ["_NET_WM_NAME", "WM_NAME"].iter().filter_map(|n| self.property(window, n)).map(|p| String::from_utf8_lossy(&p.value).into_owned()).find(|t| !t.is_empty()).unwrap_or_default()
    }

    fn pid(&self, window: Window) -> u32 {
        self.numbers(window, "_NET_WM_PID").first().copied().unwrap_or(0)
    }

    fn active(&self) -> Option<Window> {
        self.numbers(self.root, "_NET_ACTIVE_WINDOW").first().copied().filter(|w| *w != 0)
    }
}

pub struct Shown {
    pub handle: u64,
    pub pid: u32,
    pub title: String,
}

/// The windows on screen, front to back.
pub fn shown() -> Vec<Shown> {
    let Some(s) = Screen::open() else { return Vec::new() };
    let mut windows = s.numbers(s.root, "_NET_CLIENT_LIST_STACKING");
    if windows.is_empty() {
        windows = s.numbers(s.root, "_NET_CLIENT_LIST");
    }
    windows.into_iter().rev().map(|w| Shown { handle: w.into(), pid: s.pid(w), title: s.title(w) }).collect()
}

/// The window in front, unless it's one of Moonlet's own.
pub fn front() -> Option<u64> {
    let s = Screen::open()?;
    s.active().filter(|w| s.pid(*w) != std::process::id()).map(Into::into)
}

/// The desktop's own number for one of Moonlet's windows.
pub fn own(window: &WebviewWindow) -> Option<u64> {
    match window.window_handle().ok()?.as_raw() {
        RawWindowHandle::Xlib(h) => Some(h.window),
        _ => None,
    }
}

/// Bring a window forward, as a taskbar does: with nothing else to install.
pub fn bring_forward(window: u64) -> bool {
    let (Some(s), Ok(window)) = (Screen::open(), u32::try_from(window)) else { return false };
    let Some(active) = s.atom("_NET_ACTIVE_WINDOW") else { return false };
    // 2: asked by a taskbar, for you.
    let ask = ClientMessageEvent::new(32, window, active, [2, 0, 0, 0, 0]);
    let sent = s.x.send_event(false, s.root, EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY, ask).is_ok();
    // An answer to anything after it means it arrived.
    sent && s.x.get_input_focus().is_ok_and(|c| c.reply().is_ok())
}

/// A full-screen window is in front.
pub fn full_screen() -> bool {
    let look = || {
        let s = Screen::open()?;
        let full = s.atom("_NET_WM_STATE_FULLSCREEN")?;
        Some(s.numbers(s.active()?, "_NET_WM_STATE").contains(&full))
    };
    look().unwrap_or(false)
}

/// The pointer, for as long as you drag with it.
pub struct Pointer(Screen);

impl Pointer {
    pub fn new() -> Option<Pointer> {
        Screen::open().map(Pointer)
    }

    /// Where it is on the screen (physical px), and whether its left button is down.
    pub fn now(&self) -> Option<(i32, i32, bool)> {
        let p = self.0.x.query_pointer(self.0.root).ok()?.reply().ok()?;
        Some((p.root_x.into(), p.root_y.into(), has(p.mask, KeyButMask::BUTTON1)))
    }
}

fn has(mask: KeyButMask, key: KeyButMask) -> bool {
    u16::from(mask) & u16::from(key) != 0
}

/// These keys are all down right now (either one of each).
pub fn held(alt: bool, ctrl: bool, shift: bool, meta: bool) -> bool {
    let look = || {
        let s = Screen::open()?;
        let mask = s.x.query_pointer(s.root).ok()?.reply().ok()?.mask;
        let keys = [(alt, KeyButMask::MOD1), (ctrl, KeyButMask::CONTROL), (shift, KeyButMask::SHIFT), (meta, KeyButMask::MOD4)];
        Some(keys.into_iter().all(|(want, key)| !want || has(mask, key)))
    };
    look().unwrap_or(false)
}

/// Milliseconds since the last key or mouse. X11 doesn't see what you do in Wayland's own windows, so there GNOME is
/// asked; another Wayland desktop says nothing.
pub fn idle_ms() -> Option<u64> {
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        return gnome_idle_ms();
    }
    let s = Screen::open()?;
    Some(s.x.screensaver_query_info(s.root).ok()?.reply().ok()?.ms_since_user_input.into())
}

fn gnome_idle_ms() -> Option<u64> {
    let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).ok()?;
    let name = "org.gnome.Mutter.IdleMonitor";
    let answer = bus.call_sync(Some(name), "/org/gnome/Mutter/IdleMonitor/Core", name, "GetIdletime", None, None, gio::DBusCallFlags::NO_AUTO_START, 500, gio::Cancellable::NONE).ok()?;
    answer.child_value(0).get::<u64>()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_area_covers_every_pixel_it_touches() {
        assert_eq!(area([10.0, 20.0, 30.0, 40.0]), [10, 20, 30, 40]);
        assert_eq!(area([10.4, 20.6, 30.0, 40.0]), [10, 20, 31, 41]);
        assert_eq!(area([5.0, 5.0, 0.0, 0.0]), [5, 5, 1, 1]);
    }
}
