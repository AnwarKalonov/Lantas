//! Safety tools: time-travel snapshots, local PII scrubbing, the App-to-MCP
//! bridge and wake-on-change screen triggers.
//!
//! Everything here stays on this computer. Snapshots live under
//! `~/.lantas/safety/` so a rewind works without Git.

use base64::Engine as _;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

/// Expands a leading `~/` against the user's home folder so snapshots and
/// rewinds work for paths the assistant writes outside the workspace.
fn expand_home(raw: &str) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(raw)
}

fn safety_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "No home folder is set on this machine.".to_string())?;
    let dir = PathBuf::from(home).join(".lantas").join("safety");
    fs::create_dir_all(&dir).map_err(|error| format!("Safety folder: {error}"))?;
    Ok(dir)
}

fn timeline_path() -> Result<PathBuf, String> {
    Ok(safety_dir()?.join("timeline.json"))
}

fn read_timeline() -> Vec<Value> {
    timeline_path()
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
        .unwrap_or_default()
}

fn write_timeline(items: &[Value]) -> Result<(), String> {
    let path = timeline_path()?;
    let text = serde_json::to_string_pretty(items).map_err(|error| error.to_string())?;
    fs::write(path, text).map_err(|error| format!("Timeline: {error}"))
}

fn push_record(mut record: Value) -> Result<Value, String> {
    let mut items = read_timeline();
    items.insert(0, record.clone());
    items.truncate(80);
    write_timeline(&items)?;
    record["index"] = json!(1);
    Ok(record)
}

/// Captures the whole display with macOS screencapture into the safety shots folder.
#[cfg(target_os = "macos")]
fn capture_screen_file(id: &str) -> Option<String> {
    let folder = safety_dir().ok()?.join("shots");
    fs::create_dir_all(&folder).ok()?;
    let target = folder.join(format!("{id}.png"));
    let status = std::process::Command::new("/usr/sbin/screencapture")
        .arg("-x")
        .arg(&target)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    if status.map(|code| code.success()).unwrap_or(false) && target.is_file() {
        Some(target.to_string_lossy().to_string())
    } else {
        None
    }
}

#[cfg(not(target_os = "macos"))]
fn capture_screen_file(_id: &str) -> Option<String> {
    None
}

/* ------------------------------------------------------- Time-travel undo */

/// Copies files into a numbered snapshot before the assistant changes them.
/// Files that do not exist yet are recorded so rewind removes them again.
#[tauri::command]
pub fn safety_snapshot(paths: Vec<String>, label: String) -> Result<Value, String> {
    let id = format!("snap-{}", now_ms());
    let folder = safety_dir()?.join("snapshots").join(&id);
    fs::create_dir_all(&folder).map_err(|error| format!("Snapshot folder: {error}"))?;
    let mut files = Vec::new();
    for (index, raw) in paths.iter().enumerate() {
        let path = raw.trim();
        if path.is_empty() {
            continue;
        }
        let source = expand_home(path);
        let exists = source.is_file();
        let mut backup = String::new();
        if exists {
            let name = source
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("file");
            let target = folder.join(format!("{index}-{name}"));
            fs::copy(&source, &target).map_err(|error| format!("Snapshot {path}: {error}"))?;
            backup = target.to_string_lossy().to_string();
        }
        files.push(json!({
            "path": source.to_string_lossy().to_string(),
            "existed": exists,
            "backup": backup,
        }));
    }
    let record = json!({
        "id": id,
        "kind": "file",
        "label": if label.trim().is_empty() { "File snapshot".to_string() } else { label.trim().to_string() },
        "at": now_ms(),
        "files": files,
    });
    push_record(record)
}

/// Records a click, DOM action or screenshot step for the visual replay.
#[tauri::command]
pub fn safety_record_action(
    label: String,
    kind: String,
    detail: String,
    screenshot_path: Option<String>,
) -> Result<Value, String> {
    let id = format!("act-{}", now_ms());
    let mut shot = String::new();
    match screenshot_path.as_deref() {
        Some("__capture__") => {
            if let Some(path) = capture_screen_file(&id) {
                shot = path;
            }
        }
        Some(raw) if !raw.trim().is_empty() => {
            let source = expand_home(raw);
            if source.is_file() {
                let folder = safety_dir()?.join("shots");
                fs::create_dir_all(&folder).map_err(|error| format!("Shots folder: {error}"))?;
                let target = folder.join(format!("{id}.png"));
                if fs::copy(&source, &target).is_ok() {
                    shot = target.to_string_lossy().to_string();
                }
            }
        }
        _ => {}
    }
    let record = json!({
        "id": id,
        "kind": if kind.trim().is_empty() { "action".to_string() } else { kind.trim().to_string() },
        "label": if label.trim().is_empty() { "Action".to_string() } else { label.trim().to_string() },
        "detail": detail,
        "at": now_ms(),
        "screenshot": shot,
        "files": [],
    });
    push_record(record)
}

#[tauri::command]
pub fn safety_timeline() -> Vec<Value> {
    read_timeline()
}

fn restore_record_files(record: &Value) -> Result<usize, String> {
    let files = record
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut restored = 0usize;
    for file in files {
        let path = file.get("path").and_then(Value::as_str).unwrap_or("");
        if path.is_empty() {
            continue;
        }
        let existed = file.get("existed").and_then(Value::as_bool).unwrap_or(false);
        let backup = file.get("backup").and_then(Value::as_str).unwrap_or("");
        let target = expand_home(path);
        if existed && !backup.is_empty() && Path::new(backup).is_file() {
            if let Some(parent) = target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            fs::copy(backup, &target).map_err(|error| format!("Rewind {path}: {error}"))?;
            restored += 1;
        } else if !existed {
            let _ = fs::remove_file(&target);
            restored += 1;
        }
    }
    Ok(restored)
}

