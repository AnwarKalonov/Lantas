//! The Mac notch: a slim, always-on-top bar that hugs the camera notch, plus
//! the side chat it opens.
//!
//! Both are secondary webview windows pointed at the same bundle. They are
//! distinguished from the main app by an initialization script, the same way
//! the screen assistant and the pointer overlay are, so neither mounts the
//! full app. Everything here is macOS-only in effect; on other targets the
//! commands exist but return empty data, and the desktop app never starts
//! either window.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

#[cfg(target_os = "macos")]
use tauri_plugin_global_shortcut::GlobalShortcutExt;

/// The bar is wider than the camera housing so both shoulders have room for
/// content; the middle stays empty and reads as one piece with the notch.
// The webview is a little larger than the visible bar and deck so the CSS
// shadow has room to render. The extra strip is transparent and only a few
// pixels wide.
const COLLAPSED_W: f64 = 300.0;
const COLLAPSED_H: f64 = 34.0;
/// The pointer zone while the notch hides itself; a little taller than the
/// visible peek so the bottom edge still answers.
const PEEK_H: f64 = 44.0;
/// Room for one live signal on each side of the camera housing.
const SHOULDER_W: f64 = 112.0;
/// The open panel, matching the Motion values in NotchApp: Coucou's two-card
/// layout needs more room than the old single deck.
const EXPANDED_W: f64 = 680.0;
const EXPANDED_H: f64 = 400.0;
/// The window is one fixed canvas, like Boring Notch: the shape animates
/// inside it and the native frame never moves. Resizing an NSWindow on every
/// hover was what made the old bar jump and clip. The canvas has room for the
/// largest size setting (135%) at full open without touching the frame.
const CANVAS_W: f64 = 1000.0;
const CANVAS_H: f64 = 560.0;
/// The size setting: 100% is the designed shape, 75% is small and 135% large.
const MIN_SCALE: f64 = 0.75;
const MAX_SCALE: f64 = 1.35;
const CHAT_W: f64 = 392.0;
const CHAT_INSET: f64 = 14.0;
const CHAT_TOP: f64 = 44.0;

pub const DEFAULT_SHORTCUT: &str = "Alt+Space";
pub const DEFAULT_CHAT_SHORTCUT: &str = "Alt+Shift+Space";

/// What the notch remembers between launches. The webview keeps the same
/// values in its settings store; this copy is what lets the app decide
/// whether to build the window at all, before any JavaScript has run.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct NotchState {
    enabled: bool,
    shortcut: String,
    chat_shortcut: String,
    /// Visual size of the notch, 0.75 to 1.35. The native hit area follows it.
    scale: f64,
}

impl Default for NotchState {
    fn default() -> Self {
        Self {
            enabled: true,
            shortcut: DEFAULT_SHORTCUT.to_string(),
            chat_shortcut: DEFAULT_CHAT_SHORTCUT.to_string(),
            scale: 1.0,
        }
    }
}

fn state_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".lantas").join("notch.json")
}

pub fn read_state() -> NotchState {
    let mut state = fs::read_to_string(state_path())
        .ok()
        .and_then(|text| serde_json::from_str::<NotchState>(&text).ok())
        .unwrap_or_default();
    if state.shortcut.trim().is_empty() {
        state.shortcut = DEFAULT_SHORTCUT.to_string();
    }
    if state.chat_shortcut.trim().is_empty() {
        state.chat_shortcut = DEFAULT_CHAT_SHORTCUT.to_string();
    }
    if !state.scale.is_finite() || state.scale <= 0.0 {
        state.scale = 1.0;
    }
    state.scale = state.scale.clamp(MIN_SCALE, MAX_SCALE);
    state
}

fn write_state(state: &NotchState) {
    let path = state_path();
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, text);
    }
}

#[cfg(target_os = "macos")]
mod screen_metrics {
    use std::os::raw::c_double;

    extern "C" {
        fn lantas_notch_metrics(notch_width: *mut c_double, top_inset: *mut c_double);
    }

    /// Width of the camera housing and the menu bar height, or (0, 0) on a
    /// display without a notch. Uses the same Objective-C bridge as the media
    /// reader, so there is no second helper to build.
    pub fn notch() -> (f64, f64) {
        let mut width = 0.0_f64;
        let mut top = 0.0_f64;
        unsafe {
            lantas_notch_metrics(&mut width, &mut top);
        }
        (width, top)
    }
}

/// The bar is the camera housing plus one shoulder on each side, so it reads
/// as part of the notch instead of a floating rectangle. External displays
/// keep the standard width.
fn collapsed_width() -> f64 {
    #[cfg(target_os = "macos")]
    {
        let (notch, _) = screen_metrics::notch();
        if notch > 0.0 {
            return (notch + SHOULDER_W).clamp(260.0, 380.0);
        }
    }
    COLLAPSED_W
}

fn display(app: &AppHandle) -> Result<(f64, f64, f64, f64), String> {
    let monitor = app
        .primary_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "No display is available.".to_string())?;
    let scale = monitor.scale_factor();
    let size = monitor.size().to_logical::<f64>(scale);
    let position = monitor.position().to_logical::<f64>(scale);
    Ok((position.x, position.y, size.width, size.height))
}

/// Set once the app is running, so the AppKit drag callbacks can tell the
/// notch page what happened without holding a window pointer.
static DROP_APP: OnceLock<AppHandle> = OnceLock::new();

#[cfg(target_os = "macos")]
mod drop_bridge {
    use std::os::raw::{c_char, c_int, c_void};

    extern "C" {
        pub fn lantas_install_drop_view(
            window: *mut c_void,
            callback: extern "C" fn(c_int, *const c_char),
        );
        pub fn lantas_drag_files(
            window: *mut c_void,
            paths_json: *const c_char,
            on_end: extern "C" fn(),
        ) -> c_int;
        pub fn lantas_write_file_icon(path: *const c_char, out_png: *const c_char) -> c_int;
    }
}

/// Finder drag over the notch: 1 enter, 0 leave, 2 drop. AppKit calls this on
/// the main thread, so emitting to the webview is safe.
#[cfg(target_os = "macos")]
extern "C" fn on_notch_drop(phase: std::os::raw::c_int, paths_json: *const std::os::raw::c_char) {
    let paths: Vec<String> = if paths_json.is_null() {
        Vec::new()
    } else {
        let text = unsafe { std::ffi::CStr::from_ptr(paths_json) }
            .to_string_lossy()
            .to_string();
        serde_json::from_str::<Vec<String>>(&text).unwrap_or_default()
    };
    let Some(app) = DROP_APP.get() else {
        return;
    };
    match phase {
        1 => {
            DRAG_ACTIVE.store(true, Ordering::SeqCst);
            let _ = app.emit_to("notch", "lantas:notch-drag", serde_json::json!({ "phase": "enter" }));
        }
        2 => {
            DRAG_ACTIVE.store(false, Ordering::SeqCst);
            let _ = app.emit_to(
                "notch",
                "lantas:notch-drag",
                serde_json::json!({ "phase": "drop", "paths": paths }),
            );
        }
        _ => {
            DRAG_ACTIVE.store(false, Ordering::SeqCst);
            let _ = app.emit_to("notch", "lantas:notch-drag", serde_json::json!({ "phase": "leave" }));
        }
    }
}

#[cfg(target_os = "macos")]
extern "C" fn on_notch_drag_end() {
    if let Some(app) = DROP_APP.get() {
        let _ = app.emit_to("notch", "lantas:notch-drag-end", ());
    }
}

static NOTCH_WATCH: AtomicBool = AtomicBool::new(false);
static POINTER_WATCH: AtomicBool = AtomicBool::new(false);
static POINTER_INSIDE: AtomicBool = AtomicBool::new(false);
/// Set while a file is being dragged towards the bar. macOS keeps the button
/// down across two windows, so the button alone cannot tell a local click from
/// a Finder drag and the bar must not close under it. The webview sets this
/// when a drag enters and clears it on leave or drop.
static DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);

/// The part of the transparent canvas that is allowed to take a click. The
/// webview reports the current open/closed size; the native side polls the
/// cursor and turns mouse capture off everywhere else. A drag in flight
/// widens the zone to the whole open shape, so the panel cannot close under a
/// file that is on its way in.
static ZONE: Mutex<(f64, f64)> = Mutex::new((COLLAPSED_W, COLLAPSED_H));
/// Cached copy of the size setting, so the pointer thread never reads a file.
static SCALE: Mutex<f64> = Mutex::new(1.0);

fn set_zone(width: f64, height: f64) {
    if let Ok(mut zone) = ZONE.lock() {
        *zone = (width, height);
    }
}

