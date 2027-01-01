//! Your year with your agents (Moonlet Wrapped, docs/plans/2026-12-05-wrapped-design.md).
//!
//! Moonlet's own history starts the day it's installed, so the year comes from what the agents themselves keep on
//! this computer, back to whatever is still there: Claude Code's chat logs, prompt history and stats file, and Codex's
//! session logs, packed or not. Moonlet's history adds what only it measures: Grok Build, agents at once, approvals.
//!
//! It only reads. Nothing here writes the history (stats.rs), so streaks and medals never move. What each log held is
//! kept in `stats/wrapped-scan.json` by the log's size and time, so a second look reads only the logs that changed
//! (they can run to gigabytes). Prompt text is counted and dropped; only the counts are kept.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Datelike, Local, NaiveDate, TimeZone, Timelike};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::agents::Agent;
use crate::paths::{data_dir, home, write_atomic};
use crate::prices::{Prices, Tokens, normalize};
use crate::stats::DaySummary;
use crate::usage::Reader;

/// A gap longer than this between two of a chat's messages is the agent waiting (for you, or on a question it
/// asked), not working.
const GAP_MS: u64 = 10 * 60_000;
/// What a turn takes when nothing says (before the chat logs begin, only the prompts are left).
const TURN_MS: u64 = 2 * 60_000;
/// No day is estimated past this, whatever the prompts suggest.
const MAX_ESTIMATE_MS: u64 = 16 * 3_600_000;
/// Only the start of a log line is looked at to decide whether it's worth reading.
const HEAD: usize = 400;
const CACHE_VERSION: u32 = 8;
/// How Codex's totals split by kind, for a chat whose log is gone (measured on Codex 0.17x logs): almost all of it is
/// the conversation read again from cache. Used only when no log on this computer says better.
const CODEX_SPLIT: [f64; 3] = [0.022, 0.974, 0.004];

/// One look at a time: the orb and the hub can both ask, and the second finds the first one's work.
static SCANNING: Mutex<()> = Mutex::new(());

// ------------------------------------------------------------------------------------------------- what the hub gets

/// What you typed to your agents this year, counted.
#[derive(Serialize, Deserialize, Default, Clone, Copy, Debug, PartialEq)]
#[serde(default)]
pub struct Words {
    pub prompts: u32,
    /// Words in what you typed, pastes and code left out.
    pub typed: u64,
    pub please: u32,
    pub thanks: u32,
    pub sorry: u32,
    pub wtf: u32,
    pub why: u32,
    pub fix: u32,
}

impl Words {
    fn add(&mut self, o: &Words) {
        self.prompts += o.prompts;
        self.typed += o.typed;
        self.please += o.please;
        self.thanks += o.thanks;
        self.sorry += o.sorry;
        self.wtf += o.wtf;
        self.why += o.why;
        self.fix += o.fix;
    }
}

/// A short prompt you sent again and again ("continue", "commit and push").
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct GoTo {
    pub text: String,
    pub count: u32,
}

/// The longest stretch an agent worked on one prompt.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Longest {
    pub ms: u64,
    pub date: String,
    pub project: String,
    pub agent: String,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct YearDay {
    pub date: String,
    /// Per agent: time at work, prompts, tokens (every kind), output tokens and their value at API prices.
    pub ms: BTreeMap<String, u64>,
    pub prompts: BTreeMap<String, u32>,
    pub tokens: BTreeMap<String, u64>,
    pub output: BTreeMap<String, u64>,
    pub cost: BTreeMap<String, f64>,
    /// Every agent's time, by hour of the day.
    pub hour_ms: [u64; 24],
    pub max_parallel: u32,
    /// Some of the day's time is estimated from its prompts (no log says how long the turns took).
    pub estimated: bool,
    /// The day's projects, most time first.
    pub projects: Vec<String>,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct YearProject {
    pub name: String,
    /// The agent that spent the most time on it.
    pub agent: String,
    pub ms: u64,
    pub prompts: u32,
    pub days: u32,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct YearModel {
    pub model: String,
    pub agent: String,
    pub tokens: u64,
    pub output: u64,
    pub cost: f64,
}

/// Where a part of the year comes from, and the days it covers.
#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct YearSource {
    pub agent: String,
    /// "chats", "prompts", "stats", "sessions" or "moonlet".
    pub kind: String,
    pub from: String,
    pub to: String,
}

#[derive(Serialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Year {
    pub year: i32,
    /// The last day counted: today, or 31 December for a year that's over.
    pub to: String,
    /// Your first session with any agent, ever, as far as this computer knows.
    pub first_ever: Option<String>,
    /// `first_ever` is known for sure (an agent recorded it), not just the oldest log still here.
    pub first_sure: bool,
    /// The agent of that first session.
    pub first_agent: Option<String>,
    /// Every project this year (`projects` has the top ten).
    pub project_count: u32,
    pub days: Vec<YearDay>,
    pub projects: Vec<YearProject>,
    pub models: Vec<YearModel>,
    pub words: Words,
    /// Your go-to prompts, most sent first (none that names one of your projects).
    pub go_tos: Vec<GoTo>,
    pub sources: Vec<YearSource>,
    /// The first day in Moonlet's own history.
    pub moonlet_since: Option<String>,
    pub approvals: u32,
    pub approval_ms: u64,
    pub fastest_approval_ms: u64,
    pub longest: Option<Longest>,
    pub unpriced: Vec<String>,
}

// ---------------------------------------------------------------------------------------- what each log held (cache)

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct DayPart {
    ms: u64,
    prompts: u32,
    hour_ms: [u64; 24],
    hour_prompts: [u32; 24],
    /// By model (normalized).
    tokens: BTreeMap<String, Tokens>,
    /// Time and prompts by project.
    projects: BTreeMap<String, (u64, u32)>,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct FilePart {
    size: u64,
    mtime: u64,
    /// Claude Code: the messages counted here (a hash of each id). A resumed chat copies its history into a new file.
    ids: Vec<u64>,
    days: BTreeMap<String, DayPart>,
    words: Words,
    /// Short prompts and how often they were sent.
    shorts: BTreeMap<String, u32>,
    turns: u32,
    turn_ms: u64,
    longest: Option<Longest>,
    /// Codex: the chat's id, so its database row and its log are one chat.
    thread: String,
    /// Codex: a helper's or a reviewer's. Its time is inside its chat's, and its prompts are Codex's.
    helper: bool,
    /// From the Claude desktop app's agent sessions, which Claude Code's prompt history and stats don't include.
    desktop: bool,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Cache {
    version: u32,
    year: i32,
    files: BTreeMap<String, FilePart>,
    codex_db: Option<CodexDb>,
}

/// One prompt from Claude Code's prompt history, counted (its text is gone).
#[derive(Clone, Debug)]
struct Prompt {
    at: u64,
    words: Words,
    short: Option<String>,
    project: Option<String>,
    /// Its chat: a prompt whose chat log is still here is counted from the log.
    session: String,
}

/// Claude Code's own running totals (`stats-cache.json`), for the days before its chat logs.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct StatsCache {
    daily_model_tokens: Vec<DailyTokens>,
    model_usage: HashMap<String, ModelUsage>,
    first_session_date: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct DailyTokens {
    date: String,
    tokens_by_model: HashMap<String, u64>,
}

#[derive(Deserialize, Default, Clone, Copy)]
#[serde(rename_all = "camelCase", default)]
struct ModelUsage {
    input_tokens: u64,
    output_tokens: u64,
    cache_read_input_tokens: u64,
    cache_creation_input_tokens: u64,
}

/// Everything read from the logs, before Moonlet's own history is added.
pub struct Logs {
    year: i32,
    claude: Vec<FilePart>,
    codex: Vec<FilePart>,
    history: Vec<Prompt>,
    stats: StatsCache,
    /// Claude Code's first session ever, when it recorded it.
    claude_first: Option<String>,
    /// Codex's first session ever: its oldest dated session folder (Codex doesn't delete them).
    codex_first: Option<String>,
    /// Codex's own database of chats, since it moved them out of its logs.
    codex_db: CodexDb,
}

// -------------------------------------------------------------------------------------------------------- helpers

fn local(ms: u64) -> DateTime<Local> {
    Local.timestamp_millis_opt(ms as i64).single().unwrap_or_else(Local::now)
}

fn date_of(ms: u64) -> String {
    local(ms).format("%Y-%m-%d").to_string()
}

fn parse_ts(s: &str) -> Option<u64> {
    DateTime::parse_from_rfc3339(s).ok().and_then(|t| u64::try_from(t.timestamp_millis()).ok())
}

/// A message id as a number, the same on every run (FNV-1a).
fn fnv(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

fn find(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

fn mtime_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

/// Every `.jsonl` under `dir` changed since `since` (ms): (path, size, modified).
fn jsonl_under(dir: &Path, since: u64, out: &mut Vec<(PathBuf, u64, u64)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        let path = e.path();
        if meta.is_dir() {
            jsonl_under(&path, since, out);
        } else if path.extension().is_some_and(|x| x == "jsonl") && mtime_ms(&meta) >= since {
            out.push((path, meta.len(), mtime_ms(&meta)));
        }
    }
}

/// Codex's logs changed since `since`: as it writes them, and packed once it's done with them (`.jsonl.zst`). One that's
/// there both ways (it's being packed) is read as it was written.
fn codex_logs(dir: &Path, since: u64, out: &mut Vec<(PathBuf, u64, u64)>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        let path = e.path();
        if meta.is_dir() {
            codex_logs(&path, since, out);
            continue;
        }
        let name = path.to_string_lossy();
        let plain = name.strip_suffix(".zst");
        if plain.unwrap_or(&name).ends_with(".jsonl") && mtime_ms(&meta) >= since && plain.is_none_or(|p| !Path::new(p).exists()) {
            out.push((path, meta.len(), mtime_ms(&meta)));
        }
    }
}

/// A Codex log, a line at a time: unpacked they can run to hundreds of megabytes.
fn open_codex_log(path: &Path) -> std::io::Result<Box<dyn BufRead>> {
    let file = File::open(path)?;
    Ok(if path.extension().is_some_and(|x| x == "zst") {
        Box::new(BufReader::with_capacity(1 << 18, zstd::Decoder::new(file)?))
    } else {
        Box::new(BufReader::with_capacity(1 << 18, file))
    })
}

/// A long chat's later parts have logs and ids of their own, and the log's name says whose they are:
/// `rollout-<time>-<chat>_<part>.jsonl`. Returns (part, chat).
fn part_of(log: &Path) -> Option<(String, String)> {
    let name = log.file_name()?.to_str()?;
    let (chat, part) = name.split_once('.')?.0.split_once('_')?;
    let chat = chat.get(chat.len().checked_sub(36)?..)?;
    (part.len() == 36).then(|| (part.to_owned(), chat.to_owned()))
}

/// A folder made for a test or a tool's own chat: its tokens count, its prompts and its name don't.
fn is_temp(cwd: &str) -> bool {
    let c = cwd.replace('\\', "/").to_lowercase();
    c.contains("/appdata/local/temp/") || c.starts_with("/tmp/") || c.starts_with("/private/tmp/") || c.starts_with("/var/folders/") || c.starts_with("/private/var/folders/")
}

/// Folders that hold projects rather than being one.
const CONTAINERS: [&str; 22] = ["projects", "project", "repos", "repositories", "code", "src", "dev", "git", "github", "workspace", "workspaces", "vscode", "desktop", "documents", "downloads", "onedrive", "videos", "pictures", "music", "developer", "sites", "com~apple~clouddocs"];

/// The system's own folders: Windows', where a terminal run as administrator starts, and a Mac's.
fn is_system(cwd: &str) -> bool {
    let c = cwd.replace('\\', "/").to_lowercase();
    c.contains("/windows/system32") || c.ends_with("/windows") || c.contains("/program files") || ["/system/", "/library/", "/applications/", "/usr/"].iter().any(|p| c.starts_with(p))
}

/// The repository a worktree belongs to: its `.git` is a file saying `gitdir: <repo>/.git/worktrees/<name>`.
fn worktree_of(dir: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(dir.join(".git")).ok()?;
    let gitdir = text.lines().find_map(|l| l.strip_prefix("gitdir:"))?.trim().replace('\\', "/");
    let i = gitdir.find("/.git/worktrees/")?;
    Some(PathBuf::from(&gitdir[..i]))
}

/// Project names from working folders: the Git repository's folder, else the folder's own name; none for a folder
/// that names nothing (your home folder, a temporary one, one an app made for a single chat).
struct Names {
    home: PathBuf,
    seen: HashMap<String, Option<String>>,
}

impl Names {
    fn new() -> Self {
        Names { home: home(), seen: HashMap::new() }
    }

    fn of(&mut self, cwd: &str) -> Option<String> {
        if cwd.is_empty() {
            return None;
        }
        if let Some(name) = self.seen.get(cwd) {
            return name.clone();
        }
        let name = self.name(cwd);
        self.seen.insert(cwd.to_owned(), name.clone());
        name
    }

    fn name(&self, cwd: &str) -> Option<String> {
        // Windows' long-path spelling (`\\?\C:\...`), as Codex writes it, is the same folder.
        let cwd = cwd.strip_prefix(r"\\?\").unwrap_or(cwd);
        let low = cwd.replace('\\', "/").to_lowercase();
        // Folders that are never a project: the desktop app's sandboxed sessions, app data, a test's or a tool's
        // temporary folder, the system's own, and the chat folders the Codex app makes (`Documents/Codex/2026-10-09/...`).
        let app_data = ["/appdata/", "/library/application support/", "/library/containers/", "/library/group containers/", "/library/caches/"];
        let dated = |s: &str| s.len() == 10 && s.char_indices().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() });
        let parts: Vec<&str> = cwd.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
        let codex_chat = parts.windows(2).any(|w| w[0].eq_ignore_ascii_case("codex") && dated(w[1]));
        if low.starts_with("/sessions/") || app_data.iter().any(|a| low.contains(a)) || codex_chat || crate::naming::is_bare(cwd, &self.home) || is_temp(cwd) || is_system(cwd) {
            return None;
        }
        // Worktrees, by their place, so one that's gone still names its project: Claude Code's
        // `<repo>/.claude/worktrees/<name>`, the Claude app's `.claude-worktrees/<repo>/<name>`, Codex's
        // `.codex/worktrees/<id>/<repo>`.
        let at = |name: &str| parts.iter().position(|p| p.eq_ignore_ascii_case(name));
        if let Some(i) = at(".claude").filter(|i| parts.get(i + 1).is_some_and(|p| p.eq_ignore_ascii_case("worktrees")) && *i > 0) {
            return Some(parts[i - 1].to_owned());
        }
        if let Some(i) = at(".claude-worktrees") {
            return parts.get(i + 1).map(|p| (*p).to_owned());
        }
        if let Some(i) = at(".codex").filter(|i| parts.get(i + 1).is_some_and(|p| p.eq_ignore_ascii_case("worktrees"))) {
            return parts.get(i + 3).map(|p| (*p).to_owned());
        }
        // Inside a tool's own folder (`.codex`, `.claude`, `.cursor`): not a project.
        if parts.iter().any(|p| p.starts_with('.') && p.len() > 1) {
            return None;
        }
        let path = Path::new(cwd);
        let name = match path.ancestors().take_while(|p| p.parent().is_some()).find(|p| p.join(".git").exists()) {
            // A worktree that's still here points at its repository from its `.git` file.
            Some(repo) => worktree_of(repo).unwrap_or_else(|| repo.to_path_buf()).file_name().map(|n| n.to_string_lossy().into_owned()),
            // No repository: the folder just inside the one that holds projects ("Projects/photo-site/stills" is
            // photo-site), else the folder itself; the holder alone names nothing.
            None => {
                let home = self.home.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
                let holder = parts.iter().rposition(|p| {
                    let p = p.to_lowercase();
                    CONTAINERS.contains(&p.as_str()) || p == home
                });
                match holder {
                    Some(i) => parts.get(i + 1).map(|p| (*p).to_owned()),
                    None => parts.last().map(|p| (*p).to_owned()),
                }
            }
        };
        name.filter(|n| !CONTAINERS.contains(&n.to_lowercase().as_str()) && !n.starts_with("g-p-") && !n.ends_with(':'))
    }
}

/// What you typed, without what you pasted: code blocks, long lines (logs, stack traces) and anything past the first
/// 1,500 characters are left out. `None` when it isn't a prompt you typed (a command, a note the agent's app added).
fn typed(text: &str) -> Option<String> {
    let t = text.trim();
    let added = ["[Request interrupted", "This session is being continued", "Caveat:", "# AGENTS.md"];
    if t.is_empty() || t.starts_with('<') || added.iter().any(|a| t.starts_with(a)) {
        return None;
    }
    let mut out = String::new();
    let mut fenced = false;
    for line in t.lines() {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced || line.chars().count() > 300 {
            continue;
        }
        out.push_str(line);
        out.push('\n');
        if out.len() >= 1500 {
            break;
        }
    }
    Some(out)
}

/// A short prompt as you'd type it again: lower case, its closing punctuation dropped. None for a long one, or one
/// with a path, a link, a number or code in it (those are never go-tos, and might be private).
fn short(text: &str) -> Option<String> {
    let t = text.trim().trim_end_matches(['.', '!', '?', ',', ' ']).trim();
    let odd = ['/', '\\', '`', '<', '>', '{', '}', '=', '_', '@', '#', ':', '\n', '[', ']', '(', ')'];
    if t.chars().count() < 2 || t.chars().count() > 40 || t.contains(odd) || t.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    let words: Vec<&str> = t.split_whitespace().collect();
    (words.len() <= 6).then(|| words.join(" ").to_lowercase())
}

/// Claude Code's prompt history marks a paste or a picture with a placeholder ("[Pasted text #1 +32 lines]").
fn without_placeholders(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('[') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        if (tail.starts_with("[Pasted text") || tail.starts_with("[Image")) && let Some(end) = tail.find(']') {
            rest = &tail[end + 1..];
        } else {
            out.push('[');
            rest = &tail[1..];
        }
    }
    out.push_str(rest);
    out
}

