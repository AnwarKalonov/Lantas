fn main() {
    #[cfg(target_os = "macos")]
    build_native_bridges();
    tauri_build::build()
}

/// Compiles the small Objective-C bridges: MediaRemote (now playing) and
/// speech (dictation for Lantas Live).
///
/// MediaRemote is a private macOS framework, so it is opened with `dlopen` at
/// run time and never linked. That keeps the app launchable on a Mac where the
/// framework moves or is restricted; the Rust side simply falls back to the
/// AppleScript reader for Music and Spotify.
///
/// The speech bridge is adapted from OpenSkydive's Voice.swift and
/// SpeechSource.swift (MIT, Copyright (c) 2026 Nafis Faysal); see
/// THIRD_PARTY_NOTICES.md.
#[cfg(target_os = "macos")]
fn build_native_bridges() {
    use std::path::PathBuf;
    use std::process::Command;

    let out = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let archive = out.join("liblantas_media.a");
    let sources = ["src/media.m", "src/speech.m"];

    let mut objects: Vec<PathBuf> = Vec::new();
    for source in sources {
        let path = PathBuf::from(source);
        let stem = path.file_stem().and_then(|name| name.to_str()).unwrap_or("bridge");
        let object = out.join(format!("lantas_{stem}.o"));
        let compiled = Command::new("clang")
            .args(["-fobjc-arc", "-fblocks", "-O2", "-c"])
            .arg(&path)
            .arg("-o")
            .arg(&object)
            .status()
            .expect("clang is required to build Lantas on macOS");
        assert!(compiled.success(), "could not compile {}", path.display());
        objects.push(object);
        println!("cargo:rerun-if-changed={source}");
    }

    let mut ar = Command::new("ar");
    ar.arg("crus").arg(&archive);
    for object in &objects {
        ar.arg(object);
    }
    let archived = ar.status().expect("ar is required to build Lantas on macOS");
    assert!(archived.success(), "could not archive the native bridges");

    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=lantas_media");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=AppKit");
    // Speech input (AVAudioEngine + SFSpeechRecognizer) and spoken replies.
    println!("cargo:rustc-link-lib=framework=AVFoundation");
    println!("cargo:rustc-link-lib=framework=Speech");
}