fn set_scale_cache(scale: f64) {
    if let Ok(mut current) = SCALE.lock() {
        *current = scale.clamp(MIN_SCALE, MAX_SCALE);
    }
}

fn current_scale() -> f64 {
    SCALE
        .lock()
        .map(|scale| *scale)
        .unwrap_or(1.0)
        .clamp(MIN_SCALE, MAX_SCALE)
}

/// Places the fixed canvas at the top centre of the primary display. Called
/// when the window is built, when the display changes, and when a shortcut
/// summons the bar. The size never changes after this.
fn place_canvas(window: &WebviewWindow, app: &AppHandle) -> Result<(), String> {
    let (x, y, width, _height) = display(app)?;
    window
        .set_size(LogicalSize::new(CANVAS_W, CANVAS_H))
        .map_err(|error| error.to_string())?;
    window
        .set_position(LogicalPosition::new(x + (width - CANVAS_W) / 2.0, y))
        .map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    crate::lock_window_in_place(window);
    set_zone(collapsed_width(), PEEK_H);
    Ok(())
}

/// Reuses the bar or builds it. The bar starts collapsed and above everything,
/// with no focus, so it never takes a keystroke from the app being used.
pub fn ensure_notch(app: &AppHandle) -> Result<WebviewWindow, String> {
    let saved = read_state();
    set_scale_cache(saved.scale);
    if let Some(window) = app.get_webview_window("notch") {
        return Ok(window);
    }

    let (x, y, width, _height) = display(app)?;
    let window = WebviewWindowBuilder::new(app, "notch", WebviewUrl::App("index.html".into()))
        .initialization_script("window.__lantasNotch = true;")
        .title("Lantas Notch")
        .decorations(false)
        .transparent(true)
        .accept_first_mouse(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(true)
        .inner_size(CANVAS_W, CANVAS_H)
        .position(x + (width - CANVAS_W) / 2.0, y)
        .build()
        .map_err(|error| format!("notch: {error}"))?;

    #[cfg(target_os = "macos")]
    {
        let _ = window.set_visible_on_all_workspaces(true);
        crate::float_notch_above_everything(&window);
        // The notch belongs to the Mac, not to the pointer: it cannot be
        // dragged, and the anchor watch puts it back if the system moves it.
        crate::lock_window_in_place(&window);
        // The canvas is mostly empty air. Start by passing every click through;
        // the cursor watcher turns capture on only over the visible shape.
        let _ = window.set_ignore_cursor_events(true);
        // Finder drags are handled by Coucou's AppKit drop view: it claims the
        // drag destination above the webview and answers AppKit's private
        // _hitTest:dragTypes: lookup even while the canvas is click-through.
        let _ = DROP_APP.set(app.clone());
        if let Ok(native) = window.ns_window() {
            unsafe { drop_bridge::lantas_install_drop_view(native, on_notch_drop) };
        }
        start_pointer_watch(app);
    }
    start_top_watch(app);
    start_anchor_watch(app);
    Ok(window)
}

#[cfg(target_os = "macos")]
mod cursor {
    use std::os::raw::{c_double, c_int};

    extern "C" {
        fn lantas_cursor_position(x: *mut c_double, y: *mut c_double);
        fn lantas_mouse_down() -> c_int;
        fn lantas_drag_has_files() -> c_int;
    }

    /// Cursor in screen points, with the origin at the top left of the primary
    /// display. Matches the window position reported by Tauri.
    pub fn position() -> Option<(f64, f64)> {
        let mut x = 0.0_f64;
        let mut y = 0.0_f64;
        unsafe { lantas_cursor_position(&mut x, &mut y) };
        if x.is_finite() && y.is_finite() {
            Some((x, y))
        } else {
            None
        }
    }

    /// True while the primary mouse button is held. A file drag holds it down.
    pub fn mouse_down() -> bool {
        unsafe { lantas_mouse_down() & 1 == 1 }
    }

    /// True while a Finder drag that carries files is in flight.
    pub fn dragging_files() -> bool {
        unsafe { lantas_drag_has_files() != 0 }
    }
}

/// Toggles mouse capture between the visible notch shape and the transparent
/// canvas around it. Without this, the fixed canvas would sit above every app
/// and eat clicks across a 700 × 340 rectangle.
#[cfg(target_os = "macos")]
fn start_pointer_watch(app: &AppHandle) {
    if POINTER_WATCH.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut inside = false;
        loop {
            let Some(window) = app.get_webview_window("notch") else {
                POINTER_WATCH.store(false, Ordering::SeqCst);
                return;
            };
            if !window.is_visible().unwrap_or(false) {
                if inside {
                    inside = false;
                    POINTER_INSIDE.store(false, Ordering::SeqCst);
                    let _ = window.set_ignore_cursor_events(true);
                    let _ = app.emit_to("notch", "lantas:notch-pointer", false);
                }
                std::thread::sleep(std::time::Duration::from_millis(240));
                continue;
            }

            let scale = window.scale_factor().unwrap_or(1.0);
            let pos = window
                .outer_position()
                .map(|point| point.to_logical::<f64>(scale))
                .ok();
            let size = window
                .outer_size()
                .map(|size| size.to_logical::<f64>(scale))
                .ok();
            let cursor = cursor::position();
            let drag_files = cursor::dragging_files();
            let mut zone = ZONE.lock().map(|zone| *zone).unwrap_or((COLLAPSED_W, COLLAPSED_H));
            // While a file drag is in flight the whole transparent canvas is
            // a drop target, like Coucou's FileDropNSView. The window must stop
            // passing mouse events through so AppKit routes the drag to the
            // native drop view.
            if cursor::mouse_down() || DRAG_ACTIVE.load(Ordering::SeqCst) || drag_files {
                zone = (EXPANDED_W, EXPANDED_H);
            }
            // The page draws the shape at the size setting, so the hit area
            // grows and shrinks with it around the same top centre.
            let scale = current_scale();
            zone = (zone.0 * scale, zone.1 * scale);

            let (now_inside, near) = match (cursor, pos, size) {
                (Some((cx, cy)), Some(pos), Some(size)) => {
                    let local_x = cx - pos.x;
                    let local_y = cy - pos.y;
                    let left = (size.width - zone.0) / 2.0 - 5.0;
                    let right = left + zone.0 + 10.0;
                    // Only the visible shape takes the pointer when nothing is
                    // dragged. During a file drag the whole canvas answers so
                    // the file can land anywhere on the open notch.
                    let hit = local_y >= -2.0
                        && local_y <= zone.1 + 8.0
                        && local_x >= left
                        && local_x <= right;
                    let in_canvas = local_x >= 0.0
                        && local_x <= size.width
                        && local_y >= 0.0
                        && local_y <= size.height;
                    let drag_over = drag_files && in_canvas;
                    let near = local_x >= -80.0
                        && local_x <= size.width + 80.0
                        && local_y >= -40.0
                        && local_y <= size.height + 80.0;
                    (hit || drag_over, near)
                }
                _ => (false, true),
            };

            if now_inside != inside {
                inside = now_inside;
                POINTER_INSIDE.store(inside, Ordering::SeqCst);
                let _ = window.set_ignore_cursor_events(!inside);
                let _ = app.emit_to("notch", "lantas:notch-pointer", inside);
            }
            // The pointer has to answer the moment it reaches the bar. 16 ms
            // near and on the notch keeps hover close to the display refresh;
            // far away there is nothing to watch, so poll slowly. A file drag
            // bumps the rate too, so the canvas stops passing clicks through
            // before Finder reaches it.
            std::thread::sleep(std::time::Duration::from_millis(
                if near || inside || drag_files { 16 } else { 120 },
            ));
        }
    });
}

/// Re-asserts the bar above every Space from the native side.
///
/// macOS lowers a floating window when another app owns a full-screen Space,
/// and the webview cannot fix that from JavaScript: its timers are throttled
/// while it is behind. This thread touches only the NSWindow level and the
/// collection behaviour, never the page, so the bar comes back on its own.
fn start_top_watch(app: &AppHandle) {
    if NOTCH_WATCH.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1600));
        let Some(window) = app.get_webview_window("notch") else {
            NOTCH_WATCH.store(false, Ordering::SeqCst);
            return;
        };
        if !window.is_visible().unwrap_or(false) {
            continue;
        }
        #[cfg(target_os = "macos")]
        {
            let _ = window.set_visible_on_all_workspaces(true);
            let _ = window.set_always_on_top(true);
            crate::float_notch_above_everything(&window);
            crate::lock_window_in_place(&window);
        }
    });
}

static ANCHOR_WATCH: AtomicBool = AtomicBool::new(false);

