//! Claude Code's plan limits without a terminal. Claude Code shares them only with its status line, which only
//! the terminal runs, so sessions in the Claude app never report them. Its own `/usage` says them without any model
//! or usage, so Moonlet asks for that: when you open the panel or the hub, and while Claude Code works, more often
//! when a limit is low (src/limitsCheck.ts), so a reset you make shows. A Claude Code that can't answer it is asked
//! the old way: its event stream carries the same numbers (a `rate_limit_event` with both windows), for a tiny
//! request (Haiku, no tools, no hooks, no session saved, a thousandth of a dollar at API prices), only on a
//! subscription plan, at most every 15 minutes. Claude Code signs in for itself; Moonlet never sees your login.
//!
//! Codex's limits come with each reply in its log, so a reset you make (a reset credit) or a quiet day leaves
//! them stale. Its app server answers `account/rateLimits/read` (what its /status shows) without any model or
//! usage: Moonlet asks at start, every 15 minutes and when you open the panel or the hub (at most once a minute).
//!
//! Grok Build (Cursor until 30 November 2026) shares one weekly pool with Grok and Grok Bot, and its hooks don't
//! say how much is left. Its terminal's agent answers `x.ai/billing` (what its /usage shows), with no model and no
//! usage, so Moonlet asks it as it asks Codex. Without that terminal, the Grok Bot app keeps its last reading in a
//! small file of its own, apart from its sign-in: as fresh as Grok Bot's last look, so its time comes along.

use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use serde_json::Value;

use crate::paths::data_dir;
use crate::usage::{Limits, Window};

const LIMIT: Duration = Duration::from_secs(60);

/// The limits in Claude Code's `stream-json` output, from its `rate_limit_event`. Utilization is a share (0.09 is
/// 9% used) and reset times are seconds.
pub fn limits_from_stream(out: &str) -> Option<Limits> {
    let info = out.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| v["type"] == "rate_limit_event")?;
    let windows = &info["rate_limit_info"]["unifiedWindows"];
    let window = |w: &Value| {
        w["utilization"].as_f64().map(|used| Window {
            left_pct: (100.0 - used * 100.0).clamp(0.0, 100.0),
            resets_at: w["resetsAt"].as_u64().unwrap_or(0) * 1000,
        })
    };
    let (five_hour, weekly) = (window(&windows["five_hour"]), window(&windows["seven_day"]));
    (five_hour.is_some() || weekly.is_some()).then_some(Limits { five_hour, weekly, ..Limits::default() })
}

/// The limits in what Claude Code's `/usage` prints (2.1.329): "Current session: 6% used · resets Dec 3, 6:09pm
/// (Europe/Berlin)" and "Current week (all models): 1% used · ...". The times are this computer's.
pub fn limits_from_usage(text: &str, now: chrono::DateTime<chrono::Local>) -> Option<Limits> {
    let window = |starts: &str| {
        let line = text.lines().map(str::trim).find_map(|l| l.strip_prefix(starts))?;
        let (used, rest) = line.split_once('%')?;
        let used: f64 = used.trim().parse().ok()?;
        rest.trim_start().starts_with("used").then(|| Window {
            left_pct: (100.0 - used).clamp(0.0, 100.0),
            resets_at: rest.split_once("resets ").and_then(|(_, at)| usage_time(at, now)).unwrap_or(0),
        })
    };
    let (five_hour, weekly) = (window("Current session:"), window("Current week (all models):"));
    (five_hour.is_some() || weekly.is_some()).then_some(Limits { five_hour, weekly, ..Limits::default() })
}

