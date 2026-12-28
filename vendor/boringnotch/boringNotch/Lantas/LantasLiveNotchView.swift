//
//  LantasLiveNotchView.swift
//  The Live panel of the Lantas notch: one simple activity strip.
//
//  The layout and the states follow OpenClicky's notch (NotchHUD.swift,
//  MIT): a solid black island with no extra chrome. Hold Control+Option (or
//  Control+Space), or say "Hey Lantas". While it listens, a small white mic
//  and waveform show what it heard. While it works, the current step shows
//  with a turning magnifier for searching, then the steps Lantas ran and the
//  reply. A safety confirmation and an error are the only other things it
//  shows. There is no mode bar, no composer, no cards and no menus here.
//

import AppKit
import Combine
import Foundation
import SwiftUI

/// White-on-black ink for the notch: no blue tint, only state colours for a
/// warning, an error and a running mark.
enum LantasVoiceStyle {
    static let ink = Color(red: 0.055, green: 0.055, blue: 0.063)
    static let white = Color.white
    static let muted = Color.white.opacity(0.58)
    static let faint = Color.white.opacity(0.36)
    static let line = Color.white.opacity(0.10)
    static let card = Color.white.opacity(0.065)
    static let cardStrong = Color.white.opacity(0.12)
    static let amber = Color(red: 0.96, green: 0.76, blue: 0.34)
    static let red = Color(red: 1.0, green: 0.48, blue: 0.48)
}

/// Mirrors the Lantas Live busy check for the notch header, using the merged
/// bridge state only.
enum LiveNotchBridgeBusy {
    static func isBusy(_ live: LantasLive?) -> Bool {
        guard let live else { return false }
        if live.streaming == true { return true }
        let phase = (live.phase ?? "").lowercased()
        if ["listening", "thinking", "acting", "confirming", "error"].contains(phase) { return true }
        if !(live.confirmSummary ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return true }
        if !(live.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return true }
        return (live.steps ?? []).contains(where: { $0.state == "run" })
    }
}

/// Small white waveform used as the "working" mark in the notch.
struct LantasWaveformMark: View {
    let active: Bool
    var tint: Color = LantasVoiceStyle.white
    var width: CGFloat = 18
    var height: CGFloat = 14

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 1.8) {
                ForEach(0..<4, id: \.self) { index in
                    let offset = Double(index) * 0.9
                    let wave = active ? abs(sin(t * 6.2 + offset)) : 0.28
                    Capsule()
                        .fill(tint.opacity(active ? 0.95 : 0.55))
                        .frame(width: 2, height: max(3, height * (0.3 + 0.7 * wave)))
                }
            }
            .frame(width: width, height: height, alignment: .center)
        }
        .frame(width: width, height: height)
    }
}

/// A magnifier with a turning ring: the searching animation in the notch.
struct LantasSearchMark: View {
    var tint: Color = LantasVoiceStyle.white
    var size: CGFloat = 12
    @State private var spin = false

    var body: some View {
        ZStack {
            Circle()
                .trim(from: 0.0, to: 0.32)
                .stroke(tint.opacity(0.85), style: StrokeStyle(lineWidth: 1.4, lineCap: .round))
                .frame(width: size + 4, height: size + 4)
                .rotationEffect(.degrees(spin ? 360 : 0))
                .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: spin)
            Image(systemName: "magnifyingglass")
                .font(.system(size: size * 0.82, weight: .semibold))
                .foregroundStyle(tint)
        }
        .frame(width: size + 5, height: size + 5)
        .onAppear { spin = true }
    }
}

/// One short word for the kind of step, in the style of OpenClicky's
/// "listening / looking / working" states.
func lantasStepKindName(_ kind: String) -> String {
    let k = kind.lowercased()
    if k.contains("search") || k.contains("find") || k.contains("grep") { return "Searching" }
    if k.contains("browser") || k.contains("web") || k.contains("fetch") { return "Browsing" }
    if k.contains("read") || k.contains("list") { return "Reading" }
    if k.contains("edit") || k.contains("write") || k.contains("patch") || k.contains("deliver") { return "Editing" }
    if k.contains("bash") || k.contains("shell") || k.contains("terminal") || k.contains("run") || k.contains("command") {
        return "Running"
    }
    return "Working"
}

func lantasStepIsSearch(_ kind: String) -> Bool {
    let k = kind.lowercased()
    return k.contains("search") || k.contains("find") || k.contains("grep")
        || k.contains("browser") || k.contains("web") || k.contains("fetch")
}

func lantasStepIcon(_ kind: String) -> String {
    let k = kind.lowercased()
    if k.contains("search") || k.contains("find") || k.contains("grep") { return "magnifyingglass" }
    if k.contains("browser") || k.contains("web") || k.contains("fetch") { return "globe" }
    if k.contains("read") || k.contains("list") { return "doc.text" }
    if k.contains("edit") || k.contains("write") || k.contains("patch") || k.contains("deliver") { return "pencil" }
    if k.contains("bash") || k.contains("shell") || k.contains("terminal") || k.contains("run") || k.contains("command") {
        return "terminal"
    }
    return "circle"
}

