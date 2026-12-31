use std::path::{Path, PathBuf};
use std::process::Command;

/// The TRELLIS helper script is embedded so the app does not depend on the
/// current folder or on resource paths at runtime.
const TRELLIS_SCRIPT: &str = include_str!("../../scripts/trellis_image_to_3d.py");

const TRELLIS_HINT: &str = "TRELLIS is not set up yet. It runs locally on an NVIDIA GPU: \
clone https://github.com/microsoft/TRELLIS, create its CUDA Python environment \
(torch with CUDA, requirements, CUDA extensions), then put it at ~/.lantas/trellis \
or ~/TRELLIS, or set TRELLIS_HOME to its folder. Set LANTAS_TRELLIS_PYTHON to that \
environment's python if it is not <TRELLIS_HOME>/.venv/bin/python.";

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn expand_home(raw: &str) -> PathBuf {
    let value = raw.trim();
    if let Some(rest) = value.strip_prefix("~/") {
        if let Some(home) = home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(value)
}

fn looks_like_trellis(path: &Path) -> bool {
    path.join("trellis").is_dir() || path.join("example.py").is_file()
}

fn find_trellis_home() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("TRELLIS_HOME") {
        let path = expand_home(&explicit.to_string_lossy());
        if looks_like_trellis(&path) {
            return Some(path);
        }
    }
    let home = home_dir()?;
    for candidate in [home.join(".lantas").join("trellis"), home.join("TRELLIS")] {
        if looks_like_trellis(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn find_python(home: &Path) -> PathBuf {
    if let Some(explicit) = std::env::var_os("LANTAS_TRELLIS_PYTHON") {
        let path = expand_home(&explicit.to_string_lossy());
        if path.is_file() {
            return path;
        }
    }
    let venv = home.join(".venv").join("bin").join("python");
    if venv.is_file() {
        return venv;
    }
    let conda = home.join("env").join("bin").join("python");
    if conda.is_file() {
        return conda;
    }
    PathBuf::from("python3")
}

fn safe_name(raw: Option<String>) -> String {
    let cleaned: String = raw
        .unwrap_or_default()
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' { ch } else { '-' })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "model".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn run_trellis(
    image_path: String,
    output_dir: Option<String>,
    name: Option<String>,
    seed: Option<u64>,
) -> Result<String, String> {
    if image_path.trim().is_empty() {
        return Err("An image path is required for TRELLIS.".into());
    }
    let image = expand_home(&image_path);
    if !image.is_file() {
        return Err(format!("Image not found: {}", image.display()));
    }
    let home = find_trellis_home().ok_or_else(|| TRELLIS_HINT.to_string())?;
    let python = find_python(&home);

    let stem = safe_name(name);
    let out_dir = match output_dir.filter(|value| !value.trim().is_empty()) {
        Some(value) => expand_home(&value),
        None => image
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(std::env::temp_dir),
    };
    std::fs::create_dir_all(&out_dir)
        .map_err(|error| format!("Could not create {}: {error}", out_dir.display()))?;

    let glb_path = out_dir.join(format!("{stem}.glb"));
    let stl_path = out_dir.join(format!("{stem}.stl"));
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0);
    let script_path = std::env::temp_dir().join(format!("lantas-trellis-{nonce}.py"));
    std::fs::write(&script_path, TRELLIS_SCRIPT)
        .map_err(|error| format!("Could not stage the TRELLIS helper: {error}"))?;

    let output = Command::new(&python)
        .arg(&script_path)
        .arg("--image")
        .arg(&image)
        .arg("--output")
        .arg(&glb_path)
        .arg("--stl")
        .arg(&stl_path)
        .arg("--seed")
        .arg(seed.unwrap_or(42).to_string())
        .current_dir(&home)
        .env("PYTHONUNBUFFERED", "1")
        .output();
    let _ = std::fs::remove_file(&script_path);

    let output = output.map_err(|error| {
        format!(
            "Could not start Python ({}) from {}: {error}. {TRELLIS_HINT}",
            python.display(),
            home.display()
        )
    })?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() {
        let tail: Vec<&str> = stderr
            .lines()
            .filter(|line| !line.trim().is_empty())
            .rev()
            .take(18)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let detail = if tail.is_empty() {
            stdout.lines().rev().take(8).collect::<Vec<_>>().join("\n")
        } else {
            tail.join("\n")
        };
        return Err(format!(
            "TRELLIS exited with {}. {}",
            output.status,
            if detail.is_empty() { "No error output." } else { detail.as_str() }
        ));
    }

    let report = stdout
        .lines()
        .rev()
        .find(|line| line.trim_start().starts_with('{'))
        .map(str::trim)
        .ok_or_else(|| {
            format!(
                "TRELLIS finished but did not print its result. {}",
                stderr.lines().rev().take(6).collect::<Vec<_>>().join(" ")
            )
        })?;
    Ok(report.to_string())
}

#[tauri::command]
pub async fn trellis_image_to_3d(
    image_path: String,
    output_dir: Option<String>,
    name: Option<String>,
    seed: Option<u64>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_trellis(image_path, output_dir, name, seed))
        .await
        .map_err(|error| format!("TRELLIS task failed: {error}"))?
}
