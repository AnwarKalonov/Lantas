//
//  LantasBridge.swift
//  Reads the live agent snapshot Lantas writes for the notch helper
//  (~/.lantas/notch/bridge.json). The file holds the agents (steps, changed
//  files and diffs), the chosen Lantas avatar and the Characters switch.
//

import AppKit
import Combine
import Darwin
import Defaults
import Foundation
import QuartzCore

struct LantasAvatar: Codable, Equatable {
    let id: String?
    let body: String?
    let ink: String?
    let shadow: String?
}

struct LantasStep: Codable, Identifiable, Equatable {
    let id: String
    let kind: String
    let label: String
    let detail: String?
    let state: String
    let path: String?
    let added: Int?
    let removed: Int?
    // What the step is doing, e.g. verb "Searching in", target "Finder",
    // app "finder" (picks the real app icon) and an SF Symbol fallback.
    var verb: String?
    var target: String?
    var app: String?
    var symbol: String?
}

struct LantasDiffLine: Codable {
    let type: String
    let no: Int
    let text: String
}

struct LantasFile: Codable {
    let path: String
    let name: String
    let added: Int
    let removed: Int
    let status: String
    let lines: [LantasDiffLine]
}

struct LantasShell: Codable {
    let command: String
    let output: [String]
    let state: String
}

struct LantasAgent: Codable, Identifiable {
    let id: String
    let title: String
    let agent: String
    let provider: String
    let model: String
    let running: Bool
    let updated: Double
    let preview: String
    let messages: Int?
    let todosDone: Int?
    let todosTotal: Int?
    let added: Int?
    let removed: Int?
    let label: String?
    let steps: [LantasStep]?
    let files: [LantasFile]?
    let shell: LantasShell?
    let cwd: String?
}

struct LantasRoute: Codable, Identifiable, Equatable {
    let provider: String?
    let providerName: String?
    let kind: String?
    let baseUrl: String?
    let apiKey: String?
    let model: String

    var id: String { "\(provider ?? "")/\(model)" }
    var name: String { providerName ?? (provider ?? "Provider") }
}

struct LantasLive: Codable, Equatable {
    var control: Bool?
    var wakeWord: String?
    var engine: String?
    var model: String?
    var provider: String?
    var routes: [LantasRoute]?
    var phase: String?
    var status: String?
    var awake: Bool?
    // Everything below comes from live.json (Lantas Live's snapshot).
    var transcript: String?
    var partial: String?
    var activityAt: Double?
    var reply: String?
    var spoken: String?
    var streaming: Bool?
    var confirmSummary: String?
    var confirmReason: String?
    var confirmPreview: String?
    var error: String?
    var watcher: String?
    var pointing: Bool?
    var paused: Bool?
    var steps: [LantasStep]?
    var updatedAt: Double?

    init() {}
}

/// One tool step in a notch chat reply ("reading", "editing", …).
struct LantasChatStep: Codable, Identifiable, Equatable {
    let id: String
    var label: String
    var state: String
    /// Short action phrase: "Opening", "Searching in", "Running in".
    var verb: String?
    /// Target name: "Finder", "TextEdit", "report.pdf".
    var target: String?
    /// App id used to pick the real app icon: finder, safari, terminal…
    var app: String?
    /// SF Symbol fallback when no app icon matches.
    var symbol: String?
}

/// One bubble in the notch chat thread.
struct LantasChatMessage: Codable, Identifiable, Equatable {
    let id: String
    let role: String
    var text: String
    var steps: [LantasChatStep]?
    var showcase: LantasShowcase?
}

/// The thread Lantas writes to `~/.lantas/notch/chat.json` for the notch.
struct LantasChatState: Codable, Equatable {
    var messages: [LantasChatMessage]?
    var streaming: Bool?
    var voice: Bool?
    var error: String?
    var model: String?
    var provider: String?
    var updatedAt: Double?
    /// Fresh "Done" line shown in the collapsed notch (`at` is epoch ms).
    var done: LantasDone?
    /// The latest thing to show: files found, an image or a chart.
    var showcase: LantasShowcase?

    init() {}
}

extension Notification.Name {
    /// Opens the Lantas notch on its Live tab.
    static let lantasNotchOpenRequested = Notification.Name("app.lantas.notch.open")
    /// Collapses the notch again after a voice command is finished.
    static let lantasNotchCloseRequested = Notification.Name("app.lantas.notch.close")
    /// Collapses the open notch into the orb bar.
    static let lantasNotchCollapseRequested = Notification.Name("app.lantas.notch.collapse")
    /// The pointer came onto the drawn notch.
    static let lantasPointerOnNotch = Notification.Name("app.lantas.notch.pointerOn")
    /// The pointer left the drawn notch.
    static let lantasPointerOffNotch = Notification.Name("app.lantas.notch.pointerOff")
}

/// One file in a found-files card. Paths are absolute on this Mac.
struct LantasShowcaseFile: Codable, Equatable, Identifiable {
    let path: String
    let name: String?
    let dir: String?
    let kind: String?
    let size: Double?

    var id: String { path }
}

struct LantasShowcaseChartPoint: Codable, Equatable {
    let label: String
    let value: Double
}

struct LantasShowcaseChart: Codable, Equatable {
    let title: String?
    let unit: String?
    let data: [LantasShowcaseChartPoint]?
}

/// A website Lantas found: its icon, title and summary, with buttons that open
/// it in Lantas Browser or the default browser.
struct LantasShowcaseSite: Codable, Equatable {
    let url: String?
    let title: String?
    let host: String?
    let summary: String?
    let icon: String?
}

struct LantasShowcasePlace: Codable, Equatable, Identifiable {
    let name: String
    let address: String?
    let url: String?
    let note: String?

    var id: String { name + "|" + (address ?? "") }
}

/// A map card: places to go, a guide or a maps link.
struct LantasShowcaseMap: Codable, Equatable {
    let query: String?
    let places: [LantasShowcasePlace]?
    let link: String?
}

/// Something Lantas shows inside the notch: found files, an image, a chart, a
/// website bubble or a map. `kind` is "files", "image", "chart", "site" or
/// "map".
struct LantasShowcase: Codable, Equatable {
    let kind: String
    let title: String?
    let source: String?
    let files: [LantasShowcaseFile]?
    /// Image: an absolute path or a data URL.
    let src: String?
    let caption: String?
    let chart: LantasShowcaseChart?
    /// How many items the search found, when the list is trimmed.
    let total: Int?
    let site: LantasShowcaseSite?
    let map: LantasShowcaseMap?
}

/// The "Done" line in the collapsed notch. `at` is epoch milliseconds.
struct LantasDone: Codable, Equatable {
    let text: String?
    let at: Double?
}

