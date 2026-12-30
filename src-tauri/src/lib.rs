mod bookmarks;
mod boring_notch;
mod bridge;
mod clipboard;
mod safety;
mod control;
mod demo;
mod git;
mod kokoro;
mod lantas_live;
mod local_models;
mod mcp_stdio;
mod notch;
mod opencode;
mod permissions;
mod terminal;
mod trellis;
mod vscode;
mod wipe;
mod workspace;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

/// Bumped by every pointer-through request so an older timer cannot switch
/// mouse events back on in the middle of a newer action.
/// Set only by the menu bar's Quit item. Closing the main window hides it;
/// the process (and the notch) keeps running until this is true.
pub static QUIT_APP: AtomicBool = AtomicBool::new(false);

pub fn quit_app(app: &tauri::AppHandle) {
    QUIT_APP.store(true, Ordering::SeqCst);
    boring_notch::shutdown();
    app.exit(0);
}

use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

/// A normal macOS Safari agent string. WKWebView's default agent names the app,
/// which Google treats as an unusual client and answers with a captcha wall.
const BROWSER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";

/// If Google still answers with its captcha wall, continue the same search on
/// DuckDuckGo instead of showing a dead end.
const SEARCH_RECOVERY: &str = r#"
(() => {
  const rescue = () => {
    try {
      const host = location.hostname;
      if (!/(^|\.)google\.[a-z.]+$/.test(host)) return;
      const blocked =
        location.pathname.indexOf('/sorry/') === 0 ||
        !!document.querySelector('#captcha-form, form[action*="sorry"], iframe[src*="recaptcha"]');
      if (!blocked) return;
      const q = new URLSearchParams(location.search).get('q') || '';
      location.replace(q ? 'https://duckduckgo.com/?q=' + encodeURIComponent(q) : 'https://duckduckgo.com');
    } catch (error) {}
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', rescue, { once: true });
  } else {
    rescue();
  }
  window.setTimeout(rescue, 1200);
})();
"#;

// Screen Recording is a user-granted macOS permission, and an app that has
// never asked is not even listed in System Settings, so there is no switch for
// the user to turn on. `CGRequestScreenCaptureAccess` is the only call that
// adds Lantas to that list and shows the system prompt.
#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}

/// Last answer from a real capture probe. `CGPreflightScreenCaptureAccess`
/// caches its first answer inside the process, so a grant made while Lantas
/// is open can read as false forever. A tiny real capture is the truth.
#[cfg(target_os = "macos")]
static SCREEN_PROBE_CACHE: std::sync::Mutex<Option<(std::time::Instant, bool)>> =
    std::sync::Mutex::new(None);

#[cfg(target_os = "macos")]
fn probe_screen_access() -> bool {
    if let Ok(cache) = SCREEN_PROBE_CACHE.lock() {
        if let Some((at, value)) = *cache {
            if at.elapsed() < std::time::Duration::from_millis(1200) {
                return value;
            }
        }
    }
    let path = std::env::temp_dir().join(format!("lantas-probe-{}.jpg", std::process::id()));
    let ok = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", "-t", "jpg", "-R0,0,8,8"])
        .arg(&path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
        && std::fs::metadata(&path)
            .map(|meta| meta.len() > 0)
            .unwrap_or(false);
    let _ = std::fs::remove_file(&path);
    if let Ok(mut cache) = SCREEN_PROBE_CACHE.lock() {
        *cache = Some((std::time::Instant::now(), ok));
    }
    ok
}

/// Registers Lantas with the Screen Recording pane and asks once. Returns
/// whether macOS granted access immediately; when it returns false the switch
/// is waiting in System Settings for the user.
#[tauri::command]
fn screen_request_permission() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let asked = unsafe { CGRequestScreenCaptureAccess() };
        if let Ok(mut cache) = SCREEN_PROBE_CACHE.lock() {
            *cache = None;
        }
        return Ok(asked || probe_screen_access());
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Screen Recording permission is macOS-only.".to_string())
    }
}

/// Whether this process can capture the screen right now.
#[tauri::command]
fn screen_permission() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let preflight = unsafe { CGPreflightScreenCaptureAccess() };
        return Ok(preflight || probe_screen_access());
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Screen Recording permission is macOS-only.".to_string())
    }
}

/// Clears the old Screen Recording entry for Lantas and asks again.
///
/// macOS ties the switch to the exact signed copy of the app. After an update
/// the old switch can stay on while the new copy is refused. Resetting the
/// entry gives macOS a clean switch for the copy that is running now.
#[tauri::command]
fn screen_reset_permission() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let bundle_id = option_env!("LANTAS_BUNDLE_ID").unwrap_or("app.lantas.desktop");
        let _ = std::process::Command::new("/usr/bin/tccutil")
            .args(["reset", "ScreenCapture", bundle_id])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        if let Ok(mut cache) = SCREEN_PROBE_CACHE.lock() {
            *cache = None;
        }
        let asked = unsafe { CGRequestScreenCaptureAccess() };
        Ok(asked || probe_screen_access())
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Screen Recording permission is macOS-only.".to_string())
    }
}

/// Reveals Lantas.app in Finder, so it can be dragged onto the permission list
/// on macOS versions that do not add it from the request alone.
#[tauri::command]
fn reveal_app() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let exe = std::env::current_exe()
            .map_err(|error| format!("Could not find the app: {error}"))?;
        let mut bundle = exe.clone();
        for ancestor in exe.ancestors() {
            if ancestor.extension().and_then(|value| value.to_str()) == Some("app") {
                bundle = ancestor.to_path_buf();
                break;
            }
        }
        let status = std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(&bundle)
            .status()
            .map_err(|error| format!("Could not open Finder: {error}"))?;
        if status.success() {
            return Ok(());
        }
        return Err("Finder did not open.".to_string());
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Finder is macOS-only.".to_string())
    }
}

/// Finds an installed app by a loose name.
///
/// `open -a "logi options"` fails when the bundle is “Logi Options+”, and the
/// user should not have to spell the bundle name. Compare alphanumeric-only
/// names and keep the shortest bundle that contains the request.
#[cfg(target_os = "macos")]
fn normalize_app_name(value: &str) -> String {
    value
        .trim_end_matches(".app")
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .flat_map(|character| character.to_lowercase())
        .collect()
}

#[cfg(target_os = "macos")]
fn scan_apps(
    dir: &std::path::Path,
    needle: &str,
    best: &mut Option<(usize, std::path::PathBuf)>,
    depth: usize,
) {
    if depth > 2 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) == Some("app") {
            let name = path
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("");
            let normalized = normalize_app_name(name);
            if !normalized.is_empty() && normalized.contains(needle) {
                let score = normalized.len();
                if best.as_ref().map(|(size, _)| score < *size).unwrap_or(true) {
                    *best = Some((score, path));
                }
            }
        } else if path.is_dir() {
            scan_apps(&path, needle, best, depth + 1);
        }
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn resolve_app(name: &str) -> Option<std::path::PathBuf> {
    let needle = normalize_app_name(name);
    if needle.is_empty() {
        return None;
    }
    let mut best: Option<(usize, std::path::PathBuf)> = None;
    for root in [
        "/Applications",
        "/Applications/Utilities",
        "/System/Applications",
        "/System/Applications/Utilities",
    ] {
        scan_apps(std::path::Path::new(root), &needle, &mut best, 0);
    }
    if let Some(home) = std::env::var_os("HOME") {
        scan_apps(
            &std::path::PathBuf::from(home).join("Applications"),
            &needle,
            &mut best,
            0,
        );
    }
    best.map(|(_, path)| path)
}

