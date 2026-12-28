//
//  LantasThinkingOrbView.swift
//  Lantas Notch
//
//  SwiftUI port of thinking-orbs (https://github.com/Jakubantalik/thinking-orbs,
//  MIT © Jakub Antalik). The geometry is a direct transcription of
//  vendor/thinking-orbs/src/engine/*.ts and src/presets.ts: every state draws a
//  z-sorted list of grayscale dots (and edges for "connecting") on a Canvas.
//  The notch is always dark, so ink is mirrored (1 - white), exactly like the
//  upstream paint() on a dark substrate.
//

import Foundation
import SwiftUI

/// A dotted thinking orb. `state` is one of the nine upstream state names:
/// working, searching, solving, listening, connecting, weaving, composing,
/// breathing, shaping. Unknown names fall back to "working".
struct LantasThinkingOrb: View {
    var state: String
    var size: CGFloat
    var speed: Double

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(state: String = "working", size: CGFloat = 24, speed: Double = 1) {
        self.state = state
        self.size = size
        self.speed = speed
    }

    var body: some View {
        let bucket = size >= 40 ? 64 : 20
        let presetSize = Double(bucket)
        let resolved = TOEngine.resolve(state: state, bucket: bucket)
        let drawSize = max(Double(size), 1)
        let scale = drawSize / presetSize
        let label = TOEngine.label(for: state)
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: reduceMotion)) { context in
            let t = reduceMotion
                ? 0.6
                : context.date.timeIntervalSinceReferenceDate * resolved.speed * speed
            let frame = TOEngine.frame(mode: resolved.mode, size: presetSize, t: t, opts: resolved.opts)
            let k = CGFloat(scale)
            Canvas { context, _ in
                for line in frame.lines {
                    var path = Path()
                    path.move(to: CGPoint(x: CGFloat(line.x1) * k, y: CGFloat(line.y1) * k))
                    path.addLine(to: CGPoint(x: CGFloat(line.x2) * k, y: CGFloat(line.y2) * k))
                    let gray = 1 - TOEngine.clamp01(line.white)
                    context.stroke(
                        path,
                        with: .color(Color(white: Double(gray), opacity: line.a ?? 1)),
                        lineWidth: max(0.01, CGFloat(line.w) * k)
                    )
                }
                for dot in frame.dots {
                    let radius = CGFloat(dot.r) * k
                    let rect = CGRect(
                        x: CGFloat(dot.x) * k - radius,
                        y: CGFloat(dot.y) * k - radius,
                        width: radius * 2,
                        height: radius * 2
                    )
                    let gray = 1 - TOEngine.clamp01(dot.white)
                    context.fill(
                        Path(ellipseIn: rect),
                        with: .color(Color(white: Double(gray), opacity: dot.a ?? 1))
                    )
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(false)
        .accessibilityElement()
        .accessibilityLabel(Text(label))
    }
}

/// Pure geometry: frame functions, preset resolution and scaling.
private enum TOEngine {
    struct Dot {
        var x: Double
        var y: Double
        var z: Double
        var r: Double
        var white: Double
        var a: Double?
    }

    struct Line {
        var x1: Double
        var y1: Double
        var x2: Double
        var y2: Double
        var white: Double
        var a: Double?
        var w: Double
    }

    struct Frame {
        var dots: [Dot]
        var lines: [Line]
    }

    struct Resolved {
        var mode: String
        var speed: Double
        var opts: [String: Double]
    }

    struct Preset {
        var speed: Double
        var count: Double
        var size: Double
        var extra: [String: Double]
    }

    struct Move {
        var axis: Int
        var lo: Double
        var hi: Double
        var ang: Double
    }

    struct SolveState {
        var amount: [Double]
        var active: Int
    }

    typealias Projector = (Double, Double, Double) -> (Double, Double, Double)
    typealias PathFn = (Double) -> (Double, Double)

    // MARK: - Shared primitives

    static func clamp01(_ value: Double) -> Double {
        min(1, max(0, value))
    }

    static func label(for state: String) -> String {
        switch state.lowercased() {
        case "searching": return "Searching…"
        case "solving": return "Solving…"
        case "listening": return "Listening…"
        case "connecting": return "Connecting…"
        case "weaving": return "Weaving…"
        case "composing": return "Composing…"
        case "breathing": return "Thinking…"
        case "shaping": return "Shaping…"
        default: return "Working…"
        }
    }

    static func num(_ o: [String: Double], _ key: String, _ fallback: Double) -> Double {
        o[key] ?? fallback
    }

    static func lerp(_ a: Double, _ b: Double, _ f: Double) -> Double {
        a + (b - a) * f
    }

    static func frac(_ x: Double) -> Double {
        x - floor(x)
    }

    /// Deterministic hash in [0, 1).
    static func hashD(_ a: Double, _ b: Double) -> Double {
        let h = sin(a * 12.9898 + b * 78.233) * 43758.5453
        return h - floor(h)
    }

    /// Value noise on a 2D lattice — smooth, deterministic, cheap.
    static func vnoise(_ x: Double, _ y: Double) -> Double {
        let xi = floor(x)
        let yi = floor(y)
        var fx = x - xi
        var fy = y - yi
        fx = fx * fx * (3 - 2 * fx)
        fy = fy * fy * (3 - 2 * fy)
        let a = hashD(xi, yi)
        let b = hashD(xi + 1, yi)
        let c = hashD(xi, yi + 1)
        let d = hashD(xi + 1, yi + 1)
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
    }

    /// Stable directions on a unit sphere (Fibonacci lattice).
    static func fibDir(_ index: Double, _ n: Double) -> (Double, Double, Double) {
        let golden = Double.pi * (3 - sqrt(5))
        let y = 1 - (2 * (index + 0.5)) / n
        let rad = sqrt(1 - y * y)
        let a = index * golden
        return (rad * cos(a), y, rad * sin(a))
    }

    /// Shortest signed angular distance, wrapped to (-π, π].
    static func angleDelta(_ a: Double, _ b: Double) -> Double {
        atan2(sin(a - b), cos(a - b))
    }

    /// Shared spin + tilt + orthographic projection.
    static func makeProj(yaw: Double, tilt: Double, cx: Double, cy: Double, scale: Double) -> Projector {
        let st = sin(tilt)
        let ct = cos(tilt)
        let sy = sin(yaw)
        let cyw = cos(yaw)
        return { x, y, z in
            let x1 = x * cyw + z * sy
            let z1 = -x * sy + z * cyw
            let y1 = y * ct - z1 * st
            let z2 = y * st + z1 * ct
            return (cx + x1 * scale, cy - y1 * scale, z2)
        }
    }

    /// Dot radii were tuned for a 300pt frame; sub-linear scaling keeps small
    /// spinners legible.
    static func radiusScale(_ size: Double, _ power: Double) -> Double {
        pow(size / 300, power)
    }

    /// Drop invisible marks, clamp radii to the mode's floor and z-sort
    /// far→near. The sort is stable so equal-z dots keep their draw order.
    static func finalize(_ dots: [Dot], _ lines: [Line], _ rawMin: Double?) -> Frame {
        let rMin = rawMin ?? 0.3
        var visible: [Dot] = []
        visible.reserveCapacity(dots.count)
        for var d in dots {
            if (d.a ?? 1) < 0.02 { continue }
            d.r = max(rMin, d.r)
            visible.append(d)
        }
        let order = visible.enumerated().sorted { lhs, rhs in
            if lhs.element.z == rhs.element.z { return lhs.offset < rhs.offset }
            return lhs.element.z < rhs.element.z
        }
        let shownLines = lines.filter { ($0.a ?? 1) >= 0.02 }
        return Frame(dots: order.map { $0.element }, lines: shownLines)
    }

    // MARK: - Profiles, scaling and presets

    static let countPairs: [[String]] = [
        ["latRings", "lonDensity"],
        ["rings", "lonDensity"],
        ["lanes", "segs"]
    ]
    static let countKeys: [String] = ["orbitN", "ghostN", "nodeN", "strandN", "signals"]
    static let iconKeys: [String] = ["iconD"]
    static let radiusKeys: [String] = [
        "rBase", "rDepth", "rActive", "rDot", "ghostR", "partR", "partRDepth", "nodeR", "nodeRDepth"
    ]

    static func scaleCounts(_ input: [String: Double], _ scale: Double) -> [String: Double] {
        var out = input
        let rt = sqrt(scale)
        var done = Set<String>()
        for pair in countPairs {
            let a = pair[0]
            let b = pair[1]
            if let va = out[a], let vb = out[b], !done.contains(a), !done.contains(b) {
                out[a] = max(2, (va * rt).rounded())
                out[b] = max(2, (vb * rt).rounded())
                done.insert(a)
                done.insert(b)
            }
        }
        for key in countKeys {
            if let v = out[key], v != 0, !done.contains(key) {
                out[key] = max(1, (v * scale).rounded())
            }
        }
        for key in iconKeys {
            if let v = out[key] {
                out[key] = max(0.02, v * scale)
            }
        }
        return out
    }

    static func scaleRadii(_ input: [String: Double], _ scale: Double) -> [String: Double] {
        var out = input
        for key in radiusKeys {
            if let v = out[key] {
                out[key] = v * scale
            }
        }
        out["rSizeMul"] = (out["rSizeMul"] ?? 1) * scale
        return out
    }

    static let baseProfiles: [String: [String: Double]] = [
        "globe": [
            "latRings": 17, "lonDensity": 44, "rBase": 0.6, "rDepth": 1.7, "rBoost": 1.0,
            "inkFar": 0.62, "inkSpan": 0.54, "rsPow": 0.6, "rMin": 0.3
        ],
        "orbits": [
            "orbitN": 12, "ghostN": 40, "ghostR": 0.9, "ghostA": 0.5, "particles": 3,
            "partR": 1.2, "partRDepth": 1.6, "rsPow": 0.6, "rMin": 0.3
        ],
        "rubik": [
            "latRings": 15, "lonDensity": 40, "moveCount": 14, "rBase": 0.6, "rDepth": 1.7,
            "rActive": 0.3, "inkFar": 0.62, "inkSpan": 0.54, "rsPow": 0.6, "rMin": 0.3
        ],
        "wave": [
            "rings": 15, "lonDensity": 40, "rBase": 0.6, "rDepth": 1.7, "rsPow": 0.6, "rMin": 0.3
        ],
        "web": [
            "nodeN": 30, "thr": 0.72, "signals": 5, "nodeR": 1.4, "nodeRDepth": 1.8, "lineW": 0.8,
            "rsPow": 0.6, "rMin": 0.3
        ],
        "braid": [
            "strandN": 52, "turns": 3.0, "ghostN": 150, "rBase": 1.2, "rDepth": 1.8,
            "rsPow": 0.6, "rMin": 0.3
        ],
        "ribbon": [
            "lanes": 5, "segs": 88, "ghostN": 150, "rBase": 1.1, "rDepth": 1.7,
            "rsPow": 0.6, "rMin": 0.3
        ],
        "ring": [
            "lanes": 5, "segs": 88, "ghostN": 0, "faceOn": 1, "rBase": 1.1, "rDepth": 1.7,
            "rsPow": 0.6, "rMin": 0.3
        ],
        "morph": [
            "rDot": 0.021, "iconD": 1, "rMin": 0.25
        ]
    ]

    static let presets: [String: [Int: Preset]] = [
        "orbits": [
            64: Preset(speed: 1.885, count: 1, size: 1, extra: [:]),
            20: Preset(speed: 3.9, count: 0.238, size: 2.4, extra: [:])
        ],
        "globe": [
            64: Preset(speed: 2.015, count: 0.42, size: 1.15, extra: ["scanMul": 4.08, "dimBase": 0.45]),
            20: Preset(speed: 2.665, count: 0.105, size: 1.75, extra: ["scanMul": 4.335, "dimBase": 0.45])
        ],
        "rubik": [
            64: Preset(speed: 1.82, count: 0.35, size: 1.05, extra: [:]),
            20: Preset(speed: 1.95, count: 0.088, size: 1.9, extra: [:])
        ],
        "wave": [
            64: Preset(speed: 4.388, count: 0.341, size: 1, extra: [:]),
            20: Preset(speed: 3.998, count: 0.105, size: 1.6, extra: [:])
        ],
        "web": [
            64: Preset(speed: 3.315, count: 1.35, size: 0.95, extra: [:]),
            20: Preset(speed: 6.63, count: 0.25, size: 1.52, extra: [:])
        ],
        "braid": [
            64: Preset(speed: 1.625, count: 0.5, size: 1, extra: [:]),
            20: Preset(speed: 2.75, count: 0.1125, size: 1.36, extra: [:])
        ],
        "ribbon": [
            64: Preset(speed: 2.34, count: 0.25, size: 0.85, extra: ["spin": 0, "bandMul": 3.9, "wobMul": 1]),
            20: Preset(speed: 3.12, count: 0.051, size: 1.073, extra: ["spin": 0, "bandMul": 4.94, "wobMul": 1])
        ],
        "ring": [
            64: Preset(speed: 3.24, count: 0.25, size: 0.956, extra: ["spin": 0, "bandMul": 3.627, "wobMul": 0.368]),
            20: Preset(speed: 3.78, count: 0.028, size: 1.622, extra: ["spin": 0, "bandMul": 3.968, "wobMul": 0.565])
        ],
        "morph": [
            64: Preset(speed: 2.405, count: 0.702, size: 0.395, extra: ["spread": 1.45]),
            20: Preset(speed: 2.08, count: 0.53, size: 1.011, extra: ["spread": 1.45])
        ]
    ]

    static let stateModes: [String: String] = [
        "working": "orbits",
        "searching": "globe",
        "solving": "rubik",
        "listening": "wave",
        "connecting": "web",
        "weaving": "braid",
        "composing": "ribbon",
        "breathing": "ring",
        "shaping": "morph"
    ]

    static func resolve(state: String, bucket: Int) -> Resolved {
        let clean = state.lowercased()
        let name = stateModes[clean] != nil ? clean : "working"
        let mode = stateModes[name] ?? "orbits"
        guard let preset = presets[mode]?[bucket == 64 ? 64 : 20] else {
            return Resolved(mode: mode, speed: 1, opts: baseProfiles[mode] ?? [:])
        }
        var opts = baseProfiles[mode] ?? [:]
        if preset.count != 1 { opts = scaleCounts(opts, preset.count) }
        if preset.size != 1 { opts = scaleRadii(opts, preset.size) }
        for (key, value) in preset.extra { opts[key] = value }
        return Resolved(mode: mode, speed: preset.speed, opts: opts)
    }

    static func frame(mode: String, size: Double, t: Double, opts: [String: Double]) -> Frame {
        switch mode {
        case "orbits": return frameOrbits(size, t, opts)
        case "globe": return frameGlobe(size, t, opts)
        case "rubik": return frameRubik(size, t, opts)
        case "wave": return frameWave(size, t, opts)
        case "web": return frameWeb(size, t, opts)
        case "braid": return frameBraid(size, t, opts)
        case "ribbon", "ring": return frameRibbon(size, t, opts)
        case "morph": return frameMorph(size, t, opts)
        default: return Frame(dots: [], lines: [])
        }
    }

    // MARK: - Orbits (working)

    static func frameOrbits(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.82
        let pt = makeProj(yaw: t * 0.12, tilt: 0.3, cx: cx, cy: cy, scale: 1)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        let orbitN = max(0, Int(num(o, "orbitN", 12).rounded()))
        let ghostN = max(1, Int(num(o, "ghostN", 40).rounded()))
        let particles = max(1, Int(num(o, "particles", 3).rounded()))
        let ghostR = num(o, "ghostR", 0.9)
        let ghostA = num(o, "ghostA", 0.5)
        let partR = num(o, "partR", 1.2)
        let partRDepth = num(o, "partRDepth", 1.6)
        var dots: [Dot] = []
        for orb in 0..<orbitN {
            let index = Double(orb)
            let h1 = hashD(index, 1.7)
            let h2 = hashD(index, 5.2)
            let h3 = hashD(index, 8.9)
            let ro = R * (0.45 + 0.52 * h1)
            let th = h1 * 2 * Double.pi
            let phi = acos(2 * h2 - 1)
            let nx = sin(phi) * cos(th)
            let ny = cos(phi)
            let nz = sin(phi) * sin(th)
            var ux = -ny
            var uy = nx
            let uz = 0.0
            let ul = max(1e-6, sqrt(ux * ux + uy * uy))
            ux /= ul
            uy /= ul
            let vx = ny * uz - nz * uy
            let vy = nz * ux - nx * uz
            let vz = nx * uy - ny * ux
            let speed = (0.25 + 0.55 * h3) * (h3 > 0.5 ? 1.0 : -1.0)
            for k in 0..<ghostN {
                let a = (Double(k) / Double(ghostN)) * 2 * Double.pi
                let p = pt(
                    (ux * cos(a) + vx * sin(a)) * ro,
                    (uy * cos(a) + vy * sin(a)) * ro,
                    (uz * cos(a) + vz * sin(a)) * ro
                )
                let depth = (p.2 / ro + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: ghostR * rs,
                    white: 0.72,
                    a: ghostA * (0.4 + 0.6 * depth)
                ))
            }
            for m in 0..<particles {
                let a = t * speed + (Double(m) / Double(particles)) * 2 * Double.pi + h2 * 6
                let p = pt(
                    (ux * cos(a) + vx * sin(a)) * ro,
                    (uy * cos(a) + vy * sin(a)) * ro,
                    (uz * cos(a) + vz * sin(a)) * ro
                )
                let depth = (p.2 / ro + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (partR + partRDepth * depth) * rs,
                    white: 0.3 - 0.22 * depth,
                    a: nil
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Globe (searching)

    static func frameGlobe(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let spin = 0.5
        let cx = size / 2
        let cy = size / 2
        let radius = (size / 2) * 0.82
        let tilt = 0.4 + 0.06 * sin(t * 0.35)
        let pt = makeProj(yaw: t * spin, tilt: tilt, cx: cx, cy: cy, scale: radius)
        let scan = t * (spin + (1.7 - spin) * num(o, "scanMul", 1))
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        let dimBase = num(o, "dimBase", 1)
        let latRings = max(1, Int(num(o, "latRings", 17).rounded()))
        let lonDensity = num(o, "lonDensity", 44)
        let rBase = num(o, "rBase", 0.6)
        let rDepth = num(o, "rDepth", 1.7)
        let rBoost = num(o, "rBoost", 1)
        let inkFar = num(o, "inkFar", 0.62)
        let inkSpan = num(o, "inkSpan", 0.54)
        var dots: [Dot] = []
        for li in 0...latRings {
            let lat = -Double.pi / 2 + (Double(li) / Double(latRings)) * Double.pi
            let cosLat = cos(lat)
            let sinLat = sin(lat)
            let lonCount = max(1, Int((abs(cosLat) * lonDensity).rounded()))
            for lj in 0..<lonCount {
                let lon = (Double(lj) / Double(lonCount)) * 2 * Double.pi
                let p = pt(cosLat * cos(lon), sinLat, cosLat * sin(lon))
                let depth = (p.2 + 1) / 2
                let d = angleDelta(lon + t * spin, scan)
                let boost = exp(-(d * d) / 0.18) * max(0, p.2)
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (rBase + rDepth * depth + rBoost * boost) * rs,
                    white: inkFar - inkSpan * depth,
                    a: dimBase + (1 - dimBase) * min(1, boost)
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Rubik (solving)

    static func makeMoves(_ count: Int) -> [Move] {
        var moves: [Move] = []
        moves.reserveCapacity(count)
        for i in 0..<count {
            let d = Double(i)
            let axis = min(2, Int(floor(hashD(d, 2.3) * 3)))
            let lo = -1.0 + 0.5 * Double(min(3, Int(floor(hashD(d, 5.9) * 4))))
            let dir: Double = hashD(d, 7.7) < 0.5 ? 1.0 : -1.0
            moves.append(Move(axis: axis, lo: lo, hi: lo + 0.5, ang: (dir * Double.pi) / 2))
        }
        return moves
    }

    static func solveCycle(_ time: Double, count: Int, slotDur: Double, rest: Double) -> SolveState {
        let cyc = 2 * Double(count) * slotDur + rest
        let tc = time.truncatingRemainder(dividingBy: cyc)
        var amount = [Double](repeating: 0, count: count)
        var active = -1
        if tc < 2 * Double(count) * slotDur {
            let slot = Int(floor(tc / slotDur))
            let p = (tc - Double(slot) * slotDur) / slotDur
            let cl = min(1, p / 0.7)
            let ep = 1 - pow(1 - cl, 3)
            if slot < count {
                if slot > 0 {
                    for i in 0..<slot { amount[i] = 1 }
                }
                amount[slot] = ep
                active = slot
            } else {
                let u = 2 * count - 1 - slot
                if u > 0 {
                    for i in 0..<u { amount[i] = 1 }
                }
                if u >= 0 && u < count {
                    amount[u] = 1 - ep
                }
                active = u
            }
        }
        return SolveState(amount: amount, active: active)
    }

    static func applyMoves(
        _ start: (Double, Double, Double),
        _ moves: [Move],
        _ sc: SolveState
    ) -> (Double, Double, Double, Bool) {
        var x = start.0
        var y = start.1
        var z = start.2
        var inActive = false
        for i in 0..<moves.count {
            if sc.amount[i] <= 0 { continue }
            let mv = moves[i]
            let coord = mv.axis == 0 ? x : (mv.axis == 1 ? y : z)
            if coord < mv.lo || coord >= mv.hi { continue }
            if i == sc.active { inActive = true }
            let a = mv.ang * sc.amount[i]
            let ca = cos(a)
            let sa = sin(a)
            if mv.axis == 0 {
                let y2 = y * ca - z * sa
                z = y * sa + z * ca
                y = y2
            } else if mv.axis == 1 {
                let x2 = x * ca + z * sa
                z = -x * sa + z * ca
                x = x2
            } else {
                let x2 = x * ca - y * sa
                y = x * sa + y * ca
                x = x2
            }
        }
        return (x, y, z, inActive)
    }

    static func frameRubik(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.82
        let pt = makeProj(yaw: t * 0.55, tilt: 0.35 + 0.1 * sin(t * 0.9), cx: cx, cy: cy, scale: R)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        let moveCount = max(1, Int(num(o, "moveCount", 14).rounded()))
        let moves = makeMoves(moveCount)
        let sc = solveCycle(t, count: moveCount, slotDur: 0.42, rest: 1.2)
        let latRings = max(1, Int(num(o, "latRings", 15).rounded()))
        let lonDensity = num(o, "lonDensity", 40)
        let rBase = num(o, "rBase", 0.6)
        let rDepth = num(o, "rDepth", 1.7)
        let rActive = num(o, "rActive", 0.3)
        let inkFar = num(o, "inkFar", 0.62)
        let inkSpan = num(o, "inkSpan", 0.54)
        var dots: [Dot] = []
        for li in 0...latRings {
            let lat = -Double.pi / 2 + (Double(li) / Double(latRings)) * Double.pi
            let cosLat = cos(lat)
            let sinLat = sin(lat)
            let lonCount = max(1, Int((abs(cosLat) * lonDensity).rounded()))
            for lj in 0..<lonCount {
                let lon = (Double(lj) / Double(lonCount)) * 2 * Double.pi
                let moved = applyMoves((cosLat * cos(lon), sinLat, cosLat * sin(lon)), moves, sc)
                let p = pt(moved.0, moved.1, moved.2)
                let depth = (p.2 + 1) / 2
                let inActive = moved.3
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (rBase + rDepth * depth + (inActive ? rActive : 0)) * rs,
                    white: inkFar - inkSpan * depth - (inActive ? 0.14 : 0),
                    a: nil
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Wave (listening)

    static func frameWave(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.874
        let pt = makeProj(yaw: t * 0.18, tilt: 0.38, cx: cx, cy: cy, scale: 1)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        let rings = max(1, Int(num(o, "rings", 15).rounded()))
        let lonDensity = num(o, "lonDensity", 40)
        let rBase = num(o, "rBase", 0.6)
        let rDepth = num(o, "rDepth", 1.7)
        var dots: [Dot] = []
        for ri in 0...rings {
            let riD = Double(ri)
            let lat = -Double.pi / 2 + (riD / Double(rings)) * Double.pi
            let cosLat = cos(lat)
            let sinLat = sin(lat)
            let w = 0.62 * sin(t * 2.1 - riD * 0.52) + 0.38 * sin(t * 1.27 + riD * 0.83)
            let rr = R * (0.88 + 0.105 * w)
            let lonCount = max(1, Int((abs(cosLat) * lonDensity).rounded()))
            for lj in 0..<lonCount {
                let lon = (Double(lj) / Double(lonCount)) * 2 * Double.pi
                let p = pt(cosLat * cos(lon) * rr, sinLat * rr, cosLat * sin(lon) * rr)
                let depth = (p.2 / R + 1) / 2
                let crest = max(0, w)
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (rBase + rDepth * depth) * (1 + 0.4 * crest) * rs,
                    white: 0.66 - 0.56 * depth - 0.1 * crest,
                    a: nil
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Web (connecting)

    static func frameWeb(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.8 * num(o, "spread", 1)
        let pt = makeProj(yaw: t * 0.12, tilt: 0.32, cx: cx, cy: cy, scale: R)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        let nodeN = max(1, Int(num(o, "nodeN", 30).rounded()))
        let thr = num(o, "thr", 0.72)
        let nodeR = num(o, "nodeR", 1.4)
        let nodeRDepth = num(o, "nodeRDepth", 1.8)
        var nodes: [(Double, Double, Double)] = []
        nodes.reserveCapacity(nodeN)
        for i in 0..<nodeN {
            let di = Double(i)
            let d = fibDir(di, Double(nodeN))
            let x = d.0 + 0.3 * (vnoise(di * 0.31 + 9, t * 0.24) - 0.5) * 2
            let y = d.1 + 0.3 * (vnoise(di * 0.53 + 27, t * 0.21) - 0.5) * 2
            let z = d.2 + 0.3 * (vnoise(di * 0.77 + 55, t * 0.27) - 0.5) * 2
            let l = sqrt(x * x + y * y + z * z)
            nodes.append((x / l, y / l, z / l))
        }
        var lines: [Line] = []
        var dots: [Dot] = []
        if nodeN > 1 {
            for i in 0..<(nodeN - 1) {
                for j in (i + 1)..<nodeN {
                    let dx = nodes[i].0 - nodes[j].0
                    let dy = nodes[i].1 - nodes[j].1
                    let dz = nodes[i].2 - nodes[j].2
                    let dist = sqrt(dx * dx + dy * dy + dz * dz)
                    if dist >= thr { continue }
                    let p1 = pt(nodes[i].0, nodes[i].1, nodes[i].2)
                    let p2 = pt(nodes[j].0, nodes[j].1, nodes[j].2)
                    let depth = ((p1.2 + p2.2) / 2 + 1) / 2
                    lines.append(Line(
                        x1: p1.0, y1: p1.1, x2: p2.0, y2: p2.1,
                        white: 0.42,
                        a: (1 - dist / thr) * (0.3 + 0.55 * depth),
                        w: max(0.6, num(o, "lineW", 0.8) * rs)
                    ))
                }
            }
        }
        for i in 0..<nodeN {
            let p = pt(nodes[i].0, nodes[i].1, nodes[i].2)
            let depth = (p.2 + 1) / 2
            let pulse = 1 + 0.25 * sin(t * 1.4 + Double(i) * 2.7)
            dots.append(Dot(
                x: p.0, y: p.1, z: p.2,
                r: (nodeR + nodeRDepth * depth) * pulse * rs,
                white: 0.55 - 0.45 * depth,
                a: nil
            ))
        }
        let signals = max(0, Int(num(o, "signals", 5).rounded()))
        for s in 0..<signals {
            let ds = Double(s)
            let seg = floor(t * 0.55 + ds * 7.31)
            let a = Int(floor(hashD(seg, ds * 3.1 + 1.7) * Double(nodeN)))
            let b = Int(floor(hashD(seg, ds * 5.7 + 4.2) * Double(nodeN)))
            if a == b { continue }
            if a < 0 || a >= nodeN || b < 0 || b >= nodeN { continue }
            let f = frac(t * 0.55 + ds * 7.31)
            let x = lerp(nodes[a].0, nodes[b].0, f)
            let y = lerp(nodes[a].1, nodes[b].1, f)
            let z = lerp(nodes[a].2, nodes[b].2, f)
            let l = max(1e-6, sqrt(x * x + y * y + z * z))
            let p = pt(x / l, y / l, z / l)
            let depth = (p.2 + 1) / 2
            dots.append(Dot(
                x: p.0, y: p.1, z: p.2,
                r: (nodeR * 1.5 + nodeRDepth * depth) * rs,
                white: 0.05,
                a: 0.5 + 0.5 * depth
            ))
        }
        return finalize(dots, lines, num(o, "rMin", 0.3))
    }

    // MARK: - Braid (weaving)

    static func frameBraid(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.76
        let pt = makeProj(yaw: t * 0.4, tilt: 0.3, cx: cx, cy: cy, scale: 1)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        var dots: [Dot] = []
        let ghostN = max(0, Int(num(o, "ghostN", 150).rounded()))
        if ghostN > 0 {
            for i in 0..<ghostN {
                let d = fibDir(Double(i), Double(ghostN))
                let p = pt(d.0 * R, d.1 * R, d.2 * R)
                let depth = (p.2 / R + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: 0.8 * rs,
                    white: 0.78,
                    a: 0.1 + 0.22 * depth
                ))
            }
        }
        let strandN = max(1, Int(num(o, "strandN", 52).rounded()))
        let turns = num(o, "turns", 3)
        let rBase = num(o, "rBase", 1.2)
        let rDepth = num(o, "rDepth", 1.8)
        for s in 0..<3 {
            let phase = (Double(s) / 3) * 2 * Double.pi
            for i in 0..<strandN {
                let u = (frac(Double(i) / Double(strandN) + t * 0.045) * 2 - 1) * 0.96
                let surf = sqrt(max(0, 1 - u * u))
                let endFade = min(1, (1 - abs(u)) / 0.1)
                let a = u * Double.pi * turns + phase
                let weave = 1 + 0.075 * sin(u * Double.pi * turns * 2 + phase * 2 + t * 0.8)
                let rr = surf * R * weave
                let p = pt(cos(a) * rr, u * R * weave, sin(a) * rr)
                let depth = (p.2 / R + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (rBase + rDepth * depth) * rs,
                    white: 0.55 - 0.45 * depth,
                    a: endFade * (0.45 + 0.55 * depth)
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Ribbon and ring (composing, breathing)

    static func frameRibbon(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let cx = size / 2
        let cy = size / 2
        let R = (size / 2) * 0.78
        let spin = num(o, "spin", 1)
        let camTilt = 0.3
        let pt = makeProj(yaw: t * 0.1 * spin, tilt: camTilt, cx: cx, cy: cy, scale: 1)
        let rs = radiusScale(size, num(o, "rsPow", 0.6))
        var dots: [Dot] = []
        let ghostN = max(0, Int(num(o, "ghostN", 150).rounded()))
        if ghostN > 0 {
            for i in 0..<ghostN {
                let d = fibDir(Double(i), Double(ghostN))
                let p = pt(d.0 * R, d.1 * R, d.2 * R)
                let depth = (p.2 / R + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: 0.8 * rs,
                    white: 0.78,
                    a: 0.1 + 0.22 * depth
                ))
            }
        }
        let ya = t * 0.24 * spin
        let faceOn = num(o, "faceOn", 0) != 0
        let ta = faceOn ? -camTilt : 0.55 + 0.3 * sin(t * 0.18) * spin
        let ux = cos(ya)
        let uy = 0.0
        let uz = sin(ya)
        let vx = -uz * sin(ta)
        let vy = cos(ta)
        let vz = ux * sin(ta)
        let nx = uy * vz - uz * vy
        let ny = uz * vx - ux * vz
        let nz = ux * vy - uy * vx
        let wobMul = num(o, "wobMul", 1)
        let wobAmp = 0.23 * wobMul
        let baseR = faceOn ? R / (1 + 0.85 * wobAmp) : R
        let baseLanes = num(o, "lanes", 5)
        let segs = max(1, Int(num(o, "segs", 88).rounded()))
        let lanes = max(1, Int((baseLanes * num(o, "bandMul", 1)).rounded()))
        let rBase = num(o, "rBase", 1.1)
        let rDepth = num(o, "rDepth", 1.7)
        for w in 0..<lanes {
            let dw = Double(w)
            let mid = Double(lanes - 1) / 2
            let laneOff = (dw - mid) * 0.075
            let edge = abs(dw - mid) / max(1, Double(lanes - 1) / 2)
            for k in 0..<segs {
                let a = (Double(k) / Double(segs)) * 2 * Double.pi
                let wob = (
                    0.16 * sin(a * 3 - t * 1.7 + dw * 0.22) + 0.07 * sin(a * 5 + t * 1.1)
                ) * wobMul
                let radial = faceOn ? 1 + wob : 1.0
                let off = faceOn ? laneOff : laneOff + wob
                let x = ux * cos(a) + vx * sin(a) + nx * off
                let y = uy * cos(a) + vy * sin(a) + ny * off
                let z = uz * cos(a) + vz * sin(a) + nz * off
                let l = sqrt(x * x + y * y + z * z)
                let rr = baseR * radial
                let p = pt((x / l) * rr, (y / l) * rr, (z / l) * rr)
                let depth = (p.2 / R + 1) / 2
                dots.append(Dot(
                    x: p.0, y: p.1, z: p.2,
                    r: (rBase + rDepth * depth) * (1 - 0.25 * edge) * rs,
                    white: 0.52 - 0.44 * depth + 0.18 * edge,
                    a: 0.4 + 0.6 * depth
                ))
            }
        }
        return finalize(dots, [], num(o, "rMin", 0.3))
    }

    // MARK: - Morph (shaping)

    static func smoothE(_ x: Double) -> Double {
        x * x * (3 - 2 * x)
    }

    static func polyPath(_ verts: [(Double, Double)]) -> PathFn {
        let count = verts.count
        var segLengths: [Double] = []
        var total = 0.0
        for i in 0..<count {
            let a = verts[i]
            let b = verts[(i + 1) % count]
            let l = hypot(b.0 - a.0, b.1 - a.1)
            segLengths.append(l)
            total += l
        }
        return { f in
            var target = f * total
            var i = 0
            while target > segLengths[i] && i < count - 1 {
                target -= segLengths[i]
                i += 1
            }
            let a = verts[i]
            let b = verts[(i + 1) % count]
            let ff = segLengths[i] != 0 ? min(1, target / segLengths[i]) : 0
            return (a.0 + (b.0 - a.0) * ff, a.1 + (b.1 - a.1) * ff)
        }
    }

    static var cyclePaths: [PathFn] {
        [
            { f in
                let a = -(Double.pi) / 2 + f * 2 * Double.pi
                return (cos(a) * 0.24, sin(a) * 0.24)
            },
            polyPath([(0.0, -0.26), (0.24, 0.16), (-0.24, 0.16)]),
            polyPath([(0.0, -0.2), (0.2, -0.2), (0.2, 0.2), (-0.2, 0.2), (-0.2, -0.2)])
        ]
    }

    static func frameMorph(_ size: Double, _ t: Double, _ o: [String: Double]) -> Frame {
        let shapes = cyclePaths
        let shapeCount = shapes.count
        let hold = 1.4
        let morph = 0.9
        let seg = hold + morph
        let tc = t.truncatingRemainder(dividingBy: seg * Double(shapeCount))
        let k = min(shapeCount - 1, max(0, Int(floor(tc / seg))))
        let local = tc - Double(k) * seg
        let m = local > hold ? smoothE((local - hold) / morph) : 0
        let sprd = num(o, "spread", 1)
        let pA = shapes[k]
        let pB = shapes[(k + 1) % shapeCount]
        let sampleCount = 160
        var pts: [(Double, Double)] = []
        pts.reserveCapacity(sampleCount)
        for i in 0..<sampleCount {
            let f = Double(i) / Double(sampleCount)
            let a = pA(f)
            let b = pB(f)
            pts.append(((a.0 + (b.0 - a.0) * m) * sprd, (a.1 + (b.1 - a.1) * m) * sprd))
        }
        var segLengths = [Double](repeating: 0, count: sampleCount)
        var total = 0.0
        for i in 0..<sampleCount {
            let a = pts[i]
            let b = pts[(i + 1) % sampleCount]
            let l = hypot(b.0 - a.0, b.1 - a.1)
            segLengths[i] = l
            total += l
        }
        let n = max(6, Int((34 * num(o, "iconD", 1)).rounded()))
        let re = num(o, "rDot", 0.021) * 1.35 * sprd
        let pulse = 1 + 0.02 * sin(local * 3.1)
        var dots: [Dot] = []
        let c2 = size / 2
        var segment = 0
        var acc = 0.0
        for index in 0..<n {
            let target = (Double(index) / Double(n)) * total
            while acc + segLengths[segment] < target && segment < sampleCount - 1 {
                acc += segLengths[segment]
                segment += 1
            }
            let a = pts[segment]
            let b = pts[(segment + 1) % sampleCount]
            let f = segLengths[segment] != 0 ? min(1, (target - acc) / segLengths[segment]) : 0
            let x = (a.0 + (b.0 - a.0) * f) * pulse
            let y = (a.1 + (b.1 - a.1) * f) * pulse
            dots.append(Dot(
                x: c2 + x * size,
                y: c2 + y * size,
                z: 0,
                r: max(0.35, re * size),
                white: 0.1,
                a: nil
            ))
        }
        return finalize(dots, [], num(o, "rMin", 0.25))
    }
}
