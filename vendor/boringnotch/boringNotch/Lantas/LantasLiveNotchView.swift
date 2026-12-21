//
//  LantasLiveNotchView.swift
//  The Live panel of the Lantas notch tab: a small VoiceOS-style voice
//  workspace in the notch. One field for four modes (Agent, Ask, Dictate,
//  Edit), an animated voice orb, suggestion chips for common jobs (email,
//  files, screen, rewrite), a Point & Ask toggle with a blue cursor trail,
//  the live transcript and streaming reply, safety confirmation previews
//  and errors. Everything here is Lantas; no other product name shows.
//

import Foundation
import SwiftUI

/// VoiceOS-like palette for the notch: soft blue on deep ink, quiet cards.
enum LantasVoiceStyle {
    static let blue = Color(red: 0.557, green: 0.706, blue: 0.831)       // #8EB4D4
    static let blueBright = Color(red: 0.72, green: 0.86, blue: 0.98)
    static let ink = Color(red: 0.067, green: 0.094, blue: 0.153)        // #111827
    static let card = Color.white.opacity(0.065)
    static let cardStrong = Color.white.opacity(0.11)
    static let line = Color.white.opacity(0.09)
    static let muted = Color.white.opacity(0.54)
    static let faint = Color.white.opacity(0.34)
    static let amber = Color(red: 0.96, green: 0.76, blue: 0.34)
    static let red = Color(red: 1.0, green: 0.50, blue: 0.50)
    static let green = Color(red: 0.50, green: 0.90, blue: 0.66)
}