/// Puts every file in the snapshot back as it was. New files are removed.
#[tauri::command]
pub fn safety_rewind(id: String) -> Result<String, String> {
    let items = read_timeline();
    let record = items
        .iter()
        .find(|item| item.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .cloned()
        .ok_or_else(|| "That step is no longer in the timeline.".to_string())?;
    let restored = restore_record_files(&record)?;
    let label = record.get("label").and_then(Value::as_str).unwrap_or("that step");
    Ok(format!("Rewound {restored} file{} to {label}.", if restored == 1 { "" } else { "s" }))
}

/// "Rewind to Step N": restores every snapshot from the newest step back to
/// step N (steps count from 1, oldest first). The undone steps leave the timeline.
#[tauri::command]
pub fn safety_rewind_to(step: usize) -> Result<String, String> {
    let items = read_timeline();
    let total = items.len();
    if step == 0 || step > total {
        return Err(format!("Step {step} is not in the timeline (1 to {total})."));
    }
    // Items are newest-first. Records newer than Step N are undone from newest
    // to oldest, so the files end in the state right after Step N; Step N stays.
    let keep = total - step;
    if keep == 0 {
        return Ok(format!("Step {step} is already the latest step. Nothing to undo."));
    }
    let mut restored = 0usize;
    for record in items.iter().take(keep) {
        restored += restore_record_files(record).unwrap_or(0);
    }
    let remaining = items.into_iter().skip(keep).collect::<Vec<_>>();
    write_timeline(&remaining)?;
    Ok(format!(
        "Rewound {restored} file{} to after Step {step}. {keep} newer step{} removed from the timeline.",
        if restored == 1 { "" } else { "s" },
        if keep == 1 { "" } else { "s" }
    ))
}

/// Returns a saved screenshot as a data URL for the timeline replay viewer.
#[tauri::command]
pub fn safety_shot_data(path: String) -> Result<String, String> {
    let clean = path.trim();
    if clean.is_empty() {
        return Err("No screenshot is stored for this step.".to_string());
    }
    let target = expand_home(clean);
    let bytes = fs::read(&target).map_err(|error| format!("Read screenshot: {error}"))?;
    if bytes.len() > 12 * 1024 * 1024 {
        return Err("That screenshot is too large to preview.".to_string());
    }
    let ext = target
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let mime = if ext == "jpg" || ext == "jpeg" { "image/jpeg" } else { "image/png" };
    Ok(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/* ---------------------------------------------------- Clean-room PII mask */

fn placeholder_for(kind: &str, index: usize) -> String {
    format!("[{KIND_UPPER}{index}]", KIND_UPPER = kind.to_uppercase())
}

fn is_secret_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'+' | b'/' | b'=')
}

fn scrub_secret_prefix(text: &str, prefix: &str) -> (String, Vec<(String, String)>) {
    let mut out = String::with_capacity(text.len());
    let mut values = Vec::new();
    let bytes = text.as_bytes();
    let mut index = 0usize;
    while index < bytes.len() {
        if text[index..].starts_with(prefix) {
            let start = index;
            let mut end = index + prefix.len();
            while end < bytes.len() && is_secret_char(bytes[end]) && end - start < 160 {
                end += 1;
            }
            let token = &text[start..end];
            if token.len() > prefix.len() + 4 {
                let placeholder = format!("[SECRET_{}]", values.len() + 1);
                values.push((placeholder.clone(), token.to_string()));
                out.push_str(&placeholder);
                index = end;
                continue;
            }
        }
        let ch = text[index..].chars().next().unwrap_or(' ');
        out.push(ch);
        index += ch.len_utf8();
    }
    (out, values)
}

fn scrub_digits(text: &str, min_digits: usize, max_digits: usize, kind: &str) -> (String, Vec<(String, String)>) {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut values = Vec::new();
    let mut index = 0usize;
    while index < chars.len() {
        let ch = chars[index];
        let starts_group = ch.is_ascii_digit() && (index == 0 || !chars[index - 1].is_ascii_digit());
        if starts_group {
            let mut end = index;
            let mut digits = 0usize;
            let mut last_valid = index;
            while end < chars.len() {
                let c = chars[end];
                if c.is_ascii_digit() {
                    digits += 1;
                    if digits > max_digits {
                        break;
                    }
                    last_valid = end + 1;
                    end += 1;
                } else if matches!(c, ' ' | '-' | '.' | '(' | ')') && end + 1 < chars.len() && chars[end + 1].is_ascii_digit() {
                    end += 1;
                } else {
                    break;
                }
            }
            if digits >= min_digits {
                let token: String = chars[index..last_valid].iter().collect();
                let placeholder = placeholder_for(kind, values.len() + 1);
                values.push((placeholder.clone(), token));
                out.push_str(&placeholder);
                index = last_valid;
                continue;
            }
        }
        out.push(ch);
        index += 1;
    }
    (out, values)
}

fn scrub_emails(text: &str) -> (String, Vec<(String, String)>) {
    let mut out = String::new();
    let mut values = Vec::new();
    for token in text.split_inclusive(char::is_whitespace) {
        let clean = token.trim_end();
        let tail = &token[clean.len()..];
        let candidate = clean.trim_matches(|c: char| ".,;:()<>\"'".contains(c));
        let email = candidate.contains('@')
            && candidate.split('@').count() == 2
            && candidate.split('@').all(|part| !part.is_empty())
            && candidate.contains('.');
        if email {
            let placeholder = placeholder_for("email", values.len() + 1);
            values.push((placeholder.clone(), candidate.to_string()));
            out.push_str(&clean.replacen(candidate, &placeholder, 1));
        } else {
            out.push_str(clean);
        }
        out.push_str(tail);
    }
    (out, values)
}

fn scrub_private_keys(text: &str) -> (String, Vec<(String, String)>) {
    let mut out = String::with_capacity(text.len());
    let mut values = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("-----BEGIN ") {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let end = after.find("-----END ").and_then(|marker| {
            after[marker + 9..]
                .find("-----")
                .map(|close| marker + 9 + close + 5)
        });
        let placeholder = placeholder_for("private_key", values.len() + 1);
        match end {
            Some(end) => {
                values.push((placeholder.clone(), after[..end].to_string()));
                out.push_str(&placeholder);
                rest = &after[end..];
            }
            None => {
                values.push((placeholder.clone(), after.to_string()));
                out.push_str(&placeholder);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    (out, values)
}

fn scrub_ipv4(text: &str) -> (String, Vec<(String, String)>) {
    let mut out = String::with_capacity(text.len());
    let mut values = Vec::new();
    for token in text.split_inclusive(char::is_whitespace) {
        let clean = token.trim_end();
        let tail = &token[clean.len()..];
        let candidate = clean.trim_matches(|c: char| ".,;:()<>\"'".contains(c));
        let parts: Vec<&str> = candidate.split('.').collect();
        let ip = parts.len() == 4
            && parts.iter().all(|part| {
                !part.is_empty()
                    && part.len() <= 3
                    && part.chars().all(|c| c.is_ascii_digit())
                    && part.parse::<u16>().map(|n| n <= 255).unwrap_or(false)
            });
        if ip && candidate != "127.0.0.1" && candidate != "0.0.0.0" {
            let placeholder = placeholder_for("ip", values.len() + 1);
            values.push((placeholder.clone(), candidate.to_string()));
            out.push_str(&clean.replacen(candidate, &placeholder, 1));
        } else {
            out.push_str(clean);
        }
        out.push_str(tail);
    }
    (out, values)
}

fn scrub_user_paths(text: &str) -> (String, Vec<(String, String)>) {
    let mut out = String::with_capacity(text.len());
    let mut values: Vec<(String, String)> = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("/Users/") {
        out.push_str(&rest[..start + 7]);
        let after = &rest[start + 7..];
        if let Some(slash) = after.find('/') {
            let user = &after[..slash];
            if !user.is_empty() && !user.contains('[') {
                if let Some((placeholder, _)) = values.iter().find(|(_, original)| original == user) {
                    out.push_str(placeholder);
                } else {
                    let placeholder = placeholder_for("user", values.len() + 1);
                    values.push((placeholder.clone(), user.to_string()));
                    out.push_str(&placeholder);
                }
                rest = &after[slash..];
                continue;
            }
        }
        rest = after;
    }
    out.push_str(rest);
    (out, values)
}

fn scrub_names(text: &str) -> (String, Vec<(String, String)>) {
    let markers = ["my name is ", "name: ", "contact ", "signed, ", "signed by "];
    let mut out = text.to_string();
    let mut values: Vec<(String, String)> = Vec::new();
    let mut search_from = 0usize;
    while search_from < out.len() {
        let lower = out[search_from..].to_lowercase();
        let found = markers.iter().filter_map(|marker| lower.find(marker).map(|at| (at, marker.len()))).min_by_key(|(at, _)| *at);
        let Some((offset, marker_len)) = found else { break };
        let start = search_from + offset + marker_len;
        let tail = &out[start..];
        let leading = tail.len() - tail.trim_start().len();
        let name_start = start + leading;
        let mut words = 0usize;
        let mut name_end = name_start;
        let mut cursor = name_start;
        for word in out[name_start..].split_inclusive(char::is_whitespace).take(4) {
            let clean = word.trim();
            let is_name = clean.chars().next().map(|c| c.is_uppercase()).unwrap_or(false)
                && clean.chars().all(|c| c.is_alphabetic() || c == '-' || c == '\'' || c == '.')
                && clean.len() >= 2;
            if !is_name {
                break;
            }
            words += 1;
            cursor += word.len();
            name_end = cursor;
            if words >= 3 {
                break;
            }
        }
        if words >= 2 {
            let original = out[name_start..name_end].trim_end().to_string();
            let placeholder = placeholder_for("name", values.len() + 1);
            values.push((placeholder.clone(), original.clone()));
            let replaced = format!("{}{}", &out[..name_start], placeholder);
            out = format!("{}{}", replaced, &out[name_start + original.len()..]);
            search_from = name_start + placeholder.len();
        } else {
            search_from = name_start + 1;
        }
    }
    (out, values)
}

/// True for a value that is already one of our placeholders, such as [SECRET_1].
fn is_placeholder_token(value: &str) -> bool {
    let clean = value.trim();
    clean.len() > 2
        && clean.starts_with('[')
        && clean.ends_with(']')
        && clean[1..clean.len() - 1]
            .chars()
            .all(|ch| ch.is_ascii_uppercase() || ch.is_ascii_digit() || ch == '_')
}

/// Masks API keys, private keys, JWTs, emails, phone numbers, card numbers,
/// IP addresses, home-folder names, personal names and password values before
/// a prompt goes to a cloud model. Returns the mapping so the answer can be
/// restored on this computer.
#[tauri::command]
pub fn safety_scrub_text(text: String) -> Value {
    let mut out = text;
    let mut map: Vec<Value> = Vec::new();
    let prefixes = [
        "sk-ant-", "sk-", "ghp_", "gho_", "github_pat_", "AKIA", "xoxb-", "xoxp-", "AIza", "Bearer ", "eyJ",
    ];
    let (next, values) = scrub_private_keys(&out);
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "private_key" }));
    }
    for prefix in prefixes {
        let (next, values) = scrub_secret_prefix(&out, prefix);
        out = next;
        for (placeholder, original) in values {
            map.push(json!({ "placeholder": placeholder, "original": original, "kind": "secret" }));
        }
    }
    let (next, values) = scrub_emails(&out);
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "email" }));
    }
    let (next, values) = scrub_digits(&out, 13, 19, "card");
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "card" }));
    }
    let (next, values) = scrub_digits(&out, 10, 11, "phone");
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "phone" }));
    }
    let (next, values) = scrub_ipv4(&out);
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "ip" }));
    }
    let (next, values) = scrub_user_paths(&out);
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "user" }));
    }
    let (next, values) = scrub_names(&out);
    out = next;
    for (placeholder, original) in values {
        map.push(json!({ "placeholder": placeholder, "original": original, "kind": "name" }));
    }
    // "password: hunter2" and similar labels.
    let mut masked = String::with_capacity(out.len());
    for line in out.split_inclusive('\n') {
        let lower = line.to_lowercase();
        if let Some(marker) = ["password:", "password=", "passwd:", "passwd=", "secret:", "secret=", "api_key=", "api-key=", "apikey=", "token="]
            .iter()
            .find_map(|needle| lower.find(needle).map(|at| (at, needle.len())))
        {
            let (at, len) = marker;
            let split = at + len;
            let rest = &line[split..];
            let value: String = rest.trim_start().to_string();
            if !value.trim().is_empty() && !is_placeholder_token(value.trim()) {
                let placeholder = placeholder_for("password", map.len() + 1);
                map.push(json!({ "placeholder": placeholder, "original": value.trim_end().to_string(), "kind": "password" }));
                masked.push_str(&line[..split]);
                masked.push(' ');
                masked.push_str(&placeholder);
                masked.push('\n');
                continue;
            }
        }
        masked.push_str(line);
    }
    json!({ "text": masked, "map": map })
}

