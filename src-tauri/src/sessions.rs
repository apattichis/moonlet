//! Live sessions. Hook events from the agents become session states (working,
//! needs you, done), which both windows receive as events. Working time and
//! approval waits are accounted on every status change, tokens come from the
//! session logs, and a permission request can be answered from Moonlet when
//! that's turned on for the agent: its hook waits on the open connection until
//! you answer or the wait runs out.

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::io::Write;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::agents::Agent;
use crate::ask::{self, Kind, Question};
use crate::hook::APPROVAL_WAIT_SECS;
use crate::helpers::CodexChat;
use crate::host::Host;
use crate::paths::now_ms;
use crate::prices::{Prices, Tokens};
use crate::stats::{Recent, Store};
use crate::helper_logs::HelperLogs;
use crate::usage::{Batch, Limits, Reader, Signs, claude_limits};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Working,
    NeedsYou,
    Done,
    Idle,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub agent: &'static str,
    pub project: String,
    pub cwd: String,
    pub branch: Option<String>,
    pub status: Status,
    /// When the current status began (ms).
    pub since: u64,
    /// One line: what it's doing, what it did, or what it wants.
    pub summary: String,
    /// The chat's own title: two chats in one folder share a project, never a title.
    pub title: Option<String>,
    /// Helpers at work for it (helpers.rs), which never have a dot of their own.
    pub helpers: usize,
    /// The step it's on, and since when: a long one says nothing until it ends.
    pub step: Option<String>,
    pub step_since: Option<u64>,
    /// How much of its context the chat uses (tokens), and of how much, when its agent says.
    pub context_used: Option<u64>,
    pub context_max: Option<u64>,
    /// What a permission request is about, e.g. "npm test".
    pub request: Option<String>,
    /// The request can be answered from Moonlet (its hook is waiting).
    pub can_answer: bool,
    /// Which request that is, so an answer meant for it never settles a newer one. 0 when none is held.
    pub request_id: u64,
    /// The request is a question, plan or choice, which only the agent's own chat can take an answer to (ask.rs).
    pub ask: Option<Kind>,
    /// What a question lets you pick from.
    pub options: Vec<String>,
    /// What the last turn ended on asking you, until you reply or open the chat.
    pub question: Option<Question>,
    /// Working again without a word from you (a message from another session, a finished background task), so what
    /// its finished card says still stands.
    pub unprompted: bool,
    /// How long the last turn took, set when it finishes (ms).
    pub ran_ms: Option<u64>,
    /// The last turn counted a task: its piece of work did something real for the first time (tasks.rs). A quick
    /// reply, or a follow-up on work already counted, finishes without counting.
    pub task: bool,
    pub model: Option<String>,
    pub output_tokens: u64,
    /// Start angle on the orbit, in degrees.
    pub seed: u32,
    /// What this turn will end on asking you, once it ends: `Some(None)` for nothing.
    #[serde(skip)]
    wrapped: Option<Option<Question>>,
    /// Needs you because its last turn ended on a question it can't go on without, not for a permission.
    #[serde(skip)]
    resting: bool,
    /// You cleared it away: kept as it was, but not shown until it works, needs you or finishes again.
    #[serde(skip)]
    cleared: bool,
    /// What it was asking when you cleared it, in case you take that back.
    #[serde(skip)]
    put_away: Option<Question>,
    #[serde(skip)]
    last_seen: u64,
    #[serde(skip)]
    turn_ms: u64,
    /// Its working time is in the history up to here (ms): saved as it works, so closing Moonlet mid-turn keeps it.
    #[serde(skip)]
    saved_to: u64,
    /// The piece of work in hand, across its turns (tasks.rs).
    #[serde(skip)]
    work: crate::tasks::Work,
    /// When the last turn ended, and when you last stopped one: they tell a follow-up from a new piece of work.
    #[serde(skip)]
    last_end: Option<u64>,
    #[serde(skip)]
    stopped_at: Option<u64>,
    /// Runs from your home folder, whose name says nothing, so its name comes from its work (naming.rs).
    #[serde(skip)]
    bare: bool,
    /// Its name so far: 0 the folder's, 1 your first message or the chat's title, 2 the repository it works in (final).
    #[serde(skip)]
    named: u8,
    /// Moonlet saw it start from scratch, so its whole log is this session's work.
    #[serde(skip)]
    fresh: bool,
    /// The agent's last reply this turn, when it arrives before the turn ends (Cursor).
    #[serde(skip)]
    reply: Option<String>,
    /// Where it runs (the terminal, editor or app window), so a click can bring that window forward.
    #[serde(skip)]
    host: Option<Host>,
    #[serde(skip)]
    team: crate::helpers::Helpers,
    /// Which of its helpers' events told their tokens, by helper: two can, and they count once (Cursor).
    #[serde(skip)]
    told_by: HashMap<String, String>,
    /// Its own turn ended, and its helpers are still at work: not finished yet.
    #[serde(skip)]
    awaiting: bool,
    /// The helper whose request is waiting, when it wasn't the chat's own.
    #[serde(skip)]
    asked_by: Option<String>,
    /// Its log says the turn ended, then (ms); the hook that should say so hasn't come.
    #[serde(skip)]
    log_end: Option<u64>,
}

impl Session {
    /// How long it stays on the orb and in the panel once it's finished and quiet.
    fn keep_ms(&self) -> u64 {
        if self.question.is_some() { WAITING_KEEP_MS } else { DONE_KEEP_MS }
    }

    /// A chat whose folder says nothing goes by its own title. Returns the name, when it changed.
    fn named_by_title(&mut self) -> Option<String> {
        let title = first_line(self.title.as_deref()?, 60);
        if !self.bare || self.named >= 2 || title.is_empty() || title == self.project {
            return None;
        }
        self.named = 1;
        self.project = title.clone();
        Some(title)
    }

    /// Its turn is over: nothing runs until a prompt.
    fn ended_turn(&self) -> bool {
        matches!(self.status, Status::Done | Status::Idle) || self.resting
    }

    /// You stopped the turn. It isn't finished, so it doesn't count now, but its time stays with the work: your
    /// next message usually steers the same work (tasks.rs), which then counts when it finishes.
    fn cut_short(&mut self, now: u64) {
        self.work.ms += self.turn_ms;
        self.turn_ms = 0;
        self.wrapped = None;
        self.last_end = Some(now);
        self.stopped_at = Some(now);
    }
}

pub struct Inner {
    sessions: HashMap<String, Session>,
    readers: HashMap<String, Log>,
    /// Whose logs are being read right now, outside the lock: no second reader starts on them.
    reading: HashSet<String>,
    /// Claude Code models seen using more than 200k: they have a million here (its log never says how much).
    wide: HashSet<String>,
    waiting: HashMap<String, (u64, TcpStream)>,
    /// Requests nobody may have to answer yet: an agent's own reviewer may decide (Codex's automatic review), or it
    /// goes on by itself in a moment. Each shows only if it's still waiting once nobody else is deciding (`watch_ask`).
    asks: HashMap<String, (u64, Value)>,
    ticket: u64,
    approve: HashMap<Agent, bool>,
    pub stats: Store,
    pub prices: Prices,
    limits: HashMap<&'static str, Limits>,
    /// Output tokens as they arrive (time, count), for tokens a minute.
    recent: VecDeque<(u64, u64)>,
    /// Last cost Claude Code reported per session.
    cost_seen: HashMap<String, f64>,
    /// When each agent last sent anything (ms).
    last_event: HashMap<&'static str, u64>,
    seen: HashMap<&'static str, BTreeSet<String>>,
    /// Sessions that ended lately: their finished cards can still open them, and late log lines still count.
    ended: VecDeque<Ended>,
    /// The Codex app's own small asks lately (`app_ask`): their later events are theirs, never a chat's.
    app_asks: VecDeque<String>,
    /// Cursor's last seven days, worked out when its tokens arrive (and each minute, for midnight), not on every update.
    recent_cursor: Recent,
}

struct Ended {
    id: String,
    cwd: String,
    project: String,
    agent: &'static str,
    host: Option<Host>,
}

/// What a click on a session opens: its window when Moonlet knows it, else its folder.
pub struct Target {
    pub cwd: String,
    pub project: String,
    pub agent: &'static str,
    pub host: Option<Host>,
}

pub struct Core(pub Mutex<Inner>);

/// Codex app chats Moonlet hears nothing from, followed from their logs (codex_follow.rs).
#[derive(Default)]
pub struct CodexFollow(pub Mutex<crate::codex_follow::Follow>);

fn limits_file() -> PathBuf {
    crate::paths::data_dir().join("limits.json")
}

/// The plan limits last reported, so the orb shows them right after a restart (until each window resets).
fn load_limits() -> HashMap<&'static str, Limits> {
    let saved: HashMap<String, Limits> =
        std::fs::read(limits_file()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    saved.into_iter().filter_map(|(agent, l)| Agent::parse(&agent).map(|a| (a.id(), l))).collect()
}

impl Core {
    pub fn new() -> Self {
        Core(Mutex::new(Inner::new(Store::load(), Prices::load(), load_limits())))
    }
}

/// What the orb and the hub need to draw the present moment.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    pub sessions: Vec<Session>,
    pub limits: HashMap<&'static str, Limits>,
    pub tokens_per_minute: u64,
    /// Recent tokens a minute, for the pulse line: samples on a fixed clock, then the rate right now.
    pub pulse: Vec<u64>,
    /// When the last fixed-clock sample in `pulse` was taken (the one before the rate right now).
    pub pulse_at: u64,
    pub tasks_today: u32,
    pub working_ms_today: u64,
    pub last_event: HashMap<&'static str, u64>,
    /// Which hook events (and "StatusLine") each agent has sent since Moonlet started.
    pub hooks_seen: HashMap<&'static str, Vec<String>>,
    /// The last seven days, for agents whose plan limits Moonlet can't read (Cursor).
    pub recent: HashMap<&'static str, Recent>,
}

const PULSE_SAMPLES: usize = 36;
const PULSE_STEP_MS: u64 = 20_000;
/// A burst of tokens eases into the rate over this long (agents report tokens in lumps, at the end of a step), so
/// the line climbs instead of jumping...
const PULSE_RISE_MS: u64 = 12_000;
/// ...and fades out over this long, so it eases down instead of falling off a cliff.
const PULSE_FADE_MS: u64 = 90_000;

/// Tokens a minute at `at`. Each burst rises in over `PULSE_RISE_MS` and fades out evenly over `PULSE_FADE_MS`,
/// scaled so a burst still adds up to its own size over time, like a one-minute window without the edges.
fn rate_at(recent: &VecDeque<(u64, u64)>, at: u64) -> u64 {
    let (rise, fade) = (PULSE_RISE_MS as f64, PULSE_FADE_MS as f64);
    let weighted: f64 = recent
        .iter()
        .filter(|(t, _)| *t <= at && at - *t < PULSE_RISE_MS + PULSE_FADE_MS)
        .map(|(t, n)| {
            let age = (at - t) as f64;
            *n as f64 * if age < rise { age / rise } else { 1.0 - (age - rise) / fade }
        })
        .sum();
    (weighted * 60_000.0 / ((rise + fade) / 2.0)).round() as u64
}

/// The pulse at `now`: samples every `PULSE_STEP_MS` on the clock's own grid, so a sample never shifts between
/// calls (the line can glide instead of redrawing), then the rate right now. Also returns the grid's last time.
fn pulse_at(recent: &VecDeque<(u64, u64)>, now: u64) -> (Vec<u64>, u64) {
    let last = now - now % PULSE_STEP_MS;
    let mut samples: Vec<u64> = (0..PULSE_SAMPLES as u64 - 1).rev().map(|k| rate_at(recent, last.saturating_sub(k * PULSE_STEP_MS))).collect();
    samples.push(rate_at(recent, now));
    (samples, last)
}

impl Inner {
    fn new(stats: Store, prices: Prices, limits: HashMap<&'static str, Limits>) -> Self {
        let recent_cursor = stats.recent(Agent::Cursor.id(), &prices);
        Inner {
            sessions: HashMap::new(),
            readers: HashMap::new(),
            reading: HashSet::new(),
            wide: HashSet::new(),
            waiting: HashMap::new(),
            asks: HashMap::new(),
            ticket: 0,
            approve: HashMap::new(),
            stats,
            prices,
            limits,
            recent: VecDeque::new(),
            cost_seen: HashMap::new(),
            last_event: HashMap::new(),
            seen: HashMap::new(),
            ended: VecDeque::new(),
            app_asks: VecDeque::new(),
            recent_cursor,
        }
    }

