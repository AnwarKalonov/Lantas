//! Full local wipe: remove every file, preference and helper state Lantas
//! keeps on this computer, then restart the app with a fresh state.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;

/// Set when this launch must start from clean data (an update from an older
/// build that still has Lantas files on disk). The page reads it once.
static FRESH_RESET_PENDING: AtomicBool = AtomicBool::new(false);

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn reset_marker() -> Option<PathBuf> {
    home().map(|path| path.join(".lantas").join("fresh-reset.done"))
}

fn write_reset_marker() {
    if let Some(path) = reset_marker() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(path, format!("{}\n", env!("CARGO_PKG_VERSION")));
    }
}

/// Decides once, at launch and before any helper can create files, whether
/// old Lantas data must be cleared so the app starts fresh.
///
/// No marker plus old files on disk means an older build left state behind
/// (settings, chats, keys, the notch helper's sandbox container). A truly new
/// install just gets the marker. Returns true while a reset is pending; the
/// page then clears browser storage and calls `wipe_app_data`.
pub fn prepare_fresh_reset() -> bool {
    if reset_marker().map(|path| path.exists()).unwrap_or(false) {
        FRESH_RESET_PENDING.store(false, Ordering::SeqCst);
        return false;
    }
    let old_data = home()
        .map(|path| {
            let library = path.join("Library");
            path.join(".lantas").exists()
                || library.join("Application Support").join("Lantas").exists()
                || library.join("Application Support").join("theboringteam.boringnotch").exists()
                || library
                    .join("Containers")
                    .join("theboringteam.boringnotch")
                    .exists()
                || library.join("Application Support").join("app.lantas.notch").exists()
                || library
                    .join("Containers")
                    .join("app.lantas.notch")
                    .exists()
        })
        .unwrap_or(false);
    if old_data {
        FRESH_RESET_PENDING.store(true, Ordering::SeqCst);
        return true;
    }
    write_reset_marker();
    FRESH_RESET_PENDING.store(false, Ordering::SeqCst);
    false
}

/// True once when this launch still needs the clean start.
#[tauri::command]
pub fn fresh_reset_pending() -> bool {
    FRESH_RESET_PENDING.swap(false, Ordering::SeqCst)
}

fn remove_path(path: &Path, errors: &mut Vec<String>) {
    if !path.exists() {
        return;
    }
    let result = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    if let Err(error) = result {
        // A WebKit file can be held open by the running webview; report it
        // instead of hiding a partial wipe.
        if path.exists() {
            errors.push(format!("{}: {error}", path.display()));
        }
    }
}

