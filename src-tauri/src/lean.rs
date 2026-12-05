//! Lean answers: one short "answer concisely" instruction in an agent's own instruction file, between
//! Moonlet's markers, removed exactly when you turn it off (nothing else in the file changes).
//!
//! Claude Code reads CLAUDE.md in its config folder and Codex reads AGENTS.md in its home (or
//! AGENTS.override.md there, which Codex reads instead when you have one). Cursor keeps your own rules in
//! its settings rather than a file, so for Cursor it's a rule you copy in.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::agents::{self, Agent};

const START: &str = "<!-- moonlet:lean-answers";
const END: &str = "<!-- /moonlet:lean-answers -->";

/// The instruction, written the way you'd write it yourself. Most of what terse-answer skills save comes
/// from a plain "answer concisely" (see docs/plans/2026-11-27-engagement-design.md); the rest keeps
/// what has to stay exact, exact.
pub const RULE: &str = "Answer concisely. Lead with the answer or the change, skip preamble and pleasantries, and don't restate the question or narrate routine steps. Finish a task with what changed and anything I need to do, in a few lines. Keep code, commands, file paths, error messages and quotes exact and complete, and when something needs a longer explanation, give it.";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Lean {
    pub agent: &'static str,
    /// Moonlet can add it to a file (Cursor: you paste the rule into Cursor's settings).
    pub supported: bool,
    pub on: bool,
    /// The day it was turned on, YYYY-MM-DD.
    pub since: Option<String>,
    pub path: Option<String>,
    /// About how many tokens the file holds besides Moonlet's block: what every session reads first.
    pub file_tokens: u64,
    pub rule: &'static str,
}

/// The instruction file: the agent's global one, or a project's own when `project` is given.
pub fn file(agent: Agent, project: Option<&Path>) -> Option<PathBuf> {
    let codex = |dir: &Path| {
        let over = dir.join("AGENTS.override.md");
        if over.exists() { over } else { dir.join("AGENTS.md") }
    };
    match (agent, project) {
        (Agent::Cursor, _) => None,
        (Agent::Claude, Some(p)) => Some(p.join("CLAUDE.md")),
        (Agent::Codex, Some(p)) => Some(codex(p)),
        // The folder the hooks' settings file lives in, which honors CLAUDE_CONFIG_DIR and CODEX_HOME.
        (Agent::Claude, None) => agent.config_path(None).parent().map(|d| d.join("CLAUDE.md")),
        (Agent::Codex, None) => agent.config_path(None).parent().map(codex),
    }
}

/// Where Moonlet's block starts and ends in `text` (the end past its line break), if it has one. The first
/// end marker, and the last start marker on a line of its own before it, so a stray start can't widen it.
fn find(text: &str) -> Option<(usize, usize)> {
    let end_at = text.find(END)?;
    let start = text[..end_at].match_indices(START).map(|(i, _)| i).filter(|&i| i == 0 || text[..i].ends_with('\n')).last()?;
    let mut end = end_at + END.len();
    if text[end..].starts_with("\r\n") {
        end += 2;
    } else if text[end..].starts_with('\n') {
        end += 1;
    }
    Some((start, end))
}

/// The day written on the block, if `text` has one.
pub fn since(text: &str) -> Option<String> {
    let (start, _) = find(text)?;
    let line = text[start + START.len()..].lines().next().unwrap_or_default();
    Some(line.trim().trim_end_matches("-->").trim().to_owned())
}

/// `text` with the block added after everything else, dated `day`: a blank line, then the block, in the
/// file's own line breaks.
pub fn with_block(text: &str, day: &str) -> String {
    let mut out = without_block(text);
    let nl = if out.contains("\r\n") { "\r\n" } else { "\n" };
    if !out.is_empty() {
        if !out.ends_with('\n') {
            out.push_str(nl);
        }
        out.push_str(nl);
    }
    out.push_str(&format!("{START} {day} -->{nl}{RULE}{nl}{END}{nl}"));
    out
}

