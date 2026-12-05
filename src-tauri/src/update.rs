//! Updates from GitHub Releases. Each release carries a `latest.json` naming the new version and a
//! signature for each platform's installer; Moonlet checks it once a day (and when you ask in Settings),
//! downloads the installer in the background, verifies it against the public key built into the app, and
//! installs only when you choose to restart. Nothing about you is sent: it's one HTTPS request for that
//! file, then the installer itself.
//!
//! The public key lives in `updater.pub` beside `Cargo.toml`. A build without one (until releases are set
//! up, see RELEASING.md) has no updater, and these commands say so.

use std::sync::Mutex;

use serde::Serialize;
#[cfg(updater)]
use tauri::Emitter;
use tauri::{AppHandle, State};
// Without a key the plugin goes unused, but it's still the one crate the updater would use.
#[cfg(not(updater))]
use tauri_plugin_updater as _;

/// Where every release publishes its `latest.json`.
#[cfg_attr(not(updater), allow(dead_code))]
pub const ENDPOINT: &str = "https://github.com/apattichis/moonlet/releases/latest/download/latest.json";

/// The public half of the release signing key.
#[cfg(updater)]
pub const PUBKEY: &str = include_str!("../updater.pub");

/// The update found by the last check, and its installer once downloaded.
#[derive(Default)]
pub struct Pending(Mutex<PendingInner>);

#[derive(Default)]
struct PendingInner {
    #[cfg(updater)]
    update: Option<tauri_plugin_updater::Update>,
    bytes: Option<Vec<u8>>,
    version: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Updates are set up in this build.
    pub enabled: bool,
    pub current: String,
    /// A newer version, once a check has found one.
    pub available: Option<String>,
    pub notes: Option<String>,
    /// Its installer is downloaded and verified: restarting installs it.
    pub ready: bool,
}

fn status(app: &AppHandle, inner: &PendingInner, notes: Option<String>) -> Status {
    Status { enabled: cfg!(updater), current: app.package_info().version.to_string(), available: inner.version.clone(), notes, ready: inner.bytes.is_some() }
}

#[tauri::command]
pub fn update_status(app: AppHandle, pending: State<Pending>) -> Status {
    status(&app, &pending.0.lock().unwrap(), None)
}

/// Look for a newer version. Remembers it for `download_update`.
#[tauri::command]
pub async fn check_update(app: AppHandle, pending: State<'_, Pending>) -> Result<Status, String> {
    #[cfg(updater)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let url = ENDPOINT.parse().map_err(|e| format!("{e}"))?;
        let found = app.updater_builder().endpoints(vec![url]).map_err(|e| e.to_string())?.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
        let mut inner = pending.0.lock().unwrap();
        let notes = found.as_ref().and_then(|u| u.body.clone());
        // A different version from what's downloaded drops the old download.
        if inner.version.as_deref() != found.as_ref().map(|u| u.version.as_str()) {
            inner.bytes = None;
        }
        inner.version = found.as_ref().map(|u| u.version.clone());
        inner.update = found;
        Ok(status(&app, &inner, notes))
    }
    #[cfg(not(updater))]
    {
        let _ = pending;
        let _ = app;
        Err("Updates aren't set up in this build.".into())
    }
}

/// Download and verify the update the last check found, reporting progress as `moonlet:update-progress`
/// (0 to 1). It's installed only by `install_update`.
#[tauri::command]
pub async fn download_update(app: AppHandle, pending: State<'_, Pending>) -> Result<Status, String> {
    #[cfg(updater)]
    {
        let update = pending.0.lock().unwrap().update.clone().ok_or("Check for updates first.")?;
        let mut got = 0usize;
        let progress = app.clone();
        let bytes = update
            .download(
                move |chunk, total| {
                    got += chunk;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        let _ = progress.emit("moonlet:update-progress", got as f64 / total as f64);
                    }
                },
                || {},
            )
            .await
            .map_err(|e| e.to_string())?;
        let mut inner = pending.0.lock().unwrap();
        inner.bytes = Some(bytes);
        let s = status(&app, &inner, None);
        let _ = app.emit("moonlet:update-ready", s.clone());
        Ok(s)
    }
    #[cfg(not(updater))]
    {
        let _ = pending;
        let _ = app;
        Err("Updates aren't set up in this build.".into())
    }
}

/// Install the downloaded update and start the new version. On Windows the installer takes over and
/// reopens Moonlet when it's done.
#[tauri::command]
pub fn install_update(app: AppHandle, pending: State<Pending>) -> Result<(), String> {
    #[cfg(updater)]
    {
        let inner = pending.0.lock().unwrap();
        let (Some(update), Some(bytes)) = (inner.update.as_ref(), inner.bytes.as_ref()) else {
            return Err("Download the update first.".into());
        };
        update.install(bytes).map_err(|e| e.to_string())?;
        drop(inner);
        app.restart();
    }
    #[cfg(not(updater))]
    {
        let _ = pending;
        let _ = app;
        Err("Updates aren't set up in this build.".into())
    }
}
