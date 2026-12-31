import AppKit

/// The notch helper (Lantas Notch / theboringteam.boringnotch) is a separate
/// app that owns the notch surface. When it is running, Lantas Live must not
/// draw a second bar along the top of the screen: computer control, commands
/// and status stay inside the collapsed notch instead.
enum NotchCompanion {
    /// Folder the notch helper and Lantas Live share.
    static var notchFolder: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
    }

    /// True when the notch helper is running. The helper writes a small
    /// heartbeat file every half second, so this stays true even when the
    /// running app cannot be matched by bundle id or name.
    static var isNotchHelperRunning: Bool {
        if NSWorkspace.shared.runningApplications.contains(where: { app in
            let id = (app.bundleIdentifier ?? "").lowercased()
            let name = (app.localizedName ?? "").lowercased()
            return id == "theboringteam.boringnotch" || name == "lantas notch"
        }) {
            return true
        }
        let ping = notchFolder.appendingPathComponent("helper.ping")
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: ping.path),
              let modified = attributes[.modificationDate] as? Date else {
            return false
        }
        return Date().timeIntervalSince(modified) < 10
    }

    /// Asks the notch helper to open the notch on a section ("live").
    /// The helper reads and removes `~/.lantas/notch/open.request` every half
    /// second. Used by hotkeys and by Lantas Live when the top bar is retired.
    static func openNotch(section: String = "live") {
        let directory = notchFolder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let payload: [String: Any] = [
            "section": section,
            "at": Date().timeIntervalSince1970,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(
                to: directory.appendingPathComponent("open.request"),
                options: .atomic
            )
        }
    }

    /// Asks the notch helper to collapse the notch again. The helper reads and
    /// removes `~/.lantas/notch/close.request` every half second. Used after a
    /// Control+Space voice command finishes.
    static func closeNotch() {
        let directory = notchFolder
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let payload: [String: Any] = ["at": Date().timeIntervalSince1970]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(
                to: directory.appendingPathComponent("close.request"),
                options: .atomic
            )
        }
    }
}

/// One Control+Space voice turn, shared between the event callbacks and the
/// live request watcher. The notch only collapses when the shortcut opened it,
/// so a notch the user opened by hand is never closed under them.
@MainActor
final class VoiceNotchSession {
    static let shared = VoiceNotchSession()

    var notchOwnedByShortcut = false
    /// True once this turn actually reached listening/thinking/acting.
    var sawBusy = false
    var lastBusyAt: Date?
    private var pointerContext: String?
    private var pointerCapturedAt: Date?

    /// Remembers where the pointer was when the shortcut was released, so the
    /// command Lantas receives can say what the user was pointing at.
    func capturePointer() {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }) ?? NSScreen.main
        guard let frame = screen?.frame else { return }
        let px = Int(mouse.x - frame.minX)
        let py = Int(frame.maxY - mouse.y)
        pointerContext = "[The user is pointing at pixel (\(px), \(py)) of the \(Int(frame.width))x\(Int(frame.height)) screen. Look there first.]"
        pointerCapturedAt = Date()
    }

    func takePointerContext() -> String {
        // Speech recognition commits within a second or two of release. A
        // later command (a wake-word turn, say) must not inherit an old spot.
        guard let context = pointerContext,
              let at = pointerCapturedAt,
              Date().timeIntervalSince(at) < 6 else {
            clearPointer()
            return ""
        }
        clearPointer()
        return context
    }

    func clearPointer() {
        pointerContext = nil
        pointerCapturedAt = nil
    }

    /// True while Lantas is listening, thinking, acting, asking for approval or
    /// streaming a reply. At `.sleeping` with nothing pending it is false.
    func isBusy(_ state: AppState) -> Bool {
        if state.phase != .sleeping { return true }
        if state.isReplyStreaming { return true }
        if state.pendingConfirmation != nil { return true }
        return false
    }
}
