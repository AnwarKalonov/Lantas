//
//  CoucouTabView.swift
//  The one Lantas notch view: simple and live, like OpenClicky's notch.
//
//  No tabs, no cards and no menus. Hold Control+Option (or Control+Space), or
//  say "Hey Lantas": the notch listens, shows the steps Lantas runs with a
//  searching animation while it works, and shows the reply. At idle it stays
//  quiet with one small hint.
//
//  This file also holds the notch Clipboard tab. Lantas writes the newest
//  clips to ~/.lantas/notch/clipboard.json (inside the helper's home-relative
//  sandbox folder). A tap copies the clip back to the system clipboard.
//

import AppKit
import Combine
import SwiftUI

struct LantasClip: Codable, Identifiable, Equatable {
    let id: String
    let text: String
    /// Milliseconds since the Unix epoch.
    let at: Double
    let source: String?
}

final class LantasClipboardStore: ObservableObject {
    static let shared = LantasClipboardStore()

    @Published private(set) var items: [LantasClip] = []

    private var timer: Timer?
    private var lastText = ""
    private var stamp: Date?

    private init() {
        load()
        let timer = Timer(timeInterval: 0.6, repeats: true) { [weak self] _ in
            self?.load()
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private var fileURL: URL {
        LantasBridge.folder.appendingPathComponent("clipboard.json")
    }

    func load() {
        // Only read the file when it was rewritten. Reading it on every tick
        // kept the helper busy while the Mac was in use.
        guard let stamp = LantasBridge.modified(fileURL), stamp != self.stamp else { return }
        self.stamp = stamp
        let text = (try? String(contentsOf: fileURL, encoding: .utf8)) ?? ""
        guard text != lastText else { return }
        lastText = text
        let decoded =
            (try? JSONDecoder().decode([LantasClip].self, from: Data(text.utf8))) ?? []
        // The timer runs on the main run loop and the view creates the store
        // on the main thread, so the list can be published straight away.
        items = Array(decoded.prefix(40))
    }

    /// Puts the clip back on the system clipboard. Lantas's watcher sees the
    /// new pasteboard text and moves the clip to the top of the history.
    func copy(_ item: LantasClip) -> Bool {
        let board = NSPasteboard.general
        board.clearContents()
        return board.setString(item.text, forType: .string)
    }
}

struct LantasClipboardView: View {
    @ObservedObject private var store = LantasClipboardStore.shared
    @State private var copiedId: String?
    @State private var query = ""

    private var shown: [LantasClip] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if needle.isEmpty { return store.items }
        return store.items.filter {
            $0.text.lowercased().contains(needle)
                || ($0.source ?? "").lowercased().contains(needle)
        }
    }

    private func ago(_ milliseconds: Double) -> String {
        let raw = Date().timeIntervalSince1970 - milliseconds / 1000
        let seconds = raw.isFinite ? max(0, min(raw, 31_536_000)) : 0
        if seconds < 45 { return "just now" }
        if seconds < 3600 { return "\(Int(seconds / 60))m ago" }
        if seconds < 86400 { return "\(Int(seconds / 3600))h ago" }
        return "\(Int(seconds / 86400))d ago"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                Image(systemName: "doc.on.clipboard")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.85))
                Text("Clipboard")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.95))
                Text(store.items.count == 1 ? "1 item" : "\(store.items.count) items")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.42))
                Spacer(minLength: 6)
                HStack(spacing: 4) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.42))
                    TextField("Search", text: $query)
                        .textFieldStyle(.plain)
                        .font(.system(size: 10.5))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .frame(width: 116)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .overlay(Capsule().stroke(Color.white.opacity(0.16), lineWidth: 0.7))
            }
            if shown.isEmpty {
                VStack(spacing: 5) {
                    Image(systemName: "doc.on.clipboard")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.32))
                    Text(
                        store.items.isEmpty
                            ? "Nothing copied yet. Copy text in any app and it shows here."
                            : "No copied text matches that search."
                    )
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.46))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        ForEach(shown) { item in
                            row(item)
                        }
                    }
                    .padding(.bottom, 4)
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func row(_ item: LantasClip) -> some View {
        let copied = copiedId == item.id
        return Button {
            if store.copy(item) {
                withAnimation(.snappy(duration: 0.18)) {
                    copiedId = item.id
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                    if copiedId == item.id { copiedId = nil }
                }
            }
        } label: {
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(
                        item.text
                            .replacingOccurrences(of: "\n", with: " ")
                            .replacingOccurrences(of: "\t", with: " ")
                            .trimmingCharacters(in: .whitespacesAndNewlines)
                    )
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.9))
                    .lineLimit(1)
                    Text(ago(item.at))
                        .font(.system(size: 9.5))
                        .foregroundStyle(Color.white.opacity(0.42))
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                Text(copied ? "Copied" : "Copy")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(copied ? Color.black.opacity(0.85) : Color.white.opacity(0.75))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(
                        Capsule().fill(
                            copied ? Color.white.opacity(0.92) : Color.clear
                        )
                    )
                    .overlay(
                        Capsule().stroke(
                            copied ? Color.clear : Color.white.opacity(0.22),
                            lineWidth: 0.7
                        )
                    )
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .frame(maxWidth: .infinity, alignment: .leading)
            // Hairline rows on the black notch: no tinted blocks.
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(Color.white.opacity(copied ? 0.28 : 0.12), lineWidth: 0.6)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(copied ? Text("Copied") : Text("Copy this clip again"))
    }
}

struct CoucouTabView: View {
    var body: some View {
        LantasLiveNotchView()
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}