    /// A prompt arrived, yours or not. Returns the change to announce.
    fn prompted(&mut self, id: &str, event: &Value, now: u64) -> &'static str {
        let Some(words) = ask::your_words(event) else { return self.carried_on(id, now) };
        let prompt = words.as_str();
        // Still working when you write again: you stopped it (Claude Code says nothing when you do).
        let cut_short = self.sessions.get(id).is_some_and(|s| s.status == Status::Working);
        self.set_status(id, Status::Working, now);
        let s = self.sessions.get_mut(id).expect("inserted above");
        let stopped = if cut_short { Some(now) } else { s.stopped_at };
        let came_back = s.work.acted
            && s.last_end.is_some_and(|end| now.saturating_sub(end) < crate::tasks::NEW_AFTER_MS)
            && crate::tasks::says_it_broke(prompt);
        if !came_back && crate::tasks::starts_new(prompt, now, s.last_end, stopped) {
            s.work = Default::default();
        } else if let Some(kind) =
            crate::tasks::steer(prompt, stopped.is_some_and(|t| now.saturating_sub(t) < crate::tasks::STEER_MS), s.work.acted)
        {
            // On a task it counts now; otherwise it's held until the work becomes one.
            if let Some(fixes) = s.work.add_steer(kind) {
                let (agent, project) = (s.agent, s.project.clone());
                self.stats.add_fixes(id, agent, &project, fixes);
            }
        }
        let s = self.sessions.get_mut(id).expect("inserted above");
        s.stopped_at = None;
        s.awaiting = false;
        s.turn_ms = 0;
        s.ran_ms = None;
        s.task = false;
        s.reply = None;
        // Your reply settles whatever it last asked.
        s.question = None;
        s.wrapped = None;
        s.unprompted = false;
        let asked = first_line(prompt, 90);
        s.summary = if asked.is_empty() { "Working".into() } else { asked };
        // A home-folder chat takes its name from your first message, until its work shows a repository.
        if s.bare
            && s.named == 0
            && let Some(title) = crate::naming::title_from_prompt(prompt)
        {
            s.project = title.clone();
            s.named = 1;
            self.stats.set_project(id, &title);
        }
        "working"
    }

    /// A prompt nobody typed. A finished chat works again, as the same piece of work, and you haven't replied; one
    /// in the middle of a turn (or waiting for a permission) just carries on.
    fn carried_on(&mut self, id: &str, now: u64) -> &'static str {
        let s = self.sessions.get_mut(id).expect("inserted above");
        if !s.ended_turn() {
            return "activity";
        }
        s.unprompted = true;
        s.turn_ms = 0;
        s.ran_ms = None;
        s.task = false;
        s.reply = None;
        s.summary = "Carrying on by itself".into();
        self.set_status(id, Status::Working, now);
        "working"
    }

    /// A tool ran.
    fn used_tool(&mut self, id: &str, event: &Value, now: u64) -> &'static str {
        let s = self.sessions.get_mut(id).expect("inserted above");
        // One left running after the turn ended isn't you replying.
        s.unprompted |= s.status == Status::Done || s.resting;
        if let Some(question) = ask::wrap_up(event) {
            s.wrapped = Some(question);
        }
        self.set_status(id, Status::Working, now);
        let s = self.sessions.get_mut(id).expect("inserted above");
        s.awaiting = false;
        s.step = None;
        s.step_since = None;
        s.summary = describe(event).done;
        s.work.acted |= crate::tasks::changes_things(event["tool_name"].as_str().unwrap_or_default());
        // A home-folder chat working in a repository is named after it, and a click opens it there. One with a folder
        // of its own has a title instead, and may look into any number of repositories.
        if s.bare
            && s.named < 2
            && !crate::naming::is_chat_folder(&s.cwd)
            && let Some(root) = crate::naming::repo_from(&event["tool_input"], &crate::paths::home())
        {
            let name = file_name(&root.to_string_lossy()).to_owned();
            s.project = name.clone();
            s.cwd = root.to_string_lossy().into_owned();
            s.named = 2;
            self.stats.set_project(id, &name);
        }
        "activity"
    }

    /// What the chat's log says about it: its title, the step it's on, and (for a hook Moonlet missed, or that
    /// doesn't exist) that you stopped it or that it's working after all.
    fn read_signs(&mut self, id: &str, signs: Signs, now: u64) -> bool {
        let model = self.sessions.get(id).and_then(|s| s.model.clone()).unwrap_or_default();
        if signs.context.is_some_and(|(used, max)| max.is_none() && used > 200_000) && !model.is_empty() {
            self.wide.insert(model.clone());
        }
        let wide = self.wide.contains(&model).then_some(1_000_000);
        let Some(s) = self.sessions.get_mut(id) else { return false };
        let mut changed = false;
        if let Some((used, max)) = signs.context {
            let max = max.or(s.context_max).or(wide).filter(|m| *m >= used);
            changed |= (s.context_used, s.context_max) != (Some(used), max);
            (s.context_used, s.context_max) = (Some(used), max);
        }
        if let Some(title) = signs.title.filter(|t| s.title.as_ref() != Some(t)) {
            s.title = Some(title);
            if let Some(name) = s.named_by_title() {
                self.stats.set_project(id, &name);
            }
            changed = true;
        }
        if signs.spoke_at.is_some() {
            s.last_seen = now;
        }
        s.log_end = s.log_end.filter(|end| signs.spoke_at.is_none_or(|spoke| spoke <= *end));
        if let Some(end) = signs.ended_at.filter(|end| *end > s.since && signs.spoke_at.is_none_or(|spoke| spoke <= *end)) {
            s.log_end = Some(end);
        }
        if let Some(step) = signs.step
            && s.status == Status::Working
        {
            s.step = step.as_ref().map(|(event, _)| doing(event));
            s.step_since = step.map(|(_, at)| at);
            changed = true;
        }
        let in_turn = s.status == Status::Working || (s.status == Status::NeedsYou && !s.resting);
        if in_turn && signs.stopped_at.is_some_and(|at| at > s.since) {
            s.summary = "Stopped".into();
            s.awaiting = false;
            self.set_status(id, Status::Idle, now);
            self.sessions.get_mut(id).expect("there above").cut_short(now);
            return true;
        }
        // Well after its turn ended, it wrote more: it's working, and nobody told Moonlet.
        let woke = matches!(s.status, Status::Done | Status::Idle) && s.last_end.zip(signs.spoke_at).is_some_and(|(end, spoke)| spoke > end + WOKE_MS);
        if woke {
            self.carried_on(id, now);
        }
        changed || woke
    }

    /// A helper's own step. It settles a request only when that helper asked: another's says nothing about it.
    fn helper_step(&mut self, id: &str, event: &Value, now: u64) -> &'static str {
        let s = self.sessions.get_mut(id).expect("inserted above");
        s.work.acted |= crate::tasks::changes_things(event["tool_name"].as_str().unwrap_or_default());
        let answered = s.status == Status::NeedsYou && !s.resting && s.asked_by.is_some() && s.asked_by.as_deref() == crate::helpers::helper(event);
        if !answered {
            return "activity";
        }
        s.asked_by = None;
        s.summary = describe(event).done;
        self.set_status(id, Status::Working, now);
        "working"
    }

    /// A turn its log says ended, and whose hook never came, ends here. Same for a chat that only waited for helpers
    /// that are now done. Returns the change to announce.
    fn settle(&mut self, id: &str, now: u64) -> Option<&'static str> {
        let s = self.sessions.get(id).filter(|s| s.status == Status::Working)?;
        let waited = s.awaiting && s.helpers == 0 && now.saturating_sub(s.last_seen) > SETTLE_MS;
        let ended = !s.awaiting && s.log_end.is_some_and(|end| now > end + SETTLE_MS);
        if !waited && !ended {
            return None;
        }
        if ended && self.waits_for_helpers(id, now) {
            self.sessions.get_mut(id)?.log_end = None;
            return Some("activity");
        }
        Some(self.finished(id, &json!({}), now))
    }

    /// The chat's own turn ended with helpers still at work: it's finished when they are. A question it ended on
    /// can't wait for them.
    fn waits_for_helpers(&mut self, id: &str, now: u64) -> bool {
        let Some(s) = self.sessions.get_mut(id) else { return false };
        if s.helpers == 0 || matches!(s.wrapped, Some(Some(_))) {
            return false;
        }
        s.awaiting = true;
        s.step = None;
        s.step_since = None;
        s.summary = if s.helpers == 1 { "Waiting for a helper".into() } else { format!("Waiting for {} helpers", s.helpers) };
        self.set_status(id, Status::Working, now);
        true
    }

    /// It's over: kept for a late event or click, gone from the orb. Its request's connection, if one was waiting.
    fn end(&mut self, id: &str, now: u64) -> Option<TcpStream> {
        self.set_status(id, Status::Idle, now);
        if let Some(s) = self.sessions.remove(id) {
            self.ended.push_back(Ended { id: s.id, cwd: s.cwd, project: s.project, agent: s.agent, host: s.host });
            if self.ended.len() > 20 {
                self.ended.pop_front();
            }
        }
        self.cost_seen.remove(id);
        self.waiting.remove(id).map(|(_, held)| held)
    }

    /// You cleared it away: gone from the orb until it works, needs you or finishes again (it stays in History).
    /// Only one that's finished or quiet; one that works or needs you can't be. Nothing known about it is lost.
    fn cleared(&mut self, id: &str) -> bool {
        let Some(s) = self.sessions.get_mut(id).filter(|s| !s.cleared && matches!(s.status, Status::Done | Status::Idle)) else { return false };
        s.cleared = true;
        s.put_away = s.question.take();
        true
    }

    /// You took that back: shown again as it was. Not one that has come back by itself, or ended.
    fn uncleared(&mut self, id: &str) -> bool {
        let Some(s) = self.sessions.get_mut(id).filter(|s| s.cleared) else { return false };
        s.cleared = false;
        s.question = s.put_away.take();
        true
    }

    /// You opened it. Returns the change to announce, if any. One that can't go on without you still needs you.
    fn opened(&mut self, id: &str, now: u64) -> Option<&'static str> {
        let s = self.sessions.get_mut(id)?;
        let seen = if s.status == Status::NeedsYou { None } else { s.question.take() };
        if s.status == Status::Done {
            self.set_status(id, Status::Idle, now);
            return Some("idle");
        }
        seen.map(|_| "activity")
    }

    /// The turn finished.
    fn finished(&mut self, id: &str, event: &Value, now: u64) -> &'static str {
        self.set_status(id, Status::Done, now);
        let s = self.sessions.get_mut(id).expect("inserted above");
        let said = first_line(event["last_assistant_message"].as_str().unwrap_or_default(), 140);
        s.summary = if !said.is_empty() { said } else { s.reply.take().unwrap_or_else(|| "Finished".into()) };
        s.awaiting = false;
        s.ran_ms = Some(s.turn_ms);
        s.last_end = Some(now);
        // A piece of work counts once, at the first turn where it has done something real.
        s.task = s.work.finish_turn(s.turn_ms);
        // Fixes held while it wasn't a task yet count now that it is.
        if let Some(fixes) = s.task.then(|| s.work.counted_now()).flatten() {
            let (agent, project) = (s.agent, s.project.clone());
            self.stats.add_fixes(id, agent, &project, fixes);
        }
        let s = self.sessions.get_mut(id).expect("inserted above");
        // A turn that says nothing about it leaves an earlier question standing: you haven't replied.
        if let Some(question) = s.wrapped.take() {
            s.question = question;
        }
        let blocked = s.question.clone().filter(|q| q.blocked);
        let (agent_id, project, turn, task) = (s.agent, s.project.clone(), s.turn_ms, s.task);
        self.stats.add_turn(id, agent_id, &project, turn, task);
        let Some(q) = blocked else { return "done" };
        self.set_status(id, Status::NeedsYou, now);
        let s = self.sessions.get_mut(id).expect("inserted above");
        s.summary = q.text;
        s.ask = Some(Kind::Question);
        s.options = q.options;
        s.resting = true;
        "needs-you"
    }

    fn set_status(&mut self, id: &str, to: Status, at: u64) {
        let Some(s) = self.sessions.get_mut(id) else { return };
        if s.status == to {
            return;
        }
        match s.status {
            Status::Working => {
                s.turn_ms += at.saturating_sub(s.since);
                self.stats.add_work(id, s.agent, &s.project, s.saved_to, at);
            }
            // Answered (the agent carried on or finished), not abandoned by an ended or crashed session.
            Status::NeedsYou if matches!(to, Status::Working | Status::Done) && !s.resting => self.stats.add_approval(at.saturating_sub(s.since)),
            _ => {}
        }
        let was_waiting = s.status == Status::NeedsYou;
        s.cleared &= to == Status::Idle;
        s.status = to;
        s.since = at;
        s.saved_to = at;
        s.log_end = None;
        s.step = None;
        s.step_since = None;
        if to != Status::NeedsYou {
            s.request = None;
            s.can_answer = false;
            s.request_id = 0;
            s.ask = None;
            s.options.clear();
            s.resting = false;
        }
        // The request was settled elsewhere (in the agent's own window, or the turn ended): let its hook go.
        if was_waiting && let Some((_, mut held)) = self.waiting.remove(id) {
            reply(&mut held, &json!({}));
        }
    }

    /// Put the working time so far in the history. While Moonlet runs, only up to each chat's last sign of life: one
    /// that has gone silent may have crashed, and its time is settled when it speaks again or is swept away.
    fn save_work(&mut self, now: u64) {
        for s in self.sessions.values_mut().filter(|s| s.status == Status::Working) {
            let to = s.last_seen.min(now);
            if to > s.saved_to {
                self.stats.add_work(&s.id, s.agent, &s.project, s.saved_to, to);
                s.saved_to = to;
            }
        }
    }

    /// Moonlet is closing: the chats at work have worked until now.
    pub fn close(&mut self, now: u64) {
        for s in self.sessions.values_mut().filter(|s| s.status == Status::Working) {
            s.last_seen = now;
        }
        self.save_work(now);
        self.stats.save();
    }

    /// Output tokens a minute over the last few minutes (latest last), and when the last grid sample was taken.
    fn pulse(&mut self, now: u64) -> (Vec<u64>, u64) {
        let span = PULSE_STEP_MS * PULSE_SAMPLES as u64 + PULSE_RISE_MS + PULSE_FADE_MS;
        while self.recent.front().is_some_and(|(t, _)| now.saturating_sub(*t) > span) {
            self.recent.pop_front();
        }
        pulse_at(&self.recent, now)
    }

    pub fn live(&mut self) -> Live {
        let (tasks_today, working_ms_today) = self.stats.today_totals();
        let now = now_ms();
        // Include what running sessions have worked since it was last put in the history.
        let running: u64 = self.sessions.values().filter(|s| s.status == Status::Working).map(|s| now.saturating_sub(s.saved_to)).sum();
        let (pulse, pulse_at) = self.pulse(now);
        Live {
            sessions: self.sessions.values().filter(|s| !s.cleared).cloned().collect(),
            limits: self.limits.iter().map(|(a, l)| (*a, l.current(now))).collect(),
            tokens_per_minute: pulse.last().copied().unwrap_or(0),
            pulse,
            pulse_at,
            tasks_today,
            working_ms_today: working_ms_today + running,
            last_event: self.last_event.clone(),
            hooks_seen: self.seen.iter().map(|(a, events)| (*a, events.iter().cloned().collect())).collect(),
            recent: HashMap::from([(Agent::Cursor.id(), self.recent_cursor.clone())]),
        }
    }

    /// An agent reported its plan limits. Kept on disk when they change; true if they did.
    fn set_limits(&mut self, agent: &'static str, limits: Limits) -> bool {
        if self.limits.get(agent) == Some(&limits) {
            return false;
        }
        self.limits.insert(agent, limits);
        if let Err(e) = serde_json::to_vec(&self.limits)
            .map_err(|e| e.to_string())
            .and_then(|b| crate::paths::write_atomic(&limits_file(), &b).map_err(|e| e.to_string()))
        {
            log::warn!("couldn't save plan limits: {e}");
        }
        true
    }

    /// New log lines for a session: its tokens into today's stats, and the agent's plan limits. True if anything changed.
    fn apply(&mut self, id: &str, agent: Agent, batch: Batch, now: u64) -> bool {
        let mut changed = false;
        if let Some(limits) = batch.limits {
            changed |= self.set_limits(agent.id(), limits);
        }
        changed |= self.read_signs(id, batch.signs, now);
        // Tokens read just as the session ended still count, under the project it had.
        let project = match self.sessions.get(id) {
            Some(s) => s.project.clone(),
            None => match self.ended.iter().find(|e| e.id == id) {
                Some(e) => e.project.clone(),
                None => return changed,
            },
        };
        // Its helpers' tokens are the chat's, on their own models.
        let output: u64 = batch.tokens.iter().chain(&batch.helpers).map(|(_, t)| t.output).sum();
        if let Some(s) = self.sessions.get_mut(id) {
            s.output_tokens += output;
            if let Some((model, _)) = batch.tokens.last() {
                s.model = Some(model.clone());
            }
        }
        let agent_id = agent.id();
        for (model, tokens) in batch.tokens.iter().chain(&batch.helpers) {
            self.stats.add_tokens(id, agent_id, &project, model, tokens);
        }
        if agent == Agent::Cursor && !(batch.tokens.is_empty() && batch.helpers.is_empty()) {
            self.refresh_recent();
        }
        if output > 0 {
            self.recent.push_back((now, output));
            changed = true;
        }
        changed
    }

    /// A helper's tokens, with the event that told them. Another kind of event telling them again doesn't count twice.
    fn helper_told(&mut self, id: &str, child: &str, by: &str, agent: Agent, event: &Value, now: u64) {
        if let Some(s) = self.sessions.get_mut(id) {
            s.last_seen = now;
            s.work.acted |= crate::tasks::changes_things(event["tool_name"].as_str().unwrap_or_default());
        }
        let model = event["model"].as_str().unwrap_or(agent.id());
        let batch = hook_tokens(event, model);
        if batch.tokens.is_empty() {
            return;
        }
        if let Some(s) = self.sessions.get_mut(id)
            && s.told_by.entry(child.to_owned()).or_insert_with(|| by.to_owned()) != by
        {
            return;
        }
        self.apply(id, agent, Batch { helpers: batch.tokens, ..Batch::default() }, now);
    }

    pub fn refresh_recent(&mut self) {
        self.recent_cursor = self.stats.recent(Agent::Cursor.id(), &self.prices);
    }

    pub fn set_approvals(&mut self, claude: bool, codex: bool) {
        self.approve.insert(Agent::Claude, claude);
        self.approve.insert(Agent::Codex, codex);
    }

    /// A request is the chat's to show now: it needs you. `held`: the ticket of a hook waiting for your answer here.
    fn ask_now(&mut self, id: &str, event: &Value, held: Option<u64>, now: u64) {
        self.set_status(id, Status::NeedsYou, now);
        let asked = asked(event);
        let Some(s) = self.sessions.get_mut(id) else { return };
        s.summary = asked.summary;
        s.request = asked.request;
        s.ask = asked.ask;
        s.options = asked.options;
        s.resting = false;
        s.asked_by = crate::helpers::helper(event).map(str::to_owned);
        s.can_answer = held.is_some();
        s.request_id = held.unwrap_or(0);
    }

    fn note_seen(&mut self, agent: Agent, event: &str) {
        let seen = self.seen.entry(agent.id()).or_default();
        if !seen.contains(event) {
            seen.insert(event.to_owned());
        }
    }
}