/// One editable field in a Composio approval bubble.
struct LantasApprovalField: Codable, Equatable, Identifiable {
    let key: String
    let label: String
    let value: String
    let multiline: Bool?
    /// The untruncated value (a full mail body) used when the user edits.
    let fullValue: String?
    /// True for a shortened body preview: shown on a few lines, edited in full.
    let preview: Bool?

    var id: String { key }
}

/// The approval bubble written to `~/.lantas/notch/approval.json`.
struct LantasApproval: Codable, Equatable, Identifiable {
    let id: String
    let at: Double?
    let kind: String?
    let brand: String?
    let app: String?
    let title: String?
    let primary: String?
    /// The quiet second button ("Edit" for Gmail). Optional for older files.
    let secondary: String?
    let detail: String?
    let fields: [LantasApprovalField]?
}

/// Picks the screen the notch lives on.
///
/// The helper is a background accessory app started by Lantas, so `NSScreen.main`
/// can be nil before any window exists. Falling back to the screen under the
/// pointer and then to the first screen keeps the notch visible on launch.
enum LantasScreen {
    static func primary() -> NSScreen? {
        if let main = NSScreen.main { return main }
        let point = NSEvent.mouseLocation
        if let under = NSScreen.screens.first(where: { $0.frame.contains(point) }) {
            return under
        }
        return NSScreen.screens.first
    }
}

struct LantasBridgeState: Codable {
    let characters: Bool?
    let avatar: LantasAvatar?
    let agents: [LantasAgent]?
    var live: LantasLive?
}

final class LantasBridge: ObservableObject {
    static let shared = LantasBridge()

    /// The real user home, not the sandbox container home. Inside the app
    /// sandbox `FileManager.default.homeDirectoryForCurrentUser` points at
    /// ~/Library/Containers/..., so bridge.json and settings-request.json used
    /// to be written where Lantas never looks. Lantas writes to the real home
    /// (~/.lantas/notch); the home-relative entitlement lets us read it there.
    static var realHomeDirectory: URL {
        if let pw = getpwuid(getuid()), let dir = pw.pointee.pw_dir {
            return URL(fileURLWithPath: String(cString: dir), isDirectory: true)
        }
        return FileManager.default.homeDirectoryForCurrentUser
    }

    /// Folder shared with Lantas for small requests (the live bridge and the
    /// settings request).
    static var folder: URL {
        realHomeDirectory
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
    }