/// "Dec 3, 6:09pm (Europe/Berlin)", "Dec 3 at 6pm" or "6:09pm", as a time (ms).
fn usage_time(at: &str, now: chrono::DateTime<chrono::Local>) -> Option<u64> {
    use chrono::{Datelike, Duration, Local, NaiveDate, NaiveTime, TimeZone};
    let at = at.split(" (").next()?.trim();
    let (day, clock) = at.rsplit_once(' ').unwrap_or(("", at));
    let clock = clock.to_ascii_lowercase();
    let (hm, pm) = clock.strip_suffix("pm").map(|t| (t, true)).or_else(|| clock.strip_suffix("am").map(|t| (t, false)))?;
    let (h, m) = hm.split_once(':').unwrap_or((hm, "0"));
    let h: u32 = h.parse().ok().filter(|h| (1..=12).contains(h))?;
    let time = NaiveTime::from_hms_opt(h % 12 + if pm { 12 } else { 0 }, m.parse().ok()?, 0)?;
    let day = day.trim_end_matches(" at").trim_end_matches(',').trim();
    let moment = |d: NaiveDate| Local.from_local_datetime(&d.and_time(time)).earliest();
    let when = if day.is_empty() {
        let today = moment(now.date_naive())?;
        if today < now { moment(now.date_naive() + Duration::days(1))? } else { today }
    } else {
        let of = |year: i32| NaiveDate::parse_from_str(&format!("{day} {year}"), "%b %d %Y").ok().and_then(moment);
        of(now.year()).filter(|t| *t > now - Duration::days(1)).or_else(|| of(now.year() + 1))?
    };
    u64::try_from(when.timestamp_millis()).ok()
}

