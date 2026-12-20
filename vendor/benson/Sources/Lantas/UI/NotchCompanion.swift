import AppKit

/// The notch helper (Lantas Notch / theboringteam.boringnotch) is a separate
/// app that owns the notch surface. When it is running, Lantas Live must not
/// draw a second bar along the top of the screen: computer control, commands
/// and status stay inside the collapsed notch instead.
enum NotchCompanion {
    static var isNotchHelperRunning: Bool {
        NSWorkspace.shared.runningApplications.contains { app in
            let id = (app.bundleIdentifier ?? "").lowercased()
            let name = (app.localizedName ?? "").lowercased()
            return id == "theboringteam.boringnotch" || name == "lantas notch"
        }
    }
}
