//! On-device Kokoro speech through kokoro-onnx.
//!
//! The desktop webview could not run the ONNX model reliably, so Kokoro now
//! runs the way the upstream project (`thewh1teagle/kokoro-onnx`, MIT) intends:
//! as a small Python process on this computer. It speaks the OpenAI-compatible
//! `/v1/audio/speech` protocol on loopback (`127.0.0.1:8790`) and Lantas plays
//! the WAV with the system audio player, so playback does not depend on the
//! webview's audio permissions either.
//!
//! Everything lives under `~/.lantas/kokoro`:
//!   venv/          Python environment with kokoro-onnx and ONNX Runtime
//!   models/        kokoro-v1.0.onnx and voices-v1.0.bin (one-time download)
//!   server.log     sidecar output, for error messages
//!   install.log    the last pip install output
//!
//! Commands registered in `lib.rs`:
//!   kokoro_status, kokoro_install, kokoro_start, kokoro_stop,
//!   kokoro_speak, kokoro_stop_speaking.
//!
//! Progress is emitted on `lantas:kokoro-progress` with
//! `{ state, progress, message }` (state: installing | loading | ready | error).

use futures_util::StreamExt;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

const PORT: u16 = 8790;
const EVENT: &str = "lantas:kokoro-progress";
/// The full-precision model. The quantised `int8` graph uses a ConvInteger
/// node that ONNX Runtime on macOS cannot run, so a new install downloads the
/// full-precision model instead.
const MODEL_FILE: &str = "kokoro-v1.0.onnx";
const LEGACY_MODEL_FILE: &str = "kokoro-v1.0.int8.onnx";
const VOICES_FILE: &str = "voices-v1.0.bin";
const MODEL_URL: &str =
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/kokoro-v1.0.onnx";
const VOICES_URL: &str =
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/voices-v1.0.bin";

/// Live status of the Kokoro voice. Serialized as camelCase for the page.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KokoroStatus {
    /// idle | installing | loading | ready | error
    pub state: String,
    pub progress: u8,
    pub message: String,
    pub installed: bool,
    pub running: bool,
}

impl Default for KokoroStatus {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            progress: 0,
            message: "Kokoro needs a one-time install (about 350 MB).".to_string(),
            installed: false,
            running: false,
        }
    }
}

#[derive(Clone, Serialize)]
struct KokoroProgress {
    state: String,
    progress: u8,
    message: String,
}

/// Managed Tauri state. Cloning shares the same inner handles, so async
/// commands can move a copy into `spawn_blocking` without borrow trouble.
#[derive(Clone, Default)]
pub struct KokoroState {
    child: Arc<Mutex<Option<Child>>>,
    player: Arc<Mutex<Option<Child>>>,
    status: Arc<Mutex<KokoroStatus>>,
    installing: Arc<Mutex<bool>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

fn home_dir() -> Result<PathBuf, String> {
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return Ok(PathBuf::from(home));
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return Ok(PathBuf::from(profile));
        }
    }
    Err("This machine has no home folder.".to_string())
}

fn kokoro_dir() -> Result<PathBuf, String> {
    let dir = home_dir()?.join(".lantas").join("kokoro");
    fs::create_dir_all(&dir).map_err(|error| format!("Kokoro folder: {error}"))?;
    Ok(dir)
}

fn models_dir() -> Result<PathBuf, String> {
    let dir = kokoro_dir()?.join("models");
    fs::create_dir_all(&dir).map_err(|error| format!("Kokoro models folder: {error}"))?;
    Ok(dir)
}

fn venv_dir() -> Result<PathBuf, String> {
    Ok(kokoro_dir()?.join("venv"))
}

