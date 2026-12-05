#![cfg_attr(not(unix), allow(dead_code))]
//! Your terminal's settings, for a Moonlet opened from the Dock, Finder or an app menu. Such an app gets only a bare
//! system PATH and none of what your shell profile sets: `claude`, `codex` and `grok` (in ~/.local/bin, Homebrew or
//! npm's folder) looked missing, and a `CLAUDE_CONFIG_DIR` or `CODEX_HOME` set there was missed, so hooks went into the
//! default folders. So at startup Moonlet asks your login shell once, as VS Code does, and takes its PATH and those two.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// What Moonlet takes from your shell besides PATH: where Claude Code and Codex keep their settings.
const WANTED: [&str; 2] = ["CLAUDE_CONFIG_DIR", "CODEX_HOME"];
const START: &str = "__MOONLET_ENV__";
const END: &str = "__MOONLET_END__";

/// Before anything else, while this is the only thread (it sets variables for the whole program).
#[cfg(unix)]
pub fn adopt() {
    let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| if cfg!(target_os = "macos") { "/bin/zsh".into() } else { "/bin/sh".into() });
    let found = ask(&shell, std::time::Duration::from_millis(2500)).unwrap_or_default();
    let home = crate::paths::home();
    let path = merged_path(found.get("PATH").map_or("", String::as_str), &std::env::var("PATH").unwrap_or_default(), &fallbacks(&home));
    // SAFETY: called first thing in `run`, before any other thread starts (the shell's reader has been joined).
    unsafe { std::env::set_var("PATH", path) };
    for key in WANTED {
        if std::env::var_os(key).is_none()
            && let Some(v) = found.get(key).filter(|v| !v.is_empty())
        {
            // SAFETY: as above.
            unsafe { std::env::set_var(key, v) };
        }
    }
}

/// Your login shell's environment: run as an interactive login shell, so its profile and rc files are read, and
/// stopped if it takes longer than `limit` (a profile that waits for input, or hangs).
#[cfg(unix)]
fn ask(shell: &str, limit: std::time::Duration) -> Option<HashMap<String, String>> {
    ask_in(shell, None, limit)
}

/// `ask`, with another home folder (the tests' own profile).
#[cfg(unix)]
fn ask_in(shell: &str, home: Option<&Path>, limit: std::time::Duration) -> Option<HashMap<String, String>> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let mut cmd = Command::new(shell);
    if let Some(h) = home {
        cmd.env("HOME", h).env("ZDOTDIR", h);
    }
    // `env -0` ends each variable with NUL (values may hold new lines); an env without it prints one a line.
    let mut child = cmd
        .args(["-l", "-i", "-c", &format!("echo {START}; /usr/bin/env -0 2>/dev/null || /usr/bin/env; echo; echo {END}")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    // Read as it comes, so a chatty profile can't fill the pipe and stall the shell.
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(std::time::Duration::from_millis(15)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }
    let buf = reader.join().ok()?;
    let found = parse(&buf);
    (!found.is_empty()).then_some(found)
}

/// The variables between the markers. `env -0` ends each with a NUL; where it can't, one a line.
pub fn parse(out: &[u8]) -> HashMap<String, String> {
    let text = String::from_utf8_lossy(out);
    let Some(from) = text.find(START).map(|i| i + START.len()) else { return HashMap::new() };
    let Some(to) = text[from..].rfind(END).map(|i| from + i) else { return HashMap::new() };
    let body = &text[from..to];
    let sep = if body.contains('\0') { '\0' } else { '\n' };
    body.split(sep)
        .filter_map(|entry| {
            let entry = entry.trim_start_matches(['\n', '\r']);
            let (k, v) = entry.split_once('=')?;
            (!k.is_empty() && !k.contains(char::is_whitespace)).then(|| (k.to_owned(), v.trim_end_matches(['\n', '\r']).to_owned()))
        })
        .collect()
}

/// Where agents are usually installed, in case the shell said nothing: only folders that exist.
pub fn fallbacks(home: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = [".local/bin", ".npm-global/bin", ".bun/bin", ".volta/bin", ".cargo/bin"].iter().map(|d| home.join(d)).collect();
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    dirs.into_iter().filter(|d| d.is_dir()).collect()
}

/// The shell's PATH first, then what this program had, then the usual places; each folder once.
pub fn merged_path(shell: &str, current: &str, extra: &[PathBuf]) -> String {
    let mut seen = std::collections::HashSet::new();
    let extra: Vec<String> = extra.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    shell
        .split(':')
        .chain(current.split(':'))
        .chain(extra.iter().map(String::as_str))
        .filter(|d| !d.is_empty() && seen.insert(d.to_string()))
        .collect::<Vec<_>>()
        .join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_whats_between_the_markers() {
        let out = b"Welcome back!\nlast login...\n__MOONLET_ENV__\nPATH=/Users/x/.local/bin:/usr/bin\0CODEX_HOME=/Users/x/codex\0EMPTY=\0WITH=equals=inside\0\n__MOONLET_END__\nbye\n";
        let env = parse(out);
        assert_eq!(env["PATH"], "/Users/x/.local/bin:/usr/bin");
        assert_eq!(env["CODEX_HOME"], "/Users/x/codex");
        assert_eq!(env["EMPTY"], "");
        assert_eq!(env["WITH"], "equals=inside");
        assert!(parse(b"no markers here").is_empty());
        // One a line, where env can't end them with NUL.
        let lines = parse(b"__MOONLET_ENV__\nPATH=/bin\nHOME=/h\n__MOONLET_END__");
        assert_eq!(lines["PATH"], "/bin");
        assert_eq!(lines["HOME"], "/h");
    }

    #[test]
    fn the_shells_path_comes_first_and_each_folder_once() {
        let merged = merged_path("/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin", &[PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/x/.local/bin")]);
        assert_eq!(merged, "/opt/homebrew/bin:/usr/bin:/bin:/x/.local/bin");
        assert_eq!(merged_path("", "/usr/bin:/bin", &[]), "/usr/bin:/bin");
    }

    /// The real thing, on a Mac or Linux: a login shell reads your profile and answers with what it sets.
    #[cfg(unix)]
    #[test]
    fn a_login_shell_tells_what_your_profile_sets() {
        let home = std::env::current_dir().unwrap().join("target").join("login-env-test");
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join("tools")).unwrap();
        let lines = format!("export CLAUDE_CONFIG_DIR=\"{0}/claude-here\"
export PATH=\"{0}/tools:$PATH\"
", home.display());
        // sh reads .profile as a login shell; zsh (a Mac's) reads .zprofile and .zshrc from ZDOTDIR.
        for f in [".profile", ".zprofile", ".zshrc"] {
            std::fs::write(home.join(f), &lines).unwrap();
        }
        for shell in ["/bin/sh", "/bin/zsh"].into_iter().filter(|s| Path::new(s).exists()) {
            let env = ask_in(shell, Some(&home), std::time::Duration::from_secs(8)).unwrap_or_else(|| panic!("{shell} answers"));
            assert_eq!(env.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some(format!("{}/claude-here", home.display()).as_str()), "{shell}");
            assert!(env["PATH"].starts_with(&format!("{}/tools", home.display())), "{shell}: {}", env["PATH"]);
        }
        let _ = std::fs::remove_dir_all(&home);
    }
}