/// Keeps the canvas at the top centre of the primary display.
///
/// The window cannot be dragged, but macOS can still move it after a display
/// change, a wake from sleep or a Space switch. This watches where it really
/// is and puts it back on the top edge, with the camera housing in the middle.
fn start_anchor_watch(app: &AppHandle) {
    if ANCHOR_WATCH.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(1200));
        let Some(window) = app.get_webview_window("notch") else {
            ANCHOR_WATCH.store(false, Ordering::SeqCst);
            return;
        };
        if !window.is_visible().unwrap_or(false) {
            continue;
        }
        let Ok((x, y, width, _height)) = display(&app) else {
            continue;
        };
        let expected_x = x + (width - CANVAS_W) / 2.0;
        if let Ok(position) = window.outer_position() {
            let factor = window.scale_factor().unwrap_or(1.0);
            let logical: LogicalPosition<f64> = position.to_logical(factor);
            if (logical.x - expected_x).abs() > 1.0 || (logical.y - y).abs() > 1.0 {
                let _ = window.set_position(LogicalPosition::new(expected_x, y));
            }
        }
        #[cfg(target_os = "macos")]
        crate::lock_window_in_place(&window);
    });
}

/// Whether the Lantas switch for the notch is on.
pub fn is_enabled() -> bool {
    read_state().enabled
}

/// The notch is the real Boring Notch app (vendor/boringnotch). It has its
/// own window, hover, shortcuts and settings; Lantas only starts and stops
/// it and keeps the side chat shortcut.
pub fn startup(app: &AppHandle) -> Result<(), String> {
    let state = read_state();
    set_scale_cache(state.scale);
    #[cfg(target_os = "macos")]
    {
        let _ = apply_shortcuts(app, &state.shortcut, &state.chat_shortcut);
    }
    if !state.enabled {
        // The switch in Settings means what it says: no notch process, no
        // buttons held, nothing running in the background.
        return Ok(());
    }
    crate::boring_notch::startup(app)
}

/// Opens the notch. Boring Notch is its own app, so this starts it if needed,
/// reveals it even while it is hidden for the front app or for all apps, and
/// opens the deck.
fn summon(app: &AppHandle, _mode: &str) -> Result<(), String> {
    crate::boring_notch::reveal(app)
}

fn apply_shortcuts(app: &AppHandle, notch: &str, chat: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

        let manager = app.global_shortcut();
        let _ = manager.unregister_all();

        manager
            .on_shortcut(notch, move |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    // Always opens and reveals the notch. The old toggle
                    // killed the helper on the second press, which looked
                    // exactly like a notch that stopped working.
                    let _ = crate::boring_notch::reveal(app);
                }
            })
            .map_err(|error| format!("notch shortcut: {error}"))?;

        if !chat.trim().is_empty() && chat != notch {
            manager
                .on_shortcut(chat, move |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        // The chat is the right-side panel, never a pane inside
                        // the notch: the shortcut shows or hides it.
                        let _ = toggle_chat(app);
                    }
                })
                .map_err(|error| format!("chat shortcut: {error}"))?;
        }

        // Draw a loop around anything on screen. This is the mouse version of
        // Ctrl+Option talking: the loop is added to the message as context.
        // The binding is optional; another app may already own it.
        let _ = manager.on_shortcut("Control+Alt+D", move |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                crate::safety::draw_shortcut_trigger(app);
            }
        });
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, notch, chat);
        Ok(())
    }
}

#[tauri::command]
pub fn notch_set_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    let mut state = read_state();
    state.enabled = enabled;
    write_state(&state);

    if !enabled {
        if let Some(window) = app.get_webview_window("notch") {
            let _ = window.hide();
        }
        if let Some(window) = app.get_webview_window("notch-chat") {
            let _ = window.hide();
        }
        #[cfg(target_os = "macos")]
        {
            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            let _ = app.global_shortcut().unregister_all();
            crate::boring_notch::stop();
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        // Switching the notch on shows it at once, even if the app in front is
        // in the hidden list or every app is hidden. This only reveals the
        // notch: it must not open the deck on every Lantas launch.
        crate::boring_notch::show(&app)?;
        let _ = apply_shortcuts(&app, &state.shortcut, &state.chat_shortcut);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = &app;
    }
    Ok(())
}

/// One binding opens the notch, the other toggles the right-side chat panel.
#[tauri::command]
pub fn notch_set_shortcuts(
    app: AppHandle,
    shortcut: String,
    chat_shortcut: String,
) -> Result<(), String> {
    let notch = shortcut.trim().to_string();
    let chat = chat_shortcut.trim().to_string();
    if notch.is_empty() {
        return Err("Choose a combination for the notch.".into());
    }
    if chat == notch {
        return Err("Give the notch and the chat different combinations.".into());
    }

    apply_shortcuts(&app, &notch, &chat)?;

    let mut state = read_state();
    state.shortcut = notch;
    state.chat_shortcut = chat;
    write_state(&state);
    Ok(())
}

/// Kept for older windows that only know the single binding.
#[tauri::command]
pub fn notch_set_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let state = read_state();
    notch_set_shortcuts(app, shortcut, state.chat_shortcut)
}

/// Shows the notch right now, even while it is hidden for the app in front or
/// for every app, and opens it. Settings calls this from Open the notch.
#[tauri::command]
pub fn notch_reveal(app: AppHandle) -> Result<(), String> {
    let state = read_state();
    if !state.enabled {
        return Err("The notch is off. Turn it on in Settings → Notch.".into());
    }
    summon(&app, "notch")
}

#[tauri::command]
pub fn notch_open(app: AppHandle, mode: String) -> Result<(), String> {
    let state = read_state();
    if !state.enabled {
        return Err("The notch is off. Turn it on in Settings → Notch.".into());
    }
    if mode == "chat" {
        // The chat is the right-side window beside the notch.
        return show_chat(&app);
    }
    summon(&app, "notch")
}

/// Whether the pointer is over the visible hand at this moment. The page asks
/// once after it mounts, because the first native event can land before React
/// has installed its listener.
#[tauri::command]
pub fn notch_pointer_state() -> bool {
    POINTER_INSIDE.load(Ordering::SeqCst)
}

/// Marks a file drag in or out. While it is on, the whole open shape takes
/// drops and the bar does not close.
#[tauri::command]
pub fn notch_set_drag(active: bool) -> Result<(), String> {
    DRAG_ACTIVE.store(active, Ordering::SeqCst);
    Ok(())
}

/// Starts a real macOS drag of shelf files, so they can be dropped into
/// Finder, Mail, the Desktop or any other app. Called from a pointer handler
/// while the mouse button is still down.
#[tauri::command]
pub fn notch_drag_out(window: WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let valid: Vec<String> = paths
            .into_iter()
            .map(|path| path.trim().to_string())
            .filter(|path| {
                let candidate = PathBuf::from(path);
                candidate.is_absolute() && candidate.exists()
            })
            .take(16)
            .collect();
        if valid.is_empty() {
            return Err("That file is no longer on disk.".to_string());
        }
        let json = serde_json::to_string(&valid).map_err(|error| error.to_string())?;
        let text = std::ffi::CString::new(json).map_err(|error| error.to_string())?;
        let native = window.ns_window().map_err(|error| error.to_string())?;
        let started = unsafe { drop_bridge::lantas_drag_files(native, text.as_ptr(), on_notch_drag_end) };
        if started == 1 {
            Ok(())
        } else {
            Err("Could not start the drag.".to_string())
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, paths);
        Err("Dragging files out is only available on macOS.".to_string())
    }
}

static PREVIEW_COUNT: AtomicU64 = AtomicU64::new(0);

/// A small preview image for one shelf item, as a data URL.
///
/// Quick Look draws photos, PDFs, documents and videos. When Quick Look has
/// nothing for a file, the real Finder icon is drawn instead, so every tile
/// still shows what the item is rather than only its name.
#[tauri::command(async)]
pub fn notch_shelf_preview(path: String) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine as _};

        let source = existing_path(&path)?;
        let stamp = PREVIEW_COUNT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "lantas-preview-{}-{}",
            std::process::id(),
            stamp
        ));
        let _ = fs::create_dir_all(&dir);

        let _ = Command::new("/usr/bin/qlmanage")
            .args(["-t", "-s", "320", "-o"])
            .arg(&dir)
            .arg(&source)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();

        let mut image: Option<PathBuf> = None;
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let candidate = entry.path();
                let is_png = candidate
                    .extension()
                    .and_then(|value| value.to_str())
                    .map(|value| value.eq_ignore_ascii_case("png"))
                    .unwrap_or(false);
                if is_png && fs::metadata(&candidate).map(|meta| meta.len() > 200).unwrap_or(false) {
                    image = Some(candidate);
                    break;
                }
            }
        }
        if image.is_none() {
            let out = dir.join("icon.png");
            if let (Ok(cpath), Ok(cout)) = (
                std::ffi::CString::new(source.to_string_lossy().as_bytes()),
                std::ffi::CString::new(out.to_string_lossy().as_bytes()),
            ) {
                let made = unsafe { drop_bridge::lantas_write_file_icon(cpath.as_ptr(), cout.as_ptr()) };
                if made == 1 && fs::metadata(&out).map(|meta| meta.len() > 200).unwrap_or(false) {
                    image = Some(out);
                }
            }
        }

        let result = match image.and_then(|file| fs::read(&file).ok()) {
            Some(bytes) if bytes.len() < 2_000_000 => {
                Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
            }
            _ => Err("No preview could be made for that file.".to_string()),
        };
        let _ = fs::remove_dir_all(&dir);
        result
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err("Previews need the macOS app.".to_string())
    }
}

