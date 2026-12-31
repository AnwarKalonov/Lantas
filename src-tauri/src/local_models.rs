//! Lantas Local: find the machine's hardware, download GGUF models, and run
//! them with llama.cpp on this computer.
//!
//! Models live in `~/.lantas/models`. The runner is `llama-server` from
//! llama.cpp (Homebrew or `~/.lantas/bin`). It listens only on 127.0.0.1:1337
//! and speaks the OpenAI-compatible API, so the rest of Lantas uses it through
//! the "Lantas Local" provider with no key.

use futures_util::StreamExt;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Emitter;

const PORT: u16 = 1337;
const ENGINE_EVENT: &str = "lantas:local-model-progress";

struct Engine {
    child: Child,
    model: String,
    port: u16,
    started: Instant,
}

static ENGINE: Mutex<Option<Engine>> = Mutex::new(None);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    cpu: String,
    cores: u32,
    ram_gb: f64,
    arch: String,
    apple_silicon: bool,
    gpu: String,
    vram_gb: f64,
    os: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelFile {
    filename: String,
    name: String,
    size: u64,
    modified: u64,
    running: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    installed: bool,
    path: String,
    running: bool,
    model: String,
    port: u16,
    message: String,
}

/// Live figures for the running local model: process load and llama.cpp's own
/// Prometheus metrics (`/metrics`, enabled with `--metrics`).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EngineStats {
    running: bool,
    pid: u32,
    model: String,
    port: u16,
    uptime_sec: u64,
    cpu_percent: f64,
    memory_mb: f64,
    tokens_per_second: f64,
    prompt_tokens_per_second: f64,
    kv_cache_usage: f64,
    requests_processing: f64,
    requests_deferred: f64,
    prompt_tokens_total: f64,
    generated_tokens_total: f64,
    metrics: bool,
}

impl EngineStats {
    fn idle() -> Self {
        Self {
            running: false,
            pid: 0,
            model: String::new(),
            port: 0,
            uptime_sec: 0,
            cpu_percent: 0.0,
            memory_mb: 0.0,
            tokens_per_second: 0.0,
            prompt_tokens_per_second: 0.0,
            kv_cache_usage: 0.0,
            requests_processing: 0.0,
            requests_deferred: 0.0,
            prompt_tokens_total: 0.0,
            generated_tokens_total: 0.0,
            metrics: false,
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    id: String,
    filename: String,
    received: u64,
    total: u64,
    percent: f64,
    done: bool,
    error: Option<String>,
}

fn home_dir() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "This machine has no home folder.".to_string())
}

fn models_dir() -> Result<PathBuf, String> {
    let dir = home_dir()?.join(".lantas").join("models");
    fs::create_dir_all(&dir).map_err(|error| format!("Models folder: {error}"))?;
    Ok(dir)
}

fn safe_gguf_name(raw: &str) -> String {
    let base = raw.replace('\\', "/");
    let base = base.rsplit('/').next().unwrap_or("model.gguf");
    let cleaned: String = base
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|ch| ch == '.' || ch == '-');
    let name = if trimmed.is_empty() {
        "model.gguf".to_string()
    } else {
        trimmed.chars().take(140).collect::<String>()
    };
    if name.to_ascii_lowercase().ends_with(".gguf") {
        name
    } else {
        format!("{name}.gguf")
    }
}

