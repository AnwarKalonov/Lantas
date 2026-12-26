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
            let name = lantasStepKindName(step.kind)
            return detail.isEmpty ? name : "\(name) · \(detail)"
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
            if confirming {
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

    // MARK: - Composer

    private var composer: some View {
        let empty = typedCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(alignment: .bottom, spacing: 6) {
            TextField("Message Lantas…", text: $typedCommand, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.system(size: 11.5, weight: .regular))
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
            .help(chatVoice ? "Stop Gemini Live" : "Talk to Gemini Live (Sky)")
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
            chatHeader
            if chatMessages.isEmpty {
                chatWelcome
            } else {
                chatThread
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
        HStack(spacing: 7) {
            LantasMascotView(
                palette: bridge.state.avatar.map {
                    LantasMascotPalette(
                        id: $0.id ?? "cloud",
                        body: $0.body,
                        ink: $0.ink,
                        shadow: $0.shadow
                    )
                },
                characters: bridge.state.characters ?? true,
                mood: chatMood,
                size: 22
            )
            Text("Lantas")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.94))
            if chatStreaming {
                Text("working")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.4))
            }
            Spacer(minLength: 6)
            if !chatModelLabel.isEmpty {
                Text(chatModelLabel)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.34))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 6)
    }

    private var chatWelcome: some View {
        VStack(spacing: 9) {
            Spacer(minLength: 4)
            LantasMascotView(
                palette: bridge.state.avatar.map {
                    LantasMascotPalette(
                        id: $0.id ?? "cloud",
                        body: $0.body,
                        ink: $0.ink,
                        shadow: $0.shadow
                    )
                },
                characters: bridge.state.characters ?? true,
                mood: "idle",
                size: 34
            )
            Text("What should I do?")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.92))
            Text("Ask a question, or tell Lantas to work on this Mac. It can open apps, use the screen, make files and browse.")
                .font(.system(size: 10.5, weight: .regular))
                .foregroundStyle(Color.white.opacity(0.46))
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 26)
            HStack(spacing: 6) {
                chatSuggestion("What's on my screen?")
                chatSuggestion("Open TextEdit")
                chatSuggestion("Make a PDF")
            }
            .padding(.top, 1)
            Spacer(minLength: 4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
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
        return HStack(spacing: 5) {
            Group {
                if running {
                    Circle()
                        .fill(Color.white.opacity(0.7))
                        .frame(width: 4, height: 4)
                } else if failed {
                    Image(systemName: "exclamationmark")
                        .font(.system(size: 8, weight: .bold))
                        .foregroundStyle(LantasVoiceStyle.red.opacity(0.9))
                } else {
                    Image(systemName: "checkmark")
                        .font(.system(size: 7.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.35))
                }
            }
            .frame(width: 9, height: 9)
            Text(step.label)
                .font(.system(size: 10, weight: .regular))
                .foregroundStyle(
                    failed
                        ? LantasVoiceStyle.red.opacity(0.9)
                        : Color.white.opacity(running ? 0.82 : 0.45)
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
        } else if let step = runningStep, lantasStepIsSearch(step.kind) {
            LantasSearchMark(tint: LantasVoiceStyle.white, size: 10)
                .frame(width: 16, height: 13)
        } else if let step = runningStep {
            Image(systemName: lantasStepIcon(step.kind))
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Color.white.opacity(0.9))
                .frame(width: 16, height: 13)
        } else {
            LantasWaveformMark(active: busy, tint: LantasVoiceStyle.white, width: 16, height: 13)
        }
    }

    private func stepRow(_ step: LantasStep) -> some View {
        let running = step.state == "run"
        let failed = step.state == "error"
        return HStack(spacing: 5) {
            Group {
                if running && lantasStepIsSearch(step.kind) {
                    LantasSearchMark(tint: Color.white.opacity(0.92), size: 8)
                } else if running {
                    Image(systemName: lantasStepIcon(step.kind))
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(Color.white.opacity(0.9))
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
            .frame(width: 12, height: 12)
            Text(stepTitle(step))
                .font(.system(size: 10.5, weight: running ? .semibold : .medium))
                .foregroundStyle(
                    failed ? LantasVoiceStyle.red.opacity(0.9) : Color.white.opacity(running ? 0.92 : 0.58)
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