fn kill_helper(pattern: &str) {
    let _ = Command::new("/usr/bin/pkill")
        .arg("-f")
        .arg(pattern)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Removes all Lantas data and restarts. The frontend clears localStorage,
/// IndexedDB, Cache Storage and service workers first, then calls this.
#[tauri::command]
pub fn wipe_app_data(app: tauri::AppHandle) -> Result<(), String> {
    crate::local_models::stop_for_wipe();
    crate::boring_notch::stop();
    #[cfg(target_os = "macos")]
    {
        kill_helper("LantasLive.app/Contents/MacOS/LantasLive");
        kill_helper("Lantas Notch.app/Contents/MacOS/Lantas Notch");
        // Give the helpers a moment to exit before their sandbox container is
        // removed; a running helper keeps its preferences open.
        std::thread::sleep(Duration::from_millis(180));
    }

    let mut errors: Vec<String> = Vec::new();
    if let Some(home) = home() {
        let library = home.join("Library");
        let app_support = library.join("Application Support");
        let mut targets: Vec<PathBuf> = vec![
            home.join(".lantas"),
            app_support.join("Lantas"),
            app_support.join("Lantas Notch"),
            app_support.join("app.lantas.desktop"),
            app_support.join("app.lantas.live"),
            // The notch helper's old identity, kept so earlier installs are
            // cleaned up. The helper now uses app.lantas.notch.
            app_support.join("theboringteam.boringnotch"),
            // The helper is sandboxed: its real defaults and web data live in
            // its container. Earlier erases missed this folder, so old notch
            // settings survived a wipe.
            library.join("Containers").join("theboringteam.boringnotch"),
            library.join("Containers").join("app.lantas.notch"),
            library.join("Containers").join("app.lantas.live"),
            app_support.join("app.lantas.notch"),
            library.join("WebKit").join("app.lantas.desktop"),
            library.join("WebKit").join("app.lantas.live"),
            library.join("WebKit").join("theboringteam.boringnotch"),
            library.join("WebKit").join("app.lantas.notch"),
            library.join("Caches").join("app.lantas.desktop"),
            library.join("Caches").join("app.lantas.live"),
            library.join("Caches").join("theboringteam.boringnotch"),
            library.join("Caches").join("app.lantas.notch"),
            library.join("HTTPStorages").join("app.lantas.desktop"),
            library.join("HTTPStorages").join("app.lantas.live"),
            library.join("HTTPStorages").join("theboringteam.boringnotch"),
            library.join("HTTPStorages").join("app.lantas.notch"),
            library
                .join("HTTPStorages")
                .join("theboringteam.boringnotch.binarycookies"),
            library
                .join("HTTPStorages")
                .join("app.lantas.notch.binarycookies"),
            library.join("Preferences").join("app.lantas.desktop.plist"),
            library.join("Preferences").join("app.lantas.live.plist"),
            library.join("Preferences").join("theboringteam.boringnotch.plist"),
            library.join("Preferences").join("app.lantas.notch.plist"),
            library
                .join("Saved Application State")
                .join("app.lantas.desktop.savedState"),
            library
                .join("Saved Application State")
                .join("app.lantas.live.savedState"),
            library
                .join("Saved Application State")
                .join("theboringteam.boringnotch.savedState"),
            library
                .join("Saved Application State")
                .join("app.lantas.notch.savedState"),
        ];
        if let Ok(dir) = app.path().app_data_dir() {
            targets.push(dir);
        }
        if let Ok(dir) = app.path().app_cache_dir() {
            targets.push(dir);
        }
        // The disk-state backup lives in the parent app-data folder under the
        // product name on Windows and Linux (`%APPDATA%\Lantas\sessions.json`,
        // `~/.local/share/Lantas`), not inside the bundle-id folder.
        #[cfg(target_os = "windows")]
        {
            if let Some(roaming) = std::env::var_os("APPDATA") {
                targets.push(PathBuf::from(roaming).join("Lantas"));
            }
            if let Some(local) = std::env::var_os("LOCALAPPDATA") {
                targets.push(PathBuf::from(local).join("Lantas"));
            }
        }
        #[cfg(target_os = "linux")]
        {
            let data = std::env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".local").join("share"));
            let config = std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".config"));
            targets.push(data.join("Lantas"));
            targets.push(config.join("Lantas"));
        }
        for path in targets {
            remove_path(&path, &mut errors);
        }
    }

    #[cfg(target_os = "macos")]
    {
        for domain in [
            "app.lantas.desktop",
            "app.lantas.live",
            "theboringteam.boringnotch",
            "app.lantas.notch",
        ] {
            let _ = Command::new("/usr/bin/defaults")
                .args(["delete", domain])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        // Lantas Live keeps BYOK API keys in the macOS Keychain. Delete every
        // known account for both the current and legacy service names.
        let accounts = [
            "openai_api_key",
            "anthropic_api_key",
            "custom_api_key",
            "openrouter_api_key",
            "jev_api_key",
            "gemini_decision_api_key",
            "groq_api_key",
        ];
        for service in ["app.lantas.live.byok", "com.lantas.desktop.byok"] {
            for account in accounts {
                let _ = Command::new("/usr/bin/security")
                    .args(["delete-generic-password", "-s", service, "-a", account])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            // Remove any extra account names saved by older builds.
            for _ in 0..12 {
                let status = Command::new("/usr/bin/security")
                    .args(["delete-generic-password", "-s", service])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
                match status {
                    Ok(outcome) if outcome.success() => {}
                    _ => break,
                }
            }
        }
    }

    // The reset is done: the next launch is a normal, clean start and must not
    // wipe again.
    write_reset_marker();

    // Restart after this reply reaches the window, so the webview can close
    // its own storage handles first.
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(450));
        handle.restart();
    });

    if errors.is_empty() {
        Ok(())
    } else {
        // Some cache files are still open; they vanish on restart. Do not
        // block the restart, but return the list so it is not silently lost.
        Err(format!("Restarting. Some cache files were still in use: {}", errors.join("; ")))
    }
}