fn run_text(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn read_linux_mem_gb() -> f64 {
    if let Ok(text) = fs::read_to_string("/proc/meminfo") {
        for line in text.lines() {
            if let Some(rest) = line.strip_prefix("MemTotal:") {
                if let Some(kb) = rest.split_whitespace().next().and_then(|v| v.parse::<f64>().ok()) {
                    return kb / 1024.0 / 1024.0;
                }
            }
        }
    }
    0.0
}

#[tauri::command]
pub fn local_hardware() -> Result<HardwareInfo, String> {
    let arch = std::env::consts::ARCH.to_string();
    let os = std::env::consts::OS.to_string();
    let mut cpu = String::new();
    let mut cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(4);
    let mut ram_gb = 0.0_f64;
    let mut gpu = String::new();
    let mut vram_gb = 0.0_f64;

    #[cfg(target_os = "macos")]
    {
        if let Some(value) = run_text("/usr/sbin/sysctl", &["-n", "machdep.cpu.brand_string"]) {
            cpu = value;
        }
        if let Some(value) = run_text("/usr/sbin/sysctl", &["-n", "hw.ncpu"]) {
            if let Ok(n) = value.parse::<u32>() {
                cores = n;
            }
        }
        if let Some(value) = run_text("/usr/sbin/sysctl", &["-n", "hw.memsize"]) {
            if let Ok(bytes) = value.parse::<f64>() {
                ram_gb = bytes / 1024.0 / 1024.0 / 1024.0;
            }
        }
        if let Ok(output) = Command::new("/usr/sbin/system_profiler")
            .args(["SPDisplaysDataType"])
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines() {
                let trimmed = line.trim();
                if gpu.is_empty() && (trimmed.starts_with("Chipset Model:") || trimmed.starts_with("GPU Name:")) {
                    gpu = trimmed.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
                }
                if trimmed.starts_with("VRAM (Total):") || trimmed.starts_with("VRAM (Dynamic, Max):") {
                    let raw = trimmed.splitn(2, ':').nth(1).unwrap_or("").trim();
                    let number: String = raw.chars().take_while(|ch| ch.is_ascii_digit()).collect();
                    if let Ok(mb) = number.parse::<f64>() {
                        vram_gb = mb / 1024.0;
                    }
                }
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Ok(text) = fs::read_to_string("/proc/cpuinfo") {
            for line in text.lines() {
                if line.starts_with("model name") {
                    cpu = line.splitn(2, ':').nth(1).unwrap_or("").trim().to_string();
                    break;
                }
            }
        }
        ram_gb = read_linux_mem_gb();
    }

    let apple_silicon = cfg!(target_os = "macos") && (arch == "aarch64" || cpu.contains("Apple"));
    if apple_silicon {
        // Apple Silicon uses unified memory: the GPU can use most of the RAM.
        if gpu.is_empty() {
            gpu = cpu.clone();
        }
        if vram_gb <= 0.0 {
            vram_gb = ram_gb;
        }
    }
    if cpu.is_empty() {
        cpu = arch.clone();
    }
    if gpu.is_empty() {
        gpu = "CPU only".to_string();
    }

    Ok(HardwareInfo {
        cpu,
        cores,
        ram_gb: (ram_gb * 10.0).round() / 10.0,
        arch,
        apple_silicon,
        gpu,
        vram_gb: (vram_gb * 10.0).round() / 10.0,
        os,
    })
}

#[tauri::command]
pub fn local_models_list() -> Result<Vec<LocalModelFile>, String> {
    let dir = models_dir()?;
    let running = ENGINE
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|engine| engine.model.clone()))
        .unwrap_or_default();
    let mut files: Vec<LocalModelFile> = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|error| format!("Models folder: {error}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let filename = entry.file_name().to_string_lossy().to_string();
        if !filename.to_ascii_lowercase().ends_with(".gguf") {
            continue;
        }
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        files.push(LocalModelFile {
            name: filename.trim_end_matches(".gguf").to_string(),
            filename: filename.clone(),
            size,
            modified,
            running: !running.is_empty() && running == filename,
        });
    }
    files.sort_by(|a, b| b.size.cmp(&a.size));
    Ok(files)
}

fn find_llama_server() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("LANTAS_LLAMA_SERVER") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(home) = home_dir() {
        let local = home.join(".lantas").join("bin").join("llama-server");
        if local.is_file() {
            return Some(local);
        }
    }
    for candidate in [
        "/opt/homebrew/bin/llama-server",
        "/usr/local/bin/llama-server",
        "/usr/bin/llama-server",
    ] {
        let path = PathBuf::from(candidate);
        if path.is_file() {
            return Some(path);
        }
    }
    run_text("/usr/bin/which", &["llama-server"]).map(PathBuf::from)
}

fn engine_snapshot() -> (bool, String, u16) {
    match ENGINE.lock() {
        Ok(mut guard) => {
            if let Some(engine) = guard.as_mut() {
                match engine.child.try_wait() {
                    Ok(Some(_)) => {
                        *guard = None;
                        (false, String::new(), 0)
                    }
                    _ => (true, engine.model.clone(), engine.port),
                }
            } else {
                (false, String::new(), 0)
            }
        }
        Err(_) => (false, String::new(), 0),
    }
}

