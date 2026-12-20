import AppKit
import AVFoundation
import CoreGraphics
import Foundation
import ScreenCaptureKit

/// The three permissions Lantas Live checks on its first-run page.
enum LantasPermissionKind: String, CaseIterable, Identifiable {
    case microphone
    case accessibility
    case screenRecording

    var id: String { rawValue }
}

struct LantasPermissionTestResult: Equatable {
    let passed: Bool
    let message: String
}

/// Runs a real check for each macOS permission in the first-run onboarding page.
///
/// A row is only marked passed after the check itself succeeds: the microphone
/// test starts an audio engine, the Accessibility test preflights event posting,
/// and the Screen Recording test takes a one-frame capture.
enum LantasPermissionTester {
    static func run(_ kind: LantasPermissionKind) async -> LantasPermissionTestResult {
        switch kind {
        case .microphone:
            return await testMicrophone()
        case .accessibility:
            return testAccessibility()
        case .screenRecording:
            return await testScreenRecording()
        }
    }

    static func testMicrophone() async -> LantasPermissionTestResult {
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
            return LantasPermissionTestResult(
                passed: false,
                message: "Microphone is off. Allow Lantas Live, then test again."
            )
        }
        guard AVCaptureDevice.default(for: .audio) != nil else {
            return LantasPermissionTestResult(
                passed: false,
                message: "No microphone was found on this Mac."
            )
        }
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.inputFormat(forBus: 0)
        guard format.channelCount > 0, format.sampleRate > 0 else {
            return LantasPermissionTestResult(
                passed: false,
                message: "The microphone could not start. Check the selected input device."
            )
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            return LantasPermissionTestResult(
                passed: false,
                message: "macOS blocked the microphone. Turn Lantas Live on in Microphone, then test again."
            )
        }
        try? await Task.sleep(nanoseconds: 450_000_000)
        engine.stop()
        return LantasPermissionTestResult(
            passed: true,
            message: "Microphone works. Lantas Live can hear you."
        )
    }

    static func testAccessibility() -> LantasPermissionTestResult {
        guard AccessibilityEngine.shared.isTrusted(prompt: false), CGPreflightPostEventAccess() else {
            return LantasPermissionTestResult(
                passed: false,
                message: "Accessibility is off. Turn Lantas Live on in the Accessibility list, then test again."
            )
        }
        return LantasPermissionTestResult(
            passed: true,
            message: "Accessibility works. Lantas Live can click and type in other apps."
        )
    }

    static func testScreenRecording() async -> LantasPermissionTestResult {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first else {
                return LantasPermissionTestResult(
                    passed: false,
                    message: "No display was found to capture."
                )
            }
            let filter = SCContentFilter(display: display, excludingWindows: [])
            let config = SCStreamConfiguration()
            config.width = 320
            config.height = 200
            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            guard image.width > 0, image.height > 0 else {
                return LantasPermissionTestResult(
                    passed: false,
                    message: "The screen capture came back empty. Allow Screen Recording, then test again."
                )
            }
            return LantasPermissionTestResult(
                passed: true,
                message: "Screen Recording works. Lantas Live can see your screen."
            )
        } catch {
            return LantasPermissionTestResult(
                passed: false,
                message: "Screen Recording is off. Turn Lantas Live on, then quit and reopen Lantas Live."
            )
        }
    }
}