/// One typed prompt into the counts.
fn count(text: &str, w: &mut Words) {
    w.prompts += 1;
    let lower = text.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !(c.is_alphanumeric() || c == '\'')).filter(|s| !s.is_empty()).collect();
    w.typed += words.len() as u64;
    for (i, word) in words.iter().enumerate() {
        match *word {
            "please" | "pls" | "plz" => w.please += 1,
            "thanks" | "thx" | "ty" | "tysm" | "thankyou" => w.thanks += 1,
            "thank" if words.get(i + 1).is_some_and(|n| *n == "you" || *n == "u") => w.thanks += 1,
            "sorry" | "sry" => w.sorry += 1,
            "wtf" => w.wtf += 1,
            "why" => w.why += 1,
            x if x.starts_with("fix") && !x.starts_with("fixture") => w.fix += 1,
            _ => {}
        }
    }
}

/// Adds `start..end` of work to the days and hours it falls in.
fn add_span(days: &mut BTreeMap<String, DayPart>, start: u64, end: u64, project: Option<&str>) {
    let mut at = start;
    while at < end {
        let t = local(at);
        let into = (u64::from(t.minute()) * 60 + u64::from(t.second())) * 1000 + u64::from(t.timestamp_subsec_millis());
        let next = (at - into + 3_600_000).min(end);
        let chunk = next - at;
        let day = days.entry(t.format("%Y-%m-%d").to_string()).or_default();
        day.ms += chunk;
        day.hour_ms[t.hour() as usize] += chunk;
        if let Some(p) = project {
            day.projects.entry(p.to_owned()).or_default().0 += chunk;
        }
        at = next;
    }
}

/// A prompt into a day: its count, its hour and its project.
fn add_prompt(days: &mut BTreeMap<String, DayPart>, at: u64, project: Option<&str>) {
    let day = days.entry(date_of(at)).or_default();
    day.prompts += 1;
    day.hour_prompts[local(at).hour() as usize] += 1;
    if let Some(p) = project {
        day.projects.entry(p.to_owned()).or_default().1 += 1;
    }
}

fn add_tokens(days: &mut BTreeMap<String, DayPart>, at: u64, model: &str, t: &Tokens) {
    days.entry(date_of(at)).or_default().tokens.entry(normalize(model)).or_default().add(t);
}

/// The text of a message's content: a string, or the text parts of a list.
fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// A turn in progress: when it started, its last message, its project and the work in it so far.
struct Turn {
    start: u64,
    last: u64,
    project: Option<String>,
    ms: u64,
}

fn end_turn(part: &mut FilePart, turn: Option<Turn>, agent: &str) {
    let Some(t) = turn.filter(|t| t.ms > 0) else { return };
    part.turns += 1;
    part.turn_ms += t.ms;
    if part.longest.as_ref().is_none_or(|l| t.ms > l.ms) {
        part.longest = Some(Longest { ms: t.ms, date: date_of(t.start), project: t.project.unwrap_or_default(), agent: agent.into() });
    }
}

// --------------------------------------------------------------------------------------------------- reading logs

#[derive(Deserialize, Default)]
#[serde(default)]
struct ClaudeAssistant {
    /// The desktop app's agent sessions keep only an audit stream, timed as `_audit_timestamp`.
    #[serde(alias = "_audit_timestamp")]
    timestamp: String,
    #[serde(rename = "isSidechain")]
    sidechain: bool,
    /// The audit stream's mark of a helper's message.
    parent_tool_use_id: Option<String>,
    message: AssistantMessage,
}