/// Finds a name inside one folder, ignoring case, with a prefix/substring
/// fallback. Used to open “Projects” from the Desktop even when Spotlight has
/// not indexed it (or is turned off).
#[cfg(target_os = "macos")]
fn find_entry(dir: &std::path::Path, name: &str) -> Option<std::path::PathBuf> {
    let wanted = name.trim().to_lowercase();
    if wanted.is_empty() {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut partial: Option<std::path::PathBuf> = None;
    for entry in entries.flatten() {
        let path = entry.path();
        let label = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_lowercase();
        if label == wanted {
            return Some(path);
        }
        if partial.is_none() && !label.is_empty() && label.contains(&wanted) {
            partial = Some(path);
        }
    }
    partial
}

/// The Windows names people still use for the Mac app that does the same job.
/// “Open Notepad” is a reasonable request in any chat; on a Mac it means
/// TextEdit, not a failed app lookup.
#[cfg(target_os = "macos")]
fn app_alias(name: &str) -> String {
    match name.trim().to_lowercase().as_str() {
        "notepad" | "note pad" | "wordpad" | "textedit" | "text edit" => "TextEdit".to_string(),
        "explorer" | "file explorer" | "windows explorer" | "files" => "Finder".to_string(),
        "cmd" | "command prompt" | "powershell" | "shell" => "Terminal".to_string(),
        "calc" => "Calculator".to_string(),
        "vscode" | "vs code" | "visual studio code" | "code editor" => {
            "Visual Studio Code".to_string()
        }
        "chrome" | "google chrome" => "Google Chrome".to_string(),
        // Every Mac has Safari; “open the browser” should never fail because
        // Chrome happens not to be installed.
        "browser" | "web browser" | "default browser" => "Safari".to_string(),
        "edge" | "microsoft edge" => "Microsoft Edge".to_string(),
        "brave" => "Brave Browser".to_string(),
        "task manager" | "taskmanager" => "Activity Monitor".to_string(),
        "settings" | "system settings" | "system preferences" | "preferences" => {
            "System Settings".to_string()
        }
        "notes" | "note app" => "Notes".to_string(),
        "iterm" | "iterm2" => "iTerm".to_string(),
        _ => name.trim().to_string(),
    }
}

/// Opens a file, folder, URL or app with macOS's own opener.
///
/// This runs `/usr/bin/open` directly. Screen actions used to go through the
/// terminal with a working directory of `"~"`, which the OS takes literally,
/// so the command never started and opening a Desktop folder failed. No shell,
/// no working directory, and `open` resolves folders, documents and URLs.
#[tauri::command]
fn open_target(
    path: String,
    reveal: Option<bool>,
    app: Option<String>,
    background: Option<bool>,
) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let target = path.trim().to_string();
        // A bare name is looked for in the places a person actually keeps
        // things, so “open Projects” works without a path and without relying
        // on Spotlight being on.
        let target = if !target.is_empty()
            && !target.starts_with('/')
            && !target.starts_with('~')
            && !target.contains("://")
        {
            let mut resolved = target.clone();
            if let Some(home) = std::env::var_os("HOME") {
                let home = std::path::PathBuf::from(home);
                for folder in [
                    "Desktop",
                    "Documents",
                    "Downloads",
                    "Pictures",
                    "Movies",
                    "Music",
                ] {
                    if let Some(found) = find_entry(&home.join(folder), &target) {
                        resolved = found.display().to_string();
                        break;
                    }
                }
            }
            resolved
        } else {
            target
        };
        let wanted = app
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(app_alias);
        let mut command = std::process::Command::new("/usr/bin/open");
        let mut label = target.clone();
        if let Some(name) = wanted {
            match resolve_app(&name) {
                Some(bundle) => {
                    label = bundle.display().to_string();
                    command.arg("-a").arg(&bundle);
                }
                None => {
                    label = name.clone();
                    command.arg("-a").arg(&name);
                }
            }
        }
        if background.unwrap_or(false) {
            // Launch without bringing the app to the front, so the user keeps
            // working in their own window while Lantas uses the app.
            command.arg("-g");
        }
        if reveal.unwrap_or(false) {
            command.arg("-R");
        }
        if !target.is_empty() {
            command.arg(&target);
        }
        let output = command
            .output()
            .map_err(|error| format!("Could not start open: {error}"))?;
        if output.status.success() {
            return Ok(label);
        }
        let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if reason.is_empty() {
            "macOS refused to open it.".to_string()
        } else {
            reason
        });
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, reveal, app, background);
        Err("Opening files and apps is macOS-only.".to_string())
    }
}

/// Records the user's own input inside the child browser.
///
/// The agent drives the page by calling element methods, which dispatch no
/// pointer or key events, so anything counted here came from the person at the
/// keyboard. The app polls it while a browser turn runs and pauses the turn
/// when the count moves.
const INPUT_WATCH: &str = r#"
(() => {
  let seq = 0;
  const note = (type, event) => {
    // The app's own clicks and keystrokes are synthetic events. Counting them
    // here is what made every agent action look like the user taking over.
    if (!event || event.isTrusted === false) return;
    seq += 1;
    window.__lantasInput = {
      seq,
      type,
      x: Math.round(Number(event && event.clientX) || 0),
      y: Math.round(Number(event && event.clientY) || 0),
      at: Date.now(),
    };
  };
  addEventListener('pointerdown', (event) => note('click', event), true);
  addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    note('key', event);
  }, true);
  // Scrolling is reading, not taking over. It used to stop the agent every
  // time someone moved the page to follow along, so it is not counted here.
  addEventListener('submit', (event) => note('submit', event), true);
})();
"#;

fn parse_url(input: &str) -> Result<tauri::Url, String> {
    input
        .parse::<tauri::Url>()
        .map_err(|error| error.to_string())
}

/// Where the child browser sits and whether it is on screen.
///
/// A screenshot of a native webview is a screenshot of the screen, so the app
/// has to know the exact rectangle the page occupies. `screencapture -R` also
/// captures whatever is in front when the page is hidden, which would hand the
/// model another window's pixels, so the visible flag is checked first.
#[derive(Clone, Copy)]
struct ViewState {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
}

static VIEW_STATE: OnceLock<Mutex<ViewState>> = OnceLock::new();

fn view_state() -> &'static Mutex<ViewState> {
    VIEW_STATE.get_or_init(|| {
        Mutex::new(ViewState {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            visible: false,
        })
    })
}

fn remember_view(x: f64, y: f64, width: f64, height: f64) {
    if let Ok(mut state) = view_state().lock() {
        state.x = x;
        state.y = y;
        state.width = width;
        state.height = height;
    }
}

fn remember_visible(visible: bool) {
    if let Ok(mut state) = view_state().lock() {
        state.visible = visible;
    }
}

/// Opens (or reuses) the Lantas Browser webview. A child webview is a real
/// browser engine, so Google and other frame-blocking sites work and the model
/// can click through the page.
#[tauri::command]
fn el_open(
    window: tauri::Window,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = parse_url(&url)?;
    remember_view(x, y, width, height);
    if let Some(view) = window.get_webview("el") {
        view.navigate(parsed).map_err(|error| error.to_string())?;
        view.set_position(LogicalPosition::new(x, y))
            .map_err(|error| error.to_string())?;
        view.set_size(LogicalSize::new(width, height))
            .map_err(|error| error.to_string())?;
        view.show().map_err(|error| format!("show: {error}"))?;
        remember_visible(true);
        return Ok(());
    }

    let builder = tauri::webview::WebviewBuilder::new("el", WebviewUrl::External(parsed))
        .user_agent(BROWSER_AGENT)
        .initialization_script(SEARCH_RECOVERY)
        .initialization_script(INPUT_WATCH);
    let view = window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width.max(1.0), height.max(1.0)),
        )
        .map_err(|error| format!("create: {error}"))?;
    view.show().map_err(|error| format!("show: {error}"))?;
    remember_visible(true);
    Ok(())
}

