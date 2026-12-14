fn main() {
    #[cfg(target_os = "macos")]
    build_media_remote();
    tauri_build::build()
}

/// Compiles the small Objective-C bridge to MediaRemote.
///
/// MediaRemote is a private macOS framework, so it is opened with `dlopen` at
/// run time and never linked. That keeps the app launchable on a Mac where the
/// framework moves or is restricted; the Rust side simply falls back to the
/// AppleScript reader for Music and Spotify.
#[cfg(target_os = "macos")]
fn build_media_remote() {
    use std::path::PathBuf;
    use std::process::Command;

    let out = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let source = PathBuf::from("src/media.m");
    let object = out.join("lantas_media.o");
    let archive = out.join("liblantas_media.a");

    let compiled = Command::new("clang")
        .args(["-fobjc-arc", "-fblocks", "-O2", "-c"])
        .arg(&source)
        .arg("-o")
        .arg(&object)
        .status()
        .expect("clang is required to build Lantas on macOS");
    assert!(compiled.success(), "could not compile {}", source.display());

    let archived = Command::new("ar")
        .arg("crus")
        .arg(&archive)
        .arg(&object)
        .status()
        .expect("ar is required to build Lantas on macOS");
    assert!(archived.success(), "could not archive the media bridge");

    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=lantas_media");
    println!("cargo:rustc-link-lib=framework=Foundation");
    println!("cargo:rustc-link-lib=framework=AppKit");
    println!("cargo:rerun-if-changed=src/media.m");
}