/// Puts the real values back into a local answer.
#[tauri::command]
pub fn safety_restore_text(text: String, map: Value) -> String {
    let mut out = text;
    if let Some(items) = map.as_array() {
        for item in items {
            let placeholder = item.get("placeholder").and_then(Value::as_str).unwrap_or("");
            let original = item.get("original").and_then(Value::as_str).unwrap_or("");
            if !placeholder.is_empty() && !original.is_empty() && !is_placeholder_token(original) {
                out = out.replace(placeholder, original);
            }
        }
    }
    out
}

/* ----------------------------------------------------- App-to-MCP bridge */

fn run_osascript(script: &str) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/usr/bin/osascript")
            .arg("-e")
            .arg(script)
            .output()
            .map_err(|error| format!("osascript: {error}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = script;
        Err("The App-to-MCP bridge needs macOS.".to_string())
    }
}

/// Lists the front app, its visible accessibility controls, the user's
/// Shortcuts and the app's AppleScript commands as zero-config tools.
#[tauri::command]
pub fn app_bridge_tools() -> Value {
    #[cfg(target_os = "macos")]
    {
        let app = run_osascript(
            r#"tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set appName to name of frontApp
  set bundleId to bundle identifier of frontApp
  set windowTitle to ""
  try
    set windowTitle to name of front window of frontApp
  end try
  return appName & linefeed & bundleId & linefeed & windowTitle
end tell"#,
        )
        .unwrap_or_default();
        let mut parts = app.split('\n');
        let app_name = parts.next().unwrap_or("").trim().to_string();
        let bundle = parts.next().unwrap_or("").trim().to_string();
        let window = parts.next().unwrap_or("").trim().to_string();

        let controls_raw = run_osascript(
            r#"tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set rows to {}
  try
    tell front window of frontApp
      set elements to entire contents
      repeat with element in elements
        try
          set roleText to role of element as string
          set titleText to ""
          try
            set titleText to description of element as string
          end try
          if titleText is "" then
            try
              set titleText to title of element as string
            end try
          end if
          if titleText is "" then
            try
              set titleText to value of element as string
            end try
          end if
          if titleText is not "" then
            set end of rows to roleText & " | " & titleText
          end if
        end try
        if (count of rows) > 40 then exit repeat
      end repeat
    end tell
  end try
  set AppleScript's text item delimiters to linefeed
  return rows as string
end tell"#,
        )
        .unwrap_or_default();
        let mut controls: Vec<Value> = Vec::new();
        for line in controls_raw.lines().take(40) {
            let mut split = line.splitn(2, '|');
            let role = split.next().unwrap_or("").trim();
            let title = split.next().unwrap_or("").trim();
            if !title.is_empty() {
                controls.push(json!({ "role": role, "title": title }));
            }
        }
        let shortcuts_raw = run_osascript(
            r#"try
  tell application "Shortcuts Events" to return name of every shortcut
on error
  return ""
end try"#,
        )
        .unwrap_or_default();
        let shortcuts: Vec<String> = shortcuts_raw
            .lines()
            .flat_map(|line| line.split(", "))
            .map(|name| name.trim().to_string())
            .filter(|name| !name.is_empty())
            .collect();
        let dictionary = run_osascript(
            r#"try
  set frontApp to name of first application process whose frontmost is true
  return frontApp
on error
  return ""
end try"#,
        )
        .unwrap_or_default();
        return json!({
            "ok": true,
            "platform": "macos",
            "app": app_name,
            "bundleId": bundle,
            "window": window,
            "accessibility": controls,
            "shortcuts": shortcuts,
            "appleScriptApp": dictionary,
            "tools": [
                { "name": "see", "description": "Read an app window's accessibility tree with element refs." },
                { "name": "click", "description": "Click by ref (AXPress first), title, or screen x/y." },
                { "name": "type", "description": "Type text, or set a field's value by ref." },
                { "name": "set_value", "description": "Set a control's value through accessibility." },
                { "name": "press", "description": "Press a key with optional modifiers." },
                { "name": "action", "description": "Run an accessibility action on a ref." },
                { "name": "window", "description": "Bring an app window to the front." },
                { "name": "ax_tree", "description": "Read the visible controls of the front window." },
                { "name": "ax_press", "description": "Press a control by its title." },
                { "name": "shortcut_run", "description": "Run one of the user's Shortcuts." },
                { "name": "applescript", "description": "Run an AppleScript command in the front app." }
            ]
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        windows_bridge::tools()
    }
}

/// Windows UI Automation entry point for the app bridge (the cua-style
/// equivalent of the macOS accessibility calls). Reads and acts on the
/// foreground window through PowerShell's UIAutomationClient.
#[tauri::command]
pub fn app_bridge_windows(
    action: String,
    name: Option<String>,
    window: Option<String>,
    text: Option<String>,
    key: Option<String>,
) -> Result<String, String> {
    windows_bridge::act(
        &action,
        &name.unwrap_or_default(),
        &window.unwrap_or_default(),
        &text.unwrap_or_default(),
        &key.unwrap_or_default(),
    )
}

#[cfg(target_os = "windows")]
mod windows_bridge {
    use serde_json::{json, Value};
    use std::process::Command;

    fn powershell(script: &str) -> Result<String, String> {
        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .map_err(|error| format!("PowerShell failed: {error}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if output.status.success() {
            Ok(stdout)
        } else if stderr.is_empty() {
            Err(stdout)
        } else {
            Err(stderr)
        }
    }

    const SEE: &str = r#"Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; $focused=[System.Windows.Automation.AutomationElement]::FocusedElement; $active=$focused.Current.Name; $win=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($focused); if($win -eq $null){$win=[System.Windows.Automation.AutomationElement]::RootElement}; $items=$win.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition); $i=0; Write-Output ('app=' + $active); foreach($el in $items){ if($i -ge 70){break}; $c=$el.Current; if($c.IsOffscreen -or (-not $c.Name -and -not $c.AutomationId)){continue}; $type=$c.ControlType.ProgrammaticName.Replace('ControlType.',''); $rect=$c.BoundingRectangle; Write-Output ('w' + $i + ' [' + $type + '] ' + $c.Name + ' | id=' + $c.AutomationId + ' | ' + [int]$rect.X + ',' + [int]$rect.Y + ',' + [int]$rect.Width + ',' + [int]$rect.Height); $i++ }"#;

    pub fn tools() -> Value {
        match powershell(SEE) {
            Ok(out) => {
                let mut rows: Vec<Value> = Vec::new();
                for line in out.lines().skip(1).take(30) {
                    let text = line.trim();
                    if let Some(rest) = text.split_once(']') {
                        rows.push(json!({ "role": rest.0.trim_start_matches('['), "title": rest.1.trim() }));
                    }
                }
                json!({
                    "ok": true,
                    "platform": "windows",
                    "app": out.lines().next().unwrap_or("").trim_start_matches("app=").to_string(),
                    "accessibility": rows,
                    "shortcuts": [],
                    "tools": [
                        { "name": "see", "description": "Read controls in the foreground window (Windows UI Automation)." },
                        { "name": "click", "description": "Invoke a control by name or click its centre." },
                        { "name": "type", "description": "Type text into the focused control." },
                        { "name": "press", "description": "Press a key with optional modifiers." },
                        { "name": "window", "description": "Bring an app window to the front." }
                    ]
                })
            }
            Err(error) => json!({ "ok": false, "error": error, "tools": [] }),
        }
    }

    pub fn act(action: &str, name: &str, _window: &str, text: &str, key: &str) -> Result<String, String> {
        let quote = |value: &str| value.replace('\'', "''");
        match action {
            "see" => powershell(SEE),
            "focus" | "window" => {
                let script = format!(
                    "$ws = New-Object -ComObject WScript.Shell; if($ws.AppActivate('{}')){{ 'Focused ' + '{}' }} else {{ 'App not found: ' + '{}' }}",
                    quote(name), quote(name), quote(name)
                );
                powershell(&script)
            }
            "click" => {
                let script = format!(
                    r#"Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; $focused=[System.Windows.Automation.AutomationElement]::FocusedElement; $win=[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($focused); if($win -eq $null){{$win=[System.Windows.Automation.AutomationElement]::RootElement}}; $cond=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,'{name}'); $el=$win.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$cond); if($el -eq $null){{ 'Control not found: {name}' }} else {{ $p=$el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern); if($p -ne $null){{ $p.Invoke(); 'Receipt: confirmed. Invoked {name}.' }} else {{ $c=$el.GetClickablePoint(); Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point([int]$c.X,[int]$c.Y); 'Receipt: sent. Clicked centre of {name}.' }} }}"#,
                    name = quote(name)
                );
                powershell(&script)
            }
            "type" => {
                let script = format!(
                    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{}'); 'Receipt: sent. Typed text.'",
                    quote(text)
                );
                powershell(&script)
            }
            "press" | "key" => {
                let script = format!(
                    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{}'); 'Receipt: sent. Pressed {}.'",
                    quote(key), quote(key)
                );
                powershell(&script)
            }
            _ => Err(format!("Unknown Windows bridge action: {action}")),
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod windows_bridge {
    use serde_json::Value;

    pub fn tools() -> Value {
        serde_json::json!({ "ok": false, "platform": "unsupported", "error": "The App-to-MCP bridge needs the macOS or Windows desktop app.", "tools": [] })
    }

    pub fn act(_action: &str, _name: &str, _window: &str, _text: &str, _key: &str) -> Result<String, String> {
        Err("Windows UI Automation is only available in the Windows build.".to_string())
    }
}

/// Runs a Shortcut by name through the App-to-MCP bridge.
#[tauri::command]
pub fn app_bridge_run_shortcut(name: String) -> Result<String, String> {
    let clean = name.replace('"', "");
    let script = format!("tell application \"Shortcuts\" to run shortcut \"{clean}\"");
    run_osascript(&script)
}

/// Runs AppleScript for the front app through the App-to-MCP bridge.
#[tauri::command]
pub fn app_bridge_run_applescript(source: String) -> Result<String, String> {
    run_osascript(&source)
}

/// Presses a button, checkbox or menu item in the front app by its visible
/// title or description. This is the zero-config "click that control" tool.
#[tauri::command]
pub fn app_bridge_press(title: String) -> Result<String, String> {
    let clean = title
        .trim()
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    if clean.is_empty() {
        return Err("Give the title of the control to press.".to_string());
    }
    let script = format!(
        r#"set needle to "{clean}"
tell application "System Events"
  tell (first application process whose frontmost is true)
    try
      set elems to entire contents of front window
      repeat with el in elems
        try
          set roleText to role of el as text
          if roleText is "AXButton" or roleText is "AXCheckBox" or roleText is "AXRadioButton" or roleText is "AXPopUpButton" or roleText is "AXMenuItem" or roleText is "AXTextField" then
            set labelText to ""
            try
              set labelText to title of el as text
            end try
            if labelText is "" then
              try
                set labelText to description of el as text
              end try
            end if
            if labelText contains needle then
              click el
              return "Pressed " & labelText
            end if
          end if
        end try
      end repeat
      return "No control in this window matches " & needle
    on error errMsg
      return "Could not press " & needle & ": " & errMsg
    end try
  end tell
end tell"#
    );
    run_osascript(&script)
}

/* ---------------------------------------------------- Show Me Once tape */

#[cfg(target_os = "macos")]
mod tape {
    use super::*;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};

    type CGEventRef = *mut c_void;
    type CGEventTapProxy = *mut c_void;
    type CFMachPortRef = *mut c_void;
    type CFRunLoopSourceRef = *mut c_void;
    type CFRunLoopRef = *mut c_void;
    type CFStringRef = *const c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventTapCreate(
            tap: u32,
            place: u32,
            options: u32,
            events_of_interest: u64,
            callback: extern "C" fn(CGEventTapProxy, u32, CGEventRef, *mut c_void) -> CGEventRef,
            user_info: *mut c_void,
        ) -> CFMachPortRef;
        fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
        fn CGEventKeyboardGetUnicodeString(
            event: CGEventRef,
            max_len: u64,
            actual_len: *mut u64,
            buffer: *mut u16,
        );
        fn CGEventGetFlags(event: CGEventRef) -> u64;
        fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
        fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFMachPortInvalidate(port: CFMachPortRef);
        fn CFRelease(value: *const c_void);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFMachPortCreateRunLoopSource(
            allocator: *const c_void,
            port: CFMachPortRef,
            order: i64,
        ) -> CFRunLoopSourceRef;
        fn CFRunLoopGetCurrent() -> CFRunLoopRef;
        fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRemoveSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRun();
        fn CFRunLoopStop(rl: CFRunLoopRef);
        static kCFRunLoopCommonModes: CFStringRef;
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn IsSecureEventInputEnabled() -> bool;
    }

    static ACTIVE: AtomicBool = AtomicBool::new(false);
    static STEPS: OnceLock<Mutex<Vec<Value>>> = OnceLock::new();
    static RUNLOOP: std::sync::atomic::AtomicPtr<c_void> =
        std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());
    /// The live event tap, kept so stop() can switch it off and throw it away.
    /// A tap left installed after recording makes every later keypress and
    /// click wait on a thread that no longer answers, which feels like a
    /// broken or very slow keyboard in every app.
    static TAP_PORT: std::sync::atomic::AtomicPtr<c_void> =
        std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());

    const EVENT_LEFT_DOWN: u32 = 1;
    const EVENT_LEFT_UP: u32 = 2;
    const EVENT_RIGHT_DOWN: u32 = 3;
    const EVENT_RIGHT_UP: u32 = 4;
    const EVENT_LEFT_DRAG: u32 = 6;
    const EVENT_KEY_DOWN: u32 = 10;

    struct DragState {
        start: CGPoint,
        last: CGPoint,
        moved: bool,
    }

    static DRAG: OnceLock<Mutex<Option<DragState>>> = OnceLock::new();

    fn steps() -> &'static Mutex<Vec<Value>> {
        STEPS.get_or_init(|| Mutex::new(Vec::new()))
    }

    fn push_step(step: Value) {
        if let Ok(mut list) = steps().lock() {
            if list.len() < 500 {
                list.push(step);
            }
        }
    }

    fn modifier_name(flags: u64) -> String {
        let mut parts: Vec<&str> = Vec::new();
        if flags & (1 << 20) != 0 {
            parts.push("cmd");
        }
        if flags & (1 << 19) != 0 {
            parts.push("option");
        }
        if flags & (1 << 18) != 0 {
            parts.push("ctrl");
        }
        if flags & (1 << 17) != 0 {
            parts.push("shift");
        }
        parts.join("+")
    }

    fn special_key(byte: u16) -> Option<&'static str> {
        match byte {
            36 => Some("Return"),
            48 => Some("Tab"),
            51 => Some("Delete"),
            53 => Some("Escape"),
            123 => Some("Left"),
            124 => Some("Right"),
            125 => Some("Down"),
            126 => Some("Up"),
            _ => None,
        }
    }

    extern "C" fn on_event(
        _proxy: CGEventTapProxy,
        kind: u32,
        event: CGEventRef,
        _user: *mut c_void,
    ) -> CGEventRef {
        // macOS tells the tap when it disabled it (timeout or user input).
        // Turn it back on while a recording is running; otherwise ignore it.
        if kind == 0xFFFF_FFFE || kind == 0xFFFF_FFFF {
            if ACTIVE.load(Ordering::SeqCst) {
                let port = TAP_PORT.load(Ordering::SeqCst);
                if !port.is_null() {
                    unsafe { CGEventTapEnable(port as CFMachPortRef, true) };
                }
            }
            return event;
        }
        if !ACTIVE.load(Ordering::SeqCst) || event.is_null() {
            return event;
        }
        let point = unsafe { CGEventGetLocation(event) };
        match kind {
            EVENT_LEFT_DOWN | EVENT_RIGHT_DOWN => {
                let state = DragState {
                    start: point,
                    last: point,
                    moved: false,
                };
                if let Ok(mut slot) = DRAG.get_or_init(|| Mutex::new(None)).lock() {
                    *slot = Some(state);
                }
            }
            EVENT_LEFT_DRAG => {
                if let Ok(mut slot) = DRAG.get_or_init(|| Mutex::new(None)).lock() {
                    if let Some(state) = slot.as_mut() {
                        state.last = point;
                        if (point.x - state.start.x).abs() > 6.0 || (point.y - state.start.y).abs() > 6.0 {
                            state.moved = true;
                        }
                    }
                }
            }
            EVENT_LEFT_UP | EVENT_RIGHT_UP => {
                let finished = DRAG.get_or_init(|| Mutex::new(None)).lock().ok().and_then(|mut slot| slot.take());
                if let Some(state) = finished {
                    if state.moved {
                        push_step(json!({
                            "kind": "drag",
                            "target": format!("from {},{} to {},{}", state.start.x.round(), state.start.y.round(), state.last.x.round(), state.last.y.round()),
                            "value": "",
                            "at": now_ms()
                        }));
                    } else {
                        let button = if kind == EVENT_RIGHT_UP { "right-click" } else { "click" };
                        push_step(json!({
                            "kind": button,
                            "target": format!("screen point {},{} (front app)", state.start.x.round(), state.start.y.round()),
                            "value": "",
                            "at": now_ms()
                        }));
                    }
                }
            }
            EVENT_KEY_DOWN => {
                let secure = unsafe { IsSecureEventInputEnabled() };
                let flags = unsafe { CGEventGetFlags(event) };
                let mods = modifier_name(flags);
                let mut buffer = [0u16; 8];
                let mut len: u64 = 0;
                unsafe {
                    CGEventKeyboardGetUnicodeString(event, 8, &mut len, buffer.as_mut_ptr());
                }
                let text: String = buffer[..(len as usize).min(8)]
                    .iter()
                    .filter_map(|unit| char::from_u32(*unit as u32))
                    .filter(|ch| !ch.is_control())
                    .collect();
                if secure {
                    if !mods.is_empty() || text.is_empty() {
                        return event;
                    }
                }
                if !mods.is_empty() && !text.is_empty() {
                    push_step(json!({
                        "kind": "key",
                        "target": "front app",
                        "value": format!("{}+{}", mods, text),
                        "at": now_ms()
                    }));
                } else if let Some(key) = special_key(unsafe { CGEventGetIntegerValueField(event, 9) as u16 }) {
                    push_step(json!({
                        "kind": "key",
                        "target": "front app",
                        "value": key,
                        "at": now_ms()
                    }));
                } else if !text.is_empty() && text.chars().all(|ch| !ch.is_control()) {
                    if secure || (mods.is_empty() && text == "•") {
                        push_step(json!({
                            "kind": "secret",
                            "target": "focused field in front app",
                            "value": "[hidden login or password]",
                            "at": now_ms()
                        }));
                        return event;
                    }
                    let target = "focused field in front app";
                    if let Ok(mut list) = steps().lock() {
                        let merge = list.last_mut().map(|last| {
                            let same_kind = last.get("kind").and_then(Value::as_str) == Some("type");
                            let same_target = last.get("target").and_then(Value::as_str) == Some(target);
                            let recent = last.get("at").and_then(Value::as_u64).unwrap_or(0) + 1500 > now_ms();
                            if same_kind && same_target && recent {
                                if let Some(value) = last.get_mut("value") {
                                    let mut next = value.as_str().unwrap_or("").to_string();
                                    next.push_str(&text);
                                    *value = Value::String(next);
                                }
                                if let Some(at) = last.get_mut("at") {
                                    *at = json!(now_ms());
                                }
                                true
                            } else {
                                false
                            }
                        }).unwrap_or(false);
                        if !merge && list.len() < 500 {
                            list.push(json!({
                                "kind": "type",
                                "target": target,
                                "value": text,
                                "at": now_ms()
                            }));
                        }
                    }
                }
                return event;
            }
            _ => {}
        }
        event
    }

    pub fn start() -> Result<(), String> {
        stop();
        ACTIVE.store(false, Ordering::SeqCst);
        if let Ok(mut list) = steps().lock() {
            list.clear();
        }
        if let Ok(mut slot) = DRAG.get_or_init(|| Mutex::new(None)).lock() {
            *slot = None;
        }
        let mask: u64 = (1 << EVENT_LEFT_DOWN)
            | (1 << EVENT_LEFT_UP)
            | (1 << EVENT_RIGHT_DOWN)
            | (1 << EVENT_RIGHT_UP)
            | (1 << EVENT_LEFT_DRAG)
            | (1 << EVENT_KEY_DOWN);
        // Options 1 = kCGEventTapOptionListenOnly. The system never waits for
        // this tap, so recording cannot slow a keystroke or eat a key in any
        // app, even if the callback is busy.
        let port = unsafe { CGEventTapCreate(1, 0, 1, mask, on_event, std::ptr::null_mut()) };
        if port.is_null() {
            return Err("The recorder needs Accessibility permission. Turn on Lantas in System Settings > Privacy & Security > Accessibility.".to_string());
        }
        TAP_PORT.store(port, Ordering::SeqCst);
        ACTIVE.store(true, Ordering::SeqCst);
        // Raw CFMachPortRef pointers are not Send; pass the address and cast back
        // on the run-loop thread.
        let port_addr = port as usize;
        std::thread::spawn(move || unsafe {
            let port = port_addr as CFMachPortRef;
            let source = CFMachPortCreateRunLoopSource(std::ptr::null(), port, 0);
            if source.is_null() {
                ACTIVE.store(false, Ordering::SeqCst);
                return;
            }
            let rl = CFRunLoopGetCurrent();
            RUNLOOP.store(rl, Ordering::SeqCst);
            CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
            if ACTIVE.load(Ordering::SeqCst) {
                CFRunLoopRun();
            }
            RUNLOOP.compare_exchange(rl, std::ptr::null_mut(), Ordering::SeqCst, Ordering::SeqCst).ok();
            CFRunLoopRemoveSource(rl, source, kCFRunLoopCommonModes);
            CFRelease(source as *const c_void);
        });
        Ok(())
    }

    /// Stops the run loop, disables the tap and invalidates its port, so no
    /// part of the system ever routes input through this process again.
    pub fn stop() {
        ACTIVE.store(false, Ordering::SeqCst);
        let port = TAP_PORT.swap(std::ptr::null_mut(), Ordering::SeqCst);
        if !port.is_null() {
            unsafe {
                CGEventTapEnable(port as CFMachPortRef, false);
                CFMachPortInvalidate(port as CFMachPortRef);
                CFRelease(port as *const c_void);
            }
        }
        let rl = RUNLOOP.swap(std::ptr::null_mut(), Ordering::SeqCst);
        if !rl.is_null() {
            unsafe { CFRunLoopStop(rl) };
        }
    }

    pub fn take() -> Vec<Value> {
        steps()
            .lock()
            .map(|mut list| std::mem::take(&mut *list))
            .unwrap_or_default()
    }

    pub fn note(step: Value) {
        if ACTIVE.load(Ordering::SeqCst) {
            push_step(step);
        }
    }
}

