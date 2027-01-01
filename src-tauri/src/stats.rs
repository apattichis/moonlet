//! Daily history, kept on this computer in `stats/days.json`, with a copy renewed once a day beside it.
//!
//! Each day records, per session, the time the agent spent working, the tasks it
//! finished and its tokens by model. Costs are not stored: they're computed from
//! the token counts with the current prices whenever history is read, so a model
//! priced later is priced retroactively. Claude Code's own exact cost, when the
//! status line reports it, replaces the estimate for its session.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use chrono::{DateTime, Duration, Local, TimeZone, Timelike};
use serde::{Deserialize, Serialize};

use crate::paths::{data_dir, write_atomic};
use crate::prices::{Price, Prices, Tokens};

/// How many days of history are kept.
const KEEP_DAYS: usize = 800;

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct DaySession {
    pub agent: String,
    pub project: String,
    pub working_ms: u64,
    pub tasks: u32,
    pub longest_turn_ms: u64,
    pub tokens: BTreeMap<String, Tokens>,
    /// What the agent itself reported this session cost today (Claude Code).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exact_cost: Option<f64>,
    /// Corrections you made on its tasks, by where they came from (tasks.rs `steer`): your brief, or the agent's work.
    #[serde(skip_serializing_if = "is_zero")]
    pub steers_spec: u32,
    #[serde(skip_serializing_if = "is_zero")]
    pub steers_agent: u32,
    /// Tasks that needed at least one correction. The rest shipped on the first try.
    #[serde(skip_serializing_if = "is_zero")]
    pub steered: u32,
    /// Tasks counted while corrections were counted too (`tasks` also has those from before, on the day you updated).
    #[serde(skip_serializing_if = "is_zero")]
    pub tracked: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Day {
    pub date: String,
    /// Working time per agent, by hour of the day.
    pub hour_ms: BTreeMap<String, [u64; 24]>,
    pub max_parallel: u32,
    pub approvals: u32,
    pub approval_ms: u64,
    pub fastest_approval_ms: u64,
    pub sessions: BTreeMap<String, DaySession>,
    /// Corrections were being counted this day (Moonlet with rework tracking), so its tasks without any shipped on the first
    /// try. Older days say nothing either way.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rework: bool,
}

/// One day, ready to show: totals per agent and costs at today's prices.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    pub date: String,
    pub agent_ms: BTreeMap<String, u64>,
    pub tasks: BTreeMap<String, u32>,
    pub sessions: BTreeMap<String, u32>,
    pub output: BTreeMap<String, u64>,
    pub cost: BTreeMap<String, f64>,
    /// Where each agent's tokens went (Agents > Where your tokens go).
    pub mix: BTreeMap<String, Mix>,
    /// Some of the cost uses a provisional (family) price.
    pub provisional: bool,
    pub hour_ms: BTreeMap<String, [u64; 24]>,
    pub projects: Vec<ProjectTime>,
    pub max_parallel: u32,
    pub approvals: u32,
    pub approval_ms: u64,
    pub fastest_approval_ms: u64,
    pub longest_turn_ms: u64,
    pub longest_turn_project: String,
    pub steers_spec: u32,
    pub steers_agent: u32,
    pub steered: u32,
    /// Corrections were counted this day: only then do its tasks without any count as first-try.
    pub rework: bool,
    /// Its tasks counted while corrections were. 0 on a day only a Moonlet that didn't keep it counted, which then
    /// goes by all its tasks.
    pub tracked: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTime {
    pub name: String,
    pub agent: String,
    pub ms: u64,
    pub tasks: u32,
    pub chats: u32,
}

/// One agent's tokens by kind, and what each kind is worth at API prices (models no price list has count
/// toward the tokens only).
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Mix {
    pub input: u64,
    pub cache_read: u64,
    /// Both kinds: five minutes and one hour.
    pub cache_write: u64,
    pub output: u64,
    /// The four kinds' value in the same order: input, cache read, cache write, output.
    pub value: [f64; 4],
}

/// An agent's last seven days (see `Store::recent`).
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    /// Every token, input (cached or not) and output.
    pub tokens: u64,
    pub output: u64,
    /// At API prices, for the models a price list knows.
    pub cost: f64,
    /// Some tokens ran on a model no price list has (Cursor's own), so `cost` leaves them out.
    pub partial: bool,
}

#[derive(Default)]
pub struct Store {
    days: BTreeMap<String, Day>,
    dirty: bool,
}

fn file() -> std::path::PathBuf {
    data_dir().join("stats").join("days.json")
}

/// The copy that stands in when the history can't be read.
fn copy_of(path: &Path) -> std::path::PathBuf {
    path.with_file_name("days.backup.json")
}

