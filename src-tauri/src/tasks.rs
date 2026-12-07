//! What counts as a task. Not every message: a task is one piece of work you ask for, however many turns it
//! takes ("build the export", then "yes do it", "also handle errors", "looks good" is one task, not four), and it
//! counts only once the agent has done real work on it: changed files or ran commands, or worked for a couple of
//! minutes (deep research, a plan). Reading a file to answer a question isn't a task.

/// A pause this long (from the end of one turn to your next message) means a new piece of work.
pub const NEW_AFTER_MS: u64 = 15 * 60_000;
/// Work with no edits or commands still counts once it's run this long.
pub const THINKING_COUNTS_MS: u64 = 2 * 60_000;
/// Right after you stop a turn, your next message steers the same work.
pub const STEER_MS: u64 = 5 * 60_000;

/// Openers that carry on the work in hand rather than ask for something new.
const CARRY_ON: &[&str] = &[
    "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "go", "go ahead", "do it", "continue", "proceed", "keep going",
    "carry on", "sounds good", "looks good", "lgtm", "perfect", "great", "nice", "thanks", "thank you", "try again",
    "again", "retry", "fine", "agreed", "correct", "right", "exactly", "approved", "ship it",
    // Adding to or steering the same work: "also handle empty invoices", "no, use the helper".
    "also", "and", "but", "plus", "actually", "wait", "no", "nope", "instead",
];
/// Words that turn to something else right after a carry-on word: "ok, now the billing page".
const MOVE_ON: &[&str] = &["now", "next", "then", "lets"];

/// Whether your message starts a new piece of work, given when the last turn ended and whether you'd stopped it.
pub fn starts_new(prompt: &str, now: u64, last_end: Option<u64>, stopped_at: Option<u64>) -> bool {
    let Some(end) = last_end else { return true };
    if now.saturating_sub(end) >= NEW_AFTER_MS {
        return true;
    }
    if stopped_at.is_some_and(|t| now.saturating_sub(t) < STEER_MS) {
        return false;
    }
    let text = prompt.trim().to_lowercase();
    let words = text.split_whitespace().count();
    if words <= 3 {
        return false;
    }
    let opener = text.trim_start_matches(|c: char| !c.is_alphanumeric());
    // A carry-on word only counts as a whole word ("yes", not "yesterday").
    let Some(rest) = CARRY_ON.iter().filter_map(|p| opener.strip_prefix(p)).find(|rest| rest.is_empty() || rest.starts_with(|c: char| !c.is_alphanumeric())) else {
        return true;
    };
    // The next word, apostrophes dropped ("let's" is "lets") and punctuation left off ("next:" is "next").
    let next: String = rest
        .trim_start_matches(|c: char| !c.is_alphanumeric())
        .chars()
        .take_while(|c| c.is_alphanumeric() || matches!(c, '\'' | '\u{2019}'))
        .filter(|c| c.is_alphanumeric())
        .collect();
    MOVE_ON.contains(&next.as_str()) || words > 8
}

/// Where a correction came from: the brief you gave (unclear, incomplete, changed your mind) or the agent's
/// work on it (it broke something, or got it wrong). A guess from your words and from whether the agent had
/// changed anything yet.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Steer {
    Spec,
    Agent,
}

/// Openers that add to or change what you asked for: the brief was missing something.
const SPEC_WORDS: &[&str] = &[
    "also",
    "and",
    "plus",
    "actually",
    "instead",
    "but",
    "i meant",
    "i mean",
    "rather",
    "make it",
    "it should",
    "should",
    "change it",
    "let's not",
    "lets not",
    "dont",
    "don't",
    "do not",
];
/// Words that say the work itself went wrong, in a short message that carries on the same work.
const AGENT_WORDS: &[&str] = &[
    "still",
    "broke",
    "broken",
    "breaks",
    "wrong",
    "error",
    "errors",
    "fail",
    "fails",
    "failing",
    "failed",
    "bug",
    "revert",
    "undo",
    "doesn't work",
    "doesnt work",
    "didn't work",
    "didnt work",
    "not working",
    "crash",
    "crashes",
    "you missed",
    "you forgot",
    "that's not",
    "thats not",
    "regression",
];
/// Openers that ask for the same thing over: a miss, but only as the first words ("check again" is a routine step).
const REDO_WORDS: &[&str] = &["try again", "retry", "redo", "again"];
/// What a new-sounding message must say to count as the last work coming back: that its result is broken. Stricter
/// than `AGENT_WORDS`, as it decides what counts as a task: "add error handling" or "is it still running?" are new
/// work or questions. On a real history the loose list merged 9% of new tasks, this one 0.5%, nearly all real.
const BROKE_WORDS: &[&str] = &[
    "broke",
    "broken",
    "breaks",
    "crash",
    "crashes",
    "crashed",
    "crashing",
    "regression",
    "doesn't work",
    "doesnt work",
    "didn't work",
    "didnt work",
    "not working",
    "stopped working",
    "still fail",
    "still fails",
    "still failing",
    "still broken",
    "still wrong",
    "still doesn't",
    "still doesnt",
    "still not",
    "still get",
    "still getting",
    "still see",
    "still shows",
    "still showing",
    "an error",
    "same error",
    "errors out",
];
/// Openers that only say "wrong way" without saying why: the source depends on whether the agent had acted.
const REDIRECT_WORDS: &[&str] = &["no", "nope", "wait", "stop", "hold on", "hmm"];
/// Plain go-aheads and thanks: not a correction at all.
const ONWARD: &[&str] = &[
    "yes",
    "yeah",
    "yep",
    "yup",
    "ok",
    "okay",
    "sure",
    "go",
    "go ahead",
    "do it",
    "continue",
    "proceed",
    "keep going",
    "carry on",
    "sounds good",
    "looks good",
    "lgtm",
    "perfect",
    "great",
    "nice",
    "thanks",
    "thank you",
    "fine",
    "agreed",
    "correct",
    "right",
    "exactly",
    "approved",
    "ship it",
];

