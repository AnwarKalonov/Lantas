//! Local (stdio) MCP servers.
//!
//! The MCP market lists thousands of servers that run as a local process:
//! `npx -y @scope/server`, `uvx mcp-server-time`, `docker run -i --rm …`.
//! This module starts that command, speaks the MCP stdio transport
//! (newline-delimited JSON-RPC over stdin/stdout), initializes a session and
//! runs one `tools/list` or `tools/call`. The process is killed as soon as the
//! call finishes, so nothing stays running in the background.
//!
//! The panel uses the same Tauri command as the chat tool loop (src/lib/mcp.ts).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const PROTOCOL: &str = "2025-06-18";
const ANSWER_TIMEOUT: Duration = Duration::from_secs(45);
/// How much of the server's stderr is kept for error messages.
const STDERR_LIMIT: usize = 2_000;

enum Line {
    Text(String),
    Closed,
}

fn shell_command(command: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").arg(command);
        cmd
    }
    #[cfg(not(windows))]
    {
        // zsh -lc reads the same PATH and shell setup the user has in Terminal,
        // so npx, uvx and docker resolve the same way they do there.
        let shell = if std::path::Path::new("/bin/zsh").exists() {
            "/bin/zsh"
        } else {
            "/bin/sh"
        };
        let mut cmd = Command::new(shell);
        cmd.arg("-lc").arg(command);
        cmd
    }
}

fn write_message(stdin: &mut impl Write, message: &Value) -> Result<(), String> {
    let line = serde_json::to_string(message).map_err(|error| error.to_string())?;
    stdin
        .write_all(line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|error| format!("Could not write to the MCP server: {error}"))
}

fn stderr_tail(buffer: &Arc<Mutex<String>>) -> String {
    buffer
        .lock()
        .map(|text| text.trim().to_string())
        .unwrap_or_default()
}

/// Waits for the JSON-RPC response that matches `id`. Notifications and log
/// lines on stdout are skipped, because some servers print both.
fn wait_for_id(
    rx: &Receiver<Line>,
    id: u64,
    stderr: &Arc<Mutex<String>>,
    deadline: Instant,
) -> Result<Value, String> {
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(format!(
                "The MCP server did not answer within {} seconds.{}",
                ANSWER_TIMEOUT.as_secs(),
                hint_from_stderr(&stderr_tail(stderr))
            ));
        }
        match rx.recv_timeout(remaining.min(Duration::from_millis(500))) {
            Ok(Line::Text(line)) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let parsed: Value = match serde_json::from_str(trimmed) {
                    Ok(value) => value,
                    Err(_) => continue,
                };
                let message_id = parsed.get("id").and_then(|value| value.as_u64());
                if message_id != Some(id) {
                    continue;
                }
                if let Some(error) = parsed.get("error") {
                    let message = error
                        .get("message")
                        .and_then(|value| value.as_str())
                        .unwrap_or("the server returned an error");
                    return Err(format!("MCP server error: {message}"));
                }
                return Ok(parsed.get("result").cloned().unwrap_or(Value::Null));
            }
            Ok(Line::Closed) => {
                return Err(format!(
                    "The MCP server closed before it answered.{}",
                    hint_from_stderr(&stderr_tail(stderr))
                ));
            }
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => {
                return Err("The MCP server output closed unexpectedly.".to_string());
            }
        }
    }
}

fn hint_from_stderr(stderr: &str) -> String {
    if stderr.is_empty() {
        return String::new();
    }
    let tail: String = stderr
        .chars()
        .rev()
        .take(400)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    format!(" Server said: {}", tail.replace('\n', " "))
}

fn stop_child(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

/// `$NAME` or `${NAME}` in an env value comes from the app's environment,
/// the same way mcp.json files in `.agents/` expect.
fn resolve_env_value(value: &str) -> String {
    let trimmed = value.trim();
    let name = trimmed
        .strip_prefix("${")
        .and_then(|rest| rest.strip_suffix('}'))
        .or_else(|| trimmed.strip_prefix('$'));
    if let Some(name) = name {
        if !name.is_empty() && name.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_') {
            if let Ok(found) = std::env::var(name) {
                return found;
            }
        }
    }
    value.to_string()
}

