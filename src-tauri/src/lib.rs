mod agents;
mod ask;
mod chatlog;
mod codex_follow;
mod cursor;
mod grok;
mod helper_logs;
mod helpers;
mod host;
mod hook;
mod ipc;
mod lean;
mod login_env;
mod limits_check;
mod naming;
mod paths;
mod prices;
mod quiet;
mod sessions;
mod shortcuts;
mod stats;
mod system;
#[cfg(target_os = "linux")]
mod linux;
mod tabs;
mod tasks;
mod update;
mod usage;
mod wrapped;

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};
use tauri_plugin_global_shortcut::ShortcutState;

use agents::Agent;
use sessions::Core;

/// Settings > The orb > Always in front.
static ON_TOP: AtomicBool = AtomicBool::new(true);
/// The orb is on screen (not hidden from its menu or the tray), so a request can be answered there.
pub(crate) static ORB_SHOWN: AtomicBool = AtomicBool::new(true);

/// Command-line use, handled before the app starts:
/// `moonlet hook <agent>` and `moonlet statusline` are what the agents run;
/// `moonlet connect|disconnect <agent> [--project DIR]`, `moonlet status` and `moonlet host` are for people and tests;
/// `moonlet chats` and `moonlet hub` do what the shortcuts do.
/// Returns the exit code, or `None` to start the app.
pub fn cli(args: &[String]) -> Option<i32> {
    match args.get(1).map(String::as_str)? {
        "hook" => {
            hook::restore_environment();
            hook::run_hook(args.get(2).map_or("", String::as_str));
            Some(0)
        }
        "statusline" => {
            hook::restore_environment();
            hook::run_statusline();
            Some(0)
        }
        // Where Moonlet thinks a session started from here runs (troubleshooting the jump to a session's window).
        "host" => {
            let here = std::env::current_dir().ok();
            let project = here.as_deref().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let found = host::detect(&project);
            system::attach_console();
            println!("{}", serde_json::to_string(&found).unwrap_or_default());
            // `--focus`: three seconds to switch away, then bring that window back (as a click on the session does).
            if let (Some(h), Some("--focus")) = (&found, args.get(2).map(String::as_str)) {
                std::thread::sleep(std::time::Duration::from_secs(3));
                let found = host::focus(h, &project) || host::find_again(h).is_some_and(|h| host::focus(&h, &project));
                println!("focused: {found}");
                // Its tab is turned to beside it.
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
            Some(0)
        }
        // What the shortcuts do, for a key of your own choosing in your desktop's settings (Wayland keeps shortcuts to
        // itself).
        "chats" | "hub" => Some(hook::press(if args[1] == "chats" { "panel" } else { "hub" })),
        "connect" | "disconnect" | "status" => {
            system::attach_console();
            Some(admin(args))
        }
        // Your year, as the hub's Wrapped gets it (checking its numbers); how long reading the logs took goes to stderr.
        "wrapped" => {
            system::attach_console();
            let (year, to) = wrapped::which_year(chrono::Local::now().date_naive());
            let started = Instant::now();
            let logs = wrapped::read_logs(&wrapped::Roots::here(), year);
            eprintln!("logs read in {:?}", started.elapsed());
            let prices = prices::Prices::load();
            let (days, _) = stats::Store::load().summaries(&prices, None);
            println!("{}", serde_json::to_string(&wrapped::build(&logs, &days, &prices, &to)).unwrap_or_default());
            Some(0)
        }
        _ => None,
    }
}

fn admin(args: &[String]) -> i32 {
    if args[1] == "status" {
        for agent in Agent::ALL {
            let s = agents::status(agent);
            let state = if s.connected {
                "connected"
            } else if s.partial {
                "partly connected"
            } else {
                "not connected"
            };
            let line = if s.status_line { ", status line through Moonlet" } else { "" };
            println!("{}: {state}{line} ({}), tested with {}", s.agent, s.config_path, s.tested_version);
        }
        return 0;
    }
    let Some(agent) = args.get(2).and_then(|a| Agent::parse(a)) else {
        eprintln!("usage: moonlet connect|disconnect claude|codex|cursor [--project DIR]");
        return 2;
    };
    let project = args.iter().position(|a| a == "--project").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let connecting = args[1] == "connect";
    let result = if connecting { agents::connect(agent, project.as_deref()) } else { agents::disconnect(agent, project.as_deref()) };
    match result {
        Ok(path) => {
            println!("{} {} ({})", if connecting { "Connected" } else { "Disconnected" }, agent.id(), path.display());
            if connecting && agent == Agent::Codex {
                println!("One step left: in a terminal, run codex, type /hooks and trust Moonlet's hooks. Codex skips new hooks until you do.");
            }
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// Gap between the orb and the screen edge at startup (logical px).
const EDGE: f64 = 24.0;
/// Room kept around the orb inside the window, for its shadow (logical px).
const PAD: f64 = 24.0;

/// Areas of the window that catch clicks, in logical px relative to the
/// window: [x, y, width, height]. Everywhere else, clicks pass through.
#[derive(Default)]
struct HitRects(Mutex<Vec<[f64; 4]>>);

/// Bumped by every glide, so a newer glide cancels an older one.
#[derive(Default)]
struct GlideGen(Mutex<u64>);

#[tauri::command]
fn set_hit_rects(window: WebviewWindow, state: tauri::State<HitRects>, rects: Vec<[f64; 4]>) {
    #[cfg(target_os = "linux")]
    if *state.0.lock().unwrap() != rects {
        linux::clickable(&window, &rects);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = window;
    *state.0.lock().unwrap() = rects;
}

/// Move and resize in a single step (logical px), so the orb never jumps
/// while the window changes shape.
fn apply_frame(window: &WebviewWindow, x: f64, y: f64, w: f64, h: f64) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let (px, py) = ((x * scale).round() as i32, (y * scale).round() as i32);
    let (pw, ph) = ((w * scale).round() as i32, (h * scale).round() as i32);

    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos};
        unsafe {
            SetWindowPos(hwnd.0 as _, std::ptr::null_mut(), px, py, pw, ph, SWP_NOZORDER | SWP_NOACTIVATE);
        }
        return;
    }

    let _ = window.set_size(PhysicalSize::new(pw.max(1) as u32, ph.max(1) as u32));
    let _ = window.set_position(PhysicalPosition::new(px, py));
}

#[tauri::command]
fn set_frame(window: WebviewWindow, glide: tauri::State<GlideGen>, x: f64, y: f64, w: f64, h: f64) {
    *glide.0.lock().unwrap() += 1; // cancels any glide in flight
    apply_frame(&window, x, y, w, h);
}

/// Ease the window to a new frame on a background thread: one native call per
/// frame instead of one message from the interface per frame.
#[tauri::command]
fn glide_frame(window: WebviewWindow, glide: tauri::State<GlideGen>, x: f64, y: f64, w: f64, h: f64, ms: u64) {
    let generation = {
        let mut g = glide.0.lock().unwrap();
        *g += 1;
        *g
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let Ok(start) = window.outer_position() else {
        apply_frame(&window, x, y, w, h);
        return;
    };
    let (x0, y0) = (start.x as f64 / scale, start.y as f64 / scale);
    thread::spawn(move || {
        let t0 = Instant::now();
        let total = ms.max(1) as f64;
        loop {
            if *window.state::<GlideGen>().0.lock().unwrap() != generation {
                return;
            }
            let t = (t0.elapsed().as_secs_f64() * 1000.0 / total).min(1.0);
            let e = 1.0 - (1.0 - t).powi(3);
            apply_frame(&window, x0 + (x - x0) * e, y0 + (y - y0) * e, w, h);
            if t >= 1.0 {
                return;
            }
            thread::sleep(Duration::from_millis(7));
        }
    });
}

#[cfg(windows)]
fn left_button_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    unsafe { GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000 != 0 }
}

/// How often a drag moves the window: faster than any screen draws, so the orb is never a frame behind.
const DRAG_STEP: Duration = Duration::from_millis(4);

/// Our own drag: move the window with the cursor until the button is released. `grab_x`, `grab_y`: where in the window
/// it was pressed (logical px). That point stays under the pointer: measured from where the pointer is once the loop
/// starts, the few pixels it had already moved (a drag starts past a little threshold) would leave the orb trailing.
/// Windows' built-in move loop keeps a window's top edge on screen, which forced the window to shrink while dragged;
/// resizing then flashed the old frame at the new size. Moving it ourselves keeps the window one size, always.
#[tauri::command]
async fn drag_window(window: WebviewWindow, grab_x: f64, grab_y: f64) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        *window.state::<GlideGen>().0.lock().unwrap() += 1; // stop any glide
        let Ok(scale) = window.scale_factor() else { return };
        // The grab point in physical px, as window positions are.
        let (gx, gy) = ((grab_x * scale).round() as i32, (grab_y * scale).round() as i32);
        let mut last = None;
        let mut put = |x: i32, y: i32| {
            if last != Some((x, y)) {
                last = Some((x, y));
                move_window(&window, x, y);
            }
        };
        #[cfg(windows)]
        while left_button_down() {
            if let Ok(c) = window.cursor_position() {
                put(c.x.round() as i32 - gx, c.y.round() as i32 - gy);
            }
            thread::sleep(DRAG_STEP);
        }
        #[cfg(target_os = "linux")]
        if let Some(pointer) = linux::Pointer::new() {
            while let Some((x, y, true)) = pointer.now() {
                put(x - gx, y - gy);
                thread::sleep(DRAG_STEP);
            }
        }
        // Not macOS's own window drag: asked for from here it starts late, after the press it belongs to, and then
        // returns at once. The page took that for the drop and glided the orb while macOS still moved it, and when the
        // button was already up macOS kept the orb on the pointer until the next click.
        #[cfg(target_os = "macos")]
        while mac_frame::left_button_down() {
            if let Some((x, y)) = mac_frame::cursor() {
                put((x * scale).round() as i32 - gx, (y * scale).round() as i32 - gy);
            }
            thread::sleep(DRAG_STEP);
        }
    })
    .await;
}