/// `text` without Moonlet's block, and without the blank line Moonlet put before it.
pub fn without_block(text: &str) -> String {
    let Some((start, end)) = find(text) else { return text.to_owned() };
    let (mut before, after) = (&text[..start], &text[end..]);
    if after.is_empty() {
        // Moonlet added one line break after the file's own last line; anything after the block is yours.
        if let Some(b) = before.strip_suffix("\r\n").filter(|b| b.ends_with('\n')) {
            before = b;
        } else if let Some(b) = before.strip_suffix('\n').filter(|b| b.ends_with('\n')) {
            before = b;
        }
    }
    format!("{before}{after}")
}

fn read(path: &Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// Turn Lean answers on or off for `agent`, dated `today` when it goes on. A copy of the file is kept first.
pub fn set(agent: Agent, project: Option<&Path>, on: bool, today: &str) -> Result<(), String> {
    let path = file(agent, project).ok_or("Grok Build keeps your rules in its own settings: paste the rule there")?;
    let before = read(&path)?;
    let after = match (on, find(&before)) {
        (true, Some(_)) => return Ok(()),
        (true, None) => with_block(&before, today),
        (false, _) => without_block(&before),
    };
    if after == before {
        return Ok(());
    }
    agents::backup_as(&format!("lean-{}", agent.id()), &path)?;
    let is_link = std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink());
    if after.is_empty() && !is_link {
        // Moonlet made the file for the block; with it gone, so is the file.
        return std::fs::remove_file(&path).map_err(|e| format!("Couldn't remove {}: {e}", path.display()));
    }
    agents::write_file(&path, after.as_bytes())
}

pub fn status(agent: Agent) -> Lean {
    let path = file(agent, None);
    let text = path.as_deref().map(|p| read(p).unwrap_or_default()).unwrap_or_default();
    let since = since(&text);
    Lean {
        agent: agent.id(),
        supported: path.is_some(),
        on: since.is_some(),
        since,
        path: path.map(|p| p.display().to_string()),
        // About four characters a token, for English and markdown.
        file_tokens: (without_block(&text).trim().chars().count() as u64).div_ceil(4),
        rule: RULE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turning_off_gives_back_the_file_exactly() {
        for original in ["", "# Mine\n\nUse tabs.\n", "# Mine\r\n\r\nUse tabs.\r\n", "Ends with a blank line.\n\n"] {
            let on = with_block(original, "2026-11-27");
            assert!(on.starts_with(original), "the block goes after everything else");
            assert_eq!(since(&on).as_deref(), Some("2026-11-27"));
            assert_eq!(without_block(&on), original);
        }
        // Without a final line break, the file gains one: the only change Moonlet leaves.
        assert_eq!(without_block(&with_block("No final break", "2026-11-27")), "No final break\n");
        // Windows line breaks stay Windows line breaks.
        assert!(!with_block("a\r\n", "d").replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn whatever_you_wrote_around_the_block_stays() {
        let on = with_block("Top\n", "2026-11-27");
        let edited = format!("{on}Added later\n");
        assert_eq!(without_block(&edited), "Top\n\nAdded later\n");
        // Turning it on again doesn't add a second block.
        assert_eq!(with_block(&on, "2026-12-01").matches(START).count(), 1);
    }

    #[test]
    fn a_damaged_block_never_takes_your_text_with_it() {
        // A start marker without its end is left alone, and can't stretch a later block to cover your text.
        let stray = format!("{START} 2026-11-01 -->\nKeep me\n");
        assert_eq!(without_block(&stray), stray);
        assert_eq!(since(&stray), None);
        let both = with_block(&stray, "2026-11-27");
        assert_eq!(without_block(&both), stray);
        // A marker inside a line (quoted, say) isn't Moonlet's.
        let quoted = format!("See `{START} -->` and `{END}`\n");
        assert_eq!(without_block(&quoted), quoted);
    }

    #[test]
    fn each_agent_has_its_own_file() {
        let p = Path::new("/work/shop");
        assert_eq!(file(Agent::Claude, Some(p)), Some(p.join("CLAUDE.md")));
        assert_eq!(file(Agent::Codex, Some(p)), Some(p.join("AGENTS.md")));
        assert_eq!(file(Agent::Cursor, Some(p)), None);
    }
}