#[tauri::command]
fn el_bounds(
    window: tauri::Window,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom: Option<f64>,
) -> Result<(), String> {
    remember_view(x, y, width.max(1.0), height.max(1.0));
    if let Some(view) = window.get_webview("el") {
        view.set_position(LogicalPosition::new(x, y))
            .map_err(|error| error.to_string())?;
        view.set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))
            .map_err(|error| error.to_string())?;
        // The chat dock is far smaller than the page area. Shrinking the
        // webview alone reflows the site into a phone layout and crops it, so
        // the mini window also zooms the page out to show the whole thing.
        if let Some(scale) = zoom {
            view.set_zoom(scale.clamp(0.2, 1.0))
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Pins a window above every app, including another app's full-screen Space.
///
/// A normal floating window disappears when the user goes full screen in
/// Safari or an editor. AppKit only keeps it in front when the window joins
/// every Space and is marked as a full-screen auxiliary window, at a level
/// above the normal and main-menu layers. Tauri exposes always-on-top and
/// `canJoinAllSpaces`, but not the auxiliary flag, so the two missing pieces
/// are set on the NSWindow directly. `orderFrontRegardless` shows the panel
/// without pulling the app out of the full-screen Space.
#[cfg(target_os = "macos")]
fn float_above_everything(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        let Ok(native) = target.ns_window() else {
            return;
        };
        let address = native as usize;
        use std::ffi::{c_char, c_void, CString};

        #[link(name = "objc")]
        extern "C" {
            fn objc_msgSend();
            fn sel_registerName(name: *const c_char) -> *const c_void;
        }

        fn selector(name: &str) -> *const c_void {
            let text = CString::new(name).unwrap_or_default();
            unsafe { sel_registerName(text.as_ptr()) }
        }

        let object = address as *mut c_void;
        if object.is_null() {
            return;
        }

        unsafe fn send_level(object: *mut c_void, name: &str, value: i64) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void, i64) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name), value);
        }
        unsafe fn send_void(object: *mut c_void, name: &str) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name));
        }
        unsafe fn send_flag(object: *mut c_void, name: &str, value: bool) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void, i8) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name), if value { 1 } else { 0 });
        }

        // Screen-saver level is the one macOS does not lower when another app
        // owns a full-screen Space. At the status level (25) the card still
        // slipped behind apps that were in full screen, which is exactly the
        // case this window exists for.
        send_level(object, "setLevel:", 1000);
        // CanJoinAllSpaces | FullScreenAuxiliary | IgnoresCycle.
        send_level(object, "setCollectionBehavior:", 1 | 64 | 256);
        send_flag(object, "setHidesOnDeactivate:", false);
        // A card that macOS is allowed to hide when the app steps back is a
        // card that disappears the moment another app takes the screen.
        send_flag(object, "setCanHide:", false);
        send_flag(object, "setMovableByWindowBackground:", true);
        send_void(object, "orderFrontRegardless");
    });
}

/// Keeps the notch above normal windows, the menu bar and full-screen Spaces
/// without rising over the Finder drag image. Coucou's IslandWindowController
/// uses main menu + 3 for its island for the same reason: a screen-saver level
/// panel sits on top of the dragged file and the drop never reaches the notch.
/// Stationary keeps it on every Space; it cannot be moved.
#[cfg(target_os = "macos")]
pub(crate) fn float_notch_above_everything(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        let Ok(native) = target.ns_window() else {
            return;
        };
        let address = native as usize;
        use std::ffi::{c_char, c_void, CString};

        #[link(name = "objc")]
        extern "C" {
            fn objc_msgSend();
            fn sel_registerName(name: *const c_char) -> *const c_void;
        }

        fn selector(name: &str) -> *const c_void {
            let text = CString::new(name).unwrap_or_default();
            unsafe { sel_registerName(text.as_ptr()) }
        }

        let object = address as *mut c_void;
        if object.is_null() {
            return;
        }

        unsafe fn send_level(object: *mut c_void, name: &str, value: i64) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void, i64) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name), value);
        }
        unsafe fn send_void(object: *mut c_void, name: &str) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name));
        }
        unsafe fn send_flag(object: *mut c_void, name: &str, value: bool) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void, i8) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name), if value { 1 } else { 0 });
        }

        // CGWindowLevelForKey(kCGMainMenuWindowLevelKey) is 24; Coucou's
        // IslandWindowController uses mainMenu + 3. That keeps the notch above
        // windows and full-screen Spaces and below the drag image.
        send_level(object, "setLevel:", 27);
        // CanJoinAllSpaces | Stationary | FullScreenAuxiliary | IgnoresCycle.
        send_level(object, "setCollectionBehavior:", 1 | 2 | 64 | 256);
        send_flag(object, "setHidesOnDeactivate:", false);
        send_flag(object, "setCanHide:", false);
        send_flag(object, "setMovableByWindowBackground:", false);
        send_void(object, "orderFrontRegardless");
    });
}

/// Locks a window in place so it reads as part of the screen, not a card the
/// pointer can drag. The notch uses this on top of `float_notch_above_everything`
/// so it stays fixed at the camera housing.
#[cfg(target_os = "macos")]
pub(crate) fn lock_window_in_place(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || unsafe {
        let Ok(native) = target.ns_window() else {
            return;
        };
        let address = native as usize;
        use std::ffi::{c_char, c_void, CString};

        #[link(name = "objc")]
        extern "C" {
            fn objc_msgSend();
            fn sel_registerName(name: *const c_char) -> *const c_void;
        }

        fn selector(name: &str) -> *const c_void {
            let text = CString::new(name).unwrap_or_default();
            unsafe { sel_registerName(text.as_ptr()) }
        }

        let object = address as *mut c_void;
        if object.is_null() {
            return;
        }

        unsafe fn send_flag(object: *mut c_void, name: &str, value: bool) {
            let send: unsafe extern "C" fn(*mut c_void, *const c_void, i8) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            send(object, selector(name), if value { 1 } else { 0 });
        }

        send_flag(object, "setMovable:", false);
        send_flag(object, "setMovableByWindowBackground:", false);
    });
}

/// A click-through, always-on-top layer the assistant can point on.
///
/// Drawing over other apps is only possible from a window that covers the
/// display, takes no clicks and never steals focus. The page inside is a
/// transparent canvas; the app sends it normalised points and it animates a
/// ring there, then clears it. Nothing is captured or stored.
#[tauri::command]
fn overlay_show(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screen-overlay") {
        #[cfg(target_os = "macos")]
        {
            let _ = window.set_visible_on_all_workspaces(true);
        }
        window.show().map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        float_above_everything(&window);
        return Ok(());
    }

    let monitor = app
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "No display is available.".to_string())?;
    let scale = monitor.scale_factor();
    let size = monitor.size().to_logical::<f64>(scale);
    let position = monitor.position().to_logical::<f64>(scale);

    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "screen-overlay",
        WebviewUrl::App("index.html".into()),
    )
    // A query string in a bundled asset path is not reliable across platforms;
    // the flag is set before any app code runs instead.
    .initialization_script("window.__lantasOverlay = true;")
    .title("Lantas pointer")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .focused(false)
    .visible(false)
    .inner_size(size.width, size.height)
    .position(position.x, position.y)
    .build()
    .map_err(|error| format!("overlay: {error}"))?;

    // The layer is a pointer, not a window: clicks reach the app underneath.
    let _ = window.set_ignore_cursor_events(true);
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_visible_on_all_workspaces(true);
    }
    window.show().map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    float_above_everything(&window);
    Ok(())
}