/// Move the window to `x`, `y` (physical px) as it is: no resize, no activation.
fn move_window(window: &WebviewWindow, x: i32, y: i32) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos};
        // SAFETY: Moonlet's own window, which lives as long as the app.
        unsafe {
            SetWindowPos(hwnd.0 as _, std::ptr::null_mut(), x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        return;
    }
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Other always-on-top windows (Wispr Flow, overlays, the taskbar) take the
/// top spot whenever they activate. Re-assert ours without stealing focus.
fn raise_to_top(window: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos,
        };
        unsafe {
            SetWindowPos(hwnd.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        }
    }
    #[cfg(not(windows))]
    let _ = window.set_always_on_top(true);
}

/// Where the cursor is from the window's top-left corner, the window's size, and its scale (physical px).
struct Pointer {
    dx: f64,
    dy: f64,
    w: f64,
    h: f64,
    scale: f64,
}

/// Asked of Windows itself: Tauri's own getters each wait on the window's thread, which would wake it 250 times a
/// second while the cursor is near.
#[cfg(windows)]
fn pointer(hwnd: isize) -> Option<Pointer> {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};
    let hwnd = hwnd as *mut std::ffi::c_void;
    let mut p = POINT { x: 0, y: 0 };
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    // SAFETY: plain queries that write into these locals, on Moonlet's own window, which lives as long as the app.
    let (ok, dpi) = unsafe { (GetCursorPos(&mut p) != 0 && GetWindowRect(hwnd, &mut r) != 0, GetDpiForWindow(hwnd)) };
    (ok && dpi > 0).then(|| Pointer { dx: f64::from(p.x - r.left), dy: f64::from(p.y - r.top), w: f64::from(r.right - r.left), h: f64::from(r.bottom - r.top), scale: f64::from(dpi) / 96.0 })
}

/// The orb window's frame (physical px) and scale on a Mac, kept current from its own events, so the cursor check
/// never waits on the window's thread.
#[cfg(target_os = "macos")]
mod mac_frame {
    use std::sync::atomic::{AtomicI32, AtomicU32, AtomicU64, Ordering::Relaxed};