/// Only what counts: the content (often most of the line) is skipped without being kept.
#[derive(Deserialize, Default)]
#[serde(default)]
struct AssistantMessage {
    id: String,
    model: String,
    usage: Value,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ClaudeUser {
    uuid: String,
    #[serde(alias = "_audit_timestamp")]
    timestamp: String,
    #[serde(rename = "isSidechain")]
    sidechain: bool,
    parent_tool_use_id: Option<String>,
    #[serde(rename = "isMeta")]
    meta: bool,
    cwd: String,
    message: UserMessage,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct UserMessage {
    content: Value,
}

/// One Claude Code chat log. `seen`: messages and prompts already counted in other logs (a resumed or forked chat
/// starts its new file with a copy of the old one, ids and all; the copy counts neither its prompts, its tokens nor
/// its time). Time is the gaps between the main chat's messages within a turn (a helper's work runs inside its chat's
/// turn), each capped at `GAP_MS`.
fn scan_claude(path: &Path, seen: &HashSet<u64>, names: &mut Names, year: i32) -> FilePart {
    let mut part = FilePart::default();
    let Ok(bytes) = std::fs::read(path) else { return part };
    let mut reader = Reader::new(Agent::Claude, path, true);
    let mut ids = BTreeSet::new();
    let mut turn: Option<Turn> = None;
    for line in bytes.split(|&b| b == b'\n') {
        if line.len() < 24 {
            continue;
        }
        let head = &line[..line.len().min(HEAD)];
        if find(head, b"\"type\":\"user\"") {
            // What a tool returned is in the chat as a user message.
            if find(head, b"\"tool_result\"") {
                continue;
            }
            let Ok(e) = serde_json::from_slice::<ClaudeUser>(line) else { continue };
            let Some(at) = parse_ts(&e.timestamp) else { continue };
            if e.sidechain || e.meta || e.parent_tool_use_id.is_some() {
                continue;
            }
            let Some(text) = typed(&text_of(&e.message.content)) else { continue };
            end_turn(&mut part, turn.take(), "claude");
            if !e.uuid.is_empty() {
                let id = fnv(&e.uuid);
                if seen.contains(&id) {
                    continue; // a copy: its turn stays uncounted too
                }
                ids.insert(id);
            }
            if is_temp(&e.cwd) {
                turn = Some(Turn { start: at, last: at, project: None, ms: 0 });
                continue;
            }
            let project = names.of(&e.cwd);
            if local(at).year() == year {
                count(&text, &mut part.words);
                if let Some(s) = short(&text) {
                    *part.shorts.entry(s).or_default() += 1;
                }
            }
            add_prompt(&mut part.days, at, project.as_deref());
            turn = Some(Turn { start: at, last: at, project, ms: 0 });
        } else if find(head, b"\"role\":\"assistant\"") {
            let Ok(e) = serde_json::from_slice::<ClaudeAssistant>(line) else { continue };
            let Some(at) = parse_ts(&e.timestamp) else { continue };
            let m = e.message;
            if !m.id.is_empty() && m.usage.is_object() {
                let id = fnv(&m.id);
                if !seen.contains(&id) {
                    ids.insert(id);
                    let model = if m.model.is_empty() { Value::Null } else { Value::String(m.model) };
                    let entry = json!({ "type": "assistant", "message": { "id": m.id, "model": model, "usage": m.usage } });
                    for (model, t) in reader.tokens_in(Agent::Claude, &entry) {
                        add_tokens(&mut part.days, at, &model, &t);
                    }
                }
            }
            if !e.sidechain
                && e.parent_tool_use_id.is_none()
                && let Some(t) = turn.as_mut()
                && at > t.last
            {
                let gap = at - t.last;
                if gap <= GAP_MS {
                    add_span(&mut part.days, t.last, at, t.project.as_deref());
                    t.ms += gap;
                }
                t.last = at;
            }
        }
    }
    end_turn(&mut part, turn.take(), "claude");
    part.ids = ids.into_iter().collect();
    part
}

/// One Codex session log. Codex says how long each turn took (`duration_ms`), so its time is exact.
fn scan_codex(path: &Path, names: &mut Names, year: i32) -> FilePart {
    let mut part = FilePart::default();
    let Ok(mut log) = open_codex_log(path) else { return part };
    let mut reader = Reader::new(Agent::Codex, path, true);
    let (mut project, mut temp) = (None::<String>, false);
    // Older versions log what you typed as an event; newer ones only as the conversation's own message.
    let (mut events, mut items) = (Vec::new(), Vec::new());
    let mut line = Vec::new();
    loop {
        line.clear();
        // A damaged log counts up to where it can be read.
        if log.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
            break;
        }
        if line.len() < 24 {
            continue;
        }
        let head = &line[..line.len().min(HEAD)];
        let event = |w: &[u8]| find(head, b"\"type\":\"event_msg\"") && find(head, w);
        let wanted = find(head, b"\"type\":\"session_meta\"")
            || find(head, b"\"type\":\"turn_context\"")
            || event(b"\"token_count\"")
            || event(b"\"task_complete\"")
            || event(b"\"turn_aborted\"")
            || event(b"\"user_message\"")
            || (find(head, b"\"type\":\"response_item\"") && find(head, b"\"role\":\"user\""));
        if !wanted {
            continue;
        }
        let Ok(entry) = serde_json::from_slice::<Value>(&line) else { continue };
        let Some(at) = entry["timestamp"].as_str().and_then(parse_ts) else { continue };
        let payload = &entry["payload"];
        if entry["type"] == "session_meta"
            && let Some(id) = payload["id"].as_str()
            && part.thread.is_empty()
        {
            part.thread = id.to_owned();
            part.helper = payload["source"].get("subagent").is_some();
        }
        if matches!(entry["type"].as_str(), Some("session_meta" | "turn_context"))
            && let Some(cwd) = payload["cwd"].as_str()
        {
            project = names.of(cwd);
            temp = is_temp(cwd);
        }
        for (model, t) in reader.tokens_in(Agent::Codex, &entry) {
            add_tokens(&mut part.days, at, &model, &t);
        }
        match (entry["type"].as_str(), payload["type"].as_str()) {
            (Some("event_msg"), Some("task_complete" | "turn_aborted")) => {
                if let Some(d) = payload["duration_ms"].as_u64().filter(|d| *d > 0) {
                    let start = at.saturating_sub(d);
                    add_span(&mut part.days, start, at, project.as_deref());
                    end_turn(&mut part, Some(Turn { start, last: at, project: project.clone(), ms: d }), "codex");
                }
            }
            (Some("event_msg"), Some("user_message")) => events.push((at, payload["message"].as_str().unwrap_or("").to_owned(), project.clone(), temp)),
            (Some("response_item"), _) if payload["role"] == "user" => items.push((at, text_of(&payload["content"]), project.clone(), temp)),
            _ => {}
        }
    }
    for (at, text, project, temp) in if events.is_empty() { items } else { events } {
        let Some(text) = typed(&text).filter(|_| !temp) else { continue };
        if local(at).year() == year {
            count(&text, &mut part.words);
            if let Some(s) = short(&text) {
                *part.shorts.entry(s).or_default() += 1;
            }
        }
        add_prompt(&mut part.days, at, project.as_deref());
    }
    part
}

/// Claude Code's prompt history (`history.jsonl`): every prompt you typed in its terminal, with its time and folder.
fn read_history(path: &Path, names: &mut Names, year: i32) -> Vec<Prompt> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    let mut out = Vec::new();
    for line in text.lines() {
        let Ok(e) = serde_json::from_str::<Value>(line) else { continue };
        let Some(at) = e["timestamp"].as_u64() else { continue };
        if local(at).year() != year {
            continue;
        }
        let cwd = e["project"].as_str().unwrap_or("");
        let Some(text) = typed(&without_placeholders(e["display"].as_str().unwrap_or(""))).filter(|_| !is_temp(cwd)) else { continue };
        let mut words = Words::default();
        count(&text, &mut words);
        out.push(Prompt { at, words, short: short(&text), project: names.of(cwd), session: e["sessionId"].as_str().unwrap_or("").to_owned() });
    }
    out
}

/// The oldest dated session Codex keeps (`sessions/YYYY/MM/DD`, archived ones named `rollout-YYYY-MM-DD...`).
fn codex_first(root: &Path) -> Option<String> {
    let oldest = |dir: &Path| -> Option<String> {
        std::fs::read_dir(dir).ok()?.flatten().filter_map(|e| e.file_name().to_str().map(str::to_owned)).filter(|n| n.chars().all(|c| c.is_ascii_digit())).min()
    };
    let sessions = root.join("sessions");
    let from_folders = oldest(&sessions).and_then(|y| {
        let m = oldest(&sessions.join(&y))?;
        let d = oldest(&sessions.join(&y).join(&m))?;
        Some(format!("{y}-{m}-{d}"))
    });
    let archived = std::fs::read_dir(root.join("archived_sessions"))
        .ok()
        .into_iter()
        .flat_map(|r| r.flatten())
        .filter_map(|e| e.file_name().to_str().and_then(|n| n.strip_prefix("rollout-").map(|r| r.get(..10).unwrap_or("").to_owned())))
        .filter(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok())
        .min();
    [from_folders, archived].into_iter().flatten().min()
}

// ----------------------------------------------------------------------------------------------- Codex's database

/// One Codex chat as its database keeps it.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct DbThread {
    id: String,
    project: Option<String>,
    model: String,
    /// Everything it used, every kind together (once its log is gone Codex keeps no split).
    tokens: u64,
    created: u64,
    /// A helper (a reviewer, an agent another chat started): its time is inside its chat's, its prompts aren't yours.
    helper: bool,
    /// Run by a script or another agent (`codex exec`): its prompts aren't typed.
    scripted: bool,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct DbTurn {
    thread: String,
    start: u64,
    ms: u64,
}

/// A prompt, counted (its text is gone).
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
struct DbPrompt {
    thread: String,
    at: u64,
    words: Words,
    short: Option<String>,
}

/// What Codex's database says about the year. Codex moved its chats from logs into SQLite (`state_N.sqlite` for the
/// chats, `thread_history_N.sqlite` for their turns and messages) and keeps only recent logs, so this is most of it.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct CodexDb {
    /// The databases' sizes and times when read, so an unchanged one isn't read again.
    key: String,
    threads: Vec<DbThread>,
    turns: Vec<DbTurn>,
    prompts: Vec<DbPrompt>,
    /// Its first chat ever.
    first: Option<String>,
}

/// Codex's newest database of a kind: the number in `state_5.sqlite` goes up with its schema.
fn newest_db(root: &Path, stem: &str) -> Option<PathBuf> {
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let n: u32 = name.strip_prefix(stem)?.strip_prefix('_')?.strip_suffix(".sqlite")?.parse().ok()?;
            Some((n, e.path()))
        })
        .max_by_key(|(n, _)| *n)
        .map(|(_, p)| p)
}

/// Sizes and times of the databases and their write-ahead logs.
fn db_key(paths: &[&Path]) -> String {
    paths
        .iter()
        .flat_map(|p| [p.to_path_buf(), PathBuf::from(format!("{}-wal", p.display()))])
        .map(|p| std::fs::metadata(&p).map_or_else(|_| "-".to_owned(), |m| format!("{}:{}", m.len(), mtime_ms(&m))))
        .collect::<Vec<_>>()
        .join(",")
}

/// Opens a database to read, never to write. Codex may be running and writing it; reading alongside is what SQLite's
/// write-ahead log is for. One left without its shared-memory file (Codex closed) is read as the file stands.
fn open_db(path: &Path) -> Option<rusqlite::Connection> {
    use rusqlite::{Connection, OpenFlags};
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI;
    let usable = |c: Connection| {
        let _ = c.busy_timeout(std::time::Duration::from_millis(800));
        c.query_row("select count(*) from sqlite_master", [], |r| r.get::<_, i64>(0)).ok().map(|_| c)
    };
    Connection::open_with_flags(path, flags).ok().and_then(usable).or_else(|| {
        let mut p = path.to_string_lossy().replace('\\', "/");
        if !p.starts_with('/') {
            p.insert(0, '/');
        }
        let p: String = p.chars().map(|c| match c { ' ' => "%20".to_owned(), '%' => "%25".to_owned(), '?' => "%3F".to_owned(), '#' => "%23".to_owned(), c => c.to_string() }).collect();
        Connection::open_with_flags(format!("file://{p}?immutable=1"), flags).ok().and_then(usable)
    })
}

fn columns(c: &rusqlite::Connection, table: &str) -> HashSet<String> {
    let Ok(mut st) = c.prepare(&format!("pragma table_info(\"{table}\")")) else { return HashSet::new() };
    st.query_map([], |r| r.get::<_, String>(1)).map(|rows| rows.flatten().collect()).unwrap_or_default()
}

/// Seconds or milliseconds since the epoch, as milliseconds (Codex keeps both, in different tables).
fn as_ms(v: i64) -> u64 {
    let v = v.max(0) as u64;
    if v < 100_000_000_000 { v * 1000 } else { v }
}