/// Sets how large the notch draws, from 75% to 135%. The page reads the same
/// value from its settings; the native hit area follows it at once.
#[tauri::command]
pub fn notch_set_scale(app: AppHandle, scale: f64) -> Result<(), String> {
    if !scale.is_finite() {
        return Err("The notch size must be a number.".into());
    }
    let next = scale.clamp(MIN_SCALE, MAX_SCALE);
    let mut state = read_state();
    state.scale = next;
    write_state(&state);
    set_scale_cache(next);
    let _ = app.emit_to("notch", "lantas:notch-scale", next);
    Ok(())
}

#[tauri::command]
pub fn notch_set_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    // The Lantas webview notch is gone; Boring Notch owns its window.
    let _ = &app;
    if expanded {
        set_zone(EXPANDED_W, EXPANDED_H);
    } else {
        set_zone(collapsed_width(), PEEK_H);
    }
    Ok(())
}

/// Shows the right-side chat, creating it once. Used by the notch's Ask row and
/// by Settings, where clicking twice should not hide the chat.
pub fn show_chat(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("notch-chat") {
        window.show().map_err(|error| error.to_string())?;
        let _ = window.set_focus();
        return Ok(());
    }

    let (x, y, width, height) = display(app)?;
    let chat_h = (height - CHAT_TOP - CHAT_INSET).max(420.0);
    let chat_x = x + width - CHAT_W - CHAT_INSET;
    let window = WebviewWindowBuilder::new(app, "notch-chat", WebviewUrl::App("index.html".into()))
        .initialization_script("window.__lantasNotchChat = true;")
        .title("Lantas Chat")
        .decorations(false)
        .transparent(true)
        .accept_first_mouse(true)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .focused(true)
        .visible(true)
        .inner_size(CHAT_W, chat_h)
        .min_inner_size(320.0, 380.0)
        .position(chat_x, y + CHAT_TOP)
        .build()
        .map_err(|error| format!("notch chat: {error}"))?;

    #[cfg(target_os = "macos")]
    {
        let _ = window.set_visible_on_all_workspaces(true);
        // The panel is opened from inside another app, often a full-screen one,
        // so it belongs at the same level as the screen card.
        crate::float_above_everything(&window);
    }
    let _ = window.set_focus();
    Ok(())
}

/// Opens or closes the right-side chat. This is what the global shortcut calls.
pub fn toggle_chat(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("notch-chat") {
        if window.is_visible().unwrap_or(false) {
            window.hide().map_err(|error| error.to_string())?;
            return Ok(());
        }
    }
    show_chat(app)
}

#[tauri::command]
pub fn notch_chat_show(app: AppHandle) -> Result<(), String> {
    show_chat(&app)
}

#[tauri::command]
pub fn notch_chat_toggle(app: AppHandle) -> Result<(), String> {
    toggle_chat(&app)
}

#[tauri::command]
pub fn notch_chat_hide(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("notch-chat") {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Brings Lantas forward from an agent row or an empty state.
#[tauri::command]
pub fn notch_focus_main(app: AppHandle) -> Result<(), String> {
    if let Some(chat) = app.get_webview_window("notch-chat") {
        let _ = chat.hide();
    }
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|error| error.to_string())?;
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(())
}

/* ------------------------------------------------------------------ *
 * Music
 * ------------------------------------------------------------------ */

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchMedia {
    app: String,
    playing: bool,
    title: String,
    artist: String,
    position: f64,
    duration: f64,
    /// A URL or an inline data URL for the current artwork.
    artwork: String,
}

/// macOS's own now-playing feed, through the private MediaRemote framework.
///
/// AppleScript only sees Music and Spotify. MediaRemote sees whatever is
/// playing — Safari, Chrome, Podcasts, a native player — which is what a notch
/// is expected to show. The Objective-C side is loaded at run time, so this
/// module is a best-effort path with the AppleScript reader as its fallback.
#[cfg(target_os = "macos")]
mod media_remote {
    use super::NotchMedia;
    use std::ffi::CStr;
    use std::os::raw::{c_char, c_double, c_int};

    extern "C" {
        fn lantas_now_playing_json() -> *mut c_char;
        fn lantas_media_free(value: *mut c_char);
        fn lantas_media_command(command: c_int) -> c_int;
        fn lantas_media_seek(seconds: c_double) -> c_int;
    }

    pub fn now_playing() -> Option<NotchMedia> {
        unsafe {
            let raw = lantas_now_playing_json();
            if raw.is_null() {
                return None;
            }
            let text = CStr::from_ptr(raw).to_string_lossy().to_string();
            lantas_media_free(raw);
            let value: serde_json::Value = serde_json::from_str(&text).ok()?;
            let title = value
                .get("title")
                .and_then(|entry| entry.as_str())
                .unwrap_or("")
                .to_string();
            if title.trim().is_empty() {
                return None;
            }
            let app = value
                .get("app")
                .and_then(|entry| entry.as_str())
                .unwrap_or("")
                .to_string();
            Some(NotchMedia {
                app: if app.is_empty() {
                    "Now playing".to_string()
                } else {
                    app
                },
                playing: value
                    .get("playing")
                    .and_then(|entry| entry.as_bool())
                    .unwrap_or(false),
                title,
                artist: value
                    .get("artist")
                    .and_then(|entry| entry.as_str())
                    .unwrap_or("")
                    .to_string(),
                position: value
                    .get("position")
                    .and_then(|entry| entry.as_f64())
                    .unwrap_or(0.0),
                duration: value
                    .get("duration")
                    .and_then(|entry| entry.as_f64())
                    .unwrap_or(0.0),
                artwork: value
                    .get("artwork")
                    .and_then(|entry| entry.as_str())
                    .unwrap_or("")
                    .to_string(),
            })
        }
    }

    pub fn command(action: &str) -> bool {
        let code = match action {
            "playpause" => 2,
            "next" => 4,
            "previous" => 5,
            _ => return false,
        };
        unsafe { lantas_media_command(code) == 1 }
    }

    pub fn seek(seconds: f64) -> bool {
        unsafe { lantas_media_seek(seconds) == 1 }
    }
}

/// macOS 15.4 stopped giving ordinary apps the MediaRemote read API. Boring
/// Notch solved it with ungive/mediaremote-adapter: Apple's own `/usr/bin/perl`
/// loads a small framework and streams the system now-playing record as JSON.
/// The framework is built into the app on macOS; see scripts/prepare-mediaremote.sh.
#[cfg(target_os = "macos")]
mod media_adapter {
    use super::NotchMedia;
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};
    use std::sync::{Mutex, OnceLock};
    use tauri::path::BaseDirectory;
    use tauri::{AppHandle, Emitter, Manager};

    static STATE: OnceLock<Mutex<Option<NotchMedia>>> = OnceLock::new();
    static STARTED: OnceLock<()> = OnceLock::new();

    fn state() -> &'static Mutex<Option<NotchMedia>> {
        STATE.get_or_init(|| Mutex::new(None))
    }

    fn friendly_app(bundle: &str) -> String {
        match bundle {
            "com.apple.Music" => "Music".into(),
            "com.spotify.client" => "Spotify".into(),
            "com.apple.Safari" => "Safari".into(),
            "com.google.Chrome" => "Chrome".into(),
            "com.apple.Podcasts" => "Podcasts".into(),
            "com.apple.TV" => "TV".into(),
            "com.apple.QuickTimePlayerX" => "QuickTime".into(),
            "" => "Now playing".into(),
            other => other
                .rsplit('.')
                .next()
                .filter(|part| !part.is_empty())
                .unwrap_or("Now playing")
                .to_string(),
        }
    }

    fn artwork(payload: &serde_json::Value) -> Option<String> {
        let data = payload.get("artworkData")?.as_str()?.trim();
        if data.is_empty() {
            return None;
        }
        let mime = payload
            .get("artworkMimeType")
            .and_then(|entry| entry.as_str())
            .filter(|value| value.starts_with("image/"))
            .unwrap_or("image/jpeg");
        let url = format!("data:{mime};base64,{data}");
        // The live wing only needs a thumbnail. A giant cover would copy
        // hundreds of kilobytes to the webview on every update.
        if url.len() <= 400_000 {
            Some(url)
        } else {
            None
        }
    }

    fn apply(payload: &serde_json::Value, diff: bool) {
        let Ok(mut guard) = state().lock() else {
            return;
        };
        if diff
            && payload
                .get("title")
                .is_some_and(|value| value.is_null())
        {
            *guard = None;
            return;
        }
        if !diff {
            *guard = Some(NotchMedia {
                app: "Now playing".into(),
                playing: false,
                title: String::new(),
                artist: String::new(),
                position: 0.0,
                duration: 0.0,
                artwork: String::new(),
            });
        }
        let Some(media) = guard.as_mut() else {
            return;
        };

        if let Some(text) = payload.get("title").and_then(|value| value.as_str()) {
            media.title = text.trim().to_string();
        }
        if let Some(text) = payload.get("artist").and_then(|value| value.as_str()) {
            media.artist = text.trim().to_string();
        }
        if let Some(value) = payload.get("duration").and_then(|value| value.as_f64()) {
            if value.is_finite() && value >= 0.0 {
                media.duration = value;
            }
        }
        if let Some(value) = payload.get("elapsedTime").and_then(|value| value.as_f64()) {
            if value.is_finite() && value >= 0.0 {
                media.position = value;
            }
        }
        if let Some(value) = payload.get("playing").and_then(|value| value.as_bool()) {
            media.playing = value;
        }
        if let Some(value) = artwork(payload) {
            media.artwork = value;
        } else if !diff {
            media.artwork.clear();
        }
        let bundle = payload
            .get("parentApplicationBundleIdentifier")
            .and_then(|value| value.as_str())
            .or_else(|| payload.get("bundleIdentifier").and_then(|value| value.as_str()))
            .unwrap_or("");
        if !bundle.is_empty() {
            media.app = friendly_app(bundle);
        }

        let empty = media.title.trim().is_empty();
        if empty {
            *guard = None;
        }
    }

    pub fn start(app: &AppHandle) {
        if STARTED.set(()).is_err() {
            return;
        }
        let Ok(dir) = app.path().resolve("mediaremote", BaseDirectory::Resource) else {
            return;
        };
        let script = dir.join("mediaremote-adapter.pl");
        let framework = dir.join("MediaRemoteAdapter.framework");
        if !script.exists() || !framework.exists() {
            return;
        }
        let child = Command::new("/usr/bin/perl")
            .arg(&script)
            .arg(&framework)
            .args(["stream", "--debounce=120"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn();
        let Ok(mut child) = child else {
            return;
        };
        let Some(stdout) = child.stdout.take() else {
            return;
        };
        let app = app.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().flatten() {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                    continue;
                };
                if value.get("type").and_then(|entry| entry.as_str()) != Some("data") {
                    continue;
                }
                let Some(payload) = value.get("payload") else {
                    continue;
                };
                let diff = value.get("diff").and_then(|entry| entry.as_bool()).unwrap_or(false);
                apply(payload, diff);
                let _ = app.emit_to("notch", "lantas:notch-media", ());
            }
            if let Ok(mut guard) = state().lock() {
                *guard = None;
            }
        });
        // Dropping a Child leaves it running, but keep the handle on purpose so
        // nothing closes the stream while the app is alive.
        std::mem::forget(child);
    }

    pub fn current() -> Option<NotchMedia> {
        state().lock().ok().and_then(|guard| (*guard).clone())
    }
}