fn venv_python() -> Result<PathBuf, String> {
    let dir = venv_dir()?;
    #[cfg(target_os = "windows")]
    {
        Ok(dir.join("Scripts").join("python.exe"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(dir.join("bin").join("python"))
    }
}

fn model_path() -> Result<PathBuf, String> {
    Ok(models_dir()?.join(MODEL_FILE))
}

/// True when the old quantised model is the only one on disk. It fails to load
/// on Mac with the ConvInteger error, so it must be replaced on next start.
fn legacy_model_only() -> bool {
    match (model_path(), models_dir()) {
        (Ok(full), Ok(dir)) => !full.is_file() && dir.join(LEGACY_MODEL_FILE).is_file(),
        _ => false,
    }
}

fn voices_path() -> Result<PathBuf, String> {
    Ok(models_dir()?.join(VOICES_FILE))
}

/// True when the Python environment and both model files are on disk.
fn files_ready() -> bool {
    match (venv_python(), model_path(), voices_path()) {
        (Ok(python), Ok(model), Ok(voices)) => {
            python.is_file() && model.is_file() && voices.is_file()
        }
        _ => false,
    }
}

fn parse_python_version(text: &str) -> Option<(u32, u32)> {
    let line = text.lines().find(|line| line.trim().starts_with("Python"))?;
    let version = line.trim().trim_start_matches("Python").trim();
    let mut parts = version.split('.');
    let major = parts.next()?.trim().parse::<u32>().ok()?;
    let minor = parts.next()?.trim().parse::<u32>().ok()?;
    Some((major, minor))
}

/// Finds a Python 3.10-3.13 interpreter: the range kokoro-onnx supports.
fn find_python() -> Result<(PathBuf, String), String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(explicit) = std::env::var("LANTAS_PYTHON") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    for path in [
        "/opt/homebrew/bin/python3.12",
        "/opt/homebrew/bin/python3.13",
        "/opt/homebrew/bin/python3.11",
        "/opt/homebrew/bin/python3.10",
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3.12",
        "/usr/local/bin/python3.13",
        "/usr/local/bin/python3.11",
        "/usr/local/bin/python3.10",
        "/usr/local/bin/python3",
        "/usr/bin/python3.12",
        "/usr/bin/python3.13",
        "/usr/bin/python3.11",
        "/usr/bin/python3.10",
        "/usr/bin/python3",
    ] {
        candidates.push(PathBuf::from(path));
    }
    candidates.push(PathBuf::from("python3"));
    candidates.push(PathBuf::from("python"));

    let mut saw_other: Option<String> = None;
    for candidate in candidates {
        let output = match Command::new(&candidate).arg("--version").output() {
            Ok(output) => output,
            Err(_) => continue,
        };
        if !output.status.success() {
            continue;
        }
        let text = format!(
            "{} {}",
            String::from_utf8_lossy(&output.stdout).trim(),
            String::from_utf8_lossy(&output.stderr).trim()
        )
        .trim()
        .to_string();
        if let Some((major, minor)) = parse_python_version(&text) {
            if major == 3 && (10..=13).contains(&minor) {
                return Ok((candidate, text));
            }
            saw_other = Some(text);
        }
    }
    match saw_other {
        Some(version) => Err(format!(
            "Kokoro needs Python 3.10 to 3.13. This computer has {version}. Install Python 3.12 from python.org and press Install again."
        )),
        None => Err(
            "Kokoro needs Python 3.10 to 3.13. Install Python 3.12 from python.org and press Install again."
                .to_string(),
        ),
    }
}

fn port_open() -> bool {
    let address = ("127.0.0.1", PORT)
        .to_socket_addrs()
        .ok()
        .and_then(|mut addresses| addresses.next());
    match address {
        Some(socket) => TcpStream::connect_timeout(&socket, Duration::from_millis(250)).is_ok(),
        None => false,
    }
}

fn reap_child(state: &KokoroState) {
    let exited = {
        let mut guard = lock(&state.child);
        match guard.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(Some(_))),
            None => false,
        }
    };
    if exited {
        *lock(&state.child) = None;
    }
}

