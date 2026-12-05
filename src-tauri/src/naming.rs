//! Names for sessions that run from your home folder (or a drive's root), where the folder's name says nothing:
//! it's your username. The Codex app runs chats that way, so "Create launch slides" showed up as your username.
//! Codex keeps chat titles, and which project a chat belongs to, only on its servers, so the name comes from what
//! Moonlet can see: the Git repository the agent works in, from the paths in its tool calls; else your first
//! message, shortened.

use std::path::{Path, PathBuf};

use serde_json::Value;

/// A path in one spelling, for comparing: forward slashes, no trailing slash, and on Windows lower case.
fn norm(p: &str) -> String {
    let s = p.replace('\\', "/").trim_end_matches('/').to_owned();
    if cfg!(windows) { s.to_lowercase() } else { s }
}

/// True when `cwd` names no project: your home folder, the root of a drive, a Windows folder (where a terminal run
/// as administrator starts), or a folder an app made for one chat.
pub fn is_bare(cwd: &str, home: &Path) -> bool {
    let c = norm(cwd);
    c.is_empty() || c == norm(&home.to_string_lossy()) || (c.len() == 2 && c.ends_with(':')) || c.get(1..).is_some_and(|r| r == ":/windows" || r.starts_with(":/windows/")) || is_chat_folder(cwd)
}

/// A folder an app made for one chat, so its name means nothing to you: Claude's `scratch-workspaces/.../scratch-…`
/// and the Codex app's `Documents/Codex/2026-12-02/how-x20`. The chat's own title is its name.
pub fn is_chat_folder(cwd: &str) -> bool {
    let c = cwd.replace('\\', "/");
    let parts: Vec<&str> = c.trim_end_matches('/').split('/').collect();
    let dated = |s: &str| s.len() == 10 && s.char_indices().all(|(i, ch)| if i == 4 || i == 7 { ch == '-' } else { ch.is_ascii_digit() });
    parts.contains(&"scratch-workspaces") || matches!(parts.as_slice(), [.., "Codex", day, _] if dated(day))
}

/// Your first message, as a name: its first sentence when that's short, else its first words. "ok lets redo the
/// slides. see the notes" becomes "Ok lets redo the slides".
pub fn title_from_prompt(prompt: &str) -> Option<String> {
    let line = prompt.lines().map(str::trim).find(|l| !l.is_empty())?.trim_matches(['"', '\'', '`']);
    let chars: Vec<char> = line.chars().collect();
    let sentence = chars.iter().position(|c| matches!(c, '.' | '!' | '?')).filter(|&i| (8..=60).contains(&i));
    let mut title: String = match sentence {
        Some(end) => chars[..end].iter().collect(),
        None if chars.len() > 40 => {
            let cut: String = chars[..40].iter().collect();
            format!("{}…", cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head).trim_end())
        }
        None => line.to_owned(),
    };
    title = title.trim().to_owned();
    let mut c = title.chars();
    let first = c.next()?;
    Some(first.to_uppercase().chain(c).collect())
}

/// Path-like words in what a tool was given: absolute ones under `home`, and relative ones taken from `home` (where a
/// home-folder session runs). Long inputs (a file's contents) are only skimmed.
fn paths_in(value: &Value, home: &Path, out: &mut Vec<PathBuf>) {
    if out.len() >= 12 {
        return;
    }
    match value {
        Value::String(s) => {
            let home_n = norm(&home.to_string_lossy());
            let head: String = s.chars().take(8_000).collect();
            for word in head.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '`' | '<' | '>' | '|' | ',' | ';' | '(' | ')' | '=')) {
                if out.len() >= 12 {
                    break;
                }
                if !(word.contains('/') || word.contains('\\')) || word.starts_with("http") {
                    continue;
                }
                let n = norm(word);
                let absolute = n.starts_with('/') || n.get(1..2) == Some(":");
                if absolute && n.starts_with(&home_n) {
                    out.push(PathBuf::from(word));
                } else if !absolute && !n.starts_with('-') {
                    out.push(home.join(word));
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|v| paths_in(v, home, out)),
        Value::Object(map) => map.values().for_each(|v| paths_in(v, home, out)),
        _ => {}
    }
}