#[cfg(target_os = "macos")]
fn now_playing_mac() -> Option<NotchMedia> {
    // Read whichever player is open, preferring Spotify. Both are asked only
    // after `is running`, which never launches them.
    let script = r#"
set output to ""
if application "Spotify" is running then
  tell application "Spotify"
    set artworkUrl to "none"
    try
      set artworkUrl to artwork url of current track
    end try
    if artworkUrl is missing value or artworkUrl is "" then set artworkUrl to "none"
    set output to "Spotify" & linefeed & (player state as string) & linefeed & (name of current track) & linefeed & (artist of current track) & linefeed & (player position as string) & linefeed & ((duration of current track) / 1000 as string) & linefeed & artworkUrl
  end tell
else if application "Music" is running then
  tell application "Music"
    set output to "Music" & linefeed & (player state as string) & linefeed & (name of current track) & linefeed & (artist of current track) & linefeed & (player position as string) & linefeed & (duration of current track as string) & linefeed & "none"
  end tell
end if
return output
"#;
    let result = Command::new("osascript").arg("-e").arg(script).output().ok()?;
    if !result.status.success() {
        return None;
    }
    // AppleScript order: app, player state, title, artist, position,
    // duration, artwork ("none" when the player exposes no URL).
    let text = String::from_utf8_lossy(&result.stdout);
    let fields: Vec<&str> = text.trim().split('\n').collect();
    if fields.len() < 6 || fields[0].trim().is_empty() {
        return None;
    }
    let artwork = fields.get(6).map(|value| value.trim()).unwrap_or("");
    Some(NotchMedia {
        app: fields[0].trim().to_string(),
        playing: fields[1].trim() == "playing",
        title: fields[2].trim().to_string(),
        artist: fields[3].trim().to_string(),
        position: fields[4].trim().parse().unwrap_or(0.0),
        duration: fields[5].trim().parse().unwrap_or(0.0),
        artwork: if artwork == "none" { String::new() } else { artwork.to_string() },
    })
}

#[tauri::command(async)]
pub fn notch_now_playing() -> Option<NotchMedia> {
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
    #[cfg(target_os = "macos")]
    {
        // The adapter stream first (it works on macOS 15.4+), then the direct
        // system feed, then the readable AppleScript fallback. The call blocks
        // briefly, so it runs off the UI thread (`async`).
        media_adapter::current()
            .or_else(media_remote::now_playing)
            .or_else(now_playing_mac)
    }
}

