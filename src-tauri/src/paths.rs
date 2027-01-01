//! Where Moonlet keeps its files. The app and the hook command (which never
//! starts the app) must agree, so this doesn't go through Tauri.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Moonlet's own folder: this computer's local app data (not the roaming profile, which can sync to
/// other machines; nothing here should leave this one).
pub fn data_dir() -> PathBuf {
    if let Some(dir) = test_dir() {
        return dir;
    }
    dirs::data_local_dir().unwrap_or_else(std::env::temp_dir).join("app.moonlet")
}

/// A test copy's own folder (debug builds only, `MOONLET_TEST_DIR`). It keeps everything there, and never writes
/// anywhere else: not your history, not an agent's settings (`write_atomic`).
pub fn test_dir() -> Option<PathBuf> {
    if cfg!(debug_assertions) { std::env::var_os("MOONLET_TEST_DIR").filter(|d| !d.is_empty()).map(PathBuf::from) } else { None }
}

pub fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}

/// Write so a reader never sees half a file: write a sibling, then rename it over. Its contents reach the
/// disk before the rename does, or a crash of the computer leaves the new name on a file of zeros. On Windows a
/// program watching the file (Cursor reloads its hooks.json the moment it changes) can hold it for
/// a moment, and the rename is refused; it's tried again for up to about a second.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if test_dir().is_some_and(|dir| !path.starts_with(dir)) {
        return Err(io::Error::other("a test copy writes only in its own folder"));
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("moonlet-tmp");
    let mut file = std::fs::File::create(&tmp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file); // Windows won't rename a file that's still open
    let mut tries = 0;
    loop {
        match std::fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && tries < 12 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(80));
            }
            Err(e) => {
                // Don't leave a stray file in someone else's folder (an agent's config directory).
                let _ = std::fs::remove_file(&tmp);
                return Err(e);
            }
        }
    }
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