/// Whether `text` holds `phrase` as whole words.
fn has_words(text: &str, phrase: &str) -> bool {
    text.match_indices(phrase).any(|(i, _)| {
        let before = text[..i].chars().next_back();
        let after = text[i + phrase.len()..].chars().next();
        before.is_none_or(|c| !c.is_alphanumeric()) && after.is_none_or(|c| !c.is_alphanumeric() && c != '\'')
    })
}

/// Whether `text` starts with `phrase` as whole words.
fn opens_with(text: &str, phrase: &str) -> bool {
    text.strip_prefix(phrase).is_some_and(|rest| rest.is_empty() || rest.starts_with(|c: char| !c.is_alphanumeric() && c != '\''))
}

/// Whether a message says the work in hand is broken ("the tests still fail", "that broke login"): right after the
/// agent changed things, that's the same piece of work coming back rather than a new one.
pub fn says_it_broke(prompt: &str) -> bool {
    let text = prompt.trim().to_lowercase().replace('\u{2019}', "'");
    BROKE_WORDS.iter().any(|w| has_words(&text, w))
}

/// A message that carries on the work in hand (`starts_new` said no): is it a correction, and from where?
/// `stopped`: you'd just stopped the agent. `acted`: it had already changed files or run commands for this work.
pub fn steer(prompt: &str, stopped: bool, acted: bool) -> Option<Steer> {
    let text = prompt.trim().to_lowercase().replace('\u{2019}', "'");
    let text = text.trim_start_matches(|c: char| !c.is_alphanumeric());
    // Something broke, or it's wrong: only the agent's work can be, so only once it has done some.
    if acted && (AGENT_WORDS.iter().any(|w| has_words(text, w)) || REDO_WORDS.iter().any(|w| opens_with(text, w))) {
        return Some(Steer::Agent);
    }
    if SPEC_WORDS.iter().any(|w| opens_with(text, w)) {
        return Some(Steer::Spec);
    }
    if stopped || REDIRECT_WORDS.iter().any(|w| opens_with(text, w)) {
        // Turned around before it changed anything: it was heading off on the brief as given.
        return Some(if acted { Steer::Agent } else { Steer::Spec });
    }
    if ONWARD.iter().any(|w| opens_with(text, w)) {
        return None;
    }
    // Anything else said mid-work adds to it: more brief.
    (text.split_whitespace().count() > 3).then_some(Steer::Spec)
}

/// Whether a tool changes things (edits, writes, runs commands) rather than only looks (reads, searches, fetches).
/// Names differ by agent: Claude Code's Edit and Bash, Codex's apply_patch and shell, Cursor's edit_file and
/// run_terminal_cmd.
pub fn changes_things(tool: &str) -> bool {
    let t = tool.to_lowercase();
    let t = t.rsplit("__").next().unwrap_or(&t); // an MCP tool's own name
    const LOOKS: &[&str] = &["read", "grep", "glob", "search", "list", "fetch", "view", "find", "todo", "get_", "ls"];
    const ACTS: &[&str] = &[
        "edit", "write", "patch", "create", "delete", "remove", "rename", "move", "replace", "bash", "shell", "exec",
        "command", "terminal", "powershell", "notebook", "run",
    ];
    if LOOKS.iter().any(|l| t.starts_with(l)) {
        return false;
    }
    ACTS.iter().any(|a| t.contains(a))
}