pub fn stop_engine() {
    if let Ok(mut guard) = ENGINE.lock() {
        if let Some(mut engine) = guard.take() {
            let _ = engine.child.kill();
            let _ = engine.child.wait();
        }
    }
}

pub fn stop_for_wipe() {
    stop_engine();
}

#[tauri::command]
pub fn local_engine_status() -> EngineStatus {
    let binary = find_llama_server();
    let (running, model, port) = engine_snapshot();
    let installed = binary.is_some();
    let path = binary
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let message = if running {
        format!("Running {model} on 127.0.0.1:{port}")
    } else if installed {
        "llama.cpp engine found. Pick a model and press Run.".to_string()
    } else {
        "llama.cpp is not installed yet. Press Install engine, or run: brew install llama.cpp".to_string()
    };
    EngineStatus {
        installed,
        path,
        running,
        model,
        port,
        message,
    }
}

fn find_file_named(dir: &Path, name: &str, depth: usize) -> Option<PathBuf> {
    if depth > 4 {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && entry.file_name().to_string_lossy() == name {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_file_named(&path, name, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

/// One-click engine install: downloads the latest macOS llama.cpp build from
/// GitHub into `~/.lantas/bin`, so Lantas Local works without Homebrew.
async fn install_llama_from_github() -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent("Lantas Local Models")
        .timeout(Duration::from_secs(240))
        .build()
        .map_err(|error| error.to_string())?;
    let text = client
        .get("https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15")
        .send()
        .await
        .map_err(|error| format!("Could not reach GitHub: {error}"))?
        .text()
        .await
        .map_err(|error| format!("Could not read llama.cpp releases: {error}"))?;
    let releases = serde_json::from_str::<serde_json::Value>(&text)
        .map_err(|error| format!("Could not read llama.cpp releases: {error}"))?;
    let arch = if cfg!(target_arch = "aarch64") {
        "macos-arm64"
    } else {
        "macos-x64"
    };
    let mut download: Option<String> = None;
    if let Some(list) = releases.as_array() {
        'outer: for release in list {
            let Some(assets) = release.get("assets").and_then(|value| value.as_array()) else {
                continue;
            };
            for asset in assets {
                let name = asset.get("name").and_then(|value| value.as_str()).unwrap_or("");
                let fits = name.contains(arch) && (name.ends_with(".tar.gz") || name.ends_with(".zip"));
                if fits {
                    if let Some(url) = asset.get("browser_download_url").and_then(|value| value.as_str()) {
                        download = Some(url.to_string());
                        break 'outer;
                    }
                }
            }
        }
    }
    let url = download.ok_or_else(|| "No llama.cpp build for this Mac was found.".to_string())?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("Engine download failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("Engine download failed: server answered {}.", response.status()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Engine download stopped: {error}"))?;

    let bin_dir = home_dir()?.join(".lantas").join("bin");
    fs::create_dir_all(&bin_dir).map_err(|error| format!("Engine folder: {error}"))?;
    let is_zip = url.ends_with(".zip");
    let archive = bin_dir.join(if is_zip { "llama-cpp.zip" } else { "llama-cpp.tar.gz" });
    fs::write(&archive, &bytes).map_err(|error| format!("Could not save the engine: {error}"))?;
    let extract = bin_dir.join("extract");
    let _ = fs::remove_dir_all(&extract);
    fs::create_dir_all(&extract).map_err(|error| format!("Engine folder: {error}"))?;
    let status = if is_zip {
        Command::new("/usr/bin/unzip")
            .arg("-o")
            .arg("-q")
            .arg(&archive)
            .arg("-d")
            .arg(&extract)
            .status()
    } else {
        Command::new("/usr/bin/tar")
            .arg("-xzf")
            .arg(&archive)
            .arg("-C")
            .arg(&extract)
            .status()
    }
    .map_err(|error| format!("Could not unpack llama.cpp: {error}"))?;
    let _ = fs::remove_file(&archive);
    if !status.success() {
        let _ = fs::remove_dir_all(&extract);
        return Err("Could not unpack the llama.cpp download.".to_string());
    }
    let server = find_file_named(&extract, "llama-server", 0)
        .ok_or_else(|| "The llama.cpp download did not contain llama-server.".to_string())?;
    let target = bin_dir.join("llama-server");
    let _ = fs::remove_file(&target);
    fs::copy(&server, &target).map_err(|error| format!("Could not install llama-server: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o755));
    }
    // Keep the shared libraries beside the binary so it starts from anywhere.
    if let Some(parent) = server.parent() {
        if let Ok(entries) = fs::read_dir(parent) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.to_ascii_lowercase().ends_with(".dylib") {
                    let _ = fs::copy(&path, bin_dir.join(&name));
                }
            }
        }
    }
    let _ = fs::remove_dir_all(&extract);
    Ok("llama.cpp is installed. Pick a model and press Run.".to_string())
}