    /// The orb's window (its NSWindow), and macOS's own answer for every other window: see `free`.
    static ORB: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    static NORMAL: std::sync::OnceLock<usize> = std::sync::OnceLock::new();

    type Constrain = extern "C-unwind" fn(&objc2::runtime::AnyObject, objc2::runtime::Sel, objc2_core_foundation::CGRect, *mut objc2::runtime::AnyObject) -> objc2_core_foundation::CGRect;

    extern "C-unwind" fn anywhere(this: &objc2::runtime::AnyObject, cmd: objc2::runtime::Sel, frame: objc2_core_foundation::CGRect, screen: *mut objc2::runtime::AnyObject) -> objc2_core_foundation::CGRect {
        if std::ptr::from_ref(this) as usize == ORB.load(Relaxed) {
            return frame;
        }
        match NORMAL.get() {
            // SAFETY: the implementation this method had, with the signature it has.
            Some(&imp) => unsafe { std::mem::transmute::<usize, Constrain>(imp)(this, cmd, frame, screen) },
            None => frame,
        }
    }

    /// Lets the orb's window go wherever it's put. macOS keeps a window's top below the menu bar, so the window of an
    /// orb near the middle of the screen, opening upward (most of it clear, above the orb), was pushed down with the
    /// orb in it: a dragged orb stopped following the pointer and landed short of where it was let go. The menu bar
    /// stays above it, a level higher, and keeps its clicks. Only this window: the hub and every other window get
    /// macOS's own answer. (A subclass made at run time, the usual way, makes AppKit stop at launch on macOS 26.)
    pub fn free(window: &tauri::WebviewWindow) {
        use objc2::runtime::{AnyObject, Imp};
        let Ok(ptr) = window.ns_window() else { return };
        // SAFETY: Moonlet's own NSWindow, on the main thread (setup). Its class gets one method of its own, with the
        // signature and type encoding of the one it inherits, which still answers for every other window.
        unsafe {
            let obj = &*ptr.cast::<AnyObject>();
            let class = obj.class();
            let sel = objc2::sel!(constrainFrameRect:toScreen:);
            let Some(method) = class.instance_method(sel) else { return };
            if NORMAL.set(method.implementation() as usize).is_err() {
                return;
            }
            ORB.store(ptr as usize, Relaxed);
            let types = objc2::ffi::method_getTypeEncoding(method);
            let ours = std::mem::transmute::<Constrain, Imp>(anywhere);
            let class = std::ptr::from_ref(class).cast_mut();
            if !objc2::ffi::class_addMethod(class, sel, ours, types).as_bool() {
                objc2::ffi::class_replaceMethod(class, sel, ours, types);
            }
        }
    }

    static X: AtomicI32 = AtomicI32::new(0);
    static Y: AtomicI32 = AtomicI32::new(0);
    static W: AtomicU32 = AtomicU32::new(0);
    static H: AtomicU32 = AtomicU32::new(0);
    /// The scale's bits; 0 until known.
    static SCALE: AtomicU64 = AtomicU64::new(0);

    pub fn moved(x: i32, y: i32) {
        X.store(x, Relaxed);
        Y.store(y, Relaxed);
    }

    pub fn resized(w: u32, h: u32) {
        W.store(w, Relaxed);
        H.store(h, Relaxed);
    }

    pub fn scaled(scale: f64) {
        SCALE.store(scale.to_bits(), Relaxed);
    }

    #[repr(C)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventCreate(source: *const std::ffi::c_void) -> *mut std::ffi::c_void;
        fn CGEventGetLocation(event: *mut std::ffi::c_void) -> CGPoint;
        fn CFRelease(cf: *const std::ffi::c_void);
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
    }

    /// The left button is down now, as the whole session sees it. Safe from any thread.
    pub fn left_button_down() -> bool {
        // SAFETY: a plain query. 0 is the combined session state, 0 the left button.
        unsafe { CGEventSourceButtonState(0, 0) }
    }

    /// The cursor in points from the main screen's top-left corner, the same frame of reference the window's position
    /// uses. Safe from any thread.
    pub fn cursor() -> Option<(f64, f64)> {
        // SAFETY: an event made only to read the cursor's place, released before returning.
        unsafe {
            let event = CGEventCreate(std::ptr::null());
            if event.is_null() {
                return None;
            }
            let p = CGEventGetLocation(event);
            CFRelease(event);
            Some((p.x, p.y))
        }
    }

    pub fn pointer() -> Option<super::Pointer> {
        let scale = f64::from_bits(SCALE.load(Relaxed));
        if scale <= 0.0 {
            return None;
        }
        let (cx, cy) = cursor()?;
        Some(super::Pointer {
            dx: cx * scale - f64::from(X.load(Relaxed)),
            dy: cy * scale - f64::from(Y.load(Relaxed)),
            w: f64::from(W.load(Relaxed)),
            h: f64::from(H.load(Relaxed)),
            scale,
        })
    }
}