/// One piece of work in a session, built up turn by turn.
#[derive(Clone, Debug, Default)]
pub struct Work {
    /// Working time across its turns (ms).
    pub ms: u64,
    /// The agent changed files or ran commands for it.
    pub acted: bool,
    /// Already counted as a task (it counts once, the first time it qualifies).
    pub counted: bool,
    /// Corrections on it so far, by source.
    pub spec: u32,
    pub agent: u32,
    /// It counts in the history as a steered task (once, when it is both counted and corrected).
    pub steered: bool,
}

/// Fixes to add to the history: corrections by source, and whether the task has just become a steered one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Fixes {
    pub spec: u32,
    pub agent: u32,
    pub steered: bool,
}

impl Work {
    /// A correction arrived. On a task, what to add to the history now; on work that isn't one yet, held until it is
    /// (`counted_now`), so fixes only ever count on tasks.
    pub fn add_steer(&mut self, kind: Steer) -> Option<Fixes> {
        let one = match kind {
            Steer::Spec => Fixes { spec: 1, ..Fixes::default() },
            Steer::Agent => Fixes { agent: 1, ..Fixes::default() },
        };
        (self.spec, self.agent) = (self.spec + one.spec, self.agent + one.agent);
        if !self.counted {
            return None;
        }
        let steered = !self.steered;
        self.steered = true;
        Some(Fixes { steered, ..one })
    }

    /// It has just counted as a task (`finish_turn` said so): the fixes it held, if any.
    pub fn counted_now(&mut self) -> Option<Fixes> {
        if self.steered || self.spec + self.agent == 0 {
            return None;
        }
        self.steered = true;
        Some(Fixes { spec: self.spec, agent: self.agent, steered: true })
    }

