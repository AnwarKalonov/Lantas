use std::path::{Component, Path, PathBuf};

fn target(root: &str, relative: &str) -> Result<PathBuf, String> {
    if root.trim().is_empty() {
        return Err("Open a folder first.".into());
    }
    if relative.trim().is_empty() {
        return Err("A path is required.".into());
    }
    let rel = Path::new(relative);
    if rel.is_absolute()
        || rel.components().any(|part| {
            matches!(
                part,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err("That path leaves the open folder.".into());
    }
    Ok(PathBuf::from(root).join(rel))
}

/// Makes a new empty project folder under `parent` (default ~/Desktop) and
/// returns its full path. The name becomes one folder segment.
#[tauri::command]
pub fn project_create(name: String, parent: Option<String>) -> Result<String, String> {
    let clean: String = name
        .trim()
        .chars()
        .map(|c| {
            if "/\\:*?\"<>|".contains(c) || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let clean = clean.trim_matches(|c: char| c == '.' || c == ' ').to_string();
    if clean.is_empty() {
        return Err("Give the project a name.".into());
    }
    let home = std::env::var("HOME")
        .map_err(|_| "No home folder is set on this machine.".to_string())?;
    let base = match parent.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some("~") => PathBuf::from(&home),
        Some(p) if p.starts_with("~/") => PathBuf::from(&home).join(&p[2..]),
        Some(p) if p.starts_with('/') => PathBuf::from(p),
        Some(p) => PathBuf::from(&home).join(p),
        None => PathBuf::from(&home).join("Desktop"),
    };
    let root = base.join(&clean);
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("Could not create {}: {error}", root.display()))?;
    Ok(root.display().to_string())
}

#[tauri::command]
pub fn workspace_create_dir(root: String, path: String) -> Result<(), String> {
    let target = target(&root, &path)?;
    std::fs::create_dir_all(&target).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn workspace_create_file(root: String, path: String, text: String) -> Result<(), String> {
    let target = target(&root, &path)?;
    if target.exists() {
        return Err("A file or folder already exists at that path.".into());
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::write(&target, text).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn workspace_rename(root: String, from: String, to: String) -> Result<(), String> {
    let source = target(&root, &from)?;
    let destination = target(&root, &to)?;
    if destination.exists() {
        return Err("Something already exists at that path.".into());
    }
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    std::fs::rename(&source, &destination).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn workspace_delete(root: String, path: String) -> Result<(), String> {
    let target = target(&root, &path)?;
    if target == PathBuf::from(&root) {
        return Err("Refusing to delete the open folder.".into());
    }
    if target.is_dir() {
        std::fs::remove_dir_all(&target).map_err(|error| error.to_string())
    } else {
        std::fs::remove_file(&target).map_err(|error| error.to_string())
    }
}
