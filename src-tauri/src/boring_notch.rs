//! Runs the notch helper app inside Lantas on macOS.
//!
//! The helper is built from the vendored source in `vendor/boringnotch/`
//! with its own Xcode project (`scripts/build-boringnotch.sh`) into
//! `Lantas Notch.app`, which is bundled under `Lantas.app/Contents/Resources`
//! as `LantasNotch.app`. Lantas starts it as a child process and stops it on
//! quit; Lantas's own webview notch is not created.
//!
//! Settings → Notch in Lantas holds the notch settings. Each change is written
//! into the helper's UserDefaults domain and the helper restarts so the notch
//! picks up the values. Live agent state (for the Coucou tab), the chosen
//! Lantas avatar and the Characters switch go to `~/.lantas/notch/bridge.json`,
//! which the helper polls.
//!
//! The vendored source is GPL-3.0; see THIRD_PARTY_NOTICES.md and
//! `vendor/boringnotch/VENDOR.md`.

use serde_json::Value;
use tauri::AppHandle;
use std::sync::Mutex;

/// The last settings request the notch helper wrote, waiting for the page to
/// pick it up. The helper writes `~/.lantas/notch/settings-request.json` and
/// opens Lantas; the watcher below turns that into a settings tab.
static PENDING_SETTINGS: Mutex<Option<String>> = Mutex::new(None);