/// Reads Codex's database, or keeps `cached` when nothing changed. Every query checks its columns first: a newer
/// Codex that renames one leaves that part out instead of failing the year.
/// `parts` names the chat each later part of a long one belongs to (`part_of`).
fn read_codex_db(root: &Path, parts: &HashMap<String, String>, names: &mut Names, year: i32, jan1: u64, cached: Option<CodexDb>) -> CodexDb {
    let state = newest_db(root, "state");
    let history = newest_db(root, "thread_history");
    let both: Vec<&Path> = [state.as_deref(), history.as_deref()].into_iter().flatten().collect();
    if both.is_empty() {
        return CodexDb::default();
    }
    let key = format!("{year}|{}", db_key(&both));
    if let Some(c) = cached.filter(|c| c.key == key) {
        return c;
    }
    let mut out = CodexDb { key, ..CodexDb::default() };
    if let Some(c) = state.as_deref().and_then(open_db) {
        let cols = columns(&c, "threads");
        if ["id", "created_at", "cwd", "source"].iter().all(|k| cols.contains(*k)) {
            let or_null = |k: &str| if cols.contains(k) { k.to_owned() } else { "NULL".to_owned() };
            let sql = format!("select id, created_at, cwd, source, {}, {}, {} from threads", or_null("tokens_used"), or_null("model"), or_null("agent_role"));
            if let Ok(mut st) = c.prepare(&sql) {
                let rows = st.query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<i64>>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?))
                });
                for (id, created, cwd, source, tokens, model, role) in rows.into_iter().flatten().flatten() {
                    let (cwd, source) = (cwd.unwrap_or_default(), source.unwrap_or_default());
                    out.threads.push(DbThread {
                        project: if is_temp(&cwd) { None } else { names.of(&cwd) },
                        model: model.unwrap_or_default(),
                        tokens: tokens.unwrap_or(0).max(0) as u64,
                        created: created.map_or(0, as_ms),
                        helper: source.contains("subagent") || role.is_some_and(|r| !r.is_empty()),
                        scripted: source == "exec",
                        id,
                    });
                }
            }
        }
        if columns(&c, "thread_spawn_edges").contains("child_thread_id")
            && let Ok(mut st) = c.prepare("select child_thread_id from thread_spawn_edges")
        {
            let children: HashSet<String> = st.query_map([], |r| r.get::<_, String>(0)).into_iter().flatten().flatten().collect();
            for t in out.threads.iter_mut().filter(|t| children.contains(&t.id)) {
                t.helper = true;
            }
        }
    }
    out.first = out.threads.iter().map(|t| t.created).filter(|c| *c > 0).min().map(date_of);
    let chat = |thread: String| parts.get(&thread).cloned().unwrap_or(thread);
    let not_yours: HashSet<String> = out.threads.iter().filter(|t| t.helper || t.scripted).map(|t| t.id.clone()).collect();
    if let Some(c) = history.as_deref().and_then(open_db) {
        // A turn whose start wasn't recorded (about one in seven) starts when it ended less how long it took, or at its
        // first message.
        let tc = columns(&c, "thread_turns");
        let first_item = if tc.contains("turn_id") && columns(&c, "thread_items").contains("turn_id") {
            "(select min(i.created_at_ms) from thread_items i where i.thread_id = t.thread_id and i.turn_id = t.turn_id)"
        } else {
            "NULL"
        };
        let ended = if tc.contains("completed_at") { "t.completed_at" } else { "NULL" };
        // A turn nested in another (Codex records steering and helpers' turns inside the turn that holds them) is
        // already in that turn's time.
        let root = if tc.contains("root_turn_id") && tc.contains("turn_id") { "where t.root_turn_id is null or t.root_turn_id = t.turn_id" } else { "" };
        let sql = format!("select t.thread_id, t.started_at, {ended}, t.duration_ms, case when t.started_at is null and {ended} is null then {first_item} end from thread_turns t {root}");
        if ["thread_id", "started_at", "duration_ms"].iter().all(|k| tc.contains(*k))
            && let Ok(mut st) = c.prepare(&sql)
        {
            let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, Option<i64>>(2)?, r.get::<_, Option<i64>>(3)?, r.get::<_, Option<i64>>(4)?)));
            // A forked chat starts with its parent's turns, times and all: each counts once.
            let mut seen = HashSet::new();
            for (thread, started, completed, ms, first) in rows.into_iter().flatten().flatten() {
                let ms = ms.unwrap_or(0).max(0) as u64;
                let Some(start) = started.map(as_ms).or_else(|| completed.map(|c| as_ms(c).saturating_sub(ms))).or_else(|| first.map(as_ms)) else { continue };
                if start + 86_400_000 >= jan1 && seen.insert((start, ms)) {
                    out.turns.push(DbTurn { thread: chat(thread), start, ms });
                }
            }
        }
        let ic = columns(&c, "thread_items");
        let id = if ic.contains("item_id") { "item_id" } else { "NULL" };
        if ["thread_id", "item_type", "created_at_ms", "item_json"].iter().all(|k| ic.contains(*k))
            && let Ok(mut st) = c.prepare(&format!("select thread_id, created_at_ms, item_json, {id} from thread_items where item_type = 'userMessage' order by created_at_ms"))
        {
            // A forked chat copies its parent's messages under the same ids (and the time of the fork): each counts
            // once, at its first time.
            let mut seen = HashSet::new();
            for (thread, at, json, item) in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?))).into_iter().flatten().flatten() {
                if item.is_some_and(|i| !seen.insert(i)) {
                    continue;
                }
                let (at, thread) = (as_ms(at), chat(thread));
                if at < jan1 || not_yours.contains(&thread) {
                    continue;
                }
                let Some(text) = serde_json::from_str::<Value>(&json).ok().and_then(|v| typed(&text_of(&v["content"]))) else { continue };
                let mut words = Words::default();
                if local(at).year() == year {
                    count(&text, &mut words);
                }
                out.prompts.push(DbPrompt { thread, at, words, short: short(&text) });
            }
        }
    }
    out
}

/// The Claude desktop app's agent sessions (`local-agent-mode-sessions`): each keeps an audit stream, and most also a
/// Claude Code transcript of the same work under its own `.claude`. The transcript is read where there is one, the
/// audit stream only where there isn't, so no session counts twice.
fn desktop_sessions(root: &Path, since: u64) -> Vec<(PathBuf, u64, u64)> {
    let mut all = Vec::new();
    jsonl_under(root, since, &mut all);
    let with_transcript: HashSet<PathBuf> = all
        .iter()
        .filter_map(|(p, ..)| {
            let s = p.to_string_lossy().replace('\\', "/");
            s.find("/.claude/projects/").map(|i| PathBuf::from(&s[..i]))
        })
        .collect();
    all.into_iter()
        .filter(|(p, ..)| p.file_name().is_none_or(|n| n != "audit.jsonl") || p.parent().is_none_or(|d| !with_transcript.contains(&PathBuf::from(d.to_string_lossy().replace('\\', "/")))))
        .collect()
}

/// Where each agent keeps its files.
pub struct Roots {
    pub claude: PathBuf,
    pub codex: PathBuf,
    /// The Claude desktop app's agent sessions: %APPDATA%\Claude on Windows, ~/Library/Application Support/Claude on a
    /// Mac, ~/.config/Claude on Linux.
    pub desktop: PathBuf,
    pub cache: PathBuf,
}

impl Roots {
    pub fn here() -> Self {
        let dir = |a: Agent| a.config_path(None).parent().map(Path::to_path_buf).unwrap_or_default();
        let desktop = dirs::config_dir().unwrap_or_default().join("Claude").join("local-agent-mode-sessions");
        Roots { claude: dir(Agent::Claude), codex: dir(Agent::Codex), desktop, cache: data_dir().join("stats").join("wrapped-scan.json") }
    }
}

