//! Clipboard history.
//!
//! A small background watcher reads the system clipboard about once a second
//! and keeps the last 80 text clips in `~/.lantas/clipboard-history.json`.
//! Newest clips come first, repeated clips move back to the top, and empty
//! text is ignored. History is read, copied back, removed and cleared through
//! the commands below:
//!   clipboard_history, clipboard_copy, clipboard_delete, clipboard_clear.
//!
//! Each change is also copied to `~/.lantas/notch/clipboard.json`, the small
//! snapshot the notch helper reads for its Clipboard tab.
//!
//! Reading and writing use the native tools on each platform:
//!   macOS    pbpaste / pbcopy
//!   Windows  PowerShell Get-Clipboard / Set-Clipboard
//!   Linux    wl-paste / wl-copy, then xclip, then xsel

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_ITEMS: usize = 80;
const MAX_TEXT_CHARS: usize = 20_000;
const POLL: Duration = Duration::from_millis(700);
/// Default reset window: history clears itself after 24 hours. 0 means never.
const DEFAULT_TTL_SECS: u64 = 24 * 60 * 60;
const MAX_TTL_SECS: u64 = 30 * 24 * 60 * 60;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipSettings {
    /// Seconds a clip stays in history. 0 keeps clips until the limit or a
    /// manual clear.
    pub ttl_seconds: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipItem {
    pub id: String,
    pub text: String,
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

struct Store {
    items: Vec<ClipItem>,
    last: String,
    seq: u64,
    ttl_secs: u64,
}

static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
static WATCHER: OnceLock<()> = OnceLock::new();

fn home_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            return PathBuf::from(profile);
        }
    }
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn history_path() -> PathBuf {
    home_dir()
        .join(".lantas")
        .join("clipboard-history.json")
}

fn notch_snapshot_path() -> PathBuf {
    home_dir().join(".lantas").join("notch").join("clipboard.json")
}

fn settings_path() -> PathBuf {
    home_dir().join(".lantas").join("clipboard-settings.json")
}

fn clean_ttl(seconds: u64) -> u64 {
    if seconds == 0 {
        0
    } else if seconds < 60 {
        60
    } else {
        seconds.min(MAX_TTL_SECS)
    }
}

fn load_ttl() -> u64 {
    let Ok(raw) = fs::read_to_string(settings_path()) else {
        return DEFAULT_TTL_SECS;
    };
    serde_json::from_str::<ClipSettings>(&raw)
        .map(|settings| clean_ttl(settings.ttl_seconds))
        .unwrap_or(DEFAULT_TTL_SECS)
}

fn save_ttl(seconds: u64) {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let settings = ClipSettings {
        ttl_seconds: clean_ttl(seconds),
    };
    if let Ok(json) = serde_json::to_string_pretty(&settings) {
        let temp = path.with_extension("json.tmp");
        if fs::write(&temp, json).is_ok() {
            let _ = fs::rename(&temp, &path);
        }
    }
}

/// Drops clips older than the reset window. Returns true when one was removed.
fn purge_expired(items: &mut Vec<ClipItem>, ttl_secs: u64) -> bool {
    if ttl_secs == 0 {
        return false;
    }
    let cutoff = now_ms().saturating_sub(ttl_secs.saturating_mul(1000));
    let before = items.len();
    items.retain(|item| item.at >= cutoff);
    items.len() != before
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn lock(store: &Mutex<Store>) -> MutexGuard<'_, Store> {
    store.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn load_items(ttl_secs: u64) -> Vec<ClipItem> {
    let Ok(raw) = fs::read_to_string(history_path()) else {
        return Vec::new();
    };
    let mut items: Vec<ClipItem> = serde_json::from_str(&raw).unwrap_or_default();
    items.retain(|item| !item.text.trim().is_empty());
    purge_expired(&mut items, ttl_secs);
    items.truncate(MAX_ITEMS);
    items
}

fn save_items(items: &[ClipItem]) {
    let path = history_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let Ok(json) = serde_json::to_string_pretty(items) else {
        return;
    };
    let temp = path.with_extension("json.tmp");
    if fs::write(&temp, json).is_ok() {
        let _ = fs::rename(&temp, &path);
    }
    // Snapshot for the notch helper (it can only read its own home-relative
    // folder). Keep it compact and atomic so a 0.6 s reader never sees half.
    let notch = notch_snapshot_path();
    if let Some(parent) = notch.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let Ok(compact) = serde_json::to_string(items) else {
        return;
    };
    let notch_temp = notch.with_extension("json.tmp");
    if fs::write(&notch_temp, compact).is_ok() {
        let _ = fs::rename(&notch_temp, &notch);
    }
}

fn store() -> &'static Mutex<Store> {
    STORE.get_or_init(|| {
        let ttl_secs = load_ttl();
        let items = load_items(ttl_secs);
        let last = items.first().map(|item| item.text.clone()).unwrap_or_default();
        Mutex::new(Store {
            items,
            last,
            seq: 0,
            ttl_secs,
        })
    })
}

/// Caps very large clips so the history file stays small. Whitespace is kept
/// as copied, so indented code snippets stay intact. Blank clips are ignored.
fn clean_text(raw: &str) -> String {
    if raw.trim().is_empty() {
        return String::new();
    }
    let mut text: String = raw.chars().take(MAX_TEXT_CHARS).collect();
    if raw.chars().count() > MAX_TEXT_CHARS {
        text.push('…');
    }
    text
}

