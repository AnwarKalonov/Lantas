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
import Defaults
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

/// One group of models in the notch model menu, keyed by provider name.
struct LantasModelGroup: Identifiable {
    let id: String
    let name: String
    let routes: [LantasRoute]
}

/// The open Lantas tab of the notch: one plain line, near the collapsed size.
/// The thinking orb (tap = microphone on/off), the typing box, and a small
/// arrow that opens the model list. There is no chat history here. The box
/// shows what the user says and what Lantas answers during a voice turn, the
/// current step while it works ("Opening Chrome"), or the last reply of a
/// notch command. A waiting approval shows its card in the same tab.
struct LantasLiveNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @EnvironmentObject var vm: BoringViewModel
    @ObservedObject private var coordinator = BoringViewCoordinator.shared
    @State private var typedCommand = ""
    @FocusState private var typingFocused: Bool
    @State private var tick = 0
    @State private var heardAt = Date.distantPast
    @State private var replyAt = Date.distantPast

    private var live: LantasLive? { bridge.state.live }
    private var phase: String { (live?.phase ?? "").lowercased() }
    private var chat: LantasChatState { bridge.chat }
    private var chatMessages: [LantasChatMessage] { chat.messages ?? [] }
    private var chatStreaming: Bool { chat.streaming ?? false }
    private var chatVoice: Bool { chat.voice ?? false }
    private var chatError: String {
        (chat.error ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// True while the Lantas Live helper is still writing its heartbeat. A
    /// stale live.json (helper quit) must never leave the notch on Listening.
    private var helperLive: Bool {
        guard let at = live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 12
    }

    private var listenFresh: Bool {
        guard let at = live?.activityAt ?? live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 10
    }

    private var liveListening: Bool {
        guard helperLive, live?.paused != true else { return false }
        if phase == "listening" { return listenFresh }
        let status = (live?.status ?? "").lowercased()
        return (status == "listening" || status == "dictating") && listenFresh
    }

    /// The notch microphone is on (Sky voice). The box then shows what the
    /// user says and what Lantas says back.
    private var voiceOn: Bool { chatVoice || liveListening }

    private var runningStep: LantasStep? {
        if let step = (bridge.state.agents ?? []).first(where: { $0.running })?.steps?.last(where: { $0.state == "run" }) {
            return step
        }
        return (live?.steps ?? []).last(where: { $0.state == "run" })
    }

    private var agentRunning: Bool {
        (bridge.state.agents ?? []).contains(where: { $0.running })
    }

    /// True while Lantas is thinking, speaking or running a step. A typed
    /// chat from the main Lantas window counts; a voice session waiting for
    /// speech does not.
    private var thinking: Bool {
        if runningStep != nil { return true }
        if agentRunning { return true }
        if chatStreaming && !voiceOn { return true }
        if helperLive {
            if live?.streaming == true && !liveListening { return true }
            if phase == "thinking" || phase == "acting" { return true }
        }
        if voiceOn && replyAt > heardAt && chatStreaming { return true }
        return false
    }

    private var busy: Bool { thinking }

    /// A turn touched the notch in the last few seconds, so its reply line is
    /// still fresh enough to read before the typed examples return.
    private var recentChat: Bool {
        guard let updated = chat.updatedAt, updated > 0 else { return false }
        let stamp = updated > 1_000_000_000_000 ? updated : updated * 1000
        return Date().timeIntervalSince1970 * 1000 - stamp < 25_000
    }

    private var doneLabel: String {
        guard let done = chat.done, let at = done.at, at > 0 else { return "" }
        guard Date().timeIntervalSince1970 * 1000 - at < 6000 else { return "" }
        let text = (done.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? "Done" : text
    }

    /// What the user said: the live partial, then the heard transcript, then
    /// the voice turn's user text.
    private var speechText: String {
        let partial = (live?.partial ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !partial.isEmpty { return partial }
        let transcript = (live?.transcript ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !transcript.isEmpty { return transcript }
        if chatVoice || recentChat {
            let user = chatMessages.last(where: { $0.role == "user" })?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !user.isEmpty { return user }
        }
        return ""
    }

    /// What Lantas says back: the live reply, then the spoken line, then the
    /// answer the app streamed into the notch snapshot.
    private var replyText: String {
        let reply = (live?.reply ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !reply.isEmpty { return reply }
        let spoken = (live?.spoken ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !spoken.isEmpty { return spoken }
        if chatVoice || recentChat {
            let assistant = chatMessages.last(where: { $0.role == "assistant" })?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !assistant.isEmpty { return assistant }
        }
        return ""
    }

    private func stepPhrase(_ step: LantasStep) -> String {
        let label = step.label.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = label.isEmpty ? lantasStepKindName(step.kind) : label
        return lantasStepPhrase(verb: step.verb, target: step.target, fallback: fallback)
    }

    /// The one line in the box when the user is not typing: what the user
    /// said, what Lantas says back, or what it is doing right now
    /// ("Opening Chrome", "Thinking…").
    private var statusText: String? {
        if voiceOn {
            if let step = runningStep { return stepPhrase(step) }
            if replyAt > heardAt, !replyText.isEmpty { return replyText }
            if !speechText.isEmpty { return speechText }
            if thinking { return "Thinking…" }
            if !replyText.isEmpty { return replyText }
            return (live?.status ?? "").lowercased() == "dictating" ? "Dictating…" : "Listening…"
        }
        if thinking {
            if let step = runningStep { return stepPhrase(step) }
            return "Thinking…"
        }
        if !chatError.isEmpty { return chatError }
        if !replyText.isEmpty && recentChat { return replyText }
        if !doneLabel.isEmpty { return doneLabel }
        return nil
    }

    private var orbState: String {
        lantasOrbState(
            listening: (liveListening || voiceOn) && !thinking,
            busy: thinking,
            step: runningStep,
            done: !doneLabel.isEmpty && !thinking
        )
    }

    private var isErrorLine: Bool {
        !chatError.isEmpty && !voiceOn && !thinking
    }

    var body: some View {
        Group {
            if let approval = bridge.approval {
                approvalPane(approval)
            } else {
                aiBar
            }
        }
        .padding(.horizontal, 4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onReceive(Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()) { _ in
            tick &+= 1
        }
        .onChange(of: speechText) { _, next in
            if !next.isEmpty { heardAt = Date() }
        }
        .onChange(of: replyText) { _, next in
            if !next.isEmpty { replyAt = Date() }
        }
    }

    // MARK: - One-line AI bar

    private var aiBar: some View {
        HStack(spacing: 6) {
            Button {
                toggleMic()
            } label: {
                LantasOrbView(size: 20, state: orbState)
                    .frame(width: 28, height: 28)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help(voiceOn ? "Turn the microphone off" : "Turn the microphone on")

            inputArea
                .frame(maxWidth: .infinity, alignment: .leading)

            if chatStreaming && !voiceOn {
                Button {
                    LantasBridge.cancelChat()
                } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .frame(width: 24, height: 24)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help("Stop")
            }

            modelMenu
        }
        .padding(.leading, 5)
        .padding(.trailing, 5)
        .frame(height: 34)
        // Ink only on the pure black notch: no rounded bar behind the line.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        .padding(.bottom, 2)
    }

    @ViewBuilder
    private var inputArea: some View {
        let line = statusText
        if typedCommand.isEmpty && !typingFocused, let line {
            Button {
                focusNotchWindow()
                DispatchQueue.main.async { typingFocused = true }
            } label: {
                HStack(spacing: 6) {
                    if thinking && !voiceOn, let step = runningStep {
                        LantasAppIcon(app: step.app, symbol: step.symbol ?? lantasStepIcon(step.kind), size: 15)
                    }
                    Text(line)
                        .font(.system(size: 12, weight: (thinking || voiceOn) ? .medium : .regular))
                        .foregroundStyle(
                            isErrorLine
                                ? LantasVoiceStyle.red.opacity(0.92)
                                : Color.white.opacity(voiceOn ? 0.94 : 0.84)
                        )
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            ZStack(alignment: .leading) {
                if typedCommand.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    LantasTypingText(fontSize: 12, color: Color.white.opacity(0.42))
                }
                TextField("", text: $typedCommand)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12, weight: .regular))
                    .foregroundStyle(Color.white.opacity(0.95))
                    .lineLimit(1)
                    .focused($typingFocused)
                    .simultaneousGesture(
                        TapGesture().onEnded {
                            focusNotchWindow()
                            DispatchQueue.main.async { typingFocused = true }
                        }
                    )
                    .onSubmit { sendTyped() }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Model picker

    private var currentModelID: String {
        let provider = (live?.provider ?? chat.provider ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let model = (live?.model ?? chat.model ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return "\(provider)/\(model)"
    }

    private var modelLabel: String {
        let model = (chat.model ?? live?.model ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !model.isEmpty else { return "Model" }
        if let slash = model.lastIndex(of: "/") {
            return String(model[model.index(after: slash)...])
        }
        return model
    }

    private func modelGroups(_ routes: [LantasRoute]) -> [LantasModelGroup] {
        var order: [String] = []
        var map: [String: [LantasRoute]] = [:]
        for route in routes {
            let raw = (route.providerName ?? route.provider ?? "Models").trimmingCharacters(in: .whitespacesAndNewlines)
            let key = raw.isEmpty ? "Models" : raw
            if map[key] == nil {
                order.append(key)
                map[key] = []
            }
            map[key]?.append(route)
        }
        return order.map { LantasModelGroup(id: $0, name: $0, routes: map[$0] ?? []) }
    }

    private var modelMenu: some View {
        let groups = modelGroups(live?.routes ?? [])
        let current = currentModelID
        return Menu {
            if groups.isEmpty {
                Text("No models connected")
            } else {
                ForEach(groups) { group in
                    Section(group.name) {
                        ForEach(group.routes) { route in
                            Button {
                                LantasBridge.selectLiveModel(route)
                            } label: {
                                if route.id == current {
                                    Label(route.model, systemImage: "checkmark")
                                } else {
                                    Text(route.model)
                                }
                            }
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 2) {
                Text(modelLabel)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.5))
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: 96, alignment: .trailing)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8.5, weight: .bold))
                    .foregroundStyle(Color.white.opacity(0.55))
            }
            .padding(.horizontal, 7)
            .frame(height: 26)
            .contentShape(Capsule())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Change the model")
    }

    private func toggleMic() {
        if voiceOn {
            LantasBridge.stopVoice()
        } else {
            typingFocused = false
            LantasBridge.startVoice()
        }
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
        typingFocused = false
        // Typed messages go to the main Lantas app, which runs them with the
        // full tool set. Voice goes through Lantas Live (the orb).
        LantasBridge.sendChatCommand(text)
    }

    // MARK: - Waiting approval bubble

    private func approvalPane(_ approval: LantasApproval) -> some View {
        ScrollView(.vertical, showsIndicators: false) {
            LantasApprovalBubbleView(approval: approval)
                .padding(.horizontal, 4)
                .padding(.top, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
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

    /// Official brand logos compiled into the helper's asset catalog (rendered
    /// from the SVG logos shipped in the Lantas app). Used for connected apps
    /// that have no Mac app of their own, such as Gmail.
    static let brandAssets: [String: String] = [
        "gmail": "BrandGmail",
        "drive": "BrandDrive",
        "googledrive": "BrandDrive",
        "google-drive": "BrandDrive",
        "slack": "BrandSlack",
        "notion": "BrandNotion",
        "linear": "BrandLinear",
        "github": "BrandGithub",
        "figma": "BrandFigma",
        "vercel": "BrandVercel",
        "chrome": "BrandChrome",
        "browser": "BrandChrome",
        "calendar": "BrandCalendar",
        "maps": "BrandMaps",
        "docs": "BrandDocs",
        "google": "BrandGoogle",
    ]

    static func brandImage(for app: String?) -> NSImage? {
        let key = (app ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let asset = brandAssets[key] else { return nil }
        return NSImage(named: NSImage.Name(asset)) ?? Bundle.main.image(forResource: asset)
    }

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
        // No Mac app for this name: show the official brand logo compiled into
        // the asset catalog (Gmail, Notion, Linear, GitHub…) when there is one.
        if let brand = brandImage(for: key) { return brand }
        return nil
    }

    static func tile(for app: String?, symbol: String?) -> (colors: [Color], symbol: String, ink: Color) {
        let key = (app ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch key {
        case "gmail":
            return ([Color.white.opacity(0.96), Color.white.opacity(0.86)], "envelope.fill", Color(red: 0.90, green: 0.24, blue: 0.20))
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

/// The thinking orb from Jakubantalik/thinking-orbs (MIT), ported to SwiftUI
/// in LantasThinkingOrbView.swift. It replaces the old liquid orb and mascot:
/// the notch only shows this dotted orb.
struct LantasOrbView: View {
    var size: CGFloat = 24
    var state: String = "breathing"

    var body: some View {
        LantasThinkingOrb(state: state, size: size)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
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
        // Hairline outline only: a card on the black surface must not add a
        // block of a different black.
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Color.white.opacity(0.14), lineWidth: 0.7)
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
                                            .fill(Color.clear)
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
                            .overlay(Capsule().stroke(Color.white.opacity(0.24), lineWidth: 0.8))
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
            withAnimation(.interactiveSpring(response: 0.38, dampingFraction: 0.8, blendDuration: 0)) {
                vm.open()
            }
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
            .background(Capsule().fill(Color.black))
            .overlay(Capsule().stroke(Color.white.opacity(0.14), lineWidth: 0.7))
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
        // Flat black card with a hairline edge: no blue-black gradient block
        // over the notch.
        .overlay(
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .stroke(Color.white.opacity(0.16), lineWidth: 0.9)
        )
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
                        : AnyShapeStyle(Color.clear)
                )
            )
            .overlay(
                Capsule().stroke(
                    primary ? Color.clear : Color.white.opacity(0.24),
                    lineWidth: 0.8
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
                            .overlay(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .stroke(Color.white.opacity(0.18), lineWidth: 0.8)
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

/// Picks the thinking-orbs animation for what Lantas is doing right now:
/// listening, searching, browsing, reading, writing, working or thinking.
func lantasOrbState(listening: Bool, busy: Bool, step: LantasStep?, done: Bool = false) -> String {
    if listening { return "listening" }
    if let step {
        let kind = step.kind.lowercased()
        let phrase = "\(step.verb ?? "") \(step.target ?? "") \(step.label)".lowercased()
        if kind.contains("search") || kind.contains("find") || kind.contains("grep")
            || phrase.contains("search") || phrase.contains("find") || phrase.contains("dig") {
            return "searching"
        }
        if kind.contains("browser") || kind.contains("web") || kind.contains("fetch") || kind.contains("navigate")
            || phrase.contains("brows") || phrase.contains("navigat") || phrase.contains("open") {
            return "connecting"
        }
        if kind.contains("read") || kind.contains("list") { return "weaving" }
        if kind.contains("edit") || kind.contains("write") || kind.contains("patch") || kind.contains("deliver") { return "composing" }
        return "working"
    }
    if busy { return "breathing" }
    if done { return "solving" }
    return "breathing"
}

/// The collapsed Lantas pill, drawn inside the closed notch shape: the
/// thinking orb on the left of the camera cutout and one line on the right:
/// what the user says, the current step ("Opening Chrome"), "Thinking…", a
/// fresh "Done", or a typed example. It shows while Lantas works (from the
/// notch or from a chat prompt in the Lantas window) and leaves when idle.
struct LantasCollapsedNotchView: View {
    @ObservedObject private var bridge = LantasBridge.shared
    @ObservedObject private var coordinator = BoringViewCoordinator.shared
    @EnvironmentObject var vm: BoringViewModel
    @State private var tick = 0
    @State private var heardAt = Date.distantPast
    @State private var replyAt = Date.distantPast
    /// Width of one wing of the pill. Both wings share it so the black
    /// camera gap stays centered on the real notch.
    @State private var wing: CGFloat = 28

    /// True while the collapsed notch has something live to show: voice, a
    /// running turn or computer use, or a fresh Done line. ContentView reads
    /// this with its half-second clock to slide the pill in and out.
    static var hasActivity: Bool {
        let bridge = LantasBridge.shared
        let chat = bridge.chat
        let live = bridge.state.live
        if chat.voice == true || chat.streaming == true { return true }
        if (bridge.state.agents ?? []).contains(where: { $0.running }) { return true }
        if let live, let at = live.updatedAt, at > 0, Date().timeIntervalSince1970 - at < 12 {
            if live.streaming == true { return true }
            let phase = (live.phase ?? "").lowercased()
            if ["listening", "thinking", "acting", "confirming"].contains(phase) { return true }
            if (live.steps ?? []).contains(where: { $0.state == "run" }) { return true }
        }
        if let done = chat.done, let at = done.at, at > 0,
           Date().timeIntervalSince1970 * 1000 - at < 6000 { return true }
        return false
    }

    private var live: LantasLive? { bridge.state.live }
    private var chat: LantasChatState { bridge.chat }
    private var phase: String { (live?.phase ?? "").lowercased() }

    private var helperLive: Bool {
        guard let at = live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 12
    }

    private var listenFresh: Bool {
        guard let at = live?.activityAt ?? live?.updatedAt, at > 0 else { return false }
        return Date().timeIntervalSince1970 - at < 10
    }

    private var liveListening: Bool {
        guard helperLive, live?.paused != true else { return false }
        if phase == "listening" { return listenFresh }
        let status = (live?.status ?? "").lowercased()
        return (status == "listening" || status == "dictating") && listenFresh
    }

    private var voiceOn: Bool { chat.voice == true || liveListening }

    private var runningStep: LantasStep? {
        if let step = (bridge.state.agents ?? []).first(where: { $0.running })?.steps?.last(where: { $0.state == "run" }) {
            return step
        }
        return (live?.steps ?? []).last(where: { $0.state == "run" })
    }

    private var agentRunning: Bool {
        (bridge.state.agents ?? []).contains(where: { $0.running })
    }

    private var thinking: Bool {
        if runningStep != nil { return true }
        if agentRunning { return true }
        if chat.streaming == true && !voiceOn { return true }
        if helperLive {
            if live?.streaming == true && !liveListening { return true }
            if phase == "thinking" || phase == "acting" { return true }
        }
        if voiceOn && replyAt > heardAt && chat.streaming == true { return true }
        return false
    }

    private var busy: Bool { thinking }

    private var doneLabel: String {
        guard let done = chat.done, let at = done.at, at > 0 else { return "" }
        guard Date().timeIntervalSince1970 * 1000 - at < 6000 else { return "" }
        let text = (done.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? "Done" : text
    }

    private var speechText: String {
        let partial = (live?.partial ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !partial.isEmpty { return partial }
        let transcript = (live?.transcript ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !transcript.isEmpty { return transcript }
        if chat.voice == true || chat.streaming == true {
            let user = (chat.messages ?? []).last(where: { $0.role == "user" })?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !user.isEmpty { return user }
        }
        return ""
    }

    private var replyText: String {
        let reply = (live?.reply ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !reply.isEmpty { return reply }
        let spoken = (live?.spoken ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !spoken.isEmpty { return spoken }
        if chat.voice == true {
            let assistant = (chat.messages ?? []).last(where: { $0.role == "assistant" })?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !assistant.isEmpty { return assistant }
        }
        return ""
    }

    private func stepPhrase(_ step: LantasStep) -> String {
        let label = step.label.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = label.isEmpty ? lantasStepKindName(step.kind) : label
        return lantasStepPhrase(verb: step.verb, target: step.target, fallback: fallback)
    }

    private var lineText: String? {
        if voiceOn {
            if let step = runningStep { return stepPhrase(step) }
            if replyAt > heardAt, !replyText.isEmpty { return replyText }
            if !speechText.isEmpty { return speechText }
            if thinking { return "Thinking…" }
            if !replyText.isEmpty { return replyText }
            return (live?.status ?? "").lowercased() == "dictating" ? "Dictating…" : "Listening…"
        }
        if thinking {
            if let step = runningStep { return stepPhrase(step) }
            return "Thinking…"
        }
        if !doneLabel.isEmpty { return doneLabel }
        return nil
    }

    private var orbState: String {
        lantasOrbState(
            listening: (liveListening || voiceOn) && !thinking,
            busy: thinking,
            step: runningStep,
            done: !doneLabel.isEmpty && !thinking
        )
    }

    var body: some View {
        HStack(spacing: 0) {
            // Left wing: the orb only. Both wings get the same measured width
            // (see the hidden copy below), so the black camera gap stays
            // centered under the real notch and the pill fits its content.
            Color.clear
                .frame(width: wing, height: max(vm.effectiveClosedNotchHeight, 34))
                .overlay(alignment: .leading) {
                    orbButton
                }

            // The camera notch area: black and empty. A click here opens the
            // notch like the orb does.
            Rectangle()
                .fill(Color.black)
                .frame(width: vm.closedNotchSize.width)

            rightCluster
                .frame(width: wing, alignment: .trailing)
        }
        .frame(height: max(vm.effectiveClosedNotchHeight, 34))
        // Size to the content: no empty space on either side of the label.
        .fixedSize(horizontal: true, vertical: false)
        // Empty parts of the pill (the margins around the buttons) open the
        // notch too. The background sits behind the buttons, so the Stop
        // button keeps its own click and never expands the notch by mistake.
        .background(
            Color.black
                .contentShape(Rectangle())
                .onTapGesture {
                    openDeck()
                }
        )
        // A hidden copy of the right side, measured without taking any room,
        // tells the left wing how wide to be. With "Done" the pill is only as
        // wide as Done and the orb need.
        .background(
            rightCluster
                .fixedSize(horizontal: true, vertical: false)
                .hidden()
                .background(
                    GeometryReader { proxy in
                        Color.clear.preference(key: LantasPillWingKey.self, value: proxy.size.width)
                    }
                )
        )
        .onPreferenceChange(LantasPillWingKey.self) { width in
            let next = max(28, ceil(width))
            if abs(next - wing) > 0.5 { wing = next }
        }
        .contentShape(Rectangle())
        // Hovering the Thinking/Done pill opens the normal notch; no click is
        // needed.
        .onHover { hovering in
            guard hovering, vm.notchState == .closed, Defaults[.openNotchOnHover] else { return }
            openDeck()
        }
        .onReceive(Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()) { _ in
            tick &+= 1
        }
        .onChange(of: speechText) { _, next in
            if !next.isEmpty { heardAt = Date() }
        }
        .onChange(of: replyText) { _, next in
            if !next.isEmpty { replyAt = Date() }
        }
    }

    /// Orb on the left wing: opens the normal notch.
    private var orbButton: some View {
        Button {
            openDeck()
        } label: {
            LantasOrbView(size: 22, state: orbState)
                .overlay(alignment: .bottomTrailing) {
                    if voiceOn && !thinking {
                        Image(systemName: "mic.fill")
                            .font(.system(size: 6.5, weight: .bold))
                            .foregroundStyle(Color.black.opacity(0.9))
                            .frame(width: 13, height: 13)
                            .background(Circle().fill(Color.white.opacity(0.95)))
                            .offset(x: 2, y: 2)
                    }
                }
                .padding(.leading, 6)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Open Lantas")
    }

    /// The status label and the Stop or open button. It is exactly as wide as
    /// its content, so no empty room sits between the label and the buttons.
    private var rightCluster: some View {
        HStack(spacing: 4) {
            Button {
                openDeck()
            } label: {
                HStack(spacing: 4) {
                    if thinking && !voiceOn, let step = runningStep {
                        LantasAppIcon(app: step.app, symbol: step.symbol ?? lantasStepIcon(step.kind), size: 14)
                    }
                    if let line = lineText {
                        Text(line)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Color.white.opacity(0.92))
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(maxWidth: 112, alignment: .leading)
                            .fixedSize(horizontal: true, vertical: false)
                    } else {
                        LantasTypingText(fontSize: 12, color: Color.white.opacity(0.66))
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Open Lantas")

            if voiceOn || thinking {
                Button {
                    if voiceOn {
                        LantasBridge.stopVoice()
                    } else {
                        LantasBridge.cancelChat()
                    }
                } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.9))
                        .frame(width: 22, height: 22)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .help(voiceOn ? "Stop the microphone" : "Stop")
            } else {
                Button {
                    openDeck()
                } label: {
                    Image(systemName: "chevron.up")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.4))
                        .frame(width: 18, height: 18)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Open the notch")
            }
        }
        .padding(.trailing, 6)
        .fixedSize(horizontal: true, vertical: false)
    }

    private func openDeck() {
        // Open the normal notch (Home: media, tabs, clipboard). The AI tab is
        // one click away in the tab bar.
        coordinator.lantasAIBar = false
        if coordinator.currentView == .coucou {
            coordinator.currentView = .home
        }
        // The same soft spring the notch itself uses, so the pill opens the
        // notch smoothly instead of snapping.
        withAnimation(.interactiveSpring(response: 0.38, dampingFraction: 0.8, blendDuration: 0)) {
            vm.open()
        }
    }
}

/// Width of the right side of the collapsed pill, used to give both wings the
/// same width.
private struct LantasPillWingKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}