    /// Opens Lantas on its own Settings page instead of this helper's settings
    /// window. Writes a request the Lantas app polls, then brings Lantas
    /// forward. The tab follows the Lantas settings bar: `notch` is the
    /// General section of the Notch group.
    static func openSettings(tab: String = "notch") {
        let directory = folder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let payload: [String: Any] = ["tab": tab, "at": Date().timeIntervalSince1970]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(
                to: directory.appendingPathComponent("settings-request.json"),
                options: .atomic
            )
        }
        openLantasApp()
    }

    /// Opens a link in Lantas Browser: writes the request the main app polls
    /// (open-browser.json), then brings Lantas forward.
    static func openInLantasBrowser(_ raw: String) {
        let url = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !url.isEmpty else { return }
        let directory = folder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let payload: [String: Any] = ["url": url, "at": Date().timeIntervalSince1970 * 1000]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(
                to: directory.appendingPathComponent("open-browser.json"),
                options: .atomic
            )
        }
        openLantasApp()
    }

    /// Brings the Lantas app forward, or opens it when it is not running.
    /// Sandboxed apps may not use `NSWorkspace.open` on an app bundle (macOS
    /// reports "does not have permission to open (null)"); `openApplication`
    /// is the supported way to launch another app from a sandbox.
    static func openLantasApp() {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.createsNewApplicationInstance = false

        if let running = NSWorkspace.shared.runningApplications.first(where: {
            $0.bundleIdentifier == "app.lantas.desktop"
        }) {
            if let url = running.bundleURL ?? lantasAppURL() {
                NSWorkspace.shared.openApplication(at: url, configuration: configuration, completionHandler: nil)
            }
            running.activate(options: [.activateAllWindows])
            return
        }

        if let appURL = lantasAppURL() {
            NSWorkspace.shared.openApplication(at: appURL, configuration: configuration, completionHandler: nil)
            return
        }
        if let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "app.lantas.desktop") {
            NSWorkspace.shared.openApplication(at: appURL, configuration: configuration, completionHandler: nil)
        }
    }

    /// The helper sits at Lantas.app/Contents/Resources/LantasNotch.app, so
    /// walk up to the containing app and check its bundle id.
    private static func lantasAppURL() -> URL? {
        var url = Bundle.main.bundleURL
        for _ in 0..<6 {
            url.deleteLastPathComponent()
            guard url.pathExtension == "app", FileManager.default.fileExists(atPath: url.path) else {
                continue
            }
            if Bundle(url: url)?.bundleIdentifier == "app.lantas.desktop" {
                return url
            }
        }
        return nil
    }

    @Published private(set) var state = LantasBridgeState(characters: true, avatar: nil, agents: [], live: nil)
    /// The chat thread typed in the notch, written by the main Lantas app.
    @Published private(set) var chat = LantasChatState()
    /// A Composio approval bubble waiting for Send / Edit / Cancel.
    @Published var approval: LantasApproval?
    /// Bumped when Lantas asks the notch to open on the Live tab.
    @Published var openLiveTick = 0

    /// Last modified time of each watched file, so the half-second reader
    /// skips files that did not change instead of reading and decoding them
    /// again and again on the main thread.
    private var stamps: [String: Date] = [:]
    private var lastChatText = ""
    private var lastApprovalText = ""
    private var answeredApprovalId = ""
    private var timer: Timer?
    private var lastHeartbeat = Date.distantPast

    /// Appends one line to `~/.lantas/notch/helper.log` so a helper that fails
    /// to show can be diagnosed from the Mac.
    static func log(_ message: String) {
        let directory = folder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appendingPathComponent("helper.log")
        let stamp = ISO8601DateFormatter().string(from: Date())
        let line = "[\(stamp)] \(message)\n"
        if let handle = try? FileHandle(forWritingTo: url) {
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: Data(line.utf8))
        } else {
            try? Data(line.utf8).write(to: url, options: .atomic)
        }
    }

    /// When the file was last written, or nil when it does not exist.
    static func modified(_ url: URL) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
    }

    /// True when the file changed since the last call for `key`.
    static func changed(_ url: URL, key: String, stamps: inout [String: Date]) -> Bool {
        let stamp = modified(url) ?? Date.distantPast
        if stamps[key] == stamp { return false }
        stamps[key] = stamp
        return true
    }

    /// Answers a Composio approval bubble: true approves (with any edited
    /// fields), false declines. The main app polls the response file.
    static func answerApproval(id: String, approved: Bool, fields: [String: String]? = nil) {
        var payload: [String: Any] = [
            "id": id,
            "approved": approved,
            "at": Date().timeIntervalSince1970 * 1000,
        ]
        if let fields, !fields.isEmpty { payload["fields"] = fields }
        writeJSON(payload, to: folder.appendingPathComponent("approval.response.json"))
        let apply = {
            let bridge = LantasBridge.shared
            bridge.answeredApprovalId = id
            bridge.approval = nil
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async(execute: apply)
        }
        log("approval answered id=\(id) approved=\(approved)")
    }

    private init() {
        load()
        let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            self?.load()
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private var fileURL: URL {
        LantasBridge.folder.appendingPathComponent("bridge.json")
    }

    private var liveFileURL: URL {
        LantasBridge.folder.appendingPathComponent("live.json")
    }

    private var chatFileURL: URL {
        LantasBridge.folder.appendingPathComponent("chat.json")
    }

    static var liveFolder: URL {
        realHomeDirectory
            .appendingPathComponent(".lantas")
            .appendingPathComponent("live")
    }

    private static func writeJSON(_ payload: [String: Any], to url: URL) {
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: url, options: .atomic)
        }
    }

    /// Sends a typed command from the notch to Lantas Live. The helper polls
    /// `~/.lantas/live/command.request` and runs the text as a live command in
    /// the chosen mode: "agent", "ask", "dictate" or "edit".
    static func sendLiveCommand(_ text: String, mode: String = "agent") {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        writeJSON(
            [
                "text": trimmed,
                "mode": mode.lowercased(),
                "at": Date().timeIntervalSince1970,
            ],
            to: liveFolder.appendingPathComponent("command.request")
        )
    }

    /// Sends a typed message from the notch to the main Lantas app. The app
    /// runs it with its own model, tools and grants, then writes chat.json,
    /// which this helper shows as the chat thread. This works while Lantas
    /// Live is closed and without turning computer control on first.
    static func sendChatCommand(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        writeJSON(
            ["text": trimmed, "at": Date().timeIntervalSince1970],
            to: folder.appendingPathComponent("chat.request")
        )
        // Show the message at once, so the thread answers the keystroke before
        // the main app writes the first snapshot.
        let apply = {
            let bridge = LantasBridge.shared
            var next = bridge.chat
            var messages = next.messages ?? []
            messages.append(
                LantasChatMessage(id: "u-\(UUID().uuidString)", role: "user", text: trimmed, steps: nil)
            )
            messages.append(
                LantasChatMessage(id: "a-\(UUID().uuidString)", role: "assistant", text: "", steps: [])
            )
            if messages.count > 40 { messages = Array(messages.suffix(40)) }
            next.messages = messages
            next.streaming = true
            next.error = ""
            next.updatedAt = Date().timeIntervalSince1970 * 1000
            bridge.chat = next
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async(execute: apply)
        }
        // Start Lantas in the background when it is closed. The answer still
        // lands in the notch and the app in front keeps focus.
        let running = NSWorkspace.shared.runningApplications.contains {
            $0.bundleIdentifier == "app.lantas.desktop"
        }
        if !running {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = false
            configuration.createsNewApplicationInstance = false
            if let appURL = lantasAppURL()
                ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "app.lantas.desktop")
            {
                NSWorkspace.shared.openApplication(
                    at: appURL,
                    configuration: configuration,
                    completionHandler: nil
                )
            }
        }
    }

    /// Asks Lantas to stop voice listening right away, whether or not the
    /// chat snapshot already reports voice mode.
    static func stopVoice() {
        writeJSON(
            ["action": "stop", "at": Date().timeIntervalSince1970],
            to: folder.appendingPathComponent("sky-request.json")
        )
    }

    /// Turns the notch microphone on (Sky voice) right away, whatever else is
    /// streaming. The orb in the notch AI bar calls this when tapped.
    static func startVoice() {
        writeJSON(
            ["action": "start", "at": Date().timeIntervalSince1970],
            to: folder.appendingPathComponent("sky-request.json")
        )
        // Start Lantas in the background when it is closed, so the request
        // is picked up while the app in front keeps focus.
        let running = NSWorkspace.shared.runningApplications.contains {
            $0.bundleIdentifier == "app.lantas.desktop"
        }
        if !running {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = false
            configuration.createsNewApplicationInstance = false
            if let appURL = lantasAppURL()
                ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "app.lantas.desktop")
            {
                NSWorkspace.shared.openApplication(
                    at: appURL,
                    configuration: configuration,
                    completionHandler: nil
                )
            }
        }
    }

    /// Starts or stops Sky voice control (OpenSky's Gemini Live pipeline) in
    /// Lantas. Listening shows as a live turn, so a running voice session
    /// means "stop" and an idle one means "start".
    static func toggleSkyVoice() {
        let voice = Thread.isMainThread ? (shared.chat.voice ?? false) : false
        let streaming = Thread.isMainThread ? (shared.chat.streaming ?? false) : false
        // A normal notch answer is streaming: the microphone waits until it ends.
        if streaming && !voice { return }
        if voice {
            stopVoice()
        } else {
            startVoice()
        }
    }

    /// Asks the main app to stop the answer that is streaming in the notch.
    static func cancelChat() {
        let directory = folder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? Data("1".utf8).write(
            to: directory.appendingPathComponent("chat.cancel"),
            options: .atomic
        )
        let apply = {
            let bridge = LantasBridge.shared
            var next = bridge.chat
            next.streaming = false
            bridge.chat = next
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async(execute: apply)
        }
    }

    /// Turns the blue cursor trail ("Point & Ask") on or off in Lantas Live.
    static func setPointing(_ active: Bool) {
        writeJSON(
            ["active": active, "at": Date().timeIntervalSince1970],
            to: liveFolder.appendingPathComponent("pointing.json")
        )
        applyLive { live in
            live.pointing = active
        }
    }

    /// Answers the safety confirmation card: true approves, false cancels.
    static func answerConfirmation(_ approved: Bool) {
        writeJSON(
            ["approved": approved, "at": Date().timeIntervalSince1970],
            to: liveFolder.appendingPathComponent("confirm.json")
        )
        applyLive { live in
            live.confirmSummary = ""
            live.confirmReason = ""
            live.confirmPreview = ""
        }
    }

    private static func applyLive(_ change: @escaping (inout LantasLive) -> Void) {
        let apply = {
            let bridge = LantasBridge.shared
            var next = bridge.state
            var live = next.live ?? LantasLive()
            change(&live)
            next.live = live
            bridge.state = next
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async(execute: apply)
        }
    }

    /// Ask Lantas to turn computer control on or off. When it turns on, Lantas
    /// also launches Lantas Live so the request is handled right away.
    static func requestComputerControl(_ enabled: Bool) {
        writeJSON(
            ["enabled": enabled, "at": Date().timeIntervalSince1970],
            to: folder.appendingPathComponent("control-request.json")
        )
        if Thread.isMainThread {
            var next = shared.state
            var live = next.live ?? LantasLive()
            live.control = enabled
            next.live = live
            shared.state = next
        }
    }

    /// Switches Lantas Live to a synced provider/model route and records it in
    /// the live config so the next turn uses it.
    static func selectLiveModel(_ route: LantasRoute) {
        let url = liveFolder.appendingPathComponent("config.json")
        var object: [String: Any] = [:]
        if let data = try? Data(contentsOf: url),
           let existing = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            object = existing
        }
        if let provider = route.provider { object["provider"] = provider }
        if let kind = route.kind { object["kind"] = kind }
        if let baseUrl = route.baseUrl { object["baseUrl"] = baseUrl }
        object["apiKey"] = route.apiKey ?? ""
        object["model"] = route.model
        object["updatedAt"] = Date().timeIntervalSince1970 * 1000
        try? FileManager.default.createDirectory(
            at: liveFolder,
            withIntermediateDirectories: true
        )
        if let data = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted]) {
            try? data.write(to: url, options: .atomic)
        }
        // Lantas polls this small request and makes the same selection in the
        // main window, so the composer, Lantas Live and the notch all use one
        // model instead of the notch drifting away from the app.
        var request: [String: Any] = ["model": route.model, "at": Date().timeIntervalSince1970]
        if let provider = route.provider, !provider.isEmpty { request["provider"] = provider }
        writeJSON(request, to: folder.appendingPathComponent("model-request.json"))
        let apply = {
            let bridge = LantasBridge.shared
            var next = bridge.state
            var live = next.live ?? LantasLive()
            live.model = route.model
            live.provider = route.provider
            next.live = live
            bridge.state = next
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async { apply() }
        }
    }

    /// Starts Lantas Live from the notch: asks Lantas to turn computer control
    /// on and opens the bundled helper directly, so the button also works when
    /// the main Lantas window is closed. Returns true when the helper was found.
    @discardableResult
    static func startLantasLive() -> Bool {
        requestComputerControl(true)
        let helper = Bundle.main.bundleURL
            .deletingLastPathComponent()
            .appendingPathComponent("LantasLive.app")
        guard FileManager.default.fileExists(atPath: helper.path) else { return false }
        NSWorkspace.shared.openApplication(at: helper, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
        applyLive { live in
            live.control = true
        }
        return true
    }

    /// Writes a small heartbeat so Lantas Live knows the notch helper is
    /// running even when the app list does not match it by name or bundle id.
    private func writeHeartbeat() {
        let now = Date()
        guard now.timeIntervalSince(lastHeartbeat) >= 1.5 else { return }
        lastHeartbeat = now
        let dir = LantasBridge.folder
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? Data("\(now.timeIntervalSince1970)".utf8).write(
            to: dir.appendingPathComponent("helper.ping"),
            options: .atomic
        )
    }

    /// Opens or closes the notch when Lantas writes `open.request` or
    /// `close.request`.
    private func handleOpenRequest() {
        let openURL = LantasBridge.folder.appendingPathComponent("open.request")
        if let data = try? Data(contentsOf: openURL),
           (try? JSONSerialization.jsonObject(with: data)) is [String: Any] {
            try? FileManager.default.removeItem(at: openURL)
            let apply = {
                self.openLiveTick += 1
                NotificationCenter.default.post(name: .lantasNotchOpenRequested, object: nil)
            }
            if Thread.isMainThread {
                apply()
            } else {
                DispatchQueue.main.async(execute: apply)
            }
        }
        let closeURL = LantasBridge.folder.appendingPathComponent("close.request")
        if FileManager.default.fileExists(atPath: closeURL.path) {
            try? FileManager.default.removeItem(at: closeURL)
            let applyClose = {
                NotificationCenter.default.post(name: .lantasNotchCloseRequested, object: nil)
            }
            if Thread.isMainThread {
                applyClose()
            } else {
                DispatchQueue.main.async(execute: applyClose)
            }
        }
    }

    /// Decodes chat.json only when it changed. The notch keeps its optimistic
    /// echo of the sent message until the main app writes the new snapshot.
    private func loadChat() {
        guard LantasBridge.changed(chatFileURL, key: "chat", stamps: &stamps) else { return }
        let text = (try? String(contentsOf: chatFileURL, encoding: .utf8)) ?? ""
        guard text != lastChatText else { return }
        guard !text.isEmpty, let data = text.data(using: .utf8) else {
            lastChatText = text
            return
        }
        guard let decoded = try? JSONDecoder().decode(LantasChatState.self, from: data) else { return }
        lastChatText = text
        if Thread.isMainThread {
            self.chat = decoded
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.chat = decoded
            }
        }
    }

    /// Reads the Composio approval bubble file when it changes. An answered
    /// bubble stays hidden until the main app removes the file.
    private func loadApproval() {
        let url = LantasBridge.folder.appendingPathComponent("approval.json")
        guard LantasBridge.changed(url, key: "approval", stamps: &stamps) else { return }
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        if text != lastApprovalText {
            lastApprovalText = text
            if text.isEmpty {
                if approval != nil {
                    approval = nil
                }
                return
            }
            guard let data = text.data(using: .utf8),
                  let decoded = try? JSONDecoder().decode(LantasApproval.self, from: data) else { return }
            if decoded.id == answeredApprovalId { return }
            if approval?.id != decoded.id {
                let apply = {
                    self.approval = decoded
                }
                if Thread.isMainThread {
                    apply()
                } else {
                    DispatchQueue.main.async(execute: apply)
                }
                LantasBridge.log("approval shown id=\(decoded.id) app=\(decoded.app ?? "")")
            }
        } else if text.isEmpty, approval != nil {
            approval = nil
        }
    }

    func load() {
        handleOpenRequest()
        writeHeartbeat()
        loadChat()
        loadApproval()
        let bridgeChanged = LantasBridge.changed(fileURL, key: "bridge", stamps: &stamps)
        let liveChanged = LantasBridge.changed(liveFileURL, key: "live", stamps: &stamps)
        guard bridgeChanged || liveChanged else { return }
        let bridgeText = (try? String(contentsOf: fileURL, encoding: .utf8)) ?? ""
        let liveText = (try? String(contentsOf: liveFileURL, encoding: .utf8)) ?? ""
        guard !bridgeText.isEmpty || !liveText.isEmpty else { return }
        var decoded = LantasBridgeState(characters: true, avatar: nil, agents: [], live: nil)
        if let data = bridgeText.data(using: .utf8),
           let bridgeState = try? JSONDecoder().decode(LantasBridgeState.self, from: data) {
            decoded = bridgeState
        }
        if let data = liveText.data(using: .utf8),
           let liveState = try? JSONDecoder().decode(LantasLive.self, from: data) {
            if var live = decoded.live {
                // The app's bridge.json owns the selected model, provider,
                // routes and control switch. live.json is the helper's
                // liveness report (phase, status, awake) and only fills gaps.
                let fresh = liveState.updatedAt.map { Date().timeIntervalSince1970 - $0 < 12 } ?? false
                if let control = liveState.control, fresh {
                    live.control = control
                } else if live.control == nil {
                    live.control = liveState.control
                }
                live.phase = liveState.phase ?? live.phase
                live.status = liveState.status ?? live.status
                live.awake = liveState.awake ?? live.awake
                live.transcript = liveState.transcript
                live.partial = liveState.partial
                live.activityAt = liveState.activityAt
                live.reply = liveState.reply
                live.spoken = liveState.spoken
                live.streaming = liveState.streaming
                live.confirmSummary = liveState.confirmSummary
                live.confirmReason = liveState.confirmReason
                live.confirmPreview = liveState.confirmPreview
                live.error = liveState.error
                live.watcher = liveState.watcher
                live.pointing = liveState.pointing
                live.paused = liveState.paused
                live.steps = liveState.steps
                live.updatedAt = liveState.updatedAt
                if (live.engine ?? "").isEmpty { live.engine = liveState.engine }
                if (live.wakeWord ?? "").isEmpty { live.wakeWord = liveState.wakeWord }
                if (live.model ?? "").isEmpty { live.model = liveState.model }
                if (live.provider ?? "").isEmpty { live.provider = liveState.provider }
                decoded.live = live
            } else {
                decoded.live = liveState
            }
        }
        if Thread.isMainThread {
            self.state = decoded
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.state = decoded
            }
        }
    }
}

