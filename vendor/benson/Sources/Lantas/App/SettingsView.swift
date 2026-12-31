import AppKit
import AVFoundation
import Speech
import SwiftUI

/// Lantas Live settings, in the Lantas look: neutral graphite, one soft blue
/// accent, short sections and no walls of Benson-era cards.
///
/// The model is owned by Lantas. Lantas writes it to
/// `~/.lantas/live/config.json`; this panel shows what is synced, the voice
/// switches, and the real macOS permission status with one-tap Allow buttons.
public struct SettingsView: View {
    @ObservedObject var appState: AppState
    private let onOpenNotchBar: (() -> Void)?
    private let onRerunSetup: (() -> Void)?
    private let onQuit: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme

    public init(
        appState: AppState = .shared,
        onOpenNotchBar: (() -> Void)? = nil,
        onRerunSetup: (() -> Void)? = nil,
        onQuit: (() -> Void)? = nil
    ) {
        self.appState = appState
        self.onOpenNotchBar = onOpenNotchBar
        self.onRerunSetup = onRerunSetup
        self.onQuit = onQuit
    }

    public var body: some View {
        let p = LantasPalette(isDark: colorScheme == .dark)
        let config = LiveSyncConfig.load()
        VStack(alignment: .leading, spacing: 11) {
            header(p)
            modelCard(config, p)
            voiceCard(p)
            permissionsCard(p)
            Spacer(minLength: 0)
            footer(p)
        }
        .padding(16)
        .frame(width: 420, height: 556, alignment: .topLeading)
        .background(p.background)
        .onAppear {
            appState.refreshKeychainStatus()
            refreshPermissions()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refreshPermissions()
        }
        .task {
            try? await Task.sleep(nanoseconds: 40_000_000)
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_500_000_000)
                if !appState.permissions.microphone || !appState.permissions.accessibility
                    || !appState.permissions.screenRecording || !appState.permissions.speechRecognition {
                    refreshPermissions()
                }
            }
        }
    }

    // MARK: - Header

    private var statusLabel: String {
        if !appState.isWakeListeningEnabled { return "Paused" }
        switch appState.phase {
        case .sleeping: return "Ready"
        case .listening: return "Listening"
        case .thinking: return "Thinking"
        case .acting: return "Working"
        case .confirming: return "Needs you"
        case .error: return "Needs attention"
        }
    }

    private var statusDotColor: Color {
        if !appState.isWakeListeningEnabled { return Color.secondary.opacity(0.7) }
        switch appState.phase {
        case .sleeping: return Color(red: 0.5, green: 0.82, blue: 0.55)
        case .error: return Color(red: 0.94, green: 0.62, blue: 0.4)
        default: return Color(red: 0.541, green: 0.706, blue: 0.973)
        }
    }

    private var mood: String {
        switch appState.phase {
        case .thinking, .acting: return "working"
        case .error: return "idle"
        default: return "idle"
        }
    }

    private func header(_ p: LantasPalette) -> some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(p.accentSoft)
                LantasMascotView(palette: nil, characters: true, mood: mood, size: 26)
            }
            .frame(width: 38, height: 38)

            VStack(alignment: .leading, spacing: 1) {
                Text("Lantas Live")
                    .font(.system(size: 18, weight: .semibold, design: .serif))
                    .foregroundStyle(p.ink)
                Text("Computer control, on your terms")
                    .font(.system(size: 11))
                    .foregroundStyle(p.muted)
            }

            Spacer(minLength: 6)

            HStack(spacing: 5) {
                Circle()
                    .fill(statusDotColor)
                    .frame(width: 6, height: 6)
                Text(statusLabel)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(p.muted)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(Capsule().fill(p.track))

            if let onOpenNotchBar {
                Button(action: onOpenNotchBar) {
                    Image(systemName: "rectangle.topthird.inset.filled")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(p.muted)
                        .frame(width: 26, height: 26)
                        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(p.track))
                }
                .buttonStyle(.plain)
                .help(appState.commandShortcut.name.map { "Open the Lantas bar (\($0))" } ?? "Open the Lantas bar")
                .accessibilityLabel("Open the Lantas bar")
            }
        }
    }

    // MARK: - Model

    private func modelCard(_ config: LiveSyncConfig?, _ p: LantasPalette) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                sectionLabel("MODEL", p)
                Spacer()
                if config != nil {
                    HStack(spacing: 4) {
                        Circle().fill(p.accent).frame(width: 5, height: 5)
                        Text("Synced from Lantas")
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(p.accent)
                    }
                }
            }

            if let config {
                HStack(spacing: 10) {
                    iconTile("sparkle", p)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(config.displayProviderName)
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(p.muted)
                        Text(config.trimmedModel)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(p.ink)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .help(config.trimmedModel)
                    }
                    Spacer(minLength: 4)
                    if let count = config.models?.count, count > 0 {
                        Text("\(count) models")
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(p.faint)
                    }
                }
                Text("Lantas Live uses the model and key you chose in Lantas. Change it there; it applies on the next request.")
                    .font(.system(size: 10.5))
                    .foregroundStyle(p.faint)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                HStack(spacing: 10) {
                    iconTile("sparkle", p)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("No model synced yet")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(p.ink)
                        Text("Open Lantas, choose a model in the composer, then open Lantas Live again.")
                            .font(.system(size: 10.5))
                            .foregroundStyle(p.muted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(p.card))
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(p.cardStroke, lineWidth: 0.8)
        )
    }

    // MARK: - Voice

    private var spokenBinding: Binding<Bool> {
        Binding(
            get: { appState.voiceReplyChoice != .off },
            set: { on in
                appState.voiceReplyChoice = on ? .system : .off
            }
        )
    }

    private var listeningBinding: Binding<Bool> {
        Binding(
            get: { appState.isWakeListeningEnabled },
            set: { enabled in setListening(enabled) }
        )
    }

    private func voiceCard(_ p: LantasPalette) -> some View {
        VStack(spacing: 0) {
            toggleRow(
                icon: "speaker.wave.2.fill",
                title: "Spoken replies",
                detail: "Read answers aloud with the macOS voice chosen in Lantas",
                isOn: spokenBinding,
                p
            )
            Rectangle().fill(p.cardStroke).frame(height: 1).padding(.leading, 46)
            toggleRow(
                icon: "waveform",
                title: "Wake word listening",
                detail: "Say “\(appState.wakeWord)” to talk to Lantas Live",
                isOn: listeningBinding,
                p
            )
        }
        .padding(.vertical, 3)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(p.card))
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(p.cardStroke, lineWidth: 0.8)
        )
    }

    private func toggleRow(
        icon: String,
        title: String,
        detail: String,
        isOn: Binding<Bool>,
        _ p: LantasPalette
    ) -> some View {
        HStack(spacing: 10) {
            iconTile(icon, p)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(p.ink)
                Text(detail)
                    .font(.system(size: 10.5))
                    .foregroundStyle(p.faint)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 6)
            Toggle("", isOn: isOn)
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.small)
                .tint(p.accent)
                .accessibilityLabel(title)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    // MARK: - Permissions

    private func permissionsCard(_ p: LantasPalette) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                sectionLabel("PERMISSIONS", p)
                Spacer()
                Button(action: refreshPermissions) {
                    Text("Refresh")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(p.muted)
                }
                .buttonStyle(.plain)
                .help("Check the macOS permission switches again")
            }
            .padding(.bottom, 4)

            permissionRow(
                title: "Microphone",
                detail: "Hear your voice and the wake word",
                ok: appState.permissions.microphone,
                action: allowMicrophone,
                p
            )
            rowDivider(p)
            permissionRow(
                title: "Accessibility",
                detail: "Click, type and scroll for you",
                ok: appState.permissions.accessibility,
                action: allowAccessibility,
                p
            )
            rowDivider(p)
            permissionRow(
                title: "Screen Recording",
                detail: "See the screen when a task needs it",
                ok: appState.permissions.screenRecording,
                action: allowScreen,
                p
            )
            rowDivider(p)
            permissionRow(
                title: "Speech Recognition",
                detail: "Turn your voice into text",
                ok: appState.permissions.speechRecognition,
                action: allowSpeech,
                p
            )

            if let note = appState.micFailureNote, !note.isEmpty {
                Text(note)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Color(red: 0.94, green: 0.64, blue: 0.38))
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 6)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 13, style: .continuous).fill(p.card))
        .overlay(
            RoundedRectangle(cornerRadius: 13, style: .continuous)
                .strokeBorder(p.cardStroke, lineWidth: 0.8)
        )
    }

    private func rowDivider(_ p: LantasPalette) -> some View {
        Rectangle()
            .fill(p.cardStroke)
            .frame(height: 1)
            .padding(.leading, 0)
    }

    private func permissionRow(
        title: String,
        detail: String,
        ok: Bool,
        action: @escaping () -> Void,
        _ p: LantasPalette
    ) -> some View {
        HStack(spacing: 9) {
            Circle()
                .fill(ok ? Color(red: 0.5, green: 0.82, blue: 0.55) : p.faint.opacity(0.6))
                .frame(width: 6, height: 6)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(p.ink)
                Text(ok ? "Allowed" : detail)
                    .font(.system(size: 10.5))
                    .foregroundStyle(p.faint)
                    .lineLimit(1)
            }
            Spacer(minLength: 6)
            if ok {
                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(p.ok)
            } else {
                Button(action: action) {
                    Text("Allow")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(p.accentInk)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(p.accent))
                }
                .buttonStyle(.plain)
                .help("Allow \(title)")
                .accessibilityLabel("Allow \(title) permission")
            }
        }
        .padding(.vertical, 6)
    }

    // MARK: - Footer

    private var versionText: String {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        return "Lantas Live \(version ?? "1.0")"
    }

    private func footer(_ p: LantasPalette) -> some View {
        HStack(spacing: 12) {
            Text(versionText)
                .font(.system(size: 10.5))
                .foregroundStyle(p.faint)
            Spacer(minLength: 0)
            if let onRerunSetup {
                Button("Setup") { onRerunSetup() }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(p.muted)
                    .help("Open the Lantas Live setup pages again")
            }
            Button(action: quitApp) {
                HStack(spacing: 5) {
                    Image(systemName: "power")
                        .font(.system(size: 10, weight: .semibold))
                    Text("Quit")
                        .font(.system(size: 11, weight: .semibold))
                }
                .foregroundStyle(p.ink)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(p.track))
            }
            .buttonStyle(.plain)
            .help("Quit Lantas Live")
        }
        .padding(.top, 2)
    }

    // MARK: - Shared pieces

    private func sectionLabel(_ text: String, _ p: LantasPalette) -> some View {
        Text(text)
            .font(.system(size: 10, weight: .semibold, design: .rounded))
            .tracking(0.9)
            .foregroundStyle(p.faint)
    }

    private func iconTile(_ symbol: String, _ p: LantasPalette) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 11.5, weight: .semibold))
            .foregroundStyle(p.accent)
            .frame(width: 26, height: 26)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(p.accentSoft))
    }

    private func quitApp() {
        if let onQuit {
            onQuit()
        } else {
            WakeAndSTTManager.shared.stopListening()
            NSApplication.shared.terminate(nil)
        }
    }

    // MARK: - Listening

    private func setListening(_ enabled: Bool) {
        appState.isWakeListeningEnabled = enabled
        appState.isListeningPausedForLock = false
        if enabled {
            let micStatus = AVCaptureDevice.authorizationStatus(for: .audio)
            switch micStatus {
            case .authorized:
                appState.micFailureNote = nil
                WakeAndSTTManager.shared.startListening()
            case .notDetermined:
                appState.micFailureNote = "Microphone access is needed before Lantas Live can listen."
                Task { @MainActor in
                    let perms = await WakeAndSTTManager.shared.requestPermissions()
                    refreshPermissions()
                    if perms.mic {
                        appState.micFailureNote = nil
                        if appState.isWakeListeningEnabled {
                            WakeAndSTTManager.shared.startListening()
                        }
                    } else {
                        appState.micFailureNote = "Microphone permission is off. Allow Lantas Live in System Settings → Privacy & Security → Microphone."
                    }
                }
            case .denied, .restricted:
                appState.permissions.microphone = false
                appState.micFailureNote = "Microphone permission is off. Allow Lantas Live in System Settings → Privacy & Security → Microphone."
            @unknown default:
                appState.micFailureNote = "Microphone permission is unavailable. Check System Settings → Privacy & Security → Microphone."
            }
        } else {
            appState.micFailureNote = nil
            WakeAndSTTManager.shared.stopListening()
        }
    }

    // MARK: - Permissions

    private func openPrivacy(_ anchor: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") {
            NSWorkspace.shared.open(url)
        }
    }

    private func allowMicrophone() {
        let status = AVCaptureDevice.authorizationStatus(for: .audio)
        if status == .denied || status == .restricted {
            appState.micFailureNote = "Microphone permission is off. Allow Lantas Live in System Settings → Privacy & Security → Microphone."
            openPrivacy("Privacy_Microphone")
        } else {
            Task { @MainActor in
                _ = await WakeAndSTTManager.shared.requestPermissions()
                refreshPermissions()
            }
        }
        refreshSoon()
    }

    private func allowSpeech() {
        let status = SFSpeechRecognizer.authorizationStatus()
        if status == .denied || status == .restricted {
            openPrivacy("Privacy_SpeechRecognition")
        } else {
            Task { @MainActor in
                _ = await WakeAndSTTManager.shared.requestSpeechPermission()
                refreshPermissions()
            }
        }
        refreshSoon()
    }

    private func allowAccessibility() {
        _ = AccessibilityEngine.shared.isTrusted(prompt: true)
        openPrivacy("Privacy_Accessibility")
        refreshSoon()
    }

    private func allowScreen() {
        _ = ScreenVisionEngine.shared.requestScreenRecordingPermission()
        openPrivacy("Privacy_ScreenCapture")
        refreshSoon()
    }

    private func refreshSoon() {
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 900_000_000)
            refreshPermissions()
        }
    }

    private func refreshPermissions() {
        let wasMic = appState.permissions.microphone
        let wasSpeech = appState.permissions.speechRecognition
        let micGranted = AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        let speechGranted = SFSpeechRecognizer.authorizationStatus() == .authorized
        appState.permissions.microphone = micGranted
        appState.permissions.speechRecognition = speechGranted
        if micGranted && !wasMic {
            appState.micFailureNote = nil
        }
        let canUseEarlybirdOnly = EarlybirdLocalSTT.isAvailableOnDisk()
            && appState.sttMode.usesEarlybirdTriggerWhenAvailable
        if micGranted && (speechGranted || canUseEarlybirdOnly)
            && appState.isWakeListeningEnabled
            && !WakeAndSTTManager.shared.isRunning
            && (!wasMic || (!wasSpeech && speechGranted)) {
            WakeAndSTTManager.shared.startListening()
        }
        let axTrusted = AccessibilityEngine.shared.isTrusted(prompt: false)
        appState.permissions.accessibility = axTrusted
        appState.permissions.screenRecording = ScreenVisionEngine.shared.hasScreenRecordingPermission()
        if axTrusted {
            InputInjector.shared.startHardwareMonitor()
        }
        let shortcutsWork = InputInjector.tapShortcutsWork(
            health: InputInjector.shared.eventTapHealth,
            hasListenAccess: InputInjector.hasInputMonitoringAccess(),
            hasAccessibility: axTrusted
        )
        if appState.permissions.inputMonitoring != shortcutsWork {
            appState.permissions.inputMonitoring = shortcutsWork
        }
        appState.refreshMemoryUsage()
    }
}