/// A folder of its own to run in, with the settings that turn every hook off (so Moonlet doesn't hear the
/// request as a session of yours).
fn workdir() -> Result<PathBuf, String> {
    let dir = data_dir().join("limits-check");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let settings = dir.join("settings.json");
    if !settings.exists() {
        std::fs::write(&settings, br#"{ "disableAllHooks": true }"#).map_err(|e| e.to_string())?;
    }
    Ok(dir)
}

/// What `/usage` is asked with. The model and prompt are for a Claude Code that would send it as a message.
const FREE: &[&str] = &["-p", "/usage", "--model", "haiku", "--output-format", "json"];
const PAID: &[&str] = &["-p", "ok", "--model", "haiku", "--output-format", "stream-json", "--verbose", "--disable-slash-commands"];

fn command(program: &str, args: &[&str], dir: &PathBuf) -> Command {
    let mut c = Command::new(program);
    if program == "cmd" {
        c.args(["/C", "claude"]);
    }
    let settings = dir.join("settings.json");
    c.args(args)
        .args(["--no-session-persistence", "--tools", "", "--strict-mcp-config", "--system-prompt", "Reply with: ok"])
        .arg("--settings")
        .arg(&settings)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    crate::system::no_window(&mut c);
    c
}

/// What Claude Code says when run with `args`. A few seconds; gives up after a minute.
fn claude_says(args: &[&str]) -> Result<String, String> {
    let dir = workdir()?;
    // claude.exe when it's on the PATH; an npm install is a .cmd shim, which only a shell can run.
    let mut child = match command("claude", args, &dir).spawn() {
        Ok(c) => c,
        Err(_) if cfg!(windows) => command("cmd", args, &dir).spawn().map_err(|e| format!("Couldn't start Claude Code: {e}"))?,
        Err(e) => return Err(format!("Couldn't start Claude Code: {e}")),
    };
    // Read while it runs, so a long first line can't fill the pipe and stall it.
    let mut stdout = child.stdout.take().ok_or("no output")?;
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        out
    });
    let start = Instant::now();
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if start.elapsed() > LIMIT {
            let _ = child.kill();
            return Err("Claude Code didn't answer within a minute".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(reader.join().unwrap_or_default())
}

/// Claude Code's limits from its own `/usage`: no model, no usage.
fn check_free() -> Result<Limits, String> {
    let said = claude_says(FREE)?;
    let answer: Value = serde_json::from_str(said.trim()).map_err(|_| "Claude Code's /usage wasn't readable".to_owned())?;
    limits_from_usage(answer["result"].as_str().unwrap_or_default(), chrono::Local::now()).ok_or_else(|| "Claude Code's /usage had no plan limits".into())
}

/// When Claude Code was last asked, and whether a look is under way.
static CLAUDE_ASKED: Mutex<(Option<Instant>, bool)> = Mutex::new((None, false));

/// Ask Claude Code now, unless it was asked within `again_after` or a look is under way; only while it's connected.
/// `paid`: if it can't answer for free, the old way is fine too.
pub fn refresh_claude(app: &AppHandle, again_after: Duration, paid: bool) {
    if crate::paths::test_dir().is_some() {
        return;
    }
    {
        let mut asked = CLAUDE_ASKED.lock().unwrap();
        if asked.1 || asked.0.is_some_and(|t| t.elapsed() < again_after) {
            return;
        }
        *asked = (Some(Instant::now()), true);
    }
    if crate::agents::status(crate::agents::Agent::Claude).connected {
        let limits = check_free().or_else(|e| {
            if !paid {
                return Err(e);
            }
            limits_from_stream(&claude_says(PAID)?).ok_or_else(|| "Claude Code didn't report plan limits (an API key has none)".to_owned())
        });
        match limits {
            Ok(limits) => crate::sessions::set_agent_limits(app, crate::agents::Agent::Claude, limits),
            Err(e) => log::info!("Claude Code limits: {e}"),
        }
    }
    CLAUDE_ASKED.lock().unwrap().1 = false;
}

/* ------------------------------------------------------------------ Codex */

/// Longest Codex gets to answer.
const CODEX_LIMIT: Duration = Duration::from_secs(20);
/// The regular look, and the least time between two looks when you open the panel or the hub.
const CODEX_EVERY: Duration = Duration::from_secs(15 * 60);
const CODEX_AGAIN_AFTER: Duration = Duration::from_secs(60);

/// The limits in Codex's answer to `account/rateLimits/read`: a share used (0 to 100) per window, its length in
/// minutes, and when it resets (seconds).
pub fn codex_limits_from(result: &Value) -> Option<Limits> {
    let r = &result["rateLimits"];
    let mut out = Limits { plan: r["planType"].as_str().map(str::to_owned), ..Limits::default() };
    for w in [&r["primary"], &r["secondary"]] {
        let (Some(used), Some(minutes)) = (w["usedPercent"].as_f64(), w["windowDurationMins"].as_u64()) else { continue };
        let window = Window { left_pct: (100.0 - used).clamp(0.0, 100.0), resets_at: w["resetsAt"].as_u64().unwrap_or(0) * 1000 };
        if minutes <= 24 * 60 {
            out.five_hour = Some(window);
        } else {
            out.weekly = Some(window);
        }
    }
    (out.five_hour.is_some() || out.weekly.is_some()).then_some(out)
}

/// The next message with this id, within the time left.
fn reply(rx: &Receiver<Value>, who: &str, id: u64, until: Instant) -> Result<Value, String> {
    loop {
        let left = until.saturating_duration_since(Instant::now());
        match rx.recv_timeout(left) {
            Ok(m) if m["id"] == id && m.get("method").is_none() => return m.get("error").map_or(Ok(m.clone()), |e| Err(format!("{who} said: {e}"))),
            Ok(_) => {}
            Err(RecvTimeoutError::Timeout) => return Err(format!("{who} didn't answer in time")),
            Err(RecvTimeoutError::Disconnected) => return Err(format!("{who} isn't installed, or stopped before answering")),
        }
    }
}

/// Stop the app server and anything it started (on Windows it runs under a shell, so the whole tree goes).
fn stop(mut child: Child) {
    let until = Instant::now() + Duration::from_secs(2);
    while Instant::now() < until {
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    #[cfg(windows)]
    {
        let mut kill = Command::new("taskkill");
        kill.args(["/T", "/F", "/PID", &child.id().to_string()]).stdout(Stdio::null()).stderr(Stdio::null());
        crate::system::no_window(&mut kill);
        let _ = kill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Ask Codex for its plan limits through its own app server: the numbers its /status shows, read from your
/// account by Codex itself (Moonlet never sees your login), with no model and no usage. A couple of seconds.
pub fn check_codex() -> Result<Limits, String> {
    // Codex is usually an npm shim (codex.cmd), which only a shell can start.
    #[cfg(windows)]
    let cmd = {
        let mut c = Command::new("cmd");
        c.args(["/C", "codex", "app-server"]);
        c
    };
    #[cfg(not(windows))]
    let cmd = {
        let mut c = Command::new("codex");
        c.arg("app-server");
        c
    };
    let asked = ask(cmd, "Codex", &[
        serde_json::json!({ "id": 1, "method": "initialize", "params": { "clientInfo": { "name": "moonlet", "title": "Moonlet", "version": env!("CARGO_PKG_VERSION") } } }),
        serde_json::json!({ "method": "initialized" }),
        serde_json::json!({ "id": 2, "method": "account/rateLimits/read" }),
    ])?;
    codex_limits_from(&asked["result"]).ok_or_else(|| "Codex didn't report plan limits (an API key has none)".into())
}

/// Start an agent's own server, send it `calls` in order (waiting for the answer to each that has an id), and stop
/// it. The last answer.
fn ask(mut cmd: Command, who: &str, calls: &[Value]) -> Result<Value, String> {
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    crate::system::no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {who}: {e}"))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        stop(child);
        return Err(format!("no pipe to {who}"));
    };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line)
                && tx.send(v).is_err()
            {
                break;
            }
        }
    });
    let send = |stdin: &mut ChildStdin, msg: Value| writeln!(stdin, "{msg}").and_then(|_| stdin.flush()).map_err(|e| e.to_string());
    let until = Instant::now() + CODEX_LIMIT;
    let asked = calls.iter().try_fold(Value::Null, |last, call| {
        send(&mut stdin, call.clone())?;
        call["id"].as_u64().map_or(Ok(last), |id| reply(&rx, who, id, until))
    });
    drop(stdin); // the end of its input: the server stops on its own
    stop(child);
    asked
}