/// Watches for the notch helper's settings requests.
///
/// The helper's gear icon, context menu, menu bar item and onboarding all ask
/// for Lantas's own Settings instead of the helper's settings window. The
/// helper cannot reach the webview directly, so it drops a small JSON file
/// (`{"tab":"notch"}`) in `~/.lantas/notch/` and opens Lantas. This watcher
/// shows the main window, remembers the tab for the page's first mount and
/// sends `lantas:open-settings` when the page is already listening.
#[cfg(target_os = "macos")]
pub fn watch_settings(app: AppHandle) {
    use std::time::Duration;
    use tauri::{Emitter, Manager};
    std::thread::spawn(move || {
        let Ok(home) = std::env::var("HOME") else {
            return;
        };
        let file = std::path::PathBuf::from(&home)
            .join(".lantas")
            .join("notch")
            .join("settings-request.json");
        // The notch helper writes this when the user picks "Open in Lantas
        // Browser" on a website bubble.
        let browser_file = std::path::PathBuf::from(&home)
            .join(".lantas")
            .join("notch")
            .join("open-browser.json");
        let mut last = String::new();
        let mut last_browser = String::new();
        loop {
            std::thread::sleep(Duration::from_millis(400));
            if let Ok(browser_text) = std::fs::read_to_string(&browser_file) {
                if !browser_text.is_empty() && browser_text != last_browser {
                    last_browser = browser_text.clone();
                    let _ = std::fs::remove_file(&browser_file);
                    let url = serde_json::from_str::<Value>(&browser_text)
                        .ok()
                        .and_then(|value| value.get("url").and_then(Value::as_str).map(str::to_string))
                        .filter(|url| !url.is_empty());
                    if let Some(url) = url {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                        let _ = app.emit_to("main", "lantas:open-browser", url);
                    }
                }
            }
            let Ok(text) = std::fs::read_to_string(&file) else {
                continue;
            };
            if text.is_empty() || text == last {
                continue;
            }
            last = text.clone();
            // The request is handled once; a later launch must not reopen it.
            let _ = std::fs::remove_file(&file);
            let tab = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|value| {
                    value
                        .get("tab")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .filter(|tab| !tab.is_empty())
                .unwrap_or_else(|| "notch".to_string());
            if let Ok(mut pending) = PENDING_SETTINGS.lock() {
                *pending = Some(tab.clone());
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let _ = app.emit_to("main", "lantas:open-settings", tab);
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn watch_settings(_app: AppHandle) {}

/// Returns a settings request that arrived before the page was listening, once.
#[tauri::command]
pub fn notch_take_settings_request() -> Option<String> {
    PENDING_SETTINGS
        .lock()
        .ok()
        .and_then(|mut pending| pending.take())
}

/// Takes the computer-control request written by the Lantas tab in the notch
/// (`~/.lantas/notch/control-request.json`). `Some(true)` turns control on and
/// starts Lantas Live; `Some(false)` turns it off.
#[tauri::command]
pub fn notch_take_control_request() -> Option<bool> {
    let home = std::env::var("HOME").ok()?;
    let file = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("control-request.json");
    let text = std::fs::read_to_string(&file).ok()?;
    let _ = std::fs::remove_file(&file);
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|value| value.get("enabled").and_then(Value::as_bool))
}

/// Takes a model switch requested by the Lantas notch tab
/// (`~/.lantas/notch/model-request.json`), so the main window's selected model
/// and its synced Lantas Live config follow the notch picker.
#[tauri::command]
pub fn notch_take_model_request() -> Option<Value> {
    let home = std::env::var("HOME").ok()?;
    let file = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("model-request.json");
    let text = std::fs::read_to_string(&file).ok()?;
    let _ = std::fs::remove_file(&file);
    let value = serde_json::from_str::<Value>(&text).ok()?;
    let model = value.get("model").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if model.is_empty() {
        return None;
    }
    let provider = value
        .get("provider")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(str::to_string);
    Some(serde_json::json!({ "model": model, "provider": provider }))
}

/// Takes a chat message typed in the notch (`~/.lantas/notch/chat.request`).
/// The main Lantas window runs the turn with its own model, tools and grants,
/// so the notch chat works without the Lantas Live helper being open.
#[tauri::command]
pub fn notch_take_chat_request() -> Option<Value> {
    let home = std::env::var("HOME").ok()?;
    let file = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("chat.request");
    let text = std::fs::read_to_string(&file).ok()?;
    let _ = std::fs::remove_file(&file);
    let value = serde_json::from_str::<Value>(&text).ok()?;
    let raw = value
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if raw.is_empty() {
        return None;
    }
    Some(serde_json::json!({ "text": raw }))
}

/// Writes the notch chat snapshot (`~/.lantas/notch/chat.json`) that the Lantas
/// tab in the notch helper reads every half second.
#[tauri::command]
pub fn notch_write_chat(state: Value) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|error| error.to_string())?;
    let dir = std::path::PathBuf::from(home).join(".lantas").join("notch");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join("chat.json");
    let tmp = dir.join("chat.json.tmp");
    let text = serde_json::to_string_pretty(&state).map_err(|error| error.to_string())?;
    std::fs::write(&tmp, text).map_err(|error| error.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|error| error.to_string())?;
    Ok(())
}

/// Reads the last notch chat snapshot so the main window resumes the thread
/// after a relaunch.
#[tauri::command]
pub fn notch_read_chat() -> Option<Value> {
    let home = std::env::var("HOME").ok()?;
    let path = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("chat.json");
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&text).ok()
}

fn notch_dir() -> Result<std::path::PathBuf, String> {
    let home = std::env::var("HOME").map_err(|error| error.to_string())?;
    let dir = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

/// Writes a fresh “Done” line into `chat.json` so the collapsed notch shows it
/// instead of a separate notification. The chat thread is kept as it is.
#[tauri::command]
pub fn notch_set_done(text: Option<String>) -> Result<(), String> {
    let dir = notch_dir()?;
    let path = dir.join("chat.json");
    let mut state: Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| serde_json::json!({ "messages": [] }));
    let line: String = text
        .unwrap_or_default()
        .trim()
        .chars()
        .take(80)
        .collect();
    let line = if line.is_empty() { "Done".to_string() } else { line };
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|span| span.as_millis() as u64)
        .unwrap_or(0);
    if let Some(object) = state.as_object_mut() {
        object.insert(
            "done".to_string(),
            serde_json::json!({ "text": line, "at": at }),
        );
    }
    let temp = dir.join("chat.json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_string(&state).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    std::fs::rename(&temp, &path).map_err(|error| error.to_string())?;
    Ok(())
}

/// Writes the Composio approval bubble (`approval.json`) the notch helper
/// draws with Send / Edit / X, and clears any old response.
#[tauri::command]
pub fn notch_write_approval(bubble: Value) -> Result<(), String> {
    let dir = notch_dir()?;
    let _ = std::fs::remove_file(dir.join("approval.response.json"));
    let temp = dir.join("approval.json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_string(&bubble).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    std::fs::rename(&temp, dir.join("approval.json")).map_err(|error| error.to_string())?;
    Ok(())
}

/// Removes the approval bubble and any answer file.
#[tauri::command]
pub fn notch_clear_approval() -> Result<(), String> {
    if let Ok(dir) = notch_dir() {
        let _ = std::fs::remove_file(dir.join("approval.json"));
        let _ = std::fs::remove_file(dir.join("approval.response.json"));
    }
    Ok(())
}

/// Takes the notch helper's answer to the approval bubble, once. The helper
/// writes `{ id, approved, fields?, at }` to `approval.response.json`.
#[tauri::command]
pub fn notch_take_approval_response() -> Option<Value> {
    let home = std::env::var("HOME").ok()?;
    let path = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("approval.response.json");
    let text = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    serde_json::from_str::<Value>(&text).ok()
}

/// True once when the notch asks to stop the running answer
/// (`~/.lantas/notch/chat.cancel`).
#[tauri::command]
pub fn notch_take_chat_cancel() -> bool {
    let Ok(home) = std::env::var("HOME") else {
        return false;
    };
    let path = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("chat.cancel");
    if path.is_file() {
        let _ = std::fs::remove_file(path);
        true
    } else {
        false
    }
}

/// Takes a Sky voice request written by the notch microphone button
/// (`~/.lantas/notch/sky-request.json`). Returns "start" or "stop".
#[tauri::command]
pub fn notch_take_sky_request() -> Option<String> {
    let home = std::env::var("HOME").ok()?;
    let path = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("sky-request.json");
    let text = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    let value = serde_json::from_str::<Value>(&text).ok()?;
    let action = value
        .get("action")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if action.eq_ignore_ascii_case("start") || action.eq_ignore_ascii_case("stop") {
        Some(action.to_ascii_lowercase())
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::Mutex;
    use tauri::Manager;

    static HELPER: Mutex<Option<Child>> = Mutex::new(None);
    const DOMAIN: &str = "app.lantas.notch";
    const EXECUTABLE: &str = "Lantas Notch";

    fn helper_candidates(app: &AppHandle) -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Ok(dir) = app.path().resource_dir() {
            out.push(dir.join("LantasNotch.app"));
        }
        if cfg!(debug_assertions) {
            out.push(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("boring-notch")
                    .join("LantasNotch.app"),
            );
        }
        out
    }

    fn helper_binary(app: &AppHandle) -> Option<PathBuf> {
        helper_candidates(app)
            .into_iter()
            .map(|bundle| bundle.join("Contents").join("MacOS").join(EXECUTABLE))
            .find(|binary| binary.exists())
    }

    pub fn running() -> bool {
        let mut guard = HELPER.lock().unwrap_or_else(|error| error.into_inner());
        let exited = match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(Some(status)) => {
                    // The exit reason is the first thing to look at when the
                    // notch never appears; it stays in helper.log.
                    log_line(&format!("helper exited: {status}"));
                    true
                }
                Ok(None) => false,
                Err(error) => {
                    log_line(&format!("helper wait failed: {error}"));
                    true
                }
            },
            None => false,
        };
        if exited {
            *guard = None;
        }
        guard.is_some()
    }

    static WATCHDOG: Mutex<bool> = Mutex::new(false);
    /// Serialises "is it running? no -> start it" between the watchdog thread
    /// and launch/restart calls, so two helpers never start at once.
    static SPAWN_LOCK: Mutex<()> = Mutex::new(());
    static STOPPED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    /// Set only when Lantas quits. A stop from a setting change keeps the
    /// watchdog alive so the helper always comes back.
    static EXITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    fn log_line(message: &str) {
        use std::io::Write;
        if let Ok(home) = std::env::var("HOME") {
            let dir = PathBuf::from(home).join(".lantas").join("notch");
            let _ = std::fs::create_dir_all(&dir);
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|span| span.as_secs())
                .unwrap_or(0);
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("helper.log"))
            {
                let _ = writeln!(file, "[rust {stamp}] {message}");
            }
        }
    }

    pub fn stop() {
        STOPPED.store(true, std::sync::atomic::Ordering::SeqCst);
        let mut guard = HELPER.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn spawn_helper(app: &AppHandle) -> Result<(), String> {
        let binary = helper_binary(app).ok_or_else(|| {
            let message = "The notch helper is missing from this build (LantasNotch.app was not bundled).";
            log_line(message);
            message.to_string()
        })?;
        match Command::new(&binary)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(child) => {
                *HELPER.lock().unwrap_or_else(|error| error.into_inner()) = Some(child);
                log_line(&format!("helper started: {}", binary.display()));
                Ok(())
            }
            Err(error) => {
                let message = format!("could not start the notch helper: {error}");
                log_line(&message);
                Err(message)
            }
        }
    }

    fn ensure_running(app: &AppHandle) -> Result<(), String> {
        let _guard = SPAWN_LOCK.lock().unwrap_or_else(|error| error.into_inner());
        if running() {
            return Ok(());
        }
        spawn_helper(app)
    }

    /// Keeps the helper alive: if it crashes or is killed by the system, it is
    /// started again while the notch is switched on. The thread lives as long
    /// as Lantas; a stop for a settings change or the Show the notch switch
    /// only pauses it. `shutdown` ends it when Lantas quits.
    fn start_watchdog(app: &AppHandle) {
        let mut guard = WATCHDOG.lock().unwrap_or_else(|error| error.into_inner());
        if *guard {
            return;
        }
        *guard = true;
        drop(guard);
        let app = app.clone();
        std::thread::spawn(move || {
            let mut last_log = std::time::Instant::now() - std::time::Duration::from_secs(30);
            let mut rapid = 0u32;
            let mut started_at: Option<std::time::Instant> = None;
            loop {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                if EXITING.load(std::sync::atomic::Ordering::SeqCst) {
                    break;
                }
                if STOPPED.load(std::sync::atomic::Ordering::SeqCst) || !crate::notch::is_enabled() {
                    rapid = 0;
                    started_at = None;
                    continue;
                }
                if running() {
                    if let Some(at) = started_at {
                        if at.elapsed() > std::time::Duration::from_secs(20) {
                            rapid = 0;
                        }
                    }
                    continue;
                }
                // A helper that exits at once is restarted more slowly each
                // time. Restarting it every 1.5 s forever keeps every app on
                // the Mac busy and makes typing feel broken.
                if let Some(at) = started_at.take() {
                    if at.elapsed() < std::time::Duration::from_secs(8) {
                        rapid = rapid.saturating_add(1);
                    } else {
                        rapid = 0;
                    }
                }
                if rapid > 0 {
                    let wait_ms = (1500u64.saturating_mul(1u64 << rapid.min(4))).min(20_000);
                    if last_log.elapsed() > std::time::Duration::from_secs(15) {
                        log_line(&format!(
                            "helper keeps exiting at once; next start in {wait_ms} ms"
                        ));
                        last_log = std::time::Instant::now();
                    }
                    std::thread::sleep(std::time::Duration::from_millis(wait_ms));
                    if EXITING.load(std::sync::atomic::Ordering::SeqCst) {
                        break;
                    }
                    if STOPPED.load(std::sync::atomic::Ordering::SeqCst) {
                        continue;
                    }
                }
                if last_log.elapsed() > std::time::Duration::from_secs(15) {
                    log_line("helper is not running; starting it again");
                    last_log = std::time::Instant::now();
                }
                if ensure_running(&app).is_ok() {
                    started_at = Some(std::time::Instant::now());
                }
            }
            if let Ok(mut guard) = WATCHDOG.lock() {
                *guard = false;
            }
        });
    }

    pub fn launch(app: &AppHandle) -> Result<(), String> {
        STOPPED.store(false, std::sync::atomic::Ordering::SeqCst);
        ensure_running(app)?;
        start_watchdog(app);
        Ok(())
    }

    fn write_request(name: &str) -> Result<(), String> {
        let dir = super::notch_dir()?;
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|span| span.as_millis() as u64)
            .unwrap_or(0);
        let temp = dir.join(format!("{name}.tmp"));
        std::fs::write(&temp, serde_json::json!({ "at": at }).to_string())
            .map_err(|error| error.to_string())?;
        std::fs::rename(&temp, dir.join(name)).map_err(|error| error.to_string())
    }

    /// Writes `~/.lantas/notch/reveal.request`: the helper shows the notch for
    /// a few seconds even while it is hidden for the app in front or for all
    /// apps.
    pub fn request_reveal() -> Result<(), String> {
        write_request("reveal.request")
    }

    /// Writes both `reveal.request` and `open.request`, so the notch shows and
    /// the deck opens at once.
    pub fn request_open() -> Result<(), String> {
        write_request("reveal.request")?;
        write_request("open.request")
    }

    /// Where the helper is, whether it runs, and the end of its log.
    pub fn status(app: &AppHandle) -> Value {
        let binary = helper_binary(app);
        let log_path = std::env::var("HOME")
            .ok()
            .map(|home| {
                PathBuf::from(home)
                    .join(".lantas")
                    .join("notch")
                    .join("helper.log")
            });
        let log_tail = log_path
            .as_ref()
            .and_then(|path| std::fs::read_to_string(path).ok())
            .map(|text| {
                let lines: Vec<&str> = text.lines().rev().take(24).collect();
                let mut lines = lines;
                lines.reverse();
                lines.join("\n")
            })
            .unwrap_or_default();
        serde_json::json!({
            "running": running(),
            "binaryPresent": binary.is_some(),
            "binary": binary.map(|path| path.to_string_lossy().to_string()),
            "enabled": crate::notch::is_enabled(),
            "logPath": log_path.map(|path| path.to_string_lossy().to_string()),
            "logTail": log_tail,
        })
    }

    /// Restarts the helper and reveals the notch, even while hidden.
    pub fn restart(app: &AppHandle) -> Result<(), String> {
        restart_quiet(app)?;
        request_reveal()
    }

    /// Restarts the helper without a reveal. Settings changes use this so the
    /// notch is not pinned on screen for the reveal window right after the
    /// user picked apps where it should hide.
    pub fn restart_quiet(app: &AppHandle) -> Result<(), String> {
        STOPPED.store(false, std::sync::atomic::Ordering::SeqCst);
        stop();
        // A reveal asked for before the restart must not be picked up by the
        // fresh helper and keep the notch open.
        if let Ok(dir) = super::notch_dir() {
            let _ = std::fs::remove_file(dir.join("reveal.request"));
        }
        launch(app)
    }

    /// Starts the helper if needed and reveals the notch briefly, without
    /// opening the deck. Used when the notch is switched on or a setting
    /// changes, so starting Lantas never pops the panel open by itself.
    pub fn show(app: &AppHandle) -> Result<(), String> {
        STOPPED.store(false, std::sync::atomic::Ordering::SeqCst);
        launch(app)?;
        request_reveal()
    }

    /// Starts the helper if needed, reveals the notch and opens the deck.
    pub fn open(app: &AppHandle) -> Result<(), String> {
        STOPPED.store(false, std::sync::atomic::Ordering::SeqCst);
        launch(app)?;
        request_open()
    }

    pub fn shutdown() {
        EXITING.store(true, std::sync::atomic::Ordering::SeqCst);
        stop();
    }

    fn defaults_write(key: &str, flag: &str, value: &str) -> Result<(), String> {
        let status = Command::new("/usr/bin/defaults")
            .args(["write", DOMAIN, key, flag, value])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| format!("defaults: {error}"))?;
        // The helper is sandboxed, so its UserDefaults live inside its
        // container. A plain `defaults write <domain>` only reaches
        // ~/Library/Preferences, which the helper never reads. When the
        // container exists, write the same key there too.
        if let Ok(home) = std::env::var("HOME") {
            let container = PathBuf::from(&home)
                .join("Library")
                .join("Containers")
                .join(DOMAIN)
                .join("Data")
                .join("Library")
                .join("Preferences");
            if container.is_dir() {
                let target = container.join(DOMAIN).to_string_lossy().to_string();
                let _ = Command::new("/usr/bin/defaults")
                    .args(["write", target.as_str(), key, flag, value])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }
        if status.success() {
            Ok(())
        } else {
            // The helper's sandbox copy is what matters; a failed write to the
            // shared domain is not a reason to skip every other setting.
            Ok(())
        }
    }

    fn bool_key(settings: &Value, react: &str, swift: &str) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_bool) {
            defaults_write(swift, "-bool", if value { "true" } else { "false" })?;
        }
        Ok(())
    }

    fn number_key(settings: &Value, react: &str, swift: &str) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_f64) {
            if value.is_finite() {
                defaults_write(swift, "-float", &format!("{value}"))?;
            }
        }
        Ok(())
    }

    /// Writes a list of raw values: `map` turns the Lantas value into the
    /// helper's stored value; a value with no entry is written unchanged.
    fn pick_key(
        settings: &Value,
        react: &str,
        swift: &str,
        map: &[(&str, &str)],
    ) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_str) {
            let stored = map
                .iter()
                .find(|(lantas, _)| *lantas == value)
                .map(|(_, swift_value)| *swift_value)
                .unwrap_or(value);
            defaults_write(swift, "-string", stored)?;
        }
        Ok(())
    }

    /// Writes the settings page values into the helper's defaults. Keys that
    /// the helper stores as JSON (custom colour, visualizer list, shortcut
    /// records) are left alone so its own stored form is never damaged.
    pub fn apply(settings: &Value) -> Result<(), String> {
        let bools: &[(&str, &str)] = &[
            ("showMenuBarIcon", "menubarIcon"),
            ("showOnAllDisplays", "showOnAllDisplays"),
            ("automaticallySwitchDisplay", "automaticallySwitchDisplay"),
            ("enableGestures", "enableGestures"),
            ("closeGestureEnabled", "closeGestureEnabled"),
            ("openNotchOnHover", "openNotchOnHover"),
            ("enableHaptics", "enableHaptics"),
            ("alwaysShowTabs", "alwaysShowTabs"),
            ("settingsIconInNotch", "settingsIconInNotch"),
            ("coloredSpectrogram", "coloredSpectrogram"),
            ("playerColorTinting", "playerColorTinting"),
            ("lightingEffect", "lightingEffect"),
            ("useMusicVisualizer", "useMusicVisualizer"),
            ("showMirror", "showMirror"),
            ("showNotHumanFace", "showNotHumanFace"),
            ("enableShadow", "enableShadow"),
            ("cornerRadiusScaling", "cornerRadiusScaling"),
            ("musicLiveActivityEnabled", "musicLiveActivityEnabled"),
            ("enableSneakPeek", "enableSneakPeek"),
            ("showShuffleAndRepeat", "showShuffleAndRepeat"),
            ("enableLyrics", "enableLyrics"),
            ("showCalendar", "showCalendar"),
            ("hideCompletedReminders", "hideCompletedReminders"),
            ("hideAllDayEvents", "hideAllDayEvents"),
            ("autoScrollToNextEvent", "autoScrollToNextEvent"),
            ("showFullEventTitles", "showFullEventTitles"),
            ("hudReplacement", "hudReplacement"),
            ("enableGradient", "enableGradient"),
            ("systemEventIndicatorShadow", "systemEventIndicatorShadow"),
            ("systemEventIndicatorUseAccent", "systemEventIndicatorUseAccent"),
            ("showOpenNotchHUD", "showOpenNotchHUD"),
            ("showOpenNotchHUDPercentage", "showOpenNotchHUDPercentage"),
            ("inlineHUD", "inlineHUD"),
            ("showClosedNotchHUDPercentage", "showClosedNotchHUDPercentage"),
            ("showPowerStatusNotifications", "showPowerStatusNotifications"),
            ("showBatteryIndicator", "showBatteryIndicator"),
            ("showBatteryPercentage", "showBatteryPercentage"),
            ("showPowerStatusIcons", "showPowerStatusIcons"),
            ("boringShelf", "boringShelf"),
            ("openShelfByDefault", "openShelfByDefault"),
            ("shelfTapToOpen", "shelfTapToOpen"),
            ("copyOnDrag", "copyOnDrag"),
            ("autoRemoveShelfItems", "autoRemoveShelfItems"),
            ("expandedDragDetection", "expandedDragDetection"),
            ("useCustomAccentColor", "useCustomAccentColor"),
            ("extendHoverArea", "extendHoverArea"),
            ("hideTitleBar", "hideTitleBar"),
            ("showOnLockScreen", "showOnLockScreen"),
            ("hideFromScreenRecording", "hideFromScreenRecording"),
            ("hideForApps", "lantasHideForApps"),
            ("hideForAllApps", "lantasHideForAllApps"),
        ];
        for (react, swift) in bools {
            bool_key(settings, react, swift)?;
        }

        for (react, swift) in [
            ("notchHeight", "notchHeight"),
            ("nonNotchHeight", "nonNotchHeight"),
            ("gestureSensitivity", "gestureSensitivity"),
            ("minimumHoverDuration", "minimumHoverDuration"),
            ("waitInterval", "waitInterval"),
        ] {
            number_key(settings, react, swift)?;
        }

        pick_key(settings, "quickShareProvider", "quickShareProvider", &[])?;
        pick_key(settings, "hideNotchOption", "hideNotchOption", &[])?;

        let height_modes: &[(&str, &str)] = &[
            ("matchRealNotchSize", "Match real notch height"),
            ("matchMenuBar", "Match menubar height"),
            ("custom", "Custom height"),
        ];
        pick_key(settings, "notchHeightMode", "notchHeightMode", height_modes)?;
        pick_key(
            settings,
            "nonNotchHeightMode",
            "nonNotchHeightMode",
            height_modes,
        )?;

        pick_key(
            settings,
            "mirrorShape",
            "mirrorShape",
            &[("rectangle", "Rectangular"), ("circle", "Circular")],
        )?;
        pick_key(
            settings,
            "sliderColor",
            "sliderUseAlbumArtColor",
            &[
                ("white", "White"),
                ("albumArt", "Match album art"),
                ("accent", "Accent color"),
            ],
        )?;
        pick_key(
            settings,
            "mediaController",
            "mediaController",
            &[
                ("nowPlaying", "Now Playing"),
                ("appleMusic", "Apple Music"),
                ("spotify", "Spotify"),
                ("youtubeMusic", "YouTube Music"),
            ],
        )?;
        pick_key(
            settings,
            "sneakPeekStyles",
            "sneakPeekStyles",
            &[("standard", "Default"), ("inline", "Inline")],
        )?;
        pick_key(
            settings,
            "optionKeyAction",
            "optionKeyAction",
            &[
                ("openSettings", "Open System Settings"),
                ("showHUD", "Show HUD"),
                ("none", "No Action"),
            ],
        )?;

        // Lantas: the apps where the notch hides itself, stored as a JSON
        // array string so the helper reads it with one Defaults key.
        if let Some(apps) = settings.get("hiddenApps").and_then(Value::as_array) {
            let list: Vec<String> = apps
                .iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|entry| !entry.is_empty())
                .map(str::to_string)
                .collect();
            let text = serde_json::to_string(&list).map_err(|error| error.to_string())?;
            defaults_write("lantasHiddenApps", "-string", &text)?;
        }
        // The helper is sandboxed, so its UserDefaults live inside its
        // container. Also write the hide rule into the shared folder as a
        // plain file, next to bridge.json, so the helper always sees it.
        let _ = conceal_push(settings);
        Ok(())
    }
}