/// You opened a session: a finished session, and the question it ended on, count as seen. Returns where it runs and its folder.
pub fn open(app: &AppHandle, id: &str) -> Option<Target> {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    let Some(s) = inner.sessions.get(id) else {
        return inner.ended.iter().find(|e| e.id == id).map(|e| Target {
            cwd: e.cwd.clone(),
            project: e.project.clone(),
            agent: e.agent,
            host: e.host.clone(),
        });
    };
    let target = Target { cwd: s.cwd.clone(), project: s.project.clone(), agent: s.agent, host: s.host.clone() };
    if let Some(change) = inner.opened(id, now_ms()) {
        let session = inner.sessions[id].clone();
        drop(inner);
        emit_session(app, change, &session);
    }
    Some(target)
}

fn reply(conn: &mut TcpStream, body: &Value) {
    let _ = writeln!(conn, "{body}");
}

fn emit_session(app: &AppHandle, change: &str, session: &Session) {
    let s = session;
    if s.cleared {
        return;
    }
    let by_itself = if s.unprompted { ", by itself" } else { "" };
    let question = if s.question.is_some() { ", question" } else { "" };
    let helpers = if s.helpers > 0 { format!(", {} helpers", s.helpers) } else { String::new() };
    if change != "activity" {
        crate::chatlog::write(&format!("{} {} {change}: {:?}{by_itself}{question}{helpers}", crate::chatlog::short(&s.id), s.agent, s.status));
    }
    let _ = app.emit("moonlet:session", json!({ "change": change, "session": session }));
}

pub fn first_line(text: &str, max: usize) -> String {
    let line = text.lines().map(|l| l.trim().trim_start_matches(['#', '>', '-', '*']).trim()).find(|l| !l.is_empty()).unwrap_or_default();
    let clean: String = line.chars().filter(|c| !matches!(c, '`' | '*')).collect();
    if clean.chars().count() > max { format!("{}…", clean.chars().take(max - 1).collect::<String>().trim_end()) } else { clean }
}

fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// The step it's on, in a few words.
fn doing(event: &Value) -> String {
    let d = describe(event);
    let verb = match d.verb {
        "run" => "Running",
        "delete" => "Deleting",
        "edit" => "Editing",
        "read" => "Reading",
        "open" => "Opening",
        "search" => "Searching",
        "start" => "Starting",
        "ask" => "Asking",
        "share" => "Sharing",
        _ => "Using",
    };
    format!("{verb} {}", d.subject)
}

struct Described {
    done: String,
    verb: &'static str,
    subject: String,
}

/// A tool call in a few words: what was done ("Ran npm test"), and for a permission
/// request the verb and its subject ("run", "npm test").
fn describe(event: &Value) -> Described {
    let tool = event["tool_name"].as_str().unwrap_or("a tool");
    let input = &event["tool_input"];
    let text = |k: &str| input[k].as_str().unwrap_or_default();
    let (verb, subject, done) = match tool {
        "Bash" | "shell" | "Shell" | "exec_command" => ("run", first_line(text("command"), 80), "Ran"),
        "Delete" => ("delete", file_name(text("file_path")).to_owned(), "Deleted"),
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
            ("edit", file_name(if text("file_path").is_empty() { text("notebook_path") } else { text("file_path") }).to_owned(), "Edited")
        }
        "apply_patch" => ("edit", "files".into(), "Edited"),
        "Read" => ("read", file_name(text("file_path")).to_owned(), "Read"),
        "WebFetch" => {
            ("open", text("url").split("://").nth(1).unwrap_or(text("url")).split('/').next().unwrap_or_default().to_owned(), "Read")
        }
        "WebSearch" => ("search", "the web".into(), "Searched"),
        "Glob" | "Grep" => ("search", "the code".into(), "Searched"),
        "Task" | "Agent" => ("start", "a helper".into(), "Started"),
        _ if matches!(ask::read(event), Some(a) if a.kind == Kind::Question) => ("ask", "you a question".into(), "Asked"),
        _ if matches!(ask::read(event), Some(a) if a.kind == Kind::Plan) => ("share", "a plan".into(), "Shared"),
        t if t.starts_with("mcp__") => ("use", t.rsplit("__").next().unwrap_or(t).replace('_', " "), "Used"),
        t if t.starts_with("MCP:") => ("use", t["MCP:".len()..].replace('_', " "), "Used"),
        t => ("use", t.to_owned(), "Used"),
    };
    let subject = if subject.is_empty() {
        match verb {
            "run" => "a command",
            "edit" | "read" | "delete" => "a file",
            "open" => "a page",
            _ => "a tool",
        }
        .to_owned()
    } else {
        subject
    };
    Described { done: format!("{done} {subject}"), verb, subject }
}

/// What a request's card says.
struct Asked {
    summary: String,
    request: Option<String>,
    ask: Option<Kind>,
    options: Vec<String>,
}

fn asked(event: &Value) -> Asked {
    if let Some(a) = ask::read(event) {
        let summary = match (a.kind, a.text.is_empty()) {
            (Kind::Question, false) => a.text,
            (Kind::Question, true) => "Has a question for you".into(),
            (Kind::Plan, false) => format!("Plan ready: {}", a.text),
            (Kind::Plan, true) => "Has a plan for you to review".into(),
            (Kind::Choice, _) => "Needs you to choose".into(),
        };
        return Asked { summary, request: None, ask: Some(a.kind), options: a.options };
    }
    let d = describe(event);
    Asked { summary: format!("Wants to {}", d.verb), request: Some(d.subject), ask: None, options: Vec::new() }
}

/// What a Notification means for a session in `status`: only a prompt that's waiting for you counts. Grok's terminal
/// sends it for a permission, a plan or a diff to review, without saying which (its `message` is display text that
/// changes between releases), and can't take an answer from a hook. A request already on a card says more, so it stays.
fn notified(event: &Value, status: Status) -> Option<Asked> {
    let waiting = event["notification_type"] == "permission_prompt" && status != Status::NeedsYou;
    waiting.then(|| Asked { summary: "Needs your answer".into(), request: None, ask: Some(Kind::Choice), options: Vec::new() })
}

/// Whether a request can wait for your answer in Moonlet: a yes or no, with approving on and the orb on screen.
fn answerable(event: &Value, approve: bool, shown: bool) -> bool {
    approve && shown && ask::read(event).is_none()
}

/// The branch checked out in `cwd`, read from git's own files (no git process).
fn git_branch(cwd: &str) -> Option<String> {
    if cwd.is_empty() {
        return None;
    }
    let mut dir = Some(Path::new(cwd));
    while let Some(d) = dir {
        let git = d.join(".git");
        let head = if git.is_dir() {
            std::fs::read_to_string(git.join("HEAD")).ok()
        } else if git.is_file() {
            let pointer = std::fs::read_to_string(&git).ok()?;
            let gitdir = pointer.trim().strip_prefix("gitdir:")?.trim().to_owned();
            std::fs::read_to_string(d.join(gitdir).join("HEAD")).ok()
        } else {
            None
        };
        if let Some(head) = head {
            return head.trim().strip_prefix("ref: refs/heads/").map(str::to_owned);
        }
        dir = d.parent();
    }
    None
}

