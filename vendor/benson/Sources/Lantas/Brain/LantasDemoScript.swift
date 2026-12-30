#if LANTAS_DEMO
import AppKit
import Foundation

/// Lantas Demo: the scripted brain for Lantas Live.
///
/// Compiled only into the demo helper. `scripts/build-lantas-live-demo.sh`
/// passes `-DLANTAS_DEMO`; the normal `scripts/build-lantas-live.sh` does not,
/// so the real Lantas Live app contains none of this code.
///
/// Every preset voice command is matched here before any model call. The
/// actions are real (TextEdit opens and types, Chrome Guest opens YouTube and
/// plays, the media keys pause, resume and skip 10 seconds), but the replies
/// are fixed sentences. There is no API key and no network request.
@MainActor
final class LantasDemoScript {
    static let shared = LantasDemoScript()

    private static let chromeProfile = "/tmp/lantas-demo-chrome-guest"
    private static let restaurantURL = "https://lantasapp.vercel.app/demo/restaurant/"
    private static let youtubeSearchURL = "https://www.youtube.com/results?search_query=eye+of+the+tiger+song"
    private static let youtubeWatchURL = "https://www.youtube.com/watch?v=btPJPFnesV4&autoplay=1"
    private static let chromeCDPPort = 9333

    private var awaitingBooking = false

    // MARK: - Entry point

    /// Returns the reply to speak and show, or nil to let the normal flow run.
    /// In the demo build it always returns a line so no model call ever starts.
    func handle(_ raw: String) async -> String? {
        let low = Self.normalize(raw)
        guard !low.isEmpty else { return nil }
        Self.log("command: \(low)")

        if awaitingBooking, let reply = await bookingFollowUp(low) {
            return reply
        }
        if let reply = await explicitCommand(low) {
            return reply
        }
        return "This is the Lantas Demo. Try: open TextEdit and type Download Lantas, play Eye of the Tiger on YouTube, or book a table at Casa Lume."
    }

    // MARK: - Matching

    /// Lowercase, no punctuation, no wake word and no polite lead-in.
    nonisolated static func normalize(_ raw: String) -> String {
        let lower = raw.lowercased().replacingOccurrences(of: "’", with: "'")
        let allowed = CharacterSet.alphanumerics.union(.whitespaces)
        let cleaned = String(lower.unicodeScalars.map { allowed.contains($0) ? Character(String($0)) : " " })
        var words = cleaned.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        if words.first == "hey" { words.removeFirst() }
        if words.first == "lantas" { words.removeFirst() }
        let leads: Set<String> = ["please", "can", "could", "would", "you", "and", "then", "now", "ok", "okay"]
        while let first = words.first, leads.contains(first) { words.removeFirst() }
        return words.joined(separator: " ")
    }

    private func explicitCommand(_ low: String) async -> String? {
        // Text editor: open TextEdit and type "Download Lantas".
        if low.contains("text editor") || low.contains("textedit") || low.contains("text edit") {
            if low.contains("type") || low.contains("write") || low.contains("download lantas") || low.contains("open") {
                return await runTextEditor()
            }
        }

        // YouTube: open Chrome Guest, search, and play Eye of the Tiger.
        if low.contains("youtube") || low.contains("you tube") || low.contains("eye of the tiger") {
            return await runYouTube()
        }

        // Playback controls for the video.
        if low.contains("skip") || low.contains("forward 10") || low.contains("ten seconds") {
            return await runYouTubeKey("l", reply: "Skipped ahead 10 seconds.")
        }
        if low == "pause" || low == "pause it" || low == "pause the video" || low == "pause the song" || low == "pause the music" || low.hasPrefix("pause ") {
            return await runYouTubeKey("k", reply: "Paused.")
        }
        if low == "play" || low == "play it" || low == "play again" || low == "resume" || low == "continue" || low == "unpause" || low == "play the video" || low == "play the song" {
            return await runYouTubeKey("k", reply: "Playing.")
        }

        // Restaurant: check the calendar, ask about Thursday, then book.
        let wantsTable = low.contains("book") || low.contains("reserve") || low.contains("reservation")
        if wantsTable && (low.contains("table") || low.contains("casa lume") || low.contains("restaurant") || low.contains("dinner")) {
            return await startBooking()
        }
        if low.contains("casa lume") || low.contains("restaurant") {
            if low.contains("open") || low.contains("show") || low.contains("website") || low.contains("page") {
                return await openRestaurant()
            }
        }

        // Calendar: what the week looks like.
        if low.contains("calendar") || low.contains("when am i free") || low.contains("am i free") {
            await showStep("Checking your Google Calendar", "this week")
            return "You're free Thursday after 6 PM and Friday after 10 AM this week."
        }

        return nil
    }