#[tauri::command]
pub fn notch_media_seek(position: f64) -> Result<(), String> {
    if !position.is_finite() {
        return Err("That seek position is not valid.".into());
    }
    let seconds = position.max(0.0);

    #[cfg(not(target_os = "macos"))]
    {
        let _ = seconds;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        if media_remote::seek(seconds) {
            return Ok(());
        }
        let script = format!(
            r#"
if application "Spotify" is running then
  tell application "Spotify" to set player position to {seconds:.3}
else if application "Music" is running then
  tell application "Music" to set player position to {seconds:.3}
else
  error "Nothing is playing in Music or Spotify."
end if
"#
        );
        let output = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err("Could not seek because Music or Spotify is not playing.".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn notch_media(action: String) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = action;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let command = match action.as_str() {
            "playpause" => "playpause",
            "next" => "next track",
            "previous" => "previous track",
            _ => return Err("Unknown media action.".into()),
        };
        if media_remote::command(&action) {
            return Ok(());
        }
        let script = format!(
            r#"
if application "Spotify" is running then
  tell application "Spotify" to {command}
else if application "Music" is running then
  tell application "Music" to {command}
end if
"#
        );
        let status = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .status()
            .map_err(|error| error.to_string())?;
        if !status.success() {
            return Err("Nothing is playing in Music or Spotify.".into());
        }
        Ok(())
    }
}

/* ------------------------------------------------------------------ *
 * System data
 * ------------------------------------------------------------------ */

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchStats {
    battery: Option<u8>,
    charging: bool,
    memory_used: u64,
    memory_total: u64,
    disk_used: u64,
    disk_total: u64,
    cpu: f64,
    cores: u32,
}

#[cfg(target_os = "macos")]
fn run_text(program: &str, args: &[&str]) -> String {
    Command::new(program)
        .args(args)
        .output()
        .ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn battery() -> (Option<u8>, bool) {
    let text = run_text("pmset", &["-g", "batt"]);
    let lower = text.to_lowercase();
    let level = text
        .split('%')
        .next()
        .and_then(|head| head.split_whitespace().last())
        .and_then(|value| value.parse::<u8>().ok());
    (level, lower.contains("ac power"))
}

#[cfg(target_os = "macos")]
fn memory() -> (u64, u64) {
    let total = run_text("sysctl", &["-n", "hw.memsize"])
        .trim()
        .parse::<u64>()
        .unwrap_or(0);
    let text = run_text("vm_stat", &[]);
    let page_size = text
        .lines()
        .next()
        .and_then(|line| line.split("page size of ").nth(1))
        .and_then(|rest| rest.split_whitespace().next())
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(4096);
    let pages = |prefix: &str| -> u64 {
        text.lines()
            .find(|line| line.starts_with(prefix))
            .and_then(|line| line.split(':').nth(1))
            .map(|value| value.trim().trim_end_matches('.').parse::<u64>().unwrap_or(0))
            .unwrap_or(0)
    };
    let used_pages = pages("Pages active") + pages("Pages wired down") + pages("Pages occupied by compressor");
    (used_pages * page_size, total)
}

#[cfg(target_os = "macos")]
fn disk() -> (u64, u64) {
    // The data volume is the one with the user's files. `-k` gives KiB.
    let text = run_text("df", &["-k", "/"]);
    let line = text.lines().nth(1).unwrap_or_default();
    let fields: Vec<&str> = line.split_whitespace().collect();
    if fields.len() < 3 {
        return (0, 0);
    }
    let total = fields[1].parse::<u64>().unwrap_or(0) * 1024;
    let used = fields[2].parse::<u64>().unwrap_or(0) * 1024;
    (used, total)
}

#[cfg(target_os = "macos")]
fn cpu_load(cores: u32) -> f64 {
    let text = run_text("ps", &["-A", "-o", "%cpu="]);
    let total: f64 = text
        .lines()
        .filter_map(|line| line.trim().parse::<f64>().ok())
        .sum();
    let count = cores.max(1) as f64;
    (total / count).clamp(0.0, 100.0)
}

#[tauri::command]
pub fn notch_stats() -> NotchStats {
    #[cfg(not(target_os = "macos"))]
    {
        NotchStats::default()
    }

    #[cfg(target_os = "macos")]
    {
        let (battery, charging) = battery();
        let (memory_used, memory_total) = memory();
        let (disk_used, disk_total) = disk();
        let cores = run_text("sysctl", &["-n", "hw.logicalcpu"])
            .trim()
            .parse::<u32>()
            .unwrap_or(8);
        NotchStats {
            battery,
            charging,
            memory_used,
            memory_total,
            disk_used,
            disk_total,
            cpu: cpu_load(cores),
            cores,
        }
    }
}

/* ------------------------------------------------------------------ *
 * Calendar and reminders
 * ------------------------------------------------------------------ */

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchAgendaItem {
    id: String,
    /// "event" or "reminder".
    kind: String,
    title: String,
    /// Local ISO-8601, e.g. "2026-12-06T09:30:00". Empty when unknown.
    start: String,
    end: String,
    calendar: String,
    all_day: bool,
    completed: bool,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchAgenda {
    items: Vec<NotchAgendaItem>,
    error: Option<String>,
}

fn iso_local(fields: &[&str], offset: usize) -> String {
    let number = |index: usize| {
        fields
            .get(index)
            .and_then(|value| value.trim().parse::<i32>().ok())
    };
    let year = number(offset);
    let month = number(offset + 1);
    let day = number(offset + 2);
    let hour = number(offset + 3);
    let minute = number(offset + 4);
    match (year, month, day, hour, minute) {
        (Some(year), Some(month), Some(day), Some(hour), Some(minute))
            if (1..=12).contains(&month)
                && (1..=31).contains(&day)
                && (0..=23).contains(&hour)
                && (0..=59).contains(&minute) =>
        {
            format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:00")
        }
        _ => String::new(),
    }
}

#[cfg(target_os = "macos")]
fn agenda_mac() -> NotchAgenda {
    use std::cmp::Ordering;

    // Both applications are only addressed behind `is running`, so a fetch
    // never launches Calendar or Reminders just because the notch opened.
    let script = r#"
set calendarRunning to (application "Calendar" is running)
set remindersRunning to (application "Reminders" is running)
set runningAny to calendarRunning or remindersRunning
set output to "RUNNING" & tab & (runningAny as string) & linefeed
if calendarRunning then
  set startDate to (current date) - (1 * days)
  set endDate to (current date) + (8 * days)
  tell application "Calendar"
    repeat with cal in calendars
      set calName to name of cal
      repeat with evt in (every event of cal whose start date is greater than or equal to startDate and start date is less than or equal to endDate)
        set s to start date of evt
        set e to end date of evt
        set uidText to ""
        try
          set uidText to uid of evt
        end try
        set isAllDay to false
        try
          set isAllDay to allday event of evt
        end try
        set output to output & "event" & tab & uidText & tab & (summary of evt) & tab & (year of s) & tab & ((month of s) as integer) & tab & (day of s) & tab & (hours of s) & tab & (minutes of s) & tab & (year of e) & tab & ((month of e) as integer) & tab & (day of e) & tab & (hours of e) & tab & (minutes of e) & tab & calName & tab & (isAllDay as string) & linefeed
      end repeat
    end repeat
  end tell
end if
if remindersRunning then
  tell application "Reminders"
    repeat with rem in (every reminder whose completed is false)
      set listName to ""
      set listCandidate to ""
      try
        set listCandidate to name of container of rem
      end try
      if listCandidate is not missing value then set listName to listCandidate
      set d to missing value
      set hasDue to false
      try
        set d to due date of rem
        if d is not missing value then set hasDue to true
      end try
      if hasDue then
        set output to output & "reminder" & tab & (id of rem) & tab & (name of rem) & tab & (year of d) & tab & ((month of d) as integer) & tab & (day of d) & tab & (hours of d) & tab & (minutes of d) & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & listName & tab & "false" & linefeed
      else
        set output to output & "reminder" & tab & (id of rem) & tab & (name of rem) & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & "" & tab & listName & tab & "false" & linefeed
      end if
    end repeat
  end tell
end if
return output
"#;

    let result = match Command::new("osascript").arg("-e").arg(script).output() {
        Ok(result) => result,
        Err(error) => {
            return NotchAgenda {
                items: Vec::new(),
                error: Some(format!("Could not run osascript: {error}")),
            }
        }
    };

    if !result.status.success() {
        let stderr = String::from_utf8_lossy(&result.stderr);
        let message = stderr.trim();
        let detail: String = if message.is_empty() {
            "Calendar access was not granted.".to_string()
        } else {
            message.chars().take(240).collect()
        };
        return NotchAgenda {
            items: Vec::new(),
            error: Some(format!("Could not read Calendar or Reminders: {detail}")),
        };
    }

    let text = String::from_utf8_lossy(&result.stdout);
    let mut items: Vec<NotchAgendaItem> = Vec::new();
    let mut running: Option<bool> = None;
    let mut serial = 0usize;
    for line in text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.first().map(|value| value.trim()) == Some("RUNNING") {
            running = Some(
                fields
                    .get(1)
                    .map(|value| value.trim() == "true")
                    .unwrap_or(false),
            );
            continue;
        }
        // kind, id, title, 5 start parts, 5 end parts, calendar, all-day
        if fields.len() < 15 {
            continue;
        }
        let kind = fields[0].trim();
        if kind != "event" && kind != "reminder" {
            continue;
        }
        serial += 1;
        let start = iso_local(&fields, 3);
        let end = iso_local(&fields, 8);
        let raw_id = fields[1].trim();
        // A recurring event can share a UID across occurrences, so keep the
        // local start in the key. The serial keeps malformed rows unique too.
        let id = if raw_id.is_empty() || raw_id == "missing value" {
            format!("{kind}-{serial}")
        } else if kind == "event" && !start.is_empty() {
            format!(
                "{raw_id}-{}",
                start.replace(':', "").replace('-', "").replace('T', "")
            )
        } else {
            raw_id.to_string()
        };
        let title = fields[2].trim();
        items.push(NotchAgendaItem {
            id,
            kind: kind.to_string(),
            title: if title.is_empty() || title == "missing value" {
                "Untitled".to_string()
            } else {
                title.to_string()
            },
            start,
            end,
            calendar: fields[13].trim().to_string(),
            all_day: fields[14].trim() == "true",
            completed: false,
        });
    }

    match running {
        Some(true) => {
            items.sort_by(|left, right| {
                match (left.start.is_empty(), right.start.is_empty()) {
                    (true, true) => left.title.cmp(&right.title),
                    (true, false) => Ordering::Greater,
                    (false, true) => Ordering::Less,
                    (false, false) => left.start.cmp(&right.start).then(left.title.cmp(&right.title)),
                }
            });
            items.truncate(60);
            NotchAgenda {
                items,
                error: None,
            }
        }
        Some(false) => NotchAgenda {
            items: Vec::new(),
            error: Some("Calendar and Reminders are not open.".to_string()),
        },
        None => NotchAgenda {
            items: Vec::new(),
            error: Some("Could not read Calendar or Reminders.".to_string()),
        },
    }
}

#[tauri::command(async)]
pub fn notch_agenda() -> NotchAgenda {
    #[cfg(not(target_os = "macos"))]
    {
        NotchAgenda {
            items: Vec::new(),
            error: Some(
                "Calendar and Reminders are only available in the macOS app.".to_string(),
            ),
        }
    }
    #[cfg(target_os = "macos")]
    {
        agenda_mac()
    }
}

/* ------------------------------------------------------------------ *
 * Opening things and volume
 * ------------------------------------------------------------------ */

#[tauri::command]
pub fn notch_open_app(name: String) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = name;
        Err("Opening Mac apps is only available on macOS.".to_string())
    }
    #[cfg(target_os = "macos")]
    {
        let app = match name.as_str() {
            "Calendar" => "Calendar",
            "Reminders" => "Reminders",
            "Music" => "Music",
            "Spotify" => "Spotify",
            "Finder" => "Finder",
            "System Settings" => "System Settings",
            _ => return Err("That app is not on the notch allowlist.".to_string()),
        };
        let status = Command::new("open")
            .arg("-a")
            .arg(app)
            .status()
            .map_err(|error| error.to_string())?;
        if !status.success() {
            return Err(format!("Could not open {app}."));
        }
        Ok(())
    }
}

