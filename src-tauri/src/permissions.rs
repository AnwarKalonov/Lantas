//! The macOS permission window's native side.
//!
//! Lantas needs three macOS grants for computer control and voice: Accessibility
//! (press and type in other apps), Screen Recording (see the screen) and the
//! Microphone (talk to Lantas Live), plus Speech Recognition for dictation.
//! macOS ties each switch to this exact signed app, so the window reads the
//! real status without prompting, asks once when the user presses Allow, and
//! opens the right System Settings page when a switch is already off.
//!
//! The flow follows Freefall's onboarding permission page (MIT, Copyright (c)
//! 2026 Freefall contributors): allowed rows fold away, the next missing one
//! is open with its button, every other one waits below. See
//! THIRD_PARTY_NOTICES.md.

use serde_json::{json, Value};

/// 0 = not asked, 1 = restricted, 2 = denied, 3 = allowed.
#[cfg(target_os = "macos")]
fn state_name(code: i32) -> &'static str {
    match code {
        3 => "authorized",
        2 => "denied",
        1 => "restricted",
        _ => "notDetermined",
    }
}

#[cfg(target_os = "macos")]
mod imp {
    extern "C" {
        pub fn lantas_permission_mic_status() -> i32;
        pub fn lantas_permission_mic_request();
        pub fn lantas_permission_speech_status() -> i32;
        pub fn lantas_permission_speech_request();
        pub fn lantas_permission_mic_test() -> i32;
        pub fn lantas_permission_speech_test() -> i32;
        /// True when this app may post input events (Accessibility).
        pub fn CGPreflightPostEventAccess() -> bool;
    }
}

/// The live status of every macOS permission Lantas asks for. Never prompts.
#[tauri::command]
pub fn permissions_status() -> Value {
    #[cfg(target_os = "macos")]
    {
        let screen = crate::screen_permission().unwrap_or(false);
        let accessibility = crate::control::screen_control_permission();
        let (mic, speech) = unsafe {
            (
                imp::lantas_permission_mic_status(),
                imp::lantas_permission_speech_status(),
            )
        };
        json!({
            "supported": true,
            "screenRecording": screen,
            "accessibility": accessibility,
            "microphone": state_name(mic),
            "speechRecognition": state_name(speech),
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        json!({
            "supported": false,
            "screenRecording": false,
            "accessibility": false,
            "microphone": "notDetermined",
            "speechRecognition": "notDetermined",
        })
    }
}

/// Asks macOS for one permission so the app appears in that switch list.
///
/// Accessibility, Screen Recording and the Microphone show the system prompt;
/// speech recognition also shows its prompt. The window polls
/// `permissions_status` and sees the switch turn on without a relaunch, except
/// Screen Recording which macOS applies on the next launch.
#[tauri::command]
pub fn permissions_request(kind: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        match kind.as_str() {
            "screen" => {
                let _ = crate::screen_request_permission()?;
            }
            "accessibility" => {
                let _ = crate::control::screen_control_request();
            }
            "microphone" => unsafe { imp::lantas_permission_mic_request() },
            "speech" => unsafe { imp::lantas_permission_speech_request() },
            other => return Err(format!("Unknown permission: {other}")),
        }
        Ok(permissions_status())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Err("macOS permissions are only on a Mac.".to_string())
    }
}

/// Runs a real check for one permission and reports whether it passed.
///
/// Accessibility preflights event posting, Screen Recording takes a real
/// capture, the Microphone starts the audio engine for a moment, and Speech
/// Recognition confirms a recognizer can be created. The first-run page uses
/// this so the user sees Passed only when the permission truly works.
#[tauri::command]
pub fn permissions_test(kind: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        let (passed, message) = match kind.as_str() {
            "accessibility" => {
                let ok = crate::control::screen_control_permission()
                    && unsafe { imp::CGPreflightPostEventAccess() };
                (
                    ok,
                    if ok {
                        "Accessibility works. Lantas can click and type in other apps."
                    } else {
                        "Accessibility is off. Turn Lantas on in the Accessibility list, then test again."
                    },
                )
            }
            "screen" => {
                let ok = crate::screen_permission().unwrap_or(false)
                    && crate::screen_capture()
                        .map(|data| !data.is_empty())
                        .unwrap_or(false);
                (
                    ok,
                    if ok {
                        "Screen Recording works. Lantas can see the screen."
                    } else {
                        "Screen Recording is off. Turn Lantas on under Screen Recording, then quit and reopen Lantas."
                    },
                )
            }
            "microphone" => {
                let ok = unsafe { imp::lantas_permission_mic_test() } == 1;
                (
                    ok,
                    if ok {
                        "Microphone works. Lantas can hear you."
                    } else {
                        "Microphone is off. Allow Lantas in Microphone, then test again."
                    },
                )
            }
            "speech" => {
                let ok = unsafe { imp::lantas_permission_speech_test() } == 1;
                (
                    ok,
                    if ok {
                        "Speech Recognition works. Lantas can turn your voice into text."
                    } else {
                        "Speech Recognition is off. Allow Lantas in Speech Recognition, then test again."
                    },
                )
            }
            other => return Err(format!("Unknown permission: {other}")),
        };
        Ok(json!({
            "passed": passed,
            "message": message,
            "status": permissions_status(),
        }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Err("macOS permissions are only on a Mac.".to_string())
    }
}

/// Clears the old entry for this app so macOS gives the running copy a clean
/// switch, then asks again. Needed after an update, when the switch still
/// belongs to the previous signed copy.
#[tauri::command]
pub fn permissions_reset(kind: String) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        let bundle_id = option_env!("LANTAS_BUNDLE_ID").unwrap_or("app.lantas.desktop");
        let service = match kind.as_str() {
            "screen" => "ScreenCapture",
            "accessibility" => "Accessibility",
            "microphone" => "Microphone",
            "speech" => "SpeechRecognition",
            other => return Err(format!("Unknown permission: {other}")),
        };
        let _ = std::process::Command::new("/usr/bin/tccutil")
            .args(["reset", service, bundle_id])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        return match kind.as_str() {
            "screen" => {
                let _ = crate::screen_reset_permission()?;
                Ok(permissions_status())
            }
            "accessibility" => {
                let _ = crate::control::screen_control_request();
                Ok(permissions_status())
            }
            "microphone" => {
                unsafe { imp::lantas_permission_mic_request() };
                Ok(permissions_status())
            }
            "speech" => {
                unsafe { imp::lantas_permission_speech_request() };
                Ok(permissions_status())
            }
            _ => Ok(permissions_status()),
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        Err("macOS permissions are only on a Mac.".to_string())
    }
}