/// When Codex was last asked, and whether a look is under way.
static CODEX_ASKED: Mutex<(Option<Instant>, bool)> = Mutex::new((None, false));

/// Ask Codex now, unless it was asked within `again_after` or a look is under way; only while it's connected.
pub fn refresh_codex(app: &AppHandle, again_after: Duration) {
    {
        let mut asked = CODEX_ASKED.lock().unwrap();
        if asked.1 || asked.0.is_some_and(|t| t.elapsed() < again_after) {
            return;
        }
        *asked = (Some(Instant::now()), true);
    }
    if crate::agents::status(crate::agents::Agent::Codex).connected {
        match check_codex() {
            Ok(limits) => crate::sessions::set_agent_limits(app, crate::agents::Agent::Codex, limits),
            Err(e) => log::info!("Codex limits: {e}"),
        }
    }
    CODEX_ASKED.lock().unwrap().1 = false;
}

/// You opened the panel or the hub: fresh numbers if the last look is a minute old.
pub fn refresh_codex_soon(app: &AppHandle) {
    if crate::paths::test_dir().is_some() {
        return;
    }
    let app = app.clone();
    let grok = app.clone();
    std::thread::spawn(move || refresh_codex(&app, CODEX_AGAIN_AFTER));
    std::thread::spawn(move || refresh_grok(&grok, CODEX_AGAIN_AFTER));
}

/* ------------------------------------------------------------- Grok Build */

/// How often Moonlet looks at the date on Grok Bot's cache (reading it only when it changed).
const GROK_EVERY: Duration = Duration::from_secs(30);

/// Where the Grok Bot app keeps what it last showed you, one file per slice of its state.
fn grok_dir() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join("Grok Bot").join("sand-client-persistence"))
}