/// Installs llama.cpp for Lantas Local. On macOS it first downloads the
/// official build into `~/.lantas/bin`; if that fails and Homebrew is present
/// it runs `brew install llama.cpp`.
#[tauri::command]
pub async fn local_engine_install() -> Result<String, String> {
    if cfg!(target_os = "macos") {
        if let Ok(message) = install_llama_from_github().await {
            if find_llama_server().is_some() {
                return Ok(message);
            }
        }
    }
    let brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
        .into_iter()
        .find(|path| Path::new(path).is_file())
        .ok_or_else(|| {
            "Could not download llama.cpp and Homebrew was not found. Check your network and try again."
                .to_string()
        })?;
    let output = tauri::async_runtime::spawn_blocking(move || {
        Command::new(brew).args(["install", "llama.cpp"]).output()
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| format!("Could not start Homebrew: {error}"))?;
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    let tail: String = text
        .lines()
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("\n");
    if output.status.success() {
        if find_llama_server().is_some() {
            Ok("llama.cpp installed. You can run a model now.".to_string())
        } else {
            Ok(format!(
                "Homebrew finished, but llama-server was not found. Check the path in Settings.\n{tail}"
            ))
        }
    } else {
        Err(format!(
            "Homebrew could not install llama.cpp.\n{}",
            if tail.is_empty() { "Check your network and try again." } else { &tail }
        ))
    }
}

#[tauri::command]
pub async fn local_model_start(app: tauri::AppHandle, filename: String, context: Option<u32>) -> Result<EngineStatus, String> {
    let file = safe_gguf_name(&filename);
    let dir = models_dir()?;
    let path = dir.join(&file);
    if !path.is_file() {
        return Err(format!("{file} is not downloaded yet."));
    }
    let binary = find_llama_server().ok_or_else(|| {
        "llama.cpp is not installed. Install it with `brew install llama.cpp`, or press Install engine."
            .to_string()
    })?;
    stop_engine();

    // A leftover llama-server (for example from a crash) would answer the
    // health check while the new child fails to bind the port. Refuse early
    // with a clear message instead of reporting a false start.
    if std::net::TcpStream::connect(("127.0.0.1", PORT)).is_ok() {
        return Err(format!(
            "Port {PORT} is already in use. Quit the other llama-server or restart Lantas, then try again."
        ));
    }

    let ctx = context.unwrap_or(8192).clamp(1024, 32768);
    let log_path = dir.join("engine.log");
    let log = fs::File::create(&log_path).map_err(|error| format!("Engine log: {error}"))?;
    let log_err = log.try_clone().map_err(|error| format!("Engine log: {error}"))?;

    let mut command = Command::new(&binary);
    command
        .arg("-m")
        .arg(&path)
        .arg("-c")
        .arg(ctx.to_string())
        .arg("-ngl")
        .arg("99")
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(PORT.to_string())
        .arg("--metrics")
        .arg("--jinja")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    #[cfg(target_os = "macos")]
    {
        // Keep the helper from taking focus or showing a Dock icon.
        command.env("LLAMA_LOG_COLORS", "0");
    }

    let child = command
        .spawn()
        .map_err(|error| format!("Could not start llama-server: {error}"))?;
    {
        let mut guard = ENGINE.lock().map_err(|_| "Engine state is locked.".to_string())?;
        *guard = Some(Engine {
            child,
            model: file.clone(),
            port: PORT,
            started: Instant::now(),
        });
    }

    // Wait for the OpenAI-compatible endpoint to answer. A cold model load on
    // a large GGUF can take several seconds.
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
        .map_err(|error| error.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(45);
    let mut exited = false;
    loop {
        if let Ok(mut guard) = ENGINE.lock() {
            if let Some(engine) = guard.as_mut() {
                if let Ok(Some(status)) = engine.child.try_wait() {
                    exited = true;
                    *guard = None;
                    let _ = status;
                    break;
                }
            } else {
                exited = true;
                break;
            }
        }
        if let Ok(response) = client
            .get(format!("http://127.0.0.1:{PORT}/v1/models"))
            .send()
            .await
        {
            if response.status().is_success() {
                // Only accept the answer when our own child is still running.
                let own_child_alive = ENGINE
                    .lock()
                    .ok()
                    .and_then(|guard| guard.as_ref().map(|engine| engine.port == PORT))
                    .unwrap_or(false);
                if own_child_alive {
                    let status = local_engine_status();
                    let _ = app.emit(
                        ENGINE_EVENT,
                        serde_json::json!({ "kind": "started", "model": file, "port": PORT }),
                    );
                    return Ok(status);
                }
            }
        }
        if Instant::now() > deadline {
            stop_engine();
            return Err("The model did not answer within 45 seconds. It may be too large for this Mac.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(350)).await;
    }

    let log_text = fs::read_to_string(&log_path).unwrap_or_default();
    let tail: String = log_text
        .lines()
        .rev()
        .take(8)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("\n");
    let _ = exited;
    Err(if tail.is_empty() {
        "llama-server stopped before it was ready. The model file may be damaged or too large.".to_string()
    } else {
        format!("llama-server stopped before it was ready:\n{tail}")
    })
}

/// Reads one numeric Prometheus metric by any of its known names.
fn metric_value(text: &str, names: &[&str]) -> f64 {
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let (Some(key), Some(raw)) = (parts.next(), parts.next()) else {
            continue;
        };
        if names.iter().any(|name| name.eq_ignore_ascii_case(key)) {
            if let Ok(value) = raw.parse::<f64>() {
                if value.is_finite() {
                    return value;
                }
            }
        }
    }
    0.0
}

/// Live performance of the running local model: tokens per second, prompt
/// speed, KV cache use, CPU and memory. Polled by the Local models page.
#[tauri::command]
pub async fn local_engine_stats() -> Result<EngineStats, String> {
    let live = match ENGINE.lock() {
        Ok(mut guard) => match guard.as_mut() {
            Some(engine) => match engine.child.try_wait() {
                Ok(Some(_)) => {
                    *guard = None;
                    None
                }
                _ => Some((
                    engine.child.id(),
                    engine.model.clone(),
                    engine.port,
                    engine.started.elapsed().as_secs(),
                )),
            },
            None => None,
        },
        Err(_) => None,
    };
    let Some((pid, model, port, uptime_sec)) = live else {
        return Ok(EngineStats::idle());
    };
    let mut stats = EngineStats {
        running: true,
        pid,
        model,
        port,
        uptime_sec,
        ..EngineStats::idle()
    };

    // CPU share and resident memory of the llama-server process itself.
    #[cfg(unix)]
    {
        if let Ok(output) = Command::new("ps")
            .args(["-o", "%cpu=,rss=", "-p", &pid.to_string()])
            .output()
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout);
                let mut parts = text.split_whitespace();
                if let Some(cpu) = parts.next().and_then(|value| value.parse::<f64>().ok()) {
                    stats.cpu_percent = cpu.max(0.0);
                }
                if let Some(rss) = parts.next().and_then(|value| value.parse::<f64>().ok()) {
                    stats.memory_mb = (rss / 1024.0).max(0.0);
                }
            }
        }
    }

    // llama.cpp metrics. Older builds may not expose /metrics; the process
    // figures above still arrive, so the page never fails to update.
    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(700))
        .build()
    {
        if let Ok(response) = client
            .get(format!("http://127.0.0.1:{port}/metrics"))
            .send()
            .await
        {
            if response.status().is_success() {
                if let Ok(text) = response.text().await {
                    stats.metrics = true;
                    stats.tokens_per_second = metric_value(
                        &text,
                        &["llamacpp:predicted_tokens_seconds", "llamacpp:predicted_tokens_per_second"],
                    );
                    stats.prompt_tokens_per_second =
                        metric_value(&text, &["llamacpp:prompt_tokens_seconds"]);
                    stats.kv_cache_usage = metric_value(&text, &["llamacpp:kv_cache_usage_ratio"]);
                    stats.requests_processing = metric_value(&text, &["llamacpp:requests_processing"]);
                    stats.requests_deferred = metric_value(&text, &["llamacpp:requests_deferred"]);
                    stats.prompt_tokens_total = metric_value(&text, &["llamacpp:prompt_tokens_total"]);
                    stats.generated_tokens_total = metric_value(
                        &text,
                        &["llamacpp:predicted_tokens_total", "llamacpp:tokens_predicted_total"],
                    );
                }
            }
        }
    }

    Ok(stats)
}

