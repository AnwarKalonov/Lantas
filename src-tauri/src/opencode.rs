//! The OpenCode that is already installed on this Mac.
//!
//! OpenCode keeps the user's provider sign-ins (Anthropic, OpenRouter, the
//! OpenCode free rows and anything else they connected). Its headless server
//! exposes those models over a small local HTTP API, so Lantas can use the same
//! catalog without asking for a second key. The frontend talks to the server
//! through `http://127.0.0.1:<port>`; this module only finds the binary, lists
//! the models and keeps the server alive for the life of the app.

use serde_json::json;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// A local OpenCode server. `child` is `None` when Lantas attached to a server
/// that was already running (for example one the user started themselves).
struct Server {
    child: Option<Child>,
    port: u16,
    /// The HTTP Basic password for the server. Empty for a server Lantas did
    /// not start (for example a 1.x server the user runs themselves).
    password: String,
}

pub struct OpenCodeState {
    server: Mutex<Option<Server>>,
}

impl Default for OpenCodeState {
    fn default() -> Self {
        Self {
            server: Mutex::new(None),
        }
    }
}

impl Drop for OpenCodeState {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.server.lock() {
            if let Some(mut server) = guard.take() {
                if let Some(child) = server.child.as_mut() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    }
}

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// The places the official installer and the common package managers use.
/// A GUI app launched from Finder gets a short PATH, so `which` alone is not
/// enough.
fn candidates() -> Vec<PathBuf> {
    let home = home();
    let mut paths = vec![
        home.join(".opencode/bin/opencode"),
        PathBuf::from("/opt/homebrew/bin/opencode"),
        PathBuf::from("/usr/local/bin/opencode"),
        home.join(".local/bin/opencode"),
        home.join(".bun/bin/opencode"),
        home.join(".npm-global/bin/opencode"),
        home.join("Library/pnpm/opencode"),
        home.join(".volta/bin/opencode"),
        home.join("n/bin/opencode"),
    ];
    if let Some(from_env) = std::env::var_os("OPENCODE_BIN") {
        paths.insert(0, PathBuf::from(from_env));
    }
    paths
}

fn find_bin() -> Option<PathBuf> {
    for path in candidates() {
        if path.is_file() {
            return Some(path);
        }
    }
    // A login shell reads the same profile the user's terminal does, which
    // finds asdf, mise, nvm and other version managers that a bundle cannot
    // know about.
    for shell in ["/bin/zsh", "/bin/bash"] {
        let output = Command::new(shell)
            .args(["-lc", "command -v opencode"])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !output.status.success() {
            continue;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines().rev() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let path = PathBuf::from(line);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

fn clean(text: &str) -> String {
    // Drop ANSI colour and the spinner frames the CLI prints on a TTY.
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(character) = chars.next() {
        if character == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(character);
    }
    out
}

/// Runs a short CLI command with a deadline. `opencode models` talks to the
/// provider registry and can take a few seconds; it must never hang a Tauri
/// command forever.
fn run(bin: &Path, args: &[&str], timeout: Duration) -> Result<(bool, String, String), String> {
    let mut child = Command::new(bin)
        .args(args)
        .env("NO_COLOR", "1")
        .env("CI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start OpenCode: {error}"))?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut stdout = String::new();
                let mut stderr = String::new();
                if let Some(mut pipe) = child.stdout.take() {
                    let _ = pipe.read_to_string(&mut stdout);
                }
                if let Some(mut pipe) = child.stderr.take() {
                    let _ = pipe.read_to_string(&mut stderr);
                }
                return Ok((status.success(), clean(&stdout), clean(&stderr)));
            }
            Ok(None) => {}
            Err(error) => return Err(format!("OpenCode stopped unexpectedly: {error}")),
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "OpenCode did not answer within {} seconds.",
                timeout.as_secs()
            ));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

fn models_from(text: &str) -> Vec<String> {
    let mut models: Vec<String> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.contains(' ') || !line.contains('/') {
            continue;
        }
        if line.starts_with('-') || line.contains("://") {
            continue;
        }
        if !models.iter().any(|known| known == line) {
            models.push(line.to_string());
        }
    }
    models.sort_by(|a, b| {
        let free = |value: &str| value.ends_with("-free") || value.ends_with("/free");
        free(a).cmp(&free(b)).then_with(|| a.cmp(b))
    });
    models
}

/// Whether an OpenCode install exists, where it is, and every model its
/// configured providers expose.
#[tauri::command]
pub fn opencode_status() -> Result<String, String> {
    let Some(bin) = find_bin() else {
        return Ok(json!({
            "found": false,
            "path": null,
            "version": null,
            "models": [],
            "detail": "OpenCode is not installed. Install it from opencode.ai, run `opencode auth login`, then press Find models again."
        })
        .to_string());
    };

    let version = run(&bin, &["--version"], Duration::from_secs(12))
        .ok()
        .map(|(_, out, _)| out.lines().next().unwrap_or("").trim().to_string())
        .filter(|value| !value.is_empty());

    let (ok, stdout, stderr) = run(&bin, &["models"], Duration::from_secs(45))?;
    let models = models_from(&stdout);
    if !ok && models.is_empty() {
        let detail = stderr
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("`opencode models` did not return a list.");
        return Ok(json!({
            "found": true,
            "path": bin.display().to_string(),
            "version": version,
            "models": [],
            "detail": format!("OpenCode is installed but could not list models: {}", detail.trim())
        })
        .to_string());
    }

    let detail = if models.is_empty() {
        "OpenCode is installed but has no providers connected. Run `opencode auth login` once, then find models again."
            .to_string()
    } else {
        format!("{} models from OpenCode on this Mac", models.len())
    };

    Ok(json!({
        "found": true,
        "path": bin.display().to_string(),
        "version": version,
        "models": models,
        "detail": detail
    })
    .to_string())
}