#[tauri::command]
fn overlay_hide(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screen-overlay") {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Full-screen interactive picker for wake regions and dry-run ghost targets.
/// The picker window draws a transparent overlay the user can drag. It sends
/// the chosen rectangle back to the main window with `lantas:region-picked`.
#[tauri::command]
fn region_picker_show(
    app: tauri::AppHandle,
    initial: Option<Vec<f64>>,
    label: Option<String>,
    mode: Option<String>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("region-picker") {
        let _ = existing.close();
        std::thread::sleep(std::time::Duration::from_millis(80));
    }
    let monitor = app
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "No display is available.".to_string())?;
    let scale = monitor.scale_factor();
    let size = monitor.size().to_logical::<f64>(scale);
    let position = monitor.position().to_logical::<f64>(scale);
    let initial_json = serde_json::to_string(&initial.unwrap_or_default())
        .unwrap_or_else(|_| "[]".to_string());
    let label_json = serde_json::to_string(&label.unwrap_or_default())
        .unwrap_or_else(|_| "\"\"".to_string());
    let mode_json = serde_json::to_string(
        &mode
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "region".to_string()),
    )
    .unwrap_or_else(|_| "\"region\"".to_string());
    let script = format!(
        "window.__lantasPicker = true; window.__lantasPickerInit = {{ initial: {initial_json}, label: {label_json}, mode: {mode_json} }};"
    );
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "region-picker",
        WebviewUrl::App("index.html".into()),
    )
    .initialization_script(script)
    .title("Lantas region picker")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .focused(true)
    .visible(false)
    .inner_size(size.width, size.height)
    .position(position.x, position.y)
    .build()
    .map_err(|error| format!("region picker: {error}"))?;

    #[cfg(target_os = "macos")]
    {
        let _ = window.set_visible_on_all_workspaces(true);
        float_above_everything(&window);
    }
    window.show().map_err(|error| error.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn region_picker_close(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("region-picker") {
        let _ = window.close();
    }
    Ok(())
}

/// Opens Lantas Live, the voice and screen agent built from the vendored
/// Benson source. It lives in its own helper app (LantasLive.app): this asks
/// it to show its command bar and starts it when it is not running.
#[tauri::command]
fn open_live_window(app: tauri::AppHandle) -> Result<(), String> {
    lantas_live::open_lantas_live(app)
}

#[tauri::command]
fn el_navigate(window: tauri::Window, url: String) -> Result<(), String> {
    let parsed = parse_url(&url)?;
    if let Some(view) = window.get_webview("el") {
        view.navigate(parsed).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn el_visible(window: tauri::Window, visible: bool) -> Result<(), String> {
    remember_visible(visible);
    if let Some(view) = window.get_webview("el") {
        if visible {
            view.show().map_err(|error| error.to_string())?;
        } else {
            view.hide().map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn el_close(window: tauri::Window) -> Result<(), String> {
    if let Some(view) = window.get_webview("el") {
        view.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn el_eval(window: tauri::Window, script: String) -> Result<(), String> {
    if let Some(view) = window.get_webview("el") {
        view.eval(&script).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Runs JavaScript in the child browser and returns its JSON result. This is
/// what makes browser actions verifiable: a click or type is only reported as
/// successful after the page itself answers with its new URL and controls.
#[tauri::command]
async fn el_run(window: tauri::Window, script: String) -> Result<String, String> {
    let view = window.get_webview("el").ok_or_else(|| {
        "Lantas Browser is not open. Open a website in the Browser tab first.".to_string()
    })?;

    let (sender, receiver) = std::sync::mpsc::channel::<String>();
    view.eval_with_callback(script, move |value| {
        let _ = sender.send(value);
    })
    .map_err(|error| error.to_string())?;

    match tauri::async_runtime::spawn_blocking(move || {
        receiver.recv_timeout(std::time::Duration::from_secs(8))
    })
    .await
    {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) => Err(
            "The page did not answer in time. It may still be loading; try again.".to_string(),
        ),
        Err(error) => Err(format!("Could not read the browser result: {error}")),
    }
}

/// Click by CSS selector, or by the visible text of a link/button.
#[tauri::command]
fn el_click(window: tauri::Window, target: String) -> Result<(), String> {
    let wanted = serde_json::to_string(&target).map_err(|error| error.to_string())?;
    let script = format!(
        r#"(() => {{
  const want = {wanted};
  let el = null;
  try {{ el = document.querySelector(want); }} catch (_) {{}}
  if (!el) {{
    const nodes = Array.from(document.querySelectorAll('a,button,[role="button"],input[type="submit"],summary'));
    el = nodes.find((node) => ((node.innerText || node.value || '').toLowerCase().includes(want.toLowerCase())));
  }}
  if (el) {{
    el.scrollIntoView({{ block: 'center', inline: 'center' }});
    el.click();
  }}
}})();"#
    );
    if let Some(view) = window.get_webview("el") {
        view.eval(script).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn el_type(window: tauri::Window, selector: String, text: String) -> Result<(), String> {
    let target = serde_json::to_string(&selector).map_err(|error| error.to_string())?;
    let value = serde_json::to_string(&text).map_err(|error| error.to_string())?;
    let script = format!(
        r#"(() => {{
  const el = document.querySelector({target});
  if (!el) return;
  el.focus();
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, {value}); else el.value = {value};
  el.dispatchEvent(new Event('input', {{ bubbles: true }}));
  el.dispatchEvent(new Event('change', {{ bubbles: true }}));
}})();"#
    );
    if let Some(view) = window.get_webview("el") {
        view.eval(script).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn el_history(window: tauri::Window, direction: String) -> Result<(), String> {
    if let Some(view) = window.get_webview("el") {
        let script = if direction == "forward" {
            "history.forward()"
        } else {
            "history.back()"
        };
        view.eval(script).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn el_reload(window: tauri::Window) -> Result<(), String> {
    if let Some(view) = window.get_webview("el") {
        view.eval("location.reload()").map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Last-resort fallback: a real browser window when the embedded child
/// webview cannot be created on this machine.
#[tauri::command]
fn el_window(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = parse_url(&url)?;
    if let Some(window) = app.get_webview_window("lantas-browser") {
        window.navigate(parsed).map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "lantas-browser", WebviewUrl::External(parsed))
        .title("Lantas Browser")
        .inner_size(1180.0, 820.0)
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Opens a URL in the system default browser. Tauri webviews do not hand a
/// `target="_blank"` link to the OS, so OAuth and token pages need this.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    open_in_browser(&url, false)
}

/// Opens a URL in Google Chrome itself, so an OAuth flow lands in the browser
/// where the user is already signed in.
#[tauri::command]
fn open_in_chrome(url: String) -> Result<(), String> {
    open_in_browser(&url, true)
}

/// Runs one short script in the active tab of Chrome or Safari and returns
/// what it reports. Used for media control (play, pause, seek, mute) on a
/// page the user opened in their own browser.
#[tauri::command]
fn browser_js(app: Option<String>, code: String) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let code = code.replace('\n', " ").replace('\r', " ");
        let escaped = code.replace('\\', "\\\\").replace('"', "\\\"");
        let wanted = app.unwrap_or_default().to_lowercase();
        // With no app named, act on the browser the user is looking at. A
        // background page script has no visible target otherwise.
        let front = std::process::Command::new("/usr/bin/osascript")
            .args([
                "-e",
                "tell application \"System Events\" to get name of first application process whose frontmost is true",
            ])
            .output()
            .ok()
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_lowercase())
            .unwrap_or_default();
        let browser = if wanted.is_empty() { front } else { wanted };
        let (name, script) = if browser.contains("safari") {
            (
                "Safari",
                format!(
                    "tell application \"Safari\" to do JavaScript \"{}\" in front document",
                    escaped
                ),
            )
        } else {
            (
                "Google Chrome",
                format!(
                    "tell application \"Google Chrome\" to execute front window's active tab javascript \"{}\"",
                    escaped
                ),
            )
        };
        let output = std::process::Command::new("/usr/bin/osascript")
            .args(["-e", script.as_str()])
            .output()
            .map_err(|error| format!("Could not start osascript: {error}"))?;
        if output.status.success() {
            return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
        }
        let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if reason.is_empty() {
            format!("{name} did not answer the page script.")
        } else {
            format!("{name}: {reason}")
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, code);
        Err("Browser media control is macOS-only in this build.".to_string())
    }
}

/// Opens the macOS Privacy & Security pane for one permission.
///
/// An app cannot grant itself Screen Recording, Accessibility or Files access:
/// the switch stays with the user. This puts the switch in front of them
/// instead of telling them to go hunting through System Settings.
#[tauri::command]
fn open_privacy_settings(pane: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let anchor = match pane.as_str() {
            "screen" => "Privacy_ScreenCapture",
            "accessibility" => "Privacy_Accessibility",
            "files" => "Privacy_FilesAndFolders",
            "automation" => "Privacy_Automation",
            "microphone" => "Privacy_Microphone",
            "speech" => "Privacy_SpeechRecognition",
            "camera" => "Privacy_Camera",
            other => return Err(format!("Unknown privacy pane: {other}")),
        };
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{anchor}");
        let status = std::process::Command::new("/usr/bin/open")
            .arg(&url)
            .status()
            .map_err(|error| format!("Could not open System Settings: {error}"))?;
        if status.success() {
            return Ok(());
        }
        return Err("System Settings did not open. Choose Apple menu › System Settings › Privacy & Security."
            .to_string());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = pane;
        Err("System Settings is macOS-only.".to_string())
    }
}

/// Hands the open folder to VS Code. Lantas keeps its own workbench, but the
/// same files can always be opened in the editor the user already knows.
#[tauri::command]
fn open_in_vscode(path: String) -> Result<(), String> {
    let target = if path.trim().is_empty() {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or("Open a folder in Lantas first.".to_string())?
    } else {
        PathBuf::from(path)
    };

    #[cfg(target_os = "macos")]
    {
        let target = target.to_string_lossy().to_string();
        let status = std::process::Command::new("open")
            .args(["-a", "Visual Studio Code", &target])
            .status()
            .map_err(|error| format!("Could not open VS Code: {error}"))?;
        if status.success() {
            return Ok(());
        }
        return Err("Visual Studio Code was not found. Install it, or use Open Folder.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "code", &target.to_string_lossy()])
            .status()
            .map_err(|error| format!("Could not open VS Code: {error}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("code")
            .arg(&target)
            .status()
            .map_err(|error| format!("Could not open VS Code: {error}"))?;
        Ok(())
    }
}

/// Captures the whole main display as JPEG bytes, with Lantas's own floating
/// card and pointer overlay hidden for the moment of the shot.
#[cfg(target_os = "macos")]
fn capture_desktop_jpeg(app: &tauri::AppHandle) -> Result<Vec<u8>, String> {
    use tauri::Manager;
    // Hide the click-through pointer overlay for the shot so the marks the
    // agent drew do not show up in its own next look.
    let overlay = app.get_webview_window("screen-overlay");
    let overlay_was = overlay
        .as_ref()
        .map(|window| window.is_visible().unwrap_or(false))
        .unwrap_or(false);
    if overlay_was {
        if let Some(window) = &overlay {
            let _ = window.hide();
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
    }
    let path = std::env::temp_dir().join(format!("lantas-desktop-{}.jpg", std::process::id()));
    let output = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", "-D", "1", "-t", "jpg"])
        .arg(&path)
        .output();
    if overlay_was {
        if let Some(window) = &overlay {
            let _ = window.show();
            float_above_everything(window);
        }
    }
    let output = output.map_err(|error| format!("Could not start screen capture: {error}"))?;
    if !output.status.success() {
        let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if reason.is_empty() {
            "Screen capture was refused. Allow Lantas in System Settings › Privacy & Security › Screen Recording, then try again.".to_string()
        } else {
            format!(
                "Screen capture failed: {reason}. Allow Lantas in System Settings › Privacy & Security › Screen Recording."
            )
        });
    }
    let bytes = std::fs::read(&path)
        .map_err(|error| format!("Could not read the screen capture: {error}"))?;
    let _ = std::fs::remove_file(&path);
    if bytes.is_empty() {
        return Err("The screen capture was empty. Check Screen Recording permission.".to_string());
    }
    Ok(bytes)
}

/// One clean still frame of the whole screen as base64 JPEG, without Lantas's
/// own floating windows.
#[tauri::command]
fn screen_capture_desktop(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine as _};
        let bytes = capture_desktop_jpeg(&app)?;
        Ok(STANDARD.encode(bytes))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Screen capture is available in the macOS build.".to_string())
    }
}

#[cfg(target_os = "macos")]
fn collect_app_names(dir: &std::path::Path, depth: usize, out: &mut Vec<String>) {
    if depth > 3 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) == Some("app") {
            if let Some(stem) = path.file_stem().and_then(|value| value.to_str()) {
                out.push(stem.to_string());
            }
            continue;
        }
        if path.is_dir() {
            collect_app_names(&path, depth + 1, out);
        }
    }
}

/// Names of the apps installed on this Mac, so the assistant can open any of
/// them without guessing the exact spelling.
#[tauri::command]
fn screen_apps() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let mut names: Vec<String> = Vec::new();
        for root in [
            "/Applications",
            "/System/Applications",
            "/Applications/Utilities",
            "/System/Applications/Utilities",
        ] {
            collect_app_names(std::path::Path::new(root), 0, &mut names);
        }
        if let Some(home) = std::env::var_os("HOME") {
            collect_app_names(
                &std::path::PathBuf::from(home).join("Applications"),
                0,
                &mut names,
            );
        }
        names.sort_by_key(|name| name.to_lowercase());
        names.dedup_by(|a, b| a.to_lowercase() == b.to_lowercase());
        Ok(serde_json::json!({ "apps": names }).to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Listing apps is available in the macOS build.".to_string())
    }
}

/// One still frame of the whole screen as base64 JPEG.
///
/// WKWebView has no `getDisplayMedia`, which is why the browser build's screen
/// sharing threw instead of opening a picker. The desktop app asks macOS for
/// the shot with its own tool instead; the frontend turns the bytes into a
/// data URL and attaches them exactly like a browser frame.
#[tauri::command]
fn screen_capture() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine as _};

        let path = std::env::temp_dir().join(format!("lantas-screen-{}.jpg", std::process::id()));
        // -D 1 pins the capture to the main display, which is the screen the
        // pointing overlay covers; a merged multi-display image would put
        // every coordinate on the wrong pixel.
        let status = std::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-D", "1", "-t", "jpg"])
            .arg(&path)
            .status()
            .map_err(|error| format!("Could not start screen capture: {error}"))?;
        if !status.success() {
            return Err("Screen capture was refused. Allow Lantas in System Settings › Privacy & Security › Screen Recording, then try again.".to_string());
        }
        let bytes = std::fs::read(&path)
            .map_err(|error| format!("Could not read the screen capture: {error}"))?;
        let _ = std::fs::remove_file(&path);
        if bytes.is_empty() {
            return Err(
                "The screen capture was empty. Check Screen Recording permission.".to_string(),
            );
        }
        Ok(STANDARD.encode(bytes))
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Screen capture is available in the macOS build.".to_string())
    }
}

/// One still frame of a window the user picks.
///
/// `screencapture -w` puts macOS into window-selection mode: the pointer turns
/// into a camera, and the next click captures that window. Screen Recording
/// permission applies, and Escape cancels without producing a file.
#[tauri::command]
fn screen_capture_window() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine as _};

        let path = std::env::temp_dir().join(format!("lantas-window-{}.jpg", std::process::id()));
        let status = std::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-w", "-t", "jpg"])
            .arg(&path)
            .status()
            .map_err(|error| format!("Could not start window capture: {error}"))?;
        if !status.success() || !path.exists() {
            return Err("No window was captured. Click a window when the camera pointer appears, or press Escape to cancel.".to_string());
        }
        let bytes = std::fs::read(&path)
            .map_err(|error| format!("Could not read the window capture: {error}"))?;
        let _ = std::fs::remove_file(&path);
        if bytes.is_empty() {
            return Err("The window capture was empty. Check Screen Recording permission.".to_string());
        }
        Ok(STANDARD.encode(bytes))
    }

    #[cfg(not(target_os = "macos"))]
    {
        Err("Window capture is available in the macOS build.".to_string())
    }
}