fn run_stdio(
    command: &str,
    env: &HashMap<String, String>,
    action: &str,
    tool: Option<&str>,
    arguments: Option<&Value>,
) -> Result<Value, String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("This server has no command to run.".to_string());
    }
    if action != "list" && action != "call" {
        return Err(format!("Unsupported MCP action: {action}"));
    }
    if action == "call" && tool.unwrap_or("").trim().is_empty() {
        return Err("No tool name was given.".to_string());
    }

    let mut cmd = shell_command(command);
    for (key, value) in env {
        cmd.env(key, resolve_env_value(value));
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start `{command}`: {error}"))?;

    let mut stdin = match child.stdin.take() {
        Some(stdin) => stdin,
        None => {
            stop_child(&mut child);
            return Err("Could not open the server's input.".to_string());
        }
    };
    let stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            stop_child(&mut child);
            return Err("Could not read the server's output.".to_string());
        }
    };
    let stderr_pipe = child.stderr.take();

    let (tx, rx) = mpsc::channel::<Line>();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            match line {
                Ok(text) => {
                    if tx.send(Line::Text(text)).is_err() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(Line::Closed);
    });

    let stderr = Arc::new(Mutex::new(String::new()));
    if let Some(pipe) = stderr_pipe {
        let buffer = stderr.clone();
        thread::spawn(move || {
            let reader = BufReader::new(pipe);
            for line in reader.lines().map_while(Result::ok) {
                if let Ok(mut text) = buffer.lock() {
                    text.push_str(&line);
                    text.push('\n');
                    if text.len() > STDERR_LIMIT {
                        let cut = text.len() - STDERR_LIMIT;
                        if text.is_char_boundary(cut) {
                            text.drain(..cut);
                        }
                    }
                }
            }
        });
    }

    let outcome = (|| -> Result<Value, String> {
        // 1. initialize
        let init = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL,
                "capabilities": {},
                "clientInfo": { "name": "Lantas", "version": env!("CARGO_PKG_VERSION") }
            }
        });
        write_message(&mut stdin, &init)?;
        let _ = wait_for_id(&rx, 1, &stderr, Instant::now() + ANSWER_TIMEOUT)?;

        // 2. notifications/initialized (no answer expected)
        write_message(
            &mut stdin,
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized", "params": {} }),
        )?;

        if action == "list" {
            let mut tools: Vec<Value> = Vec::new();
            let mut cursor: Option<String> = None;
            let mut id: u64 = 2;
            // Follow nextCursor for up to 8 pages so big servers show every tool.
            for _ in 0..8 {
                let params = match &cursor {
                    Some(next) => json!({ "cursor": next }),
                    None => json!({}),
                };
                write_message(
                    &mut stdin,
                    &json!({ "jsonrpc": "2.0", "id": id, "method": "tools/list", "params": params }),
                )?;
                let result = wait_for_id(&rx, id, &stderr, Instant::now() + ANSWER_TIMEOUT)?;
                if let Some(list) = result.get("tools").and_then(|value| value.as_array()) {
                    tools.extend(list.iter().cloned());
                }
                let next = result
                    .get("nextCursor")
                    .and_then(|value| value.as_str())
                    .filter(|value| !value.is_empty())
                    .map(|value| value.to_string());
                match next {
                    Some(next) if cursor.as_deref() != Some(next.as_str()) => {
                        cursor = Some(next);
                        id += 1;
                    }
                    _ => break,
                }
            }
            return Ok(json!({ "tools": tools }));
        }

        // tools/call
        let tool_name = tool.unwrap_or("").trim();
        let args = arguments.cloned().unwrap_or_else(|| json!({}));
        write_message(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": { "name": tool_name, "arguments": args }
            }),
        )?;
        wait_for_id(&rx, 2, &stderr, Instant::now() + ANSWER_TIMEOUT)
    })();

    drop(stdin);
    stop_child(&mut child);
    outcome
}

