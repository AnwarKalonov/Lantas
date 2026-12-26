//! The Lantas Live helper app: the voice and screen agent built from the
//! vendored Benson source in `vendor/benson` (MIT; see THIRD_PARTY_NOTICES.md).
//!
//! On macOS the helper is a nested app at `Lantas.app/Contents/Resources/LantasLive.app`.
//! Lantas does not keep it running from launch: it starts the first time the user
//! picks "Lantas Live" in the menu bar or presses the computer button,
//! so its own first-run permission page appears only when Lantas Live is opened.
//! A small request file in `~/.lantas/live/` tells an already running helper to
//! show its top command bar, and `config.json` in the same folder tells it which
//! model, provider and key the user chose in Lantas.

/// Stops helper apps that are not this Lantas build's helper: the old Benson
/// app (`com.kenveroworks.benson`) and Lantas Live copies at another path.
/// They keep listening in the background and can speak a reply with the old
/// default voice.
pub fn stop_stale_helpers(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let active = mac::helper_candidates(app)
            .into_iter()
            .map(|bundle| bundle.join("Contents").join("MacOS").join("LantasLive"))
            .find(|binary| binary.is_file());
        mac::stop_stale_helpers(active.as_deref());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
}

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

/// Writes `~/.lantas/live/config.json`: the model, provider, base URL, key and
/// voice the Lantas app is using. Lantas Live reads it again on every turn, so
/// computer control uses the same model as Lantas and any model the user added
/// there works, instead of a fixed short list.
#[tauri::command]
pub fn live_sync_config(config: serde_json::Value) -> Result<(), String> {
    let home = std::env::var("HOME")
        .map_err(|_| "No home folder is set on this machine.".to_string())?;
    let dir = std::path::PathBuf::from(home).join(".lantas").join("live");
    std::fs::create_dir_all(&dir).map_err(|error| format!("Lantas Live config: {error}"))?;
    let path = dir.join("config.json");
    let text = serde_json::to_string_pretty(&config)
        .map_err(|error| format!("Lantas Live config: {error}"))?;
    std::fs::write(&path, text).map_err(|error| format!("Lantas Live config: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// The shell command that starts the bundled Lantas Live helper in its MCP
/// (stdio) mode: `"/…/LantasLive" --mcp`.
///
/// That helper is built from the vendored Benson source, so its
/// `lantas_click`, `lantas_type`, `lantas_hotkey`, `lantas_scroll`,
/// `lantas_screenshot` and `lantas_open_app` tools run Benson's own
/// InputInjector, AccessibilityEngine and SafetyGate. The Lantas `computer`
/// tool calls them through this command: the same mouse and keyboard code
/// that Lantas Live uses, under the real cursor.
#[tauri::command]
pub fn lantas_live_mcp_command(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let binary = mac::helper_candidates(&app)
            .into_iter()
            .map(|bundle| bundle.join("Contents").join("MacOS").join("LantasLive"))
            .find(|path| path.is_file())
            .ok_or_else(|| {
                "The Lantas Live helper is not in this build. Install a fresh Lantas build to use computer control."
                    .to_string()
            })?;
        let quoted = format!("'{}'", binary.display().to_string().replace('\'', "'\\''"));
        Ok(format!("{quoted} --mcp"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Computer control with the Lantas Live engine needs macOS.".to_string())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::path::{Path, PathBuf};
    use std::process::{Command, Stdio};
    use tauri::Manager;

    pub(super) fn helper_candidates(app: &tauri::AppHandle) -> Vec<PathBuf> {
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

    fn canonical(path: &Path) -> PathBuf {
        std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    }

    /// Sends SIGTERM to every running helper that is not `active_helper`
    /// (this bundle's LantasLive binary) and to every old Benson helper.
    pub fn stop_stale_helpers(active_helper: Option<&Path>) {
        let active = active_helper.map(canonical);
        let Ok(output) = Command::new("/bin/ps")
            .args(["-axo", "pid=,comm="])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
        else {
            return;
        };
        let own_pid = std::process::id();
        let mut stopped = false;
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let line = line.trim();
            let Some((pid, command)) = line.split_once(char::is_whitespace) else {
                continue;
            };
            let Ok(pid) = pid.trim().parse::<u32>() else {
                continue;
            };
            if pid == own_pid {
                continue;
            }
            let command = command.trim();
            let exe = PathBuf::from(command);
            let Some(name) = exe.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let is_benson = name == "Benson";
            let is_helper = name == "LantasLive"
                && active
                    .as_deref()
                    .map(|path| canonical(&exe).as_path() != path)
                    .unwrap_or(false);
            if !is_benson && !is_helper {
                continue;
            }
            let pid_arg = pid.to_string();
            let _ = Command::new("/bin/kill")
                .args(["-TERM", pid_arg.as_str()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            stopped = true;
        }
        if stopped {
            // Give the old helper a moment to release the microphone and the
            // wake-word audio device before the new one starts.
            std::thread::sleep(std::time::Duration::from_millis(180));
        }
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
        stop_stale_helpers(Some(&bundle.join("Contents").join("MacOS").join("LantasLive")));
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