/// One still frame of the child browser, as base64 JPEG.
///
/// The model checks its work against what the page actually looks like: a
/// screenshot catches a cookie wall, an off-screen control or a layout the DOM
/// text cannot describe. macOS captures screen pixels, so the child webview
/// must be on screen and the app must have Screen Recording permission.
#[tauri::command]
fn el_screenshot(window: tauri::Window) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine as _};

        let state = *view_state()
            .lock()
            .map_err(|_| "The browser view state is unavailable.".to_string())?;

        if !state.visible {
            return Err(
                "The browser page is not on screen, so a screenshot would capture another window. Open the Browser tab, then take the screenshot again."
                    .to_string(),
            );
        }
        // Screen capture reads pixels, not the webview. Another app in front
        // would be photographed instead of the page, so refuse rather than
        // hand the model a picture of something else.
        if !window.is_focused().unwrap_or(true) {
            return Err(
                "Lantas is not the frontmost window, so a page screenshot would capture another app. Bring Lantas to the front and take the screenshot again."
                    .to_string(),
            );
        }
        if state.width < 2.0 || state.height < 2.0 {
            return Err("The browser has no visible area yet. Open a page, then try again.".to_string());
        }

        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        let inner = window.inner_position().map_err(|error| error.to_string())?;
        let x = inner.x as f64 / scale + state.x;
        let y = inner.y as f64 / scale + state.y;
        let rect = format!(
            "{},{},{},{}",
            x.round() as i64,
            y.round() as i64,
            state.width.round() as i64,
            state.height.round() as i64
        );

        let path = std::env::temp_dir().join(format!("lantas-page-{}.jpg", std::process::id()));
        let status = std::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-R", &rect, "-t", "jpg"])
            .arg(&path)
            .status()
            .map_err(|error| format!("Could not start the page capture: {error}"))?;
        if !status.success() {
            return Err("The page capture was refused. Allow Lantas in System Settings › Privacy & Security › Screen Recording, then try again.".to_string());
        }
        let bytes = std::fs::read(&path)
            .map_err(|error| format!("Could not read the page capture: {error}"))?;
        let _ = std::fs::remove_file(&path);
        if bytes.is_empty() {
            return Err("The page capture was empty. Check Screen Recording permission.".to_string());
        }
        Ok(STANDARD.encode(bytes))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("Page screenshots are available in the macOS build.".to_string())
    }
}

