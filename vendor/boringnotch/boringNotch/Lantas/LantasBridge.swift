//
//  LantasBridge.swift
//  Reads the live agent snapshot Lantas writes for the notch helper
//  (~/.lantas/notch/bridge.json). The file holds the agents (steps, changed
//  files and diffs), the chosen Lantas avatar and the Characters switch.
//

import AppKit
import Combine
import Darwin
import Foundation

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

extension Notification.Name {
    /// Opens the Lantas notch on its Live tab.
    static let lantasNotchOpenRequested = Notification.Name("app.lantas.notch.open")
    /// Collapses the notch again after a voice command is finished.
    static let lantasNotchCloseRequested = Notification.Name("app.lantas.notch.close")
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
    /// Bumped when Lantas asks the notch to open on the Live tab.
    @Published var openLiveTick = 0

    private var lastText = ""
    private var timer: Timer?
    private var lastHeartbeat = Date.distantPast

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

    func load() {
        handleOpenRequest()
        writeHeartbeat()
        let bridgeText = (try? String(contentsOf: fileURL, encoding: .utf8)) ?? ""
        let liveText = (try? String(contentsOf: liveFileURL, encoding: .utf8)) ?? ""
        let key = bridgeText + "\u{1F}" + liveText
        guard key != lastText else { return }
        guard !bridgeText.isEmpty || !liveText.isEmpty else { return }
        lastText = key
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