fn hex_digit(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_digit(bytes[index + 1]), hex_digit(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| value.to_string())
}

/// Cleans a path sent by a card or the model: quotes, `file://` URLs, `%20`
/// escapes and a leading `~` all become a real path on this Mac.
fn expand_home_path(raw: &str) -> PathBuf {
    let mut value = raw.trim().trim_matches('"').trim_matches('\'').trim().to_string();
    if let Some(rest) = value.strip_prefix("file://") {
        let rest = rest.strip_prefix("localhost").unwrap_or(rest);
        value = percent_decode(rest);
    }
    if value == "~" {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home);
        }
    }
    if let Some(rest) = value.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(value)
}

fn existing_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Choose a file to open.".to_string());
    }
    let candidate = expand_home_path(trimmed);
    if candidate.exists() {
        return Ok(candidate);
    }
    // Models often send a home-relative path such as "Documents/a.pdf".
    if !candidate.is_absolute() {
        if let Ok(home) = std::env::var("HOME") {
            let joined = PathBuf::from(home).join(&candidate);
            if joined.exists() {
                return Ok(joined);
            }
        }
        return Err("That file could not be found on this Mac.".to_string());
    }
    // A path written with an old macOS username (/Users/old/Documents/a.pdf)
    // still names an item under this Mac's home folder: try its tail there.
    let text = candidate.to_string_lossy();
    let parts: Vec<&str> = text.split('/').filter(|part| !part.is_empty()).collect();
    if parts.first().copied() == Some("Users") && parts.len() > 2 {
        if let Ok(home) = std::env::var("HOME") {
            let mut under_home = PathBuf::from(home);
            for part in &parts[2..] {
                under_home.push(*part);
            }
            if under_home.exists() {
                return Ok(under_home);
            }
        }
    }
    Err("That file no longer exists.".to_string())
}

fn open_path_default(path: &Path) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let program = if cfg!(target_os = "macos") {
            "/usr/bin/open"
        } else {
            "xdg-open"
        };
        let status = Command::new(program)
            .arg(path)
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err("The system could not open that file.".to_string())
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = path;
        Err("Opening files is not supported on this platform.".to_string())
    }
}

#[tauri::command]
pub fn notch_airdrop() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let path = "/System/Library/CoreServices/Finder.app/Contents/Applications/AirDrop.app";
        let status = Command::new("open")
            .arg(path)
            .status()
            .map_err(|error| error.to_string())?;
        if !status.success() {
            return Err("Could not open AirDrop.".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("AirDrop is only available on macOS.".to_string())
    }
}

#[tauri::command]
pub fn notch_open_path(path: String) -> Result<(), String> {
    let target = existing_path(&path)?;
    open_path_default(&target)
}

#[tauri::command]
pub fn notch_reveal_path(path: String) -> Result<(), String> {
    let target = existing_path(&path)?;
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("-R")
            .arg(&target)
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            return Ok(());
        }
        // Some items (a mounted folder, an alias) cannot be selected in
        // Finder; open the item or its folder instead of doing nothing.
        open_path_default(&target).map_err(|_| "Finder could not reveal that file.".to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = target;
        Err("Reveal in Finder is only available on macOS.".to_string())
    }
}

#[tauri::command]
pub fn notch_quick_look(path: String) -> Result<(), String> {
    let target = existing_path(&path)?;
    #[cfg(target_os = "macos")]
    {
        // Quick Look stays open until the user closes it, so do not wait here.
        Command::new("qlmanage")
            .arg("-p")
            .arg(&target)
            .spawn()
            .map_err(|error| format!("Quick Look could not open: {error}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = target;
        Err("Quick Look is only available on macOS.".to_string())
    }
}

#[tauri::command]
pub fn notch_volume() -> u8 {
    #[cfg(not(target_os = "macos"))]
    {
        0
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .arg("-e")
            .arg("output volume of (get volume settings)")
            .output();
        match output {
            Ok(result) if result.status.success() => {
                String::from_utf8_lossy(&result.stdout)
                    .trim()
                    .parse::<u8>()
                    .unwrap_or(0)
                    .min(100)
            }
            _ => 0,
        }
    }
}

#[tauri::command]
pub fn notch_set_volume(volume: u8) -> Result<(), String> {
    let level = volume.min(100);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = level;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let script = format!("set volume output volume {level}");
        let status = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .status()
            .map_err(|error| error.to_string())?;
        if !status.success() {
            return Err("Could not change the output volume.".to_string());
        }
        Ok(())
    }
}

/* ------------------------------------------------------------------ *
 * File-backed custom widgets
 * ------------------------------------------------------------------ */

const WIDGET_MAX_BYTES: usize = 64 * 1024;

#[derive(Serialize, Clone)]
pub struct NotchWidgetFile {
    name: String,
    content: String,
}

fn widgets_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".lantas")
        .join("notch")
        .join("widgets")
}

fn widget_stem(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches(".json");
    let mut out = String::new();
    for character in trimmed.chars() {
        let lower = character.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() || lower == '-' || lower == '_' {
            out.push(lower);
        } else if lower.is_whitespace() || lower == '.' {
            if !out.ends_with('-') {
                out.push('-');
            }
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() {
        return Err("Give the widget a file name.".to_string());
    }
    Ok(out.chars().take(48).collect())
}

#[tauri::command]
pub fn notch_widgets_load() -> Vec<NotchWidgetFile> {
    let dir = widgets_dir();
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(_) => return Vec::new(),
    };
    let mut files: Vec<(String, PathBuf)> = entries
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let path = entry.path();
            if !entry.file_type().ok()?.is_file() {
                return None;
            }
            if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
                return None;
            }
            let name = path.file_name()?.to_string_lossy().to_string();
            Some((name, path))
        })
        .collect();
    files.sort_by(|left, right| left.0.cmp(&right.0));
    files.truncate(100);
    files
        .into_iter()
        .filter_map(|(name, path)| {
            let metadata = fs::metadata(&path).ok()?;
            if metadata.len() > WIDGET_MAX_BYTES as u64 {
                return None;
            }
            let content = fs::read_to_string(&path).ok()?;
            if content.len() > WIDGET_MAX_BYTES {
                return None;
            }
            Some(NotchWidgetFile { name, content })
        })
        .collect()
}

#[tauri::command]
pub fn notch_widgets_save(name: String, content: String) -> Result<String, String> {
    if content.len() > WIDGET_MAX_BYTES {
        return Err("That widget is larger than 64 KiB.".to_string());
    }
    let value: serde_json::Value = serde_json::from_str(&content)
        .map_err(|error| format!("That widget is not valid JSON: {error}"))?;
    if !value.is_object() {
        return Err("A widget must be a JSON object.".to_string());
    }
    let stem = widget_stem(&name)?;
    let dir = widgets_dir();
    fs::create_dir_all(&dir).map_err(|error| format!("Could not create the widgets folder: {error}"))?;
    let target = dir.join(format!("{stem}.json"));
    let temp = dir.join(format!(".{stem}.{}.tmp", std::process::id()));
    fs::write(&temp, content.as_bytes())
        .map_err(|error| format!("Could not write the widget: {error}"))?;
    if let Err(error) = fs::rename(&temp, &target) {
        let _ = fs::remove_file(&temp);
        return Err(format!("Could not save the widget: {error}"));
    }
    Ok(format!("{stem}.json"))
}

#[tauri::command]
pub fn notch_widgets_delete(name: String) -> Result<(), String> {
    let stem = widget_stem(&name)?;
    let target = widgets_dir().join(format!("{stem}.json"));
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Could not delete the widget: {error}")),
    }
}

