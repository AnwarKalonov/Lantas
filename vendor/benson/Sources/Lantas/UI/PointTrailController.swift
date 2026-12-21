import AppKit
import QuartzCore

/// Blue cursor trail and crosshair for the "Point & Ask" control in the Lantas
/// notch. While active, a click-through overlay follows the pointer on every
/// display, draws a soft blue trail, a lens ring and the label "Point to show
/// Lantas". It never takes clicks, keys or focus.
@MainActor
final class PointTrailController {
    static let shared = PointTrailController()

    private(set) var isActive = false
    private var panel: NSPanel?
    private var trail: PointTrailView?
    private var timer: Timer?
    private var screenFrame: NSRect = .zero

    private init() {}

    func setActive(_ active: Bool) {
        guard active != isActive else { return }
        isActive = active
        if active {
            start()
        } else {
            stop()
        }
    }

    private func start() {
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
        let view = PointTrailView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.autoresizingMask = [.width, .height]
        window.contentView = view
        window.orderFrontRegardless()
        panel = window
        trail = view

        let next = Timer(timeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tick()
            }
        }
        RunLoop.main.add(next, forMode: .common)
        timer = next
    }

    private func stop() {
        timer?.invalidate()
        timer = nil
        panel?.orderOut(nil)
        panel = nil
        trail = nil
    }

    private func tick() {
        guard isActive else { return }
        let mouse = NSEvent.mouseLocation
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(mouse) }), screen.frame != screenFrame {
            screenFrame = screen.frame
            panel?.setFrame(screen.frame, display: true)
            trail?.frame = NSRect(origin: .zero, size: screen.frame.size)
            trail?.reset()
        }
        guard let panel, let trail else { return }
        let inWindow = panel.convertPoint(fromScreen: mouse)
        let local = trail.convert(inWindow, from: nil)
        trail.addPoint(local)
        trail.prune()
        trail.needsDisplay = true
    }
}

/// The transparent overlay view: fading blue strokes, a lens ring at the
/// pointer and a small label beside it.
@MainActor
final class PointTrailView: NSView {
    private struct Stroke {
        let point: CGPoint
        let born: CFTimeInterval
    }

    private var strokes: [Stroke] = []
    private let trailDuration: CFTimeInterval = 0.85

    override var isOpaque: Bool { false }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { false }

    func reset() {
        strokes.removeAll()
        needsDisplay = true
    }

    func addPoint(_ point: CGPoint) {
        let now = CACurrentMediaTime()
        if let last = strokes.last, hypot(last.point.x - point.x, last.point.y - point.y) < 2.0 {
            return
        }
        strokes.append(Stroke(point: point, born: now))
        if strokes.count > 200 {
            strokes.removeFirst(strokes.count - 200)
        }
    }

    func prune() {
        let cutoff = CACurrentMediaTime() - trailDuration
        let before = strokes.count
        strokes.removeAll { $0.born < cutoff }
        if strokes.count != before {
            needsDisplay = true
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(bounds)
        let now = CACurrentMediaTime()

        // Blue trail: wide and soft for fresh points, thin and faint for old ones.
        if strokes.count > 1 {
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            for index in 1..<strokes.count {
                let a = strokes[index - 1]
                let b = strokes[index]
                let age = max(0.0, min(1.0, (now - b.born) / trailDuration))
                let strength = CGFloat(1.0 - age)
                ctx.setStrokeColor(CGColor(red: 0.557, green: 0.706, blue: 0.831, alpha: 0.85 * strength))
                ctx.setLineWidth(3.0 + 5.0 * strength)
                ctx.move(to: a.point)
                ctx.addLine(to: b.point)
                ctx.strokePath()
            }
        }

        let mouse: CGPoint
        if let window {
            mouse = convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
        } else {
            mouse = .zero
        }

        // Lens ring at the pointer.
        let ring = CGRect(x: mouse.x - 13, y: mouse.y - 13, width: 26, height: 26)
        ctx.setFillColor(CGColor(red: 0.557, green: 0.706, blue: 0.831, alpha: 0.22))
        ctx.fillEllipse(in: ring)
        ctx.setStrokeColor(CGColor(red: 0.557, green: 0.706, blue: 0.831, alpha: 0.95))
        ctx.setLineWidth(2)
        ctx.strokeEllipse(in: ring)
        ctx.setFillColor(CGColor(gray: 1, alpha: 0.95))
        ctx.fillEllipse(in: CGRect(x: mouse.x - 2.5, y: mouse.y - 2.5, width: 5, height: 5))

        // Label chip beside the pointer.
        let label = "Point to show Lantas"
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
            .foregroundColor: NSColor.white,
        ]
        let textSize = (label as NSString).size(withAttributes: attrs)
        var chip = CGRect(
            x: mouse.x + 18,
            y: mouse.y + 18,
            width: textSize.width + 18,
            height: textSize.height + 9
        )
        if chip.maxX > bounds.maxX - 8 { chip.origin.x = bounds.maxX - chip.width - 8 }
        if chip.maxY > bounds.maxY - 8 { chip.origin.y = bounds.maxY - chip.height - 8 }
        if chip.minX < 8 { chip.origin.x = 8 }
        if chip.minY < 8 { chip.origin.y = 8 }
        let chipPath = CGPath(
            roundedRect: chip,
            cornerWidth: chip.height / 2.0,
            cornerHeight: chip.height / 2.0,
            transform: nil
        )
        ctx.setFillColor(CGColor(red: 0.067, green: 0.094, blue: 0.153, alpha: 0.88))
        ctx.addPath(chipPath)
        ctx.fillPath()
        ctx.setStrokeColor(CGColor(red: 0.557, green: 0.706, blue: 0.831, alpha: 0.55))
        ctx.setLineWidth(1)
        ctx.addPath(chipPath)
        ctx.strokePath()
        (label as NSString).draw(
            at: CGPoint(x: chip.minX + 9, y: chip.minY + 4.5),
            withAttributes: attrs
        )
    }
}