// MARK: - Hide the notch in chosen apps, reveal at the top edge

/// The hide-in-apps rule Lantas writes to `~/.lantas/notch/conceal.json`.
/// The helper is sandboxed and only its own `~/Library/Containers` prefs are
/// reliable, so the rule also travels in this file, next to bridge.json and
/// the reveal request, which the helper can always read.
private struct LantasConcealRule: Codable {
    let hideForApps: Bool?
    let hideForAllApps: Bool?
    let hiddenApps: [String]?
}

/// Where the notch content is drawn, in screen coordinates. ContentView
/// reports the view that draws it, and this reads the rect from the live
/// window, so it always follows the current size (including the open and
/// close animation). The notch window lets clicks pass through everywhere
/// outside this rect: it is a big transparent panel, and only the drawn
/// notch should ever take a click or the keyboard.
final class LantasNotchHit {
    static let shared = LantasNotchHit()
    /// The view that draws the notch content. Main thread only.
    weak var view: NSView?
    /// The visible notch content on screen, or zero when there is none.
    var rect: NSRect {
        guard let view, let window = view.window,
              view.bounds.width > 1, view.bounds.height > 1 else { return .zero }
        return window.convertToScreen(view.convert(view.bounds, to: nil))
    }
    private init() {}
}

/// Decides when the notch is out of the way. When the user lists apps in
/// Lantas Settings → Notch, the notch goes up while one of them is in front
/// and comes back only for a finished turn, a waiting approval, a pointer at
/// the top edge, or an explicit request. On every other app it stays on
/// screen and works exactly like the default notch.
final class LantasConceal: ObservableObject {
    static let shared = LantasConceal()