fn server_running(state: &KokoroState) -> bool {
    reap_child(state);
    port_open()
}

/// Stops any sidecar still listening on the Kokoro port, including one left
/// from an earlier app session with the old quantised model.
#[cfg(target_os = "macos")]
fn stop_port_owners() {
    if let Ok(output) = Command::new("/usr/sbin/lsof")
        .arg("-ti")
        .arg(format!("tcp:{PORT}"))
        .arg("-sTCP:LISTEN")
        .output()
    {
        for pid in String::from_utf8_lossy(&output.stdout).split_whitespace() {
            if pid.chars().all(|ch| ch.is_ascii_digit()) {
                let _ = Command::new("/bin/kill").args(["-9", pid]).status();
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn stop_port_owners() {}

fn stop_server(state: &KokoroState) {
    if let Some(mut child) = lock(&state.child).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    stop_port_owners();
}

fn stop_player(state: &KokoroState) {
    if let Some(mut child) = lock(&state.player).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn shake(text: &str, limit: usize) -> String {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() > limit {
        let mut short: String = clean.chars().take(limit.saturating_sub(1)).collect();
        short.push('…');
        short
    } else {
        clean
    }
}

fn tail_bytes(stdout: &[u8], stderr: &[u8]) -> String {
    let mut text = String::from_utf8_lossy(stdout).trim().to_string();
    let errors = String::from_utf8_lossy(stderr);
    if !errors.trim().is_empty() {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(errors.trim());
    }
    let lines: Vec<&str> = text.lines().rev().take(3).collect();
    let joined = lines.into_iter().rev().collect::<Vec<_>>().join(" ");
    shake(&joined, 180)
}

fn make_status(state: &KokoroState, next_state: &str, progress: u8, message: &str) -> KokoroStatus {
    KokoroStatus {
        state: next_state.to_string(),
        progress,
        message: message.to_string(),
        installed: files_ready(),
        running: server_running(state),
    }
}

fn store_status(state: &KokoroState, status: &KokoroStatus) {
    *lock(&state.status) = status.clone();
}

/// Stores the status and tells the page about the change.
fn emit_progress(
    app: &AppHandle,
    state: &KokoroState,
    next_state: &str,
    progress: u8,
    message: &str,
) -> KokoroStatus {
    let status = make_status(state, next_state, progress, message);
    store_status(state, &status);
    let payload = KokoroProgress {
        state: next_state.to_string(),
        progress,
        message: message.to_string(),
    };
    let _ = app.emit(EVENT, payload);
    status
}

fn server_script(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        candidates.push(resource.join("engine").join("kokoro_server.py"));
        candidates.push(resource.join("kokoro_server.py"));
    }
    if cfg!(debug_assertions) {
        candidates.push(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("engine")
                .join("kokoro_server.py"),
        );
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(dir) = executable.parent() {
            candidates.push(dir.join("engine").join("kokoro_server.py"));
            candidates.push(
                dir.join("..")
                    .join("Resources")
                    .join("engine")
                    .join("kokoro_server.py"),
            );
        }
    }
    candidates
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "The Kokoro server script is missing from this build.".to_string())
}

fn server_error_message(body: &str, status: u16) -> String {
    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| {
            let error = value.get("error")?;
            if let Some(message) = error.get("message").and_then(|item| item.as_str()) {
                return Some(message.to_string());
            }
            if let Some(message) = error.as_str() {
                return Some(message.to_string());
            }
            value
                .get("message")
                .and_then(|item| item.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| body.trim().chars().take(160).collect());
    let detail = shake(&detail, 200);
    if detail.is_empty() {
        format!("Kokoro returned error {status}.")
    } else {
        format!("Kokoro: {detail}")
    }
}

async fn send_speech(clean: &str, voice: &str, speed: f32) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|error| error.to_string())?;
    // The crate's reqwest has no `json` feature, so the body is a JSON string.
    let payload = serde_json::json!({
        "input": clean,
        "voice": voice,
        "speed": speed,
        "response_format": "wav",
        "model": "kokoro",
    });
    let body = serde_json::to_string(&payload).map_err(|error| error.to_string())?;
    let response = client
        .post(format!("http://127.0.0.1:{PORT}/v1/audio/speech"))
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|error| format!("Kokoro did not answer: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(server_error_message(&body, status.as_u16()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Kokoro audio failed: {error}"))?;
    if bytes.is_empty() {
        return Err("Kokoro sent no audio.".to_string());
    }
    Ok(bytes.to_vec())
}

/// Polls the sidecar until the model is loaded and ready to speak.
async fn wait_health(app: &AppHandle, state: &KokoroState, timeout: Duration) -> Result<KokoroStatus, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
        .map_err(|error| error.to_string())?;
    let deadline = Instant::now() + timeout;
    loop {
        let own_exited = {
            let mut guard = lock(&state.child);
            match guard.as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(Some(_))),
                None => false,
            }
        };
        if own_exited && !port_open() {
            let log_text = kokoro_dir()
                .ok()
                .map(|dir| dir.join("server.log"))
                .and_then(|path| fs::read_to_string(path).ok())
                .unwrap_or_default();
            let tail_lines: Vec<&str> = log_text
                .lines()
                .filter(|line| !line.trim().is_empty())
                .rev()
                .take(3)
                .collect();
            let tail = shake(
                &tail_lines.into_iter().rev().collect::<Vec<_>>().join(" "),
                180,
            );
            let message = if tail.is_empty() {
                "Kokoro stopped before it was ready.".to_string()
            } else {
                format!("Kokoro stopped before it was ready: {tail}")
            };
            return Err(message);
        }
        if let Ok(response) = client
            .get(format!("http://127.0.0.1:{PORT}/health"))
            .send()
            .await
        {
            if response.status().is_success() {
                if let Ok(text) = response.text().await {
                    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                        let ready = value
                            .get("ready")
                            .and_then(|item| item.as_bool())
                            .unwrap_or(false)
                            || value
                                .get("ok")
                                .and_then(|item| item.as_bool())
                                .unwrap_or(false);
                        if ready {
                            let status = emit_progress(
                                app,
                                state,
                                "ready",
                                100,
                                "Kokoro is ready on this Mac.",
                            );
                            return Ok(status);
                        }
                        let loading = value
                            .get("loading")
                            .and_then(|item| item.as_bool())
                            .unwrap_or(false);
                        if !loading {
                            if let Some(error) = value.get("error").and_then(|item| item.as_str()) {
                                if !error.trim().is_empty() {
                                    return Err(format!(
                                        "Kokoro could not load: {}",
                                        shake(error, 200)
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        if Instant::now() > deadline {
            return Err(
                "Kokoro did not finish loading in time. Check ~/.lantas/kokoro/server.log."
                    .to_string(),
            );
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
}

/// Starts the Python sidecar if it is not already running, then waits until
/// the model answers `/health`.
async fn ensure_running(app: &AppHandle, state: &KokoroState) -> Result<KokoroStatus, String> {
    reap_child(state);
    if port_open() {
        return wait_health(app, state, Duration::from_secs(120)).await;
    }
    if !files_ready() {
        return Err("Kokoro is not installed yet. Press Install to download it.".to_string());
    }
    let script = server_script(app)?;
    let python = venv_python()?;
    let model = model_path()?;
    let voices = voices_path()?;
    let dir = kokoro_dir()?;
    emit_progress(app, state, "loading", 99, "Starting Kokoro on this computer.");

    let log = fs::File::create(dir.join("server.log"))
        .map_err(|error| format!("Kokoro server log: {error}"))?;
    let log_err = log
        .try_clone()
        .map_err(|error| format!("Kokoro server log: {error}"))?;
    let child = Command::new(&python)
        .arg(&script)
        .arg("--model")
        .arg(&model)
        .arg("--voices")
        .arg(&voices)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(PORT.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|error| format!("Could not start Kokoro: {error}"))?;
    *lock(&state.child) = Some(child);

    match wait_health(app, state, Duration::from_secs(150)).await {
        Ok(status) => Ok(status),
        Err(error) => {
            let log_text = kokoro_dir()
                .ok()
                .map(|folder| folder.join("server.log"))
                .and_then(|path| fs::read_to_string(path).ok())
                .unwrap_or_default();
            let tail_lines: Vec<&str> = log_text
                .lines()
                .filter(|line| !line.trim().is_empty())
                .rev()
                .take(2)
                .collect();
            let tail = shake(
                &tail_lines.into_iter().rev().collect::<Vec<_>>().join(" "),
                160,
            );
            stop_server(state);
            Err(if tail.is_empty() {
                error
            } else {
                format!("{error} {tail}")
            })
        }
    }
}

async fn download_file(
    app: &AppHandle,
    state: &KokoroState,
    url: &str,
    target: &Path,
    start: u8,
    end: u8,
    label: &str,
) -> Result<(), String> {
    if let Ok(meta) = fs::metadata(target) {
        // A finished download is more than a few megabytes; a tiny or empty
        // file is a broken leftover and gets fetched again.
        if meta.len() > 1_000_000 {
            return Ok(());
        }
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("Kokoro models folder: {error}"))?;
    }
    let part = target.with_extension("part");
    let _ = fs::remove_file(&part);
    let client = reqwest::Client::builder()
        .user_agent("Lantas Kokoro")
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("Could not reach GitHub for {label}: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "{label} download failed: server answered {}.",
            response.status()
        ));
    }
    let total = response.content_length().unwrap_or(0);
    let mut file =
        fs::File::create(&part).map_err(|error| format!("Could not save {label}: {error}"))?;
    let mut received: u64 = 0;
    let mut stream = response.bytes_stream();
    let mut last = Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = match chunk {
            Ok(chunk) => chunk,
            Err(error) => {
                let _ = fs::remove_file(&part);
                return Err(format!("{label} download stopped: {error}"));
            }
        };
        if let Err(error) = file.write_all(&chunk) {
            let _ = fs::remove_file(&part);
            return Err(format!("Could not write {label}: {error}"));
        }
        received += chunk.len() as u64;
        if last.elapsed() > Duration::from_millis(300) {
            last = Instant::now();
            let fraction = if total > 0 {
                (received as f64 / total as f64).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let span = end.saturating_sub(start);
            let progress = start.saturating_add((span as f64 * fraction) as u8);
            let percent = (fraction * 100.0).round() as u32;
            emit_progress(
                app,
                state,
                "installing",
                progress.min(end),
                &format!("Downloading {label}… {percent}%"),
            );
        }
    }
    drop(file);
    if let Err(error) = fs::rename(&part, target) {
        let _ = fs::remove_file(&part);
        return Err(format!("Could not finish {label}: {error}"));
    }
    Ok(())
}

async fn install_async(app: &AppHandle, state: &KokoroState) -> Result<KokoroStatus, String> {
    emit_progress(app, state, "installing", 3, "Preparing Python for Kokoro.");
    let (python, _version) = find_python()?;
    let venv = venv_dir()?;
    let vpy = venv_python()?;

    let app_for_pip = app.clone();
    let state_for_pip = state.clone();
    let vpy_for_pip = vpy.clone();
    let python_for_pip = python.clone();
    let venv_for_pip = venv.clone();
    let pip_result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if !vpy_for_pip.is_file() {
            emit_progress(
                &app_for_pip,
                &state_for_pip,
                "installing",
                6,
                "Creating the Kokoro Python environment.",
            );
            let _ = fs::remove_dir_all(&venv_for_pip);
            let output = Command::new(&python_for_pip)
                .args(["-m", "venv"])
                .arg(&venv_for_pip)
                .output()
                .map_err(|error| format!("Could not create the Kokoro Python environment: {error}"))?;
            if !output.status.success() {
                return Err(format!(
                    "Could not create the Kokoro Python environment: {}",
                    tail_bytes(&output.stdout, &output.stderr)
                ));
            }
        }
        if !vpy_for_pip.is_file() {
            return Err("The Kokoro Python environment did not finish setting up.".to_string());
        }
        emit_progress(
            &app_for_pip,
            &state_for_pip,
            "installing",
            12,
            "Installing kokoro-onnx (one time).",
        );
        let _ = Command::new(&vpy_for_pip)
            .args(["-m", "pip", "install", "--upgrade", "pip"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        emit_progress(
            &app_for_pip,
            &state_for_pip,
            "installing",
            20,
            "Installing kokoro-onnx and ONNX Runtime.",
        );
        let output = Command::new(&vpy_for_pip)
            .args([
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "kokoro-onnx",
            ])
            .output()
            .map_err(|error| format!("Could not run pip for Kokoro: {error}"))?;
        if let Ok(dir) = kokoro_dir() {
            if let Ok(mut log) = fs::File::create(dir.join("install.log")) {
                let _ = log.write_all(&output.stdout);
                let _ = log.write_all(&output.stderr);
            }
        }
        if !output.status.success() {
            return Err(format!(
                "Could not install kokoro-onnx: {}",
                tail_bytes(&output.stdout, &output.stderr)
            ));
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("Kokoro install: {error}"))?;
    pip_result?;

    emit_progress(
        app,
        state,
        "installing",
        42,
        "Downloading the Kokoro voice model (350 MB).",
    );
    download_file(
        app,
        state,
        MODEL_URL,
        &model_path()?,
        42,
        88,
        "Kokoro voice model",
    )
    .await?;
    emit_progress(
        app,
        state,
        "installing",
        88,
        "Downloading Kokoro voices (28 MB).",
    );
    download_file(
        app,
        state,
        VOICES_URL,
        &voices_path()?,
        88,
        98,
        "Kokoro voices",
    )
    .await?;

    if !files_ready() {
        return Err("Kokoro install did not finish. Press Install to try again.".to_string());
    }
    // Replace an older sidecar still holding the quantised model: it can
    // answer /health with the ConvInteger error for the whole session.
    stop_server(state);
    tokio::time::sleep(Duration::from_millis(350)).await;
    emit_progress(app, state, "loading", 99, "Starting Kokoro on this computer.");
    ensure_running(app, state).await
}

async fn wait_for_install(state: &KokoroState) -> Result<KokoroStatus, String> {
    let deadline = Instant::now() + Duration::from_secs(600);
    loop {
        let busy = *lock(&state.installing);
        if !busy {
            let current = lock(&state.status).clone();
            if current.state == "error" {
                return Err(current.message);
            }
            return Ok(current);
        }
        if Instant::now() > deadline {
            return Err(
                "Kokoro is still installing. Check your network and try again.".to_string(),
            );
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
}

/// Installs Kokoro (Python environment, kokoro-onnx, model files) once and
/// starts the sidecar. Only one install runs at a time.
async fn ensure_installed(app: &AppHandle, state: &KokoroState) -> Result<KokoroStatus, String> {
    if files_ready() && server_running(state) {
        let status = make_status(state, "ready", 100, "Kokoro is ready on this Mac.");
        store_status(state, &status);
        return Ok(status);
    }
    if files_ready() {
        return ensure_running(app, state).await;
    }
    let claimed = {
        let mut installing = lock(&state.installing);
        if *installing {
            false
        } else {
            *installing = true;
            true
        }
    };
    if !claimed {
        return wait_for_install(state).await;
    }
    let result = install_async(app, state).await;
    *lock(&state.installing) = false;
    match result {
        Ok(status) => Ok(status),
        Err(error) => {
            let short = shake(&error, 190);
            emit_progress(app, state, "error", 0, &short);
            Err(short)
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn program_available(program: &str) -> bool {
    Command::new("sh")
        .arg("-c")
        .arg(format!("command -v {program}"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

/// Plays one WAV file with the system audio player and waits for it to end.
/// `kokoro_stop_speaking` can kill the player through the shared state.
fn play_file(state: &KokoroState, wav: &Path) -> Result<(), String> {
    stop_player(state);
    let path = wav.to_string_lossy().to_string();
    let mut command: Command;

    #[cfg(target_os = "macos")]
    {
        command = Command::new("/usr/bin/afplay");
        command.arg(&path);
    }
    #[cfg(target_os = "windows")]
    {
        let script = format!(
            "(New-Object Media.SoundPlayer '{}').PlaySync();",
            path.replace('\'', "''")
        );
        command = Command::new("powershell");
        command.args(["-NoProfile", "-NonInteractive", "-Command", script.as_str()]);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let players: [(&str, Vec<String>); 3] = [
            ("paplay", vec![path.clone()]),
            ("aplay", vec!["-q".to_string(), path.clone()]),
            (
                "ffplay",
                vec![
                    "-nodisp".to_string(),
                    "-autoexit".to_string(),
                    "-loglevel".to_string(),
                    "quiet".to_string(),
                    path.clone(),
                ],
            ),
        ];
        let mut chosen: Option<(&str, Vec<String>)> = None;
        for (program, args) in players {
            if program_available(program) {
                chosen = Some((program, args));
                break;
            }
        }
        let Some((program, args)) = chosen else {
            return Err(
                "Kokoro made the audio, but no audio player was found. Install paplay, aplay or ffplay."
                    .to_string(),
            );
        };
        command = Command::new(program);
        command.args(&args);
    }

    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let child = command
        .spawn()
        .map_err(|error| format!("Could not play Kokoro audio: {error}"))?;
    *lock(&state.player) = Some(child);

    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        // Look at the player child without holding the lock across the sleep.
        let outcome: Option<Result<bool, String>> = {
            let mut guard = lock(&state.player);
            match guard.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(status)) => Some(Ok(status.success())),
                    Ok(None) => None,
                    Err(error) => Some(Err(format!("Kokoro playback: {error}"))),
                },
                // None means stop_player already took it: the user stopped speech.
                None => Some(Ok(true)),
            }
        };
        match outcome {
            Some(Ok(true)) => {
                let _ = lock(&state.player).take();
                return Ok(());
            }
            Some(Ok(false)) => {
                let _ = lock(&state.player).take();
                return Err("The audio player could not play Kokoro audio.".to_string());
            }
            Some(Err(error)) => {
                let _ = lock(&state.player).take();
                return Err(error);
            }
            None => {}
        }
        if Instant::now() > deadline {
            stop_player(state);
            return Err("Kokoro audio did not finish playing.".to_string());
        }
        std::thread::sleep(Duration::from_millis(60));
    }
}

/// Current state of Kokoro on this computer. Starts no process.
#[tauri::command]
pub fn kokoro_status(app: AppHandle, state: State<'_, KokoroState>) -> KokoroStatus {
    let _ = &app;
    let state = state.inner();
    let installed = files_ready();
    let running = server_running(state);
    if installed && running {
        let status = KokoroStatus {
            state: "ready".to_string(),
            progress: 100,
            message: "Kokoro is ready on this Mac.".to_string(),
            installed,
            running,
        };
        store_status(state, &status);
        return status;
    }
    if *lock(&state.installing) {
        return lock(&state.status).clone();
    }
    let current = lock(&state.status).clone();
    if current.state == "error" {
        return current;
    }
    let status = if installed {
        KokoroStatus {
            state: "ready".to_string(),
            progress: 100,
            message: "Kokoro is installed on this Mac. It starts when you first speak."
                .to_string(),
            installed: true,
            running: false,
        }
    } else {
        KokoroStatus {
            state: "idle".to_string(),
            progress: 0,
            message: if legacy_model_only() {
                "Kokoro needs the full-precision model (about 350 MB) to fix the ConvInteger error."
                    .to_string()
            } else {
                "Kokoro needs a one-time install (about 350 MB).".to_string()
            },
            installed: false,
            running: false,
        }
    };
    store_status(state, &status);
    status
}

/// One-time install: Python environment, kokoro-onnx, model files, then start.
#[tauri::command]
pub async fn kokoro_install(
    app: AppHandle,
    state: State<'_, KokoroState>,
) -> Result<KokoroStatus, String> {
    let state = state.inner().clone();
    ensure_installed(&app, &state).await
}

/// Starts the sidecar (and installs first when needed).
#[tauri::command]
pub async fn kokoro_start(
    app: AppHandle,
    state: State<'_, KokoroState>,
) -> Result<KokoroStatus, String> {
    let state = state.inner().clone();
    if files_ready() {
        ensure_running(&app, &state).await
    } else {
        ensure_installed(&app, &state).await
    }
}

/// Stops the sidecar and any speech still playing.
#[tauri::command]
pub fn kokoro_stop(state: State<'_, KokoroState>) -> Result<(), String> {
    let state = state.inner();
    stop_player(state);
    stop_server(state);
    let message = if files_ready() {
        "Kokoro is stopped. It starts again when you speak."
    } else {
        "Kokoro is stopped."
    };
    let status = make_status(state, "idle", 0, message);
    store_status(state, &status);
    Ok(())
}

/// Speaks `text` with Kokoro and waits until the audio has finished playing.
/// Installs and starts the sidecar automatically on first use.
#[tauri::command]
pub async fn kokoro_speak(
    app: AppHandle,
    state: State<'_, KokoroState>,
    text: String,
    voice: String,
    speed: f32,
) -> Result<String, String> {
    let state = state.inner().clone();
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return Ok("ok".to_string());
    }
    let voice = {
        let trimmed = voice.trim();
        if trimmed.is_empty() {
            "af_heart".to_string()
        } else {
            trimmed.to_string()
        }
    };
    let speed = if speed.is_finite() {
        speed.clamp(0.5, 2.0)
    } else {
        1.0
    };

    if !files_ready() {
        ensure_installed(&app, &state).await?;
    } else if !port_open() {
        ensure_running(&app, &state).await?;
    }

    let bytes = match send_speech(&clean, &voice, speed).await {
        Ok(bytes) => bytes,
        Err(first) => {
            if !first.starts_with("Kokoro did not answer") {
                return Err(first);
            }
            // The old sidecar may have stopped. Start it once and retry.
            stop_server(&state);
            ensure_running(&app, &state).await?;
            send_speech(&clean, &voice, speed).await?
        }
    };

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let wav = kokoro_dir()?.join(format!("out-{}-{stamp}.wav", std::process::id()));
    fs::write(&wav, &bytes).map_err(|error| format!("Could not save Kokoro audio: {error}"))?;

    let state_for_play = state.clone();
    let wav_for_play = wav.clone();
    let played = tauri::async_runtime::spawn_blocking(move || {
        play_file(&state_for_play, &wav_for_play)
    })
    .await
    .map_err(|error| format!("Kokoro playback: {error}"))?;
    let _ = fs::remove_file(&wav);
    played?;
    Ok("ok".to_string())
}

/// Stops speech that is playing now; the sidecar stays warm for the next reply.
#[tauri::command]
pub fn kokoro_stop_speaking(state: State<'_, KokoroState>) -> Result<(), String> {
    stop_player(state.inner());
    Ok(())
}
