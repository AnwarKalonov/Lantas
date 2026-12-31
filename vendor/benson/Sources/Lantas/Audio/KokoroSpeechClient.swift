import Foundation

/// On-device Kokoro speech for Lantas Live spoken replies.
///
/// The main Lantas app owns the bundled Kokoro model (ONNX, inside the app)
/// and writes the chosen voice to `~/.lantas/live/config.json`. Lantas Live
/// writes each sentence to `~/.lantas/live/speak.request`; the Lantas app
/// speaks it with the on-device Kokoro voice and writes `speak.done.json` when
/// playback ends. No HTTP server and no remote API are involved.
///
/// When the Lantas app is not running or does not take the request within a
/// short start window, `speakViaLantas` returns `.unavailable` and the caller
/// falls back to the macOS system voice so a reply is never silent. When
/// Lantas did take the request, the caller must not speak the sentence again.
enum KokoroSpeakOutcome: Sendable {
    /// Lantas picked up the request and finished playback.
    case spoken
    /// Lantas did not pick up the request (not running, or busy for too long).
    case unavailable
    /// Lantas picked up the request but did not finish playback.
    case failed
}

struct KokoroSpeechClient: Sendable {
    static let shared = KokoroSpeechClient()

    private var folder: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("live")
    }

    private var requestURL: URL {
        folder.appendingPathComponent("speak.request")
    }

    private var doneURL: URL {
        folder.appendingPathComponent("speak.done.json")
    }

    private var cancelURL: URL {
        folder.appendingPathComponent("speak.cancel")
    }

    /// Stops any sentence the Lantas app is speaking for Lantas Live. Called on
    /// stop and barge-in so the on-device voice goes quiet at once.
    func cancel() {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? Data("cancel".utf8).write(to: cancelURL, options: .atomic)
    }

    /// Speaks `text` with the Lantas app's on-device Kokoro voice and waits for
    /// playback to finish. Returns `.unavailable` only when Lantas did not take
    /// the request, so the caller may fall back to the system voice.
    func speakViaLantas(text: String, voice: String, rate: Float) async -> KokoroSpeakOutcome {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return .unavailable }
        let id = UUID().uuidString
        let payload: [String: Any] = [
            "id": id,
            "text": clean,
            "voice": voice,
            "rate": Double(rate),
            "at": Date().timeIntervalSince1970,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return .unavailable }
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: requestURL, options: .atomic)
        } catch {
            return .unavailable
        }

        var started = false
        var deadline = Date().addingTimeInterval(1.8)
        while !Task.isCancelled {
            if let done = try? Data(contentsOf: doneURL),
               let object = try? JSONSerialization.jsonObject(with: done) as? [String: Any],
               let doneId = object["id"] as? String,
               doneId == id {
                let ok = (object["ok"] as? Bool) ?? true
                try? FileManager.default.removeItem(at: doneURL)
                return ok ? .spoken : .failed
            }
            if !started {
                // Lantas removes the request as soon as it picks it up.
                if !FileManager.default.fileExists(atPath: requestURL.path) {
                    started = true
                    deadline = Date().addingTimeInterval(180)
                } else if Date() >= deadline {
                    try? FileManager.default.removeItem(at: requestURL)
                    return .unavailable
                }
            } else if Date() >= deadline {
                // Lantas took the request. Do not let the caller speak the
                // sentence again in the default voice.
                return .failed
            }
            try? await Task.sleep(nanoseconds: 70_000_000)
        }
        return .unavailable
    }
}