struct LantasLiveNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @State private var command = ""
    @State private var mode = "agent"
    @State private var chosenRouteId = ""
    @FocusState private var inputFocused: Bool

    private let modes: [(id: String, label: String, icon: String)] = [
        ("agent", "Agent", "sparkles"),
        ("ask", "Ask", "bubble.left"),
        ("dictate", "Dictate", "mic.fill"),
        ("edit", "Edit", "text.cursor"),
    ]

    private var live: LantasLive? { bridge.state.live }
    private var routes: [LantasRoute] { live?.routes ?? [] }
    private var controlOn: Bool { live?.control ?? true }
    private var phase: String { (live?.phase ?? "").lowercased() }
    private var listening: Bool { phase == "listening" }
    private var streaming: Bool { live?.streaming ?? false }
    private var pointing: Bool { live?.pointing ?? false }
    private var transcript: String {
        (live?.transcript ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var replyText: String {
        (live?.reply ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var errorText: String {
        (live?.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var watcherText: String {
        (live?.watcher ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var confirmSummary: String {
        (live?.confirmSummary ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var confirmReason: String {
        (live?.confirmReason ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var confirmPreview: String {
        (live?.confirmPreview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var confirming: Bool { !confirmSummary.isEmpty || phase == "confirming" }
    private var hasError: Bool { !errorText.isEmpty }
    private var hasConversation: Bool {
        !transcript.isEmpty || !replyText.isEmpty || streaming
            || ["thinking", "acting"].contains(phase)
    }

    private var activeRoute: LantasRoute? {
        if !chosenRouteId.isEmpty,
           let chosen = routes.first(where: { $0.id == chosenRouteId }) {
            return chosen
        }
        let model = live?.model ?? ""
        let provider = live?.provider ?? ""
        return routes.first(where: { $0.model == model && $0.provider == provider })
            ?? routes.first(where: { $0.model == model })
            ?? routes.first
    }

    private var modelLabel: String {
        let name = activeRoute?.name ?? live?.model ?? ""
        if name.isEmpty { return "Model" }
        let short = name.count > 16 ? String(name.prefix(15)) + "…" : name
        return short
    }

    private var wakeLabel: String {
        let raw = (live?.wakeWord ?? "lantas").trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty { return "Hey Lantas" }
        return "Hey \(raw.prefix(1).uppercased())\(raw.dropFirst())"
    }

    private var statusText: String {
        if hasError { return "Needs attention" }
        let status = (live?.status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !status.isEmpty, status.lowercased() != "ready", status.lowercased() != "idle" {
            return status
        }
        switch phase {
        case "listening": return "Listening"
        case "thinking": return "Thinking"
        case "acting": return "Working on it"
        case "confirming": return "Waiting for your OK"
        case "error": return "Needs attention"
        default: break
        }
        if !controlOn { return "Computer control is off" }
        return "Ready · \(wakeLabel)"
    }

    private var placeholder: String {
        switch mode {
        case "ask": return "Ask about your screen or anything…"
        case "dictate": return "Type the text to put at the cursor…"
        case "edit": return "How should Lantas change the selected text?"
        default: return "Ask Lantas or tell it what to do…"
        }
    }

    private var busy: Bool {
        streaming || ["thinking", "acting"].contains(phase)
    }

    var body: some View {
        VStack(spacing: 4) {
            headerRow
            contentArea
            composerRow
        }
        .padding(.horizontal, 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear { syncChosenRoute() }
        .onChange(of: live?.model) { _, _ in syncChosenRoute() }
    }

    private func syncChosenRoute() {
        guard chosenRouteId.isEmpty else { return }
        if let route = activeRoute { chosenRouteId = route.id }
    }

    private func selectRoute(_ route: LantasRoute) {
        chosenRouteId = route.id
        LantasBridge.selectLiveModel(route)
    }

    // MARK: - Header: orb, status, modes, Point, Live, model

    private var headerRow: some View {
        HStack(spacing: 6) {
            LantasVoiceOrb(listening: listening, speaking: streaming || phase == "acting", idle: !controlOn)
            VStack(alignment: .leading, spacing: 0) {
                Text("Lantas Live")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                Text(statusText)
                    .font(.system(size: 9, weight: .medium))
                    .foregroundStyle(hasError ? LantasVoiceStyle.red.opacity(0.9) : LantasVoiceStyle.muted)
                    .lineLimit(1)
            }
            .frame(minWidth: 84, alignment: .leading)

            HStack(spacing: 2) {
                ForEach(modes, id: \.id) { item in
                    modePill(item.id, label: item.label, icon: item.icon)
                }
            }
            .padding(2)
            .background(Capsule().fill(Color.white.opacity(0.045)))

            Spacer(minLength: 2)

            pointButton
            liveButton
            modelMenu
        }
        .frame(height: 28)
    }

    private func modePill(_ id: String, label: String, icon: String) -> some View {
        let active = mode == id
        return Button {
            mode = id
            inputFocused = true
        } label: {
            HStack(spacing: 3) {
                Image(systemName: icon)
                    .font(.system(size: 8, weight: .bold))
                Text(label)
                    .font(.system(size: 9, weight: .semibold))
            }
            .foregroundStyle(active ? LantasVoiceStyle.ink : Color.white.opacity(0.62))
            .padding(.horizontal, 6)
            .padding(.vertical, 3.5)
            .background(
                Capsule().fill(active ? LantasVoiceStyle.blue : Color.clear)
            )
        }
        .buttonStyle(.plain)
        .help(modeHelp(id))
    }

    private func modeHelp(_ id: String) -> String {
        switch id {
        case "ask": return "Ask about your screen or anything. Lantas answers only."
        case "dictate": return "Dictate or type text. Lantas puts it at the cursor in the front app."
        case "edit": return "Rewrite, shorten or translate the text you selected."
        default: return "Agent: run tasks across your apps, find files, write emails."
        }
    }

    private var pointButton: some View {
        Button {
            LantasBridge.setPointing(!pointing)
            if !pointing && !controlOn {
                LantasBridge.requestComputerControl(true)
            }
        } label: {
            HStack(spacing: 3) {
                Image(systemName: "scope")
                    .font(.system(size: 9, weight: .bold))
                Text(pointing ? "Pointing" : "Point")
                    .font(.system(size: 9.5, weight: .semibold))
            }
            .foregroundStyle(pointing ? LantasVoiceStyle.ink : Color.white.opacity(0.82))
            .padding(.horizontal, 7)
            .padding(.vertical, 4)
            .background(
                Capsule().fill(pointing ? LantasVoiceStyle.blue : LantasVoiceStyle.card)
            )
        }
        .buttonStyle(.plain)
        .help("Point & Ask: show a blue trail at your cursor, then ask about what you point at")
    }

    private var liveButton: some View {
        Button {
            LantasBridge.requestComputerControl(!controlOn)
        } label: {
            HStack(spacing: 4) {
                Circle()
                    .fill(controlOn ? LantasVoiceStyle.green : Color.white.opacity(0.35))
                    .frame(width: 5, height: 5)
                Text(controlOn ? "Live" : "Off")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(controlOn ? Color.white.opacity(0.9) : Color.white.opacity(0.6))
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 4)
            .background(Capsule().fill(LantasVoiceStyle.card))
        }
        .buttonStyle(.plain)
        .help(controlOn ? "Computer control is on. Click to turn it off." : "Computer control is off. Click to start Lantas Live.")
    }

    private var modelMenu: some View {
        Menu {
            if routes.isEmpty {
                Text("No synced models yet. Add or download a model in Lantas.")
            } else {
                ForEach(routes) { route in
                    Button {
                        selectRoute(route)
                    } label: {
                        if route.id == activeRoute?.id {
                            Label("\(route.name) · \(route.model)", systemImage: "checkmark")
                        } else {
                            Text("\(route.name) · \(route.model)")
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 3) {
                Image(systemName: "cpu")
                    .font(.system(size: 8.5, weight: .semibold))
                Text(modelLabel)
                    .font(.system(size: 9.5, weight: .semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 6.5, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.45))
            }
            .foregroundStyle(Color.white.opacity(0.86))
            .padding(.horizontal, 7)
            .padding(.vertical, 4)
            .background(Capsule().fill(LantasVoiceStyle.card))
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Model for Lantas Live")
    }

    // MARK: - Content area

    @ViewBuilder
    private var contentArea: some View {
        Group {
            if hasError, !confirming {
                errorCard
            } else if confirming {
                confirmCard
            } else if hasConversation {
                conversation
            } else {
                idleRow
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
    }

    private var idleRow: some View {
        HStack(spacing: 5) {
            suggestionChip("Write an email", icon: "envelope", action: {
                mode = "agent"
                command = "Write an email to "
                inputFocused = true
            })
            suggestionChip("Find a file", icon: "folder", action: {
                mode = "agent"
                command = "Find the file "
                inputFocused = true
            })
            suggestionChip("What's on screen?", icon: "eye", action: {
                sendQuick("What is on my screen right now? Give me the short version.", mode: "ask")
            })
            suggestionChip("Rewrite text", icon: "text.cursor", action: {
                mode = "edit"
                command = "Make this shorter: "
                inputFocused = true
            })
            if watcherText.isEmpty {
                Text(pointing ? "Point, then ask" : wakeLabel)
                    .font(.system(size: 9, weight: .medium))
                    .foregroundStyle(LantasVoiceStyle.faint)
                    .lineLimit(1)
                    .padding(.leading, 2)
            }
        }
        .frame(maxWidth: .infinity)
        .overlay(alignment: .bottom) {
            if !watcherText.isEmpty {
                HStack(spacing: 4) {
                    ProgressView()
                        .controlSize(.mini)
                        .scaleEffect(0.5)
                        .frame(width: 8, height: 8)
                    Text("In the background: \(watcherText)")
                        .font(.system(size: 8.5, weight: .medium))
                        .foregroundStyle(LantasVoiceStyle.faint)
                        .lineLimit(1)
                }
                .offset(y: 4)
            }
        }
    }

    private func suggestionChip(_ title: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(LantasVoiceStyle.blue.opacity(0.9))
                Text(title)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.82))
                    .lineLimit(1)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(Capsule().fill(LantasVoiceStyle.card))
            .overlay(Capsule().stroke(LantasVoiceStyle.line, lineWidth: 0.7))
        }
        .buttonStyle(.plain)
    }

    private var conversation: some View {
        VStack(alignment: .leading, spacing: 2) {
            if !transcript.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text("YOU")
                        .font(.system(size: 7.5, weight: .bold))
                        .tracking(0.6)
                        .foregroundStyle(LantasVoiceStyle.blue.opacity(0.85))
                        .frame(width: 38, alignment: .leading)
                    Text(transcript)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.68))
                        .lineLimit(1)
                }
            }
            HStack(alignment: .top, spacing: 5) {
                HStack(spacing: 3) {
                    Circle()
                        .fill(LantasVoiceStyle.blue)
                        .frame(width: 4, height: 4)
                        .opacity(busy ? 1 : 0.45)
                    Text("LANTAS")
                        .font(.system(size: 7.5, weight: .bold))
                        .tracking(0.6)
                        .foregroundStyle(LantasVoiceStyle.blue.opacity(0.85))
                }
                .frame(width: 38, alignment: .leading)
                .padding(.top, 2)
                Text(liveLine)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.94))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !watcherText.isEmpty {
                HStack(spacing: 4) {
                    ProgressView()
                        .controlSize(.mini)
                        .scaleEffect(0.5)
                        .frame(width: 8, height: 8)
                    Text("In the background: \(watcherText)")
                        .font(.system(size: 8.5, weight: .medium))
                        .foregroundStyle(LantasVoiceStyle.faint)
                        .lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var liveLine: String {
        if !replyText.isEmpty {
            if streaming { return replyText + " ▍" }
            return replyText
        }
        if streaming { return "Thinking…" }
        switch phase {
        case "thinking": return "Thinking…"
        case "acting": return "Working on it…"
        case "listening": return listeningHint
        default: return (live?.status ?? "").isEmpty ? "Ready" : (live?.status ?? "")
        }
    }

    private var listeningHint: String {
        if pointing { return "Point at something on screen, then speak." }
        switch mode {
        case "ask": return "Ask a question…"
        case "dictate": return "Speak the text to insert…"
        case "edit": return "Say how to change the selected text…"
        default: return "Say a command…"
        }
    }

    private var confirmCard: some View {
        HStack(spacing: 8) {
            Image(systemName: "hand.raised.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LantasVoiceStyle.amber)
            VStack(alignment: .leading, spacing: 1) {
                Text(confirmSummary.isEmpty ? "Lantas needs your OK" : confirmSummary)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                Text(confirmPreview.isEmpty ? (confirmReason.isEmpty ? "Review this step before Lantas runs it." : confirmReason) : confirmPreview)
                    .font(.system(size: confirmPreview.isEmpty ? 9.5 : 9, weight: .regular, design: confirmPreview.isEmpty ? .default : .monospaced))
                    .foregroundStyle(LantasVoiceStyle.muted)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                LantasBridge.answerConfirmation(false)
            } label: {
                Text("Cancel")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.8))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4.5)
                    .background(Capsule().fill(LantasVoiceStyle.cardStrong))
            }
            .buttonStyle(.plain)
            Button {
                LantasBridge.answerConfirmation(true)
            } label: {
                Text("Approve")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(LantasVoiceStyle.ink)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4.5)
                    .background(Capsule().fill(LantasVoiceStyle.blue))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 10)
        .frame(height: 44)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LantasVoiceStyle.amber.opacity(0.09))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(LantasVoiceStyle.amber.opacity(0.34), lineWidth: 0.8)
        )
        .help(confirmReason.isEmpty ? "Approve or cancel this action" : confirmReason)
    }

    private var errorCard: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LantasVoiceStyle.red)
            VStack(alignment: .leading, spacing: 1) {
                Text("Lantas Live hit an error")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                Text(errorText)
                    .font(.system(size: 9.5))
                    .foregroundStyle(Color.white.opacity(0.72))
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                LantasBridge.openLantasApp()
            } label: {
                Text("Open Lantas")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.85))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4.5)
                    .background(Capsule().fill(LantasVoiceStyle.cardStrong))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 10)
        .frame(height: 44)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LantasVoiceStyle.red.opacity(0.08))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(LantasVoiceStyle.red.opacity(0.3), lineWidth: 0.8)
        )
    }

    // MARK: - Composer

    private var composerRow: some View {
        HStack(spacing: 7) {
            // Listening mic with a soft pulse.
            TimelineView(.animation(minimumInterval: 1.0 / 24.0)) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                Image(systemName: "mic.fill")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(listening ? LantasVoiceStyle.blue : Color.white.opacity(0.38))
                    .scaleEffect(listening ? 1.0 + 0.08 * sin(t * 5.0) : 1.0)
                    .frame(width: 16)
            }
            TextField(placeholder, text: $command)
                .textFieldStyle(.plain)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(Color.white)
                .focused($inputFocused)
                .onSubmit(send)
            if mode != "agent" {
                Text(mode.uppercased())
                    .font(.system(size: 7.5, weight: .bold))
                    .tracking(0.6)
                    .foregroundStyle(LantasVoiceStyle.blue.opacity(0.85))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(LantasVoiceStyle.blue.opacity(0.14)))
            }
            Button(action: send) {
                Image(systemName: busy ? "waveform" : "arrow.up")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(LantasVoiceStyle.ink)
                    .frame(width: 24, height: 24)
                    .background(
                        Circle().fill(
                            command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                ? LantasVoiceStyle.blue.opacity(0.45)
                                : LantasVoiceStyle.blue
                        )
                    )
            }
            .buttonStyle(.plain)
            .disabled(command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .help("Send to Lantas Live")
        }
        .padding(.leading, 10)
        .padding(.trailing, 5)
        .frame(height: 34)
        .background(
            Capsule().fill(Color.white.opacity(inputFocused ? 0.095 : 0.07))
        )
        .overlay(
            Capsule().stroke(
                inputFocused ? LantasVoiceStyle.blue.opacity(0.55) : LantasVoiceStyle.line,
                lineWidth: 1
            )
        )
    }

    // MARK: - Actions

    private func send() {
        let text = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if !controlOn {
            LantasBridge.requestComputerControl(true)
        }
        LantasBridge.sendLiveCommand(text, mode: mode)
        command = ""
        inputFocused = false
    }

    private func sendQuick(_ text: String, mode quickMode: String) {
        if !controlOn {
            LantasBridge.requestComputerControl(true)
        }
        LantasBridge.sendLiveCommand(text, mode: quickMode)
    }
}

/// Animated voice orb: soft blue sphere with living waveform bars inside.
struct LantasVoiceOrb: View {
    let listening: Bool
    let speaking: Bool
    let idle: Bool
    var size: CGFloat = 26

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            let live = listening || speaking
            ZStack {
                if listening {
                    Circle()
                        .strokeBorder(LantasVoiceStyle.blue.opacity(0.45), lineWidth: 1)
                        .frame(width: size + 5, height: size + 5)
                        .scaleEffect(1.0 + 0.10 * sin(t * 4.2))
                        .opacity(0.9 - 0.35 * abs(sin(t * 4.2)))
                }
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                LantasVoiceStyle.blueBright.opacity(live ? 0.98 : (idle ? 0.45 : 0.72)),
                                LantasVoiceStyle.blue.opacity(live ? 0.72 : (idle ? 0.28 : 0.42)),
                                Color(red: 0.16, green: 0.25, blue: 0.37).opacity(0.85),
                            ],
                            center: .init(x: 0.32, y: 0.24),
                            startRadius: 1,
                            endRadius: size * 0.82
                        )
                    )
                    .frame(width: size, height: size)
                Circle()
                    .strokeBorder(Color.white.opacity(0.30), lineWidth: 0.7)
                    .frame(width: size, height: size)
                HStack(spacing: 1.5) {
                    ForEach(0..<4, id: \.self) { index in
                        let offset = Double(index) * 0.85
                        let wave = listening
                            ? abs(sin(t * 6.4 + offset))
                            : (speaking ? abs(sin(t * 4.6 + offset)) : 0.25)
                        let height = max(2.5, size * 0.46 * (live ? (0.35 + 0.65 * wave) : 0.34))
                        Capsule()
                            .fill(Color.white.opacity(live ? 0.96 : 0.72))
                            .frame(width: max(1.5, size * 0.07), height: height)
                    }
                }
                Circle()
                    .fill(Color.white.opacity(0.55))
                    .frame(width: size * 0.16, height: size * 0.16)
                    .blur(radius: 0.5)
                    .offset(x: -size * 0.22, y: -size * 0.24)
            }
            .frame(width: size + 6, height: size + 6)
            .shadow(color: LantasVoiceStyle.blue.opacity(live ? 0.55 : 0.22), radius: live ? 8 : 4)
        }
        .frame(width: size + 6, height: size + 6)
    }
}

