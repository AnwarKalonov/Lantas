import AppKit
import Combine
import SwiftUI

public extension Notification.Name {
    static let lantasSettingsPopoverClosed = Notification.Name("app.lantas.live.settingsPopoverClosed")
    static let lantasOpenSettingsPopover = Notification.Name("app.lantas.live.openSettingsPopover")
}

@MainActor
public final class LantasAppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private var statusItem: NSStatusItem?
    private var popover: NSPopover?
    private var cancellables: Set<AnyCancellable> = []
    private var memTimer: Task<Void, Never>?
    private var appBeforePopover: NSRunningApplication?
    private var parakeetUnloadTask: Task<Void, Never>?
    private var updateCheckTask: Task<Void, Never>?
    private var lockObservers: [NSObjectProtocol] = []
    private var wasListeningBeforeLock = false
    private var unlockResumeRetryTask: Task<Void, Never>?
    private var lantasLiveRequestTimer: Timer?

    /// Old Benson helpers and Lantas Live copies at another path keep
    /// listening and speaking in the background. One reply must have one voice,
    /// so stop every helper that is not this app.
    public static func stopStaleHelperInstances() {
        let ownPID = ProcessInfo.processInfo.processIdentifier
        let ownPath = Bundle.main.executableURL?.resolvingSymlinksInPath().path
        let ownBundleID = Bundle.main.bundleIdentifier ?? "app.lantas.live"
        for app in NSWorkspace.shared.runningApplications {
            guard app.processIdentifier != ownPID else { continue }
            let bundleID = app.bundleIdentifier ?? ""
            let path = app.executableURL?.resolvingSymlinksInPath().path
            let exe = path.map { ($0 as NSString).lastPathComponent } ?? ""
            if path != nil, path == ownPath { continue }
            let isOldBenson = bundleID == "com.kenveroworks.benson" || exe == "Benson"
            let isOtherHelper = bundleID == ownBundleID || exe == "LantasLive"
            if isOldBenson || isOtherHelper {
                app.terminate()
            }
        }
    }

    public func applicationDidFinishLaunching(_ notification: Notification) {
        let state = AppState.shared

        Self.stopStaleHelperInstances()
        LiveSyncRuntime.refreshIfNeeded(force: true)
        setupMenuBarAndPopover()
        HUDOverlayController.shared.start(appState: state)
        GeneratedImagePanelController.shared.start(appState: state)
        HUDOverlayController.shared.onReplyHoverChanged = { paused in
            AppState.shared.setReplyHoverPaused(paused)
        }
        StatusPillController.shared.start(appState: state)
        RestingTypeBarController.shared.start(appState: state)
        startLantasLiveRequestWatcher()

        // "Hey Lantas" opens the notch on its live view, the same way the
        // Control+Option talk keys do, so the steps show while it works.
        WakeAndSTTManager.shared.onWakeListeningStarted = {
            Task { @MainActor in
                if NotchCompanion.isNotchHelperRunning {
                    VoiceNotchSession.shared.notchOwnedByShortcut = true
                    VoiceNotchSession.shared.sawBusy = false
                    VoiceNotchSession.shared.lastBusyAt = Date()
                    NotchCompanion.openNotch(section: "live")
                }
            }
        }

        WakeAndSTTManager.shared.onCommandReady = { command, fromOpenSession in
            // A Control+Space turn carries where the pointer was when the keys
            // were released, so Lantas looks at what the user pointed at.
            let pointed = VoiceNotchSession.shared.takePointerContext()
            let spoken = pointed.isEmpty ? command : command + " " + pointed
            LantasOrchestrator.shared.handleUserCommand(spoken, fromOpenSession: fromOpenSession)
        }
        WakeAndSTTManager.shared.onSteeringNote = { note, fromOpenSession in
            LantasOrchestrator.shared.injectSteeringNote(note, fromOpenSession: fromOpenSession)
        }
        WakeAndSTTManager.shared.onSpeculativeTarget = { target in
            LantasOrchestrator.shared.handleSpeculativeTarget(target)
        }
        WakeAndSTTManager.shared.onSpeculativeDraftReady = { draft, fromOpenSession in
            LantasOrchestrator.shared.startSpeculativeDraft(draft, fromOpenSession: fromOpenSession)
        }
        WakeAndSTTManager.shared.onSpeculativeDraftCancelled = {
            LantasOrchestrator.shared.cancelSpeculativeDraft()
        }
        WakeAndSTTManager.shared.onSpeechOnset = {
            LantasOrchestrator.shared.prewarmActiveProvider()
        }
        WakeAndSTTManager.shared.onPerceptionWarmup = { partialCommand in
            LantasOrchestrator.shared.warmTurn1Perception(partialCommand: partialCommand)
        }
        WakeAndSTTManager.shared.onLiveDictationStart = { targetBox in
            LantasOrchestrator.shared.startLiveDictation(targetBox: targetBox)
        }
        WakeAndSTTManager.shared.onLiveDictationDelta = { delta in
            LantasOrchestrator.shared.appendLiveDictationDelta(delta)
        }
        WakeAndSTTManager.shared.onLiveDictationEnd = {
            LantasOrchestrator.shared.finishLiveDictation()
        }
        WakeAndSTTManager.shared.onLiveScroll = { step in
            LantasOrchestrator.shared.performLiveScroll(step)
        }
        WakeAndSTTManager.shared.onEmergencyStop = {
            LantasOrchestrator.shared.emergencyStop(reason: "Voice STOP received.")
        }
        WakeAndSTTManager.shared.onSleepListening = {
            LantasOrchestrator.shared.sleepListening()
        }
        WakeAndSTTManager.shared.onConfirmationDecision = { approved in
            SafetyGate.shared.resolveConfirmation(approved: approved)
        }
        WakeAndSTTManager.shared.onSmartDictationReady = { cleaned in
            LantasOrchestrator.shared.handleSmartDictation(cleaned)
        }
        WakeAndSTTManager.shared.onListeningVoiceLevel = { level in
            VoiceMeterState.shared.update(level)
        }

        Self.wireHardwareCallbacks()
        InputInjector.shared.updateHotkeys(
            notch: state.notchBarHotkey,
            abort: state.abortHotkey,
            pushToTalk: state.pushToTalkTrigger
        )
        InputInjector.shared.startHardwareMonitor()
        SileroVADController.shared.setEnabled(state.useSileroVAD)
        SmartTurnController.shared.setEnabled(state.useSmartTurn)

        SpeakerVerifierController.shared.onStateChanged = {
            let verifier = SpeakerVerifierController.shared
            let appState = AppState.shared
            appState.isSpeakerModelInstalled = verifier.isModelInstalled
            appState.isSpeakerEnrolled = verifier.isEnrolled
            appState.isSpeakerDownloading = verifier.isDownloading
            appState.speakerStatusNote = verifier.statusNote
        }
        SpeakerVerifierController.shared.setEnabled(state.useSpeakerVerification)

        SpeechEnhancerController.shared.onStateChanged = {
            let enhancer = SpeechEnhancerController.shared
            let appState = AppState.shared
            appState.isEnhancerModelInstalled = enhancer.isModelInstalled
            appState.isEnhancerDownloading = enhancer.isDownloading
            appState.enhancerStatusNote = enhancer.statusNote
        }
        SpeechEnhancerController.shared.setEnabled(state.useSpeechEnhancement)

        OpenAIClient.shared.useFastMode = state.useOpenAIFastMode
        OpenAIClient.shared.useWebSocketMode = state.useOpenAIWebSocket

        Task {
            // Skips Speech Recognition prompt when Earlybird is on disk (.earlybird/.parakeet)
            // and starts listening once required audio permissions are granted.
            _ = await WakeAndSTTManager.shared.requestPermissions()
            state.permissions.accessibility = AccessibilityEngine.shared.isTrusted(prompt: false)
            state.permissions.screenRecording = ScreenVisionEngine.shared.hasScreenRecordingPermission()
            state.refreshMemoryUsage()

            // Lantas Live has no setup window or API-key prompt of its own. The
            // provider, key, model, wake word, voice and commands are written by
            // the Lantas app to ~/.lantas/live/config.json during its own intro
            // and Settings → Lantas Live.
            LiveSyncRuntime.refreshIfNeeded(force: true)
            state.hasCompletedOnboarding = true
        }

        state.$phase
            .combineLatest(state.$isWakeListeningEnabled, state.$isSessionAwake, state.$activeWatcherSummary)
            .receive(on: RunLoop.main)
            .sink { [weak self] _, _, _, _ in
                self?.refreshMenuBarAppearance()
            }
            .store(in: &cancellables)

        // Keep the notch helper's Lantas tab in step with Lantas Live: phase,
        // status line, model and computer control state, with no top bar.
        state.$phase
            .combineLatest(state.$liveStatusText, state.$isSessionAwake, state.$isWakeListeningEnabled)
            .receive(on: RunLoop.main)
            .sink { _, _, _, _ in
                Task { @MainActor in
                    LiveNotchBridge.publish(state: AppState.shared)
                }
            }
            .store(in: &cancellables)

        // The menu bar also reflects things that used to be invisible: a mic that will not start,
        // the last error, an available update, and listening paused while the Mac is locked.
        state.$micFailureNote
            .combineLatest(state.$lastErrorSummary, state.$availableUpdateTag, state.$isListeningPausedForLock)
            .receive(on: RunLoop.main)
            .sink { [weak self] _, _, _, _ in
                self?.refreshMenuBarAppearance()
            }
            .store(in: &cancellables)

        // Voice pack download progress, refreshed at most once a second.
        state.$isParakeetDownloading
            .combineLatest(state.$parakeetDownloadFraction)
            .throttle(for: .seconds(1), scheduler: RunLoop.main, latest: true)
            .sink { [weak self] _, _ in
                self?.refreshMenuBarAppearance()
            }
            .store(in: &cancellables)

        // The keyboard confirm (Control+Option+Return) exists only while a confirmation is pending.
        state.$pendingConfirmation
            .map { $0 != nil }
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { pending in
                InputInjector.shared.setConfirmationHotkeysActive(pending)
            }
            .store(in: &cancellables)

        // A changed microphone preference restarts capture on the chosen device.
        state.$preferredInputDeviceUID
            .combineLatest(state.$preferBuiltInMicWithBluetooth)
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { _, _ in
                WakeAndSTTManager.shared.applyInputDevicePreferenceChange()
            }
            .store(in: &cancellables)

        installLockAndPowerObservers()

        NotificationCenter.default.publisher(for: .lantasOpenSettingsPopover)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.openSettingsFromExternal()
            }
            .store(in: &cancellables)

        // Run lightweight 2 FPS SCStream ring buffer while awake, dynamically boosting to 12 FPS strictly during `.acting` / settle,
        // plus opt-in C9 RAM-only System Audio Ear (purged immediately on sleep or toggle-off!).
        state.$isSessionAwake
            .combineLatest(state.$enablePrivacyShield, state.$excludedPrivacyApps)
            .combineLatest(state.$enableSystemAudioEar, state.$systemAudioBufferSeconds)
            .receive(on: RunLoop.main)
            .sink { combined, audioEar, audioSecs in
                let (isAwake, privacyOn, _) = combined
                if !audioEar {
                    ScreenVisionEngine.shared.purgeSystemAudioBuffer()
                }
                if isAwake {
                    let excluded = privacyOn ? AppState.shared.excludedAppNameSet() : Set<String>()
                    ScreenVisionEngine.shared.startLiveBuffer(
                        privacyShieldEnabled: privacyOn,
                        excludedAppNames: excluded,
                        captureSystemAudio: audioEar,
                        audioBufferSeconds: audioSecs
                    )
                } else {
                    ScreenVisionEngine.shared.stopLiveBuffer()
                }
            }
            .store(in: &cancellables)

        // C1: Live CoreML Silero VAD enable/disable toggle (graceful automatic fallback to local RMS VAD)
        state.$useSileroVAD
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                SileroVADController.shared.setEnabled(enabled)
            }
            .store(in: &cancellables)

        // Opt-in CoreML Smart Turn v3.2 prosodic end-of-turn detector (off by default)
        state.$useSmartTurn
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                SmartTurnController.shared.setEnabled(enabled)
            }
            .store(in: &cancellables)

        // Opt-in CoreML wespeaker_v2 speaker verification (macOS 15+, off by default)
        state.$useSpeakerVerification
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                SpeakerVerifierController.shared.setEnabled(enabled)
            }
            .store(in: &cancellables)

        // Opt-in CoreML LocalVQE acoustic echo cancellation (macOS 14.2+, off by default)
        state.$useSpeechEnhancement
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                SpeechEnhancerController.shared.setEnabled(enabled)
            }
            .store(in: &cancellables)

        // Opt-in OpenAI Responses API Fast Mode (service_tier: fast)
        state.$useOpenAIFastMode
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                OpenAIClient.shared.useFastMode = enabled
            }
            .store(in: &cancellables)

        // Opt-in OpenAI Responses API persistent WebSocket mode (off by default; auto-falls back to REST)
        state.$useOpenAIWebSocket
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { enabled in
                OpenAIClient.shared.useWebSocketMode = enabled
                if !enabled {
                    OpenAIClient.shared.resetWebSocketSession()
                }
            }
            .store(in: &cancellables)

        // C8 + C17b: Live configurable hotkeys & Push-to-Talk trigger
        state.$notchBarHotkey
            .combineLatest(state.$abortHotkey, state.$pushToTalkTrigger)
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { notch, abort, ptt in
                InputInjector.shared.updateHotkeys(notch: notch, abort: abort, pushToTalk: ptt)
            }
            .store(in: &cancellables)

        state.$phase
            .combineLatest(state.$isSessionAwake, state.$isWakeListeningEnabled, state.$isListeningPausedForLock)
            .receive(on: RunLoop.main)
            .sink { phase, isAwake, listeningEnabled, pausedForLock in
                ScreenVisionEngine.shared.setActingHighFPS(phase == .acting)
                let meterNeeded = (phase == .listening)
                    || (isAwake && listeningEnabled && !pausedForLock && phase == .sleeping)
                WakeAndSTTManager.shared.setListeningMeterActive(meterNeeded)
                if !meterNeeded {
                    VoiceMeterState.shared.update(0)
                }
            }
            .store(in: &cancellables)

        // Auto-load local Parakeet onto the Apple Neural Engine on wake (Parakeet and hybrid Earlybird modes).
        // After the session sleeps it stays loaded for a few minutes so the next command does not wait
        // for a reload, then unloads (~45 MB idle RAM). In Low Power Mode or under thermal pressure it
        // unloads right away.
        state.$isSessionAwake
            .combineLatest(state.$sttMode)
            .receive(on: RunLoop.main)
            .sink { [weak self] isAwake, mode in
                self?.syncParakeetResidency(isAwake: isAwake, mode: mode)
            }
            .store(in: &cancellables)

        // Live-switch Earlybird-29M streaming engine when user changes Transcription mode in Settings.
        state.$sttMode
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { mode in
                if !mode.usesEarlybirdTriggerWhenAvailable {
                    EarlybirdLocalSTT.shared.unloadFromMemory()
                }
                WakeAndSTTManager.shared.syncSTTMode()
            }
            .store(in: &cancellables)

        state.$parakeetModelChoice
            .dropFirst()
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { choice in
                ParakeetLocalSTT.shared.selectModelChoice(choice)
            }
            .store(in: &cancellables)

        // Auto-clear HUD annotations when the user switches away from or quits the annotated app.
        let wsCenter = NSWorkspace.shared.notificationCenter
        wsCenter.publisher(for: NSWorkspace.didActivateApplicationNotification)
            .receive(on: RunLoop.main)
            .sink { note in
                let pid = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
                AppState.shared.handleWorkspaceAppChanged(activePID: pid)
            }
            .store(in: &cancellables)
        wsCenter.publisher(for: NSWorkspace.didTerminateApplicationNotification)
            .receive(on: RunLoop.main)
            .sink { note in
                let pid = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
                AppState.shared.handleWorkspaceAppChanged(terminatedPID: pid)
            }
            .store(in: &cancellables)

        // Passive, read-only check for a newer GitHub release shortly after launch, then once a day
        // while Lantas keeps running (no telemetry or auto-install).
        updateCheckTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            while !Task.isCancelled {
                guard self != nil else { return }
                if let latest = await UpdateChecker.checkForUpdate() {
                    AppState.shared.availableUpdateTag = latest
                }
                UpdateChecker.lastCheckedAt = Date()
                // Sleep in hour steps so a Mac that slept through the interval still checks soon after waking.
                while !Task.isCancelled,
                      !UpdateChecker.shouldCheck(now: Date(), lastCheckedAt: UpdateChecker.lastCheckedAt) {
                    try? await Task.sleep(nanoseconds: 3_600_000_000_000)
                }
            }
        }

        // macOS window restoration re-opens the SwiftUI `Settings` scene window at launch whenever
        // the app was last terminated with it visible (the saved state is keyed by bundle ID, so it
        // survives rebuilds and reinstalls, and force-quits preserve it indefinitely). Lantas's
        // settings window is on-demand only (⌘, / quick menu), so dismiss any restored instance —
        // restoration can complete slightly after didFinishLaunching, hence the second sweep.
        Task { @MainActor [weak self] in
            guard self != nil else { return }
            Self.dismissRestoredSettingsWindow()
            try? await Task.sleep(nanoseconds: 600_000_000)
            guard !Task.isCancelled else { return }
            Self.dismissRestoredSettingsWindow()
        }
    }

    /// Closes the SwiftUI Settings-scene window if macOS window restoration re-opened it at launch.
    /// The system tags every `Settings` scene window with this identifier (and the same
    /// frame-autosave name — visible as the `NSWindow Frame com_apple_SwiftUI_Settings_window`
    /// prefs key), so either match identifies it.
    static func dismissRestoredSettingsWindow() {
        let settingsWindowID = "com_apple_SwiftUI_Settings_window"
        for window in NSApp.windows
        where window.identifier?.rawValue == settingsWindowID || window.frameAutosaveName == settingsWindowID {
            window.isRestorable = false
            window.close()
        }
    }

    private func currentPopoverCGFrame() -> CGRect? {
        guard let win = popover?.contentViewController?.view.window,
              let primaryH = NSScreen.screens.first?.frame.height else {
            return nil
        }
        let f = win.frame
        return CGRect(x: f.origin.x, y: primaryH - f.origin.y - f.height, width: f.width, height: f.height)
    }

    public func popoverWillShow(_ notification: Notification) {
        PopoverMetricsState.shared.setPopoverVisible(true, cgFrame: currentPopoverCGFrame())
        AppState.shared.refreshMemoryUsage()
        memTimer?.cancel()
        memTimer = Task { @MainActor in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                guard !Task.isCancelled else { break }
                AppState.shared.refreshMemoryUsage()
            }
        }
    }

    public func popoverDidShow(_ notification: Notification) {
        PopoverMetricsState.shared.setPopoverVisible(true, cgFrame: currentPopoverCGFrame())
    }

    /// Pure check for whether the setup popover should open automatically on launch.
    /// Localhost custom endpoints (e.g. Ollama, LM Studio, MLX) with a non-empty model ID do not require an API key.
    public nonisolated static func needsSetup(
        providerChoice: LLMProviderChoice,
        hasAnthropicKey: Bool,
        hasOpenAIKey: Bool,
        hasCustomKey: Bool,
        hasOpenRouterKey: Bool = false,
        customBaseURL: String,
        customModelID: String,
        hasAccessibility: Bool,
        hasScreenRecording: Bool
    ) -> Bool {
        let hasLocalCustomEndpoint: Bool = {
            guard providerChoice == .custom,
                  !customModelID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let endpoint = CustomOpenAIClient.resolvedEndpointURL(from: customBaseURL) else {
                return false
            }
            return CustomOpenAIClient.isLocalEndpoint(endpoint)
        }()
        let hasConfiguredProvider = providerChoice == .openRouter
            ? hasOpenRouterKey
            : hasAnthropicKey || hasOpenAIKey || hasCustomKey || hasLocalCustomEndpoint
        return !hasConfiguredProvider || !hasAccessibility || !hasScreenRecording
    }

    public func popoverDidClose(_ notification: Notification) {
        memTimer?.cancel()
        memTimer = nil
        PopoverMetricsState.shared.setPopoverVisible(false, cgFrame: nil)
        NotificationCenter.default.post(name: .lantasSettingsPopoverClosed, object: nil)
    }

    private nonisolated static func wireHardwareCallbacks() {
        InputInjector.shared.onNotchHotkeyRegistration = { hotkey, registered in
            DispatchQueue.main.async {
                let state = AppState.shared
                guard state.notchBarHotkey == hotkey else { return }
                let failed: NotchBarHotkey? = registered ? nil : hotkey
                if state.failedNotchBarHotkey != failed { state.failedNotchBarHotkey = failed }
            }
        }
        InputInjector.shared.onDoubleEscapeAbort = {
            Task { @MainActor in
                // Esc twice in another app must do nothing while Lantas is idle (no chime, no hidden undo chip).
                let state = AppState.shared
                let activity = KeyboardAbortPolicy.Activity(
                    phase: state.phase,
                    hasRunningTask: LantasOrchestrator.shared.hasRunningTask,
                    hasPendingConfirmation: state.pendingConfirmation != nil,
                    isSpeaking: DarianTTSPlayer.shared.isSpeaking,
                    isCommandBarVisible: NotchCommandBarController.shared.isVisible,
                    isGuideActive: GuideModeController.shared.isActive,
                    isRecording: state.isScreenRecording || (state.screenRecordingCountdown ?? 0) > 0,
                    isReplyStreaming: state.isReplyStreaming
                )
                guard KeyboardAbortPolicy.shouldAct(activity) else { return }
                NotchCommandBarController.shared.hide(restoreFocus: false)
                LantasOrchestrator.shared.emergencyStop(reason: "Stopped via keyboard.")
            }
        }
        InputInjector.shared.onConfirmationHotkey = { approved in
            Task { @MainActor in
                guard AppState.shared.pendingConfirmation != nil else { return }
                if !approved {
                    SafetyGate.shared.resolveConfirmation(approved: false)
                    return
                }
                // Same 300 ms reading delay as the Confirm button, and never right after one of
                // Lantas's own key events.
                let shownFor = SafetyGate.shared.confirmationStartedAt.map { Date().timeIntervalSince($0) }
                guard InputInjector.shouldAcceptConfirmHotkey(
                    now: CFAbsoluteTimeGetCurrent(),
                    lastSyntheticKeyAt: InputInjector.shared.lastSyntheticKeyEventAt,
                    secondsSinceCardAppeared: shownFor
                ) else { return }
                SafetyGate.shared.resolveConfirmation(approved: true)
            }
        }
        InputInjector.shared.onManualWakeHotkey = {
            Task { @MainActor in
                NotchCommandBarController.shared.toggle()
            }
        }
        InputInjector.shared.onHumanMouseOverride = {
            Task { @MainActor in
                LantasOrchestrator.shared.pauseForUserTakeover()
            }
        }
        InputInjector.shared.onCursorGlideFrame = { pt in
            Task { @MainActor in
                AppState.shared.moveAgentCursor(to: pt, clicked: false, autoHideAfter: 0.7)
            }
        }
        InputInjector.shared.onPushToTalkDown = {
            Task { @MainActor in
                WakeAndSTTManager.shared.beginPushToTalkCapture()
            }
        }
        InputInjector.shared.onPushToTalkUp = {
            Task { @MainActor in
                WakeAndSTTManager.shared.endPushToTalkCapture()
            }
        }
        // Hold Control+Space or Control+Option: the pointer gets a blue
        // highlight and Lantas listens. The closed notch shows a small white
        // mic while held. A pending safety card owns Control+Option+Return and
        // Control+Option+Escape, so the hold stays quiet then.
        InputInjector.shared.onCtrlSpaceDown = {
            Task { @MainActor in
                guard AppState.shared.pendingConfirmation == nil else { return }
                VoiceNotchSession.shared.clearPointer()
                PointTrailController.shared.setActive(true)
                WakeAndSTTManager.shared.beginPushToTalkCapture()
            }
        }
        // Release Control+Space: the highlight goes away, the pointer position
        // is kept for the command, and the notch expands to show what Lantas
        // is doing with it.
        InputInjector.shared.onCtrlSpaceUp = {
            Task { @MainActor in
                let wasCapturing = WakeAndSTTManager.shared.isPushToTalkActive
                PointTrailController.shared.setActive(false)
                WakeAndSTTManager.shared.endPushToTalkCapture()
                guard wasCapturing else {
                    VoiceNotchSession.shared.clearPointer()
                    return
                }
                VoiceNotchSession.shared.capturePointer()
                if NotchCompanion.isNotchHelperRunning {
                    VoiceNotchSession.shared.notchOwnedByShortcut = true
                    VoiceNotchSession.shared.sawBusy = false
                    VoiceNotchSession.shared.lastBusyAt = Date()
                    NotchCompanion.openNotch(section: "live")
                }
            }
        }
        // Control+Option plus another key is a keyboard shortcut, not a voice
        // turn: drop the capture and the pointer highlight without sending.
        InputInjector.shared.onVoiceHoldCancelled = {
            Task { @MainActor in
                PointTrailController.shared.setActive(false)
                WakeAndSTTManager.shared.cancelPushToTalkCapture()
                VoiceNotchSession.shared.clearPointer()
            }
        }
        InputInjector.shared.onUserClickObserved = { pt in
            Task { @MainActor in
                GuideModeController.shared.handleUserClick(at: pt)
            }
        }
    }

    public func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // Lantas Live is a background helper: it has no windows or popovers.
        false
    }

    // MARK: - Direct Menu-Bar Popover (No Intermediate Gray Menu)

    /// Lantas writes `~/.lantas/live/command-bar.request` and opens Lantas Live
    /// when the user picks Lantas Live in the Lantas menu bar or presses the
    /// composer microphone button. Polling that file shows the top command bar
    /// without starting a second copy of the helper.
    private func startLantasLiveRequestWatcher() {
        let liveFolder = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".lantas")
            .appendingPathComponent("live")
        let file = liveFolder.appendingPathComponent("command-bar.request")
        // The Lantas notch tab writes typed commands here. They run straight
        // through the live command path, so computer control never needs a top
        // bar when the notch helper owns the notch.
        let commandFile = liveFolder.appendingPathComponent("command.request")
        let pointingFile = liveFolder.appendingPathComponent("pointing.json")
        let confirmFile = liveFolder.appendingPathComponent("confirm.json")
        let timer = Timer(timeInterval: 0.35, repeats: true) { _ in
            Task { @MainActor in
                // Pick up a changed wake word, voice or command list without a relaunch.
                LiveSyncRuntime.refreshIfNeeded()

                // Collapse the notch again shortly after a Control+Space
                // command has finished, so it stays open only while Lantas has
                // something to show.
                if VoiceNotchSession.shared.notchOwnedByShortcut {
                    let live = AppState.shared
                    if VoiceNotchSession.shared.isBusy(live) {
                        VoiceNotchSession.shared.sawBusy = true
                        VoiceNotchSession.shared.lastBusyAt = Date()
                    } else if let last = VoiceNotchSession.shared.lastBusyAt {
                        // After real work, give the reply a moment to be read.
                        // Before any work has shown up, wait longer for speech
                        // recognition to commit so the notch does not collapse
                        // before the activity appears.
                        let idleLimit: TimeInterval = VoiceNotchSession.shared.sawBusy ? 2.5 : 8.0
                        if Date().timeIntervalSince(last) > idleLimit {
                            VoiceNotchSession.shared.notchOwnedByShortcut = false
                            VoiceNotchSession.shared.sawBusy = false
                            VoiceNotchSession.shared.lastBusyAt = nil
                            NotchCompanion.closeNotch()
                        }
                    }
                }

                // Point mode from the notch: blue cursor trail while active.
                if let data = try? Data(contentsOf: pointingFile),
                   let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let active = payload["active"] as? Bool {
                    try? FileManager.default.removeItem(at: pointingFile)
                    PointTrailController.shared.setActive(active)
                }

                // Approve or cancel a safety confirmation from the notch card.
                if let data = try? Data(contentsOf: confirmFile),
                   let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let approved = payload["approved"] as? Bool {
                    try? FileManager.default.removeItem(at: confirmFile)
                    if AppState.shared.pendingConfirmation != nil {
                        SafetyGate.shared.resolveConfirmation(approved: approved)
                    }
                }

                // A typed, dictated or edited command from the notch. Sending
                // one is clear intent to act, so computer control turns on.
                if let data = try? Data(contentsOf: commandFile),
                   let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let raw = (payload["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !raw.isEmpty {
                    try? FileManager.default.removeItem(at: commandFile)
                    if !AppState.shared.isWakeListeningEnabled {
                        AppState.shared.isWakeListeningEnabled = true
                    }
                    var command = raw
                    if let mode = (payload["mode"] as? String)?.lowercased(), !mode.isEmpty, mode != "agent" {
                        switch mode {
                        case "ask":
                            command = "Answer this in one or two short sentences. Do not click or type on the screen: \(raw)"
                        case "dictate":
                            command = "Type exactly this text at the cursor in the front app, then stop: \(raw)"
                        case "edit":
                            command = "Rewrite the selected text in the front app as follows, then replace the selection: \(raw)"
                        default:
                            break
                        }
                    }
                    if PointTrailController.shared.isActive {
                        let mouse = NSEvent.mouseLocation
                        let frame = NSScreen.main?.frame ?? .zero
                        let px = Int(mouse.x - frame.minX)
                        let py = Int(frame.maxY - mouse.y)
                        command += " [The user is pointing at pixel (\(px), \(py)) of the \(Int(frame.width))x\(Int(frame.height)) screen. Look there first.]"
                    }
                    LantasOrchestrator.shared.handleUserCommand(command)
                }

                // The main app's microphone button or menu asks for the command
                // field: in the notch, never as a second bar on top of the screen.
                if FileManager.default.fileExists(atPath: file.path) {
                    try? FileManager.default.removeItem(at: file)
                    if NotchCompanion.isNotchHelperRunning {
                        NotchCompanion.openNotch(section: "live")
                    } else {
                        NSApp.activate(ignoringOtherApps: true)
                        NotchCommandBarController.shared.show()
                    }
                }

                // Keep the notch tab in step with transcript, reply, safety
                // confirmation, point mode and errors.
                LiveNotchBridge.publish(state: AppState.shared)
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        lantasLiveRequestTimer = timer
    }

    /// Lantas Live has no menu-bar item and no settings popover. Its one
    /// settings surface is inside the Lantas app (Settings → Lantas Live),
    /// written by the intro and edited there.
    private func setupMenuBarAndPopover() {
        PopoverMetricsState.shared.onRequestCloseSettingsPopover = { [weak self] in
            self?.closePopoverAndYieldFocus()
        }
        PopoverMetricsState.shared.onRequestOpenSettingsPopover = { [weak self] in
            self?.openSettingsFromExternal()
        }
    }

    /// Compatibility no-op: the helper no longer draws a menu-bar icon, so
    /// there is no status symbol to refresh.
    private func refreshMenuBarAppearance() {}

    /// Tooltip lines for the menu-bar item, most urgent first. Nil when there is nothing to say.
    public nonisolated static func menuBarTooltip(
        watcher: String?,
        micFailure: String?,
        lastError: String?,
        lastErrorAt: Date?,
        updateTag: String?,
        pausedForLock: Bool,
        openMicActive: Bool,
        voicePackProgress: String? = nil,
        now: Date = Date()
    ) -> String? {
        var lines: [String] = []
        if let micFailure, !micFailure.isEmpty {
            lines.append("Microphone: \(micFailure)")
        }
        if let watcher, !watcher.isEmpty {
            lines.append(watcher)
        }
        if pausedForLock {
            lines.append("Listening is paused while the Mac is locked or asleep")
        } else if openMicActive {
            lines.append("Listening for follow-ups without the wake word")
        }
        // An old error is history, not status: show it for an hour.
        if let lastError, !lastError.isEmpty, let at = lastErrorAt, now.timeIntervalSince(at) < 3_600 {
            let minutes = max(0, Int(now.timeIntervalSince(at) / 60))
            let when = minutes == 0 ? "just now" : "\(minutes) min ago"
            lines.append("Last problem (\(when)): \(lastError)")
        }
        if let voicePackProgress, !voicePackProgress.isEmpty {
            lines.append(voicePackProgress)
        }
        if let updateTag, !updateTag.isEmpty {
            lines.append("Update available: \(updateTag)")
        }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    public nonisolated static func menuBarAccessibilityLabel(phase: LantasPhase, listening: Bool) -> String {
        switch phase {
        case .sleeping: return listening ? "Lantas, ready" : "Lantas, listening off"
        case .listening: return "Lantas, listening"
        case .thinking: return "Lantas, thinking"
        case .acting: return "Lantas, working"
        case .confirming: return "Lantas, waiting for confirmation"
        case .error: return "Lantas, problem"
        }
    }

    // MARK: - Parakeet residency

    private func syncParakeetResidency(isAwake: Bool, mode: STTProviderMode) {
        let usesParakeet = (mode == .parakeet || mode == .earlybird)
        parakeetUnloadTask?.cancel()
        parakeetUnloadTask = nil
        switch ParakeetResidency.decide(isSessionAwake: isAwake, modeUsesParakeet: usesParakeet, power: .current) {
        case .load:
            ParakeetLocalSTT.shared.warmLoadIfInstalled()
        case .unloadNow:
            ParakeetLocalSTT.shared.unloadFromMemory()
        case .unloadAfter(let seconds):
            parakeetUnloadTask = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                guard !Task.isCancelled, let self else { return }
                self.parakeetUnloadTask = nil
                if !AppState.shared.isSessionAwake {
                    ParakeetLocalSTT.shared.unloadFromMemory()
                }
            }
        }
    }

    // MARK: - Lock, display sleep and power

    /// Pauses wake listening while the Mac is locked or the display is asleep (nobody can see what
    /// Lantas would do), and eases off when the system asks apps to save power.
    private func installLockAndPowerObservers() {
        guard lockObservers.isEmpty else { return }
        let distributed = DistributedNotificationCenter.default()
        let workspace = NSWorkspace.shared.notificationCenter
        let local = NotificationCenter.default

        func observe(_ center: NotificationCenter, _ name: Notification.Name, _ handler: @escaping @MainActor (LantasAppDelegate) -> Void) {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in
                    guard let self else { return }
                    handler(self)
                }
            }
            lockObservers.append(token)
        }

        observe(distributed, Notification.Name("com.apple.screenIsLocked")) { $0.pauseListeningForLock(reason: "screen locked") }
        observe(distributed, Notification.Name("com.apple.screenIsUnlocked")) { $0.resumeListeningAfterLock(retryIfStillLocked: true) }
        observe(workspace, NSWorkspace.screensDidSleepNotification) { $0.pauseListeningForLock(reason: "display asleep") }
        observe(workspace, NSWorkspace.screensDidWakeNotification) { $0.resumeListeningAfterLock(retryIfStillLocked: false) }
        observe(workspace, NSWorkspace.sessionDidResignActiveNotification) { $0.pauseListeningForLock(reason: "user switched") }
        observe(workspace, NSWorkspace.sessionDidBecomeActiveNotification) { $0.resumeListeningAfterLock(retryIfStillLocked: true) }
        observe(local, Notification.Name.NSProcessInfoPowerStateDidChange) { $0.handlePowerStateChanged() }
        observe(local, ProcessInfo.thermalStateDidChangeNotification) { $0.handlePowerStateChanged() }
    }

    private func pauseListeningForLock(reason: String) {
        unlockResumeRetryTask?.cancel()
        unlockResumeRetryTask = nil
        let state = AppState.shared
        guard state.pauseListeningWhenLocked, !state.isListeningPausedForLock else { return }
        wasListeningBeforeLock = WakeAndSTTManager.shared.isRunning
        state.isListeningPausedForLock = true
        if state.isSessionAwake {
            state.isSessionAwake = false
        }
        if wasListeningBeforeLock {
            WakeAndSTTManager.shared.stopListening()
        }
        state.appendLog("Listening paused (\(reason))")
    }

    private func resumeListeningAfterLock(retryIfStillLocked: Bool = false) {
        unlockResumeRetryTask?.cancel()
        unlockResumeRetryTask = nil
        let state = AppState.shared
        guard state.isListeningPausedForLock else { return }
        // The display can wake while the screen is still locked; stay paused until it is unlocked.
        if Self.isScreenLocked() {
            if retryIfStillLocked {
                // `com.apple.screenIsUnlocked` can arrive slightly before CGSession clears the lock flag.
                // Retry at 250 ms and 1.0 s so listening reliably resumes after unlock.
                unlockResumeRetryTask = Task { @MainActor [weak self] in
                    let retryDelaysNs: [UInt64] = [250_000_000, 750_000_000]
                    for delayNs in retryDelaysNs {
                        try? await Task.sleep(nanoseconds: delayNs)
                        guard !Task.isCancelled, let self else { return }
                        guard AppState.shared.isListeningPausedForLock else {
                            self.unlockResumeRetryTask = nil
                            return
                        }
                        if !Self.isScreenLocked() {
                            self.unlockResumeRetryTask = nil
                            self.finishResumingListeningAfterLock()
                            return
                        }
                    }
                    self?.unlockResumeRetryTask = nil
                }
            }
            return
        }
        finishResumingListeningAfterLock()
    }

    private func finishResumingListeningAfterLock() {
        let state = AppState.shared
        guard state.isListeningPausedForLock else { return }
        state.isListeningPausedForLock = false
        if wasListeningBeforeLock && state.isWakeListeningEnabled && !WakeAndSTTManager.shared.isRunning {
            WakeAndSTTManager.shared.startListening()
        }
        wasListeningBeforeLock = false
        state.appendLog("Listening resumed")
    }

    /// True while the login window owns the screen (locked, or at the fast-user-switching screen).
    private static func isScreenLocked() -> Bool {
        guard let info = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        if let locked = info["CGSSessionScreenIsLocked"] as? Bool { return locked }
        if let locked = info["CGSSessionScreenIsLocked"] as? Int { return locked != 0 }
        return false
    }

    private func handlePowerStateChanged() {
        let power = VoicePowerPolicy.current
        AppState.shared.appendLog("Power: \(power.summary)")
        syncParakeetResidency(isAwake: AppState.shared.isSessionAwake, mode: AppState.shared.sttMode)
    }

    @objc private func handleStatusBarClick(_ sender: AnyObject?) {
        if let event = NSApp.currentEvent, event.type == .rightMouseUp {
            showQuickContextMenu()
            return
        }
        togglePopover()
    }

    private func togglePopover() {
        if let popover, popover.isShown {
            closePopover()
        } else {
            showPopover()
        }
    }

    /// Opens Lantas on the page that owns this helper's settings (for a
    /// reply-card "Add Key" action this is Providers).
    public func openSettingsFromExternal() {
        openLantasSettings(tab: "providers")
    }

    /// There is no helper popover any more. Any old caller that asked for it
    /// opens Lantas Live settings in the main Lantas app instead.
    private func showPopover() {
        openLantasSettings(tab: "live")
    }

    /// Writes a settings request next to the live bridge, then brings Lantas
    /// forward. The main app polls the request and opens the matching tab.
    private func openLantasSettings(tab: String) {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let dir = home
            .appendingPathComponent(".lantas")
            .appendingPathComponent("notch")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let payload: [String: Any] = ["tab": tab, "at": Date().timeIntervalSince1970]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(
                to: dir.appendingPathComponent("settings-request.json"),
                options: .atomic
            )
        }
        openLantasApp()
    }

    /// Opens Lantas.app, or brings the running copy forward. The helper lives
    /// inside Lantas.app/Contents/Resources/LantasLive.app, so walk up to find
    /// it; Launch Services is the fallback.
    private func openLantasApp() {
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        if let running = NSWorkspace.shared.runningApplications.first(where: {
            $0.bundleIdentifier == "app.lantas.desktop"
        }) {
            if let url = running.bundleURL ?? lantasAppURL() {
                NSWorkspace.shared.openApplication(at: url, configuration: config, completionHandler: nil)
            }
            running.activate(options: [.activateAllWindows])
            return
        }
        if let url = lantasAppURL() {
            NSWorkspace.shared.openApplication(at: url, configuration: config, completionHandler: nil)
            return
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "app.lantas.desktop") {
            NSWorkspace.shared.openApplication(at: url, configuration: config, completionHandler: nil)
        }
    }

    private func lantasAppURL() -> URL? {
        var url = Bundle.main.bundleURL
        for _ in 0..<6 {
            url.deleteLastPathComponent()
            guard url.pathExtension == "app", FileManager.default.fileExists(atPath: url.path) else {
                continue
            }
            if Bundle(url: url)?.bundleIdentifier == "app.lantas.desktop" {
                return url
            }
        }
        return nil
    }

    private func closePopover() {
        popover?.performClose(nil)
    }

    private func closePopoverAndYieldFocus() {
        popover?.performClose(nil)
        PopoverMetricsState.shared.setPopoverVisible(false, cgFrame: nil)
    }

    private func showQuickContextMenu() {
        guard let button = statusItem?.button else { return }
        closePopover()
        let menu = NSMenu()

        if let updateTag = AppState.shared.availableUpdateTag {
            let updateItem = NSMenuItem(title: "Update Available: \(updateTag)…", action: #selector(menuOpenUpdate), keyEquivalent: "")
            updateItem.target = self
            menu.addItem(updateItem)
            menu.addItem(.separator())
        }

        // Shortcuts live in the standard key-equivalent column (HIG "Menus"), not in titles.
        let barItem = NSMenuItem(title: "Notch Command Bar", action: #selector(menuNotchBar), keyEquivalent: " ")
        barItem.keyEquivalentModifierMask = [.option]
        barItem.target = self
        menu.addItem(barItem)

        let stopItem = NSMenuItem(title: "Stop (or press Esc twice)", action: #selector(menuEmergencyStop), keyEquivalent: "\u{1B}")
        stopItem.keyEquivalentModifierMask = [.option]
        stopItem.target = self
        menu.addItem(stopItem)

        let newSessItem = NSMenuItem(title: "New Session", action: #selector(menuNewSession), keyEquivalent: "")
        newSessItem.target = self
        menu.addItem(newSessItem)

        if AppState.shared.activeWatcherSummary != nil {
            let cancelWatcherItem = NSMenuItem(title: "Cancel Watcher", action: #selector(menuCancelWatcher), keyEquivalent: "")
            cancelWatcherItem.target = self
            menu.addItem(cancelWatcherItem)
        }

        if AppState.shared.lastReplyText != nil {
            menu.addItem(.separator())
            let showLastItem = NSMenuItem(title: "Show Last Reply", action: #selector(menuShowLastReply), keyEquivalent: "")
            showLastItem.target = self
            menu.addItem(showLastItem)

            let copyLastItem = NSMenuItem(title: "Copy Last Reply", action: #selector(menuCopyLastReply), keyEquivalent: "")
            copyLastItem.target = self
            menu.addItem(copyLastItem)
        }

        menu.addItem(.separator())

        let settingsItem = NSMenuItem(title: "Lantas Settings…", action: #selector(menuOpenSettings), keyEquivalent: ",")
        settingsItem.target = self
        menu.addItem(settingsItem)

        let quitItem = NSMenuItem(title: "Quit Lantas", action: #selector(menuQuit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.height + 5), in: button)
    }

    /// The helper has no settings window; its settings live in Lantas.
    @objc private func menuOpenSettings() {
        openLantasSettings(tab: "live")
    }

    @objc private func menuOpenUpdate() {
        NSWorkspace.shared.open(UpdateChecker.releasesPageURL)
    }

    @objc private func menuNotchBar() {
        NotchCommandBarController.shared.show()
    }

    @objc private func menuEmergencyStop() {
        LantasOrchestrator.shared.emergencyStop()
    }

    @objc private func menuNewSession() {
        LantasOrchestrator.shared.clearSession(showConfirmation: true)
    }

    @objc private func menuCancelWatcher() {
        LocalWatcherManager.shared.cancelAll()
    }

    @objc private func menuShowLastReply() {
        AppState.shared.recallLastReply()
    }

    @objc private func menuCopyLastReply() {
        guard let text = AppState.shared.lastReplyText, !text.isEmpty else { return }
        NSPasteboard.general.clearContents()
        _ = NSPasteboard.general.setString(text, forType: .string)
    }

    @objc private func menuQuit() {
        quitApp()
    }

    private func quitApp() {
        memTimer?.cancel()
        memTimer = nil
        parakeetUnloadTask?.cancel()
        updateCheckTask?.cancel()
        unlockResumeRetryTask?.cancel()
        unlockResumeRetryTask = nil
        DarianTTSPlayer.shared.stop()
        LocalWatcherManager.shared.cancelAll(silent: true)
        GuideModeController.shared.stop(completed: false)
        SileroVADController.shared.unload()
        SmartTurnController.shared.setEnabled(false)
        SpeakerVerifierController.shared.setEnabled(false)
        SpeechEnhancerController.shared.setEnabled(false)
        OpenAIClient.shared.resetWebSocketSession()
        EarlybirdLocalSTT.shared.unloadFromMemory()
        ParakeetLocalSTT.shared.unloadFromMemory()
        WakeAndSTTManager.shared.setListeningMeterActive(false)
        VoiceMeterState.shared.update(0)
        WakeAndSTTManager.shared.stopListening()
        ScreenVisionEngine.shared.purgeSystemAudioBuffer()
        ScreenVisionEngine.shared.stopLiveBuffer()
        NotchCommandBarController.shared.hide(restoreFocus: false)
        StatusPillController.shared.hide()
        AppState.shared.flushLogsNow()
        if ScreenRecorderEngine.shared.isRecordingOrCountingDown {
            Task { @MainActor in
                await ScreenRecorderEngine.shared.stopRecording(silent: true)
                NSApplication.shared.terminate(nil)
            }
        } else {
            NSApplication.shared.terminate(nil)
        }
    }
}

public struct LantasApp: App {
    @NSApplicationDelegateAdaptor(LantasAppDelegate.self) private var delegate

    public init() {}

    public var body: some Scene {
        // Lantas Live is a background helper. All of its settings — wake word,
        // voice, commands — live in the Lantas app, so no Settings window is
        // offered here.
        Settings {
            EmptyView()
        }
    }
}