#[tauri::command]
pub fn notch_widgets_open_folder() -> Result<(), String> {
    let dir = widgets_dir();
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not create the widgets folder: {error}"))?;
    open_path_default(&dir)
}

/* ------------------------------------------------------------------ *
 * Connections
 * ------------------------------------------------------------------ */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CliAgent {
    pub id: String,
    pub name: String,
    pub found: bool,
    pub version: String,
    pub path: String,
}

/// The notch is started from Finder, so PATH is the short GUI one. Ask the
/// login shell where a binary lives instead of trusting `which` directly.
fn which(binary: &str) -> Option<String> {
    let probe = format!("command -v {binary}");
    let output = Command::new("/bin/zsh")
        .args(["-lc", probe.as_str()])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

/// `--version` is safe for these CLIs, but never let a slow one hold the notch.
fn version_of(path: &str) -> String {
    use std::io::Read;
    use std::time::{Duration, Instant};

    let mut child = match Command::new(path)
        .arg("--version")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return String::new(),
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_millis(700) => {
                std::thread::sleep(Duration::from_millis(40));
            }
            _ => {
                let _ = child.kill();
                return String::new();
            }
        }
    }
    let mut buffer = String::new();
    if let Some(mut stdout) = child.stdout.take() {
        let _ = stdout.read_to_string(&mut buffer);
    }
    buffer.lines().next().unwrap_or("").trim().to_string()
}

/// Which agent CLIs this Mac can run. The notch shows the result as-is.
/// Probing shells is slow, so it runs off the UI thread.
#[tauri::command]
pub async fn notch_cli_agents() -> Vec<CliAgent> {
    tauri::async_runtime::spawn_blocking(probe_cli_agents)
        .await
        .unwrap_or_default()
}

fn probe_cli_agents() -> Vec<CliAgent> {
    let specs = [
        ("claude", "Claude Code", "claude"),
        ("codex", "Codex", "codex"),
        ("antigravity", "Antigravity", "antigravity"),
        ("opencode", "OpenCode", "opencode"),
    ];
    specs
        .iter()
        .map(|(id, name, binary)| {
            let path = which(binary);
            let version = path.as_deref().map(version_of).unwrap_or_default();
            CliAgent {
                id: (*id).to_string(),
                name: (*name).to_string(),
                found: path.is_some(),
                version,
                path: path.unwrap_or_default(),
            }
        })
        .collect()
}

fn bring_main_forward(app: &AppHandle) -> Result<(), String> {
    if let Some(chat) = app.get_webview_window("notch-chat") {
        let _ = chat.hide();
    }
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|error| error.to_string())?;
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(())
}

/// Open Lantas on one settings tab, so the notch never has to duplicate the
/// settings UI it already has a better copy of.
#[tauri::command]
pub fn notch_open_settings(app: AppHandle, tab: String) -> Result<(), String> {
    bring_main_forward(&app)?;
    app.emit_to("main", "lantas:open-settings", tab)
        .map_err(|error| error.to_string())
}

/// Open Lantas on a top-level view: integrations, skills, chats.
#[tauri::command]
pub fn notch_open_view(app: AppHandle, view: String) -> Result<(), String> {
    bring_main_forward(&app)?;
    app.emit_to("main", "lantas:open-view", view)
        .map_err(|error| error.to_string())
}

/// Bring Lantas forward and start a new thread, for the + button in the notch.
#[tauri::command]
pub fn notch_new_thread(app: AppHandle) -> Result<(), String> {
    bring_main_forward(&app)?;
    app.emit_to("main", "lantas:new-thread", ())
        .map_err(|error| error.to_string())
}

/* ------------------------------------------------------------------ *
 * The real Mac
 * ------------------------------------------------------------------ */

/// The camera housing in points, used by the page to line its gap up with the
/// physical notch. Zero on a display without one.
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchMetrics {
    notch_width: f64,
    top_inset: f64,
}

#[tauri::command]
pub fn notch_metrics() -> NotchMetrics {
    #[cfg(not(target_os = "macos"))]
    {
        NotchMetrics::default()
    }
    #[cfg(target_os = "macos")]
    {
        let (notch_width, top_inset) = screen_metrics::notch();
        NotchMetrics {
            notch_width,
            top_inset,
        }
    }
}

/// The machine behind the notch, read from the machine itself.
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotchSystemInfo {
    name: String,
    model: String,
    chip: String,
    os: String,
    /// Seconds since boot.
    uptime: u64,
}

#[tauri::command(async)]
pub fn notch_system_info() -> NotchSystemInfo {
    #[cfg(not(target_os = "macos"))]
    {
        NotchSystemInfo::default()
    }
    #[cfg(target_os = "macos")]
    {
        let name = run_text("scutil", &["--get", "ComputerName"])
            .trim()
            .to_string();
        let model = run_text("sysctl", &["-n", "hw.model"]).trim().to_string();
        // Apple silicon reports its marketing name here; Intel reports the CPU.
        let chip = run_text("sysctl", &["-n", "machdep.cpu.brand_string"])
            .trim()
            .to_string();
        let version = run_text("sw_vers", &["-productVersion"])
            .trim()
            .to_string();
        let os = if version.is_empty() {
            "macOS".to_string()
        } else {
            format!("macOS {version}")
        };
        let boot = run_text("sysctl", &["-n", "kern.boottime"]);
        let uptime = boot
            .split("sec = ")
            .nth(1)
            .and_then(|value| value.split(',').next())
            .and_then(|value| value.trim().parse::<u64>().ok())
            .and_then(|seconds| {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .map(|now| now.as_secs().saturating_sub(seconds))
            })
            .unwrap_or(0);
        NotchSystemInfo {
            name,
            model,
            chip,
            os,
            uptime,
        }
    }
}

/// One real file or folder on the shelf.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NotchShelfInfo {
    path: String,
    name: String,
    size: u64,
    dir: bool,
    added: u64,
}

#[tauri::command]
pub fn notch_shelf_info(paths: Vec<String>) -> Vec<NotchShelfInfo> {
    paths
        .into_iter()
        .take(48)
        .filter_map(|path| {
            let candidate = PathBuf::from(&path);
            if !candidate.is_absolute() {
                return None;
            }
            let metadata = fs::metadata(&candidate).ok()?;
            let added = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|age| age.as_millis() as u64)
                .unwrap_or(0);
            let name = candidate
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| path.clone());
            Some(NotchShelfInfo {
                path,
                name,
                size: metadata.len(),
                dir: metadata.is_dir(),
                added,
            })
        })
        .collect()
}

/// A real macOS notification, used when the opt-in timer reaches zero. This is
/// a plain function: `lib.rs` exposes the one `notify_user` command, and a
/// second `#[tauri::command]` with the same name collides in the macro
/// namespace at the crate root.
pub fn notify_user(title: String, body: String) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body);
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        fn escape(value: &str) -> String {
            value.replace('\\', "\\\\").replace('"', "\\\"")
        }
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            escape(&body),
            escape(&title)
        );
        let status = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err("macOS did not show the notification.".to_string())
        }
    }
}

/* ------------------------------------------------------------------ *
 * Menu bar app
 * ------------------------------------------------------------------ */

/// A status item, so closing the main window leaves Lantas (and the notch)
/// running instead of ending the process. It also brings the window back and
/// is the only quit path when the Dock icon is hidden.
#[cfg(target_os = "macos")]
pub fn install_tray(app: &AppHandle) -> Result<(), String> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "lantas.show", "Open Lantas", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let notch = MenuItem::with_id(app, "lantas.notch", "Show Notch", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let chat = MenuItem::with_id(app, "lantas.chat", "Notch Chat", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let live = MenuItem::with_id(app, "lantas.live", "Lantas Live", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let quit = MenuItem::with_id(app, "lantas.quit", "Quit Lantas", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|error| error.to_string())?;
    let menu = Menu::with_items(app, &[&show, &notch, &chat, &live, &separator, &quit])
        .map_err(|error| error.to_string())?;

    let mut builder = TrayIconBuilder::with_id("lantas-tray")
        .tooltip("Lantas")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "lantas.show" => {
                let _ = notch_focus_main(app.clone());
            }
            "lantas.notch" => {
                let _ = notch_open(app.clone(), "notch".to_string());
            }
            "lantas.chat" => {
                let _ = notch_open(app.clone(), "chat".to_string());
            }
            "lantas.live" => {
                let _ = crate::open_live_window(app.clone());
            }
            "lantas.quit" => crate::quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = notch_focus_main(tray.app_handle().clone());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .build(app)
        .map_err(|error| format!("menu bar item: {error}"))?;
    Ok(())
}