/// Writes `~/.lantas/notch/conceal.json`: the hide-in-apps rule in a file the
/// sandboxed helper can always read. The helper polls this file and applies
/// the rule at once, with no restart needed for the rule to change.
pub fn conceal_push(settings: &Value) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|error| error.to_string())?;
    let dir = std::path::PathBuf::from(home).join(".lantas").join("notch");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let hide_for_apps = settings
        .get("hideForApps")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let hide_for_all = settings
        .get("hideForAllApps")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let apps: Vec<String> = settings
        .get("hiddenApps")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|entry| !entry.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|span| span.as_millis() as u64)
        .unwrap_or(0);
    let payload = serde_json::json!({
        "hideForApps": hide_for_apps,
        "hideForAllApps": hide_for_all,
        "hiddenApps": apps,
        "at": at,
    });
    let temp = dir.join("conceal.json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_string(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    std::fs::rename(&temp, dir.join("conceal.json")).map_err(|error| error.to_string())?;
    Ok(())
}

/// Writes the live notch state (agents, steps, diffs, Lantas avatar and the
/// Characters switch) to `~/.lantas/notch/bridge.json` for the helper's Coucou
/// tab. Writes a temp file and renames it so the helper never reads half a file.
pub fn bridge_push(state: &Value) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|error| error.to_string())?;
        let dir = std::path::PathBuf::from(home)
            .join(".lantas")
            .join("notch");
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let text = serde_json::to_string(state).map_err(|error| error.to_string())?;
        let temp = dir.join("bridge.json.tmp");
        std::fs::write(&temp, text).map_err(|error| error.to_string())?;
        std::fs::rename(&temp, dir.join("bridge.json")).map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = state;
        Ok(())
    }
}

