import Foundation

/// Writes the live state file the notch helper reads
/// (`~/.lantas/notch/live.json`): phase, status line, model, computer control,
/// the current transcript and streaming reply, a pending safety confirmation,
/// point mode and the last error. The helper merges it into its bridge state
/// so the Lantas tab shows and controls Lantas Live without a top bar.
enum LiveNotchBridge {
    @MainActor private static var lastPayloadKey = ""

    static var fileURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
            .appendingPathComponent("live.json")
    }

    /// Snapshot of everything the notch needs for its Lantas Live screen.
    @MainActor
    static func publish(state: AppState) {
        let config = LiveSyncConfig.loadAny()
        let confirmation = state.pendingConfirmation
        let reply = (state.replyText ?? state.lastReplyText ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let transcript = state.lastHeardCommand
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let errorText: String
        if state.phase == .error {
            errorText = (state.lastErrorSummary ?? state.errorPillLabel ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            errorText = ""
        }
        let watcher = (state.activeWatcherSummary ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let engine = (config?.voiceEngine ?? "system").trimmingCharacters(in: .whitespacesAndNewlines)
        let wake = config?.wakeWord ?? state.wakeWord
        let details: [String: Any] = [
            "transcript": String(transcript.suffix(200)),
            "reply": String(reply.suffix(1000)),
            "streaming": state.isReplyStreaming,
            "confirmSummary": confirmation?.summary ?? "",
            "confirmReason": confirmation?.reason ?? "",
            "confirmPreview": String((confirmation?.commandPreview ?? "").suffix(420)),
            "error": String(errorText.suffix(260)),
            "watcher": String(watcher.suffix(160)),
            "pointing": PointTrailController.shared.isActive,
            "engine": engine.isEmpty ? "system" : engine,
            "wakeWord": wake,
            "paused": state.isListeningPausedForLock,
        ]
        publish(
            phase: state.phase.rawValue,
            status: state.liveStatusText,
            awake: state.isSessionAwake,
            model: config?.trimmedModel ?? "",
            control: state.isWakeListeningEnabled,
            details: details
        )
    }

    @MainActor
    static func publish(
        phase: String,
        status: String,
        awake: Bool,
        model: String,
        control: Bool,
        details: [String: Any]
    ) {
        var payload: [String: Any] = [
            "phase": phase,
            "status": status,
            "awake": awake,
            "model": model,
            "control": control,
            "updatedAt": Date().timeIntervalSince1970,
        ]
        for (key, value) in details {
            payload[key] = value
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
              let key = String(data: data, encoding: .utf8) else {
            return
        }
        let url = fileURL
        if key == lastPayloadKey, FileManager.default.fileExists(atPath: url.path) {
            return
        }
        lastPayloadKey = key
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try? data.write(to: url, options: .atomic)
    }
}