/// Reads the year from the logs: the ones that changed since the last look, and the rest from the cache. Takes a
/// while the first time, so it runs off the main thread and without the core's lock.
pub fn read_logs(roots: &Roots, year: i32) -> Logs {
    let _one = SCANNING.lock().unwrap_or_else(|e| e.into_inner());
    let jan1 = Local.with_ymd_and_hms(year, 1, 1, 0, 0, 0).single().map_or(0, |t| t.timestamp_millis() as u64);
    let mut cache: Cache = std::fs::read(&roots.cache).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if cache.version != CACHE_VERSION || cache.year != year {
        cache = Cache { version: CACHE_VERSION, year, ..Cache::default() };
    }
    let mut names = Names::new();
    let mut changed = false;
    let mut kept = BTreeMap::new();

    let mut take = |files: Vec<(PathBuf, u64, u64)>, agent: Agent, names: &mut Names| -> Vec<FilePart> {
        let mut files = files;
        files.sort_by_key(|f| (f.2, f.0.clone()));
        let mut seen = HashSet::new();
        let mut parts = Vec::new();
        for (path, size, mtime) in files {
            let key = path.to_string_lossy().into_owned();
            let known = cache.files.remove(&key).filter(|p| p.size == size && p.mtime == mtime);
            // Packing a log changes its name and size, not its time or what's in it.
            let known = known.or_else(|| {
                let mut p = cache.files.remove(key.strip_suffix(".zst")?).filter(|p| p.mtime.abs_diff(mtime) < 2)?;
                (p.size, p.mtime, changed) = (size, mtime, true);
                Some(p)
            });
            let part = match known {
                Some(p) => p,
                None => {
                    changed = true;
                    let mut p = if agent == Agent::Claude { scan_claude(&path, &seen, names, year) } else { scan_codex(&path, names, year) };
                    p.size = size;
                    p.mtime = mtime;
                    p
                }
            };
            seen.extend(part.ids.iter().copied());
            let mut part = part;
            part.desktop = path.starts_with(&roots.desktop);
            parts.push(part.clone());
            kept.insert(key, part);
        }
        parts
    };

    let mut claude_files = Vec::new();
    jsonl_under(&roots.claude.join("projects"), jan1, &mut claude_files);
    // Claude Code names each chat log after its session: the prompt history's prompts from those sessions are in them.
    let logged: HashSet<String> = claude_files.iter().filter_map(|(p, ..)| p.file_stem().map(|s| s.to_string_lossy().into_owned())).collect();
    claude_files.extend(desktop_sessions(&roots.desktop, jan1));
    let claude = take(claude_files, Agent::Claude, &mut names);
    let mut codex_files = Vec::new();
    codex_logs(&roots.codex.join("sessions"), jan1, &mut codex_files);
    codex_logs(&roots.codex.join("archived_sessions"), jan1, &mut codex_files);
    let codex_parts = codex_files.iter().filter_map(|(p, ..)| part_of(p)).collect();
    let codex = take(codex_files, Agent::Codex, &mut names);
    let cached_db = cache.codex_db.take();
    let codex_db = read_codex_db(&roots.codex, &codex_parts, &mut names, year, jan1, cached_db.clone());
    changed |= cached_db.is_none_or(|c| c.key != codex_db.key);

    // A log that's gone is dropped from the cache too.
    if changed || !cache.files.is_empty() {
        let out = Cache { version: CACHE_VERSION, year, files: kept, codex_db: Some(codex_db.clone()) };
        if let Ok(bytes) = serde_json::to_vec(&out) {
            let _ = write_atomic(&roots.cache, &bytes);
        }
    }

    let stats: StatsCache = std::fs::read(roots.claude.join("stats-cache.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let claude_first = stats.first_session_date.as_deref().and_then(parse_ts).map(date_of);
    Logs {
        year,
        claude,
        codex,
        history: read_history(&roots.claude.join("history.jsonl"), &mut names, year).into_iter().filter(|p| p.session.is_empty() || !logged.contains(&p.session)).collect(),
        stats,
        claude_first,
        codex_first: codex_first(&roots.codex),
        codex_db,
    }
}

// ------------------------------------------------------------------------------------------------------ the year

/// Per day, per agent.
type Grid = BTreeMap<String, BTreeMap<&'static str, DayPart>>;
/// What Moonlet saw of an agent that day, where its logs have nothing: tokens, output and value, by agent.
type Seen = (BTreeMap<String, u64>, BTreeMap<String, u64>, BTreeMap<String, f64>);
/// A project's year: time by agent, prompts and the days it was worked on.
type ProjectSum<'a> = (BTreeMap<&'a str, u64>, u32, BTreeSet<String>);

/// A log's days into the grid; `tokens_only` for a chat whose time and prompts come from elsewhere (Codex's database).
fn merge_days(grid: &mut Grid, agent: &'static str, days: &BTreeMap<String, DayPart>, from: &str, to: &str, tokens_only: bool) {
    for (date, d) in days.iter().filter(|(date, _)| date.as_str() >= from && date.as_str() <= to) {
        let cell = grid.entry(date.clone()).or_default().entry(agent).or_default();
        for (m, t) in &d.tokens {
            cell.tokens.entry(m.clone()).or_default().add(t);
        }
        if tokens_only {
            continue;
        }
        cell.ms += d.ms;
        cell.prompts += d.prompts;
        for h in 0..24 {
            cell.hour_ms[h] += d.hour_ms[h];
            cell.hour_prompts[h] += d.hour_prompts[h];
        }
        for (p, (ms, n)) in &d.projects {
            let e = cell.projects.entry(p.clone()).or_default();
            e.0 += ms;
            e.1 += n;
        }
    }
}

fn span(dates: impl Iterator<Item = String>) -> Option<(String, String)> {
    let mut all: Vec<String> = dates.collect();
    all.sort();
    Some((all.first()?.clone(), all.last()?.clone()))
}

/// The year, from the logs and Moonlet's own history (`summaries`, every day it has, at today's prices).
pub fn build(logs: &Logs, summaries: &[DaySummary], prices: &Prices, to: &str) -> Year {
    let year = logs.year;
    let from = format!("{year}-01-01");
    let mut grid: Grid = BTreeMap::new();
    let mut words = Words::default();
    let mut sources = Vec::new();
    let mut longest: Option<Longest> = None;
    let mut keep_longest = |l: &Option<Longest>| {
        if let Some(l) = l.as_ref().filter(|l| l.date.as_str() >= from.as_str() && l.date.as_str() <= to)
            && longest.as_ref().is_none_or(|b| l.ms > b.ms)
        {
            longest = Some(l.clone());
        }
    };

    let mut shorts: BTreeMap<String, u32> = BTreeMap::new();
    let mut add_shorts = |m: &BTreeMap<String, u32>| {
        for (k, v) in m {
            *shorts.entry(k.clone()).or_default() += v;
        }
    };
    // A Codex chat in its database has its time and prompts counted from there; its log, while it's still here, gives
    // only its tokens (split by kind, which the database doesn't keep). So does a helper's log.
    let db = &logs.codex_db;
    let in_db: HashSet<&str> = db.turns.iter().map(|t| t.thread.as_str()).chain(db.prompts.iter().map(|p| p.thread.as_str())).collect();
    for (agent, parts, kind) in [("claude", &logs.claude, "chats"), ("codex", &logs.codex, "sessions")] {
        for p in parts.iter() {
            let tokens_only = agent == "codex" && (p.helper || in_db.contains(p.thread.as_str()));
            merge_days(&mut grid, agent, &p.days, &from, to, tokens_only);
            if !tokens_only {
                words.add(&p.words);
                add_shorts(&p.shorts);
                keep_longest(&p.longest);
            }
        }
        if let Some((a, b)) = span(grid.iter().filter(|(_, c)| c.get(agent).is_some_and(|d| d.prompts > 0 || !d.tokens.is_empty())).map(|(d, _)| d.clone())) {
            sources.push(YearSource { agent: agent.into(), kind: kind.into(), from: a, to: b });
        }
    }

    // Codex's database: every turn's time (a helper's is inside its chat's), every prompt you typed, and the tokens of
    // chats whose logs are gone, split as the logs still here split theirs.
    let threads: HashMap<&str, &DbThread> = db.threads.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut db_days: BTreeMap<String, DayPart> = BTreeMap::new();
    for t in db.turns.iter().filter(|t| t.ms > 0 && !threads.get(t.thread.as_str()).is_some_and(|x| x.helper)) {
        let project = threads.get(t.thread.as_str()).and_then(|x| x.project.clone());
        add_span(&mut db_days, t.start, t.start + t.ms, project.as_deref());
        keep_longest(&Some(Longest { ms: t.ms, date: date_of(t.start), project: project.unwrap_or_default(), agent: "codex".into() }));
    }
    for p in &db.prompts {
        add_prompt(&mut db_days, p.at, threads.get(p.thread.as_str()).and_then(|x| x.project.as_deref()));
        words.add(&p.words);
        if let Some(s) = p.short.as_ref().filter(|_| local(p.at).year() == year) {
            *shorts.entry(s.clone()).or_default() += 1;
        }
    }
    let logged: HashSet<&str> = logs.codex.iter().map(|p| p.thread.as_str()).filter(|t| !t.is_empty()).collect();
    let split = {
        let mut all = Tokens::default();
        for p in &logs.codex {
            for d in p.days.values() {
                for t in d.tokens.values() {
                    all.add(t);
                }
            }
        }
        let total = (all.input + all.cache_read + all.cache_write + all.output) as f64;
        if total > 1e6 { [all.input as f64 / total, (all.cache_read + all.cache_write) as f64 / total, all.output as f64 / total] } else { CODEX_SPLIT }
    };
    let mut by_thread: HashMap<&str, Vec<&DbTurn>> = HashMap::new();
    for t in &db.turns {
        by_thread.entry(t.thread.as_str()).or_default().push(t);
    }
    let mut totals_days = Vec::new();
    for th in db.threads.iter().filter(|t| t.tokens > 0 && !logged.contains(t.id.as_str())) {
        // Spread over its turns by how long each took (a chat without turns: on the day it started).
        let turns = by_thread.get(th.id.as_str()).cloned().unwrap_or_default();
        let weight: u64 = turns.iter().map(|t| t.ms.max(1)).sum();
        let at: Vec<(u64, f64)> = if turns.is_empty() { vec![(th.created, 1.0)] } else { turns.iter().map(|t| (t.start, t.ms.max(1) as f64 / weight as f64)).collect() };
        let model = if th.model.is_empty() { "gpt-5".to_owned() } else { th.model.clone() };
        for (when, share) in at {
            let n = th.tokens as f64 * share;
            let t = Tokens { input: (n * split[0]).round() as u64, cache_read: (n * split[1]).round() as u64, cache_write: 0, cache_write_1h: 0, output: (n * split[2]).round() as u64 };
            add_tokens(&mut db_days, when, &model, &t);
            totals_days.push(date_of(when));
        }
    }
    merge_days(&mut grid, "codex", &db_days, &from, to, false);
    // Agents at once, for days before Moonlet: the most Codex chats with a turn running at the same moment.
    let mut at_once: BTreeMap<String, u32> = BTreeMap::new();
    {
        let mut edges: BTreeMap<String, Vec<(u64, i32)>> = BTreeMap::new();
        for t in db.turns.iter().filter(|t| t.ms > 0 && !threads.get(t.thread.as_str()).is_some_and(|x| x.helper)) {
            let e = edges.entry(date_of(t.start)).or_default();
            e.push((t.start, 1));
            e.push((t.start + t.ms, -1));
        }
        for (date, mut e) in edges {
            e.sort();
            let (mut now, mut most) = (0i32, 0i32);
            for (_, k) in e {
                now += k;
                most = most.max(now);
            }
            at_once.insert(date, most.max(0) as u32);
        }
    }
    if let Some((a, b)) = span(db_days.keys().filter(|d| d.as_str() >= from.as_str() && d.as_str() <= to).cloned()) {
        sources.push(YearSource { agent: "codex".into(), kind: "database".into(), from: a, to: b });
    }
    if let Some((a, b)) = span(totals_days.into_iter().filter(|d| d.as_str() >= from.as_str() && d.as_str() <= to)) {
        sources.push(YearSource { agent: "codex".into(), kind: "totals".into(), from: a, to: b });
    }

    // Claude Code's prompt history fills in the chats whose logs are gone (read_logs keeps only those), and its stats
    // file the days whose logs are gone: by day, against Claude Code's own logs (the desktop app's aren't in its stats).
    let mut filled = Vec::new();
    for p in &logs.history {
        let date = date_of(p.at);
        if date.as_str() > to {
            continue;
        }
        let cell = grid.entry(date.clone()).or_default().entry("claude").or_default();
        cell.prompts += 1;
        cell.hour_prompts[local(p.at).hour() as usize] += 1;
        if let Some(name) = &p.project {
            cell.projects.entry(name.clone()).or_default().1 += 1;
        }
        words.add(&p.words);
        if let Some(s) = &p.short {
            *shorts.entry(s.clone()).or_default() += 1;
        }
        filled.push(date);
    }
    if let Some((a, b)) = span(filled.into_iter()) {
        sources.push(YearSource { agent: "claude".into(), kind: "prompts".into(), from: a, to: b });
    }
    let tokened: BTreeSet<String> = logs.claude.iter().filter(|p| !p.desktop).flat_map(|p| p.days.iter().filter(|(_, d)| !d.tokens.is_empty()).map(|(k, _)| k.clone())).collect();
    let mut stat_days = Vec::new();
    for day in &logs.stats.daily_model_tokens {
        if day.date < from || day.date.as_str() > to || tokened.contains(&day.date) {
            continue;
        }
        let cell = grid.entry(day.date.clone()).or_default().entry("claude").or_default();
        for (model, n) in &day.tokens_by_model {
            // Its daily figure is input and output together; the year's totals per model say how that splits.
            let Some(u) = logs.stats.model_usage.get(model).copied() else { continue };
            let base = (u.input_tokens + u.output_tokens).max(1) as f64;
            let share = |k: u64| (*n as f64 * k as f64 / base).round() as u64;
            let t = Tokens { input: share(u.input_tokens), cache_write: share(u.cache_creation_input_tokens), cache_write_1h: 0, cache_read: share(u.cache_read_input_tokens), output: share(u.output_tokens) };
            cell.tokens.entry(normalize(model)).or_default().add(&t);
        }
        stat_days.push(day.date.clone());
    }
    if let Some((a, b)) = span(stat_days.into_iter()) {
        sources.push(YearSource { agent: "claude".into(), kind: "stats".into(), from: a, to: b });
    }

    // Days with prompts but no time: the prompts at the agent's usual turn length.
    let usual = |parts: &[FilePart]| {
        let (n, ms) = parts.iter().fold((0u64, 0u64), |(n, ms), p| (n + u64::from(p.turns), ms + p.turn_ms));
        if n >= 20 { ms / n } else { TURN_MS }
    };
    let turn_of = |agent: &str| if agent == "codex" { usual(&logs.codex[..]) } else { usual(&logs.claude[..]) };
    let mut estimated: BTreeSet<String> = BTreeSet::new();
    for (date, cells) in grid.iter_mut() {
        for (agent, cell) in cells.iter_mut() {
            if cell.ms == 0 && cell.prompts > 0 {
                let each = turn_of(agent);
                let scale = (MAX_ESTIMATE_MS as f64 / (each * u64::from(cell.prompts)) as f64).min(1.0);
                let each = (each as f64 * scale) as u64;
                for h in 0..24 {
                    cell.hour_ms[h] = u64::from(cell.hour_prompts[h]) * each;
                }
                cell.ms = cell.hour_ms.iter().sum();
                for v in cell.projects.values_mut() {
                    v.0 = u64::from(v.1) * each;
                }
                estimated.insert(date.clone());
            }
        }
    }

    // Moonlet's own history: what it measured, and Grok Build, which keeps no log to read.
    let mine: BTreeMap<&str, &DaySummary> = summaries.iter().map(|d| (d.date.as_str(), d)).collect();
    let mut cursor_ms: BTreeMap<String, u64> = BTreeMap::new();
    let mut extra: BTreeMap<String, Seen> = BTreeMap::new();
    let (mut approvals, mut approval_ms, mut fastest) = (0u32, 0u64, 0u64);
    for s in summaries.iter().filter(|d| d.date.as_str() >= from.as_str() && d.date.as_str() <= to) {
        approvals += s.approvals;
        approval_ms += s.approval_ms;
        if s.fastest_approval_ms > 0 && (fastest == 0 || s.fastest_approval_ms < fastest) {
            fastest = s.fastest_approval_ms;
        }
        if s.longest_turn_ms > 0 {
            keep_longest(&Some(Longest { ms: s.longest_turn_ms, date: s.date.clone(), project: s.longest_turn_project.clone(), agent: String::new() }));
        }
        let cells = grid.entry(s.date.clone()).or_default();
        for (agent, ms) in &s.agent_ms {
            let id: &'static str = match agent.as_str() {
                "claude" => "claude",
                "codex" => "codex",
                "cursor" => "cursor",
                _ => continue,
            };
            let cell = cells.entry(id).or_default();
            if *ms > cell.ms {
                cell.ms = *ms;
                cell.hour_ms = s.hour_ms.get(agent).copied().unwrap_or_default();
                estimated.remove(&s.date);
            }
            if id == "cursor" {
                *cursor_ms.entry(s.date.clone()).or_default() += ms;
            }
        }
        // Tokens Moonlet saw, for an agent whose logs have none that day (Grok Build always).
        let e = extra.entry(s.date.clone()).or_default();
        for (agent, mix) in &s.mix {
            if cells.get(agent.as_str()).is_some_and(|c| !c.tokens.is_empty()) {
                continue;
            }
            e.0.insert(agent.clone(), mix.input + mix.cache_read + mix.cache_write + mix.output);
            e.1.insert(agent.clone(), mix.output);
            e.2.insert(agent.clone(), s.cost.get(agent).copied().unwrap_or_default());
        }
        for p in s.projects.iter().filter(|p| p.agent == "cursor") {
            cells.entry("cursor").or_default().projects.entry(p.name.clone()).or_default().0 += p.ms;
        }
    }
    if let Some((a, b)) = span(summaries.iter().filter(|d| d.date.as_str() >= from.as_str() && d.date.as_str() <= to).map(|d| d.date.clone())) {
        sources.push(YearSource { agent: String::new(), kind: "moonlet".into(), from: a, to: b });
    }

    // Prices, once per model.
    let mut unpriced = BTreeSet::new();
    let mut price_of: HashMap<String, Option<crate::prices::Price>> = HashMap::new();
    let mut value = |model: &str, t: &Tokens| -> f64 {
        match *price_of.entry(model.to_owned()).or_insert_with(|| prices.lookup(model).map(|(p, _)| p)) {
            Some(p) => t.cost(&p),
            None => {
                unpriced.insert(model.to_owned());
                0.0
            }
        }
    };

    let mut days = Vec::new();
    let mut projects: BTreeMap<String, ProjectSum> = BTreeMap::new();
    let mut models: BTreeMap<(String, &str), (u64, u64, f64)> = BTreeMap::new();
    for (date, cells) in &grid {
        let mut day = YearDay { date: date.clone(), estimated: estimated.contains(date), ..YearDay::default() };
        let mut day_projects: BTreeMap<&str, (u64, u32)> = BTreeMap::new();
        for (agent, cell) in cells {
            let a = (*agent).to_owned();
            if cell.ms > 0 {
                day.ms.insert(a.clone(), cell.ms);
            }
            if cell.prompts > 0 {
                day.prompts.insert(a.clone(), cell.prompts);
            }
            for h in 0..24 {
                day.hour_ms[h] += cell.hour_ms[h];
            }
            let (mut all, mut out, mut cost) = (0u64, 0u64, 0.0f64);
            for (model, t) in &cell.tokens {
                let total = t.input + t.cache_read + t.cache_write + t.cache_write_1h + t.output;
                let v = value(model, t);
                all += total;
                out += t.output;
                cost += v;
                let m = models.entry((model.clone(), *agent)).or_default();
                m.0 += total;
                m.1 += t.output;
                m.2 += v;
            }
            if all > 0 {
                day.tokens.insert(a.clone(), all);
                day.output.insert(a.clone(), out);
                day.cost.insert(a.clone(), cost);
            }
            for (name, (ms, n)) in &cell.projects {
                let p = projects.entry(name.clone()).or_default();
                *p.0.entry(*agent).or_default() += ms;
                p.1 += n;
                p.2.insert(date.clone());
                let d = day_projects.entry(name.as_str()).or_default();
                d.0 += ms;
                d.1 += n;
            }
        }
        if let Some((all, out, cost)) = extra.get(date) {
            for (a, v) in all {
                *day.tokens.entry(a.clone()).or_default() += v;
            }
            for (a, v) in out {
                *day.output.entry(a.clone()).or_default() += v;
            }
            for (a, v) in cost {
                *day.cost.entry(a.clone()).or_default() += v;
            }
        }
        day.max_parallel = mine.get(date.as_str()).map_or(0, |s| s.max_parallel).max(at_once.get(date).copied().unwrap_or(0));
        let mut ranked: Vec<_> = day_projects.into_iter().collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        day.projects = ranked.into_iter().take(3).map(|(n, _)| n.to_owned()).collect();
        if !day.ms.is_empty() || !day.prompts.is_empty() || !day.tokens.is_empty() {
            days.push(day);
        }
    }

    let mut projects: Vec<YearProject> = projects
        .into_iter()
        .map(|(name, (by, prompts, dates))| {
            let agent = by.iter().max_by_key(|(_, ms)| **ms).map(|(a, _)| (*a).to_owned()).unwrap_or_default();
            YearProject { name, agent, ms: by.values().sum(), prompts, days: dates.len() as u32 }
        })
        .collect();
    projects.sort_by(|a, b| b.ms.cmp(&a.ms).then(b.prompts.cmp(&a.prompts)).then(a.name.cmp(&b.name)));
    let project_count = projects.len() as u32;
    // Go-tos: sent at least three times, and none that names a project (a card can be posted).
    let named: Vec<String> = projects.iter().map(|p| p.name.to_lowercase()).filter(|n| n.len() >= 3).collect();
    let mut go_tos: Vec<GoTo> = shorts
        .into_iter()
        .filter(|(text, n)| *n >= 3 && !named.iter().any(|name| text.contains(name.as_str()) || name.split(['-', '_', ' ']).any(|w| w.len() >= 4 && text.split(' ').any(|t| t == w))))
        .map(|(text, count)| GoTo { text, count })
        .collect();
    go_tos.sort_by(|a, b| b.count.cmp(&a.count).then(a.text.cmp(&b.text)));
    // Room for the card to skip replies like "yes" (story.ts) and still have eight of your own.
    go_tos.truncate(40);
    projects.truncate(10);
    let mut models: Vec<YearModel> = models.into_iter().map(|((model, agent), (tokens, output, cost))| YearModel { model, agent: agent.into(), tokens, output, cost }).collect();
    models.sort_by(|a, b| b.output.cmp(&a.output).then(b.tokens.cmp(&a.tokens)));

    // The first session ever: what an agent recorded beats the oldest log still here.
    let oldest_log = days.first().map(|d| d.date.clone());
    let codex_first = [logs.codex_first.clone(), db.first.clone()].into_iter().flatten().min();
    let sure = [logs.claude_first.clone().map(|d| (d, "claude")), codex_first.map(|d| (d, "codex"))].into_iter().flatten().min();
    let oldest_agent = days.first().and_then(|d| d.prompts.keys().chain(d.ms.keys()).next().cloned());
    let (first_ever, first_sure, first_agent) = match (sure, oldest_log) {
        (Some((s, _)), Some(o)) if o < s => (Some(o), false, oldest_agent),
        (Some((s, a)), _) => (Some(s), true, Some(a.to_owned())),
        (None, o) => (o, false, oldest_agent),
    };

    Year {
        year,
        to: to.to_owned(),
        first_ever,
        first_sure,
        first_agent,
        project_count,
        days,
        projects,
        models,
        words,
        go_tos,
        sources,
        moonlet_since: summaries.first().map(|d| d.date.clone()),
        approvals,
        approval_ms,
        fastest_approval_ms: fastest,
        longest,
        unpriced: unpriced.into_iter().collect(),
    }
}