#[tauri::command]
pub fn workflow_record_start() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        tape::start()?;
        Ok(json!({ "ok": true }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("The system recorder needs macOS. Use the page recorder instead.".to_string())
    }
}

#[tauri::command]
pub fn workflow_record_stop() -> Value {
    #[cfg(target_os = "macos")]
    {
        tape::stop();
        let steps = tape::take();
        return json!({ "ok": true, "steps": steps });
    }
    #[cfg(not(target_os = "macos"))]
    {
        json!({ "ok": true, "steps": [] })
    }
}

/// Adds a file or browser step the assistant ran to an active recording.
#[tauri::command]
pub fn workflow_record_note(kind: String, target: String, value: Option<String>) -> Value {
    #[cfg(target_os = "macos")]
    {
        tape::note(json!({
            "kind": if kind.trim().is_empty() { "action" } else { kind.trim() },
            "target": target,
            "value": value.unwrap_or_default(),
            "at": now_ms()
        }));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (kind, target, value);
    }
    json!({ "ok": true })
}

/* ---------------------------------------------------- Wake-on-change watch */

static WAKE_STOP: AtomicBool = AtomicBool::new(true);
static WAKE_RUNNING: AtomicBool = AtomicBool::new(false);
static WAKE_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn simple_hash(bytes: &[u8]) -> u64 {
    let mut hash = 1469598103934665603u64;
    for byte in bytes {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(1099511628211);
    }
    hash
}

