//! One line per change to a chat (logs/chats.log): which chat, by the start of its id, and what Moonlet made of it.
//! Never a word of yours or the agent's. So "Moonlet showed it wrong" has an answer. Kept under 128 KB.

use std::io::Write;

pub fn write(line: &str) {
    let path = crate::paths::data_dir().join("logs").join("chats.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 128 * 1024) {
        let _ = std::fs::rename(&path, path.with_extension("old.log"));
    }
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = f.write_all(format!("{} {line}\n", chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f")).as_bytes());
    }
}

/// The start of a chat's id.
pub fn short(id: &str) -> String {
    id.chars().filter(char::is_ascii_alphanumeric).take(8).collect()
}

/// What the orb says it shows: its cards and what's folded into the check, as ids and kinds only.
pub fn orb(line: &str) -> String {
    line.chars().filter(|c| c.is_ascii_alphanumeric() || " :,;?-".contains(*c)).take(300).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_ids_and_kinds_get_through() {
        assert_eq!(short("0a1b2c3d-4444-5555"), "0a1b2c3d");
        assert_eq!(orb("cards 0a1b2c3d:done?; check none\nsecond <line>"), "cards 0a1b2c3d:done?; check nonesecond line");
        assert_eq!(orb(&"a".repeat(900)).len(), 300);
    }
}