    // MARK: - Restaurant booking

    private func startBooking() async -> String {
        await showStep("Checking your Google Calendar", "this week")
        await showStep("Finding a free evening", "6 to 9 PM")
        awaitingBooking = true
        Self.log("awaiting booking confirmation")
        return "I checked your calendar. You're free Thursday at 7 PM and Friday at 7:30 PM this week. Casa Lume has a table for two on Thursday at 7. Does Thursday at 7 work for you?"
    }

    private func bookingFollowUp(_ low: String) async -> String? {
        // normalize() removes punctuation, so check whole words: “now” is not “no”.
        let words = Set(low.split(separator: " ").map(String.init))
        let friday = words.contains("friday") || low.contains("7 30") || low.contains("7 45") || low.contains("seven thirty")
        let refused = !words.isDisjoint(with: ["no", "nope", "nah", "not", "cancel", "another", "different"])
            || low.contains("doesn t") || low.contains("does not") || low.contains("not work")
            || low.contains("not good") || low.contains("can t") || low.contains("cannot") || low.contains("won t")
        let accepted = !words.isDisjoint(with: ["yes", "yeah", "yep", "sure", "works", "work", "confirm", "book", "ok", "okay", "thursday", "do"])
            || low.contains("sounds good")

        if friday {
            awaitingBooking = false
            return await finishBooking(day: "Friday", time: "7:30 PM", slug: "friday-730")
        }
        if refused {
            awaitingBooking = false
            return "No problem. Tell me a day and time that suits you and I'll check your calendar again."
        }
        if accepted {
            awaitingBooking = false
            return await finishBooking(day: "Thursday", time: "7:00 PM", slug: "thursday-7")
        }
        // Something else was said: drop the question and handle it as a new command.
        awaitingBooking = false
        return nil
    }

    private func finishBooking(day: String, time: String, slug: String) async -> String {
        await showStep("Opening Casa Lume", "Chrome Guest")
        await openInChromeGuest("\(Self.restaurantURL)?reserved=\(slug)")
        await showStep("Booking a table for two", "\(day) \(time)")
        await showStep("Adding it to your calendar", "Casa Lume, \(day) \(time)")
        return "Booked. Casa Lume, \(day) at \(time), table for two. I added it to your calendar and saved the confirmation."
    }

    private func openRestaurant() async -> String {
        await showStep("Opening Casa Lume", "Chrome Guest")
        await openInChromeGuest(Self.restaurantURL)
        return "Opened Casa Lume in Chrome. The booking form is at the top of the page."
    }

    // MARK: - Text editor

    private func runTextEditor() async -> String {
        await showStep("Opening TextEdit", "TextEdit")
        _ = await Self.runAsync("/usr/bin/open", ["-a", "TextEdit"])
        try? await Task.sleep(nanoseconds: 900_000_000)
        await showStep("Typing in TextEdit", "Download Lantas")
        // Type one character at a time so the recording shows it being written.
        let script = """
        tell application "TextEdit" to activate
        delay 0.4
        tell application "TextEdit" to make new document
        delay 0.8
        tell application "System Events"
            set theText to "Download Lantas"
            repeat with i from 1 to (length of theText)
                keystroke (character i of theText)
                delay 0.07
            end repeat
        end tell
        """
        let status = await Self.runAsync("/usr/bin/osascript", ["-e", script], timeout: 30)
        Self.log("textedit osascript exit \(status)")
        return "Opened TextEdit and typed Download Lantas."
    }