/// Watches a screen rectangle and emits `lantas:wake-change` when its pixels
/// change. It uses macOS `screencapture` so no screen-recording of the whole
/// display is kept on disk; each frame is a small temporary PNG.
#[tauri::command]
pub fn wake_region_start(
    app: tauri::AppHandle,
    region: Vec<f64>,
    interval_ms: Option<u64>,
    diff_threshold: Option<f64>,
) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Emitter;
        if region.len() != 4 {
            return Err("Draw a rectangle first: [x, y, width, height].".to_string());
        }
        let x = region[0].round() as i64;
        let y = region[1].round() as i64;
        let w = (region[2].round() as i64).max(4);
        let h = (region[3].round() as i64).max(4);
        WAKE_STOP.store(true, Ordering::SeqCst);
        let mut waited = 0u64;
        while WAKE_RUNNING.load(Ordering::SeqCst) && waited < 2500 {
            std::thread::sleep(Duration::from_millis(60));
            waited += 60;
        }
        let generation = WAKE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        WAKE_RUNNING.store(true, Ordering::SeqCst);
        WAKE_STOP.store(false, Ordering::SeqCst);
        let interval = interval_ms.unwrap_or(800).clamp(250, 10_000);
        let threshold = diff_threshold.unwrap_or(0.01).clamp(0.0001, 1.0);
        let app_for_thread = app.clone();
        let region_arg = format!("{x},{y},{w},{h}");
        std::thread::spawn(move || {
            let tmp = std::env::temp_dir().join(format!("lantas-wake-{}.png", now_ms()));
            let tmp_arg = tmp.to_string_lossy().to_string();
            let bmp = tmp.with_extension("bmp");
            let bmp_arg = bmp.to_string_lossy().to_string();
            let mut previous: Vec<u8> = Vec::new();
            loop {
                if WAKE_STOP.load(Ordering::SeqCst) || WAKE_GEN.load(Ordering::SeqCst) != generation {
                    break;
                }
                let status = std::process::Command::new("/usr/sbin/screencapture")
                    .arg("-x")
                    .arg("-R")
                    .arg(&region_arg)
                    .arg(&tmp_arg)
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
                if status.map(|code| code.success()).unwrap_or(false) && tmp.is_file() {
                    // Convert the crop to raw BMP pixels so the check compares
                    // real pixels, not PNG compression noise.
                    let converted = std::process::Command::new("/usr/bin/sips")
                        .args(["-s", "format", "bmp"])
                        .arg(&tmp_arg)
                        .arg("--out")
                        .arg(&bmp_arg)
                        .stdin(std::process::Stdio::null())
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .status();
                    let raw = if converted.map(|code| code.success()).unwrap_or(false) {
                        fs::read(&bmp).unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    let sample: Vec<u8> = if raw.len() > 54 {
                        raw[54..].to_vec()
                    } else {
                        fs::read(&tmp).unwrap_or_default()
                    };
                    if !sample.is_empty() {
                        if !previous.is_empty() {
                            let changed = if previous.len() == sample.len() {
                                let differing = previous
                                    .iter()
                                    .zip(sample.iter())
                                    .filter(|(a, b)| a != b)
                                    .count();
                                differing as f64 / previous.len().max(1) as f64
                            } else {
                                1.0
                            };
                            if changed >= threshold {
                                let shot_folder = safety_dir().ok().map(|dir| dir.join("shots"));
                                let mut shot = String::new();
                                if let Some(folder) = shot_folder {
                                    let _ = fs::create_dir_all(&folder);
                                    let saved = folder.join(format!("wake-{}.png", now_ms()));
                                    if fs::copy(&tmp, &saved).is_ok() {
                                        shot = saved.to_string_lossy().to_string();
                                    }
                                }
                                let _ = app_for_thread.emit(
                                    "lantas:wake-change",
                                    json!({
                                        "region": [x, y, w, h],
                                        "at": now_ms(),
                                        "changed": (changed * 100.0).round() / 100.0,
                                        "screenshot": shot
                                    }),
                                );
                            }
                        }
                        previous = sample;
                    }
                }
                std::thread::sleep(Duration::from_millis(interval));
            }
            let _ = fs::remove_file(&tmp);
            let _ = fs::remove_file(&bmp);
            // Only the current watcher may clear the running flag.
            if WAKE_GEN.load(Ordering::SeqCst) == generation {
                WAKE_RUNNING.store(false, Ordering::SeqCst);
            }
        });
        Ok(json!({ "ok": true, "region": [x, y, w, h], "intervalMs": interval, "threshold": threshold }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, region, interval_ms, diff_threshold);
        Err("Wake-on-change needs macOS screencapture.".to_string())
    }
}