/// The Lantas palette for the helper's settings panel: neutral graphite in
/// dark mode, plain white in light mode, and one soft blue accent.
private struct LantasPalette {
    let isDark: Bool

    var background: Color {
        isDark ? Color(red: 0.063, green: 0.064, blue: 0.071) : Color(red: 0.985, green: 0.985, blue: 0.98)
    }

    var card: Color {
        isDark ? Color(red: 0.106, green: 0.110, blue: 0.122) : Color.white
    }

    var cardStroke: Color {
        isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.09)
    }

    var ink: Color {
        isDark ? Color.white.opacity(0.94) : Color.black.opacity(0.88)
    }

    var muted: Color {
        isDark ? Color.white.opacity(0.56) : Color.black.opacity(0.54)
    }

    var faint: Color {
        isDark ? Color.white.opacity(0.38) : Color.black.opacity(0.42)
    }

    var accent: Color {
        isDark ? Color(red: 0.541, green: 0.706, blue: 0.973) : Color(red: 0.231, green: 0.443, blue: 0.847)
    }

    var accentInk: Color {
        isDark ? Color(red: 0.043, green: 0.102, blue: 0.2) : Color.white
    }

    var accentSoft: Color {
        accent.opacity(isDark ? 0.16 : 0.11)
    }

    var ok: Color {
        isDark ? Color(red: 0.5, green: 0.82, blue: 0.55) : Color(red: 0.17, green: 0.5, blue: 0.26)
    }

    var track: Color {
        isDark ? Color.white.opacity(0.075) : Color.black.opacity(0.055)
    }
}