/// Clicks pass through everywhere except over the orb, cards and panel.
/// The check runs 60 times a second while the cursor is near Moonlet and
/// slows right down when it's elsewhere. It also keeps Moonlet on top.
/// On Linux the desktop knows the areas (`linux::clickable`), so there's only the last to do.
fn watch_cursor(window: WebviewWindow) {
    #[cfg(target_os = "linux")]
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_millis(1500));
            if ON_TOP.load(Ordering::Relaxed) {
                raise_to_top(&window);
            }
        }
    });
    #[cfg(target_os = "macos")]
    {
        // Where the window is now, once; from then on its own events say when that changes.
        if let (Ok(p), Ok(s), Ok(scale)) = (window.outer_position(), window.outer_size(), window.scale_factor()) {
            mac_frame::moved(p.x, p.y);
            mac_frame::resized(s.width, s.height);
            mac_frame::scaled(scale);
        }
        window.on_window_event(|event| match event {
            tauri::WindowEvent::Moved(p) => mac_frame::moved(p.x, p.y),
            tauri::WindowEvent::Resized(s) => mac_frame::resized(s.width, s.height),
            tauri::WindowEvent::ScaleFactorChanged { scale_factor, new_inner_size, .. } => {
                mac_frame::scaled(*scale_factor);
                mac_frame::resized(new_inner_size.width, new_inner_size.height);
            }
            _ => {}
        });
    }
    #[cfg(not(target_os = "linux"))]
    thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        let mut last_raise = Instant::now();
        #[cfg(windows)]
        let hwnd = window.hwnd().map(|h| h.0 as isize).ok();
        loop {
            if ON_TOP.load(Ordering::Relaxed) && last_raise.elapsed() >= Duration::from_millis(1500) {
                raise_to_top(&window);
                last_raise = Instant::now();
            }
            #[cfg(windows)]
            let now = hwnd.and_then(pointer);
            #[cfg(target_os = "macos")]
            let now = mac_frame::pointer();
            let Some(Pointer { dx, dy, w, h, scale }) = now else {
                thread::sleep(Duration::from_millis(120));
                continue;
            };
            let margin = 40.0 * scale;
            let near = dx > -margin && dy > -margin && dx < w + margin && dy < h + margin;

            let (x, y) = (dx / scale, dy / scale);
            let over = near
                && window
                    .state::<HitRects>()
                    .0
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|r| x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]);
            if ignoring != Some(!over) {
                let _ = window.set_ignore_cursor_events(!over);
                ignoring = Some(!over);
            }
            thread::sleep(Duration::from_millis(if near { 16 } else { 120 }));
        }
    });
}

/// Bumped whenever the orb is shown or hidden, so a timed "hide for an hour"
/// doesn't bring the orb back if you already showed it yourself.
#[derive(Default)]
struct HideGen(Mutex<u64>);

/// The tray's "Show the orb" check mark, kept in sync with the orb.
struct ShowOrbItem(CheckMenuItem<Wry>);

/// The hub: a normal window, created when opened and destroyed when closed, so
/// it costs nothing while you aren't looking at it. Opening it again while it's
/// open just brings it forward (on `page`, if given).
fn show_hub(app: &AppHandle, page: Option<String>) -> tauri::Result<()> {
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.unminimize();
        hub.show()?;
        bring_forward(&hub);
        if let Some(page) = page {
            hub.emit("hub:navigate", page)?;
        }
        return Ok(());
    }
    let page = serde_json::to_string(&page.unwrap_or_else(|| "overview".into())).unwrap_or_default();
    let hub = WebviewWindowBuilder::new(app, "hub", WebviewUrl::App("hub.html".into()))
        .title("Moonlet")
        .inner_size(1180.0, 860.0)
        .min_inner_size(1000.0, 640.0)
        .decorations(false)
        .shadow(true)
        .center()
        // Shown by the page once it has drawn, so there's never a blank frame.
        .visible(false)
        .background_color(tauri::window::Color(17, 17, 19, 255))
        .initialization_script(format!("window.__MOONLET_PAGE__ = {page};"));
    // On a Mac, the system's own close, minimize and zoom buttons, over the top of the sidebar where Mac users
    // look for them; the page leaves them room and hides the buttons it draws on Windows (html.mac in hub.css).
    #[cfg(target_os = "macos")]
    let hub = hub
        .decorations(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 22.0))
        // A click while another window has the keys does what it's on, not only bring the hub forward.
        .accept_first_mouse(true);
    let hub = hub.build()?;
    // Settings pauses Moonlet's shortcuts while it records new keys; a hub closed mid-recording can't say it's done, so
    // closing it always brings them back.
    let app_for_close = app.clone();
    hub.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            shortcuts::pause(&app_for_close, false);
        }
    });
    // If the page can't show itself for any reason, never leave an invisible window behind.
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(1500));
        if !hub.is_visible().unwrap_or(true) {
            let _ = hub.show();
            bring_forward(&hub);
        }
    });
    Ok(())
}

/// Async on purpose: creating a window from a synchronous command deadlocks on Windows (wry#583).
#[tauri::command]
async fn open_hub(app: AppHandle, page: Option<String>) -> Result<(), String> {
    show_hub(&app, page).map_err(|e| e.to_string())
}

fn set_orb_visible(app: &AppHandle, visible: bool, for_minutes: Option<u64>) {
    let Some(main) = app.get_webview_window("main") else { return };
    let generation = {
        let hide = app.state::<HideGen>();
        let mut g = hide.0.lock().unwrap();
        *g += 1;
        *g
    };
    let _ = if visible { main.show() } else { main.hide() };
    ORB_SHOWN.store(visible, Ordering::Relaxed);
    // Hidden, Moonlet can't reach you: the agents' own notifications come back (and go again when it's shown).
    std::thread::spawn(quiet::refresh);
    if let Some(item) = app.try_state::<ShowOrbItem>() {
        let _ = item.0.set_checked(visible);
    }
    if let (false, Some(minutes)) = (visible, for_minutes) {
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(minutes * 60));
            if *app.state::<HideGen>().0.lock().unwrap() == generation {
                set_orb_visible(&app, true, None);
            }
        });
    }
}

/// "Hide for an hour" from the orb's menu. The orb comes back on its own (within a day at most).
#[tauri::command]
fn hide_orb(app: AppHandle, minutes: u64) {
    set_orb_visible(&app, false, Some(minutes.clamp(1, 24 * 60)));
}

/// "Only Moonlet notifies you": on (with Moonlet's cards on) or off. Returns what's silenced now, by name.
#[tauri::command]
async fn set_quiet_agents(on: bool) -> Vec<String> {
    if paths::test_dir().is_some() {
        return Default::default();
    }
    tauri::async_runtime::spawn_blocking(move || quiet::set(on)).await.unwrap_or_default()
}

/// The system's notification settings, where the desktop apps' own switches are (Moonlet can't flip those).
#[tauri::command]
fn open_notification_settings() -> Result<(), String> {
    #[cfg(windows)]
    let page = ("explorer.exe", "ms-settings:notifications");
    #[cfg(target_os = "macos")]
    let page = ("open", "x-apple.systempreferences:com.apple.Notifications-Settings.extension");
    #[cfg(target_os = "linux")]
    {
        let panels = [("gnome-control-center", "notifications"), ("systemsettings", "kcm_notifications"), ("xfce4-notifyd-config", "")];
        let opened = panels.iter().any(|(program, page)| std::process::Command::new(program).args(Some(*page).filter(|p| !p.is_empty())).spawn().is_ok());
        if opened { Ok(()) } else { Err("Your desktop's notification settings didn't open".into()) }
    }
    #[cfg(any(windows, target_os = "macos"))]
    std::process::Command::new(page.0).arg(page.1).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn quiet_agents() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(quiet::status).await.unwrap_or_default()
}

