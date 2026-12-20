import AppKit
import Foundation

/// A local command from Lantas → Lantas Live settings that matched what the
/// user said. These run before the model, so they cost zero tokens.
struct LiveCommandMatch: Equatable, Sendable {
    let phrase: String
    let action: String
    let target: String
}

/// Matches and runs the custom "when I say X, do Y" commands created in the
/// Lantas app and synced through `~/.lantas/live/config.json`.
@MainActor
enum LiveCommandRouter {
    /// Lowercase, strip punctuation and collapse whitespace so "Open App!"
    /// matches the phrase "open app".
    nonisolated static func normalize(_ raw: String) -> String {
        let lower = raw.lowercased()
        let allowed = CharacterSet.alphanumerics.union(.whitespaces)
        let cleaned = String(lower.unicodeScalars.map { scalar -> Character in
            allowed.contains(scalar) ? Character(String(scalar)) : Character(" ")
        })
        return cleaned.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// Removes the wake word at the front and a trailing "please", so typed,
    /// spoken and wake-word-prefixed commands all match.
    nonisolated static func candidatePhrases(_ raw: String, wakeWord: String) -> [String] {
        let base = normalize(raw)
        guard !base.isEmpty else { return [] }
        var out = [base]
        let wake = normalize(wakeWord)
        if !wake.isEmpty, base.hasPrefix(wake + " ") {
            let rest = String(base.dropFirst(wake.count + 1)).trimmingCharacters(in: .whitespaces)
            if !rest.isEmpty { out.append(rest) }
        }
        for value in Array(out) {
            if value.hasSuffix(" please") {
                let trimmed = String(value.dropLast(" please".count)).trimmingCharacters(in: .whitespaces)
                if !trimmed.isEmpty { out.append(trimmed) }
            }
        }
        return out
    }

    /// Finds the first synced command whose phrase matches `raw`. Nil when no
    /// custom command matches, so normal fast paths and the model still run.
    static func match(_ raw: String, config: LiveSyncConfig? = LiveSyncConfig.loadAny()) -> LiveCommandMatch? {
        guard let config else { return nil }
        let candidates = Set(candidatePhrases(raw, wakeWord: config.trimmedWakeWord))
        guard !candidates.isEmpty else { return nil }
        for spec in config.localCommands {
            let phrase = normalize(spec.phrase)
            guard !phrase.isEmpty, candidates.contains(phrase) else { continue }
            let action = spec.action.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let target = spec.target.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !target.isEmpty else { continue }
            return LiveCommandMatch(phrase: spec.phrase, action: action, target: target)
        }
        return nil
    }

    /// Runs a matched command locally. Returns a short confirmation to show in
    /// the reply card, or nil when the action failed so the caller can fall
    /// through to the normal fast path or the model.
    static func execute(_ command: LiveCommandMatch) async -> String? {
        let target = command.target.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty else { return nil }
        switch command.action {
        case "open_app":
            let privacyOn = AppState.shared.enablePrivacyShield
            let excluded = privacyOn ? AppState.shared.excludedAppNameSet() : Set<String>()
            let result = await SystemToolsEngine.shared.openApp(
                target,
                excludedAppNames: excluded,
                privacyShieldEnabled: privacyOn
            )
            guard result.ok else { return nil }
            return "Opened \(target)"
        case "open_url":
            let result = await SystemToolsEngine.shared.openURL(
                target,
                allowTabReuse: false,
                activateBrowser: true,
                cdpPort: nil
            )
            guard result.ok else { return nil }
            return "Opened \(target)"
        case "shortcut":
            // Shortcut names are passed as one argument; newlines and leading
            // dashes would turn into extra flags or break the command.
            guard !target.contains("\n"), !target.contains("\r"), !target.hasPrefix("-") else {
                return nil
            }
            let ok = await runShortcut(named: target)
            guard ok else { return nil }
            return "Ran shortcut \(target)"
        default:
            return nil
        }
    }

    private nonisolated static func runShortcut(named name: String) async -> Bool {
        let binary = "/usr/bin/shortcuts"
        guard FileManager.default.isExecutableFile(atPath: binary) else { return false }
        return await Task.detached(priority: .userInitiated) {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: binary)
            process.arguments = ["run", name]
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            do {
                try process.run()
                process.waitUntilExit()
                return process.terminationStatus == 0
            } catch {
                return false
            }
        }.value
    }
}