struct LantasLiveNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @EnvironmentObject var vm: BoringViewModel
    @ObservedObject private var coordinator = BoringViewCoordinator.shared
    @State private var typedCommand = ""
    @FocusState private var typingFocused: Bool

    private var live: LantasLive? { bridge.state.live }
    private var phase: String { (live?.phase ?? "").lowercased() }
    /// True while the Lantas Live helper is still writing its heartbeat. A
    /// stale live.json (helper quit) must never leave the notch on Listening.
    private var helperLive: Bool {
        guard let at = live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 12
    }
    private var listening: Bool {
        guard helperLive, live?.paused != true else { return false }
        if phase == "listening" { return listenFresh }
        let status = (live?.status ?? "").lowercased()
        return (status == "listening" || status == "dictating") && listenFresh
    }
    /// Listening only counts while the helper reported activity recently. A
    /// wake word with no speech ages out instead of sticking on "Listening".
    private var listenFresh: Bool {
        guard let at = live?.activityAt ?? live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 10
    }
    private var thinking: Bool { helperLive && phase == "thinking" }
    private var acting: Bool { helperLive && phase == "acting" }
    private var streaming: Bool { (live?.streaming ?? false) && helperLive }
    private var errorText: String {
        (live?.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var hasError: Bool { !errorText.isEmpty || phase == "error" }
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
    private var transcript: String {
        (live?.transcript ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var partialText: String {
        (live?.partial ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var replyText: String {
        (live?.reply ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    /// The sentence Lantas is saying right now, so spoken replies are also
    /// readable in the notch.
    private var spokenText: String {
        (live?.spoken ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var watcherText: String {
        (live?.watcher ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// App steps come from bridge.json (a running chat turn); voice steps come
    /// from live.json (Lantas Live). Both use the same step shape.
    private var agent: LantasAgent? {
        (bridge.state.agents ?? []).first(where: { $0.running })
    }
    private var agentRunning: Bool { agent?.running ?? false }
    private var liveSteps: [LantasStep] { live?.steps ?? [] }
    private var steps: [LantasStep] {
        Array(((agent?.steps ?? []) + liveSteps).suffix(3))
    }
    private var runningStep: LantasStep? {
        (agent?.steps ?? []).last(where: { $0.state == "run" })
            ?? liveSteps.last(where: { $0.state == "run" })
    }

    private var busy: Bool { thinking || acting || streaming || agentRunning }
    private var active: Bool { listening || busy || confirming || hasError }

    /// A finished reply stays a little while so it can be read, then the notch
    /// goes quiet again instead of showing old output as if it were live.
    private var recentlyActive: Bool {
        guard let at = live?.activityAt ?? live?.updatedAt, at > 0 else { return agentRunning }
        return Date().timeIntervalSince1970 - at < 20
    }

    private var hasContent: Bool {
        active || (recentlyActive && (!transcript.isEmpty || !replyText.isEmpty || !spokenText.isEmpty || !watcherText.isEmpty || !steps.isEmpty))
    }

    private func stepTitle(_ step: LantasStep) -> String {
        let label = step.label.trimmingCharacters(in: .whitespacesAndNewlines)
        return label.isEmpty ? lantasStepKindName(step.kind) : label
    }

    private var statusLabel: String {
        if hasError { return "Needs attention" }
        if confirming { return "Waiting for your OK" }
        if listening {
            return (live?.status ?? "").lowercased() == "dictating" ? "Dictating" : "Listening"
        }
        if let step = runningStep {
            let detail = (step.detail ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let fallback = detail.isEmpty
                ? lantasStepKindName(step.kind)
                : "\(lantasStepKindName(step.kind)) · \(detail)"
            return lantasStepPhrase(verb: step.verb, target: step.target, fallback: fallback)
        }
        let status = (live?.status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = status.lowercased()
        if !status.isEmpty,
           lower != "ready", lower != "idle", lower != "listening",
           lower != "thinking", lower != "acting" {
            return status
        }
        if thinking { return "Thinking" }
        if acting { return "Working" }
        if !spokenText.isEmpty { return "Speaking" }
        if !watcherText.isEmpty { return "Working in the background" }
        if !replyText.isEmpty { return "Reply" }
        return "Done"
    }

    /// Chat typed in the notch: the thread the main Lantas app writes to
    /// chat.json. Voice activity and safety cards still take priority while
    /// they are live; otherwise the notch is a clean chat panel.
    private var chat: LantasChatState { bridge.chat }
    private var chatMessages: [LantasChatMessage] { chat.messages ?? [] }
    private var chatStreaming: Bool { chat.streaming ?? false }
    private var chatVoice: Bool { chat.voice ?? false }
    private var chatError: String {
        (chat.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var chatMood: String {
        if chatStreaming { return "working" }
        if let last = chatMessages.last, last.role == "assistant", last.text.isEmpty,
           !(last.steps ?? []).isEmpty {
            return "working"
        }
        return "idle"
    }
    private var chatModelLabel: String {
        let model = (chat.model ?? live?.model ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !model.isEmpty else { return "" }
        if let slash = model.lastIndex(of: "/") {
            return String(model[model.index(after: slash)...])
        }
        return model
    }

    var body: some View {
        // One stable frame: the chat owns the panel unless a voice turn or a
        // safety card is live. The old layout swapped between chat, activity
        // and idle on tiny state changes, which made the panel jump about.
        VStack(spacing: 0) {
            if let approval = bridge.approval {
                approvalPane(approval)
            } else if confirming {
                confirmCard
            } else if listening || thinking || acting || streaming {
                ScrollView(.vertical, showsIndicators: false) {
                    activity
                }
                .frame(maxHeight: .infinity, alignment: .top)
            } else {
                chatPane
            }
        }
        .padding(.horizontal, 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    // MARK: - Approval bubble

    private func approvalPane(_ approval: LantasApproval) -> some View {
        ScrollView(.vertical, showsIndicators: false) {
            LantasApprovalBubbleView(approval: approval)
                .padding(.horizontal, 4)
                .padding(.top, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    // MARK: - Composer

    private var composer: some View {
        let empty = typedCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(alignment: .bottom, spacing: 6) {
            ZStack(alignment: .leading) {
                if empty {
                    // The typing bar types example prompts slowly while it waits.
                    LantasTypingText(fontSize: 12, color: Color.white.opacity(0.44))
                }
                TextField("", text: $typedCommand, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12, weight: .regular))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1...3)
                    .focused($typingFocused)
                    .simultaneousGesture(
                        TapGesture().onEnded {
                            focusNotchWindow()
                            DispatchQueue.main.async { typingFocused = true }
                        }
                    )
                    .onSubmit { sendTyped() }
            }
            Button {
                LantasBridge.toggleSkyVoice()
            } label: {
                Image(systemName: chatVoice ? "waveform.circle.fill" : "mic.fill")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(
                        Color.white.opacity(chatStreaming && !chatVoice ? 0.35 : 0.82)
                    )
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(Color.white.opacity(chatVoice ? 0.16 : 0.08)))
            }
            .buttonStyle(.plain)
            .disabled(chatStreaming && !chatVoice)
            .help(chatVoice ? "Stop Lantas Live" : "Talk to Lantas Live")
            if chatStreaming {
                Button {
                    LantasBridge.cancelChat()
                } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.86))
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(Color.white.opacity(0.12)))
                }
                .buttonStyle(.plain)
                .help("Stop")
            } else {
                Button {
                    sendTyped()
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(empty ? Color.white.opacity(0.3) : LantasVoiceStyle.ink)
                        .frame(width: 24, height: 24)
                        .background(
                            Circle().fill(empty ? Color.white.opacity(0.08) : Color.white.opacity(0.92))
                        )
                }
                .buttonStyle(.plain)
                .disabled(empty)
                .help("Send")
            }
        }
        .padding(.leading, 11)
        .padding(.trailing, 5)
        .padding(.vertical, 5)
        .background(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .fill(Color.white.opacity(0.075))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 15, style: .continuous)
                .stroke(Color.white.opacity(0.09), lineWidth: 0.6)
        )
    }

    private func focusNotchWindow() {
        NSApp.activate(ignoringOtherApps: true)
        for window in NSApp.windows where window is BoringNotchSkyLightWindow || window is BoringNotchWindow {
            window.makeKeyAndOrderFront(nil)
        }
    }

    private func sendTyped() {
        let text = typedCommand.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        typedCommand = ""
        // Typed messages go to the main Lantas app, which runs them with the
        // full tool set. Voice still goes through Lantas Live.
        LantasBridge.sendChatCommand(text)
    }

    // MARK: - Chat

    private var chatPane: some View {
        VStack(spacing: 0) {
            if chatMessages.isEmpty {
                chatWelcome
            } else {
                chatHeader
                chatThread
            }
            if let showcase = bridge.chat.showcase {
                LantasShowcaseCard(showcase: showcase)
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
            }
            if !chatError.isEmpty {
                HStack(alignment: .top, spacing: 6) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(LantasVoiceStyle.red)
                        .padding(.top, 1.5)
                    Text(chatError)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.82))
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .background(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(LantasVoiceStyle.red.opacity(0.1))
                )
                .padding(.bottom, 6)
            }
            composer
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private var chatHeader: some View {
        HStack(spacing: 8) {
            LantasOrbView(size: 24, active: listening || busy, listening: listening, mood: chatMood)
            VStack(alignment: .leading, spacing: 0) {
                Text("Lantas")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.95))
                if chatStreaming {
                    Text("working")
                        .font(.system(size: 9.5, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.45))
                }
            }
            Spacer(minLength: 6)
            if !chatModelLabel.isEmpty {
                Text(chatModelLabel)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.34))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Button {
                coordinator.lantasAIBar = true
                vm.close()
            } label: {
                Image(systemName: "chevron.down")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.55))
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(Color.white.opacity(0.07)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help("Collapse to the notch")
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 6)
    }

    private var chatWelcome: some View {
        // The open AI form is only the orb with the mascot and the typing bar
        // below it. No headline, no chips, no extra space.
        ZStack(alignment: .topTrailing) {
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                LantasOrbView(
                    size: 54,
                    active: listening || busy,
                    listening: listening,
                    mood: listening ? "listening" : "idle"
                )
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Button {
                coordinator.lantasAIBar = true
                vm.close()
            } label: {
                Image(systemName: "chevron.down")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.55))
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(Color.white.opacity(0.07)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help("Collapse to the notch")
            .padding(.top, 1)
            .padding(.trailing, 4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.horizontal, 4)
    }

    private func chatSuggestion(_ text: String) -> some View {
        Button {
            LantasBridge.sendChatCommand(text)
        } label: {
            Text(text)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.72))
                .lineLimit(1)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(Capsule().fill(Color.white.opacity(0.065)))
                .overlay(Capsule().stroke(Color.white.opacity(0.08), lineWidth: 0.6))
        }
        .buttonStyle(.plain)
    }

    private var chatThread: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(chatMessages) { message in
                        chatBubble(message).id(message.id)
                    }
                    if chatStreaming,
                       let last = chatMessages.last,
                       last.role == "assistant",
                       last.text.isEmpty,
                       (last.steps ?? []).isEmpty {
                        HStack(spacing: 6) {
                            LantasWaveformMark(active: true, tint: Color.white.opacity(0.55), width: 12, height: 10)
                            Text("Thinking")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(Color.white.opacity(0.45))
                        }
                        .padding(.leading, 2)
                    }
                    Color.clear.frame(height: 1).id("lantas-chat-bottom")
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 2)
            }
            .onChange(of: chatMessages.count) { _, _ in
                scrollChat(proxy)
            }
            .onChange(of: chatMessages.last?.text.count ?? 0) { _, _ in
                scrollChat(proxy)
            }
            .onChange(of: chatStreaming) { _, _ in
                scrollChat(proxy)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .padding(.bottom, 8)
    }

    private func scrollChat(_ proxy: ScrollViewProxy) {
        withAnimation(.easeOut(duration: 0.12)) {
            proxy.scrollTo("lantas-chat-bottom", anchor: .bottom)
        }
    }

    private func chatBubble(_ message: LantasChatMessage) -> some View {
        let isUser = message.role == "user"
        let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: isUser ? .trailing : .leading, spacing: 4) {
            if !isUser, let steps = message.steps, !steps.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(steps) { step in
                        chatStepRow(step)
                    }
                }
                .padding(.leading, 1)
            }
            if !text.isEmpty {
                if isUser {
                    Text(text)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.94))
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(Color.white.opacity(0.11))
                        )
                        .frame(maxWidth: 440, alignment: .trailing)
                } else {
                    Text(text)
                        .font(.system(size: 11.5, weight: .regular))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 520, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: isUser ? .trailing : .leading)
    }

    private func chatStepRow(_ step: LantasChatStep) -> some View {
        let running = step.state == "run"
        let failed = step.state == "error"
        let phrase = lantasStepPhrase(verb: step.verb, target: step.target, fallback: step.label)
        return HStack(spacing: 6) {
            Group {
                if running {
                    LantasAppIcon(app: step.app, symbol: step.symbol, size: 15)
                } else if failed {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(LantasVoiceStyle.red.opacity(0.9))
                } else {
                    Image(systemName: "checkmark")
                        .font(.system(size: 8, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.42))
                }
            }
            .frame(width: 15, height: 15)
            Text(phrase)
                .font(.system(size: running ? 11 : 10.5, weight: running ? .semibold : .regular))
                .foregroundStyle(
                    failed
                        ? LantasVoiceStyle.red.opacity(0.9)
                        : Color.white.opacity(running ? 0.88 : 0.52)
                )
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }

    // MARK: - Idle

    /// One quiet line: the two ways to talk to Lantas, plus a native button to
    /// start Lantas Live without leaving the notch.
    private var idleHint: some View {
        HStack(spacing: 8) {
            Image(systemName: "mic")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.46))
            Text("Hold ⌃⌥ or say “Hey Lantas”")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.46))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
            Spacer(minLength: 6)
            if live?.control == true {
                HStack(spacing: 4) {
                    Circle()
                        .fill(Color(red: 0.36, green: 0.92, blue: 0.56))
                        .frame(width: 6, height: 6)
                    Text("Lantas Live on")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.78))
                        .lineLimit(1)
                }
            } else {
                Button {
                    LantasBridge.startLantasLive()
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "bolt.fill")
                            .font(.system(size: 8.5, weight: .bold))
                        Text("Start Lantas Live")
                            .font(.system(size: 10.5, weight: .semibold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(LantasVoiceStyle.ink)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(Capsule().fill(Color.white.opacity(0.92)))
                }
                .buttonStyle(.plain)
                .help("Start Lantas Live and turn on computer control")
            }
        }
        .padding(.horizontal, 4)
        .animation(.snappy(duration: 0.22), value: live?.control)
    }

    // MARK: - Activity strip

    private var activity: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 7) {
                statusMark
                Text(statusLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.94))
                    .lineLimit(1)
                if busy && runningStep == nil && !listening {
                    ProgressView()
                        .controlSize(.mini)
                        .scaleEffect(0.52)
                        .frame(width: 10, height: 10)
                        .tint(.white)
                }
                Spacer(minLength: 0)
                if live?.pointing == true {
                    Image(systemName: "scope")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.7))
                        .help("Lantas can see where you are pointing")
                }
            }
            if listening {
                if !partialText.isEmpty {
                    Text(partialText + " ▍")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.86))
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else if !transcript.isEmpty {
                    Text(transcript + " ▍")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.78))
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    HStack(spacing: 5) {
                        LantasWaveformMark(active: true, tint: Color.white.opacity(0.72), width: 16, height: 11)
                        Text("Go ahead — I’m listening")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Color.white.opacity(0.48))
                            .lineLimit(1)
                    }
                }
            }
            if !steps.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(steps) { step in
                        stepRow(step)
                    }
                }
                .padding(.top, 1)
            }
            if !spokenText.isEmpty {
                HStack(alignment: .top, spacing: 5) {
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.62))
                        .padding(.top, 1.5)
                    Text(spokenText)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.82))
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if !replyText.isEmpty {
                Text(streaming ? replyText + " ▍" : replyText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.96))
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !watcherText.isEmpty {
                HStack(spacing: 5) {
                    LantasWaveformMark(active: true, tint: Color.white.opacity(0.7), width: 12, height: 10)
                    Text("In the background: \(watcherText)")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.42))
                        .lineLimit(1)
                }
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(.snappy(duration: 0.24), value: statusLabel)
        .animation(.snappy(duration: 0.24), value: partialText)
    }

    /// The mark at the left of the status line: mic for listening, a turning
    /// magnifier while searching or browsing, a step icon for other work.
    @ViewBuilder
    private var statusMark: some View {
        if listening {
            Image(systemName: "mic.fill")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(LantasVoiceStyle.white)
                .frame(width: 16, height: 13)
        } else if let step = runningStep {
            LantasAppIcon(app: step.app, symbol: step.symbol ?? lantasStepIcon(step.kind), size: 17)
        } else {
            LantasWaveformMark(active: busy, tint: LantasVoiceStyle.white, width: 16, height: 13)
        }
    }

    private func stepRow(_ step: LantasStep) -> some View {
        let running = step.state == "run"
        let failed = step.state == "error"
        let phrase = lantasStepPhrase(verb: step.verb, target: step.target, fallback: stepTitle(step))
        return HStack(spacing: 6) {
            Group {
                if running {
                    LantasAppIcon(
                        app: step.app,
                        symbol: step.symbol ?? lantasStepIcon(step.kind),
                        size: 16
                    )
                } else if failed {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 8.5, weight: .semibold))
                        .foregroundStyle(LantasVoiceStyle.red.opacity(0.9))
                } else {
                    Image(systemName: "checkmark")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.5))
                }
            }
            .frame(width: 18, height: 18)
            Text(phrase)
                .font(.system(size: 11, weight: running ? .semibold : .medium))
                .foregroundStyle(
                    failed ? LantasVoiceStyle.red.opacity(0.9) : Color.white.opacity(running ? 0.92 : 0.6)
                )
                .lineLimit(1)
            if running, let detail = step.detail?.trimmingCharacters(in: .whitespacesAndNewlines), !detail.isEmpty {
                Text(detail)
                    .font(.system(size: 9.5))
                    .foregroundStyle(Color.white.opacity(0.45))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
    }

    // MARK: - Safety confirmation

    private var confirmPreviewText: String {
        if !confirmPreview.isEmpty { return confirmPreview }
        return confirmReason.isEmpty ? "Review this step before Lantas runs it." : confirmReason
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
                Text(confirmPreviewText)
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
                    .background(Capsule().fill(LantasVoiceStyle.white))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 10)
        .frame(height: 44)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LantasVoiceStyle.amber.opacity(0.08))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .stroke(LantasVoiceStyle.amber.opacity(0.3), lineWidth: 0.8)
        )
        .help(confirmReason.isEmpty ? "Approve or cancel this action" : confirmReason)
    }

    // MARK: - Error

    private var errorCard: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LantasVoiceStyle.red)
            VStack(alignment: .leading, spacing: 1) {
                Text("Lantas hit an error")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                Text(errorText.isEmpty ? "Open Lantas to see what happened." : errorText)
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
}