/// Lists tools (`action = "list"`) or calls one tool (`action = "call"`) on a
/// local stdio MCP server. The command runs through the user's shell so `npx`,
/// `uvx` and `docker` resolve from PATH. Returns the JSON-RPC `result` object:
/// `{ "tools": [...] }` for list, or `{ "content": [...], "isError": ... }`
/// for call. The process is stopped before this returns.
#[tauri::command]
pub async fn mcp_stdio_call(
    command: String,
    env: Option<HashMap<String, String>>,
    action: String,
    tool: Option<String>,
    arguments: Option<Value>,
) -> Result<Value, String> {
    let env = env.unwrap_or_default();
    run_stdio(
        &command,
        &env,
        &action,
        tool.as_deref(),
        arguments.as_ref(),
    )
}

/// Runs several tools/call requests in ONE process of a local stdio server.
///
/// `calls` is an array of `{ "tool": "...", "arguments": { ... } }`. The
/// Lantas Live helper (built from the vendored Benson source) carries the real
/// InputInjector and AccessibilityEngine; a batch of OpenSky-style steps runs
/// in a single helper process, so a click, a key and typing cost one start.
/// Returns the JSON-RPC results in the same order.
#[tauri::command]
pub async fn mcp_stdio_tools(
    command: String,
    env: Option<HashMap<String, String>>,
    calls: Vec<Value>,
) -> Result<Vec<Value>, String> {
    let command = command.trim();
    if command.is_empty() {
        return Err("This server has no command to run.".to_string());
    }
    if calls.is_empty() {
        return Ok(Vec::new());
    }
    let env = env.unwrap_or_default();
    let mut cmd = shell_command(command);
    for (key, value) in env {
        cmd.env(key, resolve_env_value(&value));
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start `{command}`: {error}"))?;
    let mut stdin = match child.stdin.take() {
        Some(stdin) => stdin,
        None => {
            stop_child(&mut child);
            return Err("Could not open the server's input.".to_string());
        }
    };
    let stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            stop_child(&mut child);
            return Err("Could not read the server's output.".to_string());
        }
    };
    let stderr_pipe = child.stderr.take();
    let (tx, rx) = mpsc::channel::<Line>();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            match line {
                Ok(text) => {
                    if tx.send(Line::Text(text)).is_err() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(Line::Closed);
    });
    let stderr = Arc::new(Mutex::new(String::new()));
    if let Some(pipe) = stderr_pipe {
        let buffer = stderr.clone();
        thread::spawn(move || {
            let reader = BufReader::new(pipe);
            for line in reader.lines().map_while(Result::ok) {
                if let Ok(mut text) = buffer.lock() {
                    text.push_str(&line);
                    text.push('\n');
                    if text.len() > STDERR_LIMIT {
                        let cut = text.len() - STDERR_LIMIT;
                        if text.is_char_boundary(cut) {
                            text.drain(..cut);
                        }
                    }
                }
            }
        });
    }
    let outcome = (|| -> Result<Vec<Value>, String> {
        write_message(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": PROTOCOL,
                    "capabilities": {},
                    "clientInfo": { "name": "Lantas", "version": env!("CARGO_PKG_VERSION") }
                }
            }),
        )?;
        let _ = wait_for_id(&rx, 1, &stderr, Instant::now() + ANSWER_TIMEOUT)?;
        write_message(
            &mut stdin,
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized", "params": {} }),
        )?;
        let mut results = Vec::with_capacity(calls.len());
        for (index, call) in calls.iter().enumerate() {
            let tool = call
                .get("tool")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if tool.is_empty() {
                return Err("No tool name was given.".to_string());
            }
            let arguments = call.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let id = 2 + index as u64;
            write_message(
                &mut stdin,
                &json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "method": "tools/call",
                    "params": { "name": tool, "arguments": arguments }
                }),
            )?;
            results.push(wait_for_id(&rx, id, &stderr, Instant::now() + ANSWER_TIMEOUT)?);
        }
        Ok(results)
    })();
    drop(stdin);
    stop_child(&mut child);
    outcome
}