fn new_session(id: &str, agent: Agent, event: &Value, now: u64) -> Session {
    let cwd = event["cwd"].as_str().unwrap_or_default().to_owned();
    let project = file_name(cwd.trim_end_matches(['/', '\\'])).to_owned();
    let bare = crate::naming::is_bare(&cwd, &crate::paths::home());
    let seed = id.bytes().fold(7u32, |h, b| h.wrapping_mul(31).wrapping_add(b as u32)) % 360;
    Session {
        id: id.to_owned(),
        agent: agent.id(),
        project: if project.is_empty() { "untitled".into() } else { project },
        branch: git_branch(&cwd),
        cwd,
        status: Status::Idle,
        since: now,
        summary: "Ready".into(),
        title: None,
        helpers: 0,
        step: None,
        step_since: None,
        context_used: None,
        context_max: None,
        request: None,
        can_answer: false,
        request_id: 0,
        ask: None,
        options: Vec::new(),
        question: None,
        unprompted: false,
        wrapped: None,
        resting: false,
        ran_ms: None,
        task: false,
        model: event["model"].as_str().map(str::to_owned),
        output_tokens: 0,
        seed,
        cleared: false,
        put_away: None,
        last_seen: now,
        turn_ms: 0,
        saved_to: now,
        work: Default::default(),
        last_end: None,
        stopped_at: None,
        bare,
        named: 0,
        // Resumed, forked and compacted sessions carry history from before; a new or cleared one doesn't.
        fresh: event["hook_event_name"] == "SessionStart" && matches!(event["source"].as_str(), Some("startup" | "clear")),
        reply: None,
        host: None,
        team: Default::default(),
        told_by: HashMap::new(),
        awaiting: false,
        asked_by: None,
        log_end: None,
    }
}

/// Tokens an agent reported with its hook (Cursor's `stop`), as a log batch. Those of helpers on other models come
/// in a list of their own (grok.rs).
fn hook_tokens(event: &Value, model: &str) -> Batch {
    let read = |t: &Value| {
        let n = |k: &str| t[k].as_u64().unwrap_or(0);
        Tokens { input: n("input"), cache_write: n("cache_write"), cache_write_1h: 0, cache_read: n("cache_read"), output: n("output") }
    };
    let used = |model: &str, t: &Value| Some((model.to_owned(), read(t))).filter(|(_, t)| !t.is_empty());
    let helpers = event["helper_tokens"].as_array().into_iter().flatten().filter_map(|t| used(t["model"].as_str()?, t)).collect();
    Batch { tokens: used(model, &event["tokens"]).into_iter().collect(), helpers, ..Batch::default() }
}

/// Tokens that came to light after their event, or after their chat closed.
pub fn late_tokens(app: &AppHandle, agent: Agent, event: &Value) {
    let batch = hook_tokens(event, event["model"].as_str().unwrap_or(agent.id()));
    if batch.tokens.is_empty() && batch.helpers.is_empty() {
        return;
    }
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    if inner.apply(event["session_id"].as_str().unwrap_or_default(), agent, batch, now_ms()) {
        let _ = app.emit("moonlet:live", inner.live());
    }
}

/// A chat's own log and its helpers'.
struct Log {
    agent: Agent,
    path: PathBuf,
    reader: Reader,
    helpers: HelperLogs,
}

impl Log {
    /// What's new. `helpers`: look at theirs too. `last`: it's the last look.
    fn read(&mut self, id: &str, helpers: bool, last: bool) -> Batch {
        let mut batch = self.reader.read(self.agent, &self.path);
        if helpers {
            batch.helpers = self.helpers.read(self.agent, id, &self.path, last);
        }
        batch
    }
}

/// One hook event from an agent. `host` is where it runs, when the hook could tell. `conn` is the
/// hook's connection: a permission request is answered on it (at once, or when you answer in Moonlet).
/// An event from an agent's hook (`conn`, to answer it), or from a Codex app chat's log (codex_follow.rs: no hook to
/// answer, and marked `moonlet_from_log`).
pub fn on_hook(app: &AppHandle, agent: Agent, event: &Value, host: Option<Host>, conn: Option<TcpStream>) {
    let name = event["hook_event_name"].as_str().unwrap_or_default();
    let mut conn = conn;
    let Some(id) = event["session_id"].as_str().filter(|s| !s.is_empty()) else {
        if let Some(mut c) = conn {
            reply(&mut c, &json!({}));
        }
        return;
    };
    let from_log = event["moonlet_from_log"].as_bool() == Some(true);
    // Its own hook speaks for a chat followed from its log: from now on the hook tells it.
    if agent == Agent::Codex && !from_log {
        app.state::<CodexFollow>().0.lock().unwrap().forget(id);
    }
    // A Codex helper's event: its log names the chat it works for.
    if agent == Agent::Codex
        && let Some(log) = event["transcript_path"].as_str().filter(|p| !p.is_empty())
    {
        match crate::helpers::codex_chat(Path::new(log)) {
            CodexChat::Own => {}
            CodexChat::Reviewer { .. } => {
                if let Some(mut c) = conn {
                    reply(&mut c, &json!({}));
                }
                return;
            }
            CodexChat::Helper { id: helper, parent } => {
                let mut theirs = event.clone();
                theirs["agent_id"] = json!(helper);
                theirs["session_id"] = json!(parent);
                theirs.as_object_mut().map(|o| o.remove("transcript_path"));
                if name == "PermissionRequest" {
                    // Its request is a real one, on its chat's card.
                    return on_hook(app, agent, &theirs, host, conn.take());
                }
                let core = app.state::<Core>();
                let mut inner = core.0.lock().unwrap();
                let Some(s) = inner.sessions.get_mut(&parent) else { return };
                if matches!(name, "Stop" | "SessionEnd" | "Interrupt") {
                    s.team.remove(&helper);
                } else {
                    s.team.add(&helper);
                }
                s.helpers = s.team.count();
                let change = if name == "PostToolUse" { inner.helper_step(&parent, &theirs, now_ms()) } else { "activity" };
                let session = inner.sessions[&parent].clone();
                drop(inner);
                emit_session(app, change, &session);
                return;
            }
        }
    }
    // A Codex chat whose requests its own reviewer decides, by its log (read before the lock: it reads files).
    let reviewed = agent == Agent::Codex && name == "PermissionRequest" && codex_log(event, id).is_some_and(|log| crate::helpers::codex_reviewer_decides(&log));
    let now = now_ms();
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    // Heard from its hooks (the Agents page says which have spoken); a log isn't a hook.
    if !from_log {
        inner.last_event.insert(agent.id(), now);
        inner.note_seen(agent, event["source_event"].as_str().unwrap_or(name));
    }
    // The Codex app's own small asks (a chat's title, a summary) run as short chats of their own: no one's work, so
    // never on the orb and never counted. Known by their first prompt; anything after it is theirs too.
    if agent == Agent::Codex && (inner.app_asks.iter().any(|a| a == id) || (name == "UserPromptSubmit" && app_ask(event))) {
        if !inner.app_asks.iter().any(|a| a == id) {
            inner.app_asks.push_back(id.to_owned());
            if inner.app_asks.len() > 50 {
                inner.app_asks.pop_front();
            }
        }
        let shown = inner.sessions.remove(id).is_some();
        inner.cost_seen.remove(id);
        inner.waiting.remove(id);
        drop(inner);
        if shown {
            let _ = app.emit("moonlet:removed", id);
        }
        return;
    }
    // A helper's own event (Cursor): it's no chat of its own, and what it used is its chat's.
    if matches!(name, "HelperNote" | "HelperStop")
        && let Some(child) = event["child"].as_str()
    {
        inner.helper_told(id, child, name, agent, event, now);
        if inner.sessions.contains_key(child) {
            inner.end(child, now);
            let _ = app.emit("moonlet:removed", child);
        }
        if name == "HelperNote" {
            let live = inner.live();
            drop(inner);
            let _ = app.emit("moonlet:live", live);
            return;
        }
    }
    // Grok: a helper started for this chat, or one of them stopped.
    if matches!(name, "HelperStart" | "HelperStop") {
        let helper = event["helper"].as_str().unwrap_or_default();
        let chat = if name == "HelperStart" { inner.sessions.contains_key(id).then(|| id.to_owned()) } else { inner.sessions.values_mut().find_map(|s| s.team.remove(helper).then(|| s.id.clone())) };
        let Some(s) = chat.and_then(|c| inner.sessions.get_mut(&c)) else { return };
        if name == "HelperStart" {
            s.team.add(helper);
        }
        s.helpers = s.team.count();
        s.last_seen = now;
        let session = s.clone();
        drop(inner);
        emit_session(app, "activity", &session);
        return;
    }
    if name == "SessionEnd" {
        // The last reply may have landed in the log after the latest poll: read it before letting go.
        if let Some(mut log) = inner.readers.remove(id) {
            let batch = log.read(id, true, true);
            inner.apply(id, log.agent, batch, now);
        }
        if let Some(mut held) = inner.end(id, now) {
            reply(&mut held, &json!({}));
        }
        drop(inner);
        let _ = app.emit("moonlet:removed", id);
        return;
    }
    // An event from a session that already ended: a late one (each hook is its own process, so Cursor's stop can land
    // after its sessionEnd) counts its tokens but doesn't bring it back; a new start or prompt does (`brings_back`).
    if !inner.sessions.contains_key(id) && inner.ended.iter().any(|e| e.id == id) {
        if !brings_back(name) {
            if name == "Stop" && event.get("tokens").is_some() {
                let model = event["model"].as_str().unwrap_or(agent.id()).to_owned();
                inner.apply(id, agent, hook_tokens(event, &model), now);
            }
            return;
        }
        inner.ended.retain(|e| e.id != id);
    }
    let session = inner.sessions.entry(id.to_owned()).or_insert_with(|| new_session(id, agent, event, now));
    session.last_seen = now;
    // The latest one wins: a resumed session can come back in a different window. A start or prompt where the
    // hook couldn't tell clears it, so a click opens the folder instead of an old window.
    if host.is_some() || matches!(name, "SessionStart" | "UserPromptSubmit") {
        if !session.host.as_ref().is_some_and(crate::host::known) && host.as_ref().is_some_and(crate::host::known) {
            let chat = host.as_ref().is_some_and(|h| h.chat.is_some());
            crate::chatlog::write(&format!("{} {} place known: {}", crate::chatlog::short(id), agent.id(), if chat { "its chat" } else { "its window" }));
        }
        session.host = host;
    }
    // The chat's own link comes with every event, so a click is right even before its window is known.
    if let Some(chat) = event["moonlet_chat"].as_str()
        && session.host.as_ref().is_none_or(|h| h.chat.is_none())
        && let Some(place) = crate::host::only_chat(chat)
    {
        crate::chatlog::write(&format!("{} {} place known: its chat", crate::chatlog::short(id), agent.id()));
        session.host = Some(match session.host.take() {
            Some(h) => Host { chat: place.chat, ..h },
            None => place,
        });
    }
    // A chat in the Codex app, whose window its hooks often can't see. One you've taken to a terminal is there.
    if agent == Agent::Codex
        && session.host.as_ref().is_none_or(|h| h.chat.is_none() && h.window.is_none())
        && event["transcript_path"].as_str().is_some_and(|log| crate::helpers::in_codex_app(Path::new(log)))
        && let Some(chat) = crate::host::codex_app_chat(id)
    {
        crate::chatlog::write(&format!("{} {} place known: its chat", crate::chatlog::short(id), agent.id()));
        let at = session.host.take().unwrap_or_default();
        session.host = Some(Host { chat: Some(chat), ..at });
    }
    let fresh = session.fresh;
    if let Some(title) = event["moonlet_title"].as_str() {
        session.title = Some(title.to_owned());
    }
    if let (Some(used), Some(max)) = (event["moonlet_context"][0].as_u64(), event["moonlet_context"][1].as_u64()) {
        (session.context_used, session.context_max) = (Some(used), Some(max));
    }
    if agent == Agent::Claude {
        session.team.note(event);
        session.helpers = session.team.count();
        if let Some(title) = event["session_title"].as_str().filter(|t| !t.is_empty()) {
            session.title = Some(title.to_owned());
        }
        // A helper's step arrives as the chat's own. It's work for the chat, but never its turn: a finished chat
        // stays finished.
        if name == "PostToolUse" && crate::helpers::helper(event).is_some() {
            let change = inner.helper_step(id, event, now);
            let session = inner.sessions[id].clone();
            drop(inner);
            emit_session(app, change, &session);
            return;
        }
    }
    // Codex names its log only once the first turn starts, so the reader may begin a few events in.
    if let Some(path) = event["transcript_path"].as_str().filter(|p| !p.is_empty() && !inner.reading.contains(id)) {
        inner.readers.entry(id.to_owned()).or_insert_with(|| Log {
            agent,
            path: PathBuf::from(path),
            reader: Reader::new(agent, Path::new(path), fresh),
            helpers: HelperLogs::new(now),
        });
    }
    // Cursor's reply comes just before its turn ends: keep it for the finished card.
    if name == "AgentReply" {
        let said = first_line(event["text"].as_str().unwrap_or_default(), 140);
        inner.sessions.get_mut(id).expect("inserted above").reply = Some(said).filter(|s| !s.is_empty());
        return;
    }
    // Anything else from the chat means a request still unshown went on without anyone: it never shows.
    if name != "PermissionRequest" {
        inner.asks.remove(id);
    }
    let change = match name {
        "SessionStart" => "started",
        "UserPromptSubmit" => inner.prompted(id, event, now),
        "PostToolUse" => inner.used_tool(id, event, now),
        // An agent that runs everything without asking (Codex never asking, Claude Code skipping permissions) waits for
        // nobody: nothing to show.
        "PermissionRequest" if event["permission_mode"] == "bypassPermissions" => "activity",
        "PermissionRequest" => {
            // A newer request replaces an older one still held; the older goes back to the agent's own prompt.
            if let Some((_, mut older)) = inner.waiting.remove(id) {
                reply(&mut older, &json!({}));
            }
            // Asking to change something is work too, whatever the answer.
            let s = inner.sessions.get_mut(id).expect("inserted above");
            s.work.acted |= crate::tasks::changes_things(event["tool_name"].as_str().unwrap_or_default());
            // Held for an answer here when you answer here (and a hook waits for one), unless Codex's own reviewer
            // decides this chat's requests: then it's never held, as Codex hands it to the reviewer only once its hook
            // has had its say.
            let approve = inner.approve.get(&agent).copied().unwrap_or(false);
            if conn.is_some() && !reviewed && answerable(event, approve, crate::ORB_SHOWN.load(Ordering::Relaxed)) {
                inner.ticket += 1;
                let request_id = inner.ticket;
                inner.waiting.insert(id.to_owned(), (request_id, conn.take().expect("unused")));
                let (app, sid) = (app.clone(), id.to_owned());
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(APPROVAL_WAIT_SECS));
                    expire(&app, &sid, request_id);
                });
                inner.ask_now(id, event, Some(request_id), now);
                "needs-you"
            } else {
                // Shown only if it's still waiting once nobody else is deciding.
                inner.ticket += 1;
                let ticket = inner.ticket;
                inner.asks.insert(id.to_owned(), (ticket, event.clone()));
                if reviewed {
                    crate::chatlog::write(&format!("{} codex asks its reviewer", crate::chatlog::short(id)));
                }
                watch_ask(app.clone(), id.to_owned(), ticket, reviewed, SystemTime::now());
                "activity"
            }
        }
        "Notification" => {
            let Some(asked) = notified(event, inner.sessions[id].status) else { return };
            inner.set_status(id, Status::NeedsYou, now);
            let s = inner.sessions.get_mut(id).expect("inserted above");
            s.summary = asked.summary;
            s.request = asked.request;
            s.ask = asked.ask;
            s.options = asked.options;
            "needs-you"
        }
        // Codex: you stopped the turn. Its time stays with the work, which counts if your next message carries it on.
        "Interrupt" => {
            inner.set_status(id, Status::Idle, now);
            let s = inner.sessions.get_mut(id).expect("inserted above");
            s.summary = "Stopped".into();
            s.cut_short(now);
            "idle"
        }
        "Stop" => {
            // Cursor reports the turn's tokens with its end.
            if event.get("tokens").is_some() {
                let model = event["model"].as_str().map(str::to_owned).or_else(|| inner.sessions[id].model.clone()).unwrap_or_else(|| agent.id().into());
                inner.apply(id, agent, hook_tokens(event, &model), now);
            }
            // Cursor also says when a turn was stopped or failed; those aren't finished tasks.
            if let Some(ended @ ("aborted" | "error")) = event["status"].as_str() {
                inner.set_status(id, Status::Idle, now);
                let s = inner.sessions.get_mut(id).expect("inserted above");
                s.summary = if ended == "aborted" { "Stopped".into() } else { "Stopped by an error".into() };
                s.reply = None;
                s.cut_short(now);
                "idle"
            } else if inner.waits_for_helpers(id, now) {
                // Codex, Grok and Claude Code alike: helpers still at work, so not finished.
                "activity"
            } else {
                inner.finished(id, event, now)
            }
        }
        _ => {
            if let Some(mut c) = conn {
                reply(&mut c, &json!({}));
            }
            return;
        }
    };
    // A permission request nobody will answer in Moonlet goes straight back to the agent.
    if let Some(mut c) = conn.filter(|_| name == "PermissionRequest") {
        reply(&mut c, &json!({}));
    }
    let working = inner.sessions.values().filter(|s| s.status == Status::Working).count();
    inner.stats.note_parallel(working);
    let session = inner.sessions[id].clone();
    drop(inner);
    emit_session(app, change, &session);
}

