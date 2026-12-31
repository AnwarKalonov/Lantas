//! Small desktop actions for the Lantas Demo build.
//!
//! The demo frontend only (VITE_LANTAS_DEMO=1) calls `demo_action`. Normal
//! builds never call it. It exists so the demo can show a real page in Chrome
//! without needing a model, an API key or Chrome's AppleScript bridge.
//!
//! Everything runs through `/usr/bin/open`, so macOS asks no extra
//! Automation permission for it.

use std::process::Command;

/// Hosts the demo is allowed to open in Chrome.
const ALLOWED_HOSTS: &[&str] = &[
    "lantasapp.vercel.app",
    "lantas-phi.vercel.app",
    "www.youtube.com",
    "youtube.com",
];

#[cfg(target_os = "macos")]
fn open_chrome_guest(url: &str) -> Result<String, String> {
    // A dedicated profile keeps the recording out of the user's real Chrome
    // profile, history and cookies. `--guest` puts Chrome in Guest mode.
    let profile = std::env::temp_dir().join("lantas-demo-chrome-guest");
    let _ = std::fs::create_dir_all(&profile);
    let status = Command::new("/usr/bin/open")
        .args([
            "-na",
            "Google Chrome",
            "--args",
            "--guest",
            "--no-first-run",
            "--no-default-browser-check",
            "--autoplay-policy=no-user-gesture-required",
        ])
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("--new-window")
        .arg(url)
        .status()
        .map_err(|error| format!("Could not start Google Chrome: {error}"))?;
    if !status.success() {
        return Err("Google Chrome did not open. Is it installed?".to_string());
    }
    Ok(format!("Opened in Chrome Guest: {url}"))
}

/// Opens a demo page in Chrome Guest mode. Used by the scripted chat turn.
#[tauri::command]
pub fn demo_action(action: String, arg: String) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        match action.as_str() {
            "open_chrome_guest" => {
                let trimmed = arg.trim();
                let host = trimmed
                    .strip_prefix("https://")
                    .and_then(|rest| rest.split(['/', '?', '#']).next())
                    .unwrap_or("");
                if host.is_empty() || !ALLOWED_HOSTS.contains(&host) {
                    return Err(format!("The demo cannot open this address: {trimmed}"));
                }
                open_chrome_guest(trimmed)
            }
            other => Err(format!("Unknown demo action: {other}")),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (action, arg);
        Err("Demo desktop actions run on macOS only.".to_string())
    }
}
