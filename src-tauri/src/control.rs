//! Screen awareness and control on macOS.
//!
//! The floating screen card reads a window as an accessibility tree instead of
//! only a picture, so a text-only model can work with it, and it drives the
//! real pointer and keyboard with Core Graphics events. macOS keeps both
//! Screen Recording and Accessibility behind switches the user owns; every
//! action reports a clear error until the Accessibility switch is on.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Instant;

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// Turns `~/Desktop/a.txt` into a real path, so file commands do not depend on
/// a shell expanding the tilde.
fn expand_home(raw: &str) -> PathBuf {
    let value = raw.trim();
    if value == "~" {
        return home_dir().unwrap_or_else(|| PathBuf::from("/"));
    }
    if let Some(rest) = value.strip_prefix("~/") {
        if let Some(home) = home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(value)
}

/// A readable reason, with the one switch that actually fixes a refusal.
fn file_problem(error: std::io::Error, path: &Path) -> String {
    if error.kind() == std::io::ErrorKind::PermissionDenied {
        format!(
            "macOS blocked access to {}. Grant Lantas Full Disk Access in System Settings › Privacy & Security › Full Disk Access, then try again.",
            path.display()
        )
    } else {
        format!("{}: {error}", path.display())
    }
}

/// Creates or replaces a text file anywhere the user allows, making the folders
/// on the way. Native, so there is no shell quoting or working directory to
/// get wrong.
#[tauri::command]
pub fn file_write(path: String, text: String, append: Option<bool>) -> Result<String, String> {
    let target = expand_home(&path);
    if target.as_os_str().is_empty() {
        return Err("A path is required.".into());
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| file_problem(error, parent))?;
    }
    if append.unwrap_or(false) {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&target)
            .map_err(|error| file_problem(error, &target))?;
        file.write_all(text.as_bytes())
            .map_err(|error| file_problem(error, &target))?;
    } else {
        std::fs::write(&target, text.as_bytes()).map_err(|error| file_problem(error, &target))?;
    }
    Ok(format!("{} ({} bytes)", target.display(), text.len()))
}

/// Renames or moves one item. A folder as the destination keeps the old name.
#[tauri::command]
pub fn file_rename(from: String, to: String) -> Result<String, String> {
    let source = expand_home(&from);
    let mut target = expand_home(&to);
    if source.as_os_str().is_empty() || target.as_os_str().is_empty() {
        return Err("Give both the item and the new name.".into());
    }
    if !source.exists() {
        return Err(format!("There is nothing at {} on this Mac.", source.display()));
    }
    if target.is_dir() {
        let name = source
            .file_name()
            .ok_or_else(|| "That path has no file name.".to_string())?;
        target = target.join(name);
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| file_problem(error, parent))?;
    }
    std::fs::rename(&source, &target).map_err(|error| file_problem(error, &source))?;
    Ok(target.display().to_string())
}

/// The immediate contents of a folder, folders first. This is the fast way to
/// answer "what is on my Desktop?" without Spotlight or a Finder window.
#[tauri::command]
pub fn file_list(path: Option<String>, limit: Option<u32>) -> Result<String, String> {
    let target = expand_home(path.as_deref().unwrap_or("~"));
    let limit = limit.unwrap_or(60).clamp(1, 400) as usize;
    let reading = std::fs::read_dir(&target).map_err(|error| file_problem(error, &target))?;
    let mut folders: Vec<Value> = Vec::new();
    let mut files: Vec<Value> = Vec::new();
    for entry in reading.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let entry_path = entry.path();
        let meta = entry.metadata().ok();
        let is_dir = meta.as_ref().map(|value| value.is_dir()).unwrap_or(false);
        let item = serde_json::json!({
            "name": name,
            "path": entry_path.display().to_string(),
            "isDir": is_dir,
            "size": meta.as_ref().map(|value| value.len()).unwrap_or(0),
        });
        if is_dir {
            folders.push(item);
        } else {
            files.push(item);
        }
    }
    folders.sort_by_key(|value| value["name"].as_str().unwrap_or("").to_lowercase());
    files.sort_by_key(|value| value["name"].as_str().unwrap_or("").to_lowercase());
    folders.extend(files);
    folders.truncate(limit);
    Ok(serde_json::json!({
        "path": target.display().to_string(),
        "entries": folders
    })
    .to_string())
}

/// Whether macOS is letting Lantas read the user's folders at all.
#[tauri::command]
pub fn file_access() -> String {
    let Some(home) = home_dir() else {
        return "Files: no home folder was found.".into();
    };
    let mut blocked: Vec<&str> = Vec::new();
    for name in ["Desktop", "Documents", "Downloads"] {
        let dir = home.join(name);
        if dir.exists() && std::fs::read_dir(&dir).is_err() {
            blocked.push(name);
        }
    }
    if blocked.is_empty() {
        "Files: your home folders are readable, so files can be found, opened, created, renamed, moved and duplicated.".into()
    } else {
        format!(
            "Files: macOS is blocking {}. Grant Lantas Full Disk Access in System Settings › Privacy & Security › Full Disk Access to reach every file.",
            blocked.join(", ")
        )
    }
}

/// A name that is free to use: `report copy.pdf`, then `report copy 2.pdf`.
fn unique_path(target: &Path) -> PathBuf {
    if !target.exists() {
        return target.to_path_buf();
    }
    let parent = target.parent().unwrap_or_else(|| Path::new(""));
    let stem = target
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "item".to_string());
    let ext = target
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    for index in 1..2_000 {
        let name = if index == 1 {
            format!("{stem} copy{ext}")
        } else {
            format!("{stem} copy {index}{ext}")
        };
        let candidate = parent.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    parent.join(format!("{stem} copy {}{ext}", std::process::id()))
}

/// Copies a file, a folder or a symlink. Native recursion keeps working when
/// a name contains quotes, spaces or newlines, where a shell one-liner would
/// change the command.
fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(source).map_err(|error| file_problem(error, source))?;
    if meta.file_type().is_symlink() {
        #[cfg(unix)]
        {
            let link = std::fs::read_link(source).map_err(|error| file_problem(error, source))?;
            std::os::unix::fs::symlink(link, target)
                .map_err(|error| file_problem(error, target))?;
        }
        #[cfg(not(unix))]
        {
            return Err("Copying a link is only supported on macOS.".into());
        }
        return Ok(());
    }
    if meta.is_dir() {
        std::fs::create_dir_all(target).map_err(|error| file_problem(error, target))?;
        let entries = std::fs::read_dir(source).map_err(|error| file_problem(error, source))?;
        for entry in entries {
            let entry = entry.map_err(|error| file_problem(error, source))?;
            copy_tree(&entry.path(), &target.join(entry.file_name()))?;
        }
        return Ok(());
    }
    std::fs::copy(source, target).map_err(|error| file_problem(error, source))?;
    Ok(())
}

/// Removes a copy that only exists because a move had to cross a volume.
fn remove_tree(path: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(path).map_err(|error| file_problem(error, path))?;
    if meta.is_dir() {
        std::fs::remove_dir_all(path).map_err(|error| file_problem(error, path))
    } else {
        std::fs::remove_file(path).map_err(|error| file_problem(error, path))
    }
}

/// The real destination of a copy or a move: an existing folder means “inside
/// it”, and a new name means exactly that path.
fn destination_for(source: &Path, to: &str, duplicate: bool) -> Result<PathBuf, String> {
    if duplicate {
        let parent = source.parent().unwrap_or_else(|| Path::new(""));
        let name = source
            .file_name()
            .ok_or_else(|| "That item has no name.".to_string())?;
        return Ok(unique_path(&parent.join(name)));
    }
    if to.trim().is_empty() {
        return Err("Give the destination with `to`.".into());
    }
    let mut target = expand_home(to);
    if target.is_dir() {
        let name = source
            .file_name()
            .ok_or_else(|| "That item has no name.".to_string())?;
        target = target.join(name);
    }
    Ok(target)
}

/// Creates an empty folder, including any missing parents.
#[tauri::command]
pub fn file_mkdir(path: String) -> Result<String, String> {
    let target = expand_home(&path);
    if target.as_os_str().is_empty() {
        return Err("A folder path is required.".into());
    }
    std::fs::create_dir_all(&target).map_err(|error| file_problem(error, &target))?;
    Ok(target.display().to_string())
}

/// Copies a file or folder, or makes a numbered copy beside the original.
#[tauri::command]
pub fn file_copy(
    from: String,
    to: Option<String>,
    duplicate: Option<bool>,
) -> Result<String, String> {
    let source = expand_home(&from);
    if !source.exists() {
        return Err(format!("There is nothing at {} on this Mac.", source.display()));
    }
    if source.parent().is_none() {
        return Err("Choose an item inside a folder.".into());
    }
    let target = destination_for(&source, to.as_deref().unwrap_or(""), duplicate.unwrap_or(false))?;
    if target.exists() {
        return Err(format!(
            "{} already exists. Choose another name instead of replacing it.",
            target.display()
        ));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| file_problem(error, parent))?;
    }
    copy_tree(&source, &target)?;
    Ok(target.display().to_string())
}

/// Moves a file or folder. Across volumes it copies first and only then
/// removes the original, so a failed copy cannot lose it.
#[tauri::command]
pub fn file_move(from: String, to: String) -> Result<String, String> {
    let source = expand_home(&from);
    if !source.exists() {
        return Err(format!("There is nothing at {} on this Mac.", source.display()));
    }
    let target = destination_for(&source, &to, false)?;
    if target.exists() {
        return Err(format!(
            "{} already exists. Choose another name instead of replacing it.",
            target.display()
        ));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| file_problem(error, parent))?;
    }
    match std::fs::rename(&source, &target) {
        Ok(()) => Ok(target.display().to_string()),
        Err(error) if error.raw_os_error() == Some(18) => {
            copy_tree(&source, &target)?;
            remove_tree(&source)?;
            Ok(target.display().to_string())
        }
        Err(error) => Err(file_problem(error, &source)),
    }
}

/// Moves an item to the Trash, which is reversible in Finder. A delete that
/// skips the Trash is deliberately not exposed to the model.
#[tauri::command]
pub fn file_delete(path: String) -> Result<String, String> {
    let target = expand_home(&path);
    if !target.exists() {
        return Err(format!("There is nothing at {} on this Mac.", target.display()));
    }
    let home = home_dir().ok_or_else(|| "No home folder was found.".to_string())?;
    if target == home || target == Path::new("/") || target.parent().is_none() {
        return Err("That is a home or root folder. Choose the item inside it.".into());
    }
    let trash = home.join(".Trash");
    std::fs::create_dir_all(&trash).map_err(|error| file_problem(error, &trash))?;
    let destination = unique_path(&trash.join(
        target
            .file_name()
            .ok_or_else(|| "That item has no name.".to_string())?,
    ));
    match std::fs::rename(&target, &destination) {
        Ok(()) => Ok(destination.display().to_string()),
        Err(error) if error.raw_os_error() == Some(18) => {
            copy_tree(&target, &destination)?;
            remove_tree(&target)?;
            Ok(destination.display().to_string())
        }
        Err(error) => Err(file_problem(error, &target)),
    }
}

/// Runs one shell command on the Mac and returns its real output.
///
/// Output goes to temporary files instead of pipes, so a talkative command
/// cannot fill a pipe buffer and deadlock while the timeout watches it. The
/// agent shows the command and the output, so “it ran” always has evidence.
/// The PATH a login shell normally has. A GUI-launched app starts with a
/// short PATH, so Homebrew tools (brew, node, python, git-lfs) were invisible.
fn shell_path_env() -> String {
    let current = std::env::var("PATH").unwrap_or_default();
    let mut parts: Vec<String> = vec![
        "/opt/homebrew/bin".into(),
        "/opt/homebrew/sbin".into(),
        "/usr/local/bin".into(),
        "/usr/local/sbin".into(),
        "/opt/local/bin".into(),
    ];
    if !current.is_empty() {
        parts.push(current);
    }
    for extra in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
        parts.push(extra.into());
    }
    parts.join(":")
}

/// A unique suffix for temporary files, so two commands running at the same
/// time never write into the same capture file.
fn unique_stamp() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0);
    format!("{}-{}-{}", std::process::id(), nanos, count)
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

fn shell_directory(cwd: Option<&str>) -> PathBuf {
    cwd.map(expand_home)
        .filter(|path| path.is_dir())
        .or_else(home_dir)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// Reads the last `cap` bytes of a capture file as text.
fn read_tail(path: &Path, cap: usize) -> String {
    let Ok(bytes) = std::fs::read(path) else {
        return String::new();
    };
    if bytes.len() <= cap {
        return String::from_utf8_lossy(&bytes).to_string();
    }
    String::from_utf8_lossy(&bytes[bytes.len() - cap..]).to_string()
}

/// Runs one shell command on the Mac and returns its real output.
///
/// Output goes to temporary files instead of pipes, so a talkative command
/// cannot fill a pipe buffer and deadlock while the timeout watches it. The
/// agent shows the command and the output, so “it ran” always has evidence.
#[tauri::command]
pub fn shell_run(
    command: String,
    cwd: Option<String>,
    timeout_ms: Option<u64>,
) -> Result<String, String> {
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err("A command is required.".into());
    }
    let directory = shell_directory(cwd.as_deref());
    let stamp = unique_stamp();
    let out_path = std::env::temp_dir().join(format!("lantas-shell-{stamp}.out"));
    let err_path = std::env::temp_dir().join(format!("lantas-shell-{stamp}.err"));
    let out_file = std::fs::File::create(&out_path)
        .map_err(|error| format!("Could not open a temporary file: {error}"))?;
    let err_file = std::fs::File::create(&err_path)
        .map_err(|error| format!("Could not open a temporary file: {error}"))?;

    let mut child = std::process::Command::new("/bin/zsh")
        .args(["-lc", &command])
        .current_dir(&directory)
        .env("PATH", shell_path_env())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::from(out_file))
        .stderr(std::process::Stdio::from(err_file))
        .spawn()
        .map_err(|error| format!("Could not start the command: {error}"))?;

    let deadline =
        std::time::Duration::from_millis(timeout_ms.unwrap_or(30_000).clamp(1_000, 300_000));
    let started = Instant::now();
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {}
            Err(error) => return Err(format!("Could not wait for the command: {error}")),
        }
        if started.elapsed() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            timed_out = true;
            break None;
        }
        std::thread::sleep(std::time::Duration::from_millis(80));
    };

    let stdout = read_tail(&out_path, 60_000);
    let stderr = read_tail(&err_path, 60_000);
    let _ = std::fs::remove_file(&out_path);
    let _ = std::fs::remove_file(&err_path);

    let output = [stdout.trim_end(), stderr.trim_end()]
        .iter()
        .filter(|part| !part.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n");
    Ok(serde_json::json!({
        "code": status.and_then(|value| value.code()),
        "output": output,
        "timedOut": timed_out,
        "cwd": directory.display().to_string(),
        "command": command,
    })
    .to_string())
}

