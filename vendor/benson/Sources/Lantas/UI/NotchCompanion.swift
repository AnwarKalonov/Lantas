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
}