    /// True while the notch is hidden for the app in front.
    @Published private(set) var concealed = false
    /// True while the pointer holds a hidden notch at the top edge.
    @Published private(set) var revealedAtTop = false

    private var timer: Timer?
    /// Fast pointer tick (25 Hz). The event monitors are the instant path;
    /// this tick backs them up so a fast move, a window warp or a swallowed
    /// event never leaves the notch unclickable or stuck open.
    private var pointerTimer: Timer?
    private var observers: [NSObjectProtocol] = []
    private var mouseMonitors: [Any] = []
    /// True while the pointer is over the drawn notch. Only then does the
    /// notch window take mouse events.
    private var pointerOnNotch = false

    /// True while the pointer is on the drawn notch and the notch is not
    /// hidden. Read by the hover grace timer so a hover exit that only came
    /// from a hit-test flip never closes the notch under the pointer.
    var pointerIsOnNotch: Bool { pointerOnNotch && !concealed }
    /// After a switch to a listed app the pointer may already sit at the top
    /// edge; the notch still goes up first and the edge must be hit again.
    private var edgeBlocked = false
    /// Windows this class parked above the top edge, so showing restores only those.
    private let hiddenWindows = NSHashTable<NSWindow>.weakObjects()
    private var revealStamp: Date?
    private var attentionUntil = Date.distantPast
    /// Identifies the app in front, so a switch resets any top-edge reveal.
    private var frontKey = ""
    /// True only while the pointer holds the notch revealed at the top edge
    /// (or inside the notch area after that reveal).
    private var topRevealEngaged = false
    /// While this is in the future an explicit request (the notch shortcut,
    /// Show Notch, a Lantas voice command) keeps the notch visible even
    /// though the front app is hidden.
    private var revealUntil = Date.distantPast
    /// When the current explicit reveal started.
    private var revealStartedAt = Date.distantPast
    /// True once the pointer has come to the notch during the current
    /// explicit reveal. When it leaves again the reveal ends at once.
    private var revealTouched = false
    /// The app that was in front when the current reveal was asked for. A
    /// switch to another app ends that reveal at once, so the notch hides for
    /// a listed app instead of sitting on screen for the rest of the timer.
    private var revealAppKey = ""
    /// The timestamp of the last `reveal.request` handled, so one request
    /// reveals once.
    private var lastRevealAt: Double = 0
    /// Where a window is currently sliding to, so repeated polls never restart
    /// the same slide and make it stutter or crawl.
    private let slideTargets = NSMapTable<NSWindow, NSValue>.weakToStrongObjects()
    /// The conceal rule read from `conceal.json` and the file time it came from.
    private var rule: LantasConcealRule?
    private var ruleStamp: Date?

    private init() {}

    /// Brings the notch back right away, even while it is hidden for the app
    /// in front. Lantas calls this when the user asks for the notch.
    func revealForAWhile(_ seconds: TimeInterval = 12) {
        let apply = { [weak self] in
            guard let self else { return }
            self.beginReveal(now: Date(), seconds: seconds)
            self.poll()
        }
        if Thread.isMainThread {
            apply()
        } else {
            DispatchQueue.main.async(execute: apply)
        }
    }

    /// Starts a timed reveal. `revealTouched` starts true when the pointer is
    /// already at the notch, so a pointer that sits there and then leaves ends
    /// the reveal at once instead of holding the notch down for the timer.
    private func beginReveal(now: Date, seconds: TimeInterval) {
        revealUntil = now.addingTimeInterval(seconds)
        revealStartedAt = now
        revealTouched = pointerInRevealZone()
        revealAppKey = appKey(NSWorkspace.shared.frontmostApplication)
    }

