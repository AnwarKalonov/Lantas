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
    }
}