/// Compact activity inside the collapsed notch: a white mic while Lantas is
/// listening, and while it works a turning magnifier when it searches or a
/// small white waveform with the current step's one-word status. It waits for
/// approval or shows an error. Nothing shows at idle.
struct LantasClosedLiveActivity: View {
    @ObservedObject private var bridge = LantasBridge.shared

    private func runningStep(_ live: LantasLive?) -> LantasStep? {
        let agent = (bridge.state.agents ?? []).first(where: { $0.running })
        return agent?.steps?.last(where: { $0.state == "run" })
            ?? live?.steps?.last(where: { $0.state == "run" })
    }

    private func label(status: String, phase: String, confirming: Bool, listening: Bool, error: Bool, step: LantasStep?) -> String {
        if confirming { return "Approve" }
        if error { return "Error" }
        if listening {
            return status.lowercased() == "dictating" ? "Dictating" : "Listening"
        }
        if let step = step {
            return lantasStepKindName(step.kind)
        }
        let lower = status.lowercased()
        if !status.isEmpty, lower != "ready", lower != "idle", lower != "thinking", lower != "listening" {
            return status
        }
        switch phase {
        case "thinking": return "Thinking"
        case "acting": return "Working"
        default: return "Working"
        }
    }

    var body: some View {
        let live = bridge.state.live
        let status = (live?.status ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let phase = (live?.phase ?? "").lowercased()
        let confirming = !(live?.confirmSummary ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || phase == "confirming"
        let error = phase == "error" || !(live?.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let streaming = live?.streaming ?? false
        let helperLive = live?.updatedAt.map { Date().timeIntervalSince1970 - $0 < 12 } ?? false
        let listening = helperLive && live?.paused != true && (phase == "listening"
            || status.lowercased() == "listening"
            || status.lowercased() == "dictating")
        let step = runningStep(live)
        let busy = helperLive && (streaming || phase == "thinking" || phase == "acting" || step != nil)
        let visible = listening || busy || confirming || error

        if visible {
            HStack(spacing: 5) {
                if listening {
                    Image(systemName: "mic.fill")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(LantasVoiceStyle.white)
                        .frame(width: 12, height: 12)
                } else if let step = step, lantasStepIsSearch(step.kind), !error, !confirming {
                    LantasSearchMark(
                        tint: LantasVoiceStyle.white,
                        size: 8
                    )
                    .frame(width: 12, height: 12)
                } else if let step = step, !error, !confirming {
                    Image(systemName: lantasStepIcon(step.kind))
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(LantasVoiceStyle.white)
                        .frame(width: 12, height: 12)
                } else {
                    LantasWaveformMark(
                        active: busy,
                        tint: error ? LantasVoiceStyle.red.opacity(0.9) : LantasVoiceStyle.white,
                        width: 14,
                        height: 11
                    )
                }
                Text(label(status: status, phase: phase, confirming: confirming, listening: listening, error: error, step: step))
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(error ? LantasVoiceStyle.red.opacity(0.9) : Color.white.opacity(0.86))
                    .lineLimit(1)
            }
            .padding(.horizontal, 3)
        }
    }
}

// MARK: - Collapsed AI bar, orb, app icons, showcases and approval bubble

/// One short phrase for a running step: "Searching in Finder".
func lantasStepPhrase(verb: String?, target: String?, fallback: String) -> String {
    let v = (verb ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let t = (target ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if !v.isEmpty && !t.isEmpty { return "\(v) \(t)" }
    if !v.isEmpty { return v }
    if !t.isEmpty { return t }
    return fallback
}

/// Brings the notch window forward so its text field can take keys.
func lantasFocusNotchWindow() {
    NSApp.activate(ignoringOtherApps: true)
    for window in NSApp.windows where window is BoringNotchSkyLightWindow || window is BoringNotchWindow {
        window.makeKeyAndOrderFront(nil)
    }
}

/// Reveals a file where it lives in Finder.
func lantasRevealInFinder(_ rawPath: String) {
    let path = (rawPath as NSString).expandingTildeInPath
    guard !path.isEmpty, FileManager.default.fileExists(atPath: path) else { return }
    let url = URL(fileURLWithPath: path)
    NSWorkspace.shared.activateFileViewerSelecting([url])
}

/// Opens a file with its default app.
func lantasOpenFile(_ rawPath: String) {
    let path = (rawPath as NSString).expandingTildeInPath
    guard !path.isEmpty, FileManager.default.fileExists(atPath: path) else { return }
    NSWorkspace.shared.open(URL(fileURLWithPath: path))
}

/// Reads an image from a data URL or an absolute file path.
func lantasLoadImage(_ src: String?) -> NSImage? {
    guard let raw = src?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
    if raw.hasPrefix("data:") {
        guard let comma = raw.firstIndex(of: ",") else { return nil }
        let encoded = String(raw[raw.index(after: comma)...])
        guard let data = Data(base64Encoded: encoded, options: .ignoreUnknownCharacters) else { return nil }
        return NSImage(data: data)
    }
    let path = (raw as NSString).expandingTildeInPath
    guard FileManager.default.fileExists(atPath: path) else { return nil }
    return NSImage(contentsOfFile: path)
}

/// The folder shown under a file name: its last two parts.
func lantasShortDir(_ dir: String?) -> String {
    guard let dir, !dir.isEmpty else { return "" }
    let parts = dir.split(separator: "/").map(String.init)
    let tail = parts.suffix(2).joined(separator: "/")
    if dir.hasPrefix(NSHomeDirectory()) { return "~/" + tail }
    return "/" + tail
}

func lantasChartValue(_ value: Double, unit: String?) -> String {
    // A broken snapshot must never trap the helper: clamp values that cannot
    // become an Int.
    let safe = value.isFinite ? value : 0
    let rounded = safe.rounded()
    let whole = abs(safe - rounded) < 0.05 && abs(rounded) < 1_000_000_000_000_000
    let text = whole ? String(Int(rounded)) : String(format: "%.1f", safe)
    guard let unit, !unit.isEmpty else { return text }
    return unit.hasPrefix(" ") ? text + unit : "\(text) \(unit)"
}

/// Maps app ids and brand marks to real Mac app icons or a drawn tile.
enum LantasAppIconResolver {
    static let bundleIds: [String: String] = [
        "finder": "com.apple.finder",
        "safari": "com.apple.Safari",
        "chrome": "com.google.Chrome",
        "arc": "company.thebrowser.Browser",
        "firefox": "org.mozilla.firefox",
        "terminal": "com.apple.Terminal",
        "textedit": "com.apple.TextEdit",
        "notes": "com.apple.Notes",
        "mail": "com.apple.mail",
        "messages": "com.apple.MobileSMS",
        "music": "com.apple.Music",
        "spotify": "com.spotify.client",
        "vscode": "com.microsoft.VSCode",
        "cursor": "com.todesktop.230313mzl4w4u92",
        "xcode": "com.apple.dt.Xcode",
        "preview": "com.apple.Preview",
        "slack": "com.tinyspeck.slackmacgap",
        "discord": "com.hnc.Discord",
        "whatsapp": "net.whatsapp.WhatsApp",
        "telegram": "ru.keepcoder.Telegram",
        "figma": "com.figma.Desktop",
        "notion": "notion.id",
        "github": "com.github.GitHubClient",
        "calendar": "com.apple.iCal",
        "reminders": "com.apple.reminders",
        "settings": "com.apple.systempreferences",
        "calculator": "com.apple.calculator",
        "photos": "com.apple.Photos",
        "pages": "com.apple.iWork.Pages",
        "numbers": "com.apple.iWork.Numbers",
        "keynote": "com.apple.iWork.Keynote",
    ]

    static let appNames: [String: String] = [
        "finder": "Finder",
        "safari": "Safari",
        "chrome": "Google Chrome",
        "arc": "Arc",
        "firefox": "Firefox",
        "terminal": "Terminal",
        "textedit": "TextEdit",
        "notes": "Notes",
        "mail": "Mail",
        "messages": "Messages",
        "music": "Music",
        "spotify": "Spotify",
        "vscode": "Visual Studio Code",
        "cursor": "Cursor",
        "xcode": "Xcode",
        "preview": "Preview",
        "slack": "Slack",
        "discord": "Discord",
        "whatsapp": "WhatsApp",
        "telegram": "Telegram",
        "figma": "Figma",
        "notion": "Notion",
        "calendar": "Calendar",
        "reminders": "Reminders",
        "settings": "System Settings",
        "calculator": "Calculator",
        "photos": "Photos",
    ]

    static func image(for app: String?, symbol: String?) -> NSImage? {
        let key = (app ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if key.isEmpty || key == "screenshot" || key == "lantas" { return nil }
        if let bundle = bundleIds[key],
           let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) {
            return NSWorkspace.shared.icon(forFile: url.path)
        }
        if key == "github" { return nil }
        if let name = appNames[key] {
            let folders = [
                "/Applications",
                "/System/Applications",
                "/System/Applications/Utilities",
                "/Applications/Utilities",
            ]
            for folder in folders {
                let path = folder + "/" + name + ".app"
                if FileManager.default.fileExists(atPath: path) {
                    return NSWorkspace.shared.icon(forFile: path)
                }
            }
        }
        return nil
    }

    static func tile(for app: String?, symbol: String?) -> (colors: [Color], symbol: String, ink: Color) {
        let key = (app ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch key {
        case "gmail":
            return ([Color.white.opacity(0.96), Color.white.opacity(0.86)], "envelope.fill", Color(red: 0.90, green: 0.24, blue: 0.20)])
        case "youtube":
            return ([Color(red: 1.0, green: 0.0, blue: 0.0), Color(red: 0.78, green: 0.0, blue: 0.02)], "play.fill", .white)
        case "maps":
            return ([Color(red: 0.26, green: 0.70, blue: 0.46), Color(red: 0.16, green: 0.52, blue: 0.88)], "map.fill", .white)
        case "slack":
            return ([Color(red: 0.49, green: 0.25, blue: 0.60), Color(red: 0.31, green: 0.14, blue: 0.42)], "number", .white)
        case "github":
            return ([Color(red: 0.22, green: 0.24, blue: 0.29), Color(red: 0.09, green: 0.10, blue: 0.13)], "chevron.left.forwardslash.chevron.right", .white)
        case "lantas":
            return ([Color(red: 0.33, green: 0.56, blue: 1.0), Color(red: 0.16, green: 0.34, blue: 0.88)], "sparkles", .white)
        case "drive", "googledrive":
            return ([Color(red: 0.26, green: 0.60, blue: 0.36), Color(red: 0.98, green: 0.75, blue: 0.20)], "triangle.fill", .white)
        case "notion":
            return ([Color.white.opacity(0.96), Color.white.opacity(0.82)], "doc.text.fill", .black)
        case "figma":
            return ([Color(red: 0.96, green: 0.36, blue: 0.28), Color(red: 0.62, green: 0.26, blue: 0.90), Color(red: 0.12, green: 0.76, blue: 0.55)], "square.on.circle.fill", .white)
        case "vercel":
            return ([Color.white.opacity(0.95), Color.white.opacity(0.80)], "triangle.fill", .black)
        case "linear":
            return ([Color(red: 0.36, green: 0.38, blue: 0.95), Color(red: 0.23, green: 0.24, blue: 0.72)], "line.3.horizontal", .white)
        case "screenshot":
            return ([Color.white.opacity(0.18), Color.white.opacity(0.09)], symbol ?? "camera.viewfinder", Color.white.opacity(0.88))
        default:
            return ([Color.white.opacity(0.18), Color.white.opacity(0.09)], symbol ?? "app.fill", Color.white.opacity(0.88))
        }
    }
}

struct LantasAppIcon: View {
    var app: String?
    var symbol: String?
    var size: CGFloat = 18

    private var tile: (colors: [Color], symbol: String, ink: Color) {
        LantasAppIconResolver.tile(for: app, symbol: symbol)
    }

    var body: some View {
        Group {
            if let image = LantasAppIconResolver.image(for: app, symbol: symbol) {
                Image(nsImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .frame(width: size, height: size)
            } else if (app ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "gmail" {
                // The real Gmail mark: white tile, blue + green edges, red M.
                LantasGmailMark(size: size)
            } else {
                ZStack {
                    RoundedRectangle(cornerRadius: size * 0.27, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: tile.colors,
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                    Image(systemName: tile.symbol)
                        .font(.system(size: size * 0.48, weight: .semibold))
                        .foregroundStyle(tile.ink)
                }
                .frame(width: size, height: size)
            }
        }
        .frame(width: size, height: size)
    }
}

/// The Gmail envelope mark drawn with paths, so it is correct even when the
/// Mail app's icon is not on this Mac.
struct LantasGmailMark: View {
    var size: CGFloat

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
                .fill(Color.white)
            GeometryReader { geo in
                let w = geo.size.width
                let h = geo.size.height
                let bar = w * 0.16
                Path { p in
                    p.move(to: CGPoint(x: w * 0.16, y: h * 0.80))
                    p.addLine(to: CGPoint(x: w * 0.16, y: h * 0.32))
                    p.addLine(to: CGPoint(x: w * 0.16 + bar, y: h * 0.32))
                    p.addLine(to: CGPoint(x: w * 0.16 + bar, y: h * 0.80))
                    p.closeSubpath()
                }
                .fill(Color(red: 0.26, green: 0.52, blue: 0.96))
                Path { p in
                    p.move(to: CGPoint(x: w * 0.84, y: h * 0.80))
                    p.addLine(to: CGPoint(x: w * 0.84, y: h * 0.32))
                    p.addLine(to: CGPoint(x: w * 0.84 - bar, y: h * 0.32))
                    p.addLine(to: CGPoint(x: w * 0.84 - bar, y: h * 0.80))
                    p.closeSubpath()
                }
                .fill(Color(red: 0.20, green: 0.66, blue: 0.33))
                Path { p in
                    p.move(to: CGPoint(x: w * 0.16, y: h * 0.34))
                    p.addLine(to: CGPoint(x: w * 0.50, y: h * 0.60))
                    p.addLine(to: CGPoint(x: w * 0.84, y: h * 0.34))
                    p.addLine(to: CGPoint(x: w * 0.84, y: h * 0.50))
                    p.addLine(to: CGPoint(x: w * 0.50, y: h * 0.76))
                    p.addLine(to: CGPoint(x: w * 0.16, y: h * 0.50))
                    p.closeSubpath()
                }
                .fill(Color(red: 0.92, green: 0.26, blue: 0.21))
            }
        }
        .frame(width: size, height: size)
    }
}

struct LantasFileIcon: View {
    let path: String
    let kind: String?
    let size: CGFloat

    private var isFolder: Bool {
        let k = (kind ?? "").lowercased()
        return k == "folder" || k == "dir"
    }

    var body: some View {
        Group {
            if !path.isEmpty, FileManager.default.fileExists(atPath: path) {
                Image(nsImage: NSWorkspace.shared.icon(forFile: path))
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
            } else {
                Image(systemName: isFolder ? "folder.fill" : "doc.fill")
                    .font(.system(size: size * 0.58, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.68))
            }
        }
        .frame(width: size, height: size)
    }
}

/// The liquid glass orb from LerSent001/orb (MIT), drawn with its Metal
/// shader, with the Lantas mascot sitting on top. A soft gradient circle sits
/// behind it as a glow and as a fallback when Metal is not available.
struct LantasOrbView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    var size: CGFloat = 36
    var active: Bool = false
    var listening: Bool = false
    var mood: String = "idle"

    private var palette: LantasMascotPalette? {
        bridge.state.avatar.map {
            LantasMascotPalette(id: $0.id ?? "cloud", body: $0.body, ink: $0.ink, shadow: $0.shadow)
        }
    }

    var body: some View {
        let thinking = active || listening
        let box = size * 1.34
        ZStack {
            Circle()
                .fill(
                    LinearGradient(
                        colors: [
                            Color(red: 0.30, green: 0.58, blue: 1.0).opacity(thinking ? 0.5 : 0.24),
                            Color(red: 0.49, green: 0.36, blue: 1.0).opacity(thinking ? 0.42 : 0.16),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .frame(width: size, height: size)
                .blur(radius: thinking ? 5 : 2)
            LiquidOrbView(state: thinking ? .thinking : .idle)
                .frame(width: box, height: box)
                .allowsHitTesting(false)
            LantasMascotView(
                palette: palette,
                characters: bridge.state.characters ?? true,
                mood: listening ? "listening" : mood,
                size: size * 0.46
            )
        }
        .frame(width: box, height: box)
    }
}

struct LantasChartBar: View {
    let point: LantasShowcaseChartPoint
    let maxValue: Double
    let unit: String?
    let height: CGFloat

    private var fraction: CGFloat {
        let ratio = maxValue > 0 ? point.value / maxValue : 0
        return CGFloat(max(0, min(1, ratio)))
    }

    var body: some View {
        VStack(spacing: 4) {
            Text(lantasChartValue(point.value, unit: unit))
                .font(.system(size: 8.5, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.82))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Color(red: 0.44, green: 0.66, blue: 1.0),
                            Color(red: 0.23, green: 0.42, blue: 0.95),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(height: max(4, fraction * height))
            Text(point.label)
                .font(.system(size: 8.5, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.5))
                .lineLimit(1)
                .truncationMode(.tail)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
    }
}

struct LantasChartView: View {
    let points: [LantasShowcaseChartPoint]
    let unit: String?

    private var maxValue: Double {
        max(points.map { $0.value }.max() ?? 0, 0.0001)
    }

    var body: some View {
        GeometryReader { geo in
            HStack(alignment: .bottom, spacing: 8) {
                ForEach(points.indices, id: \.self) { index in
                    LantasChartBar(
                        point: points[index],
                        maxValue: maxValue,
                        unit: unit,
                        height: max(24, geo.size.height - 36)
                    )
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
        .frame(height: 112)
    }
}

/// What the assistant shows: found files (click reveals in Finder), an image
/// or a chart.
struct LantasShowcaseCard: View {
    let showcase: LantasShowcase

    private var kind: String { showcase.kind.lowercased() }
    private var allFiles: [LantasShowcaseFile] { showcase.files ?? [] }
    private var files: [LantasShowcaseFile] { Array(allFiles.prefix(10)) }
    private var totalItems: Int { max(showcase.total ?? allFiles.count, allFiles.count) }

    private var headerTitle: String {
        if kind == "files" {
            return "\(totalItems) item\(totalItems == 1 ? "" : "s")"
        }
        let raw = (showcase.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !raw.isEmpty { return raw }
        if kind == "image" { return "Image" }
        if kind == "site" { return siteHost.isEmpty ? "Website" : siteHost }
        if kind == "map" { return "Map" }
        if kind == "chart" {
            let chart = (showcase.chart?.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return chart.isEmpty ? "Chart" : chart
        }
        return "Files"
    }

    private var headerSubtitle: String {
        let raw = (showcase.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if kind == "files" {
            if !raw.isEmpty, raw.lowercased() != headerTitle.lowercased() { return raw }
            return (showcase.source ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return (showcase.source ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            header
            if kind == "files" {
                filesBody
            } else if kind == "image" {
                imageBody
            } else if kind == "chart" {
                chartBody
            } else if kind == "site" {
                siteBody
            } else if kind == "map" {
                mapBody
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(Color.white.opacity(0.06))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Color.white.opacity(0.09), lineWidth: 0.7)
        )
    }

    private var header: some View {
        HStack(spacing: 6) {
            if kind == "files" {
                // The real Finder icon from this Mac.
                LantasAppIcon(app: "finder", symbol: "folder.fill", size: 15)
            } else {
                Image(systemName: headerIconName)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Color.white.opacity(0.78))
            }
            Text(headerTitle)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.94))
                .lineLimit(1)
            if !headerSubtitle.isEmpty {
                Text(headerSubtitle)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.42))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
    }

    private var headerIconName: String {
        if kind == "image" { return "photo.fill" }
        if kind == "chart" { return "chart.bar.fill" }
        if kind == "site" { return "globe" }
        if kind == "map" { return "map.fill" }
        return "folder.fill"
    }

    private func previewImage(_ path: String) -> NSImage? {
        let ext = (path as NSString).pathExtension.lowercased()
        guard ["png", "jpg", "jpeg", "heic", "gif", "webp", "bmp", "tiff"].contains(ext) else { return nil }
        return lantasLoadImage(path)
    }

    /// Finder-style results: a count, then a horizontal strip of file previews.
    private var filesBody: some View {
        VStack(alignment: .leading, spacing: 7) {
            if files.isEmpty {
                Text("No files to show.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.5))
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(files) { file in
                            Button {
                                lantasRevealInFinder(file.path)
                            } label: {
                                VStack(spacing: 4) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                                            .fill(Color.white.opacity(0.07))
                                        if let image = previewImage(file.path) {
                                            Image(nsImage: image)
                                                .resizable()
                                                .interpolation(.high)
                                                .aspectRatio(contentMode: .fill)
                                                .frame(width: 96, height: 64)
                                                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                        } else {
                                            LantasFileIcon(path: file.path, kind: file.kind, size: 34)
                                        }
                                    }
                                    .frame(width: 96, height: 64)
                                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                    Text(file.name ?? (file.path as NSString).lastPathComponent)
                                        .font(.system(size: 9.5, weight: .medium))
                                        .foregroundStyle(Color.white.opacity(0.82))
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                        .frame(width: 96)
                                }
                                .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                            }
                            .buttonStyle(.plain)
                            .help("Show in Finder")
                        }
                    }
                    .padding(.vertical, 1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let caption = showcase.caption, !caption.isEmpty {
                Text(caption)
                    .font(.system(size: 11))
                    .foregroundStyle(Color.white.opacity(0.72))
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var imageBody: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let image = lantasLoadImage(showcase.src) {
                Button {
                    if let path = showcase.files?.first?.path {
                        lantasOpenFile(path)
                    } else if let src = showcase.src, !src.hasPrefix("data:") {
                        lantasOpenFile(src)
                    }
                } label: {
                    Image(nsImage: image)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: .infinity, maxHeight: 128)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("Open this image")
            } else {
                Text("The image is not on disk anymore.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.5))
            }
            if let caption = showcase.caption, !caption.isEmpty {
                Text(caption)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.62))
                    .lineLimit(2)
            }
        }
    }

    private var chartBody: some View {
        let points = showcase.chart?.data ?? []
        return Group {
            if points.isEmpty {
                Text("No data to chart.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.5))
            } else {
                LantasChartView(points: points, unit: showcase.chart?.unit)
            }
        }
    }

    // MARK: - Website bubble

    private var siteURL: String? {
        let raw = (showcase.site?.url ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? nil : raw
    }

    private var siteHost: String {
        let host = (showcase.site?.host ?? showcase.source ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !host.isEmpty { return host }
        if let raw = siteURL, let parsed = URL(string: raw), let name = parsed.host {
            return name.hasPrefix("www.") ? String(name.dropFirst(4)) : name
        }
        return ""
    }

    private var siteTitle: String {
        let title = (showcase.site?.title ?? showcase.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty, title.lowercased() != siteHost.lowercased() { return title }
        return siteHost.isEmpty ? "Website" : siteHost
    }

    private var siteBrandKey: String {
        let host = (siteHost + " " + (showcase.site?.url ?? "")).lowercased()
        if host.contains("mail.google") || host.contains("gmail") { return "gmail" }
        if host.contains("github") { return "github" }
        if host.contains("google") { return "chrome" }
        if host.contains("youtube") { return "youtube" }
        if host.contains("maps") { return "maps" }
        if host.contains("drive.google") { return "drive" }
        if host.contains("notion") { return "notion" }
        if host.contains("figma") { return "figma" }
        if host.contains("slack") { return "slack" }
        if host.contains("spotify") { return "spotify" }
        return ""
    }

    private var siteBody: some View {
        let summary = (showcase.site?.summary ?? showcase.caption ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 9) {
                LantasAppIcon(app: siteBrandKey.isEmpty ? nil : siteBrandKey, symbol: "globe", size: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text(siteTitle)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.95))
                        .lineLimit(1)
                    Text(siteHost.isEmpty ? "Website" : siteHost)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.46))
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            if !summary.isEmpty {
                Text(summary)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.66))
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let raw = siteURL {
                HStack(spacing: 7) {
                    Button {
                        LantasBridge.openInLantasBrowser(raw)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "globe")
                                .font(.system(size: 9.5, weight: .semibold))
                            Text("Open in Lantas Browser")
                                .font(.system(size: 10.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(
                            Capsule().fill(
                                LinearGradient(
                                    colors: [
                                        Color(red: 0.33, green: 0.55, blue: 1.0),
                                        Color(red: 0.22, green: 0.39, blue: 0.95),
                                    ],
                                    startPoint: .top,
                                    endPoint: .bottom
                                )
                            )
                        )
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    Button {
                        if let url = URL(string: raw) { NSWorkspace.shared.open(url) }
                    } label: {
                        Text("Default browser")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.88))
                            .lineLimit(1)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 6)
                            .background(Capsule().fill(Color.white.opacity(0.10)))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Map card

    private var mapBody: some View {
        let places = showcase.map?.places ?? []
        let link = (showcase.map?.link ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let query = (showcase.map?.query ?? showcase.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: .leading, spacing: 7) {
            if places.isEmpty, let caption = showcase.caption, !caption.isEmpty {
                Text(caption)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color.white.opacity(0.66))
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(Array(places.prefix(5))) { place in
                let number = (places.firstIndex(of: place) ?? 0) + 1
                Button {
                    openMaps(place: place, fallback: link)
                } label: {
                    HStack(alignment: .top, spacing: 7) {
                        Text("\(number)")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(Color.white)
                            .frame(width: 16, height: 16)
                            .background(Circle().fill(Color(red: 0.90, green: 0.28, blue: 0.24)))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(place.name)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(Color.white.opacity(0.93))
                                .lineLimit(1)
                            let detail = placeDetail(place)
                            if !detail.isEmpty {
                                Text(detail)
                                    .font(.system(size: 9.5))
                                    .foregroundStyle(Color.white.opacity(0.5))
                                    .lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "arrow.up.forward")
                            .font(.system(size: 8.5, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.35))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if let url = URL(string: mapsURL(query: query.isEmpty ? "places nearby" : query, fallback: link)) {
                HStack(spacing: 7) {
                    Button {
                        NSWorkspace.shared.open(url)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "map.fill")
                                .font(.system(size: 9.5, weight: .semibold))
                            Text("Open in Maps")
                                .font(.system(size: 10.5, weight: .semibold))
                                .lineLimit(1)
                        }
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(Capsule().fill(Color(red: 0.20, green: 0.50, blue: 0.96)))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func placeDetail(_ place: LantasShowcasePlace) -> String {
        [place.address, place.note]
            .compactMap { $0 }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    private func mapsURL(query: String, fallback: String) -> String {
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !clean.isEmpty, let encoded = clean.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            return "https://maps.apple.com/?q=\(encoded)"
        }
        return fallback
    }

    private func openMaps(place: LantasShowcasePlace, fallback: String) {
        let raw = (place.url ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !raw.isEmpty, let url = URL(string: raw) {
            NSWorkspace.shared.open(url)
            return
        }
        let query = [place.name, place.address ?? ""].filter { !$0.isEmpty }.joined(separator: " ")
        if let url = URL(string: mapsURL(query: query, fallback: fallback)) {
            NSWorkspace.shared.open(url)
        }
    }
}

/// Small chip under the collapsed bar that opens the notch to the showcase.
struct LantasShowcaseChip: View {
    let showcase: LantasShowcase
    @EnvironmentObject var vm: BoringViewModel
    @ObservedObject private var coordinator = BoringViewCoordinator.shared

    private var iconName: String {
        switch showcase.kind.lowercased() {
        case "image": return "photo.fill"
        case "chart": return "chart.bar.fill"
        default: return "folder.fill"
        }
    }

    private var label: String {
        let raw = (showcase.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "See results" : raw
    }

    var body: some View {
        Button {
            coordinator.currentView = .coucou
            vm.open()
        } label: {
            HStack(spacing: 6) {
                Image(systemName: iconName)
                    .font(.system(size: 9.5, weight: .semibold))
                Text(label)
                    .font(.system(size: 11, weight: .semibold))
                    .lineLimit(1)
                Image(systemName: "chevron.up")
                    .font(.system(size: 8, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.4))
            }
            .foregroundStyle(Color.white.opacity(0.9))
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Capsule().fill(Color.black.opacity(0.93)))
            .overlay(Capsule().stroke(Color.white.opacity(0.09), lineWidth: 0.7))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// A Composio action bubble: app mark, title, fields and Send / Edit / Cancel.
/// The same layout is used in the notch and in the chat: Gmail mark, "Send
/// this message?", To / Subject / Message Preview, Send and Edit, and X.
struct LantasApprovalBubbleView: View {
    let approval: LantasApproval
    @State private var editing = false
    @State private var values: [String: String] = [:]
    @State private var loadedId = ""
    @FocusState private var focusedField: String?

    private var fields: [LantasApprovalField] { approval.fields ?? [] }
    private var appName: String {
        let raw = (approval.app ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "App" : raw
    }
    private var headline: String {
        let raw = (approval.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "Run this action?" : raw
    }
    private var primary: String {
        let raw = (approval.primary ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "Approve" : raw
    }
    private var secondary: String {
        let raw = (approval.secondary ?? "Edit").trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? "Edit" : raw
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(alignment: .center, spacing: 10) {
                    LantasAppIcon(app: approval.brand ?? approval.app, symbol: "plug.fill", size: 30)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(appName)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.95))
                            .lineLimit(1)
                        Text(headline)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.95))
                            .lineLimit(2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                if fields.isEmpty {
                    detailRow
                } else if editing {
                    editRows
                } else {
                    valueRows
                }
            }
            VStack(alignment: .trailing, spacing: 8) {
                Button {
                    decline()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.78))
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(Color.white.opacity(0.1)))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help("Cancel")
                Spacer(minLength: 0)
                if editing {
                    Button {
                        editing = false
                        focusedField = nil
                    } label: {
                        actionLabel("Back", primary: false)
                    }
                    .buttonStyle(.plain)
                } else if !fields.isEmpty {
                    Button {
                        loadValues()
                        editing = true
                        lantasFocusNotchWindow()
                        DispatchQueue.main.async { focusedField = fields.first?.key }
                    } label: {
                        actionLabel(secondary, primary: false)
                    }
                    .buttonStyle(.plain)
                }
                Button {
                    approve()
                } label: {
                    actionLabel(primary, primary: true)
                }
                .buttonStyle(.plain)
                .help(primary)
            }
            .frame(width: 88)
        }
        .padding(13)
        .frame(width: 448, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Color(red: 0.13, green: 0.14, blue: 0.18).opacity(0.98),
                            Color(red: 0.07, green: 0.075, blue: 0.10).opacity(0.98),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
        )
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Color.white.opacity(0.12), lineWidth: 0.9)
        )
        .shadow(color: .black.opacity(0.55), radius: 18, y: 8)
        .onAppear { loadValues() }
        .onChange(of: approval.id) { _, _ in
            editing = false
            focusedField = nil
            loadValues()
        }
    }

    private func actionLabel(_ title: String, primary: Bool) -> some View {
        Text(title)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(Color.white.opacity(primary ? 1 : 0.88))
            .lineLimit(1)
            .frame(width: 88, height: 32)
            .background(
                Capsule().fill(
                    primary
                        ? AnyShapeStyle(
                            LinearGradient(
                                colors: [
                                    Color(red: 0.36, green: 0.56, blue: 1.0),
                                    Color(red: 0.22, green: 0.40, blue: 0.95),
                                ],
                                startPoint: .top,
                                endPoint: .bottom
                            )
                        )
                        : AnyShapeStyle(Color.white.opacity(0.12))
                )
            )
            .contentShape(Capsule())
    }

    private var detailRow: some View {
        Group {
            if let detail = approval.detail, !detail.isEmpty {
                Text(detail)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Color.white.opacity(0.7))
                    .lineLimit(2)
            }
        }
    }

    private var valueRows: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(fields) { field in
                HStack(alignment: .top, spacing: 5) {
                    Text(field.label + ":")
                        .font(.system(size: 11, weight: .regular))
                        .foregroundStyle(Color.white.opacity(0.48))
                        .fixedSize(horizontal: true, vertical: false)
                    Text(field.value)
                        .font(.system(size: 11.5, weight: .regular))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .lineLimit((field.multiline == true || field.preview == true) ? 3 : 1)
                        .truncationMode(.tail)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private var editRows: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(fields) { field in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(field.label)
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.46))
                        TextField(
                            field.label,
                            text: binding(for: field),
                            axis: (field.multiline == true || field.preview == true) ? .vertical : .horizontal
                        )
                            .textFieldStyle(.plain)
                            .font(.system(size: 11.5))
                            .foregroundStyle(Color.white.opacity(0.93))
                            .lineLimit((field.multiline == true || field.preview == true) ? 2...4 : 1...1)
                            .focused($focusedField, equals: field.key)
                            .simultaneousGesture(
                                TapGesture().onEnded {
                                    // The notch is a non-activating panel: bring it
                                    // forward so the field takes the keys.
                                    lantasFocusNotchWindow()
                                    DispatchQueue.main.async { focusedField = field.key }
                                }
                            )
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .fill(Color.white.opacity(0.08))
                            )
                    }
                }
            }
        }
        .frame(maxHeight: 150, alignment: .leading)
    }

    private func binding(for field: LantasApprovalField) -> Binding<String> {
        Binding(
            get: { values[field.key] ?? field.fullValue ?? field.value },
            set: { values[field.key] = $0 }
        )
    }

    private func loadValues() {
        var next: [String: String] = [:]
        for field in fields {
            // Edit starts from the full value (the whole mail body), not from
            // the shortened preview shown on the card.
            next[field.key] = field.fullValue ?? field.value
        }
        values = next
        loadedId = approval.id
    }

    private func approve() {
        // Send only the fields the user changed, and only when they changed:
        // unchanged arguments must never round-trip through the text bubble
        // (that would turn numbers and true/false into strings, or cut long
        // messages).
        var changed: [String: String] = [:]
        for field in fields {
            let initial = field.fullValue ?? field.value
            let next = values[field.key] ?? initial
            if next != initial {
                changed[field.key] = next
            }
        }
        LantasBridge.answerApproval(
            id: approval.id,
            approved: true,
            fields: changed.isEmpty ? nil : changed
        )
        editing = false
        focusedField = nil
    }

    private func decline() {
        LantasBridge.answerApproval(id: approval.id, approved: false, fields: nil)
        editing = false
        focusedField = nil
    }
}

/// Slowly types a few example prompts, one after another. It is the
/// placeholder in the AI typing bar and the idle text in the collapsed notch.
struct LantasTypingText: View {
    var fontSize: CGFloat = 11.5
    var color: Color = Color.white.opacity(0.42)
    var phrases: [String] = [
        "Open Chrome, bruh.",
        "Find my taxes file",
        "Send an email to Sam",
        "What's on my screen?",
        "Make a PDF of my notes",
    ]
    @State private var phraseIndex = 0
    @State private var shown = 0
    @State private var deleting = false
    @State private var heldTicks = 0

    private var phrase: String {
        guard !phrases.isEmpty else { return "" }
        return phrases[phraseIndex % phrases.count]
    }

    var body: some View {
        let visible = String(phrase.prefix(min(max(shown, 0), phrase.count)))
        let caret = deleting || shown < phrase.count ? "▏" : ""
        HStack(spacing: 0) {
            Text(visible + caret)
                .font(.system(size: fontSize, weight: .regular))
                .foregroundStyle(color)
                .lineLimit(1)
                .truncationMode(.tail)
                .animation(.easeOut(duration: 0.09), value: visible)
            Spacer(minLength: 0)
        }
        .onReceive(Timer.publish(every: 0.07, on: .main, in: .common).autoconnect()) { _ in
            guard !phrases.isEmpty else { return }
            if !deleting {
                if shown < phrase.count {
                    shown += 1
                } else if heldTicks >= 24 {
                    // Hold the full example for a moment, then erase it.
                    heldTicks = 0
                    deleting = true
                } else {
                    heldTicks += 1
                }
            } else if shown > 0 {
                shown -= 1
            } else {
                deleting = false
                heldTicks = 0
                phraseIndex = (phraseIndex + 1) % phrases.count
            }
        }
        .allowsHitTesting(false)
    }
}

/// The collapsed Lantas pill, drawn inside the closed notch shape (never in a
/// separate bar): small liquid orb with the mascot, the live step or a typed
/// example, and Stop while Lantas works. Tapping it opens the AI tab.
struct LantasCollapsedNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @ObservedObject private var coordinator = BoringViewCoordinator.shared
    @EnvironmentObject var vm: BoringViewModel
    @State private var tick = 0

    private var live: LantasLive? { bridge.state.live }
    private var chat: LantasChatState { bridge.chat }
    private var phase: String { (live?.phase ?? "").lowercased() }

    private var helperLive: Bool {
        guard let at = live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 12
    }

    private var listening: Bool {
        // Lantas Live voice is reported in chat.json as voice + streaming.
        if chat.voice == true { return true }
        guard helperLive, live?.paused != true else { return false }
        let status = (live?.status ?? "").lowercased()
        let listeningNow = phase == "listening" || status == "listening" || status == "dictating"
        guard listeningNow else { return false }
        guard let at = live?.activityAt ?? live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 10
    }

    private var chatStep: LantasChatStep? {
        for message in (chat.messages ?? []).reversed() {
            if let step = message.steps?.last(where: { $0.state == "run" }) {
                return step
            }
        }
        return nil
    }

    private var liveStep: LantasStep? {
        (live?.steps ?? []).last(where: { $0.state == "run" })
            ?? (bridge.state.agents ?? []).first(where: { $0.running })?.steps?.last(where: { $0.state == "run" })
    }

    private var busy: Bool {
        if chat.streaming == true { return true }
        if (bridge.state.agents ?? []).contains(where: { $0.running }) { return true }
        if helperLive {
            if live?.streaming == true { return true }
            if ["thinking", "acting"].contains(phase) { return true }
            if liveStep != nil { return true }
        }
        return false
    }

    private var doneText: String? {
        guard let done = chat.done, let at = done.at, at > 0 else { return nil }
        guard Date().timeIntervalSince1970 * 1000 - at < 6000 else { return nil }
        let text = (done.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? "Done" : text
    }

    private var listeningText: String {
        let partial = (live?.partial ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !partial.isEmpty { return partial }
        let transcript = (live?.transcript ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !transcript.isEmpty { return transcript }
        let status = (live?.status ?? "").lowercased()
        return status == "dictating" ? "Dictating…" : "Listening…"
    }

    private var mood: String {
        if listening { return "listening" }
        if busy { return "working" }
        if doneText != nil { return "success" }
        return "idle"
    }

    var body: some View {
        // A live activity inside the closed notch: the orb sits on the left
        // side of the camera cutout, the step (or typed example) and Stop sit
        // on the right side, and the middle stays clear for the hardware
        // notch. The helper's black background makes the three parts read as
        // one notch; there is no separate bar under it.
        HStack(spacing: 0) {
            HStack(spacing: 6) {
                LantasOrbView(size: 24, active: listening || busy, listening: listening, mood: mood)
                    .overlay(alignment: .bottomTrailing) {
                        if listening {
                            Image(systemName: "mic.fill")
                                .font(.system(size: 6.5, weight: .bold))
                                .foregroundStyle(Color.black.opacity(0.9))
                                .frame(width: 13, height: 13)
                                .background(Circle().fill(Color.white.opacity(0.95)))
                                .offset(x: 1, y: 1)
                        }
                    }
                if listening || (busy && chatStep == nil && liveStep == nil) {
                    LantasWaveformMark(active: true, tint: Color.white.opacity(0.8), width: 14, height: 11)
                }
                Spacer(minLength: 0)
            }
            .padding(.leading, 10)
            .frame(width: 95, alignment: .leading)

            // The camera notch area: keep it black and empty.
            Rectangle()
                .fill(Color.black)
                .frame(width: vm.closedNotchSize.width)

            HStack(spacing: 6) {
                if listening {
                    Text(listeningText)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .lineLimit(1)
                        .truncationMode(.tail)
                } else if busy {
                    if let step = chatStep {
                        LantasAppIcon(app: step.app, symbol: step.symbol, size: 15)
                        Text(lantasStepPhrase(verb: step.verb, target: step.target, fallback: step.label))
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.92))
                            .lineLimit(1)
                            .truncationMode(.tail)
                    } else if let step = liveStep {
                        LantasAppIcon(app: step.app, symbol: step.symbol ?? lantasStepIcon(step.kind), size: 15)
                        Text(lantasStepPhrase(verb: step.verb, target: step.target, fallback: step.label))
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.92))
                            .lineLimit(1)
                            .truncationMode(.tail)
                    } else {
                        Text("Thinking…")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.9))
                            .lineLimit(1)
                    }
                } else if let done = doneText {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color(red: 0.36, green: 0.92, blue: 0.56))
                    Text(done)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.95))
                        .lineLimit(1)
                        .truncationMode(.tail)
                } else {
                    LantasTypingText(fontSize: 12, color: Color.white.opacity(0.66))
                }
                Spacer(minLength: 2)
                if listening || busy {
                    Button {
                        if listening {
                            LantasBridge.stopVoice()
                        } else {
                            LantasBridge.cancelChat()
                        }
                    } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 8.5, weight: .bold))
                            .foregroundStyle(Color.white.opacity(0.9))
                            .frame(width: 24, height: 24)
                            .background(Circle().fill(Color.white.opacity(0.14)))
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .help(listening ? "Stop the microphone" : "Stop")
                } else {
                    Image(systemName: "chevron.up")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.4))
                        .frame(width: 20, height: 20)
                }
            }
            .padding(.trailing, 10)
            .frame(width: 235, alignment: .leading)
        }
        .frame(width: vm.closedNotchSize.width + 330, height: max(vm.effectiveClosedNotchHeight, 34))
        .contentShape(Rectangle())
        .onTapGesture { openDeck() }
        .onReceive(Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()) { _ in
            tick &+= 1
        }
    }

    private func openDeck() {
        coordinator.currentView = .coucou
        vm.open()
    }
}