/// Grok Bot names each file after its slice, in base32 (RFC 4648, lower case, no padding).
fn base32(name: &str) -> Option<String> {
    let (mut bits, mut n, mut out) = (0u32, 0u32, Vec::new());
    for c in name.bytes() {
        let v = match c {
            b'a'..=b'z' => c - b'a',
            b'2'..=b'7' => c - b'2' + 26,
            _ => return None,
        };
        bits = (bits << 5) | u32::from(v);
        n += 5;
        if n >= 8 {
            n -= 8;
            out.push((bits >> n) as u8);
            bits &= (1 << n) - 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The newest weekly-usage slice ("…account.<you>.weekly-usage.cache"; the newest when you've signed in to more
/// than one account), and when it was written.
fn grok_cache() -> Option<(PathBuf, std::time::SystemTime)> {
    std::fs::read_dir(grok_dir()?)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| e.path().file_stem().and_then(|s| s.to_str()).and_then(base32).is_some_and(|n| n.ends_with(".weekly-usage.cache")))
        .filter_map(|e| Some((e.path(), e.metadata().ok()?.modified().ok()?)))
        .max_by_key(|(_, at)| *at)
}

/// The weekly pool in Grok Bot's cache: the share used (0 to 100), the next reset and when it was read (ms), and
/// the plan ("Premium"). One pool covers Grok Build, Grok and Grok Bot, so it's the week Grok Build has left.
pub fn grok_limits_from(cache: &Value) -> Option<Limits> {
    let value = &cache["value"];
    if value["kind"] != "present" {
        return None;
    }
    let usage = &value["reading"]["usage"];
    if usage["hasNonZeroIncludedLimit"] == false {
        return None; // nothing included: a share of nothing says nothing
    }
    let used = usage["percentUsed"].as_f64()?;
    Some(Limits {
        weekly: Some(Window { left_pct: (100.0 - used).clamp(0.0, 100.0), resets_at: usage["nextResetMs"].as_u64().unwrap_or(0) }),
        plan: usage["unifiedPlanName"].as_str().filter(|p| !p.is_empty()).map(str::to_lowercase),
        as_of: value["reading"]["readAtMs"].as_u64(),
        ..Limits::default()
    })
}

/// The week in Grok's answer to `x.ai/billing`: the share used (0 to 100) and the end of the period (RFC 3339).
/// A monthly period (an older plan) isn't a week, so it isn't shown as one.
pub fn grok_limits_from_billing(result: &Value) -> Option<Limits> {
    let c = &result["config"];
    if c["currentPeriod"]["type"] != "USAGE_PERIOD_TYPE_WEEKLY" {
        return None;
    }
    let used = c["creditUsagePercent"].as_f64()?;
    let end = chrono::DateTime::parse_from_rfc3339(c["currentPeriod"]["end"].as_str()?).ok()?.timestamp_millis();
    Some(Limits { weekly: Some(Window { left_pct: (100.0 - used).clamp(0.0, 100.0), resets_at: u64::try_from(end).ok()? }), ..Limits::default() })
}

/// Ask Grok's terminal for the week: the number its /usage shows, read from your account by Grok itself (Moonlet
/// never sees your login), with no chat and no model. A couple of seconds.
fn check_grok(program: PathBuf) -> Result<Limits, String> {
    let mut cmd = Command::new(program);
    cmd.args(["agent", "--no-leader", "stdio"]).current_dir(workdir()?);
    let asked = ask(cmd, "Grok", &[
        serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": 1, "clientCapabilities": {}, "clientInfo": { "name": "moonlet", "version": env!("CARGO_PKG_VERSION") } } }),
        serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "_x.ai/billing", "params": {} }),
    ])?;
    grok_limits_from_billing(&asked["result"]).ok_or_else(|| "Grok didn't report a weekly limit".into())
}

/// When Grok was last asked, whether a look is under way, and when it last answered (ms).
static GROK_ASKED: Mutex<(Option<Instant>, bool, u64)> = Mutex::new((None, false, 0));

/// Ask Grok now, unless it was asked within `again_after` or a look is under way; only while its terminal is installed.
fn refresh_grok(app: &AppHandle, again_after: Duration) {
    let Some(program) = crate::grok::program() else { return };
    {
        let mut asked = GROK_ASKED.lock().unwrap();
        if asked.1 || asked.0.is_some_and(|t| t.elapsed() < again_after) {
            return;
        }
        (asked.0, asked.1) = (Some(Instant::now()), true);
    }
    let answer = check_grok(program);
    let now = crate::paths::now_ms();
    {
        let mut asked = GROK_ASKED.lock().unwrap();
        asked.1 = false;
        if answer.is_ok() {
            asked.2 = now;
        }
    }
    match answer {
        Ok(limits) => {
            // Grok Bot names the plan the way xAI's price list does, and keeps the decimals Grok's own answer drops.
            let bot = grok_bot_reading();
            let weekly = limits.weekly.map(|w| exact(w, bot.as_ref().and_then(|l| l.weekly)));
            let plan = bot.and_then(|l| l.plan);
            crate::sessions::set_agent_limits(app, crate::agents::Agent::Cursor, Limits { plan, weekly, as_of: Some(now), ..limits });
        }
        Err(e) => log::info!("Grok limits: {e}"),
    }
}

/// Grok answers with a whole number, rounded down ("8" for 8.65% used, which its own page shows as 9%). Grok Bot's
/// reading has the decimals: used when it's the same week and the same whole number, so it's the same use.
fn exact(live: Window, bot: Option<Window>) -> Window {
    let used = |w: Window| 100.0 - w.left_pct;
    match bot {
        Some(b) if b.resets_at.abs_diff(live.resets_at) < 60_000 && used(b).floor() == used(live).floor() => b,
        _ => live,
    }
}

fn grok_bot_reading() -> Option<Limits> {
    let (path, _) = grok_cache()?;
    serde_json::from_slice(&std::fs::read(path).ok()?).ok().as_ref().and_then(grok_limits_from)
}

/// The week whenever Grok Bot writes a newer reading than Grok's last answer. Moonlet reads only this one file
/// (never Grok Bot's sign-in, and nothing is sent anywhere).
fn watch_grok_bot(app: &AppHandle) {
    let mut seen = None;
    loop {
        if let Some((_, at)) = grok_cache()
            && seen != Some(at)
        {
            seen = Some(at);
            let answered = GROK_ASKED.lock().unwrap().2;
            if let Some(limits) = grok_bot_reading().filter(|l| l.as_of.unwrap_or(0) > answered) {
                crate::sessions::set_agent_limits(app, crate::agents::Agent::Cursor, limits);
            }
        }
        std::thread::sleep(GROK_EVERY);
    }
}

/// At start, then every 15 minutes; Grok Bot's file whenever it changes.
pub fn start(app: &AppHandle) {
    let grok = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8)); // let the windows come up first
        refresh_grok(&grok, CODEX_AGAIN_AFTER);
        let bot = grok.clone();
        std::thread::spawn(move || watch_grok_bot(&bot));
        loop {
            std::thread::sleep(CODEX_EVERY);
            refresh_grok(&grok, CODEX_AGAIN_AFTER);
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        loop {
            refresh_codex(&app, CODEX_AGAIN_AFTER);
            std::thread::sleep(CODEX_EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claudes_usage_reads_as_limits() {
        use chrono::{Local, TimeZone};
        let at = |mo, d, h, mi| Local.with_ymd_and_hms(2026, mo, d, h, mi, 0).unwrap();
        let ms = |t: chrono::DateTime<Local>| t.timestamp_millis() as u64;
        // What Claude Code 2.1.329 prints, trimmed.
        let text = "You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 6% used \u{b7} resets Dec 3, 6:09pm (Europe/Berlin)\nCurrent week (all models): 1% used \u{b7} resets Dec 6, 3:59am (Europe/Berlin)\nCurrent week (Fable): 2% used \u{b7} resets Dec 6, 3:59am (Europe/Berlin)\n\nWhat's contributing to your usage?\n  97%  Start fresh";
        let now = at(12, 3, 13, 22);
        let l = limits_from_usage(text, now).unwrap();
        assert_eq!(l.five_hour, Some(Window { left_pct: 94.0, resets_at: ms(at(12, 3, 18, 9)) }));
        assert_eq!(l.weekly, Some(Window { left_pct: 99.0, resets_at: ms(at(12, 6, 3, 59)) }));
        assert_eq!(limits_from_usage("Current session: 0% used", now).unwrap().five_hour, Some(Window { left_pct: 100.0, resets_at: 0 }));
        for none in ["", "You are using an API key", "Current session: unknown", "Unknown command: /usage"] {
            assert!(limits_from_usage(none, now).is_none(), "{none}");
        }
        // Other ways to say a time: midnight and noon, no day (the next one), the new year.
        assert_eq!(usage_time("Dec 4 at 12am (Europe/Berlin)", now), Some(ms(at(12, 4, 0, 0))));
        assert_eq!(usage_time("12:30pm", now), Some(ms(at(12, 4, 12, 30))), "already past today");
        assert_eq!(usage_time("6pm", now), Some(ms(at(12, 3, 18, 0))));
        assert_eq!(usage_time("Jan 2, 5am", at(12, 30, 9, 0)), Some(ms(Local.with_ymd_and_hms(2027, 1, 2, 5, 0, 0).unwrap())));
        assert_eq!(usage_time("soon", now), None);
    }

    #[test]
    fn reads_codex_rate_limits() {
        // Codex 0.166's answer, trimmed: a reset credit spent, so the week is full again.
        let answer: Value = serde_json::from_str(r#"{"rateLimits":{"limitId":"codex","primary":{"usedPercent":0,"windowDurationMins":10080,"resetsAt":1796744486},"secondary":null,"planType":"prolite"}}"#).unwrap();
        let l = codex_limits_from(&answer).unwrap();
        assert_eq!(l.weekly, Some(Window { left_pct: 100.0, resets_at: 1_796_744_486_000 }));
        assert_eq!(l.five_hour, None);
        assert_eq!(l.plan.as_deref(), Some("prolite"));
        let both: Value = serde_json::from_str(r#"{"rateLimits":{"primary":{"usedPercent":37.5,"windowDurationMins":300,"resetsAt":10},"secondary":{"usedPercent":12,"windowDurationMins":10080,"resetsAt":20}}}"#).unwrap();
        let l = codex_limits_from(&both).unwrap();
        assert!((l.five_hour.unwrap().left_pct - 62.5).abs() < 1e-9 && (l.weekly.unwrap().left_pct - 88.0).abs() < 1e-9);
        assert!(codex_limits_from(&serde_json::json!({ "rateLimits": { "primary": null } })).is_none(), "an API key: nothing to show or wipe");
    }

    #[test]
    fn a_window_past_its_reset_is_full_again() {
        let l = Limits { five_hour: Some(Window { left_pct: 4.0, resets_at: 1_000 }), weekly: Some(Window { left_pct: 60.0, resets_at: 9_000 }), ..Limits::default() };
        let now = l.current(5_000);
        assert_eq!(now.five_hour, Some(Window { left_pct: 100.0, resets_at: 0 }), "reset: full, next reset not known yet");
        assert_eq!(now.weekly, Some(Window { left_pct: 60.0, resets_at: 9_000 }), "not yet: as reported");
    }

    #[test]
    fn reads_both_windows_from_the_event_stream() {
        // Claude Code 2.1.329's own line, as it printed it.
        let out = r#"{"type":"system","subtype":"init","cwd":"x"}
{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1796063400,"rateLimitType":"five_hour","overageStatus":"rejected","isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":0.09,"resetsAt":1796063400,"status":"allowed"},"seven_day":{"utilization":0.01,"resetsAt":1796526000,"status":"allowed"}}}}
{"type":"result","subtype":"success"}"#;
        let l = limits_from_stream(out).unwrap();
        assert!((l.five_hour.as_ref().unwrap().left_pct - 91.0).abs() < 1e-9);
        assert_eq!(l.five_hour.unwrap().resets_at, 1_796_063_400_000);
        assert!((l.weekly.unwrap().left_pct - 99.0).abs() < 1e-9);
        // An API key reports no limits: nothing to show, and nothing to wipe.
        assert!(limits_from_stream(r#"{"type":"result","subtype":"success"}"#).is_none());
    }

    #[test]
    fn finds_grok_bots_weekly_usage_by_its_name() {
        // Names shaped like Grok Bot 1.4.0's, with the account cut to "x".
        assert_eq!(base32("onqw4zbomnwgszlooqxhg3djmnss4ytmn5ra").as_deref(), Some("sand.client.slice.blob"));
        let name = "onqw4zbomnwgszlooqxgcy3dn52w45bopaxhozlfnnwhsllvonqwozjomnqwg2df";
        assert_eq!(base32(name).as_deref(), Some("sand.client.account.x.weekly-usage.cache"));
        assert_eq!(base32("not base32!"), None);
    }

    #[test]
    fn reads_the_week_from_groks_own_answer() {
        // The shape of Grok 1.0.98's answer, with made-up numbers.
        let r: Value = serde_json::from_str(r#"{"config":{"creditUsagePercent":12.5,"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","start":"2026-11-27T00:00:00+00:00","end":"2026-12-04T00:00:00.600+00:00"},"isUnifiedBillingUser":true},"subscription_tier":"X"}"#).unwrap();
        assert_eq!(grok_limits_from_billing(&r).unwrap().weekly, Some(Window { left_pct: 87.5, resets_at: 1_796_342_400_600 }));
        let monthly: Value = serde_json::from_str(r#"{"config":{"creditUsagePercent":5,"currentPeriod":{"type":"USAGE_PERIOD_TYPE_MONTHLY","end":"2026-12-04T00:00:00Z"}}}"#).unwrap();
        assert!(grok_limits_from_billing(&monthly).is_none());
        assert!(grok_limits_from_billing(&serde_json::json!({})).is_none(), "not signed in: nothing to show or wipe");
    }

    #[test]
    fn grok_bots_decimals_sharpen_groks_whole_number() {
        let w = |used: f64, resets_at: u64| Window { left_pct: 100.0 - used, resets_at };
        assert_eq!(exact(w(8.0, 900_000), Some(w(8.65, 900_000))).left_pct.round(), 91.0, "as Grok's own page: 9% used");
        assert_eq!(exact(w(9.0, 900_000), Some(w(8.65, 900_000))).left_pct, 91.0, "used since: the live number wins");
        assert_eq!(exact(w(8.0, 900_000), Some(w(8.65, 1_900_000))).left_pct, 92.0, "another week");
        assert_eq!(exact(w(8.0, 900_000), None).left_pct, 92.0);
    }

    #[test]
    fn reads_the_weekly_pool_from_grok_bot() {
        // The shape of Grok Bot 1.4.0's cache, with made-up numbers.
        let cache: Value = serde_json::from_str(r#"{"schemaVersion":3,"value":{"kind":"present","selectedTeamId":null,"reading":{"usage":{"percentUsed":12.5,"nextResetMs":1800000000000,"isSandTrial":false,"hasNonZeroIncludedLimit":true,"isTeamSeat":false,"onDemand":{"usedCents":0,"limitCents":1000},"prepaidBalanceCents":0,"wouldRefuseSend":false,"grokPlanLabel":"Grok Bot Plan","unifiedPlanName":"Premium","readForTeamId":null},"readAtMs":1799000000000},"expiresAtMs":1799086400000}}"#).unwrap();
        let l = grok_limits_from(&cache).unwrap();
        let week = l.weekly.unwrap();
        assert!((week.left_pct - 87.5).abs() < 1e-9);
        assert_eq!(week.resets_at, 1_800_000_000_000);
        assert_eq!((l.five_hour, l.plan.as_deref(), l.as_of), (None, Some("premium"), Some(1_799_000_000_000)));
        // Signed out, or a plan with nothing included: nothing to show.
        assert!(grok_limits_from(&serde_json::json!({ "value": { "kind": "absent" } })).is_none());
        assert!(grok_limits_from(&serde_json::json!({ "value": { "kind": "present", "reading": { "usage": { "percentUsed": 0, "hasNonZeroIncludedLimit": false } } } })).is_none());
    }
}