/// The wait for an answer ran out: let the agent ask in its own window.
/// A request held back may go on without anyone in this long (an agent continuing on its own).
const ASK_GRACE: Duration = Duration::from_secs(2);

/// How long a request Codex's reviewer decides may go without it taking it up before it's yours: a reviewer starting
/// anew reads the whole chat first.
const REVIEW_WAIT: Duration = Duration::from_secs(60);

/// Watch a request held back (`Inner::asks`). One that Codex's own reviewer decides (`reviewed`) is never yours: once
/// the reviewer has taken it up, it's let go, however long the step then runs. Only if none takes it up (a request
/// Codex puts to you after all, like a site its rules keep from the reviewer) does it show. Any other request shows
/// if it's still waiting a moment on. Anything else from the chat in the meantime means it went on, and it never shows.
fn watch_ask(app: AppHandle, id: String, ticket: u64, reviewed: bool, asked: SystemTime) {
    thread::spawn(move || {
        let held = |app: &AppHandle| app.state::<Core>().0.lock().unwrap().asks.get(&id).is_some_and(|(t, _)| *t == ticket);
        thread::sleep(ASK_GRACE);
        if reviewed {
            let sessions = codex_home().join("sessions");
            loop {
                if !held(&app) {
                    return;
                }
                if crate::helpers::codex_review_taken(&sessions, &id, asked) {
                    let core = app.state::<Core>();
                    let mut inner = core.0.lock().unwrap();
                    if inner.asks.get(&id).is_some_and(|(t, _)| *t == ticket) {
                        inner.asks.remove(&id);
                        crate::chatlog::write(&format!("{} codex reviewer took it", crate::chatlog::short(&id)));
                    }
                    return;
                }
                if SystemTime::now().duration_since(asked).unwrap_or_default() >= REVIEW_WAIT {
                    crate::chatlog::write(&format!("{} codex reviewer never took it", crate::chatlog::short(&id)));
                    break;
                }
                thread::sleep(Duration::from_secs(1));
            }
        }
        let core = app.state::<Core>();
        let mut inner = core.0.lock().unwrap();
        let Some((_, event)) = inner.asks.remove(&id).filter(|(t, _)| *t == ticket) else { return };
        inner.ask_now(&id, &event, None, now_ms());
        let Some(session) = inner.sessions.get(&id).cloned() else { return };
        drop(inner);
        emit_session(&app, "needs-you", &session);
    });
}

fn codex_home() -> PathBuf {
    std::env::var_os("CODEX_HOME").map_or_else(|| crate::paths::home().join(".codex"), PathBuf::from)
}

/// A Codex chat's log: where its hook says, or else the one named for it ("rollout-<time>-<id>.jsonl"), today's or
/// yesterday's.
fn codex_log(event: &Value, id: &str) -> Option<PathBuf> {
    if let Some(log) = event["transcript_path"].as_str().filter(|p| !p.is_empty()) {
        return Some(PathBuf::from(log));
    }
    let sessions = codex_home().join("sessions");
    let today = chrono::Local::now().date_naive();
    let name = format!("-{id}.jsonl");
    [Some(today), today.pred_opt()].into_iter().flatten().find_map(|day| {
        std::fs::read_dir(sessions.join(day.format("%Y/%m/%d").to_string())).ok()?.flatten().map(|f| f.path()).find(|p| p.to_string_lossy().ends_with(&name))
    })
}

fn expire(app: &AppHandle, id: &str, ticket: u64) {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    if inner.waiting.get(id).is_none_or(|(t, _)| *t != ticket) {
        return;
    }
    if let Some((_, mut held)) = inner.waiting.remove(id) {
        reply(&mut held, &json!({}));
    }
    let Some(s) = inner.sessions.get_mut(id) else { return };
    s.can_answer = false;
    s.request_id = 0;
    let session = s.clone();
    drop(inner);
    emit_session(app, "expired", &session);
}

/// Approve or deny the waiting permission request `request_id`. False if that request isn't waiting any more.
pub fn answer(app: &AppHandle, id: &str, request_id: u64, allow: bool) -> bool {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    if inner.waiting.get(id).is_none_or(|(t, _)| *t != request_id) {
        return false;
    }
    let Some((_, mut held)) = inner.waiting.remove(id) else { return false };
    reply(&mut held, &json!({ "decision": if allow { "allow" } else { "deny" } }));
    let request = inner.sessions.get(id).and_then(|s| s.request.clone()).unwrap_or_default();
    inner.set_status(id, Status::Working, now_ms());
    let Some(s) = inner.sessions.get_mut(id) else { return true };
    s.summary = if allow { format!("Approved {request}") } else { "Denied, finding another way".into() };
    let session = s.clone();
    drop(inner);
    emit_session(app, "working", &session);
    true
}


/// Clear a chat away. False when it can't be (it's working, or needs you).
pub fn clear(app: &AppHandle, id: &str) -> bool {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    let cleared = inner.cleared(id);
    if cleared {
        crate::chatlog::write(&format!("{} cleared", crate::chatlog::short(id)));
        let _ = app.emit("moonlet:removed", id);
    }
    cleared
}

pub fn unclear(app: &AppHandle, id: &str) -> bool {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    let back = inner.uncleared(id);
    if back {
        crate::chatlog::write(&format!("{} cleared no more", crate::chatlog::short(id)));
        let session = inner.sessions[id].clone();
        drop(inner);
        emit_session(app, "activity", &session);
    }
    back
}

/// Limits from a background check (limits_check.rs): kept, and the windows redraw if they changed.
pub fn set_agent_limits(app: &AppHandle, agent: Agent, limits: Limits) {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    if inner.set_limits(agent.id(), limits) {
        // Sent before letting go: a snapshot that arrived after a newer change would undo it on screen.
        let _ = app.emit("moonlet:live", inner.live());
    }
}

/// Claude Code's status line: exact cost, model and plan limits.
pub fn on_status(app: &AppHandle, event: &Value) {
    let core = app.state::<Core>();
    let mut inner = core.0.lock().unwrap();
    inner.last_event.insert(Agent::Claude.id(), now_ms());
    inner.note_seen(Agent::Claude, "StatusLine");
    let id = event["session_id"].as_str().unwrap_or_default().to_owned();
    if let (Some(total), Some(s)) = (event["cost"]["total_cost_usd"].as_f64(), inner.sessions.get(&id)) {
        let (agent, project, fresh) = (s.agent, s.project.clone(), s.fresh);
        // The first figure is a baseline, unless Moonlet saw the session start: then all of it is this session's.
        let spent = match inner.cost_seen.insert(id.clone(), total) {
            Some(before) => (total - before).max(0.0),
            None if fresh => total,
            None => 0.0,
        };
        inner.stats.add_exact_cost(&id, agent, &project, spent);
    }
    if let (Some(max), Some(s)) = (event["context_window"]["context_window_size"].as_u64().filter(|m| *m > 0), inner.sessions.get_mut(&id)) {
        s.context_max = Some(max);
    }
    if let (Some(model), Some(s)) = (event["model"]["id"].as_str(), inner.sessions.get_mut(&id)) {
        s.model = Some(model.to_owned());
    }
    if let Some(limits) = claude_limits(event)
        && inner.set_limits(Agent::Claude.id(), limits)
    {
        // Sent before letting go: a snapshot that arrived after a newer change would undo it on screen.
        let _ = app.emit("moonlet:live", inner.live());
    }
}

/// Read new log lines for active sessions, every few seconds; tidy up stale sessions now and then.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut tick: u64 = 0;
        loop {
            thread::sleep(Duration::from_millis(2500));
            tick += 1;
            poll(&app);
            follow_codex(&app);
            if tick.is_multiple_of(4) {
                drop_closed(&app);
                look_at_codex(&app);
                settle_all(&app);
            }
            if tick.is_multiple_of(24) {
                sweep(&app);
            }
            if tick.is_multiple_of(8) {
                // Taken under the lock, written outside it.
                let snapshot = {
                    let core = app.state::<Core>();
                    let mut inner = core.0.lock().unwrap();
                    inner.save_work(now_ms());
                    inner.stats.snapshot()
                };
                if let Some(bytes) = snapshot
                    && !Store::write(&bytes)
                {
                    app.state::<Core>().0.lock().unwrap().stats.mark_dirty();
                }
            }
        }
    });
}