/// Starts the notch helper when the Lantas switch says the notch is on.
pub fn startup(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if crate::notch::is_enabled() {
            return mac::launch(app);
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

pub fn launch(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        return mac::launch(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

pub fn stop() {
    #[cfg(target_os = "macos")]
    mac::stop();
}

/// Stops the helper and the watchdog when Lantas quits.
pub fn shutdown() {
    #[cfg(target_os = "macos")]
    mac::shutdown();
}

/// Starts the helper if needed and reveals the notch briefly without opening
/// the deck. Switching the notch on calls this.
pub fn show(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::show(app)?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    Ok(())
}

/// Starts the helper if needed, reveals the notch even while it is hidden for
/// the app in front or for all apps, and opens the deck. The notch shortcut
/// and the Open the notch button both call this.
pub fn reveal(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::open(app)?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    Ok(())
}

/// Restarts the helper and reveals the notch.
#[tauri::command]
pub fn notch_restart_helper(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::restart(&app)?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
    }
    Ok(())
}

/// Reports whether the helper is running, whether its binary is in this build
/// and the end of its log, so Settings can explain why no notch shows.
#[tauri::command]
pub fn notch_helper_status(app: AppHandle) -> Value {
    #[cfg(target_os = "macos")]
    {
        return mac::status(&app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        serde_json::json!({ "running": false, "binaryPresent": false, "enabled": false, "logTail": "" })
    }
}

/// Called by the settings page whenever a notch setting changes. Writes the
/// value into the helper's defaults and restarts it so the notch uses the
/// change. The restart does not force a reveal: the hide-in-apps rule then
/// takes effect as soon as the user switches to one of those apps.
#[tauri::command]
pub fn notch_boring_apply(app: AppHandle, settings: Value) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let applied = mac::apply(&settings);
        let mut restarted = Ok(());
        if crate::notch::is_enabled() {
            restarted = mac::restart_quiet(&app);
        }
        applied?;
        restarted
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (&app, &settings);
        Ok(())
    }
}

/// Shows a short notice under the notch. While the notch is hidden for the
/// front app, this is the bubble that pops up; without hiding, the notch
/// shows the same card under its closed shape. Writes
/// `~/.lantas/notch/bubble.json`, which the helper polls.
#[tauri::command]
pub fn notch_bubble(title: String, body: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|error| error.to_string())?;
        let dir = std::path::PathBuf::from(home).join(".lantas").join("notch");
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let title: String = title.trim().chars().take(80).collect();
        let body: String = body.trim().chars().take(220).collect();
        if title.is_empty() && body.is_empty() {
            return Ok(());
        }
        let payload = serde_json::json!({
            "title": title,
            "body": body,
            "at": std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|span| span.as_secs_f64())
                .unwrap_or(0.0),
        });
        let temp = dir.join("bubble.json.tmp");
        std::fs::write(
            &temp,
            serde_json::to_string(&payload).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
        std::fs::rename(&temp, dir.join("bubble.json")).map_err(|error| error.to_string())?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body);
        Ok(())
    }
}