fn open_in_browser(url: &str, prefer_chrome: bool) -> Result<(), String> {
    let parsed = parse_url(url)?;
    let target = parsed.as_str();

    #[cfg(target_os = "macos")]
    {
        if prefer_chrome {
            let chrome = std::process::Command::new("open")
                .args(["-a", "Google Chrome", target])
                .status();
            if let Ok(status) = chrome {
                if status.success() {
                    return Ok(());
                }
            }
        }
        let status = std::process::Command::new("open")
            .arg(target)
            .status()
            .map_err(|error| format!("Could not open {target} ({error})."))?;
        if status.success() {
            return Ok(());
        }
        // Report it: the app then keeps the connect link on screen instead of
        // announcing a browser that never appeared.
        return Err(format!("macOS could not open {target}."));
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", target])
            .status()
            .map_err(|error| format!("Could not open {target} ({error})."))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if prefer_chrome {
            let chrome = std::process::Command::new("google-chrome")
                .arg(target)
                .status();
            if let Ok(status) = chrome {
                if status.success() {
                    return Ok(());
                }
            }
        }
        let status = std::process::Command::new("xdg-open")
            .arg(target)
            .status()
            .map_err(|error| format!("Could not open {target} ({error})."))?;
        if status.success() {
            return Ok(());
        }
        Err(format!("xdg-open could not open {target}."))
    }
}

/// Snapshot of the Chrome bridge: connection, live tab, page, elements.
#[tauri::command]
fn chrome_bridge_state() -> String {
    bridge::state_json()
}

/// Forwards one JSON command to the connected Chrome extension.
#[tauri::command]
fn chrome_bridge_send(payload: String) -> Result<usize, String> {
    bridge::send(&payload)
}

/// Releases a result the app has already read, so a page screenshot is not
/// carried by every later status read.
#[tauri::command]
fn chrome_bridge_forget(id: String) -> bool {
    bridge::forget(&id)
}

/// Finds the shipped extension folder, whether running from source or a bundle.
fn find_extension_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(resources) = app.path().resource_dir() {
        candidates.push(resources.join("chrome-extension"));
        candidates.push(resources.join("_up_").join("chrome-extension"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("chrome-extension"));
            candidates.push(dir.join("../Resources/chrome-extension"));
        }
    }
    candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../chrome-extension"));
    candidates.push(PathBuf::from("chrome-extension"));

    candidates
        .into_iter()
        .find(|path| path.join("manifest.json").is_file())
}