fn poll(app: &AppHandle) {
    let core = app.state::<Core>();
    let now = now_ms();
    // Take the readers out, so logs are read without holding the lock.
    let mut jobs: Vec<(String, bool, Log)> = {
        let mut inner = core.0.lock().unwrap();
        let active: Vec<(String, bool)> = inner
            .sessions
            .values()
            // A finished chat too: its log says when it starts again.
            .filter(|s| matches!(s.status, Status::Working | Status::NeedsYou) || s.agent != Agent::Cursor.id() || now.saturating_sub(s.last_seen) < 30_000)
            // Its helpers have something new only while it's at it.
            .map(|s| (s.id.clone(), matches!(s.status, Status::Working | Status::NeedsYou) || now.saturating_sub(s.last_seen) < 120_000))
            .collect();
        let jobs: Vec<_> = active.into_iter().filter_map(|(id, helpers)| inner.readers.remove(&id).map(|log| (id, helpers, log))).collect();
        inner.reading = jobs.iter().map(|(id, ..)| id.clone()).collect();
        jobs
    };
    // Even with no log to read, keep going: a Codex session works before its log exists, and its time still moves.
    let batches: Vec<_> = jobs.iter_mut().map(|(id, helpers, log)| log.read(id, *helpers, false)).collect();
    let mut inner = core.0.lock().unwrap();
    let mut changed = false;
    inner.reading.clear();
    for ((id, _, mut log), batch) in jobs.into_iter().zip(batches) {
        changed |= inner.apply(&id, log.agent, batch, now);
        if inner.sessions.contains_key(&id) {
            inner.readers.insert(id, log);
        } else {
            // It ended while its log was being read, so its own final read found no reader: do it here.
            let last = log.read(&id, true, true);
            changed |= inner.apply(&id, log.agent, last, now);
        }
    }
    // While agents work, the running time and tokens a minute move on their own.
    if changed || inner.sessions.values().any(|s| s.status == Status::Working) {
        // Sent before letting go: a snapshot that arrived after a newer change would undo it on screen.
        let _ = app.emit("moonlet:live", inner.live());
    }
}

/// How long a finished (or idle) session stays on the orb and in the panel after its last event. It's in
/// History for good; the orb is for what's happening now, so its agent's orbit leaves with it.
const DONE_KEEP_MS: u64 = 15 * 60_000;
/// One that's waiting on you (or working) stays longer: a crashed agent never says goodbye, but you may be at lunch.
const WAITING_KEEP_MS: u64 = 3 * 3_600_000;

/// How long helpers may say nothing before a chat that only waits for them counts as over.
const HELPERS_QUIET_MS: u64 = 10 * 60_000;
/// How long after its turn ended a chat's log must say more for it to be working again (its last lines can land late).
const WOKE_MS: u64 = 4_000;

/// How long a hook may be late before its chat's log is believed instead.
const SETTLE_MS: u64 = 8_000;