    /// A turn ended: should the work count as a task now? True at most once per piece of work.
    pub fn finish_turn(&mut self, turn_ms: u64) -> bool {
        self.ms += turn_ms;
        if self.counted || !(self.acted || self.ms >= THINKING_COUNTS_MS) {
            return false;
        }
        self.counted = true;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60_000;

    #[test]
    fn follow_ups_carry_on_the_same_work() {
        let end = Some(10 * MIN);
        let now = 11 * MIN;
        assert!(starts_new("add an export to csv for the invoices page", now, None, None), "a session's first message");
        assert!(!starts_new("yes do it", now, end, None));
        assert!(!starts_new("ok", now, end, None));
        assert!(!starts_new("Looks good, ship it!", now, end, None));
        assert!(!starts_new("sure, and use the same date format", now, end, None));
        assert!(starts_new("now add a dark mode toggle to the settings page", now, end, None), "a new request");
        assert!(starts_new("yes", 10 * MIN + NEW_AFTER_MS, end, None), "after a long pause, even a yes starts afresh");
        assert!(!starts_new("no, use the existing date helper instead of a new one", now, end, Some(now - MIN)), "right after you stop a turn, you're steering it");
        assert!(starts_new("no, use the existing date helper instead of a new one", now, end, Some(now - 6 * MIN)), "but not long after");
        assert!(starts_new("yesterday's numbers are wrong, check the totals", now, end, None), "\"yes\" only counts as a whole word");
        assert!(starts_new("ok, now let's do the billing page", now, end, None), "a carry-on word, then a turn to something else");
        assert!(starts_new("Great! Next: the onboarding emails", now, end, None));
        assert!(!starts_new("great, keep the same tone throughout", now, end, None));
    }

    /// One conversation, start to end: how many tasks it counts.
    #[test]
    fn a_conversation_counts_its_pieces_of_work() {
        let mut work = Work::default();
        let mut tasks = 0;
        let mut last_end = None;
        // (your message, minutes since the last turn ended, tools the agent used, the turn's length in seconds)
        let turns: &[(&str, u64, &[&str], u64)] = &[
            ("what does the export module do?", 0, &["Read", "Grep"], 25),
            ("add a csv export to the invoices page, with the same columns as the table", 2, &["Read", "Edit", "Bash"], 140),
            ("yes do it", 1, &["Edit"], 40),
            ("also handle empty invoices", 1, &["Edit"], 30),
            ("looks good, thanks", 1, &[], 3),
            ("now add a dark mode toggle to the settings page", 3, &["Edit", "Write"], 200),
            ("research how other apps price their team plans and summarise it", 30, &["WebSearch", "WebFetch"], 180),
        ];
        let mut now = 0;
        for (prompt, gap, tools, secs) in turns {
            now += gap * MIN;
            if starts_new(prompt, now, last_end, None) {
                work = Work::default();
            }
            work.acted |= tools.iter().any(|t| changes_things(t));
            now += secs * 1_000;
            tasks += work.finish_turn(secs * 1_000) as u32;
            last_end = Some(now);
        }
        // The question isn't a task; the export (three turns) is one; dark mode is one; the long research is one.
        assert_eq!(tasks, 3);
    }

    #[test]
    fn only_changing_things_is_acting() {
        for t in ["Edit", "MultiEdit", "Write", "Bash", "PowerShell", "apply_patch", "shell", "exec", "edit_file", "run_terminal_cmd", "NotebookEdit"] {
            assert!(changes_things(t), "{t}");
        }
        for t in ["Read", "Grep", "Glob", "WebSearch", "WebFetch", "TodoWrite", "list_dir", "mcp__github__get_issue", "search_files"] {
            assert!(!changes_things(t), "{t}");
        }
    }

    #[test]
    fn corrections_are_put_down_to_the_brief_or_the_work() {
        use Steer::*;
        // Adding to or changing the ask: the brief.
        assert_eq!(steer("also handle empty invoices", false, true), Some(Spec));
        assert_eq!(steer("actually, it should export xlsx too", false, false), Some(Spec));
        assert_eq!(steer("I meant the billing page, not settings", false, true), Some(Spec));
        // Something it did is broken: the work.
        assert_eq!(steer("the tests still fail", false, true), Some(Agent));
        assert_eq!(steer("try again", false, true), Some(Agent));
        assert_eq!(steer("that broke the login page", false, true), Some(Agent));
        // Nothing done yet, so nothing can be broken: "wrong" is about where it was heading, from your brief.
        assert_eq!(steer("no, that's wrong, look in the api folder", false, false), Some(Spec));
        // Stopped with no reason given: before any edits it's the brief, after it the work.
        assert_eq!(steer("use the date helper", true, false), Some(Spec));
        assert_eq!(steer("use the date helper", true, true), Some(Agent));
        assert_eq!(steer("no, use the date helper", false, true), Some(Agent));
        // Going ahead isn't a correction.
        assert_eq!(steer("yes do it", false, true), None);
        assert_eq!(steer("Looks good, thanks!", false, true), None);
        assert_eq!(steer("ok", false, false), None);
        // Whole words only: "again" isn't in "against", "and" isn't in "android".
        assert_eq!(steer("android build please", false, true), None);
        // Running something again is a routine step; asking for it over is a miss.
        assert_eq!(steer("check again", false, true), None);
        assert_eq!(steer("ok run the tests again", false, true), None);
        assert_eq!(steer("again, same result", false, true), Some(Agent));
    }

    #[test]
    fn only_a_broken_result_brings_the_last_work_back() {
        for broke in ["the tests still fail", "that broke the login page", "it didn't work", "I still get the same thing", "now it crashes on start", "getting an error when I click save"] {
            assert!(says_it_broke(broke), "{broke}");
        }
        for new in ["now add error handling to the upload form", "is it still running?", "what was wrong with the old approach", "read the paper again fully", "fix the typo in the readme"] {
            assert!(!says_it_broke(new), "{new}");
        }
    }

    #[test]
    fn fixes_count_only_on_a_task_and_a_task_is_steered_once() {
        let fixes = |spec, agent, steered| Some(Fixes { spec, agent, steered });
        let mut w = Work::default();
        assert_eq!(w.add_steer(Steer::Spec), None, "not a task yet: held");
        w.acted = true;
        assert!(w.finish_turn(60_000));
        assert_eq!(w.counted_now(), fixes(1, 0, true), "a task now, with the fix it held");
        assert_eq!(w.add_steer(Steer::Agent), fixes(0, 1, false), "already a steered task");
        assert_eq!(w.add_steer(Steer::Agent), fixes(0, 1, false));
        // Work that never becomes a task (a question answered) never shows its fixes.
        let mut talk = Work::default();
        assert_eq!(talk.add_steer(Steer::Spec), None);
        assert!(!talk.finish_turn(10_000));
        // A task with no fixes held is first-try so far.
        let mut clean = Work { acted: true, ..Work::default() };
        assert!(clean.finish_turn(60_000));
        assert_eq!(clean.counted_now(), None);
        assert_eq!(clean.add_steer(Steer::Spec), fixes(1, 0, true), "its first fix makes it steered");
    }

    #[test]
    fn a_task_counts_once_when_it_has_done_real_work() {
        // A question answered by reading: a short turn, nothing changed.
        let mut w = Work::default();
        assert!(!w.finish_turn(20_000));
        // The work then changes files: it counts at that turn, and never again for its follow-ups.
        w.acted = true;
        assert!(w.finish_turn(90_000));
        assert!(!w.finish_turn(30_000));
        // Long thinking without edits counts once it passes two minutes.
        let mut plan = Work::default();
        assert!(!plan.finish_turn(70_000));
        assert!(plan.finish_turn(60_000));
    }
}