#[tauri::command]
pub fn wake_region_stop() -> Value {
    WAKE_STOP.store(true, Ordering::SeqCst);
    WAKE_GEN.fetch_add(1, Ordering::SeqCst);
    json!({ "ok": true })
}

/* ------------------------------------------------ Wake pulse and drawing */

/// Watches the Lantas Live helper's live.json for a new listening turn and
/// tells the main window to play the wake heartbeat. Ctrl+Option hold and the
/// "Hey Lantas" wake word both end up as a listening phase there, so the
/// animation follows the same trigger the helper uses without a second hotkey.
/// Runs on a quiet 220 ms loop for the life of the app.
pub fn start_live_watch(app: tauri::AppHandle) {
    let _ = std::thread::Builder::new()
        .name("lantas-live-watch".to_string())
        .spawn(move || {
            let mut last_phase = String::new();
            loop {
                std::thread::sleep(Duration::from_millis(220));
                let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
                    continue;
                };
                let path = home.join(".lantas").join("notch").join("live.json");
                let Ok(raw) = fs::read_to_string(&path) else {
                    continue;
                };
                let Ok(value) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                let phase = value
                    .get("phase")
                    .and_then(|item| item.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                let updated = value
                    .get("updatedAt")
                    .and_then(|item| item.as_f64())
                    .unwrap_or(0.0);
                let now = now_ms() as f64 / 1000.0;
                // Only a fresh transition counts. A stale file from a helper
                // that quit must never start the animation.
                if phase == "listening" && last_phase != "listening" && now - updated < 3.0 {
                    use tauri::Emitter;
                    let _ = app.emit("lantas:wake-heartbeat", json!({ "at": now_ms() }));
                }
                last_phase = phase;
            }
        });
}

/// Brings Lantas forward so the user can draw a loop around a target. Called by
/// the global Ctrl+Alt+D shortcut and by the Draw button.
pub fn draw_shortcut_trigger(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit("lantas:draw-around", json!({ "at": now_ms() }));
}