/* ---------------------------------------------------- background commands -- */

/// One long-running command started by the terminal tool. The child runs in
/// its own process group and writes to capture files, so a server, installer
/// or download keeps going while the chat answers and polls for more output.
struct BgJob {
    command: String,
    cwd: String,
    started_at: u64,
    finished_at: Option<u64>,
    out_path: PathBuf,
    err_path: PathBuf,
    pid: u32,
    done: std::sync::Arc<std::sync::Mutex<Option<Option<i32>>>>,
}

type BgDone = std::sync::Arc<std::sync::Mutex<Option<Option<i32>>>>;

fn bg_jobs() -> &'static std::sync::Mutex<std::collections::HashMap<String, BgJob>> {
    static JOBS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, BgJob>>> =
        std::sync::OnceLock::new();
    JOBS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn bg_output(job: &BgJob, cap: usize) -> String {
    let half = (cap / 2).max(2_000);
    let stdout = read_tail(&job.out_path, half);
    let stderr = read_tail(&job.err_path, half);
    [stdout.trim_end(), stderr.trim_end()]
        .iter()
        .filter(|part| !part.is_empty())
        .cloned()
        .collect::<Vec<_>>()
        .join("\n")
}

fn bg_code(job: &BgJob) -> Option<Option<i32>> {
    job.done.lock().ok().and_then(|guard| *guard)
}

/// Starts a command in the background and returns its id at once.
#[tauri::command]
pub fn shell_bg_start(command: String, cwd: Option<String>) -> Result<String, String> {
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err("A command is required.".into());
    }
    let directory = shell_directory(cwd.as_deref());
    let stamp = unique_stamp();
    let out_path = std::env::temp_dir().join(format!("lantas-bg-{stamp}.out"));
    let err_path = std::env::temp_dir().join(format!("lantas-bg-{stamp}.err"));
    let out_file = std::fs::File::create(&out_path)
        .map_err(|error| format!("Could not open a temporary file: {error}"))?;
    let err_file = std::fs::File::create(&err_path)
        .map_err(|error| format!("Could not open a temporary file: {error}"))?;

    let mut builder = std::process::Command::new("/bin/zsh");
    builder
        .args(["-lc", &command])
        .current_dir(&directory)
        .env("PATH", shell_path_env())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::from(out_file))
        .stderr(std::process::Stdio::from(err_file));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        builder.process_group(0);
    }
    let mut child = builder
        .spawn()
        .map_err(|error| format!("Could not start the command: {error}"))?;
    let pid = child.id();
    let done: BgDone = std::sync::Arc::new(std::sync::Mutex::new(None));
    let watcher = done.clone();
    std::thread::spawn(move || {
        let code = match child.wait() {
            Ok(status) => status.code(),
            Err(_) => None,
        };
        if let Ok(mut slot) = watcher.lock() {
            *slot = Some(code);
        }
    });

    let id = format!("bg-{}", &stamp[..stamp.len().min(28)]);
    let started_at = now_millis();
    {
        let mut jobs = bg_jobs()
            .lock()
            .map_err(|_| "Background commands are unavailable.".to_string())?;
        let now = now_millis();
        jobs.retain(|_, job| {
            let seen = job.finished_at.unwrap_or(job.started_at);
            bg_code(job).is_none() || now.saturating_sub(seen) < 600_000
        });
        let mut live: Vec<String> = jobs
            .iter()
            .filter(|(_, job)| bg_code(job).is_none())
            .map(|(key, _)| key.clone())
            .collect();
        live.sort();
        while live.len() > 40 {
            let old = live.remove(0);
            jobs.remove(&old);
        }
        jobs.insert(
            id.clone(),
            BgJob {
                command: command.clone(),
                cwd: directory.display().to_string(),
                started_at,
                finished_at: None,
                out_path,
                err_path,
                pid,
                done,
            },
        );
    }
    Ok(serde_json::json!({
        "id": id,
        "pid": pid,
        "command": command,
        "cwd": directory.display().to_string(),
        "startedAt": started_at,
    })
    .to_string())
}

/// Reads a background command's state and output so far.
#[tauri::command]
pub fn shell_bg_poll(id: String, max_chars: Option<u32>) -> Result<String, String> {
    let cap = max_chars.unwrap_or(60_000).clamp(1_000, 200_000) as usize;
    let mut jobs = bg_jobs()
        .lock()
        .map_err(|_| "Background commands are unavailable.".to_string())?;
    let job = jobs
        .get_mut(&id)
        .ok_or_else(|| format!("No background command has the id {id}."))?;
    let code = bg_code(job);
    if code.is_some() && job.finished_at.is_none() {
        job.finished_at = Some(now_millis());
    }
    let output = bg_output(job, cap);
    Ok(serde_json::json!({
        "id": id,
        "running": code.is_none(),
        "code": code.flatten(),
        "output": output,
        "command": job.command,
        "cwd": job.cwd,
        "startedAt": job.started_at,
        "finishedAt": job.finished_at,
    })
    .to_string())
}

/// Stops a background command and every child process it started.
#[tauri::command]
pub fn shell_bg_kill(id: String) -> Result<String, String> {
    let jobs = bg_jobs()
        .lock()
        .map_err(|_| "Background commands are unavailable.".to_string())?;
    let job = jobs
        .get(&id)
        .ok_or_else(|| format!("No background command has the id {id}."))?;
    let was_running = bg_code(job).is_none();
    if was_running {
        #[cfg(unix)]
        {
            let group = format!("-{}", job.pid);
            let _ = std::process::Command::new("/bin/kill")
                .args(["-TERM", group.as_str()])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
            let single = job.pid.to_string();
            let _ = std::process::Command::new("/bin/kill")
                .args(["-TERM", single.as_str()])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        #[cfg(windows)]
        {
            let pid_text = job.pid.to_string();
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", pid_text.as_str(), "/T", "/F"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
    }
    Ok(serde_json::json!({ "id": id, "pid": job.pid, "wasRunning": was_running }).to_string())
}

/// Lists background commands, newest first.
#[tauri::command]
pub fn shell_bg_list() -> Result<String, String> {
    let jobs = bg_jobs()
        .lock()
        .map_err(|_| "Background commands are unavailable.".to_string())?;
    let mut rows: Vec<Value> = jobs
        .iter()
        .map(|(id, job)| {
            let code = bg_code(job);
            serde_json::json!({
                "id": id,
                "command": job.command,
                "cwd": job.cwd,
                "running": code.is_none(),
                "code": code.flatten(),
                "startedAt": job.started_at,
            })
        })
        .collect();
    rows.sort_by(|a, b| {
        let left = a.get("startedAt").and_then(|value| value.as_u64()).unwrap_or(0);
        let right = b.get("startedAt").and_then(|value| value.as_u64()).unwrap_or(0);
        right.cmp(&left)
    });
    Ok(Value::Array(rows).to_string())
}

/// Reads a text file so the agent can answer from its contents without
/// opening an app. Binary files are refused rather than turned into noise.
#[tauri::command]
pub fn file_read(path: String, limit: Option<u32>) -> Result<String, String> {
    use std::io::Read;
    let target = expand_home(&path);
    let meta = std::fs::metadata(&target).map_err(|error| file_problem(error, &target))?;
    if meta.is_dir() {
        return Err(format!("{} is a folder. Use file_list instead.", target.display()));
    }
    let cap = limit.unwrap_or(200_000).clamp(1_000, 2_000_000) as usize;
    let mut file = std::fs::File::open(&target).map_err(|error| file_problem(error, &target))?;
    let mut buffer = Vec::new();
    file.by_ref()
        .take(cap as u64 + 1)
        .read_to_end(&mut buffer)
        .map_err(|error| file_problem(error, &target))?;
    if buffer.iter().take(8_000).any(|byte| *byte == 0) {
        return Err(format!(
            "{} looks like a binary file ({}). Open it instead of reading it as text.",
            target.display(),
            meta.len()
        ));
    }
    let cut = buffer.len() > cap;
    let text = String::from_utf8_lossy(&buffer[..buffer.len().min(cap)]).to_string();
    Ok(serde_json::json!({
        "path": target.display().to_string(),
        "size": meta.len(),
        "truncated": cut,
        "text": text,
    })
    .to_string())
}

fn clipboard_command(read: bool, text: Option<&str>) -> Result<String, String> {
    let (program, args): (&str, Vec<&str>) = if cfg!(target_os = "macos") {
        (if read { "/usr/bin/pbpaste" } else { "/usr/bin/pbcopy" }, vec![])
    } else if read {
        ("wl-paste", vec!["--no-newline"])
    } else {
        ("wl-copy", vec![])
    };
    let mut command = std::process::Command::new(program);
    command.args(args);
    if read {
        let output = command
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|error| format!("Could not read the clipboard: {error}"))?;
        if !output.status.success() {
            return Err("The clipboard is not available in this build.".into());
        }
        return Ok(String::from_utf8_lossy(&output.stdout).to_string());
    }
    use std::io::Write;
    let mut child = command
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|error| format!("Could not write to the clipboard: {error}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.unwrap_or("").as_bytes())
            .map_err(|error| format!("Could not write to the clipboard: {error}"))?;
    }
    let status = child
        .wait()
        .map_err(|error| format!("Could not finish the clipboard copy: {error}"))?;
    if !status.success() {
        return Err("The clipboard is not available in this build.".into());
    }
    Ok(String::new())
}

/// The text on the user's clipboard, so “summarise what I copied” works.
#[tauri::command]
pub fn clipboard_read() -> Result<String, String> {
    clipboard_command(true, None)
}

/// Puts text on the clipboard, ready to paste anywhere on the Mac.
#[tauri::command]
pub fn clipboard_write(text: String) -> Result<String, String> {
    clipboard_command(false, Some(&text))?;
    Ok(format!("{} characters copied to the clipboard.", text.chars().count()))
}

/* ------------------------------------------------------------ file search -- */

/// Words people put around a file name that do not help the search.
fn is_search_filler(word: &str) -> bool {
    matches!(
        word,
        "find"
            | "locate"
            | "search"
            | "look"
            | "for"
            | "up"
            | "my"
            | "the"
            | "a"
            | "an"
            | "file"
            | "files"
            | "folder"
            | "folders"
            | "on"
            | "in"
            | "computer"
            | "mac"
            | "macbook"
            | "please"
            | "me"
            | "called"
            | "named"
            | "of"
            | "to"
            | "is"
            | "are"
            | "where"
            | "can"
            | "you"
            | "i"
            | "need"
            | "want"
            | "this"
            | "that"
            | "with"
            | "and"
            | "some"
            | "any"
            | "there"
            | "have"
            | "got"
    )
}

fn clean_query_word(raw: &str) -> String {
    raw.trim_matches(|c: char| {
        !(c.is_alphanumeric() || c == '.' || c == '_' || c == '-' || c == '+')
    })
    .to_lowercase()
}

/// Turns “find my taxes.txt file in my computer” into ["taxes.txt"].
fn query_tokens(query: &str) -> Vec<String> {
    let cleaned = query
        .trim()
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '`' | '“' | '”' | '‘' | '’'));
    let all: Vec<String> = cleaned
        .split_whitespace()
        .map(clean_query_word)
        .filter(|word| !word.is_empty())
        .collect();
    let mut meaningful: Vec<String> = all
        .iter()
        .filter(|word| !is_search_filler(word))
        .cloned()
        .collect();
    if meaningful.is_empty() {
        meaningful = all;
    }
    meaningful.retain(|word| word.chars().any(|c| c.is_alphanumeric()));
    meaningful.truncate(6);
    meaningful
}