#[tauri::command]
pub fn local_model_stop() -> Result<(), String> {
    stop_engine();
    Ok(())
}

#[tauri::command]
pub fn local_model_delete(filename: String) -> Result<(), String> {
    let file = safe_gguf_name(&filename);
    {
        let running = ENGINE
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|engine| engine.model.clone()))
            .unwrap_or_default();
        if running == file {
            stop_engine();
        }
    }
    let path = models_dir()?.join(&file);
    if path.is_file() {
        fs::remove_file(&path).map_err(|error| format!("Could not delete {file}: {error}"))?;
    }
    Ok(())
}

fn emit_progress(app: &tauri::AppHandle, payload: &DownloadProgress) {
    let _ = app.emit(ENGINE_EVENT, payload.clone());
}

/// Downloads one GGUF file from Hugging Face into `~/.lantas/models`.
/// Progress goes to the frontend on `lantas:local-model-progress`.
#[tauri::command]
pub async fn local_model_download(
    app: tauri::AppHandle,
    id: String,
    url: String,
    filename: String,
) -> Result<LocalModelFile, String> {
    if !url.starts_with("https://huggingface.co/") && !url.starts_with("https://hf.co/") {
        return Err("Local models are downloaded from huggingface.co only.".to_string());
    }
    let file = safe_gguf_name(&filename);
    let dir = models_dir()?;
    let target = dir.join(&file);
    let part = dir.join(format!("{file}.part"));

    let mut progress = DownloadProgress {
        id: id.clone(),
        filename: file.clone(),
        received: 0,
        total: 0,
        percent: 0.0,
        done: false,
        error: None,
    };
    emit_progress(&app, &progress);

    let client = reqwest::Client::builder()
        .user_agent("Lantas Local Models")
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("Download failed: {error}"))?;
    if !response.status().is_success() {
        let message = format!("Download failed: server answered {}.", response.status());
        progress.error = Some(message.clone());
        progress.done = true;
        emit_progress(&app, &progress);
        return Err(message);
    }
    progress.total = response.content_length().unwrap_or(0);
    let mut sink = fs::File::create(&part).map_err(|error| format!("Could not create {file}: {error}"))?;
    let mut stream = response.bytes_stream();
    let mut last_emit = Instant::now();
    loop {
        match stream.next().await {
            Some(Ok(chunk)) => {
                sink.write_all(&chunk)
                    .map_err(|error| format!("Could not write {file}: {error}"))?;
                progress.received += chunk.len() as u64;
                progress.percent = if progress.total > 0 {
                    (progress.received as f64 / progress.total as f64 * 100.0).min(100.0)
                } else {
                    0.0
                };
                if last_emit.elapsed() > Duration::from_millis(220) {
                    last_emit = Instant::now();
                    emit_progress(&app, &progress);
                }
            }
            Some(Err(error)) => {
                let _ = fs::remove_file(&part);
                let message = format!("Download stopped: {error}");
                progress.error = Some(message.clone());
                progress.done = true;
                emit_progress(&app, &progress);
                return Err(message);
            }
            None => break,
        }
    }
    drop(sink);
    if let Err(error) = fs::rename(&part, &target) {
        let _ = fs::remove_file(&part);
        let message = format!("Could not finish {file}: {error}");
        progress.error = Some(message.clone());
        progress.done = true;
        emit_progress(&app, &progress);
        return Err(message);
    }
    progress.percent = 100.0;
    progress.done = true;
    progress.received = progress.total.max(progress.received);
    emit_progress(&app, &progress);

    let meta = fs::metadata(&target).ok();
    let size = meta.as_ref().map(|m| m.len()).unwrap_or(progress.received);
    let modified = meta
        .and_then(|m| m.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(LocalModelFile {
        name: file.trim_end_matches(".gguf").to_string(),
        filename: file,
        size,
        modified,
        running: false,
    })
}