/// Called by the main window when agents, diffs or the Lantas character change.
#[tauri::command]
pub fn notch_bridge_push(state: Value) -> Result<(), String> {
    bridge_push(&state)
}

/// Takes a spoken-reply request from Lantas Live
/// (`~/.lantas/live/speak.request`). The helper cannot run the ONNX Kokoro
/// model itself, so it asks the Lantas app, which owns the bundled on-device
/// Kokoro voice, to speak the sentence and acknowledge when playback ends.
#[tauri::command]
pub fn live_take_speak_request() -> Option<Value> {
    let home = std::env::var("HOME").ok()?;
    let file = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("live")
        .join("speak.request");
    let text = std::fs::read_to_string(&file).ok()?;
    let value = serde_json::from_str::<Value>(&text).ok()?;
    let spoken = value
        .get("text")
        .and_then(Value::as_str)
        .map(|entry| !entry.trim().is_empty())
        .unwrap_or(false);
    if !spoken {
        return None;
    }
    let _ = std::fs::remove_file(&file);
    Some(value)
}

/// True once when Lantas Live cancels a spoken reply
/// (`~/.lantas/live/speak.cancel`), so the Lantas app stops its on-device
/// Kokoro playback at once on stop or barge-in.
#[tauri::command]
pub fn live_take_speak_cancel() -> bool {
    let Ok(home) = std::env::var("HOME") else {
        return false;
    };
    let file = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("live")
        .join("speak.cancel");
    if file.is_file() {
        let _ = std::fs::remove_file(&file);
        true
    } else {
        false
    }
}

/// Acknowledges a spoken reply so Lantas Live can move to the next sentence.
#[tauri::command]
pub fn live_speak_done(id: String, ok: bool) -> Result<(), String> {
    let home = std::env::var("HOME").map_err(|error| error.to_string())?;
    let folder = std::path::PathBuf::from(home)
        .join(".lantas")
        .join("live");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let payload = serde_json::json!({
        "id": id,
        "ok": ok,
        "at": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0),
    });
    std::fs::write(
        folder.join("speak.done.json"),
        serde_json::to_string(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}