/// A web page from the hub (where a figure comes from, Moonlet on GitHub), in your browser. A link the hub follows
/// itself would open nowhere. Only https.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Moonlet opens only https links".into());
    }
    system::open_link(&url)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

// Commands that take the core's lock are async: they run off the main thread, so a busy lock
// (history being saved, a large price list merging) can never freeze the windows.

/// Sessions, limits and today's totals: what the orb and the hub show right now.
#[tauri::command]
async fn live(app: AppHandle) -> sessions::Live {
    app.state::<Core>().0.lock().unwrap().live()
}

#[derive(Serialize)]
struct History {
    days: Vec<stats::DaySummary>,
    unpriced: Vec<String>,
}

/// Daily history at today's prices; `from` (YYYY-MM-DD) limits it to recent days.
#[tauri::command]
async fn history(app: AppHandle, from: Option<String>) -> History {
    let core = app.state::<Core>();
    let inner = core.0.lock().unwrap();
    let (days, unpriced) = inner.stats.summaries(&inner.prices, from.as_deref());
    History { days, unpriced }
}

/// Your year with your agents (wrapped.rs). The first look reads the agents' logs and takes a while, so it runs on a
/// worker thread without the core's lock, which it takes only to add Moonlet's own history.
#[tauri::command]
async fn wrapped(app: AppHandle, year: Option<i32>) -> Result<wrapped::Year, String> {
    let (this, today) = wrapped::which_year(chrono::Local::now().date_naive());
    // A year that's over (History's "Your 2026" later on) counts to its last day.
    let (year, to) = match year {
        Some(y) if y < this => (y, format!("{y}-12-31")),
        _ => (this, today),
    };
    let logs = tauri::async_runtime::spawn_blocking(move || wrapped::read_logs(&wrapped::Roots::here(), year)).await.map_err(|e| e.to_string())?;
    let core = app.state::<Core>();
    let inner = core.0.lock().unwrap();
    let (days, _) = inner.stats.summaries(&inner.prices, None);
    Ok(wrapped::build(&logs, &days, &inner.prices, &to))
}

#[tauri::command]
async fn answer(app: AppHandle, id: String, request_id: u64, allow: bool) -> bool {
    sessions::answer(&app, &id, request_id, allow)
}

#[tauri::command]
async fn set_approvals(app: AppHandle, claude: bool, codex: bool) {
    app.state::<Core>().0.lock().unwrap().set_approvals(claude, codex);
}

