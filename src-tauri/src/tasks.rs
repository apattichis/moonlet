//! What counts as a task. Not every message: a task is one piece of work you ask for, however many turns it
//! takes ("build the export", then "yes do it", "also handle errors", "looks good" is one task, not four), and it
//! counts only once the agent has done real work on it: changed files or ran commands, or worked for a couple of
//! minutes (deep research, a plan). Reading a file to answer a question isn't a task.

/// A pause this long (from the end of one turn to your next message) means a new piece of work.
pub const NEW_AFTER_MS: u64 = 15 * 60_000;
/// Work with no edits or commands still counts once it's run this long.
pub const THINKING_COUNTS_MS: u64 = 2 * 60_000;
/// Right after you stop a turn, your next message steers the same work.
const STEER_MS: u64 = 5 * 60_000;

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
}

impl Work {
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
