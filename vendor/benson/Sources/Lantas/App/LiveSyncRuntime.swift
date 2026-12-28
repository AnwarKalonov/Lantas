import Foundation

/// Applies the live settings Lantas writes to `~/.lantas/live/config.json`:
/// the wake word for the always-listening listener. Voice, commands and the
/// provider are read from the same file at the moment they are needed.
@MainActor
enum LiveSyncRuntime {
    private static var lastStamp: Date?
    private static var didApply = false

    /// Re-reads the config only when the file changed. Safe to call often.
    static func refreshIfNeeded(force: Bool = false) {
        let url = LiveSyncConfig.fileURL
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        let stamp = attributes?[.modificationDate] as? Date
        if !force, didApply, stamp == lastStamp { return }
        didApply = true
        lastStamp = stamp
        guard let config = LiveSyncConfig.loadAny() else { return }
        let state = AppState.shared
        let word = config.trimmedWakeWord
        if !word.isEmpty, state.wakeWord.caseInsensitiveCompare(word) != .orderedSame {
            state.wakeWord = word
        }
        // The app can turn Lantas Live listening on, but it must not keep
        // forcing it off: a typed notch command or the user's own listening
        // toggle would be reset within 0.35 s while the app's computer-control
        // permission is still off. Local controls (the notch and Lantas Live
        // settings) own the off switch.
        if let control = config.control, control, !state.isWakeListeningEnabled {
            state.isWakeListeningEnabled = true
        }
        // Keybinds → "Open Lantas Live" maps to one of Lantas Live's Notch Bar
        // shortcuts when the synced chord is one Lantas Live can register.
        // "Open Lantas Live" wins; "Hold to talk" is the fallback when the open
        // shortcut is a chord Lantas Live cannot register.
        if let mapped = config.shortcuts?.openLive.flatMap(Self.notchHotkey(for:))
            ?? config.shortcuts?.pushToTalk.flatMap(Self.notchHotkey(for:)),
           state.notchBarHotkey != mapped {
            state.notchBarHotkey = mapped
        }
    }

    /// Maps a synced accelerator ("Alt+Space", "Cmd+Shift+Space", "Ctrl+Space",
    /// "Alt+J") to a Notch Bar shortcut. Unknown chords keep the current one.
    static func notchHotkey(for accelerator: String) -> NotchBarHotkey? {
        let parts = accelerator
            .lowercased()
            .split(separator: "+")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard let key = parts.last else { return nil }
        let mods = Set(parts.dropLast())
        let option = mods.contains("alt") || mods.contains("option") || mods.contains("opt") || mods.contains("⌥")
        let cmd = mods.contains("cmd") || mods.contains("command") || mods.contains("meta") || mods.contains("⌘")
        let shift = mods.contains("shift") || mods.contains("⇧")
        let ctrl = mods.contains("ctrl") || mods.contains("control") || mods.contains("⌃")
        if key == "space" {
            if option && !cmd && !shift && !ctrl { return .optionSpace }
            if cmd && shift && !option && !ctrl { return .cmdShiftSpace }
            if ctrl && !option && !cmd && !shift { return .ctrlSpace }
            return nil
        }
        if key == "j", option, !cmd, !shift, !ctrl { return .optionJ }
        return nil
    }
}