/// A fresh random password for the server Lantas starts. OpenCode 2 always
/// requires Basic auth (user `opencode`), so the server never runs open.
fn new_password() -> String {
    let mut bytes = [0u8; 24];
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
        if file.read_exact(&mut bytes).is_ok() {
            return bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        }
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|span| span.as_nanos())
        .unwrap_or(0);
    format!("{now:x}{:x}", std::process::id())
}

fn free_port() -> Result<u16, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|error| format!("Could not reserve a local port: {error}"))?;
    listener
        .local_addr()
        .map(|address| address.port())
        .map_err(|error| format!("Could not read the local port: {error}"))
}

fn listening(port: u16) -> bool {
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::V4(std::net::SocketAddrV4::new(
            std::net::Ipv4Addr::LOCALHOST,
            port,
        )),
        Duration::from_millis(220),
    )
    .is_ok()
}

/// An already-running OpenCode server from an earlier app launch, so Lantas
/// does not leave one server behind per restart.
fn existing_server() -> Option<u16> {
    for port in [4096u16, 4097, 4098] {
        if !listening(port) {
            continue;
        }
        let url = format!("http://127.0.0.1:{port}/config");
        let output = Command::new("/usr/bin/curl")
            .args(["-fsS", "--max-time", "1", url.as_str()])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if output.status.success() {
            let body = String::from_utf8_lossy(&output.stdout);
            if body.contains("$schema") || body.contains("\"model\"") {
                return Some(port);
            }
        }
    }
    None
}

/// Starts (once) the local OpenCode server and returns its port. The frontend
/// then creates a session and asks for an answer with the user's model.
#[tauri::command]
pub fn opencode_serve(state: tauri::State<'_, OpenCodeState>) -> Result<String, String> {
    let mut guard = state
        .server
        .lock()
        .map_err(|_| "The OpenCode bridge is in a bad state. Restart Lantas.".to_string())?;

    if let Some(server) = guard.as_mut() {
        let alive = match server.child.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => true,
        };
        if alive && listening(server.port) {
            return Ok(
                json!({ "ok": true, "port": server.port, "password": server.password }).to_string(),
            );
        }
        if let Some(mut child) = server.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *guard = None;
    }

    if let Some(port) = existing_server() {
        *guard = Some(Server {
            child: None,
            port,
            password: String::new(),
        });
        return Ok(json!({ "ok": true, "port": port, "password": "" }).to_string());
    }

    let bin = find_bin().ok_or_else(|| {
        "OpenCode is not installed. Install it from opencode.ai, then run `opencode auth login` in Terminal.".to_string()
    })?;
    let port = free_port()?;
    let password = new_password();
    let log = std::env::temp_dir().join(format!("lantas-opencode-{}.log", std::process::id()));
    let log_file = std::fs::File::create(&log)
        .map_err(|error| format!("Could not open the OpenCode log: {error}"))?;

    let mut child = Command::new(&bin)
        .args([
            "serve",
            "--port",
            &port.to_string(),
            "--hostname",
            "127.0.0.1",
        ])
        .current_dir(home())
        .env("NO_COLOR", "1")
        // OpenCode 2 reads OPENCODE_PASSWORD; 1.x reads OPENCODE_SERVER_PASSWORD.
        .env("OPENCODE_PASSWORD", &password)
        .env("OPENCODE_SERVER_PASSWORD", &password)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log_file))
        .spawn()
        .map_err(|error| format!("Could not start OpenCode: {error}"))?;

    let started = Instant::now();
    let mut last_error = String::new();
    while started.elapsed() < Duration::from_secs(25) {
        if listening(port) {
            *guard = Some(Server {
                child: Some(child),
                port,
                password: password.clone(),
            });
            return Ok(
                json!({ "ok": true, "port": port, "password": password.clone() }).to_string(),
            );
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                last_error = std::fs::read_to_string(&log)
                    .unwrap_or_default()
                    .lines()
                    .rev()
                    .find(|line| !line.trim().is_empty())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let _ = std::fs::remove_file(&log);
                return Err(format!(
                    "OpenCode stopped while starting ({}). {}",
                    status,
                    if last_error.is_empty() {
                        "Run `opencode serve` in Terminal to see why.".to_string()
                    } else {
                        last_error
                    }
                ));
            }
            Ok(None) => {}
            Err(error) => {
                let _ = child.kill();
                return Err(format!("Could not check the OpenCode process: {error}"));
            }
        }
        std::thread::sleep(Duration::from_millis(220));
    }

    let _ = child.kill();
    let _ = child.wait();
    last_error = std::fs::read_to_string(&log).unwrap_or_default();
    let _ = std::fs::remove_file(&log);
    Err(format!(
        "OpenCode did not start within 25 seconds.{}",
        if last_error.trim().is_empty() {
            String::new()
        } else {
            format!(" {}", last_error.trim())
        }
    ))
}

#[tauri::command]
pub fn opencode_stop(state: tauri::State<'_, OpenCodeState>) -> Result<(), String> {
    let mut guard = state
        .server
        .lock()
        .map_err(|_| "The OpenCode bridge is in a bad state.".to_string())?;
    if let Some(mut server) = guard.take() {
        if let Some(child) = server.child.as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    Ok(())
}
