import Foundation

/// Optional local Kokoro bridge for Lantas Live spoken replies.
///
/// The main Lantas app owns the Kokoro engine and writes the chosen voice to
/// `~/.lantas/live/config.json`. When a local Kokoro sidecar answers at
/// `LANTAS_KOKORO_URL` (default `http://127.0.0.1:8765/tts`), replies are
/// spoken with that neural voice. When no sidecar is running the caller falls
/// back to the macOS system voice, so a reply is never silent and no request
/// blocks the UI.
struct KokoroSpeechClient: Sendable {
    static let shared = KokoroSpeechClient()

    private static let defaultEndpoint = "http://127.0.0.1:8765/tts"

    private var endpoint: URL? {
        if let raw = ProcessInfo.processInfo.environment["LANTAS_KOKORO_URL"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !raw.isEmpty,
           let url = URL(string: raw) {
            return url
        }
        return URL(string: Self.defaultEndpoint)
    }

    /// Returns encoded audio (WAV or MP3) for `text`, or nil when the bridge is
    /// unavailable. A short timeout keeps a closed port from delaying speech.
    func synthesize(text: String, voice: String, rate: Float) async -> Data? {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, let endpoint else { return nil }
        var request = URLRequest(url: endpoint, timeoutInterval: 2.0)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("audio/wav, audio/mpeg, application/octet-stream", forHTTPHeaderField: "Accept")
        let body: [String: Any] = [
            "text": clean,
            "voice": voice,
            "rate": Double(rate),
        ]
        guard let payload = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        request.httpBody = payload
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  !data.isEmpty else {
                return nil
            }
            return data
        } catch {
            return nil
        }
    }
}