/// Compact live activity inside the collapsed notch while Lantas Live is on:
/// animated waveform bars, "Lantas" and the current phase or status.
struct LantasClosedLiveActivity: View {
    @ObservedObject private var bridge = LantasBridge.shared

    var body: some View {
        let live = bridge.state.live
        let control = live?.control ?? false
        let status = (live?.status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let phase = (live?.phase ?? "").lowercased()
        let confirming = !(live?.confirmSummary ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let streaming = live?.streaming ?? false
        let listening = phase == "listening"
        let busy = streaming || phase == "thinking" || phase == "acting"
        let label: String = confirming
            ? "Approve in notch"
            : !status.isEmpty
                ? status
                : listening
                    ? "Listening"
                    : phase == "thinking"
                        ? "Thinking"
                        : phase == "acting"
                            ? "Working"
                            : phase == "confirming"
                                ? "Approve in notch"
                                : phase == "error"
                                    ? "Needs attention"
                                    : control ? "Ready" : "Off"
        let tone: Color = listening
            ? LantasVoiceStyle.blueBright
            : (phase == "thinking" || phase == "acting" || phase == "confirming" || confirming || streaming)
                ? LantasVoiceStyle.amber
                : phase == "error"
                    ? LantasVoiceStyle.red
                    : control ? LantasVoiceStyle.blue : Color.white.opacity(0.4)
        HStack(spacing: 5) {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                HStack(spacing: 1.5) {
                    ForEach(0..<4, id: \.self) { index in
                        let offset = Double(index) * 0.9
                        let wave = (listening || busy)
                            ? abs(sin(t * (listening ? 6.2 : 4.4) + offset))
                            : 0.25
                        Capsule()
                            .fill(tone)
                            .frame(width: 2, height: max(3, 11 * (0.35 + 0.65 * wave)))
                    }
                }
                .frame(width: 16, height: 12)
            }
            Text("Lantas")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Color.white.opacity(0.92))
                .lineLimit(1)
            Text(label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(LantasVoiceStyle.blue.opacity(0.8))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8)
    }
}