    /// Reads `~/.lantas/notch/reveal.request` written by Lantas when the user
    /// asks to see the notch (shortcut, Open the notch button, voice).
    private func readRevealRequest(_ now: Date) {
        let url = LantasBridge.folder.appendingPathComponent("reveal.request")
        guard let stamp = LantasBridge.modified(url), stamp != revealStamp else { return }
        revealStamp = stamp
        guard let data = try? Data(contentsOf: url),
              let object = try? JSONSerialization.jsonObject(with: data),
              let value = object as? [String: Any] else { return }
        let at = (value["at"] as? NSNumber)?.doubleValue ?? 0
        if at <= 0 || at <= lastRevealAt { return }
        lastRevealAt = at
        // Ignore an old request left over from a previous launch.
        let fresh = now.timeIntervalSince1970 - at / 1000 < 20
        LantasBridge.log("reveal.request at=\(at) fresh=\(fresh)")
        if fresh {
            beginReveal(now: now, seconds: 12)
        }
    }

    func start() {
        guard timer == nil else { return }
        // An app switch must apply the rule at once. The slower poll stays as a
        // safety net for spaces, full-screen changes and new windows.
        let center = NSWorkspace.shared.notificationCenter
        // An app switch uses the app named in the notification, so the hide
        // rule applies in the same run loop turn instead of waiting for
        // `frontmostApplication` to catch up or for the half-second tick.
        observers.append(
            center.addObserver(
                forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
            ) { [weak self] note in
                let activated = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.poll(activated: activated)
                    // Workspace can finish updating the front app a beat later;
                    // one cheap follow-up catches that.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
                        self?.poll()
                    }
                }
            }
        )
        for name in [
            NSWorkspace.didLaunchApplicationNotification,
            NSWorkspace.didTerminateApplicationNotification,
            NSWorkspace.activeSpaceDidChangeNotification,
        ] {
            observers.append(
                center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    Task { @MainActor [weak self] in
                        self?.poll()
                    }
                }
            )
        }
        // Typing in the notch makes the helper the active app; clicking back
        // into another app ends that. React at once instead of waiting a tick.
        let appCenter = NotificationCenter.default
        for name in [
            NSApplication.didBecomeActiveNotification,
            NSApplication.didResignActiveNotification,
        ] {
            observers.append(
                appCenter.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    Task { @MainActor [weak self] in
                        self?.poll()
                    }
                }
            )
        }
        // Follow the pointer so the notch window only takes mouse events
        // while the pointer is over the drawn notch. Both monitors are
        // needed: the local one while the pointer is on the notch, the global
        // one while it is anywhere else (clicks go to the app below there).
        let pointerEvents: NSEvent.EventTypeMask = [
            .mouseMoved, .leftMouseDown, .leftMouseDragged, .rightMouseDown, .otherMouseDown,
        ]
        if let local = NSEvent.addLocalMonitorForEvents(matching: pointerEvents, handler: { [weak self] event in
            self?.pointerMoved()
            return event
        }) {
            mouseMonitors.append(local)
        }
        if let global = NSEvent.addGlobalMonitorForEvents(matching: pointerEvents, handler: { [weak self] _ in
            self?.pointerMoved()
        }) {
            mouseMonitors.append(global)
        }
        poll()
        // App switches and helper focus changes arrive as notifications above.
        // This tick is the safety net and the file check. A quarter of a second
        // makes the notch hide as soon as the pointer leaves a hidden notch,
        // while the work per tick stays tiny (two stat calls and one mouse
        // position read).
        let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.poll()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        // Pointer hit testing runs on its own faster tick. It only reads the
        // mouse position and one rect, so it stays cheap.
        let pointer = Timer(timeInterval: 0.04, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateHitTesting()
            }
        }
        RunLoop.main.add(pointer, forMode: .common)
        self.pointerTimer = pointer
    }

    /// Reads the hide rule from `~/.lantas/notch/conceal.json` when it changed.
    private func readRule() {
        let url = LantasBridge.folder.appendingPathComponent("conceal.json")
        guard let stamp = LantasBridge.modified(url), stamp != ruleStamp else { return }
        ruleStamp = stamp
        guard let data = try? Data(contentsOf: url),
              let next = try? JSONDecoder().decode(LantasConcealRule.self, from: data) else {
            rule = nil
            return
        }
        rule = next
    }

    /// True when the notch hides for every app and shows only at the top edge.
    private func hideForEveryApp() -> Bool {
        rule?.hideForAllApps ?? Defaults[.lantasHideForAllApps]
    }

    /// The apps the user chose, from the rule file or the defaults Lantas writes.
    private func hiddenApps() -> [String] {
        if let rule {
            guard (rule.hideForApps ?? false) || (rule.hideForAllApps ?? false) else { return [] }
            return (rule.hiddenApps ?? []).map(normalized).filter { !$0.isEmpty }
        }
        guard Defaults[.lantasHideForApps] || Defaults[.lantasHideForAllApps] else { return [] }
        let raw = Defaults[.lantasHiddenApps]
        guard let data = raw.data(using: .utf8),
              let list = try? JSONDecoder().decode([String].self, from: data) else {
            return []
        }
        return list.map(normalized).filter { !$0.isEmpty }
    }

    private func normalized(_ name: String) -> String {
        var value = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if value.hasSuffix("/") { value = String(value.dropLast()) }
        if value.hasSuffix(".app") { value = String(value.dropLast(4)) }
        // A full path like /Applications/Google Chrome.app becomes the name.
        if let slash = value.lastIndex(of: "/") {
            value = String(value[value.index(after: slash)...])
        }
        return value
    }

    private func matches(_ front: NSRunningApplication, _ wanted: String) -> Bool {
        let squash: (String) -> String = { $0.replacingOccurrences(of: " ", with: "") }
        let same: (String) -> Bool = { value in
            !value.isEmpty && (value == wanted || squash(value) == squash(wanted))
        }
        if let raw = front.bundleIdentifier, same(normalized(raw)) { return true }
        if same(normalized(front.localizedName ?? "")) { return true }
        if let url = front.bundleURL, same(normalized(url.lastPathComponent)) { return true }
        if let url = front.executableURL, same(normalized(url.lastPathComponent)) { return true }
        return false
    }

    private func notchWindows() -> [NSWindow] {
        NSApp.windows.filter {
            $0 is BoringNotchSkyLightWindow || $0 is BoringNotchWindow
        }
    }

    /// The screen the notch lives on, also while the helper has no key window.
    private func notchScreen() -> NSScreen? {
        notchWindows().first?.screen ?? NSScreen.main ?? LantasScreen.primary()
    }

    /// True only while a Composio approval waits for an answer or a fresh
    /// "Done" shows. Work in progress (streaming, voice) never pulls the notch
    /// back in an app the user chose to hide it in: only the finished turn
    /// does. A stale chat snapshot (Lantas quit mid-turn) must not keep the
    /// notch pinned open in a hidden app either.
    private func bridgeAttention(_ now: Date = Date()) -> Bool {
        let bridge = LantasBridge.shared
        if bridge.approval != nil { return true }
        let chat = bridge.chat
        if let at = chat.done?.at, at > 0,
           now.timeIntervalSince1970 * 1000 - at < 6000 {
            return true
        }
        return false
    }

    /// True only when the pointer has reached the very top edge of the
    /// screen, centered on the notch. Normal hover over the notch area does
    /// not bring a swallowed notch back: the pointer has to travel all the
    /// way up.
    private func edgeHit() -> Bool {
        let point = NSEvent.mouseLocation
        let screens: [NSScreen]
        if Defaults[.showOnAllDisplays] {
            screens = NSScreen.screens
        } else if let screen = notchScreen() {
            screens = [screen]
        } else {
            screens = []
        }
        for screen in screens {
            let frame = screen.frame
            if abs(point.x - frame.midX) <= 260
                && point.y >= frame.maxY - 6
                && point.y <= frame.maxY + 4 {
                return true
            }
        }
        return false
    }

    /// The top-centre area where the notch lives. After a top-edge reveal the
    /// notch stays visible while the pointer is inside this area (the open
    /// notch and its approval card included), and is swallowed as soon as the
    /// pointer leaves it.
    private func pointerInRevealZone() -> Bool {
        let point = NSEvent.mouseLocation
        let screens: [NSScreen]
        if Defaults[.showOnAllDisplays] {
            screens = NSScreen.screens
        } else if let screen = notchScreen() {
            screens = [screen]
        } else {
            screens = []
        }
        let tallest = notchWindows().map { $0.frame.height }.max() ?? 0
        let depth = max(240, tallest + 24)
        return screens.contains { screen in
            let frame = screen.frame
            return abs(point.x - frame.midX) <= 340 && point.y >= frame.maxY - depth
        }
    }

    private func appKey(_ app: NSRunningApplication?) -> String {
        guard let app else { return "" }
        return "\(app.processIdentifier)|\(app.bundleIdentifier ?? "")|\(app.localizedName ?? "")"
    }

    /// The screen frame each parked window belongs to. AppKit stops
    /// reporting a window's screen while the window sits above the top edge,
    /// so the frame is saved when the window goes up.
    private let hiddenFrames = NSMapTable<NSWindow, NSValue>.weakToStrongObjects()

    private func screenFrame(for window: NSWindow) -> NSRect? {
        if let value = hiddenFrames.object(forKey: window) { return value.rectValue }
        return (window.screen ?? notchScreen())?.frame
    }

    /// The top edge of the display a notch window belongs to, also while the
    /// window is swallowed above it. A resize uses this to keep a hidden
    /// window above its own screen instead of jumping to the main display.
    func screenTop(for window: NSWindow) -> CGFloat? {
        screenFrame(for: window)?.maxY
    }

    /// Where a window rests while the notch is on screen.
    private func restingOrigin(for window: NSWindow) -> NSPoint? {
        guard let frame = screenFrame(for: window) else { return nil }
        return NSPoint(
            x: frame.origin.x + (frame.width - window.frame.width) / 2,
            y: frame.maxY - window.frame.height
        )
    }

    /// Where a window sits fully above the top edge, swallowed by the screen.
    private func swallowedOrigin(for window: NSWindow) -> NSPoint? {
        guard let frame = screenFrame(for: window) else { return nil }
        return NSPoint(
            x: frame.origin.x + (frame.width - window.frame.width) / 2,
            y: frame.maxY
        )
    }

    /// Slides a window to a target origin once. Polls that arrive while the
    /// window is already heading there do nothing, so the slide stays smooth
    /// and fast; a slide in the other direction replaces it at once.
    private func slide(
        _ window: NSWindow,
        to target: NSPoint,
        duration: TimeInterval,
        curve: CAMediaTimingFunctionName
    ) {
        if let pending = slideTargets.object(forKey: window)?.pointValue,
           abs(pending.x - target.x) < 0.5, abs(pending.y - target.y) < 0.5 {
            return
        }
        let current = window.frame.origin
        if abs(current.x - target.x) <= 0.5, abs(current.y - target.y) <= 0.5 {
            slideTargets.removeObject(forKey: window)
            return
        }
        slideTargets.setObject(NSValue(point: target), forKey: window)
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = duration
            context.timingFunction = CAMediaTimingFunction(name: curve)
            window.animator().setFrameOrigin(target)
        }, completionHandler: { [weak self, weak window] in
            DispatchQueue.main.async {
                guard let self, let window else { return }
                if let pending = self.slideTargets.object(forKey: window)?.pointValue,
                   abs(pending.x - target.x) < 0.5, abs(pending.y - target.y) < 0.5 {
                    self.slideTargets.removeObject(forKey: window)
                }
            }
        })
    }

    /// Slides a window up behind the top edge and takes it off screen once
    /// the slide is done. It stops taking clicks and hover the moment it
    /// starts to go, so a hidden notch can never be left half visible.
    private func swallow(_ window: NSWindow, animated: Bool) {
        // A window that is still on screen knows which display it belongs to
        // (a fresh or moved window). Once above the top edge, keep the frame
        // saved the first time.
        if let frame = window.screen?.frame {
            hiddenFrames.setObject(NSValue(rect: frame), forKey: window)
        } else if hiddenFrames.object(forKey: window) == nil,
                  let frame = notchScreen()?.frame {
            hiddenFrames.setObject(NSValue(rect: frame), forKey: window)
        }
        hiddenWindows.add(window)
        window.ignoresMouseEvents = true
        guard let target = swallowedOrigin(for: window) else {
            window.orderOut(nil)
            return
        }
        let current = window.frame.origin
        let atTarget = abs(current.x - target.x) <= 0.5 && abs(current.y - target.y) <= 0.5
        guard animated, !atTarget else {
            slideTargets.removeObject(forKey: window)
            if !atTarget { window.setFrameOrigin(target) }
            if window.isVisible { window.orderOut(nil) }
            return
        }
        let pending = slideTargets.object(forKey: window)?.pointValue
        if pending == nil
            || abs(pending!.x - target.x) > 0.5
            || abs(pending!.y - target.y) > 0.5 {
            // Slow enough to read as the notch rising up behind the top edge.
            slide(window, to: target, duration: 0.28, curve: .easeIn)
        }
        // Take the window fully off screen when the slide is due to end. If a
        // newer slide took over, the next tick handles that instead.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.36) { [weak self, weak window] in
            guard let self, let window, self.concealed, window.isVisible else { return }
            if let next = self.slideTargets.object(forKey: window)?.pointValue,
               abs(next.x - target.x) > 0.5 || abs(next.y - target.y) > 0.5 {
                return
            }
            if abs(window.frame.origin.x - target.x) > 0.5 || abs(window.frame.origin.y - target.y) > 0.5 {
                window.setFrameOrigin(target)
            }
            window.orderOut(nil)
        }
    }

    /// Drops a window back down from above the top edge to its resting spot.
    private func dropDown(_ window: NSWindow) {
        guard let target = restingOrigin(for: window) else { return }
        hiddenFrames.removeObject(forKey: window)
        window.orderFrontRegardless()
        window.alphaValue = 1
        // Drop back down from the top edge, a little softer than the rise.
        slide(window, to: target, duration: 0.32, curve: .easeOut)
        // The notch can change height while it slides down (an approval card
        // or the open AI tab). Re-assert the resting spot for the window's
        // current height so a resize during the slide never leaves the notch
        // floating below the top edge.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self, weak window] in
            guard let self, let window, !self.concealed,
                  let resting = self.restingOrigin(for: window) else { return }
            let origin = window.frame.origin
            if abs(origin.x - resting.x) > 0.5 || abs(origin.y - resting.y) > 0.5 {
                self.slideTargets.removeObject(forKey: window)
                window.setFrameOrigin(resting)
            }
        }
    }

    /// Calls when a notch window is built or moved. While the notch is hidden
    /// for the app in front the window stays off screen until it drops back;
    /// otherwise it only takes mouse events under the drawn notch.
    func register(_ window: NSWindow) {
        if concealed {
            swallow(window, animated: false)
        } else {
            updateHitTesting(posts: false)
        }
    }

    /// Called after Lantas or a display change moves a notch window.
    func windowDidMove() {
        guard concealed else { return }
        for window in notchWindows() {
            swallow(window, animated: false)
        }
    }

    /// Swallows the notch up to the top edge when concealed, or drops it back
    /// down when the app in front allows it. No fade: the window itself moves.
    private func applyWindows() {
        if concealed {
            for window in notchWindows() {
                swallow(window, animated: true)
            }
            return
        }
        let hidden = hiddenWindows.allObjects
        guard !hidden.isEmpty else { return }
        hiddenWindows.removeAllObjects()
        for window in hidden {
            dropDown(window)
        }
    }

    /// Called for every mouse move and click: the notch window takes mouse
    /// events only while the pointer is over the drawn notch. Everywhere else
    /// the transparent window lets clicks and scrolls reach the app below.
    private func pointerMoved() {
        updateHitTesting(posts: true)
    }

    /// True while the pointer is over the drawn notch (never while hidden).
    private func updateHitTesting(posts: Bool = true) {
        let rect = LantasNotchHit.shared.rect
        // While the notch is visible an empty rect only means the view is
        // between layouts (opening, closing, resizing a tab). Keep the last
        // state instead of flipping the window to click-through and
        // dropping hover in the middle of the animation.
        if !concealed && rect.isEmpty { return }
        // A small margin around the drawn notch so the edge of a click on
        // the pill or a rounded corner still lands on the notch.
        let target = rect.insetBy(dx: -4, dy: -4)
        let onNotch = !concealed && !rect.isEmpty && target.contains(NSEvent.mouseLocation)
        let windows = notchWindows()
        if concealed {
            for window in windows where !window.ignoresMouseEvents {
                window.ignoresMouseEvents = true
            }
        } else {
            for window in windows where window.ignoresMouseEvents == onNotch {
                window.ignoresMouseEvents = !onNotch
            }
        }
        if onNotch == pointerOnNotch { return }
        pointerOnNotch = onNotch
        guard posts else { return }
        NotificationCenter.default.post(
            name: onNotch ? .lantasPointerOnNotch : .lantasPointerOffNotch, object: nil
        )
    }

    private func poll(activated: NSRunningApplication? = nil) {
        let now = Date()
        readRule()
        readRevealRequest(now)

        let wanted = hiddenApps()
        let front = activated ?? NSWorkspace.shared.frontmostApplication
        // While Lantas Notch itself has focus (the user types in the notch AI
        // bar) the notch belongs to the user and never counts as hidden.
        let helperActive = front?.bundleIdentifier == Bundle.main.bundleIdentifier || NSApp.isActive
        let listed: Bool
        if helperActive {
            listed = false
        } else if hideForEveryApp() {
            listed = true
        } else if let front, !wanted.isEmpty {
            listed = wanted.contains { matches(front, $0) }
        } else {
            listed = false
        }

        // A waiting approval or a fresh "Done" is the only state that brings
        // a hidden notch down. Work in progress never does.
        if bridgeAttention(now) {
            attentionUntil = now.addingTimeInterval(0.8)
        }
        let attentionOn = now < attentionUntil
        let approvalOn = LantasBridge.shared.approval != nil
        let attention = attentionOn || approvalOn

        let identity = appKey(front)
        let switched = identity != frontKey
        if switched {
            frontKey = identity
            // A reveal belongs to the app it was asked in. Coming back to a
            // listed app ends it at once, so the notch goes up right away
            // instead of sitting on screen for the rest of the timer.
            if now < revealUntil && identity != revealAppKey {
                revealUntil = Date.distantPast
                revealAppKey = ""
                revealTouched = false
            }
        }

        let inZone = pointerInRevealZone()
        let edge = listed && edgeHit()

        // Top-edge reveal: in a listed app the pointer has to reach the very
        // top edge of the screen. The notch stays while the pointer is in the
        // notch area and goes up again as soon as the pointer leaves it.
        if switched {
            // Switching to a listed app sends the notch up at once, even if
            // the pointer already sits at the top edge; the edge has to be
            // reached again to bring it back.
            topRevealEngaged = false
            edgeBlocked = edge
        }
        if !listed {
            topRevealEngaged = false
            edgeBlocked = false
        } else if edge {
            if !edgeBlocked { topRevealEngaged = true }
        } else {
            edgeBlocked = false
            if topRevealEngaged && !inZone { topRevealEngaged = false }
        }
        if revealedAtTop != topRevealEngaged {
            revealedAtTop = topRevealEngaged
        }

        // An explicit reveal (shortcut, Show Notch) holds the notch down only
        // while the pointer is at the notch or for a short moment before the
        // pointer gets there. Once the pointer comes to the notch and leaves,
        // the notch goes back up even with time left on the timer.
        if now < revealUntil {
            if inZone {
                revealTouched = true
            } else if revealTouched || now.timeIntervalSince(revealStartedAt) > 4 {
                revealUntil = Date.distantPast
                revealTouched = false
            }
        }
        let forcedReveal = now < revealUntil

        // The notch goes up only for a listed app, when nothing asks for it:
        // no approval, no fresh Done, no top-edge reveal, no reveal request.
        // Every other app gets the default notch.
        let hidden = listed && !attention && !forcedReveal && !topRevealEngaged
        if concealed != hidden {
            concealed = hidden
            LantasBridge.log(
                "concealed=\(hidden) listed=\(listed) front=\(front?.localizedName ?? "-") helperActive=\(helperActive) hideAll=\(hideForEveryApp()) apps=\(wanted.joined(separator: ",")) forced=\(forcedReveal) attention=\(attention) top=\(topRevealEngaged)"
            )
        }
        applyWindows()
        updateHitTesting()
    }
}