    // MARK: - YouTube in Chrome Guest

    private func runYouTube() async -> String {
        await showStep("Opening YouTube in Chrome", "Eye of the Tiger")
        await openInChromeGuest(Self.youtubeSearchURL, extraArgs: ["--remote-debugging-port=\(Self.chromeCDPPort)"])
        // Let the search results show for a moment, then open the song.
        try? await Task.sleep(nanoseconds: 2_800_000_000)
        await showStep("Playing Eye of the Tiger", "YouTube")
        let newTab = await Self.runAsync("/usr/bin/curl", [
            "-s", "-X", "PUT",
            "http://127.0.0.1:\(Self.chromeCDPPort)/json/new?\(Self.youtubeWatchURL)",
        ])
        Self.log("youtube new tab exit \(newTab)")
        try? await Task.sleep(nanoseconds: 2_600_000_000)
        // Make sure Chrome is in front and the video has focus, then start it
        // if autoplay was blocked: "k" toggles play/pause on YouTube.
        _ = await Self.runAsync("/usr/bin/osascript", ["-e", "tell application \"Google Chrome\" to activate"])
        try? await Task.sleep(nanoseconds: 350_000_000)
        return "Playing Eye of the Tiger on YouTube in Chrome."
    }

    private func runYouTubeKey(_ key: String, reply: String) async -> String {
        await showStep(key == "l" ? "Skipping ahead 10 seconds" : "Updating playback", "YouTube")
        let script = """
        tell application "Google Chrome" to activate
        delay 0.25
        tell application "System Events" to keystroke "\(key)"
        """
        let status = await Self.runAsync("/usr/bin/osascript", ["-e", script])
        Self.log("youtube key \(key) exit \(status)")
        return reply
    }

    // MARK: - Chrome Guest

    /// Opens a URL in a separate Chrome Guest window with its own throwaway
    /// profile, so the recording never touches the user's real profile.
    private func openInChromeGuest(_ url: String, extraArgs: [String] = []) async {
        var args = [
            "-na", "Google Chrome",
            "--args",
            "--guest",
            "--no-first-run",
            "--no-default-browser-check",
            "--autoplay-policy=no-user-gesture-required",
            "--user-data-dir=\(Self.chromeProfile)",
        ]
        args.append(contentsOf: extraArgs)
        args.append("--new-window")
        args.append(url)
        let status = await Self.runAsync("/usr/bin/open", args)
        Self.log("chrome guest exit \(status) \(url)")
    }

    // MARK: - Notch steps

    /// Shows a working step in the notch, then marks it done.
    private func showStep(_ label: String, _ detail: String) async {
        LiveSteps.begin(kind: "work", label: label, detail: detail)
        AppState.shared.phase = .acting
        AppState.shared.liveStatusText = label
        LiveNotchBridge.publish(state: AppState.shared)
        try? await Task.sleep(nanoseconds: 700_000_000)
        LiveSteps.finish(failed: false)
        LiveNotchBridge.publish(state: AppState.shared)
    }

    // MARK: - Helpers

    private nonisolated static func run(_ path: String, _ args: [String]) -> Int32 {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            log("failed to start \(path): \(error.localizedDescription)")
            return -1
        }
        process.waitUntilExit()
        return process.terminationStatus
    }

    private nonisolated static func runAsync(_ path: String, _ args: [String], timeout: TimeInterval = 20) async -> Int32 {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let status = run(path, args)
                continuation.resume(returning: status)
            }
        }
    }

    private nonisolated static func log(_ line: String) {
        let stamp = ISO8601DateFormatter().string(from: Date())
        let text = "[\(stamp)] \(line)\n"
        guard let data = text.data(using: .utf8) else { return }
        // A plain literal: this helper is nonisolated, and the demo's other
        // constants are MainActor state.
        let url = URL(fileURLWithPath: "/tmp/lantas-demo-live.log")
        if let handle = try? FileHandle(forWritingTo: url) {
            handle.seekToEndOfFile()
            handle.write(data)
            try? handle.close()
        } else {
            try? data.write(to: url)
        }
    }
}
#endif
