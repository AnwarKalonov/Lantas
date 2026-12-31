import AppKit
import QuartzCore

/// Quiet pointer cue for Lantas. While the user holds the talk shortcut, one
/// soft glass ring floats around the real macOS pointer so Lantas can see where
/// the user points. The system pointer stays visible and no second pointer is
/// drawn. The panel is click-through: it never takes clicks, keys or focus.
@MainActor
final class PointTrailController {
    static let shared = PointTrailController()

    private(set) var isActive = false
    private var panel: NSPanel?
    private var bubble: PointerBubbleView?
    private var timer: Timer?
    private var screenFrame: NSRect = .zero
    private var stopAt: CFTimeInterval?

    private init() {}

    func setActive(_ active: Bool) {
        guard active != isActive else { return }
        isActive = active
        if active {
            start()
        } else {
            // Let the ring shrink and fade before the window goes away.
            stopAt = CACurrentMediaTime()
            bubble?.fade = true
        }
    }

    private func start() {
        stopAt = nil
        if let bubble {
            bubble.fade = false
            bubble.restart()
            return
        }
        guard let screen = NSScreen.main ?? NSScreen.screens.first else {
            isActive = false
            return
        }
        screenFrame = screen.frame
        let window = NSPanel(
            contentRect: screen.frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        window.level = .screenSaver
        window.backgroundColor = .clear
        window.isOpaque = false
        window.hasShadow = false
        window.ignoresMouseEvents = true
        window.hidesOnDeactivate = false
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        window.isReleasedWhenClosed = false
        let view = PointerBubbleView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.autoresizingMask = [.width, .height]
        view.restart()
        window.contentView = view
        window.orderFrontRegardless()
        panel = window
        bubble = view

        let next = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tick()
            }
        }
        RunLoop.main.add(next, forMode: .common)
        timer = next
    }

    private func teardown() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        panel = nil
        bubble = nil
        stopAt = nil
    }

    private func tick() {
        guard let panel, let bubble else {
            if !isActive { teardown() }
            return
        }
        if !isActive, let stopAt, CACurrentMediaTime() - stopAt > 0.2 {
            teardown()
            return
        }
        let mouse = NSEvent.mouseLocation
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }), screen.frame != screenFrame {
            screenFrame = screen.frame
            panel.setFrame(screen.frame, display: true)
            bubble.frame = NSRect(origin: .zero, size: screen.frame.size)
        }
        let inWindow = panel.convertPoint(fromScreen: mouse)
        let local = bubble.convert(inWindow, from: nil)
        bubble.pointer = local
        bubble.fade = !isActive && stopAt != nil
        bubble.needsDisplay = true
    }
}

/// The transparent overlay view: one soft ring, breathing gently around the
/// pointer. No trail, no dot, no label chip and no second cursor.
@MainActor
final class PointerBubbleView: NSView {
    var pointer: CGPoint = .zero
    var fade: Bool = false
    private var openedAt: CFTimeInterval = CACurrentMediaTime()

    override var isOpaque: Bool { false }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { false }

    func restart() {
        openedAt = CACurrentMediaTime()
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(bounds)
        let now = CACurrentMediaTime()
        let elapsed = max(0, now - openedAt)
        let open = 1 - pow(1 - min(1, elapsed / 0.24), 3)
        let shrink: CGFloat = fade ? 0.86 : 1
        let breathe = 1 + CGFloat(sin((now - openedAt) / 0.62)) * 0.035
        let radius = (15 + 11 * CGFloat(open)) * shrink * breathe
        let alpha = CGFloat(open) * (fade ? 0.6 : 1)

        // A soft neutral halo reads on dark and light apps alike.
        let haloRadius = radius * 2.3
        let haloColors = [
            CGColor(red: 1, green: 1, blue: 1, alpha: 0.11 * alpha),
            CGColor(red: 0.78, green: 0.84, blue: 0.94, alpha: 0.05 * alpha),
            CGColor(red: 0.78, green: 0.84, blue: 0.94, alpha: 0),
        ] as CFArray
        if let space = CGColorSpace(name: CGColorSpace.sRGB),
           let halo = CGGradient(colorsSpace: space, colors: haloColors, locations: [CGFloat(0), 0.55, 1]) {
            ctx.drawRadialGradient(
                halo,
                startCenter: pointer,
                startRadius: radius * 0.55,
                endCenter: pointer,
                endRadius: haloRadius,
                options: []
            )
        }

        let ring = CGRect(x: pointer.x - radius, y: pointer.y - radius, width: radius * 2, height: radius * 2)
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.05 * alpha))
        ctx.fillEllipse(in: ring)
        // A dark hairline outside the ring keeps it readable on light windows.
        ctx.setStrokeColor(CGColor(red: 0, green: 0, blue: 0, alpha: 0.24 * alpha))
        ctx.setLineWidth(2.4)
        ctx.strokeEllipse(in: ring.insetBy(dx: -0.8, dy: -0.8))
        ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.86 * alpha))
        ctx.setLineWidth(1.5)
        ctx.strokeEllipse(in: ring)
    }
}