#[tauri::command]
async fn update_prices(app: AppHandle, source: String, body: String) -> Result<usize, String> {
    let parsed = tauri::async_runtime::spawn_blocking(move || prices::parse(&source, &body).map(|p| (source, p)))
        .await
        .map_err(|e| e.to_string())??;
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    let merged = inner.prices.merge(&parsed.0, parsed.1);
    // New prices change what Cursor's last seven days are worth.
    inner.refresh_recent();
    merged
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentInfo {
    #[serde(flatten)]
    status: agents::Status,
    installed_version: Option<String>,
    /// It was already running when its hooks last changed, so it hasn't loaded them (Codex).
    needs_restart: bool,
}

#[tauri::command]
async fn agent_status() -> Vec<AgentInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        Agent::ALL
            .into_iter()
            .map(|a| AgentInfo { status: agents::status(a), installed_version: agents::installed_version(a), needs_restart: agents::needs_restart(a) })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// The agents Moonlet is connected to, for the orb's orbits. Quick: it only reads their configs.
#[tauri::command]
async fn connected_agents() -> Vec<&'static str> {
    tauri::async_runtime::spawn_blocking(|| {
        Agent::ALL
            .into_iter()
            .filter(|a| {
                let s = agents::status(*a);
                s.connected || s.partial
            })
            .map(Agent::id)
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn connect_agent(app: AppHandle, agent: String, on: bool) -> Result<agents::Status, String> {
    if paths::test_dir().is_some() {
        return Err("a test copy changes nothing".into());
    }
    let agent = Agent::parse(&agent).ok_or("unknown agent")?;
    let status = tauri::async_runtime::spawn_blocking(move || {
        if on { agents::connect(agent, None) } else { agents::disconnect(agent, None) }?;
        Ok::<_, String>(agents::status(agent))
    })
    .await
    .map_err(|e| e.to_string())??;
    // The orb redraws its orbits, and which agents Moonlet silences follows who is connected.
    let _ = app.emit("moonlet:agents", ());
    tauri::async_runtime::spawn_blocking(quiet::refresh);
    Ok(status)
}

/// You opened the panel or the hub: Codex's limits, fresh if the last look is a minute old.
#[tauri::command]
fn refresh_codex_limits(app: AppHandle) {
    limits_check::refresh_codex_soon(&app);
}

/// Claude Code's plan limits, in the background when the orb asks (limits_check.rs, src/limitsCheck.ts).
#[tauri::command]
fn check_claude_limits(app: AppHandle) {
    thread::spawn(move || limits_check::refresh_claude(&app, Duration::ZERO, true));
}

/// You opened the panel or the hub, or sent a prompt with a limit low: fresh if the last look is a minute old, and
/// only the way that's free.
#[tauri::command]
fn refresh_claude_limits(app: AppHandle) {
    thread::spawn(move || limits_check::refresh_claude(&app, Duration::from_secs(60), false));
}

/// Agents > Lean answers: each agent's switch, and how big the instruction file every session reads is.
#[tauri::command]
async fn lean_status() -> Vec<lean::Lean> {
    tauri::async_runtime::spawn_blocking(|| Agent::ALL.into_iter().map(lean::status).collect()).await.unwrap_or_default()
}

#[tauri::command]
async fn set_lean(agent: String, on: bool) -> Result<lean::Lean, String> {
    if paths::test_dir().is_some() {
        return Err("a test copy changes nothing".into());
    }
    let agent = Agent::parse(&agent).ok_or("unknown agent")?;
    tauri::async_runtime::spawn_blocking(move || {
        lean::set(agent, None, on, &stats::date_key(&chrono::Local::now()))?;
        Ok(lean::status(agent))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Agents > Test connection: run Moonlet's hook program the way an agent does, with a ping
/// on its input, and check the app heard it.
#[tauri::command]
async fn test_agent(agent: String) -> Result<(), String> {
    use std::io::Write;
    let agent = Agent::parse(&agent).ok_or("unknown agent")?;
    tauri::async_runtime::spawn_blocking(move || {
        let start = paths::now_ms();
        let mut cmd = std::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
        cmd.args(["hook", agent.id()]).stdin(std::process::Stdio::piped());
        system::no_window(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| format!("couldn't run Moonlet's hook command: {e}"))?;
        let ping = serde_json::json!({ "hook_event_name": ipc::PING, "session_id": "moonlet-test" });
        child.stdin.take().ok_or("no stdin")?.write_all(ping.to_string().as_bytes()).map_err(|e| e.to_string())?;
        child.wait().map_err(|e| e.to_string())?;
        // The hook exits as soon as it has sent; give the app's listener a moment to read it.
        for _ in 0..30 {
            if ipc::LAST_PING.load(Ordering::Relaxed) >= start {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(50));
        }
        Err("The hook command ran, but Moonlet didn't hear from it".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The orb says what it shows (ids and kinds, no words), for logs/chats.log.
#[tauri::command]
fn note_orb(line: String) {
    chatlog::write(&format!("orb {}", chatlog::orb(&line)));
}

#[tauri::command]
fn clear_session(app: AppHandle, id: String) -> bool {
    sessions::clear(&app, &id)
}

#[tauri::command]
fn unclear_session(app: AppHandle, id: String) -> bool {
    sessions::unclear(&app, &id)
}

#[tauri::command]
async fn open_project(app: AppHandle, id: String) -> Result<(), String> {
    let target = sessions::open(&app, &id).ok_or("that session has ended")?;
    // A chat in the Claude or Codex app: the app shows every chat in one window, so bring it forward and open this one.
    let opened = |what: &str| chatlog::write(&format!("{} opened: {what}", chatlog::short(&id)));
    if let Some(link) = target.host.as_ref().and_then(host::chat_link) {
        opened("its chat");
        if paths::test_dir().is_some() {
            return Ok(());
        }
        // On a Mac the link alone brings the app forward, in one go with the window it shows the chat in: the Codex app
        // shows a linked chat in its last active main window, and bringing the app forward first raises its last used
        // window, which can be another one (a second window, on another screen) and stay on top.
        #[cfg(not(target_os = "macos"))]
        target.host.as_ref().map(|h| host::focus_app(h, &target.project));
        return system::open_link_in(&link, target.host.as_ref().and_then(host::app_bundle).as_deref());
    }
    if paths::test_dir().is_some() {
        // The same choice as below, without bringing anything forward.
        let known = target.host.as_ref().is_some_and(|h| host::there(h, &target.project));
        // The tab too: in a test copy it's a test's own.
        target.host.as_ref().filter(|_| known).map(|h| host::turn(h, &target.project));
        let again = || target.host.as_ref().and_then(host::find_again).is_some_and(|h| host::there(&h, &target.project));
        opened(if known { "its window" } else if again() { "its window, looked for again" } else { "its folder" });
        return Ok(());
    }
    // Where you were working: the terminal, editor or app window the session runs in.
    if target.host.as_ref().is_some_and(|h| host::focus(h, &target.project)) {
        opened("its window");
        return Ok(());
    }
    // Not known, or not there any more: look again, from the agent itself.
    if target.host.as_ref().and_then(host::find_again).is_some_and(|h| host::focus(&h, &target.project)) {
        opened("its window, looked for again");
        return Ok(());
    }
    opened("its folder");
    // That window is gone: its folder, in the editor only if that's where it ran.
    let editor = target.host.as_ref().map(|h| h.exe.as_str()).filter(|exe| !exe.is_empty());
    system::open_in_editor(std::path::Path::new(&target.cwd), target.agent, editor)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Storage {
    folder: String,
    stats: u64,
    prices: u64,
    backups: u64,
}

fn size_of(path: &std::path::Path) -> u64 {
    match std::fs::metadata(path) {
        Ok(m) if m.is_dir() => std::fs::read_dir(path).into_iter().flatten().flatten().map(|e| size_of(&e.path())).sum(),
        Ok(m) => m.len(),
        Err(_) => 0,
    }
}

/// Settings > Data: what Moonlet keeps on this computer, and where.
#[tauri::command]
fn storage() -> Storage {
    let dir = paths::data_dir();
    Storage {
        stats: size_of(&dir.join("stats")),
        prices: size_of(&dir.join("prices.json")),
        backups: size_of(&dir.join("backups")),
        folder: dir.display().to_string(),
    }
}

#[tauri::command]
fn open_data_folder() -> Result<(), String> {
    system::open_folder(&paths::data_dir(), false)
}

/// A full-screen app or a presentation is in front.
#[tauri::command]
fn busy() -> bool {
    system::busy()
}

#[tauri::command]
fn idle_ms() -> Option<u64> {
    system::idle_ms()
}

#[tauri::command]
fn set_always_on_top(app: AppHandle, on: bool) {
    ON_TOP.store(on, Ordering::Relaxed);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_always_on_top(on);
    }
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<bool, String> {
    if paths::test_dir().is_some() {
        return Err("a test copy changes nothing".into());
    }
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(|e| e.to_string())?;
    launcher.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn autostart_enabled(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
async fn reset_stats(app: AppHandle) {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    inner.stats.reset();
    inner.refresh_recent();
}

/// Settings > Export: a CSV of daily totals in Documents\Moonlet. Returns its path.
#[tauri::command]
async fn export_stats(app: AppHandle) -> Result<String, String> {
    let core = app.state::<Core>();
    let inner = core.0.lock().unwrap();
    let (days, _) = inner.stats.summaries(&inner.prices, None);
    drop(inner);
    let mut csv = String::from("date,agent,hours,tasks,sessions,output_tokens,estimated_cost_usd\n");
    for d in &days {
        for agent in Agent::ALL.map(Agent::id) {
            let ms = d.agent_ms.get(agent).copied().unwrap_or(0);
            let sessions = d.sessions.get(agent).copied().unwrap_or(0);
            if ms == 0 && sessions == 0 {
                continue;
            }
            csv += &format!(
                "{},{agent},{:.2},{},{sessions},{},{:.2}\n",
                d.date,
                ms as f64 / 3_600_000.0,
                d.tasks.get(agent).copied().unwrap_or(0),
                d.output.get(agent).copied().unwrap_or(0),
                d.cost.get(agent).copied().unwrap_or(0.0)
            );
        }
    }
    save_to(dirs::document_dir(), &format!("moonlet-stats-{}.csv", chrono::Local::now().format("%Y-%m-%d")), csv.as_bytes())
}

/// Share studio > Save image: the PNG arrives as raw bytes, its file name in a header.
#[tauri::command]
fn save_image(request: tauri::ipc::Request) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected image bytes".into()) };
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("moonlet.png");
    let stem: String = name.trim_end_matches(".png").chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')).collect();
    save_to(dirs::picture_dir(), &format!("{}.png", if stem.is_empty() { "moonlet" } else { &stem }), bytes)
}

fn save_to(base: Option<PathBuf>, name: &str, bytes: &[u8]) -> Result<String, String> {
    let path = base.unwrap_or_else(paths::home).join("Moonlet").join(name);
    paths::write_atomic(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// Settings > Shortcuts: each action's keys, and whether another app holds them.
#[tauri::command]
fn shortcut_list(app: AppHandle) -> Vec<shortcuts::Binding> {
    shortcuts::list(&app)
}

#[tauri::command]
fn set_shortcut(app: AppHandle, action: String, keys: String) -> Result<Vec<shortcuts::Binding>, String> {
    if paths::test_dir().is_some() {
        return Err("a test copy changes nothing".into());
    }
    shortcuts::set(&app, &action, &keys)
}

/// Whether keys are free to use in Moonlet: no other app holds them for the whole system (one that does gets every
/// press first, so Moonlet would never see it). Found out by trying them for a moment.
#[tauri::command]
fn keys_free(app: AppHandle, keys: String) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcuts = app.global_shortcut();
    if shortcuts.is_registered(keys.as_str()) {
        return true; // one of Moonlet's own
    }
    match shortcuts.register(keys.as_str()) {
        Ok(()) => {
            let _ = shortcuts.unregister(keys.as_str());
            true
        }
        Err(_) => false,
    }
}

#[tauri::command]
fn pause_shortcuts(app: AppHandle, paused: bool) {
    shortcuts::pause(&app, paused);
}

/// The window you were in when a shortcut of Moonlet's took you away, to go back to.
#[derive(Default)]
struct CameFrom(Mutex<Option<u64>>);

/// Bring one of Moonlet's windows forward. Not set_focus on Windows: when it isn't let through at once it presses Alt
/// itself, which would look like you letting go of yours.
fn bring_forward(w: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(h) = w.hwnd() {
        host::give_back(h.0 as usize as u64);
    }
    #[cfg(not(windows))]
    let _ = w.set_focus();
    // A desktop may keep a window from taking the focus itself; asked as a taskbar asks, it gives it.
    #[cfg(target_os = "linux")]
    if let Some(own) = linux::own(w) {
        host::give_back(own);
    }
}

fn in_front(w: &tauri::WebviewWindow) -> bool {
    #[cfg(windows)]
    {
        w.hwnd().is_ok_and(|h| host::is_front(h.0 as usize as u64))
    }
    #[cfg(not(windows))]
    w.is_focused().unwrap_or(false)
}

/// Moonlet's shortcuts. The one for your chats opens the panel, or moves to its next chat: it's focused, so its own
/// keys work and clicking anywhere else folds it again. The hub's opens it, and closes it when it's in front.
fn on_shortcut(app: &AppHandle, shortcut: &tauri_plugin_global_shortcut::Shortcut) {
    let Some(action) = shortcuts::action_for(app, shortcut) else { return };
    pressed(app, &action, Some(shortcut));
}

/// A shortcut, or the command that stands for one (`moonlet chats`, `moonlet hub`).
fn pressed(app: &AppHandle, action: &str, shortcut: Option<&tauri_plugin_global_shortcut::Shortcut>) {
    if let Some(from) = host::front() {
        *app.state::<CameFrom>().0.lock().unwrap() = Some(from);
    }
    // Hidden (Command H while it was in front), it couldn't show anything: back first.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if action == "hub" {
        chatlog::write("shortcut: the hub");
        if app.get_webview_window("hub").is_some_and(|hub| in_front(&hub)) {
            close_hub(app.clone());
            return;
        }
        // Only now may Moonlet come forward, and a new hub needs a moment to draw: the orb holds the place for it.
        if let Some(main) = app.get_webview_window("main") {
            bring_forward(&main);
        }
        let _ = show_hub(app, None);
        return;
    }
    set_orb_visible(app, true, None);
    if let Some(main) = app.get_webview_window("main") {
        bring_forward(&main);
    }
    let _ = app.emit_to("main", "moonlet:key", ());
    if let Some(shortcut) = shortcut {
        shortcuts::until_released(app, shortcut);
    }
    chatlog::write(if host::front().is_none() { "shortcut: in front" } else { "shortcut: not in front" });
}

/// The hub has drawn its first frame: there it is, in front.
#[tauri::command]
fn hub_drawn(window: tauri::WebviewWindow) {
    let _ = window.show();
    bring_forward(&window);
    chatlog::write("the hub is up");
}

/// The hub, closed with a key: back to the window you came from.
#[tauri::command]
fn close_hub(app: AppHandle) {
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.close();
    }
    go_back(app);
}

/// You closed the panel with a key: back to the window you came from.
#[tauri::command]
fn go_back(app: AppHandle) {
    // On a Mac that's the app that was in front when the shortcut was pressed. Not hiding Moonlet and showing it again:
    // the hiding finishes later than the showing, and the orb was left hidden.
    if let Some(from) = app.state::<CameFrom>().0.lock().unwrap().take() {
        host::give_back(from);
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let show = CheckMenuItem::with_id(app, "orb", "Show the orb", true, true, None::<&str>)?;
    let pause = Submenu::with_id_and_items(
        app,
        "pause",
        "Pause notifications",
        true,
        &[
            &item("pause:30", "For 30 minutes")?,
            &item("pause:60", "For an hour")?,
            &item("pause:morning", "Until tomorrow morning")?,
            &item("pause:off", "Until I turn them back on")?,
            &PredefinedMenuItem::separator(app)?,
            &item("pause:resume", "Resume notifications")?,
        ],
    )?;
    let menu = Menu::with_items(
        app,
        &[
            &item("hub", "Open Moonlet hub")?,
            &show,
            &pause,
            &item("settings", "Settings")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Quit Moonlet")?,
        ],
    )?;
    // A Mac's menu bar shows the mark alone, in the bar's own color.
    #[cfg(target_os = "macos")]
    let icon = tauri::include_image!("icons/tray-mac.png");
    #[cfg(not(target_os = "macos"))]
    let icon = app.default_window_icon().cloned().expect("app icon");
    TrayIconBuilder::with_id("moonlet")
        .icon(icon)
        .icon_as_template(true)
        .tooltip("Moonlet")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "hub" => {
                let _ = show_hub(app, None);
            }
            "settings" => {
                let _ = show_hub(app, Some("settings".into()));
            }
            "orb" => {
                let visible = app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(true);
                set_orb_visible(app, !visible, None);
            }
            "quit" => app.exit(0),
            id => {
                if let Some(how) = id.strip_prefix("pause:") {
                    let _ = app.emit("moonlet:pause", how);
                }
            }
        })
        // A plain click on the tray icon opens the hub; right-click shows the menu.
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                let _ = show_hub(tray.app_handle(), None);
            }
        })
        .build(app)?;
    app.manage(ShowOrbItem(show));
    Ok(())
}

/// Window size (logical px). Must match WINDOW_W / WINDOW_H in the interface.
const WINDOW_W: f64 = 400.0;
const WINDOW_H: f64 = 680.0;

/// Start at full size with the orb in the top-right corner of the main screen,
/// so the window never has to resize after it appears.
fn place_top_right(window: &WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = window.primary_monitor()? else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let right = (area.position.x as f64 + area.size.width as f64) / scale;
    let top = area.position.y as f64 / scale;
    let orb_right = right - EDGE;
    apply_frame(window, orb_right + PAD - WINDOW_W, top + EDGE - PAD, WINDOW_W, WINDOW_H);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Opened from the Dock or a menu, a Mac or Linux app hasn't your terminal's PATH: your login shell says it.
    #[cfg(unix)]
    login_env::adopt();
    #[cfg(target_os = "linux")]
    linux::prepare();
    let builder = tauri::Builder::default();
    // Updates from GitHub Releases, verified against the key built in (update.rs); absent until releases are set up.
    #[cfg(updater)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().pubkey(update::PUBKEY.trim()).build());
    let app = builder
        // Opening Moonlet again while it runs brings up the hub instead of a second orb.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = show_hub(app, None);
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_shortcut(app, shortcut);
                    }
                })
                .build(),
        )
        .manage(HitRects::default())
        .manage(GlideGen::default())
        .manage(HideGen::default())
        .manage(Core::new())
        .manage(sessions::CodexFollow::default())
        .manage(update::Pending::default())
        .invoke_handler(tauri::generate_handler![
            set_hit_rects,
            set_frame,
            glide_frame,
            drag_window,
            open_hub,
            hide_orb,
            open_url,
            quit_app,
            live,
            history,
            wrapped,
            answer,
            set_approvals,
            update_prices,
            agent_status,
            connected_agents,
            connect_agent,
            lean_status,
            check_claude_limits,
            refresh_claude_limits,
            refresh_codex_limits,
            set_lean,
            test_agent,
            open_project,
            busy,
            idle_ms,
            set_always_on_top,
            set_autostart,
            autostart_enabled,
            reset_stats,
            export_stats,
            save_image,
            storage,
            open_data_folder,
            shortcut_list,
            set_shortcut,
            pause_shortcuts,
            keys_free,
            go_back,
            close_hub,
            hub_drawn,
            set_quiet_agents,
            quiet_agents,
            open_notification_settings,
            note_orb,
            clear_session,
            unclear_session,
            update::update_status,
            update::check_update,
            update::download_update,
            update::install_update
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }

            let window = app.get_webview_window("main").expect("main window");
            #[cfg(target_os = "macos")]
            mac_frame::free(&window);
            // On Linux the window exists only once it's shown.
            #[cfg(not(target_os = "linux"))]
            window.set_ignore_cursor_events(true)?;
            place_top_right(&window)?;
            window.show()?;
            #[cfg(target_os = "linux")]
            linux::clickable(&window, &[]);
            watch_cursor(window);
            build_tray(app)?;

            ipc::start(app.handle().clone())?;
            sessions::watch(app.handle().clone());
            app.manage(shortcuts::Shortcuts::default());
            app.manage(CameFrom::default());
            // A test copy watches and shows; it never touches your agents, your keys or your Windows settings.
            if paths::test_dir().is_some() {
                // It leaves your shortcut alone, unless it's there to test it (.github/keys-check.mjs).
                if std::env::var_os("MOONLET_TEST_KEYS").is_some() {
                    shortcuts::register_all(app.handle());
                }
                return Ok(());
            }
            // The hook program's fixed copy first, so repair points hooks at it.
            thread::spawn(|| {
                agents::install_hook_program();
                agents::repair();
            });
            shortcuts::register_all(app.handle());
            quiet::start(app.handle());
            limits_check::start(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Moonlet");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if paths::test_dir().is_none() {
                quiet::stop();
            }
            app.state::<Core>().0.lock().unwrap().close(paths::now_ms());
            ipc::stop();
        }
    });
}
