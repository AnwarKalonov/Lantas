//! The Lantas Live helper app: the voice and screen agent built from the
//! vendored Benson source in `vendor/benson` (MIT; see THIRD_PARTY_NOTICES.md).
//!
//! On macOS the helper is a nested app at `Lantas.app/Contents/Resources/LantasLive.app`.
//! Lantas does not keep it running from launch: it starts the first time the user
//! picks "Lantas Live" in the menu bar or presses the composer microphone button,
//! so its own first-run permission page appears only when Lantas Live is opened.
//! A small request file in `~/.lantas/live/` tells an already running helper to
//! show its top command bar.

/// Writes the request the helper polls, then opens the helper app.
pub fn open_lantas_live(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            let dir = std::path::PathBuf::from(home).join(".lantas").join("live");
            let _ = std::fs::create_dir_all(&dir);
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let _ = std::fs::write(dir.join("command-bar.request"), format!("{now}"));
        }
        mac::launch(&app)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Lantas Live is available on macOS only.".to_string())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::path::PathBuf;
    use std::process::{Command, Stdio};
    use tauri::Manager;

    fn helper_candidates(app: &tauri::AppHandle) -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Ok(dir) = app.path().resource_dir() {
            out.push(dir.join("LantasLive.app"));
        }
        if cfg!(debug_assertions) {
            out.push(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("lantas-live")
                    .join("LantasLive.app"),
            );
        }
        out
    }

    /// `open` starts Lantas Live when it is not running and brings it forward
    /// when it is, which also delivers the command-bar request to its watcher.
    pub fn launch(app: &tauri::AppHandle) -> Result<(), String> {
        let bundle = helper_candidates(app)
            .into_iter()
            .find(|bundle| bundle.join("Contents").join("MacOS").join("LantasLive").exists())
            .ok_or_else(|| {
                "Lantas Live is missing from this build (LantasLive.app was not bundled)."
                    .to_string()
            })?;
        Command::new("/usr/bin/open")
            .arg(&bundle)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| format!("Lantas Live: {error}"))?;
        Ok(())
    }
}
