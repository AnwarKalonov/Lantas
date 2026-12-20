//
//  LantasBridge.swift
//  Reads the live agent snapshot Lantas writes for the notch helper
//  (~/.lantas/notch/bridge.json). The file holds the agents (steps, changed
//  files and diffs), the chosen Lantas avatar and the Characters switch.
//

import AppKit
import Foundation
import Combine

struct LantasAvatar: Codable, Equatable {
    let id: String?
    let body: String?
    let ink: String?
    let shadow: String?
}

struct LantasStep: Codable, Identifiable {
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

struct LantasBridgeState: Codable {
    let characters: Bool?
    let avatar: LantasAvatar?
    let agents: [LantasAgent]?
}

final class LantasBridge: ObservableObject {
    static let shared = LantasBridge()

    /// Folder shared with Lantas for small requests (the live bridge and the
    /// settings request).
    static var folder: URL {
        FileManager.default.homeDirectoryForCurrentUser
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
    static func openLantasApp() {
        // The helper sits at Lantas.app/Contents/Resources/LantasNotch.app.
        var url = Bundle.main.bundleURL
        for _ in 0..<6 {
            url.deleteLastPathComponent()
            if url.pathExtension == "app",
               url.lastPathComponent != "LantasNotch.app",
               FileManager.default.fileExists(atPath: url.path) {
                NSWorkspace.shared.open(url)
                return
            }
        }
        if let running = NSWorkspace.shared.runningApplications.first(where: {
            $0.bundleIdentifier == "app.lantas.desktop"
        }) {
            running.activate(options: [.activateAllWindows])
            return
        }
        if let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "app.lantas.desktop") {
            NSWorkspace.shared.openApplication(at: appURL, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
        }
    }

    @Published private(set) var state = LantasBridgeState(characters: true, avatar: nil, agents: [])

    private var lastText = ""
    private var timer: Timer?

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

    func load() {
        guard let text = try? String(contentsOf: fileURL, encoding: .utf8) else { return }
        if text == lastText { return }
        lastText = text
        guard let data = text.data(using: .utf8),
              let decoded = try? JSONDecoder().decode(LantasBridgeState.self, from: data) else {
            return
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