fn local(ms: u64) -> DateTime<Local> {
    Local.timestamp_millis_opt(ms as i64).single().unwrap_or_else(Local::now)
}

pub fn date_key(t: &DateTime<Local>) -> String {
    t.format("%Y-%m-%d").to_string()
}

impl Store {
    pub fn load() -> Self {
        Self::load_from(&file())
    }

    fn load_from(path: &Path) -> Self {
        let days: Vec<Day> = match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
                // Never overwrite history Moonlet can't read: keep it aside and go on from the copy.
                let aside = path.with_file_name(format!("days.unreadable-{}.json", crate::paths::now_ms()));
                log::warn!("stats file unreadable ({e}); kept as {}", aside.display());
                let _ = std::fs::rename(path, &aside);
                Self::read_copy(path)
            }),
            Err(_) => Self::read_copy(path),
        };
        Store { days: days.into_iter().map(|d| (d.date.clone(), d)).collect(), dirty: false }
    }

    fn read_copy(path: &Path) -> Vec<Day> {
        let days: Option<Vec<Day>> = std::fs::read(copy_of(path)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        if let Some(days) = &days {
            log::warn!("history taken from its copy: {} days", days.len());
        }
        days.unwrap_or_default()
    }

    /// The history to write, if it changed since the last save. Taken under the lock and written outside it.
    pub fn snapshot(&mut self) -> Option<Vec<u8>> {
        if !self.dirty {
            return None;
        }
        while self.days.len() > KEEP_DAYS {
            self.days.pop_first();
        }
        let days: Vec<&Day> = self.days.values().collect();
        let bytes = serde_json::to_vec(&days).ok()?;
        self.dirty = false;
        Some(bytes)
    }

    /// Write a snapshot. False if it couldn't be written (the caller marks the history dirty again).
    pub fn write(bytes: &[u8]) -> bool {
        Self::write_to(&file(), bytes)
    }

    fn write_to(path: &Path, bytes: &[u8]) -> bool {
        let saved = write_atomic(path, bytes).map_err(|e| log::warn!("couldn't save stats: {e}")).is_ok();
        let copy = copy_of(path);
        let copied = std::fs::metadata(&copy).and_then(|m| m.modified()).is_ok_and(|t| date_key(&t.into()) == date_key(&Local::now()));
        if saved && !copied {
            let _ = write_atomic(&copy, bytes).map_err(|e| log::warn!("couldn't copy stats: {e}"));
        }
        saved
    }

    pub fn mark_dirty(&mut self) {
        self.dirty = true;
    }

    pub fn save(&mut self) {
        self.save_to(&file());
    }

    fn save_to(&mut self, path: &Path) {
        if let Some(bytes) = self.snapshot()
            && !Self::write_to(path, &bytes)
        {
            self.dirty = true;
        }
    }

    fn day(&mut self, date: String) -> &mut Day {
        self.dirty = true;
        self.days.entry(date.clone()).or_insert_with(|| Day { date, ..Day::default() })
    }

    fn today(&mut self) -> &mut Day {
        self.day(date_key(&Local::now()))
    }

    fn session<'a>(day: &'a mut Day, id: &str, agent: &str, project: &str) -> &'a mut DaySession {
        day.sessions.entry(id.to_owned()).or_insert_with(|| DaySession {
            agent: agent.to_owned(),
            project: project.to_owned(),
            ..DaySession::default()
        })
    }

    /// Working time from `start` to `end`, split across the hours (and days) it covers.
    pub fn add_work(&mut self, id: &str, agent: &str, project: &str, start: u64, end: u64) {
        let mut t = start;
        while t < end {
            let at = local(t);
            let next_hour = (at + Duration::hours(1)).with_minute(0).and_then(|d| d.with_second(0)).and_then(|d| d.with_nanosecond(0));
            let stop = next_hour.map_or(end, |d| (d.timestamp_millis() as u64).max(t + 1)).min(end);
            let day = self.day(date_key(&at));
            day.hour_ms.entry(agent.to_owned()).or_default()[at.hour() as usize] += stop - t;
            Self::session(day, id, agent, project).working_ms += stop - t;
            t = stop;
        }
    }

    /// A session found its real name after it started (a chat run from your home folder, sessions.rs): every day's
    /// record of it follows, so History files its time under that name.
    pub fn set_project(&mut self, id: &str, project: &str) {
        for day in self.days.values_mut() {
            if let Some(s) = day.sessions.get_mut(id)
                && s.project != project
            {
                s.project = project.to_owned();
                self.dirty = true;
            }
        }
    }

    /// A turn finished; `task` if it counted one (tasks.rs).
    pub fn add_turn(&mut self, id: &str, agent: &str, project: &str, turn_ms: u64, task: bool) {
        let day = self.today();
        day.rework = true;
        let s = Self::session(day, id, agent, project);
        s.tasks += task as u32;
        s.tracked += task as u32;
        s.longest_turn_ms = s.longest_turn_ms.max(turn_ms);
    }

    /// Fixes on a task (tasks.rs `Fixes`): by source, and whether it has just become a steered one.
    pub fn add_fixes(&mut self, id: &str, agent: &str, project: &str, fixes: crate::tasks::Fixes) {
        let s = Self::session(self.today(), id, agent, project);
        s.steers_spec += fixes.spec;
        s.steers_agent += fixes.agent;
        s.steered += fixes.steered as u32;
    }

    pub fn add_tokens(&mut self, id: &str, agent: &str, project: &str, model: &str, tokens: &Tokens) {
        Self::session(self.today(), id, agent, project).tokens.entry(model.to_owned()).or_default().add(tokens);
    }

    /// Claude Code reported more spend for this session (`usd` may be 0: from now on its exact cost is known).
    pub fn add_exact_cost(&mut self, id: &str, agent: &str, project: &str, usd: f64) {
        let s = Self::session(self.today(), id, agent, project);
        s.exact_cost = Some(s.exact_cost.unwrap_or(0.0) + usd);
    }

    pub fn add_approval(&mut self, wait_ms: u64) {
        let day = self.today();
        day.approvals += 1;
        day.approval_ms += wait_ms;
        day.fastest_approval_ms = if day.fastest_approval_ms == 0 { wait_ms } else { day.fastest_approval_ms.min(wait_ms) };
    }

    pub fn note_parallel(&mut self, working: usize) {
        let date = date_key(&Local::now());
        if self.days.get(&date).is_none_or(|d| (d.max_parallel as usize) < working) {
            self.day(date).max_parallel = working as u32;
        }
    }

    /// Tasks finished and time worked today, for the orb's headline.
    pub fn today_totals(&self) -> (u32, u64) {
        self.days
            .get(&date_key(&Local::now()))
            .map_or((0, 0), |d| (d.sessions.values().map(|s| s.tasks).sum(), d.sessions.values().map(|s| s.working_ms).sum()))
    }

    /// History at today's prices (from the date `from` on, if given), plus the models no source could price yet.
    pub fn summaries(&self, prices: &Prices, from: Option<&str>) -> (Vec<DaySummary>, Vec<String>) {
        let mut unpriced = BTreeSet::new();
        // Each model is looked up once per read (an unknown one searches its whole family).
        let mut looked_up: HashMap<&str, Option<(Price, bool)>> = HashMap::new();
        let days = self
            .days
            .values()
            .filter(|d| from.is_none_or(|f| d.date.as_str() >= f))
            .map(|d| {
                let mut out = DaySummary {
                    date: d.date.clone(),
                    hour_ms: d.hour_ms.clone(),
                    max_parallel: d.max_parallel,
                    approvals: d.approvals,
                    approval_ms: d.approval_ms,
                    fastest_approval_ms: d.fastest_approval_ms,
                    rework: d.rework,
                    ..DaySummary::default()
                };
                let mut projects: BTreeMap<(String, String), (u64, u32, u32)> = BTreeMap::new();
                for s in d.sessions.values() {
                    let agent = s.agent.clone();
                    *out.agent_ms.entry(agent.clone()).or_default() += s.working_ms;
                    *out.tasks.entry(agent.clone()).or_default() += s.tasks;
                    *out.sessions.entry(agent.clone()).or_default() += 1;
                    out.steers_spec += s.steers_spec;
                    out.steers_agent += s.steers_agent;
                    out.tracked += s.tracked;
                    out.steered += s.steered;
                    *out.output.entry(agent.clone()).or_default() += s.tokens.values().map(|t| t.output).sum::<u64>();
                    let mut estimate = 0.0;
                    let mix = out.mix.entry(agent.clone()).or_default();
                    for (model, t) in &s.tokens {
                        mix.input += t.input;
                        mix.cache_read += t.cache_read;
                        mix.cache_write += t.cache_write + t.cache_write_1h;
                        mix.output += t.output;
                        match *looked_up.entry(model.as_str()).or_insert_with(|| prices.lookup(model)) {
                            Some((price, provisional)) => {
                                out.provisional |= provisional && s.exact_cost.is_none();
                                let parts = t.cost_parts(&price);
                                estimate += parts.iter().sum::<f64>();
                                for (v, p) in mix.value.iter_mut().zip(parts) {
                                    *v += p;
                                }
                            }
                            None => {
                                unpriced.insert(model.clone());
                            }
                        }
                    }
                    *out.cost.entry(agent.clone()).or_default() += s.exact_cost.unwrap_or(estimate);
                    if s.working_ms > 0 {
                        let p = projects.entry((s.project.clone(), agent)).or_default();
                        *p = (p.0 + s.working_ms, p.1 + s.tasks, p.2 + 1);
                    }
                    if s.longest_turn_ms > out.longest_turn_ms {
                        out.longest_turn_ms = s.longest_turn_ms;
                        out.longest_turn_project = s.project.clone();
                    }
                }
                out.projects = projects.into_iter().map(|((name, agent), (ms, tasks, chats))| ProjectTime { name, agent, ms, tasks, chats }).collect();
                out
            })
            .collect();
        (days, unpriced.into_iter().collect())
    }

    /// One agent's use over the last seven days. Cursor shows its plan limits only in its own app, so this is what
    /// Moonlet can show for it: real token counts, and their value at API prices where a price list has the model.
    pub fn recent(&self, agent: &str, prices: &Prices) -> Recent {
        let since = date_key(&(Local::now() - Duration::days(6)));
        let mut r = Recent::default();
        for day in self.days.range(since..).map(|(_, d)| d) {
            for (model, t) in day.sessions.values().filter(|s| s.agent == agent).flat_map(|s| &s.tokens) {
                r.tokens += t.input + t.cache_read + t.cache_write + t.cache_write_1h + t.output;
                r.output += t.output;
                match prices.lookup(model) {
                    Some((price, _)) => r.cost += t.cost(&price),
                    None => r.partial = true,
                }
            }
        }
        r
    }

    /// Forget all history (Settings > Reset stats).
    pub fn reset(&mut self) {
        self.reset_at(&file());
    }

    fn reset_at(&mut self, path: &Path) {
        self.days.clear();
        self.dirty = true;
        let _ = std::fs::remove_file(copy_of(path));
        self.save_to(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn history(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("moonlet-stats-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir.join("days.json")
    }

    fn worked(store: &mut Store, id: &str, hours: u64) {
        let noon = Local.with_ymd_and_hms(2026, 12, 24, 12, 0, 0).unwrap().timestamp_millis() as u64;
        store.add_work(id, "claude", "moonlet", noon, noon + hours * 3_600_000);
    }

    fn chats(store: &Store) -> Vec<String> {
        store.days.values().flat_map(|d| d.sessions.keys().cloned()).collect()
    }

    /// 24 December 2026: Windows crashed just after a save, and the file came back full of zeros.
    #[test]
    fn a_history_a_crash_left_unreadable_comes_back_from_its_copy() {
        let path = history("crash");
        let mut store = Store::load_from(&path);
        worked(&mut store, "a", 1);
        store.save_to(&path);
        let size = std::fs::metadata(&path).unwrap().len() as usize;
        for broken in [vec![0; size], Vec::new()] {
            std::fs::write(&path, broken).unwrap();
            let mut back = Store::load_from(&path);
            assert_eq!(chats(&back), ["a"]);
            // It is saved again with the next change, and the unreadable file is still there to look at.
            worked(&mut back, "a", 1);
            back.save_to(&path);
            assert_eq!(chats(&Store::load_from(&path)), ["a"]);
        }
        let kept = std::fs::read_dir(path.parent().unwrap()).unwrap().flatten();
        assert!(kept.filter(|f| f.file_name().to_string_lossy().starts_with("days.unreadable-")).count() >= 1);
        // A file that can't be read at all is no reason to start over either.
        std::fs::remove_file(&path).unwrap();
        assert_eq!(chats(&Store::load_from(&path)), ["a"]);
    }

    #[test]
    fn the_copy_is_renewed_once_a_day() {
        let path = history("daily");
        let mut store = Store::load_from(&path);
        worked(&mut store, "a", 1);
        store.save_to(&path);
        worked(&mut store, "b", 1);
        store.save_to(&path);
        let copied = || chats(&Store::load_from(&copy_of(&path)));
        assert_eq!(copied(), ["a"], "not at every save");
        let yesterday = std::time::SystemTime::now() - std::time::Duration::from_secs(86_400);
        std::fs::File::options().write(true).open(copy_of(&path)).unwrap().set_modified(yesterday).unwrap();
        worked(&mut store, "c", 1);
        store.save_to(&path);
        assert_eq!(copied(), ["a", "b", "c"]);
    }

    #[test]
    fn a_reset_forgets_the_copy_too() {
        let path = history("reset");
        let mut store = Store::load_from(&path);
        worked(&mut store, "a", 1);
        store.save_to(&path);
        store.reset_at(&path);
        assert!(chats(&Store::load_from(&copy_of(&path))).is_empty());
        std::fs::write(&path, [0; 64]).unwrap();
        assert!(chats(&Store::load_from(&path)).is_empty());
    }
}
