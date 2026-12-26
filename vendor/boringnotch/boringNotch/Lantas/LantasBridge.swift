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
}

/// One bubble in the notch chat thread.
struct LantasChatMessage: Codable, Identifiable, Equatable {
    let id: String
    let role: String
    var text: String
    var steps: [LantasChatStep]?
}

/// The thread Lantas writes to `~/.lantas/notch/chat.json` for the notch.
struct LantasChatState: Codable, Equatable {
    var messages: [LantasChatMessage]?
    var streaming: Bool?
    var error: String?
    var model: String?
    var provider: String?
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
    /// The chat thread typed in the notch, written by the main Lantas app.
    @Published private(set) var chat = LantasChatState()
    /// Bumped when Lantas asks the notch to open on the Live tab.
    @Published var openLiveTick = 0

    private var lastText = ""
    private var lastChatText = ""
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

    func load() {
        handleOpenRequest()
        writeHeartbeat()
        loadChat()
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

// MARK: - Hide the notch in chosen apps, reveal at the top edge, bubbles

/// One notice under the notch (`~/.lantas/notch/bubble.json`), written by
/// Lantas for approvals, questions and finished turns.
struct LantasBubble: Codable, Equatable, Identifiable {
    let title: String
    let body: String
    let at: Double

    var id: Double { at }
}

/// Decides when the notch is out of the way. When the user lists apps in
/// Lantas Settings → Notch, the notch is invisible while one of them is in
/// front and the window ignores the pointer. Moving the pointer to the top
/// edge of the screen brings it back. A notice, or a Lantas Live confirmation
/// or error, makes the notch (or a bubble under it) visible right away.
final class LantasConceal: ObservableObject {
    static let shared = LantasConceal()

    /// True while the notch is hidden for the app in front.
    @Published private(set) var concealed = false
    /// True after the pointer reached the top edge while hidden.
    @Published private(set) var revealedAtTop = false
    /// The notice shown under the closed notch, if any.
    @Published private(set) var bubble: LantasBubble?

    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []
    /// Windows this class set to alpha 0, so showing restores only those.
    private let hiddenWindows = NSHashTable<NSWindow>.weakObjects()
    /// The conceal state the windows were last animated to.
    private var appliedConcealed: Bool? = nil
    /// Bumped on every state change so a delayed cleanup from an older fold
    /// never hides a notch that is already coming back.
    private var concealToken: UInt64 = 0
    private var bubbleHideAt = Date.distantPast
    private var lastBubbleAt: Double = 0
    private var attentionUntil = Date.distantPast
    /// Identifies the app in front, so a switch resets any top-edge reveal.
    private var frontKey = ""
    /// True only while the pointer holds the notch revealed at the top edge
    /// (or inside the notch area after that reveal).
    private var topRevealEngaged = false

    private init() {}

    func start() {
        guard timer == nil else { return }
        // An app switch must apply the rule at once. The short poll stays as a
        // safety net for spaces, full-screen changes and new windows, but the
        // common case is now instant and never lingers on a hidden app.
        let center = NSWorkspace.shared.notificationCenter
        for name in [
            NSWorkspace.didActivateApplicationNotification,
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
        poll()
        let timer = Timer(timeInterval: 0.08, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.poll()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    /// True when the notch hides for every app and shows only at the top edge.
    private func hideForEveryApp() -> Bool {
        Defaults[.lantasHideForAllApps]
    }

    /// The apps the user chose, from the defaults Lantas writes.
    private func hiddenApps() -> [String] {
        guard Defaults[.lantasHideForApps] || hideForEveryApp() else { return [] }
        let raw = Defaults[.lantasHiddenApps]
        guard let data = raw.data(using: .utf8),
              let list = try? JSONDecoder().decode([String].self, from: data) else {
            return []
        }
        return list.map(normalized).filter { !$0.isEmpty }
    }

    private func normalized(_ name: String) -> String {
        var value = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if value.hasSuffix(".app") { value = String(value.dropLast(4)) }
        return value
    }

    private func matches(_ front: NSRunningApplication, _ wanted: String) -> Bool {
        let squash: (String) -> String = { $0.replacingOccurrences(of: " ", with: "") }
        if let raw = front.bundleIdentifier {
            let bundle = normalized(raw)
            if !bundle.isEmpty && (bundle == wanted || squash(bundle) == squash(wanted)) {
                return true
            }
        }
        let name = normalized(front.localizedName ?? "")
        if !name.isEmpty && (name == wanted || squash(name) == squash(wanted)) {
            return true
        }
        if let url = front.bundleURL {
            let file = normalized(url.deletingPathExtension().lastPathComponent)
            if !file.isEmpty && (file == wanted || squash(file) == squash(wanted)) {
                return true
            }
        }
        return false
    }

    private func notchWindows() -> [NSWindow] {
        NSApp.windows.filter {
            $0 is BoringNotchSkyLightWindow || $0 is BoringNotchWindow
        }
    }

    /// True while a Lantas Live confirmation or error waits for the user.
    private func liveAttention() -> Bool {
        guard let live = LantasBridge.shared.state.live else { return false }
        let confirm = (live.confirmSummary ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let error = (live.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return !confirm.isEmpty || !error.isEmpty
    }

    /// True when the pointer sits on the top edge, centered on the notch.
    private func edgeHit() -> Bool {
        let point = NSEvent.mouseLocation
        let screens: [NSScreen]
        if Defaults[.showOnAllDisplays] {
            screens = NSScreen.screens
        } else if let screen = notchWindows().first?.screen ?? NSScreen.main {
            screens = [screen]
        } else {
            screens = []
        }
        for screen in screens {
            let frame = screen.frame
            if abs(point.x - frame.midX) <= 300
                && point.y >= frame.maxY - 4
                && point.y <= frame.maxY + 2 {
                return true
            }
        }
        return false
    }

    /// The top-centre area where the notch lives. After a top-edge reveal the
    /// notch stays visible while the pointer is inside this area, and hides as
    /// soon as the pointer leaves it. It is never used to keep an unrevealed
    /// notch on screen, so a pointer resting near the menu bar cannot pin it.
    private func pointerInRevealZone() -> Bool {
        let point = NSEvent.mouseLocation
        let screens: [NSScreen]
        if Defaults[.showOnAllDisplays] {
            screens = NSScreen.screens
        } else if let screen = notchWindows().first?.screen ?? NSScreen.main {
            screens = [screen]
        } else {
            screens = []
        }
        return screens.contains { screen in
            let frame = screen.frame
            return abs(point.x - frame.midX) <= 340 && point.y >= frame.maxY - 240
        }
    }

    private func appKey(_ app: NSRunningApplication?) -> String {
        guard let app else { return "" }
        return "\(app.processIdentifier)|\(app.bundleIdentifier ?? "")|\(app.localizedName ?? "")"
    }

    /// Reads a new notice written by Lantas (`~/.lantas/notch/bubble.json`).
    private func readBubble() {
        let url = LantasBridge.folder.appendingPathComponent("bubble.json")
        guard let data = try? Data(contentsOf: url),
              let next = try? JSONDecoder().decode(LantasBubble.self, from: data),
              !(next.title.isEmpty && next.body.isEmpty) else { return }
        let now = Date().timeIntervalSince1970
        guard next.at > lastBubbleAt, now - next.at < 12 else { return }
        lastBubbleAt = next.at
        bubble = next
        bubbleHideAt = Date().addingTimeInterval(6)
    }

    /// The curtain: the notch folds up into the top edge when it leaves and
    /// drops back down with a soft spring when it returns. The fold is anchored
    /// at the top centre of the window content, so it reads as the notch
    /// tucking itself into the menu bar, not a cross-fade between windows.
    /// Reduce Motion keeps a short plain fade when macOS asks for it.
    private func animateCurtain(_ windows: [NSWindow], revealing: Bool) {
        let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        for window in windows {
            guard let view = window.contentView else { continue }
            if reduceMotion {
                NSAnimationContext.runAnimationGroup { context in
                    context.duration = 0.16
                    context.timingFunction = CAMediaTimingFunction(name: .easeOut)
                    window.animator().alphaValue = revealing ? 1 : 0
                }
                continue
            }
            view.wantsLayer = true
            guard let layer = view.layer else {
                window.alphaValue = revealing ? 1 : 0
                continue
            }
            // Layers scale around their anchor point. Compute where the top
            // edge is in the layer's own coordinates (flipped views count down
            // from zero), then shift the scaled layer so that edge stays put.
            let height = max(1, view.bounds.height)
            let topY: CGFloat = view.isFlipped ? 0 : height
            let anchorY = layer.anchorPoint.y * height
            let folded: CGFloat = 0.58
            func fold(_ scale: CGFloat) -> CATransform3D {
                var t = CATransform3DScale(CATransform3DIdentity, 1, scale, 1)
                t = CATransform3DTranslate(t, 0, (topY - anchorY) * (1 - scale), 0)
                return t
            }
            layer.removeAnimation(forKey: "lantas.curtain")
            layer.removeAnimation(forKey: "lantas.curtain.fade")
            if revealing {
                window.alphaValue = 1
                let spring = CASpringAnimation(keyPath: "transform")
                spring.fromValue = NSValue(caTransform3D: fold(folded))
                spring.toValue = NSValue(caTransform3D: CATransform3DIdentity)
                spring.mass = 1
                spring.stiffness = 300
                spring.damping = 24
                spring.initialVelocity = 0
                spring.duration = spring.settlingDuration
                layer.transform = CATransform3DIdentity
                layer.add(spring, forKey: "lantas.curtain")
                let rise = CABasicAnimation(keyPath: "opacity")
                rise.fromValue = 0
                rise.toValue = 1
                rise.duration = 0.16
                rise.timingFunction = CAMediaTimingFunction(name: .easeOut)
                layer.opacity = 1
                layer.add(rise, forKey: "lantas.curtain.fade")
            } else {
                CATransaction.begin()
                CATransaction.setCompletionBlock { [weak self, weak window] in
                    guard let self = self, let window = window, self.concealed else { return }
                    self.finishConceal(window)
                }
                let duck = CABasicAnimation(keyPath: "transform")
                duck.fromValue = NSValue(caTransform3D: CATransform3DIdentity)
                duck.toValue = NSValue(caTransform3D: fold(folded))
                duck.duration = 0.24
                duck.timingFunction = CAMediaTimingFunction(name: .easeIn)
                duck.fillMode = .forwards
                duck.isRemovedOnCompletion = false
                layer.add(duck, forKey: "lantas.curtain")
                let dim = CABasicAnimation(keyPath: "opacity")
                dim.fromValue = 1
                dim.toValue = 0
                dim.beginTime = CACurrentMediaTime() + 0.06
                dim.duration = 0.18
                dim.timingFunction = CAMediaTimingFunction(name: .easeIn)
                dim.fillMode = .forwards
                dim.isRemovedOnCompletion = false
                layer.add(dim, forKey: "lantas.curtain.fade")
                CATransaction.commit()
            }
        }
    }

    /// Takes a folded window off screen and puts its layer back to rest so the
    /// next reveal starts from a clean state.
    private func finishConceal(_ window: NSWindow) {
        window.alphaValue = 0
        window.ignoresMouseEvents = true
        guard let layer = window.contentView?.layer else { return }
        layer.removeAnimation(forKey: "lantas.curtain")
        layer.removeAnimation(forKey: "lantas.curtain.fade")
        layer.transform = CATransform3DIdentity
        layer.opacity = 1
    }

    /// Folds or drops the notch with the curtain transition. The window ignores
    /// the pointer as soon as it starts to leave, and takes the pointer again
    /// as soon as it starts to return.
    private func applyWindows() {
        let windows = notchWindows()
        if appliedConcealed == concealed {
            // A new notch window can appear while hidden; keep it hidden too.
            if concealed {
                for window in windows where !hiddenWindows.contains(window) {
                    window.alphaValue = 0
                    window.ignoresMouseEvents = true
                    hiddenWindows.add(window)
                }
            }
            return
        }
        appliedConcealed = concealed
        concealToken &+= 1
        let token = concealToken
        if concealed {
            for window in windows {
                hiddenWindows.add(window)
                window.ignoresMouseEvents = true
            }
            animateCurtain(windows, revealing: false)
            // Safety net: if the system cancels the animation (display sleep,
            // a window swap), the folded window still leaves the screen.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.34) { [weak self] in
                guard let self = self, self.concealed, self.concealToken == token else { return }
                for window in self.hiddenWindows.allObjects {
                    self.finishConceal(window)
                }
            }
        } else {
            let restore = hiddenWindows.allObjects
            guard !restore.isEmpty else { return }
            for window in restore { window.ignoresMouseEvents = false }
            animateCurtain(restore, revealing: true)
            hiddenWindows.removeAllObjects()
        }
    }

    private func poll() {
        let now = Date()
        readBubble()
        if bubble != nil && now >= bubbleHideAt {
            bubble = nil
        }

        let wanted = hiddenApps()
        let front = NSWorkspace.shared.frontmostApplication
        let appFront: Bool
        if hideForEveryApp() {
            // Every app counts as hidden: the notch stays away and returns only
            // when the pointer reaches the top edge of the screen.
            appFront = true
        } else if let front, !wanted.isEmpty {
            appFront = wanted.contains { matches(front, $0) }
        } else {
            appFront = false
        }

        if liveAttention() {
            attentionUntil = now.addingTimeInterval(2.5)
        }
        let attentionOn = now < attentionUntil
        let bubbleOn = bubble != nil

        let identity = appKey(front)
        let switched = identity != frontKey
        if switched {
            frontKey = identity
        }
        let edge = appFront && edgeHit()

        if !appFront {
            // A normal app is in front: the notch behaves as it always does.
            topRevealEngaged = false
            if revealedAtTop { revealedAtTop = false }
        } else {
            // A hidden app is in front. A switch resets the reveal unless the
            // pointer is on the top edge right now, so quick window switching
            // never leaves the notch showing on a hidden app.
            if switched && !edge {
                topRevealEngaged = false
                if revealedAtTop { revealedAtTop = false }
            }
            if edge {
                topRevealEngaged = true
            } else if topRevealEngaged {
                // Stay revealed only while the pointer is inside the notch
                // area. Moving away hides it at once.
                if !pointerInRevealZone() {
                    topRevealEngaged = false
                }
            }
            if topRevealEngaged {
                if !revealedAtTop { revealedAtTop = true }
            } else if revealedAtTop {
                revealedAtTop = false
            }
        }

        // The notch hides only for a chosen app, and never while a notice or
        // a confirmation is on screen. A top-edge reveal turns hiding off
        // until the pointer leaves the notch area again.
        let hidden = appFront && !bubbleOn && !attentionOn && !topRevealEngaged
        if concealed != hidden {
            concealed = hidden
        }
        applyWindows()
    }
}
