//! Runs the real Boring Notch app inside Lantas on macOS.
//!
//! Boring Notch's unmodified source lives in `vendor/boringnotch/` and is
//! built from its own Xcode project (`scripts/build-boringnotch.sh`) into
//! `BoringNotch.app`, which is bundled under `Lantas.app/Contents/Resources`.
//! Lantas starts that app as a child process and stops it on quit; Lantas's
//! own webview notch is not created.
//!
//! Settings → Notch in Lantas shows Boring Notch's settings page. Each change
//! is written into Boring Notch's UserDefaults domain
//! (`theboringteam.boringnotch`) and the helper restarts so the real notch
//! picks up the values.
//!
//! Boring Notch is GPL-3.0; see THIRD_PARTY_NOTICES.md.

use serde_json::Value;
use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::Mutex;
    use tauri::Manager;

    static HELPER: Mutex<Option<Child>> = Mutex::new(None);
    const DOMAIN: &str = "theboringteam.boringnotch";
    const EXECUTABLE: &str = "Boring Notch";

    fn helper_candidates(app: &AppHandle) -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Ok(dir) = app.path().resource_dir() {
            out.push(dir.join("BoringNotch.app"));
        }
        if cfg!(debug_assertions) {
            out.push(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("boring-notch")
                    .join("Boring Notch.app"),
            );
        }
        out
    }

    fn helper_binary(app: &AppHandle) -> Option<PathBuf> {
        helper_candidates(app)
            .into_iter()
            .map(|bundle| bundle.join("Contents").join("MacOS").join(EXECUTABLE))
            .find(|binary| binary.exists())
    }

    pub fn running() -> bool {
        let mut guard = HELPER.lock().unwrap_or_else(|error| error.into_inner());
        let exited = match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(Some(_)) => true,
                Ok(None) => false,
                Err(_) => true,
            },
            None => false,
        };
        if exited {
            *guard = None;
        }
        guard.is_some()
    }

    pub fn stop() {
        let mut guard = HELPER.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    pub fn launch(app: &AppHandle) -> Result<(), String> {
        if running() {
            return Ok(());
        }
        let binary = helper_binary(app).ok_or_else(|| {
            "Boring Notch is missing from this build (BoringNotch.app was not bundled).".to_string()
        })?;
        let child = Command::new(&binary)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("could not start Boring Notch: {error}"))?;
        *HELPER.lock().unwrap_or_else(|error| error.into_inner()) = Some(child);
        Ok(())
    }

    pub fn toggle(app: &AppHandle) -> Result<(), String> {
        if running() {
            stop();
            Ok(())
        } else {
            launch(app)
        }
    }

    fn defaults_write(key: &str, flag: &str, value: &str) -> Result<(), String> {
        let status = Command::new("/usr/bin/defaults")
            .args(["write", DOMAIN, key, flag, value])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| format!("defaults: {error}"))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!("defaults write {key} failed"))
        }
    }

    fn bool_key(settings: &Value, react: &str, swift: &str) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_bool) {
            defaults_write(swift, "-bool", if value { "true" } else { "false" })?;
        }
        Ok(())
    }

    fn number_key(settings: &Value, react: &str, swift: &str) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_f64) {
            if value.is_finite() {
                defaults_write(swift, "-float", &format!("{value}"))?;
            }
        }
        Ok(())
    }

    /// Writes a list of raw values: `map` turns the Lantas value into Boring
    /// Notch's stored value; a value with no entry is written unchanged.
    fn pick_key(
        settings: &Value,
        react: &str,
        swift: &str,
        map: &[(&str, &str)],
    ) -> Result<(), String> {
        if let Some(value) = settings.get(react).and_then(Value::as_str) {
            let stored = map
                .iter()
                .find(|(lantas, _)| *lantas == value)
                .map(|(_, swift_value)| *swift_value)
                .unwrap_or(value);
            defaults_write(swift, "-string", stored)?;
        }
        Ok(())
    }

    /// Writes the settings page values into Boring Notch's defaults. Keys that
    /// Boring Notch stores as JSON (custom colour, visualizer list, shortcut
    /// records) are left alone so its own stored form is never damaged.
    pub fn apply(settings: &Value) -> Result<(), String> {
        let bools: &[(&str, &str)] = &[
            ("showMenuBarIcon", "menubarIcon"),
            ("showOnAllDisplays", "showOnAllDisplays"),
            ("automaticallySwitchDisplay", "automaticallySwitchDisplay"),
            ("enableGestures", "enableGestures"),
            ("closeGestureEnabled", "closeGestureEnabled"),
            ("openNotchOnHover", "openNotchOnHover"),
            ("enableHaptics", "enableHaptics"),
            ("alwaysShowTabs", "alwaysShowTabs"),
            ("settingsIconInNotch", "settingsIconInNotch"),
            ("coloredSpectrogram", "coloredSpectrogram"),
            ("playerColorTinting", "playerColorTinting"),
            ("lightingEffect", "lightingEffect"),
            ("useMusicVisualizer", "useMusicVisualizer"),
            ("showMirror", "showMirror"),
            ("showNotHumanFace", "showNotHumanFace"),
            ("enableShadow", "enableShadow"),
            ("cornerRadiusScaling", "cornerRadiusScaling"),
            ("musicLiveActivityEnabled", "musicLiveActivityEnabled"),
            ("enableSneakPeek", "enableSneakPeek"),
            ("showShuffleAndRepeat", "showShuffleAndRepeat"),
            ("enableLyrics", "enableLyrics"),
            ("showCalendar", "showCalendar"),
            ("hideCompletedReminders", "hideCompletedReminders"),
            ("hideAllDayEvents", "hideAllDayEvents"),
            ("autoScrollToNextEvent", "autoScrollToNextEvent"),
            ("showFullEventTitles", "showFullEventTitles"),
            ("hudReplacement", "hudReplacement"),
            ("enableGradient", "enableGradient"),
            ("systemEventIndicatorShadow", "systemEventIndicatorShadow"),
            ("systemEventIndicatorUseAccent", "systemEventIndicatorUseAccent"),
            ("showOpenNotchHUD", "showOpenNotchHUD"),
            ("showOpenNotchHUDPercentage", "showOpenNotchHUDPercentage"),
            ("inlineHUD", "inlineHUD"),
            ("showClosedNotchHUDPercentage", "showClosedNotchHUDPercentage"),
            ("showPowerStatusNotifications", "showPowerStatusNotifications"),
            ("showBatteryIndicator", "showBatteryIndicator"),
            ("showBatteryPercentage", "showBatteryPercentage"),
            ("showPowerStatusIcons", "showPowerStatusIcons"),
            ("boringShelf", "boringShelf"),
            ("openShelfByDefault", "openShelfByDefault"),
            ("shelfTapToOpen", "shelfTapToOpen"),
            ("copyOnDrag", "copyOnDrag"),
            ("autoRemoveShelfItems", "autoRemoveShelfItems"),
            ("expandedDragDetection", "expandedDragDetection"),
            ("useCustomAccentColor", "useCustomAccentColor"),
            ("extendHoverArea", "extendHoverArea"),
            ("hideTitleBar", "hideTitleBar"),
            ("showOnLockScreen", "showOnLockScreen"),
            ("hideFromScreenRecording", "hideFromScreenRecording"),
        ];
        for (react, swift) in bools {
            bool_key(settings, react, swift)?;
        }

        for (react, swift) in [
            ("notchHeight", "notchHeight"),
            ("nonNotchHeight", "nonNotchHeight"),
            ("gestureSensitivity", "gestureSensitivity"),
            ("minimumHoverDuration", "minimumHoverDuration"),
            ("waitInterval", "waitInterval"),
        ] {
            number_key(settings, react, swift)?;
        }

        pick_key(settings, "quickShareProvider", "quickShareProvider", &[])?;
        pick_key(settings, "hideNotchOption", "hideNotchOption", &[])?;

        let height_modes: &[(&str, &str)] = &[
            ("matchRealNotchSize", "Match real notch height"),
            ("matchMenuBar", "Match menubar height"),
            ("custom", "Custom height"),
        ];
        pick_key(settings, "notchHeightMode", "notchHeightMode", height_modes)?;
        pick_key(
            settings,
            "nonNotchHeightMode",
            "nonNotchHeightMode",
            height_modes,
        )?;

        pick_key(
            settings,
            "mirrorShape",
            "mirrorShape",
            &[("rectangle", "Rectangular"), ("circle", "Circular")],
        )?;
        pick_key(
            settings,
            "sliderColor",
            "sliderUseAlbumArtColor",
            &[
                ("white", "White"),
                ("albumArt", "Match album art"),
                ("accent", "Accent color"),
            ],
        )?;
        pick_key(
            settings,
            "mediaController",
            "mediaController",
            &[
                ("nowPlaying", "Now Playing"),
                ("appleMusic", "Apple Music"),
                ("spotify", "Spotify"),
                ("youtubeMusic", "YouTube Music"),
            ],
        )?;
        pick_key(
            settings,
            "sneakPeekStyles",
            "sneakPeekStyles",
            &[("standard", "Default"), ("inline", "Inline")],
        )?;
        pick_key(
            settings,
            "optionKeyAction",
            "optionKeyAction",
            &[
                ("openSettings", "Open System Settings"),
                ("showHUD", "Show HUD"),
                ("none", "No Action"),
            ],
        )?;
        Ok(())
    }
}

/// Starts Boring Notch when the Lantas switch says the notch is on.
pub fn startup(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if crate::notch::is_enabled() {
            return mac::launch(app);
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

pub fn launch(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        return mac::launch(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

pub fn stop() {
    #[cfg(target_os = "macos")]
    mac::stop();
}

pub fn toggle(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        return mac::toggle(app);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(())
    }
}

/// Called by the settings page whenever a Boring Notch setting changes. Writes
/// the value into Boring Notch's defaults and restarts it so the notch shows
/// the change.
#[tauri::command]
pub fn notch_boring_apply(app: AppHandle, settings: Value) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        mac::apply(&settings)?;
        if crate::notch::is_enabled() {
            mac::stop();
            mac::launch(&app)?;
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (&app, &settings);
    }
    Ok(())
}