/// The Git repository (inside your home folder) that a tool call works in, if its input names a path in one.
pub fn repo_from(tool_input: &Value, home: &Path) -> Option<PathBuf> {
    let mut paths = Vec::new();
    paths_in(tool_input, home, &mut paths);
    let home_n = norm(&home.to_string_lossy());
    paths.iter().find_map(|p| {
        p.ancestors()
            .take_while(|a| norm(&a.to_string_lossy()).len() > home_n.len() && norm(&a.to_string_lossy()).starts_with(&home_n))
            .find(|a| a.join(".git").exists())
            .map(Path::to_path_buf)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_home_folder_names_no_project() {
        let home = Path::new(if cfg!(windows) { r"C:\Users\ada" } else { "/Users/ada" });
        assert!(is_bare(&home.to_string_lossy(), home));
        if cfg!(windows) {
            assert!(is_bare(r"c:\users\ada\", home), "any case, any slash");
            assert!(is_bare("D:", home), "a drive's root");
            assert!(is_bare(r"C:\Windows\System32", home), "where an administrator's terminal starts");
        }
        assert!(!is_bare(&home.join("shop").to_string_lossy(), home));
        assert!(!is_bare(r"C:\windows-app", home));
    }

    #[test]
    fn a_folder_made_for_one_chat_names_no_project() {
        assert!(is_chat_folder(r"C:\Users\ada\AppData\Roaming\Claude\scratch-workspaces\a\b\scratch-2026-12-02-6c900b"));
        assert!(is_chat_folder("/Users/ada/Documents/Codex/2026-12-02/how-x20"));
        assert!(!is_chat_folder("/Users/ada/Documents/Codex/notes"), "a folder of your own");
        assert!(!is_chat_folder("/Users/ada/Documents/Codex/2026-plans/shop"));
        assert!(!is_chat_folder("/Users/ada/scratch"));
    }

    #[test]
    fn your_first_message_becomes_a_short_name() {
        assert_eq!(title_from_prompt("ok lets redo the slides. see the intesteructions from my porfesor").as_deref(), Some("Ok lets redo the slides"));
        assert_eq!(title_from_prompt("\n  fix the login bug\n\nmore detail").as_deref(), Some("Fix the login bug"));
        assert_eq!(
            title_from_prompt("can you look through every reviewer comment and draft responses for all of them please").as_deref(),
            Some("Can you look through every reviewer…")
        );
        assert_eq!(title_from_prompt("   "), None);
    }

    #[test]
    fn the_repository_a_tool_works_in_names_the_session() {
        // A real folder tree: home/work/shop is a repository, home/notes isn't.
        let home = std::env::temp_dir().join(format!("moonlet-naming-{}", std::process::id()));
        let shop = home.join("work").join("shop");
        std::fs::create_dir_all(shop.join(".git")).unwrap();
        std::fs::create_dir_all(shop.join("src")).unwrap();
        std::fs::create_dir_all(home.join("notes")).unwrap();
        let absolute = serde_json::json!({ "command": format!("Get-Content \"{}\"", shop.join("src").join("app.ts").display()) });
        assert_eq!(repo_from(&absolute, &home).as_deref(), Some(shop.as_path()));
        let relative = serde_json::json!({ "file_path": "work/shop/src/app.ts" });
        assert_eq!(repo_from(&relative, &home).as_deref(), Some(shop.as_path()));
        // Outside any repository, or outside home: no name from it.
        assert_eq!(repo_from(&serde_json::json!({ "path": "notes/todo.md" }), &home), None);
        assert_eq!(repo_from(&serde_json::json!({ "url": "https://example.com/a/b" }), &home), None);
        let _ = std::fs::remove_dir_all(&home);
    }
}
