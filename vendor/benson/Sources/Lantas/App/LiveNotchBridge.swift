import Foundation

/// Writes the small live status file the notch helper reads
/// (`~/.lantas/notch/live.json`): phase, status line, model and whether
/// computer control is on. The helper merges it into its bridge state so the
/// Lantas tab shows what Lantas Live is doing without a top bar.
enum LiveNotchBridge {
    static var fileURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
            .appendingPathComponent("live.json")
    }

    static func publish(phase: String, status: String, awake: Bool, model: String, control: Bool) {
        let payload: [String: Any] = [
            "phase": phase,
            "status": status,
            "awake": awake,
            "model": model,
            "control": control,
            "updatedAt": Date().timeIntervalSince1970,
        ]
        let url = fileURL
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: url, options: .atomic)
        }
    }
}