fn settle_all(app: &AppHandle) {
    let core = app.state::<Core>();
    let now = now_ms();
    let mut inner = core.0.lock().unwrap();
    let ids: Vec<String> = inner.sessions.keys().cloned().collect();
    let settled: Vec<(&'static str, Session)> = ids.iter().filter_map(|id| inner.settle(id, now).map(|change| (change, inner.sessions[id].clone()))).collect();
    drop(inner);
    for (change, session) in settled {
        emit_session(app, change, &session);
    }
}

/// Codex app chats its hooks don't tell Moonlet about (it was open when they were added, or they aren't trusted yet),
/// followed from their logs and told as their hooks would have (codex_follow.rs). Only once Codex is connected.
fn follow_codex(app: &AppHandle) {
    let follow = app.state::<CodexFollow>();
    // Whether Codex is connected, read from its settings every 30 seconds rather than every look.
    let connected = follow.0.lock().unwrap().connected(|| crate::agents::status(Agent::Codex).connected);
    if !connected {
        return;
    }
    let home = codex_home();
    // Chats Moonlet knows from their hooks, or saw end: never told from a log.
    let heard: HashSet<String> = {
        let core = app.state::<Core>();
        let inner = core.0.lock().unwrap();
        let ours = follow.0.lock().unwrap();
        inner.sessions.keys().chain(inner.ended.iter().map(|e| &e.id)).filter(|id| !ours.is_ours(id)).cloned().collect()
    };
    let events = follow.0.lock().unwrap().poll(&home.join("sessions"), std::time::SystemTime::now(), &heard);
    for event in events {
        on_hook(app, Agent::Codex, &event, None, None);
    }
}

/// Codex's helpers at work and its chats' titles, from its own files (only while it has a chat here).
fn look_at_codex(app: &AppHandle) {
    let core = app.state::<Core>();
    let codex = Agent::Codex.id();
    if !core.0.lock().unwrap().sessions.values().any(|s| s.agent == codex) {
        return;
    }
    let home = codex_home();
    let mut at_work = crate::helpers::codex_at_work(&home.join("sessions"), std::time::SystemTime::now());
    let titles = std::fs::read_to_string(home.join("session_index.jsonl")).map(|t| crate::helpers::codex_titles(&t)).unwrap_or_default();
    let mut guard = core.0.lock().unwrap();
    let inner = &mut *guard;
    let mut changed = false;
    for s in inner.sessions.values_mut().filter(|s| s.agent == codex) {
        changed |= s.team.set(at_work.remove(&s.id).unwrap_or_default());
        s.helpers = s.team.count();
        if let Some(title) = titles.get(&s.id).filter(|t| s.title.as_ref() != Some(*t)) {
            s.title = Some(title.clone());
            if let Some(name) = s.named_by_title() {
                inner.stats.set_project(&s.id, &name);
            }
            changed = true;
        }
    }
    if changed {
        let _ = app.emit("moonlet:live", inner.live());
    }
}

/// Chats in the middle of something whose agent has closed: it can't finish, and may not have said goodbye.
fn drop_closed(app: &AppHandle) {
    let core = app.state::<Core>();
    let now = now_ms();
    let mut inner = core.0.lock().unwrap();
    let closed: Vec<String> = inner
        .sessions
        .values()
        .filter(|s| (s.status == Status::Working || (s.status == Status::NeedsYou && !s.resting)) && s.host.as_ref().is_some_and(crate::host::closed))
        .map(|s| s.id.clone())
        .collect();
    let mut held: Vec<TcpStream> = Vec::new();
    for id in &closed {
        inner.readers.remove(id);
        held.extend(inner.end(id, now));
    }
    drop(inner);
    for mut conn in held {
        reply(&mut conn, &json!({}));
    }
    for id in closed {
        crate::chatlog::write(&format!("{} gone: its agent closed", id.get(..8).unwrap_or(&id)));
        let _ = app.emit("moonlet:removed", id);
    }
}

/// Sessions that went quiet: a crashed agent never says goodbye.
fn sweep(app: &AppHandle) {
    let core = app.state::<Core>();
    let now = now_ms();
    let mut inner = core.0.lock().unwrap();
    // The seven days move on at midnight.
    inner.refresh_recent();
    let stale: Vec<(String, Status, u64)> = inner.sessions.values().map(|s| (s.id.clone(), s.status, s.last_seen)).collect();
    let mut gone = Vec::new();
    let mut idled = Vec::new();
    for (id, status, last_seen) in stale {
        let quiet = now.saturating_sub(last_seen);
        if status == Status::Working && inner.sessions[&id].awaiting && quiet > HELPERS_QUIET_MS {
            let s = inner.sessions.get_mut(&id).expect("listed above");
            (s.awaiting, s.helpers, s.team) = (false, 0, Default::default());
            s.summary = "Finished".into();
            inner.set_status(&id, Status::Idle, last_seen);
            idled.push(inner.sessions[&id].clone());
        } else if matches!(status, Status::Working | Status::NeedsYou) && quiet > WAITING_KEEP_MS {
            inner.set_status(&id, Status::Idle, last_seen);
            idled.push(inner.sessions[&id].clone());
        } else if matches!(status, Status::Done | Status::Idle) && quiet > inner.sessions[&id].keep_ms() {
            inner.sessions.remove(&id);
            inner.readers.remove(&id);
            inner.cost_seen.remove(&id);
            gone.push(id);
        }
    }
    drop(inner);
    for s in idled {
        emit_session(app, "idle", &s);
    }
    for id in gone {
        let _ = app.emit("moonlet:removed", id);
    }
}

/// A prompt the Codex app writes for itself (to name a chat, or sum one up), sent as a short chat of its own.
fn app_ask(event: &Value) -> bool {
    event["prompt"].as_str().is_some_and(|p| p.trim_start().starts_with("This is an app-generated request"))
}

/// Whether an event starts an ended session again: a new start, or a new prompt. Codex ends a chat it has put aside
/// (its app does after about half an hour without a message) and carries on in it later with a prompt and no start,
/// so each turn after was lost: no working, no finished card.
fn brings_back(name: &str) -> bool {
    matches!(name, "SessionStart" | "UserPromptSubmit")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_codex_apps_own_asks_are_known_by_their_prompt() {
        let prompt = |p: &str| json!({ "hook_event_name": "UserPromptSubmit", "prompt": p });
        assert!(app_ask(&prompt("This is an app-generated request for a short title for this conversation.")));
        assert!(app_ask(&prompt("  This is an app-generated request for a summary")));
        assert!(!app_ask(&prompt("Fix the login page")));
        assert!(!app_ask(&prompt("Why does it say This is an app-generated request in my logs?")), "only at the start");
        assert!(!app_ask(&json!({ "hook_event_name": "UserPromptSubmit" })));
    }

    #[test]
    fn an_ended_chat_comes_back_with_a_new_prompt_but_not_with_a_late_event() {
        assert!(brings_back("UserPromptSubmit"), "Codex carries on in a chat it ended, with a prompt and no start");
        assert!(brings_back("SessionStart"));
        for late in ["Stop", "PostToolUse", "SessionEnd", "Interrupt", "PermissionRequest", "Notification"] {
            assert!(!brings_back(late), "{late} after the end is a late one");
        }
    }

    #[test]
    fn the_pulse_holds_still_and_fades_evenly() {
        let t0 = 1_000 * PULSE_STEP_MS;
        let recent = VecDeque::from([(t0, 3_000), (t0 + 50_000, 1_500)]);
        // Two looks five seconds apart inside one step: the same past samples, only "now" moves.
        let (a, at_a) = pulse_at(&recent, t0 + 61_000);
        let (b, at_b) = pulse_at(&recent, t0 + 66_000);
        assert_eq!(at_a, at_b);
        assert_eq!(a[..a.len() - 1], b[..b.len() - 1], "past samples don't shift between calls");
        assert!(b.last() < a.last(), "the rate right now eases down as the bursts fade");
        // A burst never jumps or drops off a cliff: it climbs to its peak, fades a little every second after, and
        // adds up to its own size.
        let one = VecDeque::from([(t0, 4_500)]);
        let by_second: Vec<u64> = (0..=(PULSE_RISE_MS + PULSE_FADE_MS) / 1_000).map(|s| rate_at(&one, t0 + s * 1_000)).collect();
        let peak = (PULSE_RISE_MS / 1_000) as usize;
        assert_eq!(by_second[0], 0, "it climbs from nothing");
        assert!(by_second[..=peak].windows(2).all(|w| w[0] < w[1]), "rising: {:?}", &by_second[..=peak]);
        assert!(by_second[peak..].windows(2).all(|w| w[0] > w[1]), "fading");
        assert!(by_second[1] < by_second[peak] / 8, "no jump on arrival");
        assert_eq!(*by_second.last().unwrap(), 0);
        let total: f64 = by_second.iter().map(|r| *r as f64 / 60.0).sum();
        assert!((total - 4_500.0).abs() < 60.0, "{total}");
    }

    #[test]
    fn describes_tool_calls_briefly() {
        let d = describe(&json!({ "tool_name": "Bash", "tool_input": { "command": "npm test\nnpm run lint" } }));
        assert_eq!((d.done.as_str(), d.verb, d.subject.as_str()), ("Ran npm test", "run", "npm test"));
        let d = describe(&json!({ "tool_name": "Edit", "tool_input": { "file_path": "C:\\code\\src\\app.ts" } }));
        assert_eq!((d.verb, d.subject.as_str()), ("edit", "app.ts"));
        assert_eq!(describe(&json!({ "tool_name": "mcp__github__create_issue", "tool_input": {} })).done, "Used create issue");
    }

    #[test]
    fn only_a_yes_or_no_waits_for_your_answer_here() {
        let request = |tool: &str| json!({ "hook_event_name": "PermissionRequest", "tool_name": tool, "tool_input": {} });
        assert!(answerable(&request("Bash"), true, true));
        assert!(answerable(&request("mcp__github__create_issue"), true, true));
        assert!(!answerable(&request("AskUserQuestion"), true, true));
        assert!(!answerable(&request("ExitPlanMode"), true, true));
        // Approving from Moonlet is off for the agent, or the orb isn't on screen.
        assert!(!answerable(&request("Bash"), false, true));
        assert!(!answerable(&request("Bash"), true, false));
    }

    #[test]
    fn a_question_or_plan_says_what_it_needs() {
        let card = |tool: &str, input: Value| asked(&json!({ "tool_name": tool, "tool_input": input }));
        let q = card("AskUserQuestion", json!({ "questions": [{ "question": "Which plan?", "options": [{ "label": "Pro" }, { "label": "Team" }] }] }));
        assert_eq!((q.summary.as_str(), q.request, q.ask), ("Which plan?", None, Some(Kind::Question)));
        assert_eq!(q.options, ["Pro", "Team"]);
        assert_eq!(card("AskUserQuestion", json!({})).summary, "Has a question for you");
        assert_eq!(card("ExitPlanMode", json!({ "plan": "# Add Apple Pay" })).summary, "Plan ready: Add Apple Pay");
        assert_eq!(card("ExitPlanMode", json!({})).summary, "Has a plan for you to review");
        assert_eq!(card("OfferChromeSetup", json!({})).summary, "Needs you to choose");
        let run = card("Bash", json!({ "command": "npm test" }));
        assert_eq!((run.summary.as_str(), run.request.as_deref(), run.ask), ("Wants to run", Some("npm test"), None));
        assert!(run.options.is_empty());
    }

    #[test]
    fn a_prompt_grok_tells_about_needs_you_in_the_chat() {
        let event = |kind: &str| json!({ "hook_event_name": "Notification", "session_id": "g1", "notification_type": kind, "message": "text that can change" });
        for status in [Status::Working, Status::Idle, Status::Done] {
            let a = notified(&event("permission_prompt"), status).expect("needs you");
            assert_eq!((a.summary.as_str(), a.request, a.ask), ("Needs your answer", None, Some(Kind::Choice)));
            assert!(a.options.is_empty());
        }
        // A request already on a card says more than "something is waiting", so it stays.
        assert!(notified(&event("permission_prompt"), Status::NeedsYou).is_none());
        // Finished, or quiet for a while: not waiting for an answer.
        for kind in ["idle_prompt", "task_complete", "", "something_new"] {
            assert!(notified(&event(kind), Status::Working).is_none(), "{kind}");
        }
        assert!(notified(&json!({ "hook_event_name": "Notification" }), Status::Working).is_none());
    }

    #[test]
    fn grok_builds_questions_and_plans_read_plainly_too() {
        let done = |tool: &str| describe(&json!({ "tool_name": tool, "tool_input": {} })).done;
        assert_eq!(done("ask_user_question"), "Asked you a question");
        assert_eq!(done("exit_plan_mode"), "Shared a plan");
        assert_eq!(done("CreatePlan"), "Shared a plan");
    }

    const T0: u64 = 1_800_000_000_000;
    const MINUTE: u64 = 60_000;
    const TASK: &str = "<task-notification>\n<status>completed</status>\n</task-notification>";

    /// A chat played through the same steps as real hook events, with a history of its own (never yours).
    struct Chat(Inner);

    impl Chat {
        fn new() -> Self {
            let mut inner = Inner::new(Store::default(), Prices::load(), HashMap::new());
            let start = json!({ "hook_event_name": "SessionStart", "session_id": "s1", "source": "startup", "cwd": "/tmp/storefront" });
            inner.sessions.insert("s1".into(), new_session("s1", Agent::Claude, &start, T0));
            Chat(inner)
        }
        fn s(&self) -> &Session {
            &self.0.sessions["s1"]
        }
        fn says(&mut self, prompt: &str, at: u64) -> &'static str {
            self.0.prompted("s1", &json!({ "prompt": prompt }), at)
        }
        fn tool(&mut self, name: &str, input: Value, at: u64) -> &'static str {
            self.0.used_tool("s1", &json!({ "tool_name": name, "tool_input": input }), at)
        }
        fn asks(&mut self, text: &str, blocked: bool, at: u64) {
            self.tool("mcp__ccd_turn__wrap_up", json!({ "recap": "r", "ask": text, "actions": [{ "label": "Yes" }, { "label": "No" }], "blocked": blocked }), at);
        }
        fn stops(&mut self, at: u64) -> &'static str {
            self.0.finished("s1", &json!({ "last_assistant_message": "All done" }), at)
        }
        fn seen(&mut self, at: u64) {
            self.0.sessions.get_mut("s1").unwrap().last_seen = at;
        }
        fn worked(&self) -> u64 {
            self.0.stats.summaries(&self.0.prices, None).0.iter().flat_map(|d| d.agent_ms.values().copied()).sum()
        }
        fn approvals(&self) -> u32 {
            self.0.stats.summaries(&self.0.prices, None).0.iter().map(|d| d.approvals).sum()
        }
    }

    #[test]
    fn an_automatic_prompt_sets_it_working_without_being_your_reply() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        c.tool("Edit", json!({ "file_path": "a.ts" }), T0 + MINUTE);
        assert_eq!(c.stops(T0 + 2 * MINUTE), "done");
        assert!(c.s().task, "counted as your task");
        assert_eq!(c.says(TASK, T0 + 3 * MINUTE), "working");
        assert_eq!(c.s().status, Status::Working);
        assert!(c.s().unprompted, "its finished card still stands");
        assert_eq!(c.s().summary, "Carrying on by itself");
        c.tool("Edit", json!({ "file_path": "b.ts" }), T0 + 4 * MINUTE);
        assert_eq!(c.stops(T0 + 5 * MINUTE), "done");
        assert!(!c.s().task, "the same work, not a second task");
        // Your own reply is yours again.
        c.says("now do the billing page", T0 + 6 * MINUTE);
        assert!(!c.s().unprompted);
    }

    #[test]
    fn corrections_are_counted_with_their_source() {
        let day = |c: &Chat| c.0.stats.summaries(&c.0.prices, None).0.into_iter().next().unwrap();
        let mut c = Chat::new();
        c.says("add a csv export to the invoices page", T0);
        c.tool("Edit", json!({ "file_path": "a.ts" }), T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        assert_eq!(day(&c).steered, 0);
        c.says("the totals are still wrong", T0 + 3 * MINUTE);
        c.tool("Edit", json!({ "file_path": "a.ts" }), T0 + 4 * MINUTE);
        c.stops(T0 + 5 * MINUTE);
        c.says("also handle empty invoices", T0 + 6 * MINUTE);
        c.stops(T0 + 7 * MINUTE);
        c.says("thanks, looks good", T0 + 8 * MINUTE);
        c.stops(T0 + 8 * MINUTE + 5_000);
        let d = day(&c);
        assert_eq!(
            (d.tasks.values().sum::<u32>(), d.tracked, d.steered, d.steers_spec, d.steers_agent),
            (1, 1, 1, 1, 1),
            "one task, counted while fixes were, steered once by each"
        );
        // A new piece of work starts clean.
        c.says("now add a dark mode toggle to the settings page", T0 + 30 * MINUTE);
        assert_eq!((c.0.sessions["s1"].work.spec, c.0.sessions["s1"].work.agent), (0, 0));

        // A question corrected on its way that never becomes a task (nothing changed, a short answer): no fix counts.
        let mut q = Chat::new();
        q.says("what does the export button do", T0);
        q.stops(T0 + 20_000);
        q.says("no, I meant the import button", T0 + 40_000);
        q.stops(T0 + 60_000);
        let d = day(&q);
        assert_eq!((d.tasks.values().sum::<u32>(), d.steers_spec, d.steered), (0, 0, 0), "fixes count on tasks only");
    }

    /// Claude Code's own words about a chat with one helper, as a real run sent them.
    fn note(c: &mut Chat, event: Value) {
        let s = c.0.sessions.get_mut("s1").unwrap();
        s.team.note(&event);
        s.helpers = s.team.count();
    }

    #[test]
    fn a_chat_isnt_finished_while_its_helpers_work() {
        let mut c = Chat::new();
        c.says("Research the three options in parallel", T0);
        note(&mut c, json!({ "hook_event_name": "Stop", "background_tasks": [{ "id": "a1", "type": "subagent", "status": "running" }] }));
        assert!(c.0.waits_for_helpers("s1", T0 + MINUTE));
        assert_eq!((c.s().status, c.s().helpers, c.s().summary.as_str()), (Status::Working, 1, "Waiting for a helper"));
        // The helper reports back, the chat wraps up, and it's one turn.
        c.says(TASK, T0 + 3 * MINUTE);
        note(&mut c, json!({ "hook_event_name": "Stop", "background_tasks": [] }));
        assert!(!c.0.waits_for_helpers("s1", T0 + 4 * MINUTE));
        assert_eq!(c.stops(T0 + 4 * MINUTE), "done");
        assert_eq!((c.s().helpers, c.s().ran_ms, c.s().awaiting), (0, Some(4 * MINUTE), false));
    }

    #[test]
    fn a_helpers_step_settles_only_its_own_request() {
        let mut c = Chat::new();
        let step = |helper: &str| json!({ "hook_event_name": "PostToolUse", "agent_id": helper, "tool_name": "Bash", "tool_input": { "command": "npm test" } });
        c.says("Research the three options in parallel", T0);
        c.0.set_status("s1", Status::NeedsYou, T0 + MINUTE);
        c.0.sessions.get_mut("s1").unwrap().asked_by = Some("a1".into());
        assert_eq!(c.0.helper_step("s1", &step("a2"), T0 + 2 * MINUTE), "activity");
        assert_eq!(c.s().status, Status::NeedsYou, "another helper's step");
        assert_eq!(c.0.helper_step("s1", &step("a1"), T0 + 3 * MINUTE), "working");
        assert_eq!((c.s().status, c.s().summary.as_str()), (Status::Working, "Ran npm test"));
        // The chat's own request isn't a helper's to settle, and a finished chat stays finished.
        c.0.set_status("s1", Status::NeedsYou, T0 + 4 * MINUTE);
        c.0.helper_step("s1", &step("a1"), T0 + 5 * MINUTE);
        assert_eq!(c.s().status, Status::NeedsYou);
        c.stops(T0 + 6 * MINUTE);
        c.0.helper_step("s1", &step("a1"), T0 + 7 * MINUTE);
        assert_eq!((c.s().status, c.s().unprompted), (Status::Done, false));
    }

    #[test]
    fn a_question_doesnt_wait_for_helpers() {
        let mut c = Chat::new();
        c.says("Research the three options in parallel", T0);
        c.asks("Which one?", false, T0 + MINUTE);
        note(&mut c, json!({ "hook_event_name": "Stop", "background_tasks": [{ "id": "a1", "type": "subagent", "status": "running" }] }));
        assert!(!c.0.waits_for_helpers("s1", T0 + MINUTE));
    }

    #[test]
    fn a_turn_its_log_says_ended_ends() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        c.0.read_signs("s1", Signs { spoke_at: Some(T0 + MINUTE), ended_at: Some(T0 + MINUTE + 10), ..Signs::default() }, T0 + MINUTE + 20);
        assert_eq!(c.0.settle("s1", T0 + MINUTE + 2_000), None, "the hook may still come");
        assert_eq!(c.0.settle("s1", T0 + MINUTE + 9_000), Some("done"));
        assert_eq!(c.s().status, Status::Done);
        // It went on after that end (a hook asked it to): not ended.
        c.says("And the cart", T0 + 2 * MINUTE);
        c.0.read_signs("s1", Signs { ended_at: Some(T0 + 3 * MINUTE), ..Signs::default() }, T0 + 3 * MINUTE);
        c.0.read_signs("s1", Signs { spoke_at: Some(T0 + 3 * MINUTE + 500), ..Signs::default() }, T0 + 3 * MINUTE + 600);
        assert_eq!(c.0.settle("s1", T0 + 4 * MINUTE), None);
    }

    #[test]
    fn how_full_a_chat_is_says_only_whats_known() {
        let mut c = Chat::new();
        c.0.sessions.get_mut("s1").unwrap().model = Some("claude-x".into());
        let sign = |used, max| Signs { context: Some((used, max)), ..Signs::default() };
        assert!(c.0.read_signs("s1", sign(120_000, None), T0));
        assert_eq!((c.s().context_used, c.s().context_max), (Some(120_000), None), "of how much isn't known");
        c.0.read_signs("s1", sign(250_000, None), T0);
        assert_eq!(c.s().context_max, Some(1_000_000), "more than 200k fits, so it has a million");
        assert!(!c.0.read_signs("s1", sign(250_000, None), T0), "nothing new");
        c.0.read_signs("s1", sign(64_600, Some(258_400)), T0);
        assert_eq!((c.s().context_used, c.s().context_max), (Some(64_600), Some(258_400)), "Codex says both");
    }

    #[test]
    fn you_can_clear_a_finished_chat_and_it_comes_back() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        assert!(!c.0.cleared("s1"), "it's working");
        c.0.set_status("s1", Status::NeedsYou, T0 + MINUTE);
        assert!(!c.0.cleared("s1"), "it needs you");
        c.tool("Edit", json!({ "file_path": "a.ts" }), T0 + 2 * MINUTE);
        c.stops(T0 + 3 * MINUTE);
        c.0.read_signs("s1", Signs { title: Some("Checkout on Safari".into()), context: Some((40_000, None)), ..Default::default() }, T0 + 3 * MINUTE);
        assert!(c.0.cleared("s1") && c.0.live().sessions.is_empty());
        assert!(!c.0.cleared("s1"), "already gone");
        assert!(c.0.uncleared("s1") && c.0.live().sessions.len() == 1, "you took it back");
        assert!(!c.0.uncleared("s1"), "it's there already");
        assert!(c.0.cleared("s1"));
        c.stops(T0 + 3 * MINUTE + 50);
        c.0.set_status("s1", Status::Idle, T0 + 30 * MINUTE);
        assert!(c.0.live().sessions.is_empty(), "a late event or a quiet half hour changes nothing");
        c.says("Now the cart page as well, please", T0 + 40 * MINUTE);
        let back = c.0.live().sessions;
        assert_eq!((back.len(), back[0].title.as_deref(), back[0].context_used), (1, Some("Checkout on Safari"), Some(40_000)), "it comes back as it was");
    }

    #[test]
    fn the_log_puts_a_missed_event_right() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        let step = || Some(Some((json!({ "tool_name": "Bash", "tool_input": { "command": "npm test" } }), T0 + 1)));
        assert!(c.0.read_signs("s1", Signs { title: Some("Checkout on Safari".into()), step: step(), ..Signs::default() }, T0 + 2));
        assert_eq!((c.s().title.as_deref(), c.s().step.as_deref(), c.s().step_since), (Some("Checkout on Safari"), Some("Running npm test"), Some(T0 + 1)));
        assert!(!c.0.read_signs("s1", Signs { title: Some("Checkout on Safari".into()), ..Signs::default() }, T0 + 3), "nothing new");
        c.stops(T0 + MINUTE);
        assert_eq!(c.s().step, None);
        // Its last lines can land just after the turn's end.
        c.0.read_signs("s1", Signs { spoke_at: Some(T0 + MINUTE + 500), ..Signs::default() }, T0 + MINUTE + 600);
        assert_eq!(c.s().status, Status::Done);
        // Well after it, the chat is working again and nobody said so; you still haven't replied.
        assert!(c.0.read_signs("s1", Signs { spoke_at: Some(T0 + 2 * MINUTE), ..Signs::default() }, T0 + 2 * MINUTE));
        assert!(c.s().status == Status::Working && c.s().unprompted);
    }

    #[test]
    fn stopping_a_turn_shows_at_once() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        // An older stop, from before this turn, says nothing about it.
        assert!(!c.0.read_signs("s1", Signs { stopped_at: Some(T0 - 1), ..Signs::default() }, T0 + 1));
        assert!(c.0.read_signs("s1", Signs { stopped_at: Some(T0 + MINUTE), ..Signs::default() }, T0 + MINUTE));
        assert_eq!((c.s().status, c.s().summary.as_str()), (Status::Idle, "Stopped"));
        assert_eq!(c.s().stopped_at, Some(T0 + MINUTE));
    }

    #[test]
    fn an_automatic_prompt_never_counts_as_stopping_the_turn() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        // It arrives while the agent works: the turn carries on as it was.
        c.says(TASK, T0 + 5 * MINUTE);
        assert_eq!((c.s().status, c.s().since), (Status::Working, T0));
        assert_eq!(c.s().summary, "Fix the checkout page please, it breaks on Safari");
        assert!(!c.s().unprompted, "you asked for this turn");
        c.stops(T0 + 6 * MINUTE);
        assert_eq!(c.s().ran_ms, Some(6 * MINUTE));
    }

    #[test]
    fn an_automatic_prompt_leaves_a_waiting_request_alone() {
        let mut c = Chat::new();
        c.says("Deploy it", T0);
        c.0.set_status("s1", Status::NeedsYou, T0 + MINUTE);
        c.says(TASK, T0 + 2 * MINUTE);
        assert_eq!(c.s().status, Status::NeedsYou);
        assert_eq!(c.approvals(), 0);
    }

    #[test]
    fn a_chat_is_never_named_after_an_automatic_prompt() {
        let mut c = Chat::new();
        c.0.sessions.get_mut("s1").unwrap().bare = true;
        c.says(TASK, T0);
        assert_eq!(c.s().project, "storefront");
        c.says("Create the slides", T0 + MINUTE);
        assert_eq!(c.s().project, "Create the slides");
    }

    #[test]
    fn the_question_a_turn_ends_on_stays_until_you_reply() {
        let mut c = Chat::new();
        c.says("Fix the checkout page please, it breaks on Safari", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        assert!(c.s().question.is_none(), "not before the turn ends");
        assert_eq!(c.stops(T0 + 2 * MINUTE), "done");
        let q = c.s().question.clone().expect("the question");
        assert_eq!((q.text.as_str(), q.options), ("Commit and push?", vec!["Yes".to_owned(), "No".to_owned()]));
        assert_eq!(c.s().summary, "All done");
        // Another session's message, and the turn it starts, don't answer it.
        c.says(TASK, T0 + 3 * MINUTE);
        assert!(c.s().question.is_some());
        c.stops(T0 + 4 * MINUTE);
        assert!(c.s().question.is_some());
        c.says("yes", T0 + 5 * MINUTE);
        assert!(c.s().question.is_none());
    }

    #[test]
    fn a_cleared_chat_you_take_back_still_asks_what_it_asked() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        assert!(c.0.cleared("s1") && c.s().question.is_none());
        assert!(c.0.uncleared("s1"));
        assert_eq!(c.s().question.as_ref().map(|q| q.text.as_str()), Some("Commit and push?"));
    }

    #[test]
    fn a_turn_that_ends_on_nothing_takes_the_question_back() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        c.says(TASK, T0 + 3 * MINUTE);
        c.tool("mcp__ccd_turn__wrap_up", json!({ "recap": "Settled." }), T0 + 4 * MINUTE);
        c.stops(T0 + 5 * MINUTE);
        assert!(c.s().question.is_none());
    }

    #[test]
    fn a_question_the_agent_cant_go_on_without_needs_you() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Which database?", true, T0 + MINUTE);
        assert_eq!(c.stops(T0 + 2 * MINUTE), "needs-you");
        let s = c.s();
        assert_eq!((s.status, s.summary.as_str(), s.ask, s.can_answer), (Status::NeedsYou, "Which database?", Some(Kind::Question), false));
        assert_eq!(s.options, ["Yes", "No"]);
        assert_eq!(s.ran_ms, Some(2 * MINUTE), "the turn still counts");
        // An automatic prompt sets it working; the question outlives it, and nobody answered a permission.
        c.says(TASK, T0 + 3 * MINUTE);
        assert!(c.s().status == Status::Working && c.s().unprompted && c.s().question.is_some());
        assert_eq!(c.stops(T0 + 4 * MINUTE), "needs-you");
        c.says("postgres", T0 + 5 * MINUTE);
        assert!(c.s().question.is_none());
        assert_eq!(c.approvals(), 0, "a question isn't an approval");
    }

    #[test]
    fn a_background_tool_after_the_end_keeps_the_card() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        c.tool("Read", json!({ "file_path": "a.ts" }), T0 + 3 * MINUTE);
        assert!(c.s().status == Status::Working && c.s().unprompted && c.s().question.is_some());
    }

    #[test]
    fn a_stopped_turn_drops_the_question_it_hadnt_asked_yet() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        c.says("wait, not yet", T0 + 2 * MINUTE);
        c.stops(T0 + 3 * MINUTE);
        assert!(c.s().question.is_none());
    }

    #[test]
    fn opening_the_chat_is_seeing_its_question() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Commit and push?", false, T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        assert_eq!(c.0.opened("s1", T0 + 3 * MINUTE), Some("idle"));
        assert!(c.s().question.is_none() && c.s().status == Status::Idle);
        // One it can't go on without still needs you until you answer.
        c.says("Fix it", T0 + 4 * MINUTE);
        c.asks("Which database?", true, T0 + 5 * MINUTE);
        c.stops(T0 + 6 * MINUTE);
        assert_eq!(c.0.opened("s1", T0 + 7 * MINUTE), None);
        assert!(c.s().question.is_some() && c.s().status == Status::NeedsYou);
    }

    #[test]
    fn a_permission_after_a_blocking_question_is_a_permission() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.asks("Which database?", true, T0 + MINUTE);
        c.stops(T0 + 2 * MINUTE);
        c.says(TASK, T0 + 3 * MINUTE);
        c.0.set_status("s1", Status::NeedsYou, T0 + 4 * MINUTE);
        c.says(TASK, T0 + 5 * MINUTE);
        assert_eq!(c.s().status, Status::NeedsYou, "in the middle of a turn");
        c.tool("Bash", json!({ "command": "ls" }), T0 + 6 * MINUTE);
        assert_eq!(c.approvals(), 1);
    }

    #[test]
    fn a_chat_with_an_unanswered_question_stays_longer() {
        let mut c = Chat::new();
        c.says("Fix it", T0);
        c.stops(T0 + MINUTE);
        assert_eq!(c.s().keep_ms(), DONE_KEEP_MS);
        c.says("And the footer", T0 + 2 * MINUTE);
        c.asks("Commit and push?", false, T0 + 3 * MINUTE);
        c.stops(T0 + 4 * MINUTE);
        assert_eq!(c.s().keep_ms(), WAITING_KEEP_MS);
    }

    #[test]
    fn a_chat_in_a_folder_of_its_own_goes_by_its_title() {
        let mut c = Chat::new();
        let start = json!({ "hook_event_name": "SessionStart", "session_id": "s1", "cwd": "/Users/ada/Claude/scratch-workspaces/a/scratch-2026-12-02-6c900b" });
        c.0.sessions.insert("s1".into(), new_session("s1", Agent::Claude, &start, T0));
        c.says("can you watch my background tasks and tell me how they go", T0);
        assert!(c.s().project.starts_with("Can you watch"), "your first message, until it has a title");
        c.stops(T0 + MINUTE);
        c.0.read_signs("s1", Signs { title: Some("Background task monitor".into()), ..Signs::default() }, T0 + 2 * MINUTE);
        assert_eq!(c.s().project, "Background task monitor");
        let days = c.0.stats.summaries(&c.0.prices, None).0;
        let names: Vec<&str> = days.iter().flat_map(|d| d.projects.iter().map(|p| p.name.as_str())).collect();
        assert_eq!(names, ["Background task monitor"], "its time so far too");
        // A project's own folder keeps its name, whatever the chat is called.
        let mut d = Chat::new();
        d.says("Fix it", T0);
        d.0.read_signs("s1", Signs { title: Some("Fix the login".into()), ..Signs::default() }, T0 + MINUTE);
        assert_eq!(d.s().project, "storefront");
    }

    #[test]
    fn closing_moonlet_mid_turn_keeps_its_time() {
        let mut c = Chat::new();
        c.says("Build the checkout page", T0);
        c.seen(T0 + 5 * MINUTE);
        c.0.save_work(T0 + 5 * MINUTE);
        assert_eq!(c.worked(), 5 * MINUTE, "in the history while it still works");
        // Saved twice with nothing new in between: counted once.
        c.0.save_work(T0 + 6 * MINUTE);
        assert_eq!(c.worked(), 5 * MINUTE, "only up to its last sign of life");
        c.seen(T0 + 8 * MINUTE);
        c.0.save_work(T0 + 9 * MINUTE);
        c.stops(T0 + 10 * MINUTE);
        assert_eq!(c.worked(), 10 * MINUTE, "and the whole turn exactly once");
        assert_eq!(c.s().ran_ms, Some(10 * MINUTE), "the turn still knows how long it took");
        // The next turn starts from its own beginning.
        c.says("And the footer", T0 + 30 * MINUTE);
        c.seen(T0 + 31 * MINUTE);
        c.0.save_work(T0 + 31 * MINUTE);
        assert_eq!(c.worked(), 11 * MINUTE);
        for s in c.0.sessions.values_mut() {
            s.last_seen = T0 + 33 * MINUTE;
        }
        c.0.save_work(T0 + 33 * MINUTE);
        assert_eq!(c.worked(), 13 * MINUTE);
    }

    #[test]
    fn a_chat_that_went_silent_isnt_counted_past_its_last_sign() {
        let mut c = Chat::new();
        c.says("Build it", T0);
        c.seen(T0 + 5 * MINUTE);
        c.0.save_work(T0 + 120 * MINUTE);
        // Swept away at its last sign of life (sweep).
        c.0.set_status("s1", Status::Idle, T0 + 5 * MINUTE);
        assert_eq!(c.worked(), 5 * MINUTE);
    }

    #[test]
    fn a_real_approval_still_counts() {
        let mut c = Chat::new();
        c.says("Deploy it", T0);
        c.0.set_status("s1", Status::NeedsYou, T0 + MINUTE);
        c.tool("Bash", json!({ "command": "deploy" }), T0 + 2 * MINUTE);
        assert_eq!(c.approvals(), 1);
        assert!(!c.s().unprompted);
    }

    #[test]
    fn an_answered_question_reads_plainly() {
        assert_eq!(describe(&json!({ "tool_name": "AskUserQuestion", "tool_input": {} })).done, "Asked you a question");
        assert_eq!(describe(&json!({ "tool_name": "AskQuestion", "tool_input": {} })).done, "Asked you a question");
        assert_eq!(describe(&json!({ "tool_name": "ExitPlanMode", "tool_input": {} })).done, "Shared a plan");
    }

    #[test]
    fn first_line_is_clean_and_short() {
        assert_eq!(first_line("\n## Done\nmore", 20), "Done");
        assert_eq!(first_line("Fixed the `login` bug and **added** tests for it all", 20), "Fixed the login bug…");
    }
}