/// Adds a clip to the top of the history and saves it.
fn record(text: &str, source: &str) -> Option<ClipItem> {
    let clean = clean_text(text);
    if clean.is_empty() {
        return None;
    }
    let mut guard = lock(store());
    if let Some(position) = guard.items.iter().position(|item| item.text == clean) {
        guard.items.remove(position);
    }
    guard.seq = guard.seq.wrapping_add(1);
    let at = now_ms();
    let item = ClipItem {
        id: format!("c{at}-{}", guard.seq),
        text: clean,
        at,
        source: Some(source.to_string()),
    };
    guard.items.insert(0, item.clone());
    guard.items.truncate(MAX_ITEMS);
    let ttl = guard.ttl_secs;
    purge_expired(&mut guard.items, ttl);
    guard.last = item.text.clone();
    save_items(&guard.items);
    Some(item)
}

fn run_capture(command: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(command)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn run_stdin(command: &str, args: &[&str], text: &str) -> bool {
    let Ok(mut child) = Command::new(command)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    if let Some(mut stdin) = child.stdin.take() {
        if stdin.write_all(text.as_bytes()).is_err() {
            let _ = child.wait();
            return false;
        }
    }
    child.wait().map(|status| status.success()).unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn read_clipboard() -> Option<String> {
    run_capture("/usr/bin/pbpaste", &[])
}

#[cfg(target_os = "windows")]
fn read_clipboard() -> Option<String> {
    run_capture(
        "powershell",
        &[
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw",
        ],
    )
}

#[cfg(all(unix, not(target_os = "macos")))]
fn read_clipboard() -> Option<String> {
    run_capture("wl-paste", &["--no-newline"])
        .or_else(|| run_capture("xclip", &["-selection", "clipboard", "-o"]))
        .or_else(|| run_capture("xsel", &["--clipboard", "--output"]))
}

#[cfg(target_os = "macos")]
fn write_clipboard(text: &str) -> bool {
    run_stdin("/usr/bin/pbcopy", &[], text)
}

#[cfg(target_os = "windows")]
fn write_clipboard(text: &str) -> bool {
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(text.as_bytes());
    let script = format!(
        "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}')) | Set-Clipboard"
    );
    Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn write_clipboard(text: &str) -> bool {
    run_stdin("wl-copy", &[], text)
        || run_stdin("xclip", &["-selection", "clipboard"], text)
        || run_stdin("xsel", &["--clipboard", "--input"], text)
}

/// Starts the background watcher once. Safe to call more than once.
pub fn start() {
    let _ = WATCHER.get_or_init(|| {
        let initial = lock(store()).items.clone();
        save_items(&initial);
        let _ = std::thread::Builder::new()
            .name("lantas-clipboard".to_string())
            .spawn(|| loop {
                std::thread::sleep(POLL);
                // Reset: clips older than the chosen window leave on their own.
                {
                    let mut guard = lock(store());
                    let ttl = guard.ttl_secs;
                    if purge_expired(&mut guard.items, ttl) {
                        save_items(&guard.items);
                    }
                }
                let Some(raw) = read_clipboard() else {
                    continue;
                };
                let text = clean_text(&raw);
                if text.is_empty() {
                    continue;
                }
                let changed = {
                    let guard = lock(store());
                    guard.last != text
                };
                if changed {
                    record(&text, "clipboard");
                }
            });
    });
}

/// Recent text clips, newest first. Expired clips are dropped on read too, so
/// the page and the notch snapshot never show a clip past its reset time.
#[tauri::command]
pub fn clipboard_history() -> Vec<ClipItem> {
    let mut guard = lock(store());
    let ttl = guard.ttl_secs;
    if purge_expired(&mut guard.items, ttl) {
        save_items(&guard.items);
    }
    guard.items.clone()
}

/// How long a clip stays in history before it resets. 0 means never.
#[tauri::command]
pub fn clipboard_settings() -> ClipSettings {
    ClipSettings {
        ttl_seconds: lock(store()).ttl_secs,
    }
}

/// Sets the reset window and removes clips that are already older than it.
#[tauri::command]
pub fn clipboard_set_ttl(seconds: u64) -> Result<ClipSettings, String> {
    let clean = clean_ttl(seconds);
    {
        let mut guard = lock(store());
        guard.ttl_secs = clean;
        if purge_expired(&mut guard.items, clean) {
            save_items(&guard.items);
        }
    }
    save_ttl(clean);
    Ok(ClipSettings { ttl_seconds: clean })
}

/// Puts text on the system clipboard and adds it to the top of the history.
#[tauri::command]
pub fn clipboard_copy(text: String) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("Nothing to copy.".to_string());
    }
    if !write_clipboard(&text) {
        return Err("Could not write to the system clipboard.".to_string());
    }
    record(&text, "copy");
    Ok(())
}

/// Removes one clip from the history.
#[tauri::command]
pub fn clipboard_delete(id: String) -> Result<(), String> {
    let mut guard = lock(store());
    let before = guard.items.len();
    guard.items.retain(|item| item.id != id);
    if guard.items.len() != before {
        save_items(&guard.items);
    }
    Ok(())
}

/// Removes every clip from the history. The system clipboard is not changed.
#[tauri::command]
pub fn clipboard_clear() -> Result<(), String> {
    let mut guard = lock(store());
    guard.items.clear();
    save_items(&guard.items);
    Ok(())
}
