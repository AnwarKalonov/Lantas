import Foundation

/// Writes the live state file the notch helper reads
/// (`~/.lantas/notch/live.json`): phase, status line, model, computer control,
/// the current transcript and streaming reply, a pending safety confirmation,
/// point mode and the last error. The helper merges it into its bridge state
/// so the Lantas tab shows and controls Lantas Live without a top bar.
enum LiveNotchBridge {
    @MainActor private static var lastPayloadKey = ""
    @MainActor private static var lastPhase = ""
    @MainActor private static var lastActivitySignature = ""
    @MainActor private static var lastActivityAt: TimeInterval = 0
    @MainActor private static var lastListenSignature = ""
    @MainActor private static var lastListenAt: TimeInterval = 0
    /// A wake word that hears nothing must not hold the notch on Listening.
    private static let quietListenLimit: TimeInterval = 9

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
        let spoken = state.liveSpokenText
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
        var phaseRaw = state.phase.rawValue
        let now = Date().timeIntervalSince1970
        // The open mic can stay in .listening after a wake word that heard no
        // speech. Track any new transcript or partial text; after 9 quiet
        // seconds close the turn so the notch cannot stick on "Listening".
        let listenSignature = [transcript, state.livePartialText, reply, spoken].joined(separator: "|")
        if phaseRaw == "listening" {
            if lastPhase != "listening" || listenSignature != lastListenSignature {
                lastListenSignature = listenSignature
                lastListenAt = now
            }
            if state.pendingConfirmation == nil, now - lastListenAt > quietListenLimit {
                state.phase = .sleeping
                state.clearLivePartial()
                phaseRaw = LantasPhase.sleeping.rawValue
                lastListenSignature = ""
                lastListenAt = 0
            }
        } else {
            lastListenSignature = ""
            lastListenAt = 0
        }
        // A new listening turn starts a clean step list. A finished turn
        // leaves its steps marked done (or failed) for the notch to show.
        if phaseRaw == "listening", lastPhase != "listening" {
            LiveSteps.reset()
        }
        if phaseRaw != "acting" {
            LiveSteps.finish(failed: phaseRaw == "error")
        }
        lastPhase = phaseRaw
        let activitySignature = [phaseRaw, transcript, reply, state.livePartialText, spoken, String(errorText.count)].joined(separator: "|")
        if activitySignature != lastActivitySignature {
            lastActivitySignature = activitySignature
            lastActivityAt = now
        }
        let details: [String: Any] = [
            "steps": LiveSteps.snapshot(),
            "transcript": String(transcript.suffix(200)),
            "partial": String(state.livePartialText.suffix(160)),
            "activityAt": lastActivityAt,
            "reply": String(reply.suffix(1000)),
            "spoken": String(spoken.suffix(400)),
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
            phase: phaseRaw,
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

/// One-word kind, short label and detail for a Lantas Live action step, in the
/// same shape the notch uses for app steps.
enum LiveStepText {
    static func kind(for op: String) -> String {
        switch op {
        case "web_search", "find_files", "open_path": return "search"
        case "fetch_url", "open_url", "cdp_eval": return "browser"
        case "read_text", "read_file", "screen_history": return "read"
        case "write_file", "edit_file", "replace_selection": return "edit"
        case "shell", "run_command": return "run"
        default: return "work"
        }
    }

    static func label(for action: ActionStep) -> String {
        let explicit = (action.label ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !explicit.isEmpty { return String(explicit.prefix(56)) }
        switch action.op {
        case "web_search": return "Web search"
        case "find_files": return "Searching in Finder"
        case "open_path": return "Open in Finder"
        case "fetch_url", "open_url": return "Open page"
        case "cdp_eval": return "Read page"
        case "screen_history", "read_text", "read_file": return "Read"
        case "open_app": return "Open app"
        case "click", "double_click", "right_click", "ax_press", "ocr_click", "press", "ax_menu": return "Click"
        case "type_text", "ax_set_value", "replace_selection", "key", "hotkey": return "Type"
        case "scroll": return "Scroll"
        case "wait_ms", "wait_for": return "Wait"
        case "shell": return "Run command"
        default: return "Step"
        }
    }

    static func detail(for action: ActionStep) -> String {
        let raw = action.query ?? action.url ?? action.target ?? action.path
            ?? action.command ?? action.text ?? action.key ?? ""
        return String(raw.trimmingCharacters(in: .whitespacesAndNewlines).prefix(70))
    }
}

/// The last few steps of the current Lantas Live voice turn, for the notch.
@MainActor
enum LiveSteps {
    private struct Step {
        let id: String
        let kind: String
        let label: String
        let detail: String
        var state: String
    }

    private static var items: [Step] = []
    private static var counter = 0

    static var hasRunningStep: Bool {
        items.contains(where: { $0.state == "run" })
    }

    static func begin(kind: String, label: String, detail: String) {
        if let index = items.lastIndex(where: { $0.state == "run" }) {
            items[index].state = "done"
        }
        counter += 1
        items.append(
            Step(
                id: "live-\(counter)",
                kind: kind,
                label: label,
                detail: detail,
                state: "run"
            )
        )
        if items.count > 3 { items.removeFirst(items.count - 3) }
    }

    static func finish(failed: Bool) {
        guard let index = items.lastIndex(where: { $0.state == "run" }) else { return }
        items[index].state = failed ? "error" : "done"
    }

    static func reset() {
        items = []
    }

    static func snapshot() -> [[String: Any]] {
        items.map {
            [
                "id": $0.id,
                "kind": $0.kind,
                "label": $0.label,
                "detail": $0.detail,
                "state": $0.state,
            ]
        }
    }
}

/// Hooks the orchestrator calls around each action so the notch gets the step
/// and writes live.json at once.
@MainActor
enum LiveStepRecorder {
    static func begin(action: ActionStep) {
        guard action.op != "annotate", action.op != "draw" else { return }
        LiveSteps.begin(
            kind: LiveStepText.kind(for: action.op),
            label: LiveStepText.label(for: action),
            detail: LiveStepText.detail(for: action)
        )
        LiveNotchBridge.publish(state: AppState.shared)
    }

    static func end(failed: Bool) {
        guard LiveSteps.hasRunningStep else { return }
        LiveSteps.finish(failed: failed)
        LiveNotchBridge.publish(state: AppState.shared)
    }
}