/// Where the loadable Chrome extension lives on this machine.
#[tauri::command]
fn chrome_extension_dir(app: tauri::AppHandle) -> String {
    find_extension_dir(&app)
        .map(|path: PathBuf| path.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// Opens the extension folder in Finder so it can be loaded unpacked.
#[tauri::command]
fn chrome_extension_reveal(app: tauri::AppHandle) -> Result<String, String> {
    let path = find_extension_dir(&app).ok_or_else(|| {
        "The Chrome extension folder was not found next to the app.".to_string()
    })?;

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|error| error.to_string())?;
    }

    Ok(path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Provider requests go through Rust, so keys are not limited by
        // webview CORS and no preflight leaves the machine.
        .plugin(tauri_plugin_http::init())
        // Native folder picker and file reads for the Code tab.
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // In-app updates: the manifest is `latest.json` on the newest public
        // release, and every bundle is checked against the key in tauri.conf.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // System-wide shortcuts open the notch and its chat. Each one carries
        // its own handler in notch.rs, so the two never fight over the keys.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(terminal::TerminalState::default())
        // OpenCode on this Mac: its own sign-ins, its own model catalog.
        .manage(opencode::OpenCodeState::default())
        // On-device Kokoro voice (Python sidecar on loopback).
        .manage(kokoro::KokoroState::default())
        // Loopback WebSocket the Lantas Chrome extension connects to.
        .setup(|app| {
            // Before any helper or watcher creates files: decide whether this
            // install still carries old Lantas data and must start fresh.
            wipe::prepare_fresh_reset();
            bridge::start();
            clipboard::start();
            // Plays the wake heartbeat when Lantas Live starts listening.
            safety::start_live_watch(app.handle().clone());
            boring_notch::watch_settings(app.handle().clone());
            #[cfg(target_os = "macos")]
            {
                // Stop old Benson / Lantas Live copies in the background so one
                // reply has one voice.
                lantas_live::stop_stale_helpers(app.handle());
                // A menu bar item sits beside the Dock icon, and the process
                // survives closing the main window.
                let tray = notch::install_tray(app.handle());
                if let Err(error) = &tray {
                    eprintln!("tray: {error}");
                }
                // Stay a normal Mac app so the Dock shows Lantas as open and
                // Cmd+Tab finds it. The menu bar item stays as a shortcut.
                if let Err(error) = app
                    .handle()
                    .set_activation_policy(tauri::ActivationPolicy::Regular)
                {
                    eprintln!("activation policy: {error}");
                }
                if let Err(error) = notch::startup(app.handle()) {
                    eprintln!("notch: {error}");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            el_open,
            el_bounds,
            el_navigate,
            el_close,
            el_visible,
            el_eval,
            el_run,
            el_click,
            el_type,
            el_history,
            el_reload,
            el_window,
            chrome_bridge_state,
            chrome_bridge_send,
            chrome_bridge_forget,
            chrome_extension_dir,
            chrome_extension_reveal,
            open_external,
            open_in_chrome,
            browser_js,
            open_in_vscode,
            open_privacy_settings,
            screen_permission,
            screen_request_permission,
            reveal_app,
            screen_capture,
            screen_capture_desktop,
            screen_capture_window,
            screen_reset_permission,
            screen_apps,
            el_screenshot,
            overlay_show,
            overlay_hide,
            live_speech_start,
            live_speech_stop,
            live_speech_cancel,
            live_speech_say,
            live_speech_stop_speaking,
            voice_list,
            lantas_live::live_sync_config,
            lantas_live::lantas_live_mcp_command,
            demo::demo_action,
            local_models::local_hardware,
            local_models::local_models_list,
            local_models::local_engine_status,
            local_models::local_engine_stats,
            local_models::local_engine_install,
            local_models::local_model_start,
            local_models::local_model_stop,
            local_models::local_model_delete,
            local_models::local_model_download,
            wipe::wipe_app_data,
            wipe::fresh_reset_pending,
            trellis::trellis_image_to_3d,
            mcp_stdio::mcp_stdio_call,
            mcp_stdio::mcp_stdio_tools,
            control::file_search,
            control::file_write,
            control::file_rename,
            control::file_list,
            control::file_access,
            control::file_mkdir,
            control::file_copy,
            control::file_move,
            control::file_delete,
            control::file_read,
            control::shell_run,
            control::shell_bg_start,
            control::shell_bg_poll,
            control::shell_bg_kill,
            control::shell_bg_list,
            control::clipboard_read,
            control::clipboard_write,
            opencode::opencode_status,
            opencode::opencode_serve,
            opencode::opencode_stop,
            control::screen_info,
            control::screen_control_permission,
            control::screen_control_request,
            control::screen_ax_tree,
            control::screen_windows,
            control::screen_focus,
            control::screen_move,
            control::screen_move_fast,
            control::screen_pointer,
            control::pointed_context,
            control::screen_click,
            control::screen_scroll,
            control::screen_type,
            control::screen_key,
            control::screen_bg_type,
            control::screen_bg_key,
            control::screen_bg_click,
            control::screen_drag,
            control::screen_hold,
            control::screen_release,
            control::screen_hold_mouse,
            control::screen_release_mouse,
            control::screen_release_all,
            control::screen_snapshot,
            control::screen_desktop,
            control::screen_press,
            control::screen_focus_element,
            control::screen_set_text,
            open_live_window,
            permissions::permissions_status,
            permissions::permissions_request,
            permissions::permissions_reset,
            permissions::permissions_test,
            boring_notch::notch_take_settings_request,
            boring_notch::notch_take_control_request,
            boring_notch::notch_take_sky_request,
            boring_notch::notch_take_model_request,
            open_target,
            git::git_status,
            git::git_diff,
            git::git_stage,
            git::git_unstage,
            git::git_commit,
            git::git_push,
            git::git_pull,
            git::git_init,
            git::git_set_remote,
            git::git_branches,
            git::git_checkout,
            git::git_clone,
            git::git_remote_branches,
            git::github_cli_token,
            workspace::workspace_create_dir,
            workspace::project_create,
            workspace::workspace_create_file,
            workspace::workspace_rename,
            workspace::workspace_delete,
            terminal::open_external_terminal,
            terminal::open_cli_terminal,
            terminal::sync_cli_config,
            terminal::terminal_start,
            terminal::terminal_shell,
            terminal::terminal_cli,
            terminal::install_cli_command,
            terminal::terminal_write,
            terminal::terminal_stop,
            vscode::vscode_import,
            bookmarks::browser_bookmarks,
            bookmarks::browser_profile_paths,
            notch::notch_set_enabled,
            notch::notch_set_shortcut,
            notch::notch_set_shortcuts,
            notch::notch_open,
            notch::notch_reveal,
            notch::notch_pointer_state,
            notch::notch_set_drag,
            notch::notch_drag_out,
            notch::notch_shelf_preview,
            notch::notch_set_scale,
            notch::notch_set_expanded,
            notch::notch_chat_toggle,
            notch::notch_chat_show,
            notch::notch_chat_hide,
            notch::notch_focus_main,
            notch::notch_now_playing,
            notch::notch_media,
            notch::notch_media_seek,
            notch::notch_metrics,
            notch::notch_stats,
            notch::notch_system_info,
            notch::notch_shelf_info,
            notify_user,
            notch::notch_agenda,
            notch::notch_open_app,
            notch::notch_airdrop,
            notch::notch_open_path,
            notch::notch_reveal_path,
            notch::notch_quick_look,
            notch::notch_volume,
            notch::notch_set_volume,
            notch::notch_widgets_load,
            notch::notch_widgets_save,
            notch::notch_widgets_delete,
            notch::notch_widgets_open_folder,
            notch::notch_cli_agents,
            notch::notch_open_settings,
            notch::notch_open_view,
            notch::notch_new_thread,
            boring_notch::notch_boring_apply,
            boring_notch::notch_restart_helper,
            boring_notch::notch_helper_status,
            boring_notch::notch_bubble,
            boring_notch::notch_bridge_push,
            boring_notch::notch_take_chat_request,
            boring_notch::notch_write_chat,
            boring_notch::notch_read_chat,
            boring_notch::notch_set_done,
            boring_notch::notch_write_approval,
            boring_notch::notch_clear_approval,
            boring_notch::notch_take_approval_response,
            boring_notch::notch_take_chat_cancel,
            boring_notch::live_take_speak_request,
            boring_notch::live_take_speak_cancel,
            boring_notch::live_speak_done,
            clipboard::clipboard_history,
            clipboard::clipboard_copy,
            clipboard::clipboard_delete,
            clipboard::clipboard_clear,
            clipboard::clipboard_settings,
            clipboard::clipboard_set_ttl,
            kokoro::kokoro_status,
            kokoro::kokoro_install,
            kokoro::kokoro_start,
            kokoro::kokoro_stop,
            kokoro::kokoro_speak,
            kokoro::kokoro_stop_speaking,
            safety::safety_snapshot,
            safety::safety_record_action,
            safety::safety_timeline,
            safety::safety_rewind,
            safety::safety_rewind_to,
            safety::safety_shot_data,
            safety::safety_scrub_text,
            safety::safety_restore_text,
            safety::app_bridge_tools,
            safety::app_bridge_press,
            safety::app_bridge_windows,
            safety::app_bridge_run_shortcut,
            safety::app_bridge_run_applescript,
            safety::workflow_record_start,
            safety::workflow_record_stop,
            safety::workflow_record_note,
            safety::wake_region_start,
            safety::wake_region_stop,
            region_picker_show,
            region_picker_close
        ])
        // Closing the main window must not take the notch with it. The menu
        // bar item has Quit; everything else is background work.
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // On macOS the menu bar item is the app's home, so close hides.
                // Windows and Linux have no tray here; close must still quit.
                #[cfg(target_os = "macos")]
                if !QUIT_APP.load(Ordering::SeqCst) {
                    let _ = window.hide();
                    api.prevent_close();
                }
                #[cfg(not(target_os = "macos"))]
                let _ = (api, &QUIT_APP);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Lantas")
        .run(|app, event| {
            // Cmd+Q and the menu's Quit must keep working. The close handler is
            // what keeps a hidden main window (and the notch) alive.
            #[cfg(target_os = "macos")]
            match event {
                tauri::RunEvent::Reopen { .. } => {
                    let _ = notch::notch_focus_main(app.clone());
                }
                // lantas://capsule?data=... links (Context Capsules).
                #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
                tauri::RunEvent::Opened { urls } => {
                    use tauri::Emitter;
                    for url in urls {
                        if url.scheme() == "lantas" {
                            let _ = notch::notch_focus_main(app.clone());
                            let _ = app.emit("lantas:deep-link", url.to_string());
                        }
                    }
                }
                // The notch is a separate Boring Notch process and llama-server
                // is a child process; take both down with Lantas so nothing
                // stays on the screen or holds port 1337 and memory.
                tauri::RunEvent::Exit => {
                    local_models::stop_engine();
                    boring_notch::shutdown();
                    let _ = kokoro::kokoro_stop(app.state::<kokoro::KokoroState>());
                }
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

/// Shown by the timer and by any other native alert.
#[tauri::command]
fn notify_user(title: String, body: String) -> Result<(), String> {
    notch::notify_user(title, body)
}

/* ------------------------------------------------------------------ *
 * Lantas Live speech
 *
 * The dictation bridge in src/speech.m is adapted from OpenSkydive's
 * Voice.swift and SpeechSource.swift (MIT, Copyright (c) 2026 Nafis Faysal);
 * see THIRD_PARTY_NOTICES.md. Spoken replies use the system voice. Events
 * travel to the page as JSON on the `lantas:live-speech` event: starting,
 * ready, partial, final, level, stopping, canceled and error.
 * ------------------------------------------------------------------ */

#[cfg(target_os = "macos")]
mod live_speech {
    use std::ffi::{c_char, CStr, CString};
    use std::sync::OnceLock;

    static SPEECH_APP: OnceLock<tauri::AppHandle> = OnceLock::new();

    extern "C" {
        fn lantas_speech_set_event(callback: Option<extern "C" fn(*const c_char)>);
        fn lantas_speech_start(locale: *const c_char);
        fn lantas_speech_stop();
        fn lantas_speech_cancel();
        fn lantas_speech_say(
            text: *const c_char,
            voice_id: *const c_char,
            rate: f32,
            pitch: f32,
        );
        fn lantas_speech_stop_speaking();
        fn lantas_speech_voices() -> *mut c_char;
    }

    extern "C" {
        fn free(pointer: *mut std::ffi::c_void);
    }

    extern "C" fn speech_event(payload: *const c_char) {
        if payload.is_null() {
            return;
        }
        let text = unsafe { CStr::from_ptr(payload) }
            .to_string_lossy()
            .into_owned();
        if let Some(app) = SPEECH_APP.get() {
            let _ = tauri::Emitter::emit(app, "lantas:live-speech", text);
        }
    }

    pub fn start(app: &tauri::AppHandle, locale: &str) {
        let _ = SPEECH_APP.set(app.clone());
        let tag = CString::new(locale).unwrap_or_default();
        unsafe {
            lantas_speech_set_event(Some(speech_event));
            lantas_speech_start(tag.as_ptr());
        }
    }

    pub fn stop() {
        unsafe { lantas_speech_stop() }
    }

    pub fn cancel() {
        unsafe { lantas_speech_cancel() }
    }

    pub fn say(text: &str, voice: Option<&str>, rate: Option<f32>, pitch: Option<f32>) {
        let line = CString::new(text.replace('\0', " ")).unwrap_or_default();
        let voice = voice
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .and_then(|value| CString::new(value).ok());
        let voice_ptr = voice.as_ref().map_or(std::ptr::null(), |value| value.as_ptr());
        unsafe { lantas_speech_say(line.as_ptr(), voice_ptr, rate.unwrap_or(1.0), pitch.unwrap_or(1.0)) }
    }

    pub fn stop_speaking() {
        unsafe { lantas_speech_stop_speaking() }
    }

    /// Every installed system voice as JSON. The string is owned by C, so it
    /// is copied and freed here before it is parsed.
    pub fn voices_json() -> String {
        unsafe {
            let pointer = lantas_speech_voices();
            if pointer.is_null() {
                return "[]".to_string();
            }
            let text = CStr::from_ptr(pointer).to_string_lossy().into_owned();
            free(pointer as *mut std::ffi::c_void);
            text
        }
    }
}

#[tauri::command]
fn live_speech_start(app: tauri::AppHandle, locale: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        live_speech::start(&app, locale.as_deref().unwrap_or("en-US"));
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, locale);
        Err("Voice input needs macOS.".to_string())
    }
}

#[tauri::command]
fn live_speech_stop() {
    #[cfg(target_os = "macos")]
    live_speech::stop();
}

#[tauri::command]
fn live_speech_cancel() {
    #[cfg(target_os = "macos")]
    live_speech::cancel();
}

#[tauri::command]
fn live_speech_say(
    text: String,
    voice: Option<String>,
    rate: Option<f32>,
    pitch: Option<f32>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        live_speech::say(&text, voice.as_deref(), rate, pitch);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (text, voice, rate, pitch);
        Err("Spoken replies need macOS.".to_string())
    }
}

/// The system voices the user can choose for spoken replies.
#[tauri::command]
fn voice_list() -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    {
        let text = live_speech::voices_json();
        Ok(serde_json::from_str(&text).unwrap_or_else(|_| serde_json::Value::Array(Vec::new())))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(serde_json::Value::Array(Vec::new()))
    }
}

#[tauri::command]
fn live_speech_stop_speaking() {
    #[cfg(target_os = "macos")]
    live_speech::stop_speaking();
}