#[cfg(target_os = "macos")]
fn spotlight_escape(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

/// Runs mdfind with a hard time limit so a busy Spotlight index never freezes
/// the chat. Output goes to a file because Spotlight can list thousands of
/// paths for a short word.
#[cfg(target_os = "macos")]
fn run_mdfind(args: &[String], timeout: std::time::Duration) -> Vec<String> {
    let stamp = unique_stamp();
    let out_path = std::env::temp_dir().join(format!("lantas-md-{stamp}.out"));
    let err_path = std::env::temp_dir().join(format!("lantas-md-{stamp}.err"));
    let Ok(out_file) = std::fs::File::create(&out_path) else {
        return Vec::new();
    };
    let err_file = std::fs::File::create(&err_path).ok();
    let mut command = std::process::Command::new("/usr/bin/mdfind");
    for arg in args {
        command.arg(arg);
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::from(out_file));
    if let Some(file) = err_file {
        command.stderr(std::process::Stdio::from(file));
    }
    let Ok(mut child) = command.spawn() else {
        let _ = std::fs::remove_file(&out_path);
        return Vec::new();
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {}
            Err(_) => break,
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let text = std::fs::read_to_string(&out_path).unwrap_or_default();
    let _ = std::fs::remove_file(&out_path);
    let _ = std::fs::remove_file(&err_path);
    text.lines()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect()
}

fn text_like_extension(ext: &str) -> bool {
    matches!(
        ext,
        "txt" | "md" | "markdown" | "csv" | "tsv" | "json" | "jsonl" | "log" | "rtf" | "html"
            | "htm" | "xml" | "yml" | "yaml" | "ini" | "cfg" | "conf" | "toml" | "py" | "js"
            | "ts" | "tsx" | "jsx" | "css" | "sh" | "sql" | "tex" | "srt" | "vtt" | "org"
    )
}

/// Reads a small text file to see whether every search word appears in it.
fn file_contains_tokens(path: &Path, tokens: &[String]) -> bool {
    use std::io::Read;
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.len() == 0 || meta.len() > 512 * 1024 {
        return false;
    }
    let ext = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !text_like_extension(&ext) {
        return false;
    }
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut buffer = Vec::new();
    if file.by_ref().take(512 * 1024).read_to_end(&mut buffer).is_err() {
        return false;
    }
    if buffer.iter().take(2_048).any(|byte| *byte == 0) {
        return false;
    }
    let text = String::from_utf8_lossy(&buffer).to_lowercase();
    tokens.iter().all(|token| text.contains(token.as_str()))
}

fn score_file(name: &str, path: &str, kind: &str, tokens: &[String], phrase: &str, matched: &str) -> i32 {
    let lower_name = name.to_lowercase();
    let lower_path = path.to_lowercase();
    let mut score = 0_i32;
    if lower_name == phrase {
        score += 120;
    } else if lower_name.starts_with(phrase) {
        score += 70;
    } else if lower_name.contains(phrase) {
        score += 48;
    }
    let hits = tokens
        .iter()
        .filter(|token| lower_name.contains(token.as_str()) || kind == token.as_str())
        .count();
    if !tokens.is_empty() && hits == tokens.len() {
        score += 36;
    } else {
        score += 8 * hits as i32;
    }
    if matched == "content" {
        score += 18;
    }
    if tokens.len() == 1 && kind == tokens[0] {
        score += 14;
    }
    if lower_path.contains("/desktop/")
        || lower_path.contains("/documents/")
        || lower_path.contains("/downloads/")
        || lower_path.contains("/movies/")
    {
        score += 6;
    }
    if lower_path.contains("/library/") {
        score -= 24;
    }
    if lower_path.contains("/node_modules/")
        || lower_path.contains("/.git/")
        || lower_path.contains("/site-packages/")
        || lower_path.contains("/caches/")
    {
        score -= 30;
    }
    score
}

/// Builds one result row with the details the UI card shows: real kind, size
/// and modified time, plus whether the name or the contents matched.
fn file_item(path: &Path, tokens: &[String], phrase: &str, matched: &str) -> (i32, u64, Value) {
    let name = path
        .file_name()
        .map(|part| part.to_string_lossy().to_string())
        .unwrap_or_default();
    let dir = path
        .parent()
        .map(|part| part.display().to_string())
        .unwrap_or_default();
    let path_text = path.display().to_string();
    let meta = std::fs::metadata(path).ok();
    let is_dir = meta.as_ref().map(|value| value.is_dir()).unwrap_or(false);
    let ext = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let kind = if ext == "app" {
        "app".to_string()
    } else if is_dir {
        "folder".to_string()
    } else if ext.is_empty() {
        "file".to_string()
    } else {
        ext.clone()
    };
    let size = meta
        .as_ref()
        .filter(|value| value.is_file())
        .map(|value| value.len())
        .unwrap_or(0);
    let modified = meta
        .as_ref()
        .and_then(|value| value.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0);
    let score = score_file(&name, &path_text, &kind, tokens, phrase, matched);
    (
        score,
        modified,
        serde_json::json!({
            "name": name,
            "path": path_text,
            "dir": dir,
            "kind": kind,
            "size": size,
            "modified": modified,
            "matched": matched,
        }),
    )
}

/// A bounded walk for when Spotlight is off or has not indexed a folder. It
/// matches every word in the name, then checks the contents of small text
/// files, so “taxes” finds notes.txt that mentions taxes too.
fn walk_search(
    dir: &Path,
    tokens: &[String],
    phrase: &str,
    depth: u32,
    budget: &mut usize,
    deadline: Instant,
    out: &mut Vec<(i32, u64, Value)>,
) {
    if *budget == 0 || Instant::now() > deadline || out.len() >= 180 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    children.sort();
    for path in children {
        if *budget == 0 || Instant::now() > deadline || out.len() >= 180 {
            return;
        }
        *budget -= 1;
        let Some(name) = path
            .file_name()
            .map(|part| part.to_string_lossy().to_string())
        else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let lower = name.to_lowercase();
        let is_dir = path.is_dir();
        let name_hit = !phrase.is_empty()
            && tokens
                .iter()
                .all(|token| lower.contains(token.as_str()) || lower.ends_with(token.as_str()));
        if name_hit {
            out.push(file_item(&path, tokens, phrase, "name"));
        } else if !is_dir && file_contains_tokens(&path, tokens) {
            out.push(file_item(&path, tokens, phrase, "content"));
        }
        let skip_dir = matches!(
            name.as_str(),
            "Library"
                | "node_modules"
                | "Applications"
                | "System"
                | "Caches"
                | "site-packages"
                | "target"
                | "dist"
                | "build"
                | ".Trash"
        );
        if is_dir && depth > 0 && !skip_dir {
            walk_search(&path, tokens, phrase, depth - 1, budget, deadline, out);
        }
    }
}

/// Find files anywhere on the Mac by name and by words inside them. Spotlight
/// answers first; a bounded folder walk fills in when Spotlight is off or the
/// index has not caught up. The agent gets a ranked list with real paths, so
/// it never has to click around Finder to find a file.
#[tauri::command]
pub fn file_search(query: String, root: Option<String>, limit: Option<u32>) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let query = query.trim();
        if query.is_empty() {
            return Ok("[]".into());
        }
        let limit = limit.unwrap_or(40).clamp(1, 60) as usize;
        let root_path = root
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(expand_home);
        let tokens = query_tokens(query);
        if tokens.is_empty() {
            return Ok("[]".into());
        }
        let phrase = tokens.join(" ");
        let search_root = root_path.clone().or_else(home_dir);
        let escaped = spotlight_escape(&phrase);

        let mut best: Vec<(i32, u64, Value)> = Vec::new();
        let mut seen_paths: std::collections::HashSet<String> = std::collections::HashSet::new();

        let add_paths = |paths: Vec<String>,
                         matched: &str,
                         best: &mut Vec<(i32, u64, Value)>,
                         seen_paths: &mut std::collections::HashSet<String>| {
            for raw in paths {
                let path = PathBuf::from(raw.trim());
                let text = path.display().to_string();
                if text.is_empty() || !path.exists() || !seen_paths.insert(text) {
                    continue;
                }
                best.push(file_item(&path, &tokens, &phrase, matched));
            }
        };

        // 1) Spotlight by file name: every word must appear in the name.
        let name_query = tokens
            .iter()
            .map(|token| format!("kMDItemFSName == \"*{}*\"cd", spotlight_escape(token)))
            .collect::<Vec<_>>()
            .join(" && ");
        let mut args: Vec<String> = Vec::new();
        if let Some(dir) = &search_root {
            args.push("-onlyin".into());
            args.push(dir.display().to_string());
        }
        args.push(name_query);
        let name_hits = run_mdfind(&args, std::time::Duration::from_millis(2_800));
        add_paths(name_hits, "name", &mut best, &mut seen_paths);

        // 2) Spotlight by file contents when the name search found little.
        if best.len() < 3 {
            let content_terms: Vec<String> = tokens
                .iter()
                .take(3)
                .map(|token| format!("kMDItemTextContent == \"*{}*\"cd", spotlight_escape(token)))
                .collect();
            let content_query = format!(
                "({}) || kMDItemDisplayName == \"*{}*\"cd",
                content_terms.join(" && "),
                escaped
            );
            let mut cargs: Vec<String> = Vec::new();
            if let Some(dir) = &search_root {
                cargs.push("-onlyin".into());
                cargs.push(dir.display().to_string());
            }
            cargs.push(content_query);
            let content_hits = run_mdfind(&cargs, std::time::Duration::from_millis(2_800));
            add_paths(
                content_hits.into_iter().take(120).collect(),
                "content",
                &mut best,
                &mut seen_paths,
            );
        }

        // 3) A bounded folder walk when Spotlight is off, still indexing, or
        // found no file with the words in its name.
        let name_matches = best
            .iter()
            .filter(|(_, _, item)| item.get("matched").and_then(|value| value.as_str()) == Some("name"))
            .count();
        if name_matches < 1 {
            let mut budget = 26_000_usize;
            let deadline = Instant::now() + std::time::Duration::from_millis(1_400);
            if let Some(dir) = &search_root {
                walk_search(dir, &tokens, &phrase, 6, &mut budget, deadline, &mut best);
            }
        }

        best.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
        let files: Vec<Value> = best.into_iter().take(limit).map(|(_, _, item)| item).collect();
        Ok(Value::Array(files).to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (query, root, limit);
        Err("File search needs the macOS desktop app.".into())
    }
}

#[tauri::command]
pub fn screen_info() -> Result<Value, String> {
    imp::screen_info()
}

#[tauri::command]
pub fn screen_control_permission() -> bool {
    imp::control_permission()
}

#[tauri::command]
pub fn screen_control_request() -> bool {
    imp::control_request()
}

#[tauri::command]
pub fn screen_ax_tree() -> Result<String, String> {
    imp::ax_tree()
}

#[tauri::command]
pub fn screen_windows() -> Result<String, String> {
    imp::windows()
}

/// Every normal on-screen window across all apps, front to back.
#[tauri::command]
pub fn screen_desktop() -> Result<String, String> {
    imp::desktop()
}

#[tauri::command]
pub fn screen_focus(app: String, window: Option<String>) -> Result<String, String> {
    imp::focus(&app, window.as_deref())
}

#[tauri::command]
pub fn screen_move(x: f64, y: f64) -> Result<(), String> {
    imp::move_to(x, y)
}

/// Moves the pointer straight to a point with no glide. Drag frames call this
/// in a tight loop, so the drag takes the time it says instead of many
/// separate glide animations.
#[tauri::command]
pub fn screen_move_fast(x: f64, y: f64) -> Result<(), String> {
    imp::move_to_fast(x, y)
}

/// The user's pointer in global screen points, for instant click and scroll.
#[tauri::command]
pub fn screen_pointer() -> Result<Value, String> {
    imp::pointer()
}

/// The cursor position, the app and window under it, and the accessibility
/// element the pointer rests on. Used for “what am I pointing at?”.
#[tauri::command]
pub fn pointed_context() -> Result<Value, String> {
    imp::pointed()
}

#[tauri::command]
pub fn screen_click(
    x: f64,
    y: f64,
    button: Option<String>,
    count: Option<u32>,
) -> Result<(), String> {
    imp::click(
        x,
        y,
        button.as_deref().unwrap_or("left"),
        count.unwrap_or(1),
    )
}

#[tauri::command]
pub fn screen_scroll(dx: f64, dy: f64) -> Result<(), String> {
    imp::scroll(dx, dy)
}

#[tauri::command]
pub fn screen_type(text: String) -> Result<(), String> {
    imp::type_text(&text)
}

#[tauri::command]
pub fn screen_key(key: String, modifiers: Option<Vec<String>>) -> Result<(), String> {
    imp::key(&key, modifiers.unwrap_or_default())
}

/// Types into one app without moving the user's pointer or focus.
#[tauri::command]
pub fn screen_bg_type(app: String, text: String) -> Result<(), String> {
    imp::bg_type(&app, &text)
}

/// Sends one key or chord to one app without moving the user's pointer.
#[tauri::command]
pub fn screen_bg_key(
    app: String,
    key: String,
    modifiers: Option<Vec<String>>,
) -> Result<(), String> {
    imp::bg_key(&app, &key, modifiers.unwrap_or_default())
}

/// Presses an accessible control at a screen point in a background app.
#[tauri::command]
pub fn screen_bg_click(app: String, x: f64, y: f64) -> Result<(), String> {
    imp::bg_click(&app, x, y)
}

#[tauri::command]
pub fn screen_drag(from_x: f64, from_y: f64, to_x: f64, to_y: f64) -> Result<(), String> {
    imp::drag(from_x, from_y, to_x, to_y)
}

/// Holds one key down until `screen_release` is called for it.
#[tauri::command]
pub fn screen_hold(key: String) -> Result<(), String> {
    imp::hold(&key)
}

/// Releases one held key, or every held input when `key` is "all".
#[tauri::command]
pub fn screen_release(key: String) -> Result<(), String> {
    imp::release(&key)
}

/// Presses one mouse button at the pointer and keeps it down.
#[tauri::command]
pub fn screen_hold_mouse(button: Option<String>) -> Result<(), String> {
    imp::hold_mouse(button.as_deref().unwrap_or("left"))
}

/// Releases the mouse button held by `screen_hold_mouse`.
#[tauri::command]
pub fn screen_release_mouse() -> Result<(), String> {
    imp::release_mouse()
}

/// Releases every held key and mouse button. Called when a run ends or stops.
#[tauri::command]
pub fn screen_release_all() -> Result<(), String> {
    imp::release_all()
}

/// One picture of the whole display, with every visible window in it.
///
/// The floating card and pointer overlay hide for the moment of capture, so
/// the image is what the user sees. The front window's frame and app travel
/// with the display frame, so its controls stay usable while the picture also
/// shows every stacked window behind it.
#[tauri::command]
pub fn screen_snapshot(app: tauri::AppHandle) -> Result<String, String> {
    imp::snapshot(&app)
}

/// Presses an accessibility element itself, the way VoiceOver would.
///
/// `path` is the child-index path the latest tree returned for that element.
/// A direct press is steadier than a synthetic click: it works on a control
/// that is partly covered, and it does not depend on the pointer's location.
#[tauri::command]
pub fn screen_press(path: String) -> Result<String, String> {
    imp::press(&path)
}

/// Gives an element keyboard focus without clicking it.
#[tauri::command]
pub fn screen_focus_element(path: String) -> Result<(), String> {
    imp::focus_element(&path)
}

/// Sets a text field's value through the accessibility API.
#[tauri::command]
pub fn screen_set_text(path: String, text: String) -> Result<(), String> {
    imp::set_text(&path, &text)
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use serde_json::Value;

    const ONLY_MAC: &str = "Screen control is macOS-only in this build.";

    pub fn screen_info() -> Result<Value, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn control_permission() -> bool {
        false
    }
    pub fn control_request() -> bool {
        false
    }
    pub fn ax_tree() -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn windows() -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn desktop() -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn focus(_app: &str, _window: Option<&str>) -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn move_to(_x: f64, _y: f64) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn move_to_fast(_x: f64, _y: f64) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn click(_x: f64, _y: f64, _button: &str, _count: u32) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn scroll(_dx: f64, _dy: f64) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn type_text(_text: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn key(_key: &str, _modifiers: Vec<String>) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn bg_type(_app: &str, _text: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn bg_key(_app: &str, _key: &str, _modifiers: Vec<String>) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn bg_click(_app: &str, _x: f64, _y: f64) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn drag(_from_x: f64, _from_y: f64, _to_x: f64, _to_y: f64) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn hold(_key: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn release(_key: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn pointer() -> Result<Value, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn pointed() -> Result<Value, String> {
        Err(ONLY_MAC.to_string())
    }

    pub fn hold_mouse(_button: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn release_mouse() -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn release_all() -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn snapshot(_app: &tauri::AppHandle) -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn press(_path: &str) -> Result<String, String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn focus_element(_path: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
    pub fn set_text(_path: &str, _text: &str) -> Result<(), String> {
        Err(ONLY_MAC.to_string())
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::Value;
    use serde_json::json;
    use std::ffi::{c_char, c_void};
    use std::ptr;
    use std::sync::{Mutex, OnceLock};
    use std::thread::sleep;
    use std::time::Duration;

    type AXRef = *mut c_void;
    type CFRef = *const c_void;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct CGSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    const UTF8: u32 = 0x0800_0100;
    const HID_TAP: u32 = 0;
    const MOUSE_MOVED: u32 = 5;
    const MOUSE_LEFT_DOWN: u32 = 1;
    const MOUSE_LEFT_UP: u32 = 2;
    const MOUSE_RIGHT_DOWN: u32 = 3;
    const MOUSE_RIGHT_UP: u32 = 4;
    const MOUSE_OTHER_DOWN: u32 = 25;
    const MOUSE_OTHER_UP: u32 = 26;
    const CLICK_STATE_FIELD: u32 = 1;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> CGRect;
        fn CGEventCreateMouseEvent(
            source: *mut c_void,
            mouse_type: u32,
            position: CGPoint,
            button: u32,
        ) -> *mut c_void;
        fn CGEventCreate(source: *mut c_void) -> *mut c_void;
        fn CGEventGetLocation(event: *mut c_void) -> CGPoint;
        fn CGEventCreateKeyboardEvent(source: *mut c_void, key: u16, down: bool) -> *mut c_void;
        fn CGEventCreateScrollWheelEvent(
            source: *mut c_void,
            units: u32,
            count: u32,
            wheel1: i32,
            ...
        ) -> *mut c_void;
        fn CGEventKeyboardSetUnicodeString(event: *mut c_void, length: usize, string: *const u16);
        fn CGEventSetFlags(event: *mut c_void, flags: u64);
        fn CGEventSetIntegerValueField(event: *mut c_void, field: u32, value: i64);
        fn CGEventPost(tap: u32, event: *mut c_void);
        fn CGEventPostToPid(pid: i32, event: *mut c_void);
        fn CGWarpMouseCursorPosition(point: CGPoint) -> i32;
        fn CGWindowListCopyWindowInfo(option: u32, relative: u32) -> CFRef;
        fn CGRectMakeWithDictionaryRepresentation(dict: CFRef, rect: *mut CGRect) -> u8;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
        fn AXIsProcessTrustedWithOptions(options: CFRef) -> u8;
        fn AXUIElementCreateSystemWide() -> AXRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXRef;
        fn AXUIElementGetPid(element: AXRef, pid: *mut i32) -> i32;
        fn AXUIElementCopyAttributeValue(
            element: AXRef,
            attribute: CFRef,
            value: *mut CFRef,
        ) -> i32;
        fn AXUIElementPerformAction(element: AXRef, action: CFRef) -> i32;
        fn AXUIElementCopyElementAtPosition(
            application: AXRef,
            x: f32,
            y: f32,
            element: *mut AXRef,
        ) -> i32;
        fn AXUIElementSetAttributeValue(element: AXRef, attribute: CFRef, value: CFRef) -> i32;
        fn AXValueGetType(value: CFRef) -> u32;
        fn AXValueGetValue(value: CFRef, kind: u32, out: *mut c_void) -> u8;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(value: CFRef);
        fn CFRetain(value: CFRef) -> CFRef;
        fn CFStringCreateWithCString(alloc: CFRef, string: *const c_char, encoding: u32) -> CFRef;
        fn CFStringGetCString(string: CFRef, buffer: *mut c_char, size: isize, encoding: u32)
            -> u8;
        fn CFStringGetLength(string: CFRef) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFGetTypeID(value: CFRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFArrayGetTypeID() -> usize;
        fn CFArrayGetCount(array: CFRef) -> isize;
        fn CFArrayGetValueAtIndex(array: CFRef, index: isize) -> *const c_void;
        fn CFDictionaryGetValue(dict: CFRef, key: CFRef) -> CFRef;
        fn CFBooleanGetTypeID() -> usize;
        fn CFBooleanGetValue(value: CFRef) -> u8;
        fn CFNumberGetTypeID() -> usize;
        fn CFNumberGetValue(value: CFRef, kind: i32, out: *mut c_void) -> u8;
        fn CFDictionaryCreate(
            allocator: CFRef,
            keys: *const CFRef,
            values: *const CFRef,
            count: isize,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFRef;
        static kCFBooleanTrue: CFRef;
        static kCFTypeDictionaryKeyCallBacks: u8;
        static kCFTypeDictionaryValueCallBacks: u8;
    }

    fn need_trust() -> Result<(), String> {
        if unsafe { AXIsProcessTrusted() } != 0 {
            Ok(())
        } else {
            Err(
                "Accessibility permission is off. Turn Lantas on in System Settings › Privacy & Security › Accessibility, then try again."
                    .to_string(),
            )
        }
    }

    unsafe fn cfstr(text: &str) -> CFRef {
        let c = std::ffi::CString::new(text).unwrap_or_default();
        CFStringCreateWithCString(ptr::null(), c.as_ptr(), UTF8)
    }

    unsafe fn copy_attr(element: AXRef, name: &str) -> Option<CFRef> {
        let attribute = cfstr(name);
        if attribute.is_null() {
            return None;
        }
        let mut value: CFRef = ptr::null();
        let status = AXUIElementCopyAttributeValue(element, attribute, &mut value);
        CFRelease(attribute);
        if status == 0 && !value.is_null() {
            Some(value)
        } else {
            None
        }
    }

    unsafe fn string_of(value: CFRef) -> Option<String> {
        if value.is_null() || CFGetTypeID(value) != CFStringGetTypeID() {
            return None;
        }
        let length = CFStringGetLength(value);
        if length <= 0 {
            return Some(String::new());
        }
        let size = CFStringGetMaximumSizeForEncoding(length, UTF8) + 1;
        if size <= 0 || size > 1_000_000 {
            return None;
        }
        let mut buffer = vec![0u8; size as usize];
        if CFStringGetCString(value, buffer.as_mut_ptr() as *mut c_char, size, UTF8) == 0 {
            return None;
        }
        let end = buffer
            .iter()
            .position(|byte| *byte == 0)
            .unwrap_or(buffer.len());
        Some(String::from_utf8_lossy(&buffer[..end]).to_string())
    }

    unsafe fn bool_of(value: CFRef) -> Option<bool> {
        if value.is_null() || CFGetTypeID(value) != CFBooleanGetTypeID() {
            return None;
        }
        Some(CFBooleanGetValue(value) != 0)
    }

    unsafe fn number_of(value: CFRef) -> Option<f64> {
        if value.is_null() || CFGetTypeID(value) != CFNumberGetTypeID() {
            return None;
        }
        let mut number = 0f64;
        if CFNumberGetValue(value, 13, &mut number as *mut f64 as *mut c_void) != 0 {
            Some(number)
        } else {
            None
        }
    }

    unsafe fn attr_string(element: AXRef, name: &str) -> Option<String> {
        let value = copy_attr(element, name)?;
        let text = string_of(value);
        CFRelease(value);
        text
    }

    unsafe fn attr_bool(element: AXRef, name: &str) -> Option<bool> {
        let value = copy_attr(element, name)?;
        let flag = bool_of(value);
        CFRelease(value);
        flag
    }

    unsafe fn point_attr(element: AXRef, name: &str) -> Option<CGPoint> {
        let value = copy_attr(element, name)?;
        let mut point = CGPoint::default();
        let ok = AXValueGetType(value) == 1
            && AXValueGetValue(value, 1, &mut point as *mut CGPoint as *mut c_void) != 0;
        CFRelease(value);
        if ok {
            Some(point)
        } else {
            None
        }
    }

    unsafe fn size_attr(element: AXRef, name: &str) -> Option<CGSize> {
        let value = copy_attr(element, name)?;
        let mut size = CGSize::default();
        let ok = AXValueGetType(value) == 2
            && AXValueGetValue(value, 2, &mut size as *mut CGSize as *mut c_void) != 0;
        CFRelease(value);
        if ok {
            Some(size)
        } else {
            None
        }
    }

    fn shorten(text: &str, limit: usize) -> String {
        let clean = text
            .replace('\n', " ")
            .replace('\r', " ")
            .replace('\t', " ");
        let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
        if clean.chars().count() <= limit {
            clean
        } else {
            clean.chars().take(limit).collect::<String>() + "…"
        }
    }

    fn interesting(role: &str, title: &str, value: &str) -> bool {
        if matches!(
            role,
            "AXButton"
                | "AXTextField"
                | "AXTextArea"
                | "AXSearchField"
                | "AXComboBox"
                | "AXPopUpButton"
                | "AXMenuButton"
                | "AXCheckBox"
                | "AXRadioButton"
                | "AXLink"
                | "AXTab"
                | "AXMenuItem"
                | "AXSlider"
                | "AXCell"
                | "AXRow"
                | "AXOutlineRow"
                | "AXDisclosureTriangle"
                | "AXIncrementor"
                | "AXColorWell"
        ) {
            return true;
        }
        if role == "AXStaticText" {
            return !title.is_empty() || !value.is_empty();
        }
        !title.is_empty() || !value.is_empty()
    }

    /// Roles whose enabled state can change. Reading AXEnabled for a container
    /// is a synchronous round trip to another process for a value nobody uses;
    /// on a busy window that was hundreds of wasted calls per snapshot.
    fn stateful(role: &str) -> bool {
        matches!(
            role,
            "AXButton"
                | "AXCheckBox"
                | "AXRadioButton"
                | "AXTextField"
                | "AXTextArea"
                | "AXComboBox"
                | "AXPopUpButton"
                | "AXMenuItem"
                | "AXMenuButton"
                | "AXLink"
                | "AXTab"
                | "AXSlider"
                | "AXSwitch"
                | "AXToolbarButton"
                | "AXSegmentedControl"
        )
    }

    struct Walker {
        nodes: Vec<Value>,
        count: usize,
        stopped: bool,
        /// Child indices from the window root to the current element. The
        /// screen card keeps this so a later action can press the element
        /// itself instead of guessing at a pixel.
        path: Vec<usize>,
        /// Readable text in tree order. A text-only model gets this instead of
        /// a picture, and it is what lets "what's on my screen?" be answered
        /// from one snapshot instead of a dozen clicks.
        texts: Vec<String>,
        text_chars: usize,
    }

    impl Walker {
        unsafe fn walk(&mut self, element: AXRef, depth: usize) {
            if self.count >= 120 || depth > 8 {
                self.stopped = true;
                return;
            }
            let role = attr_string(element, "AXRole").unwrap_or_default();
            let subrole = if role == "AXStaticText" {
                String::new()
            } else {
                attr_string(element, "AXSubrole").unwrap_or_default()
            };
            // Only fall back while the value is still empty: most elements in
            // a browser need one call, not four.
            let title = attr_string(element, "AXTitle").unwrap_or_default();
            let title = if title.is_empty() {
                attr_string(element, "AXDescription").unwrap_or_default()
            } else {
                title
            };
            let value = attr_string(element, "AXValue").unwrap_or_default();
            let value = if value.is_empty() {
                attr_string(element, "AXPlaceholderValue").unwrap_or_default()
            } else {
                value
            };
            let help = if title.is_empty() {
                attr_string(element, "AXHelp").unwrap_or_default()
            } else {
                String::new()
            };
            let label = if !title.is_empty() {
                title
            } else if !help.is_empty() {
                help
            } else {
                attr_string(element, "AXRoleDescription").unwrap_or_default()
            };

            if role == "AXStaticText" || role == "AXHeading" {
                let text = if value.trim().is_empty() {
                    label.trim()
                } else {
                    value.trim()
                };
                let fresh = self
                    .texts
                    .last()
                    .map(|last| last.as_str() != text)
                    .unwrap_or(true);
                if text.len() > 1 && fresh && self.text_chars < 6_000 {
                    self.text_chars += text.len() + 1;
                    self.texts.push(shorten(text, 300));
                }
            }

            if interesting(&role, &label, &value) && !role.is_empty() {
                self.count += 1;
                let point = point_attr(element, "AXPosition").unwrap_or_default();
                let size = size_attr(element, "AXSize").unwrap_or_default();
                let enabled = if stateful(&role) {
                    attr_bool(element, "AXEnabled").unwrap_or(true)
                } else {
                    true
                };
                let focused = attr_bool(element, "AXFocused").unwrap_or(false);
                self.nodes.push(json!({
                    "ref": format!("s{}", self.count),
                    "path": self.path.iter().map(|step| step.to_string()).collect::<Vec<_>>().join("."),
                    "role": role,
                    "subrole": subrole,
                    "title": shorten(&label, 120),
                    "value": shorten(&value, 180),
                    "x": point.x.round(),
                    "y": point.y.round(),
                    "w": size.width.round(),
                    "h": size.height.round(),
                    "enabled": enabled,
                    "focused": focused,
                }));
            }

            if let Some(children) = copy_attr(element, "AXChildren") {
                if CFGetTypeID(children) == CFArrayGetTypeID() {
                    let total = CFArrayGetCount(children);
                    for index in 0..total {
                        let child = CFArrayGetValueAtIndex(children, index) as AXRef;
                        if !child.is_null() {
                            self.path.push(index as usize);
                            self.walk(child, depth + 1);
                            self.path.pop();
                        }
                    }
                }
                CFRelease(children);
            }
        }
    }

    /// Follows a child-index path from a retained root and returns a retained
    /// element. The caller releases it.
    unsafe fn resolve_path(root: AXRef, path: &str) -> Option<AXRef> {
        let mut current = CFRetain(root as CFRef) as AXRef;
        for step in path.split('.').filter(|part| !part.is_empty()) {
            let index = step.parse::<isize>().ok()?;
            if index < 0 {
                CFRelease(current as CFRef);
                return None;
            }
            let children = copy_attr(current, "AXChildren");
            CFRelease(current as CFRef);
            let children = children?;
            if CFGetTypeID(children) != CFArrayGetTypeID()
                || index >= CFArrayGetCount(children)
            {
                CFRelease(children);
                return None;
            }
            let child = CFArrayGetValueAtIndex(children, index) as AXRef;
            current = if child.is_null() {
                None
            } else {
                Some(CFRetain(child as CFRef) as AXRef)
            }?;
            CFRelease(children);
        }
        Some(current)
    }

    /// The retained root of the current target window, its owner and title.
    unsafe fn target_root() -> Result<(AXRef, i32, String, String), String> {
        let (app, name, hint) = target_context().ok_or_else(|| {
            "No app window was found. Open the window you want Lantas to work on.".to_string()
        })?;
        let pid = app_pid(app);
        let window = window_for(app, hint.as_deref());
        let title = window.map(|value| window_title(value)).unwrap_or_default();
        let root = window.unwrap_or_else(|| CFRetain(app as CFRef) as AXRef);
        CFRelease(app as CFRef);
        Ok((root, pid, title, name))
    }

    unsafe fn focused_app() -> Option<AXRef> {
        let system = AXUIElementCreateSystemWide();
        if system.is_null() {
            return None;
        }
        let app = copy_attr(system, "AXFocusedApplication");
        CFRelease(system as CFRef);
        app.map(|value| value as AXRef)
    }

    unsafe fn app_name(app: AXRef) -> String {
        attr_string(app, "AXTitle")
            .or_else(|| attr_string(app, "AXRoleDescription"))
            .unwrap_or_else(|| "Unknown app".to_string())
    }

    unsafe fn focused_window(app: AXRef) -> Option<AXRef> {
        copy_attr(app, "AXFocusedWindow").map(|value| value as AXRef)
    }

    unsafe fn window_title(window: AXRef) -> String {
        attr_string(window, "AXTitle").unwrap_or_default()
    }

    unsafe fn dict_value(dict: CFRef, key: &str) -> Option<CFRef> {
        let name = cfstr(key);
        if name.is_null() {
            return None;
        }
        let value = CFDictionaryGetValue(dict, name);
        CFRelease(name);
        if value.is_null() {
            None
        } else {
            Some(value)
        }
    }

    /// The first normal window that is not Lantas. The floating card is always
    /// in front, so "frontmost app" would otherwise always be Lantas itself.
    /// The floating pointer and the screen card are Lantas windows too, but
    /// they are never what the user means by "the front window". The main app
    /// window stays a valid target so the card can work on Lantas Browser.
    fn auxiliary_window(title: &str) -> bool {
        matches!(
            title.trim().to_lowercase().as_str(),
            "lantas screen" | "lantas pointer"
        )
    }

    unsafe fn app_pid(app: AXRef) -> i32 {
        let mut pid = 0;
        if AXUIElementGetPid(app, &mut pid) == 0 {
            pid
        } else {
            0
        }
    }

    unsafe fn front_window_owner() -> Option<(i32, String, String)> {
        let list = CGWindowListCopyWindowInfo(1 | 16, 0);
        if list.is_null() {
            return None;
        }
        let mut found = None;
        if CFGetTypeID(list) == CFArrayGetTypeID() {
            let total = CFArrayGetCount(list).min(120);
            for index in 0..total {
                let info = CFArrayGetValueAtIndex(list, index) as CFRef;
                if info.is_null() {
                    continue;
                }
                let pid = dict_value(info, "kCGWindowOwnerPID")
                    .and_then(|value| number_of(value))
                    .unwrap_or(0.0) as i32;
                if pid <= 0 {
                    continue;
                }
                let layer = dict_value(info, "kCGWindowLayer")
                    .and_then(|value| number_of(value))
                    .unwrap_or(0.0);
                if layer != 0.0 {
                    continue;
                }
                let owner = dict_value(info, "kCGWindowOwnerName")
                    .and_then(|value| string_of(value))
                    .unwrap_or_default();
                if owner.is_empty() || owner == "Window Server" || owner == "Dock" {
                    continue;
                }
                let title = dict_value(info, "kCGWindowName")
                    .and_then(|value| string_of(value))
                    .unwrap_or_default();
                // Lantas' own windows are the assistant, never the thing the
                // user means by "my screen". Skipping only the floating card
                // left the main window as the target whenever the card was
                // opened from it, so the agent read its own chat instead of
                // the app behind it.
                if pid == std::process::id() as i32 {
                    continue;
                }
                found = Some((pid, owner, title));
                break;
            }
        }
        CFRelease(list);
        found
    }

    unsafe fn target_context() -> Option<(AXRef, String, Option<String>)> {
        if let Some((pid, name, title)) = front_window_owner() {
            let app = AXUIElementCreateApplication(pid);
            if !app.is_null() {
                return Some((app, name, if title.is_empty() { None } else { Some(title) }));
            }
        }
        focused_app().map(|app| (app, app_name(app), None))
    }

    /// A retained window for the target app. The caller releases it.
    unsafe fn window_for(app: AXRef, hint: Option<&str>) -> Option<AXRef> {
        let wanted = hint
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty());
        let own = app_pid(app) == std::process::id() as i32;
        if let Some(windows) = copy_attr(app, "AXWindows") {
            if CFGetTypeID(windows) == CFArrayGetTypeID() {
                let total = CFArrayGetCount(windows).min(20);
                let mut first: Option<AXRef> = None;
                let mut matched: Option<AXRef> = None;
                for index in 0..total {
                    let window = CFArrayGetValueAtIndex(windows, index) as AXRef;
                    if window.is_null() {
                        continue;
                    }
                    let title = window_title(window);
                    if own && auxiliary_window(&title) {
                        continue;
                    }
                    if first.is_none() {
                        first = Some(CFRetain(window as CFRef) as AXRef);
                    }
                    if let Some(needle) = &wanted {
                        if title.to_lowercase().contains(needle.as_str()) {
                            matched = Some(CFRetain(window as CFRef) as AXRef);
                            break;
                        }
                    }
                }
                CFRelease(windows);
                if let Some(window) = matched {
                    if let Some(other) = first {
                        CFRelease(other as CFRef);
                    }
                    return Some(window);
                }
                if first.is_some() {
                    return first;
                }
                if own {
                    return None;
                }
            } else {
                CFRelease(windows);
            }
        }
        if own {
            None
        } else {
            focused_window(app)
        }
    }

    pub fn control_permission() -> bool {
        unsafe { AXIsProcessTrusted() != 0 }
    }

    /// Adds Lantas to the Accessibility list and shows the macOS prompt.
    pub fn control_request() -> bool {
        unsafe {
            if AXIsProcessTrusted() != 0 {
                return true;
            }
            let prompt_key = cfstr("AXTrustedCheckOptionPrompt");
            if prompt_key.is_null() {
                return false;
            }
            let keys = [prompt_key];
            let values = [kCFBooleanTrue];
            let options = CFDictionaryCreate(
                ptr::null(),
                keys.as_ptr(),
                values.as_ptr(),
                1,
                &kCFTypeDictionaryKeyCallBacks as *const u8 as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const u8 as *const c_void,
            );
            let trusted = if options.is_null() {
                false
            } else {
                AXIsProcessTrustedWithOptions(options) != 0
            };
            if !options.is_null() {
                CFRelease(options);
            }
            CFRelease(prompt_key);
            trusted
        }
    }

    pub fn screen_info() -> Result<Value, String> {
        unsafe {
            let bounds = CGDisplayBounds(CGMainDisplayID());
            Ok(json!({
                "x": bounds.origin.x,
                "y": bounds.origin.y,
                "width": bounds.size.width,
                "height": bounds.size.height,
            }))
        }
    }

    pub fn ax_tree() -> Result<String, String> {
        need_trust()?;
        unsafe {
            let (app, hint_name, hint_window) = target_context().ok_or_else(|| {
                "No app window was found. Open the window you want Lantas to read, then try again."
                    .to_string()
            })?;
            let name = if hint_name.is_empty() {
                app_name(app)
            } else {
                hint_name
            };
            let window = window_for(app, hint_window.as_deref());
            let title = window.map(|value| window_title(value)).unwrap_or_default();
            let root = window.unwrap_or(app);
            let mut walker = Walker {
                nodes: Vec::new(),
                count: 0,
                stopped: false,
                path: Vec::new(),
                texts: Vec::new(),
                text_chars: 0,
            };
            walker.walk(root, 0);
            let visible_text = walker.texts.join("\n");
            let point = point_attr(root, "AXPosition").unwrap_or_default();
            let size = size_attr(root, "AXSize").unwrap_or_default();
            if root != app {
                CFRelease(root as CFRef);
            }
            CFRelease(app as CFRef);
            Ok(json!({
                "app": name,
                "window": title,
                "frame": {
                    "x": point.x,
                    "y": point.y,
                    "width": size.width,
                    "height": size.height,
                },
                "elements": walker.nodes,
                "text": visible_text,
                "truncated": walker.stopped,
            })
            .to_string())
        }
    }

    pub fn windows() -> Result<String, String> {
        need_trust()?;
        unsafe {
            let (app, hint_name, _) =
                target_context().ok_or_else(|| "No app window was found.".to_string())?;
            let name = if hint_name.is_empty() {
                app_name(app)
            } else {
                hint_name
            };
            let own = app_pid(app) == std::process::id() as i32;
            let mut list: Vec<Value> = Vec::new();
            if let Some(windows) = copy_attr(app, "AXWindows") {
                if CFGetTypeID(windows) == CFArrayGetTypeID() {
                    let total = CFArrayGetCount(windows);
                    for index in 0..total.min(20) {
                        let window = CFArrayGetValueAtIndex(windows, index) as AXRef;
                        if window.is_null() {
                            continue;
                        }
                        let title = window_title(window);
                        if own && auxiliary_window(&title) {
                            continue;
                        }
                        let point = point_attr(window, "AXPosition").unwrap_or_default();
                        let size = size_attr(window, "AXSize").unwrap_or_default();
                        list.push(json!({
                            "app": name,
                            "title": title,
                            "x": point.x.round(),
                            "y": point.y.round(),
                            "w": size.width.round(),
                            "h": size.height.round(),
                            "focused": attr_bool(window, "AXFocused").unwrap_or(false),
                            "minimized": attr_bool(window, "AXMinimized").unwrap_or(false),
                        }));
                    }
                }
                CFRelease(windows);
            }
            CFRelease(app as CFRef);
            Ok(json!({ "app": name, "windows": list }).to_string())
        }
    }

    /// Every normal, on-screen window across all apps, front to back.
    ///
    /// The AX tree describes one window. Looking at the whole desk is what lets
    /// the assistant answer "what's on my screen" without guessing which app
    /// the user means, and it includes windows that are partly or fully behind
    /// another one.
    pub fn desktop() -> Result<String, String> {
        unsafe {
            let display = CGDisplayBounds(CGMainDisplayID());
            let list = CGWindowListCopyWindowInfo(1 | 16, 0);
            let mut windows: Vec<Value> = Vec::new();
            if !list.is_null() {
                if CFGetTypeID(list) == CFArrayGetTypeID() {
                    for index in 0..CFArrayGetCount(list).min(200) {
                        if windows.len() >= 40 {
                            break;
                        }
                        let info = CFArrayGetValueAtIndex(list, index) as CFRef;
                        if info.is_null() {
                            continue;
                        }
                        let layer = dict_value(info, "kCGWindowLayer")
                            .and_then(|value| number_of(value))
                            .unwrap_or(-1.0);
                        if layer != 0.0 {
                            continue;
                        }
                        let pid = dict_value(info, "kCGWindowOwnerPID")
                            .and_then(|value| number_of(value))
                            .unwrap_or(0.0) as i32;
                        if pid <= 0 {
                            continue;
                        }
                        let app = dict_value(info, "kCGWindowOwnerName")
                            .and_then(|value| string_of(value))
                            .unwrap_or_default();
                        if app.is_empty() || app == "Window Server" || app == "Dock" {
                            continue;
                        }
                        let title = dict_value(info, "kCGWindowName")
                            .and_then(|value| string_of(value))
                            .unwrap_or_default();
                        if pid == std::process::id() as i32 {
                            continue;
                        }
                        let mut bounds = CGRect::default();
                        let has_bounds = dict_value(info, "kCGWindowBounds")
                            .map(|value| {
                                CGRectMakeWithDictionaryRepresentation(value, &mut bounds) != 0
                            })
                            .unwrap_or(false);
                        if !has_bounds || bounds.size.width < 40.0 || bounds.size.height < 40.0 {
                            continue;
                        }
                        let front = windows.is_empty();
                        let number = dict_value(info, "kCGWindowNumber")
                            .and_then(|value| number_of(value))
                            .unwrap_or(0.0) as u32;
                        windows.push(json!({
                            "app": app,
                            "title": shorten(&title, 120),
                            "pid": pid,
                            "id": number,
                            "x": bounds.origin.x.round(),
                            "y": bounds.origin.y.round(),
                            "w": bounds.size.width.round(),
                            "h": bounds.size.height.round(),
                            "front": front,
                        }));
                    }
                }
                CFRelease(list);
            }
            Ok(json!({
                "display": {
                    "x": display.origin.x,
                    "y": display.origin.y,
                    "width": display.size.width,
                    "height": display.size.height,
                },
                "windows": windows,
            })
            .to_string())
        }
    }

    pub fn focus(app: &str, window: Option<&str>) -> Result<String, String> {
        let app = app.trim();
        if app.is_empty() {
            return Err("An app name is required.".to_string());
        }
        // Loose names like "chrome" or "vscode" do not work with `open -a`.
        // Resolve them the same way `open` does so any familiar name works.
        let resolved = crate::resolve_app(app);
        let target = resolved
            .as_ref()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_else(|| app.to_string());
        let opened = std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(&target)
            .status()
            .map_err(|error| format!("Could not open {app}: {error}"))?;
        if !opened.success() {
            return Err(format!(
                "macOS could not open “{app}”. Use the app's exact name from the Dock."
            ));
        }
        sleep(Duration::from_millis(180));

        if let Some(wanted) = window.map(str::trim).filter(|value| !value.is_empty()) {
            let result = unsafe { raise_window(wanted) };
            sleep(Duration::from_millis(80));
            return match result {
                Ok(title) => Ok(json!({ "ok": true, "app": app, "window": title }).to_string()),
                Err(error) => Ok(
                    json!({ "ok": true, "app": app, "window": null, "note": error }).to_string(),
                ),
            };
        }
        Ok(json!({ "ok": true, "app": app }).to_string())
    }

    unsafe fn raise_window(wanted: &str) -> Result<String, String> {
        let (app, _, _) =
            target_context().ok_or_else(|| "The app did not come to the front.".to_string())?;
        let windows = copy_attr(app, "AXWindows");
        CFRelease(app as CFRef);
        let Some(windows) = windows else {
            return Err("This app did not expose any windows.".to_string());
        };
        let needle = wanted.to_lowercase();
        let mut found: Option<AXRef> = None;
        let mut title = String::new();
        if CFGetTypeID(windows) == CFArrayGetTypeID() {
            for index in 0..CFArrayGetCount(windows) {
                let window = CFArrayGetValueAtIndex(windows, index) as AXRef;
                if window.is_null() {
                    continue;
                }
                let current = window_title(window);
                if current.to_lowercase().contains(&needle) {
                    found = Some(window);
                    title = current;
                    break;
                }
            }
        }
        let result = match found {
            Some(window) => {
                let raise = cfstr("AXRaise");
                if !raise.is_null() {
                    AXUIElementPerformAction(window, raise);
                    CFRelease(raise);
                }
                let main = cfstr("AXMain");
                if !main.is_null() {
                    AXUIElementSetAttributeValue(window, main, kCFBooleanTrue);
                    CFRelease(main);
                }
                Ok(title)
            }
            None => Err(format!("No window title contained “{wanted}”.")),
        };
        // The window pointers belong to the array, so release it only after
        // the actions above have finished with them.
        CFRelease(windows);
        result
    }

    fn post(event: *mut c_void) {
        if event.is_null() {
            return;
        }
        unsafe {
            CGEventPost(HID_TAP, event);
            CFRelease(event as CFRef);
        }
    }

    fn mouse_with_flags(kind: u32, point: CGPoint, button: u32, click_state: i64, flags: u64) {
        unsafe {
            let event = CGEventCreateMouseEvent(ptr::null_mut(), kind, point, button);
            if !event.is_null() {
                if click_state > 0 {
                    CGEventSetIntegerValueField(event, CLICK_STATE_FIELD, click_state);
                }
                if flags != 0 {
                    CGEventSetFlags(event, flags);
                }
            }
            post(event);
        }
    }

    fn mouse(kind: u32, point: CGPoint, button: u32, click_state: i64) {
        mouse_with_flags(kind, point, button, click_state, 0);
    }

    #[derive(Default)]
    struct HeldInput {
        keys: Vec<String>,
        button: Option<String>,
    }

    fn held() -> &'static Mutex<HeldInput> {
        static HELD: OnceLock<Mutex<HeldInput>> = OnceLock::new();
        HELD.get_or_init(|| Mutex::new(HeldInput::default()))
    }

    fn canonical_key_name(name: &str) -> String {
        let lower = name.trim().to_lowercase();
        match lower.as_str() {
            "command" | "meta" | "super" | "win" | "⌘" => "cmd".to_string(),
            "alt" | "opt" | "⌥" => "option".to_string(),
            "ctrl" | "ctl" | "⌃" => "control".to_string(),
            "enter" | "ret" | "↩" => "return".to_string(),
            "esc" => "escape".to_string(),
            "backspace" | "bksp" => "delete".to_string(),
            "del" => "forwarddelete".to_string(),
            "rightwin" => "rightcmd".to_string(),
            "rightalt" => "rightoption".to_string(),
            "rightctrl" => "rightcontrol".to_string(),
            "⇧" => "shift".to_string(),
            other => other.to_string(),
        }
    }

    fn modifier_flag(name: &str) -> u64 {
        match canonical_key_name(name).as_str() {
            "cmd" | "rightcmd" => 1 << 20,
            "shift" | "rightshift" => 1 << 17,
            "option" | "rightoption" => 1 << 19,
            "control" | "rightcontrol" => 1 << 18,
            "fn" => 1 << 23,
            _ => 0,
        }
    }

    fn held_flags(state: &HeldInput) -> u64 {
        state
            .keys
            .iter()
            .fold(0, |flags, key| flags | modifier_flag(key))
    }

    fn mouse_button(button: &str) -> Result<(u32, u32, u32), String> {
        match button.trim().to_lowercase().as_str() {
            "left" | "" => Ok((MOUSE_LEFT_DOWN, MOUSE_LEFT_UP, 0)),
            "right" => Ok((MOUSE_RIGHT_DOWN, MOUSE_RIGHT_UP, 1)),
            "middle" => Ok((MOUSE_OTHER_DOWN, MOUSE_OTHER_UP, 2)),
            other => Err(format!(
                "Unknown mouse button “{other}”. Use left, right or middle."
            )),
        }
    }

    fn current_point() -> CGPoint {
        unsafe {
            let event = CGEventCreate(ptr::null_mut());
            if event.is_null() {
                return CGPoint::default();
            }
            let point = CGEventGetLocation(event);
            CFRelease(event as CFRef);
            point
        }
    }

    fn release_all_locked(state: &mut HeldInput) {
        if let Some(button) = state.button.take() {
            if let Ok((_, up, id)) = mouse_button(&button) {
                let point = current_point();
                let flags = held_flags(state);
                mouse_with_flags(up, point, id, 1, flags);
            }
        }
        while let Some(key) = state.keys.pop() {
            let Some(code) = key_code(&key) else { continue };
            let flags = held_flags(state);
            unsafe {
                let event = CGEventCreateKeyboardEvent(ptr::null_mut(), code, false);
                if !event.is_null() {
                    CGEventSetFlags(event, flags);
                    post(event);
                }
            }
        }
    }

    pub fn pointer() -> Result<Value, String> {
        let point = current_point();
        Ok(json!({ "x": point.x, "y": point.y }))
    }

    /// What the user's pointer is on right now: cursor position, the app and
    /// window under it, and the accessibility element at that point.
    pub fn pointed() -> Result<Value, String> {
        let point = current_point();
        unsafe {
            let mut app = String::new();
            let mut window = String::new();
            let mut window_bounds: Option<CGRect> = None;
            let list = CGWindowListCopyWindowInfo(1 | 16, 0);
            if !list.is_null() {
                if CFGetTypeID(list) == CFArrayGetTypeID() {
                    for index in 0..CFArrayGetCount(list).min(200) {
                        let info = CFArrayGetValueAtIndex(list, index) as CFRef;
                        if info.is_null() {
                            continue;
                        }
                        let layer = dict_value(info, "kCGWindowLayer")
                            .and_then(|value| number_of(value))
                            .unwrap_or(-1.0);
                        if layer != 0.0 {
                            continue;
                        }
                        let pid = dict_value(info, "kCGWindowOwnerPID")
                            .and_then(|value| number_of(value))
                            .unwrap_or(0.0) as i32;
                        if pid <= 0 || pid == std::process::id() as i32 {
                            continue;
                        }
                        let owner = dict_value(info, "kCGWindowOwnerName")
                            .and_then(|value| string_of(value))
                            .unwrap_or_default();
                        if owner.is_empty() || owner == "Window Server" || owner == "Dock" {
                            continue;
                        }
                        let mut bounds = CGRect::default();
                        let has_bounds = dict_value(info, "kCGWindowBounds")
                            .map(|value| {
                                CGRectMakeWithDictionaryRepresentation(value, &mut bounds) != 0
                            })
                            .unwrap_or(false);
                        if !has_bounds || bounds.size.width < 20.0 || bounds.size.height < 20.0 {
                            continue;
                        }
                        let inside = point.x >= bounds.origin.x
                            && point.x <= bounds.origin.x + bounds.size.width
                            && point.y >= bounds.origin.y
                            && point.y <= bounds.origin.y + bounds.size.height;
                        if !inside {
                            continue;
                        }
                        app = owner;
                        window = dict_value(info, "kCGWindowName")
                            .and_then(|value| string_of(value))
                            .unwrap_or_default();
                        window_bounds = Some(bounds);
                        break;
                    }
                }
                CFRelease(list);
            }

            let mut role = String::new();
            let mut role_description = String::new();
            let mut title = String::new();
            let mut description = String::new();
            let mut value_text = String::new();
            let mut help = String::new();
            let mut error = String::new();
            if AXIsProcessTrusted() != 0 {
                let system = AXUIElementCreateSystemWide();
                if !system.is_null() {
                    let mut element: AXRef = ptr::null_mut();
                    let copied = AXUIElementCopyElementAtPosition(
                        system,
                        point.x as f32,
                        point.y as f32,
                        &mut element,
                    );
                    if copied == 0 && !element.is_null() {
                        role = attr_string(element, "AXRole").unwrap_or_default();
                        role_description =
                            attr_string(element, "AXRoleDescription").unwrap_or_default();
                        title = attr_string(element, "AXTitle").unwrap_or_default();
                        description =
                            attr_string(element, "AXDescription").unwrap_or_default();
                        help = attr_string(element, "AXHelp").unwrap_or_default();
                        if description.is_empty() {
                            description = attr_string(element, "AXPlaceholderValue")
                                .unwrap_or_default();
                        }
                        if let Some(raw) = copy_attr(element, "AXValue") {
                            value_text = string_of(raw)
                                .or_else(|| {
                                    number_of(raw).map(|number| {
                                        if number.fract() == 0.0 {
                                            format!("{}", number as i64)
                                        } else {
                                            format!("{number}")
                                        }
                                    })
                                })
                                .unwrap_or_default();
                            CFRelease(raw);
                        }
                        CFRelease(element as CFRef);
                    } else {
                        error = format!("Accessibility returned {copied} for this point");
                    }
                    CFRelease(system as CFRef);
                }
            } else {
                error = "Accessibility permission is off, so the element under the pointer cannot be read".to_string();
            }

            Ok(json!({
                "cursor": { "x": point.x, "y": point.y },
                "app": app,
                "window": shorten(&window, 140),
                "windowBounds": window_bounds.map(|bounds| json!({
                    "x": bounds.origin.x,
                    "y": bounds.origin.y,
                    "width": bounds.size.width,
                    "height": bounds.size.height,
                })),
                "role": role,
                "roleDescription": role_description,
                "title": shorten(&title, 300),
                "description": shorten(&description, 300),
                "value": shorten(&value_text, 600),
                "help": shorten(&help, 300),
                "error": error,
            }))
        }
    }

    /// Cua's `signature_arc` ease-in-out (the `steady` timing floor).
    fn ease_in_out_sine(t: f64) -> f64 {
        0.5 - 0.5 * (std::f64::consts::PI * t).cos()
    }

    /// Cua's follow-through bump (see trycua/cua `cua-cursor-motion`).
    fn bump(tau: f64, at: f64) -> f64 {
        let a = (at * 10.0).max(1.5);
        let b = ((1.0 - at) * 10.0).max(1.5);
        let peak = (a / (a + b)).powf(a) * (b / (a + b)).powf(b);
        (tau.powf(a) * (1.0 - tau).powf(b)) / peak
    }

    fn glide_profile(tau: f64, over: f64) -> f64 {
        ease_in_out_sine(tau) + over * bump(tau, 0.82)
    }

    /// Cua's default bezier for a move: 0.16 arc, 0.15 flow, 0.3 handles.
    /// Extrapolates past t = 1 so the follow-through settles onto the target.
    fn signature_arc_point(from: CGPoint, to: CGPoint, t: f64) -> CGPoint {
        let dx = to.x - from.x;
        let dy = to.y - from.y;
        let len = dx.hypot(dy).max(1.0);
        let px = -dy / len;
        let py = dx / len;
        let side = if dx / len >= 0.0 { -1.0 } else { 1.0 };
        let deflection = len * 0.16 * side;
        let flow = (0.15 + 1.0) / 2.0;
        let c1d = deflection * (1.0 - 0.5 * flow);
        let c2d = deflection * (1.0 - 0.5 * (1.0 - flow));
        let c1 = CGPoint {
            x: from.x + dx * 0.3 + px * c1d,
            y: from.y + dy * 0.3 + py * c1d,
        };
        let c2 = CGPoint {
            x: to.x - dx * 0.3 + px * c2d,
            y: to.y - dy * 0.3 + py * c2d,
        };
        let v = 1.0 - t;
        let a = v * v * v;
        let b = 3.0 * v * v * t;
        let c = 3.0 * v * t * t;
        let d = t * t * t;
        CGPoint {
            x: a * from.x + b * c1.x + c * c2.x + d * to.x,
            y: a * from.y + b * c1.y + c * c2.y + d * to.y,
        }
    }

    fn post_move(point: CGPoint) {
        unsafe {
            CGWarpMouseCursorPosition(point);
        }
        mouse(MOUSE_MOVED, point, 0, 0);
    }

    /// Moves the real pointer along Cua's arc at 120 Hz with a short 120 ms
    /// floor so clicks keep up with speech. A click lands after this finishes.
    fn smooth_move_to(target: CGPoint) {
        let from = current_point();
        let distance = (target.x - from.x).hypot(target.y - from.y);
        if distance < 1.0 {
            return;
        }
        let ms = (70.0 + 70.0 * (distance / 24.0 + 1.0).log2()).clamp(90.0, 420.0).max(120.0);
        let over = 0.018_f64.min(8.0 / distance.max(1.0));
        let steps = ((ms / 8.0).ceil() as usize).max(2);
        for step in 1..=steps {
            let tau = step as f64 / steps as f64;
            let point = signature_arc_point(from, target, glide_profile(tau, over));
            post_move(point);
            sleep(Duration::from_millis(8));
        }
        post_move(target);
    }

    pub fn move_to(x: f64, y: f64) -> Result<(), String> {
        need_trust()?;
        smooth_move_to(CGPoint { x, y });
        Ok(())
    }

    /// Moves straight to the point with no arc and no delay. Used for drag
    /// frames so a drag lasts the time it was given.
    pub fn move_to_fast(x: f64, y: f64) -> Result<(), String> {
        need_trust()?;
        post_move(CGPoint { x, y });
        Ok(())
    }

    pub fn click(x: f64, y: f64, button: &str, count: u32) -> Result<(), String> {
        need_trust()?;
        let point = CGPoint { x, y };
        let right = button.eq_ignore_ascii_case("right");
        let middle = button.eq_ignore_ascii_case("middle");
        let (down, up, id) = if right {
            (MOUSE_RIGHT_DOWN, MOUSE_RIGHT_UP, 1)
        } else if middle {
            (MOUSE_OTHER_DOWN, MOUSE_OTHER_UP, 2)
        } else {
            (MOUSE_LEFT_DOWN, MOUSE_LEFT_UP, 0)
        };
        let here = current_point();
        if (here.x - point.x).hypot(here.y - point.y) > 2.0 {
            smooth_move_to(point);
        } else {
            unsafe {
                CGWarpMouseCursorPosition(point);
                mouse(MOUSE_MOVED, point, id, 0);
            }
        }
        let clicks = count.clamp(1, 3);
        for index in 1..=clicks {
            mouse(down, point, id, index as i64);
            sleep(Duration::from_millis(18));
            mouse(up, point, id, index as i64);
            if index < clicks {
                sleep(Duration::from_millis(70));
            }
        }
        Ok(())
    }

    pub fn scroll(dx: f64, dy: f64) -> Result<(), String> {
        need_trust()?;
        let vertical = -dy.round().clamp(-40.0, 40.0) as i32;
        let horizontal = -dx.round().clamp(-40.0, 40.0) as i32;
        unsafe {
            let event = CGEventCreateScrollWheelEvent(ptr::null_mut(), 1, 2, vertical, horizontal);
            post(event);
        }
        Ok(())
    }

    pub fn type_text(text: &str) -> Result<(), String> {
        need_trust()?;
        if text.is_empty() {
            return Ok(());
        }
        let chars: Vec<char> = text.chars().take(4_000).collect();
        for character in chars {
            let mut units: Vec<u16> = character.to_string().encode_utf16().collect();
            unsafe {
                let down = CGEventCreateKeyboardEvent(ptr::null_mut(), 0, true);
                if !down.is_null() {
                    CGEventKeyboardSetUnicodeString(down, units.len(), units.as_mut_ptr());
                    post(down);
                }
                let up = CGEventCreateKeyboardEvent(ptr::null_mut(), 0, false);
                if !up.is_null() {
                    CGEventKeyboardSetUnicodeString(up, units.len(), units.as_mut_ptr());
                    post(up);
                }
            }
            sleep(Duration::from_millis(4));
        }
        Ok(())
    }

    fn key_code(name: &str) -> Option<u16> {
        let lower = name.trim().to_lowercase();
        let special = match lower.as_str() {
            "return" | "enter" => 36,
            "tab" => 48,
            "escape" | "esc" => 53,
            "space" => 49,
            "delete" | "backspace" => 51,
            "forwarddelete" | "forward delete" | "del" => 117,
            "up" | "arrowup" => 126,
            "down" | "arrowdown" => 125,
            "left" | "arrowleft" => 123,
            "right" | "arrowright" => 124,
            "home" => 115,
            "end" => 119,
            "pageup" | "page up" => 116,
            "pagedown" | "page down" => 121,
            "f1" => 122,
            "f2" => 120,
            "f3" => 99,
            "f4" => 118,
            "f5" => 96,
            "f6" => 97,
            "f7" => 98,
            "f8" => 100,
            "f9" => 101,
            "f10" => 109,
            "f11" => 103,
            "f12" => 111,
            "," => 43,
            "." => 47,
            "/" => 44,
            ";" => 41,
            "'" => 39,
            "[" => 33,
            "]" => 30,
            "-" => 27,
            "=" => 24,
            "\\" => 42,
            "`" => 50,
            "cmd" | "command" | "meta" | "super" | "win" => 55,
            "shift" => 56,
            "option" | "alt" | "opt" => 58,
            "control" | "ctrl" => 59,
            "fn" => 63,
            "rightcmd" => 54,
            "rightshift" => 60,
            "rightoption" => 61,
            "rightcontrol" => 62,
            _ => {
                if lower.chars().count() == 1 {
                    let character = lower.chars().next().unwrap();
                    match character {
                        'a' => 0,
                        's' => 1,
                        'd' => 2,
                        'f' => 3,
                        'h' => 4,
                        'g' => 5,
                        'z' => 6,
                        'x' => 7,
                        'c' => 8,
                        'v' => 9,
                        'b' => 11,
                        'q' => 12,
                        'w' => 13,
                        'e' => 14,
                        'r' => 15,
                        'y' => 16,
                        't' => 17,
                        '1' => 18,
                        '2' => 19,
                        '3' => 20,
                        '4' => 21,
                        '6' => 22,
                        '5' => 23,
                        '9' => 25,
                        '7' => 26,
                        '8' => 28,
                        '0' => 29,
                        'o' => 31,
                        'u' => 32,
                        'i' => 34,
                        'p' => 35,
                        'l' => 37,
                        'j' => 38,
                        'k' => 40,
                        'n' => 45,
                        'm' => 46,
                        _ => return None,
                    }
                } else {
                    return None;
                }
            }
        };
        Some(special)
    }

    pub fn key(name: &str, modifiers: Vec<String>) -> Result<(), String> {
        need_trust()?;
        // Models write a shortcut as one value ("cmd+shift+s") as often as
        // they use the modifiers list. Accept both instead of failing on the
        // whole chord.
        let mut parts: Vec<String> = name
            .split('+')
            .map(|part| part.trim().to_string())
            .filter(|part| !part.is_empty())
            .collect();
        let mut modifiers = modifiers;
        let key_name = if parts.len() > 1 {
            let last = parts.pop().unwrap_or_default();
            modifiers.extend(parts);
            last
        } else {
            name.trim().to_string()
        };
        let code = key_code(&key_name).ok_or_else(|| {
            format!(
                "Unknown key “{key_name}”. Use Return, Tab, Escape, Space, Delete, arrows, F1–F12, or a letter or digit."
            )
        })?;
        let mut flags: u64 = 0;
        for modifier in modifiers {
            match modifier.trim().to_lowercase().as_str() {
                "cmd" | "command" | "meta" => flags |= 1 << 20,
                "shift" => flags |= 1 << 17,
                "alt" | "option" | "opt" => flags |= 1 << 19,
                "ctrl" | "control" => flags |= 1 << 18,
                "" => {}
                other => {
                    return Err(format!(
                        "Unknown modifier “{other}”. Use cmd, shift, alt or ctrl."
                    ))
                }
            }
        }
        unsafe {
            let down = CGEventCreateKeyboardEvent(ptr::null_mut(), code, true);
            if !down.is_null() {
                CGEventSetFlags(down, flags);
                post(down);
            }
            sleep(Duration::from_millis(22));
            let up = CGEventCreateKeyboardEvent(ptr::null_mut(), code, false);
            if !up.is_null() {
                CGEventSetFlags(up, flags);
                post(up);
            }
        }
        Ok(())
    }

    /// The process that owns a window of the named app. Used for background
    /// typing, where events go straight to that app and never touch the
    /// user's own pointer or front window.
    fn owner_pid(name: &str) -> Option<i32> {
        let wanted = name.trim().to_lowercase();
        if wanted.is_empty() {
            return None;
        }
        let aliases: [(&str, &str); 6] = [
            ("chrome", "chrome"),
            ("vscode", "code"),
            ("vs code", "code"),
            ("visual studio code", "code"),
            ("text editor", "textedit"),
            ("textedit", "textedit"),
        ];
        let mut needle = wanted.clone();
        for (key, value) in aliases.iter() {
            if wanted == *key || wanted.contains(*key) {
                needle = (*value).to_string();
                break;
            }
        }
        let needle = needle.as_str();
        unsafe {
            let list = CGWindowListCopyWindowInfo(0, 0);
            if list.is_null() {
                return None;
            }
            let mut found = None;
            if CFGetTypeID(list) == CFArrayGetTypeID() {
                let total = CFArrayGetCount(list).min(400);
                for index in 0..total {
                    let info = CFArrayGetValueAtIndex(list, index) as CFRef;
                    if info.is_null() {
                        continue;
                    }
                    let owner = dict_value(info, "kCGWindowOwnerName")
                        .and_then(|value| string_of(value))
                        .unwrap_or_default()
                        .to_lowercase();
                    let pid = dict_value(info, "kCGWindowOwnerPID")
                        .and_then(|value| number_of(value))
                        .unwrap_or(0.0) as i32;
                    if pid <= 0 || owner.is_empty() {
                        continue;
                    }
                    if owner == needle
                        || owner.contains(needle)
                        || needle.contains(owner.as_str())
                    {
                        found = Some(pid);
                        break;
                    }
                }
            }
            CFRelease(list);
            found
        }
    }

    fn post_to(pid: Option<i32>, event: *mut c_void) {
        if event.is_null() {
            return;
        }
        unsafe {
            match pid {
                Some(target) => CGEventPostToPid(target, event),
                None => CGEventPost(HID_TAP, event),
            }
            CFRelease(event as CFRef);
        }
    }

    /// Types into an app without moving the user's pointer or focus.
    pub fn bg_type(app: &str, text: &str) -> Result<(), String> {
        need_trust()?;
        let pid = owner_pid(app)
            .ok_or_else(|| format!("{app} is not open. Open it first, then add text."))?;
        if text.is_empty() {
            return Ok(());
        }
        let chars: Vec<char> = text.chars().take(4_000).collect();
        for character in chars {
            let mut units: Vec<u16> = character.to_string().encode_utf16().collect();
            unsafe {
                let down = CGEventCreateKeyboardEvent(ptr::null_mut(), 0, true);
                if !down.is_null() {
                    CGEventKeyboardSetUnicodeString(down, units.len(), units.as_mut_ptr());
                    post_to(Some(pid), down);
                }
                let up = CGEventCreateKeyboardEvent(ptr::null_mut(), 0, false);
                if !up.is_null() {
                    CGEventKeyboardSetUnicodeString(up, units.len(), units.as_mut_ptr());
                    post_to(Some(pid), up);
                }
            }
            sleep(Duration::from_millis(6));
        }
        Ok(())
    }

    /// Sends one key or chord to an app without moving the user's pointer.
    pub fn bg_key(app: &str, name: &str, modifiers: Vec<String>) -> Result<(), String> {
        need_trust()?;
        let pid = owner_pid(app)
            .ok_or_else(|| format!("{app} is not open. Open it first, then send the key."))?;
        let mut parts: Vec<String> = name
            .split('+')
            .map(|part| part.trim().to_string())
            .filter(|part| !part.is_empty())
            .collect();
        let mut modifiers = modifiers;
        let key_name = if parts.len() > 1 {
            let last = parts.pop().unwrap_or_default();
            modifiers.extend(parts);
            last
        } else {
            name.trim().to_string()
        };
        let code = key_code(&key_name).ok_or_else(|| format!("Unknown key “{key_name}”."))?;
        let mut flags: u64 = 0;
        for modifier in modifiers {
            match modifier.trim().to_lowercase().as_str() {
                "cmd" | "command" | "meta" | "primary" => flags |= 1 << 20,
                "shift" => flags |= 1 << 17,
                "alt" | "option" | "opt" => flags |= 1 << 19,
                "ctrl" | "control" => flags |= 1 << 18,
                "" => {}
                other => {
                    return Err(format!(
                        "Unknown modifier “{other}”. Use cmd, shift, alt or ctrl."
                    ))
                }
            }
        }
        unsafe {
            let down = CGEventCreateKeyboardEvent(ptr::null_mut(), code, true);
            if !down.is_null() {
                CGEventSetFlags(down, flags);
                post_to(Some(pid), down);
            }
            sleep(Duration::from_millis(22));
            let up = CGEventCreateKeyboardEvent(ptr::null_mut(), code, false);
            if !up.is_null() {
                CGEventSetFlags(up, flags);
                post_to(Some(pid), up);
            }
        }
        Ok(())
    }

    /// Presses the control under a screen point in a background app through
    /// Accessibility, so the user's own pointer and focus stay where they are.
    pub fn bg_click(app: &str, x: f64, y: f64) -> Result<(), String> {
        need_trust()?;
        let pid = owner_pid(app)
            .ok_or_else(|| format!("{app} is not open. Open it first, then click inside it."))?;
        unsafe {
            let root = AXUIElementCreateApplication(pid);
            if root.is_null() {
                return Err(format!("Could not reach {app}."));
            }
            let mut element: AXRef = ptr::null_mut();
            let copied = AXUIElementCopyElementAtPosition(root, x as f32, y as f32, &mut element);
            if copied != 0 || element.is_null() {
                CFRelease(root as CFRef);
                return Err(format!(
                    "{app} has no accessible control at {}, {}. Use the screen tool to bring it forward and click, or an app_bridge control.",
                    x.round(),
                    y.round()
                ));
            }
            let press = cfstr("AXPress");
            let pressed = AXUIElementPerformAction(element, press);
            CFRelease(press);
            CFRelease(element as CFRef);
            CFRelease(root as CFRef);
            if pressed != 0 {
                return Err(format!(
                    "{app} did not accept a background press at {}, {}. Bring it forward for a real click.",
                    x.round(),
                    y.round()
                ));
            }
        }
        Ok(())
    }

    /// Holds one key down. Repeated holds of the same key do nothing, as in
    /// Freefall's HeldState.
    pub fn hold(name: &str) -> Result<(), String> {
        need_trust()?;
        let key = canonical_key_name(name);
        let Some(code) = key_code(&key) else {
            return Err(format!(
                "Unknown key “{name}”. Use a letter, digit, F1–F12, a modifier, or a named key."
            ));
        };
        let mut state = held()
            .lock()
            .map_err(|_| "Could not read held keys.".to_string())?;
        if state.keys.iter().any(|item| item == &key) {
            return Ok(());
        }
        state.keys.push(key);
        let flags = held_flags(&state);
        unsafe {
            let event = CGEventCreateKeyboardEvent(ptr::null_mut(), code, true);
            if !event.is_null() {
                CGEventSetFlags(event, flags);
                post(event);
            }
        }
        Ok(())
    }

    /// Releases one held key, or every held input when named "all".
    pub fn release(name: &str) -> Result<(), String> {
        need_trust()?;
        let key = canonical_key_name(name);
        let mut state = held()
            .lock()
            .map_err(|_| "Could not read held keys.".to_string())?;
        if key == "all" {
            release_all_locked(&mut state);
            return Ok(());
        }
        let Some(position) = state.keys.iter().position(|item| item == &key) else {
            return Ok(());
        };
        let removed = state.keys.remove(position);
        let flags = held_flags(&state);
        if let Some(code) = key_code(&removed) {
            unsafe {
                let event = CGEventCreateKeyboardEvent(ptr::null_mut(), code, false);
                if !event.is_null() {
                    CGEventSetFlags(event, flags);
                    post(event);
                }
            }
        }
        Ok(())
    }

    /// Holds one mouse button down at the pointer.
    pub fn hold_mouse(button: &str) -> Result<(), String> {
        need_trust()?;
        let (down, _up, id) = mouse_button(button)?;
        let label = if button.trim().is_empty() {
            "left".to_string()
        } else {
            button.trim().to_lowercase()
        };
        let mut state = held()
            .lock()
            .map_err(|_| "Could not read held keys.".to_string())?;
        if state.button.is_some() {
            return Ok(());
        }
        state.button = Some(label);
        let point = current_point();
        let flags = held_flags(&state);
        mouse_with_flags(down, point, id, 1, flags);
        Ok(())
    }

    /// Releases the mouse button held by `hold_mouse`.
    pub fn release_mouse() -> Result<(), String> {
        need_trust()?;
        let mut state = held()
            .lock()
            .map_err(|_| "Could not read held keys.".to_string())?;
        let Some(button) = state.button.take() else {
            return Ok(());
        };
        let (_, up, id) = mouse_button(&button)?;
        let point = current_point();
        let flags = held_flags(&state);
        mouse_with_flags(up, point, id, 1, flags);
        Ok(())
    }

    /// Releases every held key and mouse button.
    pub fn release_all() -> Result<(), String> {
        need_trust()?;
        let mut state = held()
            .lock()
            .map_err(|_| "Could not read held keys.".to_string())?;
        release_all_locked(&mut state);
        Ok(())
    }

    /// The CGWindowID of the front window, matched by owner, title and frame.
    unsafe fn window_number(pid: i32, title: &str, frame: CGRect) -> Option<u32> {
        let list = CGWindowListCopyWindowInfo(1 | 16, 0);
        if list.is_null() {
            return None;
        }
        let mut by_title: Option<u32> = None;
        let mut found = None;
        if CFGetTypeID(list) == CFArrayGetTypeID() {
            for index in 0..CFArrayGetCount(list).min(160) {
                let info = CFArrayGetValueAtIndex(list, index) as CFRef;
                if info.is_null() {
                    continue;
                }
                let owner = dict_value(info, "kCGWindowOwnerPID")
                    .and_then(|value| number_of(value))
                    .unwrap_or(0.0) as i32;
                if owner != pid {
                    continue;
                }
                let layer = dict_value(info, "kCGWindowLayer")
                    .and_then(|value| number_of(value))
                    .unwrap_or(-1.0);
                if layer != 0.0 {
                    continue;
                }
                let number = dict_value(info, "kCGWindowNumber")
                    .and_then(|value| number_of(value))
                    .unwrap_or(0.0) as u32;
                if number == 0 {
                    continue;
                }
                let name = dict_value(info, "kCGWindowName")
                    .and_then(|value| string_of(value))
                    .unwrap_or_default();
                let mut bounds = CGRect::default();
                let has_bounds = dict_value(info, "kCGWindowBounds")
                    .map(|value| CGRectMakeWithDictionaryRepresentation(value, &mut bounds) != 0)
                    .unwrap_or(false);
                if has_bounds
                    && frame.size.width > 1.0
                    && (bounds.origin.x - frame.origin.x).abs() < 3.0
                    && (bounds.origin.y - frame.origin.y).abs() < 3.0
                    && (bounds.size.width - frame.size.width).abs() < 3.0
                    && (bounds.size.height - frame.size.height).abs() < 3.0
                {
                    found = Some(number);
                    break;
                }
                if by_title.is_none() && !title.is_empty() && name.eq_ignore_ascii_case(title) {
                    by_title = Some(number);
                }
            }
        }
        CFRelease(list);
        found.or(by_title)
    }

    /// A fresh picture of the whole display, plus the front window.
    ///
    /// Every visible app and every stacked window is in one picture, so the
    /// model can see and point at anything on screen, not only the front
    /// window. The floating card and pointer overlay hide for the moment of
    /// capture, so the image is what the user sees.
    pub fn snapshot(app: &tauri::AppHandle) -> Result<String, String> {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let bytes = crate::capture_desktop_jpeg(app)?;
        unsafe {
            let display = CGDisplayBounds(CGMainDisplayID());
            let target = target_root().ok();
            let has_front = target.is_some();
            let (name, title, point, size) = match target {
                Some((root, _pid, title, name)) => {
                    let point = point_attr(root, "AXPosition").unwrap_or_default();
                    let size = size_attr(root, "AXSize").unwrap_or_default();
                    CFRelease(root as CFRef);
                    (name, title, point, size)
                }
                None => (
                    "the screen".to_string(),
                    String::new(),
                    CGPoint {
                        x: display.origin.x,
                        y: display.origin.y,
                    },
                    CGSize {
                        width: display.size.width,
                        height: display.size.height,
                    },
                ),
            };
            let mut payload = json!({
                "app": name,
                "window": title,
                "x": display.origin.x,
                "y": display.origin.y,
                "width": display.size.width,
                "height": display.size.height,
                "image": STANDARD.encode(bytes),
            });
            if has_front && size.width > 1.0 && size.height > 1.0 {
                payload["front"] = json!({
                    "app": name,
                    "window": title,
                    "x": point.x,
                    "y": point.y,
                    "width": size.width,
                    "height": size.height,
                });
            }
            Ok(payload.to_string())
        }
    }

    pub fn press(path: &str) -> Result<String, String> {
        need_trust()?;
        unsafe {
            let (root, _, _, _) = target_root()?;
            let element = resolve_path(root, path);
            CFRelease(root as CFRef);
            let element = element.ok_or_else(|| {
                "That control is no longer on screen. Take a fresh snapshot and use the new ref."
                    .to_string()
            })?;
            let title = attr_string(element, "AXTitle")
                .or_else(|| attr_string(element, "AXValue"))
                .unwrap_or_default();
            let action = cfstr("AXPress");
            let status = if action.is_null() {
                -1
            } else {
                let value = AXUIElementPerformAction(element, action);
                CFRelease(action);
                value
            };
            CFRelease(element as CFRef);
            if status == 0 {
                Ok(if title.is_empty() {
                    "Pressed the control.".to_string()
                } else {
                    format!("Pressed “{}”.", shorten(&title, 80))
                })
            } else {
                Err("This control does not support a direct press; click it by ref instead."
                    .to_string())
            }
        }
    }

    pub fn focus_element(path: &str) -> Result<(), String> {
        need_trust()?;
        unsafe {
            let (root, _, _, _) = target_root()?;
            let element = resolve_path(root, path);
            CFRelease(root as CFRef);
            let element = element.ok_or_else(|| {
                "That control is no longer on screen. Take a fresh snapshot and use the new ref."
                    .to_string()
            })?;
            let attribute = cfstr("AXFocused");
            let status = if attribute.is_null() {
                -1
            } else {
                let value = AXUIElementSetAttributeValue(element, attribute, kCFBooleanTrue);
                CFRelease(attribute);
                value
            };
            CFRelease(element as CFRef);
            if status == 0 {
                Ok(())
            } else {
                Err("This control cannot take keyboard focus directly.".to_string())
            }
        }
    }

    pub fn set_text(path: &str, text: &str) -> Result<(), String> {
        need_trust()?;
        unsafe {
            let (root, _, _, _) = target_root()?;
            let element = resolve_path(root, path);
            CFRelease(root as CFRef);
            let element = element.ok_or_else(|| {
                "That control is no longer on screen. Take a fresh snapshot and use the new ref."
                    .to_string()
            })?;
            let attribute = cfstr("AXValue");
            let value = cfstr(text);
            let status = if attribute.is_null() || value.is_null() {
                -1
            } else {
                let result = AXUIElementSetAttributeValue(element, attribute, value);
                let focus = cfstr("AXFocused");
                if !focus.is_null() {
                    AXUIElementSetAttributeValue(element, focus, kCFBooleanTrue);
                    CFRelease(focus);
                }
                result
            };
            if !attribute.is_null() {
                CFRelease(attribute);
            }
            if !value.is_null() {
                CFRelease(value);
            }
            CFRelease(element as CFRef);
            if status == 0 {
                Ok(())
            } else {
                Err("This field does not accept a value directly; click it and type instead."
                    .to_string())
            }
        }
    }

    pub fn drag(from_x: f64, from_y: f64, to_x: f64, to_y: f64) -> Result<(), String> {
        need_trust()?;
        let start = CGPoint {
            x: from_x,
            y: from_y,
        };
        let end = CGPoint { x: to_x, y: to_y };
        let here = current_point();
        if (here.x - start.x).hypot(here.y - start.y) > 2.0 {
            smooth_move_to(start);
        }
        unsafe {
            post_move(start);
            mouse(MOUSE_LEFT_DOWN, start, 0, 1);
        }
        // Drag along the same arc over about 500 ms with an ease in and out.
        // It starts from the control point under the press, not the screen
        // corner or the old pointer position.
        let steps = 64;
        for step in 1..=steps {
            let tau = step as f64 / steps as f64;
            let point = signature_arc_point(start, end, ease_in_out_sine(tau));
            unsafe {
                CGWarpMouseCursorPosition(point);
            }
            mouse(6, point, 0, 1);
            sleep(Duration::from_millis(8));
        }
        unsafe {
            CGWarpMouseCursorPosition(end);
        }
        mouse(6, end, 0, 1);
        mouse(MOUSE_LEFT_UP, end, 0, 1);
        Ok(())
    }
}