/// The year Wrapped is about: this one, or last year's in early January (its season runs to 15 January).
pub fn which_year(today: NaiveDate) -> (i32, String) {
    if today.month() == 1 {
        (today.year() - 1, format!("{}-12-31", today.year() - 1))
    } else {
        (today.year(), today.format("%Y-%m-%d").to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Not in the temp folder: chats there are a test's or a tool's own, and their prompts don't count.
    fn dir(name: &str) -> PathBuf {
        let d = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join("wrapped-tests").join(format!("{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A local time on a day this test picks, as RFC 3339.
    fn at(day: u32, h: u32, m: u32, s: u32) -> String {
        Local.with_ymd_and_hms(2026, 3, day, h, m, s).single().unwrap().to_rfc3339()
    }

    /// A prompt; its id comes from its time and text, so a copy of it carries the same id.
    fn user(ts: &str, text: &str, cwd: &str) -> String {
        json!({ "parentUuid": null, "isSidechain": false, "type": "user", "message": { "role": "user", "content": text }, "uuid": format!("u-{ts}-{text}"), "timestamp": ts, "cwd": cwd }).to_string()
    }

    fn assistant(ts: &str, id: &str, out: u64, side: bool) -> String {
        json!({ "parentUuid": null, "isSidechain": side, "message": { "model": "claude-opus-4-7", "id": id, "type": "message", "role": "assistant", "content": [{ "type": "text", "text": "ok" }], "usage": { "input_tokens": 10, "output_tokens": out, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0 } }, "type": "assistant", "timestamp": ts }).to_string()
    }

    fn tool_result(ts: &str) -> String {
        json!({ "parentUuid": null, "isSidechain": false, "type": "user", "message": { "role": "user", "content": [{ "tool_use_id": "t1", "type": "tool_result", "content": "a long output" }] }, "timestamp": ts }).to_string()
    }

    fn roots(base: &Path) -> Roots {
        Roots { claude: base.join("claude"), codex: base.join("codex"), desktop: base.join("desktop"), cache: base.join("moonlet").join("wrapped-scan.json") }
    }

    fn write(path: &Path, lines: &[String]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, lines.join("\n") + "\n").unwrap();
    }

    #[test]
    fn typed_leaves_out_commands_pastes_and_code() {
        assert_eq!(typed("<command-name>/model</command-name>"), None);
        assert_eq!(typed("[Request interrupted by user]"), None);
        let t = typed(&format!("please fix this\n```\nlet x = 1;\n```\n{}", "x".repeat(400))).unwrap();
        assert_eq!(t.trim(), "please fix this");
        assert_eq!(without_placeholders("look [Pasted text #1 +32 lines] why [x]"), "look  why [x]");
    }

    #[test]
    fn counts_the_words_people_type() {
        let mut w = Words::default();
        count("pls fix it, thank you. Why? WTF. fixed the fixtures, sorry, thanks", &mut w);
        assert_eq!((w.prompts, w.please, w.thanks, w.why, w.wtf, w.fix, w.sorry), (1, 1, 2, 1, 1, 2, 1));
        assert_eq!(w.typed, 12);
    }

    #[test]
    fn spans_split_at_hours_and_days() {
        let mut days = BTreeMap::new();
        let start = parse_ts(&at(3, 23, 30, 0)).unwrap();
        add_span(&mut days, start, start + 90 * 60_000, Some("p"));
        assert_eq!(days["2026-03-03"].hour_ms[23], 30 * 60_000);
        assert_eq!(days["2026-03-04"].hour_ms[0], 60 * 60_000);
        assert_eq!(days["2026-03-04"].projects["p"].0, 60 * 60_000);
    }

    #[test]
    fn claude_logs_count_time_tokens_and_prompts_once() {
        let base = dir("claude");
        let r = roots(&base);
        let project = base.join("work").join("storefront");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        let cwd = project.join("src").to_string_lossy().into_owned();
        let first = r.claude.join("projects").join("p").join("a.jsonl");
        write(
            &first,
            &[
                user(&at(3, 10, 0, 0), "please add a cart", &cwd),
                assistant(&at(3, 10, 1, 0), "m1", 100, false),
                tool_result(&at(3, 10, 2, 0)),
                // The same message again with its final usage: counted once, at its final figure.
                assistant(&at(3, 10, 3, 0), "m1", 150, false),
                // A helper's message: its tokens count, its time is inside the turn already.
                assistant(&at(3, 10, 3, 30), "h1", 40, true),
                // Twenty minutes of nothing: waiting, not working.
                assistant(&at(3, 10, 23, 0), "m2", 10, false),
                user(&at(3, 11, 0, 0), "<command-name>/clear</command-name>", &cwd),
            ],
        );
        // A resumed chat: its new file starts with the old messages.
        std::thread::sleep(std::time::Duration::from_millis(30));
        let second = r.claude.join("projects").join("p").join("b.jsonl");
        write(
            &second,
            &[
                user(&at(3, 10, 0, 0), "please add a cart", &cwd),
                assistant(&at(3, 10, 1, 0), "m1", 100, false),
                assistant(&at(3, 10, 3, 0), "m1", 150, false),
                user(&at(3, 12, 0, 0), "why", &cwd),
                assistant(&at(3, 12, 5, 0), "m3", 5, false),
            ],
        );

        let logs = read_logs(&r, 2026);
        assert_eq!(logs.claude.len(), 2);
        let year = build(&logs, &[], &Prices::load(), "2026-12-31");
        let day = &year.days[0];
        assert_eq!(day.date, "2026-03-03");
        assert_eq!(day.output["claude"], 150 + 40 + 10 + 5);
        assert_eq!(day.prompts["claude"], 2);
        // 10:00 to 10:03 (three minutes), and 12:00 to 12:05.
        assert_eq!(day.ms["claude"], 8 * 60_000);
        assert!(!day.estimated);
        assert_eq!(year.projects[0].name, "storefront");
        assert_eq!((year.words.please, year.words.why, year.words.prompts), (1, 1, 2));
        assert_eq!(year.longest.as_ref().unwrap().ms, 5 * 60_000);

        // Nothing changed: the cache answers, and the answer is the same.
        let again = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        assert_eq!(again.days[0].output["claude"], day.output["claude"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn codex_time_comes_from_its_turns() {
        let base = dir("codex");
        let r = roots(&base);
        let log = r.codex.join("sessions").join("2026").join("03").join("05").join("rollout-a.jsonl");
        let ev = |ts: &str, kind: &str, payload: Value| json!({ "timestamp": ts, "type": kind, "payload": payload }).to_string();
        write(
            &log,
            &[
                ev(&at(5, 9, 0, 0), "session_meta", json!({ "id": "s", "cwd": "/home/x/mobile-app" })),
                ev(&at(5, 9, 0, 1), "turn_context", json!({ "cwd": "/home/x/mobile-app", "model": "gpt-5.5-codex" })),
                ev(&at(5, 9, 0, 2), "response_item", json!({ "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "<environment_context>x</environment_context>" }] })),
                ev(&at(5, 9, 0, 3), "response_item", json!({ "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "please ship it" }] })),
                ev(&at(5, 9, 4, 0), "event_msg", json!({ "type": "token_count", "info": { "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 200 } } })),
                ev(&at(5, 9, 5, 0), "event_msg", json!({ "type": "task_complete", "duration_ms": 300_000 })),
            ],
        );
        let logs = read_logs(&r, 2026);
        assert_eq!(logs.codex_first.as_deref(), Some("2026-03-05"));
        let year = build(&logs, &[], &Prices::load(), "2026-12-31");
        let day = &year.days[0];
        assert_eq!(day.ms["codex"], 300_000);
        assert_eq!(day.prompts["codex"], 1);
        assert_eq!(day.output["codex"], 200);
        assert_eq!(year.words.please, 1);
        assert_eq!(year.models[0].model, normalize("gpt-5.5-codex"));
        assert!(year.first_sure);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn prompt_history_fills_only_days_the_chats_dont_cover() {
        let base = dir("history");
        let r = roots(&base);
        let chat = r.claude.join("projects").join("p").join("a.jsonl");
        write(&chat, &[user(&at(3, 10, 0, 0), "first", "/home/x/storefront"), assistant(&at(3, 10, 2, 0), "m1", 10, false)]);
        let ms = |day: u32, h: u32| parse_ts(&at(day, h, 0, 0)).unwrap();
        let history = [
            // From the chat whose log is still here ("a"): counted from the log, not again.
            json!({ "display": "please again", "timestamp": ms(3, 15), "project": "/home/x/storefront", "sessionId": "a" }),
            // From a chat whose log is gone.
            json!({ "display": "fix the [Pasted text #1 +3 lines] build", "timestamp": ms(2, 15), "project": "/home/x/storefront", "sessionId": "gone" }),
            json!({ "display": "and thanks", "timestamp": ms(2, 16), "project": "/home/x/storefront", "sessionId": "gone" }),
        ];
        write(&r.claude.join("history.jsonl"), &history.iter().map(Value::to_string).collect::<Vec<_>>());
        let stats = json!({ "firstSessionDate": at(1, 9, 0, 0), "dailyModelTokens": [{ "date": "2026-03-02", "tokensByModel": { "claude-opus-4-7": 1000 } }, { "date": "2026-03-03", "tokensByModel": { "claude-opus-4-7": 999 } }], "modelUsage": { "claude-opus-4-7": { "inputTokens": 200, "outputTokens": 800, "cacheReadInputTokens": 5000, "cacheCreationInputTokens": 0 } } });
        write(&r.claude.join("stats-cache.json"), &[stats.to_string()]);

        let logs = read_logs(&r, 2026);
        let year = build(&logs, &[], &Prices::load(), "2026-12-31");
        let (d2, d3) = (&year.days[0], &year.days[1]);
        assert_eq!((d2.date.as_str(), d3.date.as_str()), ("2026-03-02", "2026-03-03"));
        // The 3rd's chat has its log: its prompt isn't added again from the history, nor are the stats' tokens.
        assert_eq!(d3.prompts["claude"], 1);
        assert_eq!(d3.output["claude"], 10);
        // The 2nd has only the history and the stats: two prompts at the usual turn, 800 of 1,000 tokens as output.
        assert_eq!(d2.prompts["claude"], 2);
        assert!(d2.estimated);
        assert_eq!(d2.ms["claude"], 2 * TURN_MS);
        assert_eq!(d2.output["claude"], 800);
        assert_eq!(d2.tokens["claude"], 1000 + 5000);
        assert_eq!((year.words.fix, year.words.thanks, year.words.please), (1, 1, 0));
        assert_eq!(year.first_ever.as_deref(), Some("2026-03-01"));
        assert!(year.first_sure);
        assert!(year.sources.iter().any(|s| s.kind == "prompts" && s.from == "2026-03-02"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn moonlet_adds_what_only_it_measures() {
        let base = dir("moonlet");
        let r = roots(&base);
        let chat = r.claude.join("projects").join("p").join("a.jsonl");
        write(&chat, &[user(&at(3, 10, 0, 0), "go", "/home/x/storefront"), assistant(&at(3, 10, 2, 0), "m1", 10, false)]);
        let logs = read_logs(&r, 2026);
        let mut hours = [0u64; 24];
        hours[14] = 3_600_000;
        let day = DaySummary {
            date: "2026-03-03".into(),
            agent_ms: BTreeMap::from([("claude".into(), 3_600_000), ("cursor".into(), 1_800_000)]),
            hour_ms: BTreeMap::from([("claude".into(), hours), ("cursor".into(), [0; 24])]),
            max_parallel: 3,
            approvals: 4,
            fastest_approval_ms: 1200,
            ..DaySummary::default()
        };
        let year = build(&logs, &[day], &Prices::load(), "2026-12-31");
        let d = &year.days[0];
        // Moonlet measured an hour of Claude Code against the logs' two minutes: the larger wins, with its hours.
        assert_eq!(d.ms["claude"], 3_600_000);
        assert_eq!(d.hour_ms[14], 3_600_000);
        assert_eq!(d.ms["cursor"], 1_800_000);
        assert_eq!((d.max_parallel, year.approvals, year.fastest_approval_ms), (3, 4, 1200));
        assert_eq!(year.moonlet_since.as_deref(), Some("2026-03-03"));
        let _ = std::fs::remove_dir_all(&base);
    }


    #[test]
    fn short_prompts_are_what_you_type_again() {
        assert_eq!(short("Continue."), Some("continue".into()));
        assert_eq!(short("  Commit and push!  "), Some("commit and push".into()));
        assert_eq!(short("fix bug 12"), None);
        assert_eq!(short("look at src/main.rs"), None);
        assert_eq!(short("y"), None);
        assert_eq!(short("one two three four five six seven"), None);
    }

    #[test]
    fn codex_database_counts_turns_prompts_and_totals_once() {
        let base = dir("codexdb");
        let r = roots(&base);
        std::fs::create_dir_all(&r.codex).unwrap();
        let secs = |day: u32, h: u32| parse_ts(&at(day, h, 0, 0)).unwrap() / 1000;
        let state = rusqlite::Connection::open(r.codex.join("state_5.sqlite")).unwrap();
        state
            .execute_batch(
                "create table threads (id text, created_at integer, cwd text, source text, tokens_used integer, model text, agent_role text);
                 create table thread_spawn_edges (parent_thread_id text, child_thread_id text, status text);",
            )
            .unwrap();
        let thread = |id: &str, source: &str, tokens: i64| {
            state.execute("insert into threads values (?1, ?2, '/home/x/mobile-app', ?3, ?4, 'gpt-5.5-codex', NULL)", rusqlite::params![id, secs(4, 8) as i64, source, tokens]).unwrap();
        };
        thread("t1", "vscode", 1_000_000);
        thread("t2", r#"{"subagent":{"other":"guardian"}}"#, 500_000);
        thread("t3", "exec", 0);
        thread("t4", "vscode", 9_999_999);
        thread("t5", "vscode", 0);
        thread("t6", "vscode", 0);
        state.execute("insert into thread_spawn_edges values ('t1', 't5', 'done')", []).unwrap();
        drop(state);
        let hist = rusqlite::Connection::open(r.codex.join("thread_history_1.sqlite")).unwrap();
        hist.execute_batch(
            "create table thread_turns (thread_id text, turn_id text, started_at integer, completed_at integer, duration_ms integer, root_turn_id text);
             create table thread_items (thread_id text, turn_id text, item_id text, created_at_ms integer, item_json text, item_type text);",
        )
        .unwrap();
        let turn = |id: &str, n: &str, start: Option<i64>, end: Option<i64>, ms: i64| {
            hist.execute("insert into thread_turns values (?1, ?2, ?3, ?4, ?5, ?2)", rusqlite::params![id, n, start, end, ms]).unwrap();
        };
        turn("t1", "a", Some(secs(5, 10) as i64), None, 600_000);
        // No start recorded: it ended at 12:10 after ten minutes.
        turn("t1", "b", None, Some((secs(5, 12) + 600) as i64), 600_000);
        turn("t2", "c", Some(secs(5, 10) as i64), None, 300_000);
        turn("t3", "d", Some(secs(5, 14) as i64), None, 120_000);
        turn("t4", "e", Some(secs(5, 16) as i64), None, 60_000);
        turn("t5", "f", Some(secs(5, 10) as i64), None, 300_000);
        // Another chat at the same time as t1's first turn: two at once.
        turn("t6", "g", Some((secs(5, 10) + 300) as i64), None, 60_000);
        // A turn nested in t1's first: its time is already in that turn's.
        hist.execute("insert into thread_turns values ('t1', 'n', ?1, NULL, 300000, 'a')", rusqlite::params![(secs(5, 10) + 60) as i64]).unwrap();
        let item = |id: &str, n: &str, h: u32, text: &str| {
            let json = json!({ "type": "userMessage", "id": "i", "content": [{ "type": "text", "text": text }] }).to_string();
            hist.execute("insert into thread_items values (?1, ?2, ?3, ?4, ?5, 'userMessage')", rusqlite::params![id, n, format!("{id}-{n}"), (secs(5, h) * 1000) as i64, json]).unwrap();
        };
        item("t1", "a", 10, "please ship it");
        item("t1", "b", 12, "continue");
        item("t2", "c", 10, "review this diff");
        item("t3", "d", 14, "make an image");
        item("t4", "e", 16, "fix the login");
        item("t5", "f", 10, "plan the experiment");
        drop(hist);
        // t4's log is still here: its tokens come from it (by kind), its time and prompt from the database.
        let ev = |ts: &str, kind: &str, payload: Value| json!({ "timestamp": ts, "type": kind, "payload": payload }).to_string();
        write(
            &r.codex.join("sessions").join("2026").join("03").join("05").join("rollout-t4.jsonl"),
            &[
                ev(&at(5, 16, 0, 0), "session_meta", json!({ "id": "t4", "cwd": "/home/x/mobile-app" })),
                ev(&at(5, 16, 0, 1), "turn_context", json!({ "cwd": "/home/x/mobile-app", "model": "gpt-5.5-codex" })),
                ev(&at(5, 16, 0, 2), "response_item", json!({ "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "fix the login" }] })),
                ev(&at(5, 16, 1, 0), "event_msg", json!({ "type": "token_count", "info": { "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": 200 } } })),
                ev(&at(5, 16, 1, 0), "event_msg", json!({ "type": "task_complete", "duration_ms": 60_000 })),
            ],
        );
        let logs = read_logs(&r, 2026);
        let year = build(&logs, &[], &Prices::load(), "2026-12-31");
        let day = year.days.iter().find(|d| d.date == "2026-03-05").unwrap();
        // t1's two turns, t6's, the script's turn and t4's: not the helpers' (t2, t5), not the nested one, not t4's log again.
        assert_eq!(day.ms["codex"], 600_000 + 600_000 + 60_000 + 120_000 + 60_000);
        assert_eq!(day.max_parallel, 2);
        assert_eq!(day.hour_ms[12], 600_000);
        // Typed: t1's two and t4's; not the helpers', not the script's, not t4's log again.
        assert_eq!(day.prompts["codex"], 3);
        assert_eq!(year.words.please, 1);
        // t4 from its log (200); t1 and t2 from their totals at Codex's usual split (0.4% output); t3 and t5 used nothing.
        assert_eq!(day.output["codex"], 200 + 4_000 + 2_000);
        assert_eq!(year.first_ever.as_deref(), Some("2026-03-04"));
        assert!(year.sources.iter().any(|s| s.kind == "totals"));
        // Nothing changed: the database isn't read again and the year is the same.
        let again = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        assert_eq!(again.days.iter().find(|d| d.date == "2026-03-05").unwrap().output["codex"], 6_200);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// What Codex asks its helpers isn't what you typed, and their time is inside their chat's.
    #[test]
    fn a_codex_helpers_log_gives_only_its_tokens() {
        let base = dir("codexhelper");
        let r = roots(&base);
        let ev = |ts: &str, kind: &str, payload: Value| json!({ "timestamp": ts, "type": kind, "payload": payload }).to_string();
        let log = |id: &str, source: Value, output: u64| {
            let lines = [
                ev(&at(5, 9, 0, 0), "session_meta", json!({ "id": id, "cwd": "/home/x/mobile-app", "source": source })),
                ev(&at(5, 9, 0, 1), "turn_context", json!({ "cwd": "/home/x/mobile-app", "model": "gpt-5.5-codex" })),
                ev(&at(5, 9, 0, 2), "event_msg", json!({ "type": "user_message", "message": "please ship it" })),
                ev(&at(5, 9, 4, 0), "event_msg", json!({ "type": "token_count", "info": { "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": output } } })),
                ev(&at(5, 9, 5, 0), "event_msg", json!({ "type": "task_complete", "duration_ms": 300_000 })),
            ];
            write(&r.codex.join("sessions").join("2026").join("03").join("05").join(format!("rollout-{id}.jsonl")), &lines);
        };
        log("yours", json!("vscode"), 200);
        log("helper", json!({ "subagent": { "thread_spawn": { "parent_thread_id": "yours" } } }), 30);
        log("reviewer", json!({ "subagent": { "other": "guardian" } }), 4);
        let year = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        let day = &year.days[0];
        assert_eq!((day.ms["codex"], day.prompts["codex"], day.output["codex"]), (300_000, 1, 234));
        assert_eq!(year.words.please, 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Codex packs a log it's done with and keeps its time of change.
    fn pack(log: &Path) -> PathBuf {
        let packed = PathBuf::from(format!("{}.zst", log.display()));
        std::fs::write(&packed, zstd::encode_all(std::fs::File::open(log).unwrap(), 3).unwrap()).unwrap();
        let changed = std::fs::metadata(log).unwrap().modified().unwrap();
        std::fs::File::options().write(true).open(&packed).unwrap().set_modified(changed).unwrap();
        std::fs::remove_file(log).unwrap();
        packed
    }

    /// A chat Codex split in two: its first log, the one its second part has, and the turns and totals in the database.
    #[test]
    fn packed_codex_logs_count_like_the_others() {
        let base = dir("codexzst");
        let r = roots(&base);
        let day = r.codex.join("sessions").join("2026").join("03").join("05");
        let (chat, part) = ("0190aaaa-0000-7000-8000-000000000001", "0190aaaa-0000-7000-8000-000000000002");
        let ev = |ts: &str, kind: &str, payload: Value| json!({ "timestamp": ts, "type": kind, "payload": payload }).to_string();
        let log = |h: u32, output: u64| {
            [
                ev(&at(5, h, 0, 0), "session_meta", json!({ "id": chat, "cwd": "/home/x/mobile-app" })),
                ev(&at(5, h, 0, 1), "turn_context", json!({ "cwd": "/home/x/mobile-app", "model": "gpt-5.5-codex" })),
                ev(&at(5, h, 1, 0), "event_msg", json!({ "type": "token_count", "info": { "total_token_usage": { "input_tokens": 1000, "cached_input_tokens": 400, "output_tokens": output } } })),
            ]
        };
        let first = day.join(format!("rollout-2026-03-05T09-00-00-{chat}.jsonl"));
        let second = day.join(format!("rollout-2026-03-05T14-00-00-{chat}_{part}.jsonl"));
        write(&first, &log(9, 200));
        write(&second, &log(14, 30));
        let state = rusqlite::Connection::open(r.codex.join("state_5.sqlite")).unwrap();
        state.execute_batch("create table threads (id text, created_at integer, cwd text, source text, tokens_used integer, model text, agent_role text);").unwrap();
        let secs = |h: u32| (parse_ts(&at(5, h, 0, 0)).unwrap() / 1000) as i64;
        state.execute("insert into threads values (?1, ?2, '/home/x/mobile-app', 'vscode', 5000000, 'gpt-5.5-codex', NULL)", rusqlite::params![chat, secs(9)]).unwrap();
        drop(state);
        let hist = rusqlite::Connection::open(r.codex.join("thread_history_1.sqlite")).unwrap();
        hist.execute_batch("create table thread_turns (thread_id text, turn_id text, started_at integer, duration_ms integer);").unwrap();
        for (id, h) in [(chat, 9), (part, 14)] {
            hist.execute("insert into thread_turns values (?1, ?1, ?2, 600000)", rusqlite::params![id, secs(h)]).unwrap();
        }
        drop(hist);

        let output = || build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31").days[0].output["codex"];
        // Codex packs the first before Moonlet ever looked.
        let packed = pack(&first);
        assert_eq!(output(), 230);
        // While it packs one, both are there: it counts once.
        write(&first, &log(9, 200));
        assert_eq!(output(), 230);
        std::fs::remove_file(&first).unwrap();
        // One already read isn't read again once it's packed: what's in it now would say otherwise.
        let known = pack(&second);
        let changed = std::fs::metadata(&known).unwrap().modified().unwrap();
        std::fs::write(&known, b"not a log").unwrap();
        std::fs::File::options().write(true).open(&known).unwrap().set_modified(changed).unwrap();
        assert_eq!(output(), 230);
        // A damaged one is left out, not the year.
        std::fs::write(&packed, &std::fs::read(&packed).unwrap()[..20]).unwrap();
        assert_eq!(output(), 30);

        // The second part's turns are the chat's: its time has the chat's project.
        let year = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        assert_eq!(year.days[0].ms["codex"], 1_200_000);
        assert_eq!(year.projects.iter().find(|p| p.name == "mobile-app").map(|p| p.ms), Some(1_200_000));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn desktop_sessions_count_once() {
        let base = dir("desktop");
        let r = roots(&base);
        let audit = |ts: &str, kind: &str, text: &str| {
            if kind == "user" {
                json!({ "type": "user", "uuid": format!("a-{ts}"), "session_id": "s", "parent_tool_use_id": null, "message": { "role": "user", "content": text }, "_audit_timestamp": ts }).to_string()
            } else {
                json!({ "type": "assistant", "message": { "model": "claude-opus-4-7", "id": format!("m-{ts}"), "type": "message", "role": "assistant", "content": [], "usage": { "input_tokens": 1, "output_tokens": 30 } }, "parent_tool_use_id": null, "session_id": "s", "uuid": "u", "_audit_timestamp": ts }).to_string()
            }
        };
        // A session with a transcript: the transcript counts, its audit stream doesn't.
        let a = r.desktop.join("org").join("ws").join("local_a");
        write(&a.join("audit.jsonl"), &[audit(&at(6, 9, 0, 0), "user", "please plan it"), audit(&at(6, 9, 1, 0), "assistant", "")]);
        write(&a.join(".claude").join("projects").join("p").join("x.jsonl"), &[user(&at(6, 9, 0, 0), "please plan it", "/home/x/notes"), assistant(&at(6, 9, 1, 0), "m-x", 30, false)]);
        // A session with only its audit stream.
        let b = r.desktop.join("org").join("ws").join("local_b");
        write(&b.join("audit.jsonl"), &[audit(&at(6, 11, 0, 0), "user", "why is it slow"), audit(&at(6, 11, 2, 0), "assistant", "")]);
        let year = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        let day = &year.days[0];
        assert_eq!(day.prompts["claude"], 2);
        assert_eq!(day.output["claude"], 60);
        assert_eq!(day.ms["claude"], 2 * 60_000 + 60_000);
        assert_eq!((year.words.please, year.words.why), (1, 1));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn go_tos_leave_out_project_names() {
        let base = dir("gotos");
        let r = roots(&base);
        let mut lines = Vec::new();
        for i in 0..3 {
            lines.push(user(&at(7, 9, i, 0), "Yes go ahead.", "/home/x/storefront"));
            lines.push(user(&at(7, 10, i, 0), "fix storefront", "/home/x/storefront"));
        }
        lines.push(user(&at(7, 11, 0, 0), "once only", "/home/x/storefront"));
        write(&r.claude.join("projects").join("p").join("a.jsonl"), &lines);
        let year = build(&read_logs(&r, 2026), &[], &Prices::load(), "2026-12-31");
        assert_eq!(year.go_tos, vec![GoTo { text: "yes go ahead".into(), count: 3 }]);
        let _ = std::fs::remove_dir_all(&base);
    }


    #[test]
    fn projects_are_named_for_the_project_not_the_folder() {
        let names = Names::new();
        let n = |cwd: &str| names.name(cwd);
        assert_eq!(n(r"\\?\C:\Users\x\AppData\Local\Temp\claude\scratchpad\probe"), None);
        assert_eq!(n(r"\\?\C:\Users\x\VSCode\Projects\notes-app\v2"), Some("notes-app".into()));
        assert_eq!(n("/sessions/affectionate-laughing-darwin"), None);
        assert_eq!(n(r"C:\Users\x\Documents\Codex\2026-10-09\a-chat\brag-output"), None);
        assert_eq!(n(r"C:\Windows\System32"), None);
        assert_eq!(n("/home/x/.codex/.chatgpt-projects/g-p-123"), None);
        assert_eq!(n("/home/x/work/storefront/.claude/worktrees/zen-wonderful-dijkstra/src"), Some("storefront".into()));
        assert_eq!(n(r"C:\Users\x\.claude-worktrees\shop\unruffled-mestorf"), Some("shop".into()));
        assert_eq!(n("/Users/x/.codex/worktrees/ab12/moonlet/src"), Some("moonlet".into()));
        assert_eq!(n("/nowhere/VSCode/Projects/photo-site/stills"), Some("photo-site".into()));
        assert_eq!(n("/nowhere/VSCode/Projects"), None);
        // A Mac's own folders.
        assert_eq!(n("/private/var/folders/xy/k2b/T/claude-probe"), None);
        assert_eq!(n("/Users/x/Library/Application Support/Claude/local-agent-mode-sessions/a1"), None);
        assert_eq!(n("/Applications/Moonlet.app/Contents/MacOS"), None);
        assert_eq!(n("/nowhere/Users/x/Developer/storefront/web"), Some("storefront".into()));
        assert_eq!(n("/nowhere/Users/x/Library/Mobile Documents/com~apple~CloudDocs/recipes"), Some("recipes".into()));
    }

    #[test]
    fn early_january_looks_back_at_last_year() {
        assert_eq!(which_year(NaiveDate::from_ymd_opt(2027, 1, 10).unwrap()), (2026, "2026-12-31".into()));
        assert_eq!(which_year(NaiveDate::from_ymd_opt(2026, 12, 15).unwrap()), (2026, "2026-12-15".into()));
    }
}
