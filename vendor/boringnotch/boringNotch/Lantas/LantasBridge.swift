//
//  LantasBridge.swift
//  Reads the live agent snapshot Lantas writes for the notch helper
//  (~/.lantas/notch/bridge.json). The file holds the agents (steps, changed
//  files and diffs), the chosen Lantas avatar and the Characters switch.
//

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
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
            .appendingPathComponent("bridge.json")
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
