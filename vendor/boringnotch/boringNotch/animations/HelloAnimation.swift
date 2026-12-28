//
//  HelloAnimation.swift
//  boringNotch
//
//  Pixel "Hello" that writes itself letter by letter inside the notch.
//  Replaces the old glowing snake. Shown once on first launch.
//

import SwiftUI

private let pixelRows = 7
private let pixelCols = 5

/// 7 rows of 5 pixels for each letter of "Hello".
private let helloGlyphs: [[[Int]]] = [
    // H
    [
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 1, 1, 1, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
    ],
    // E
    [
        [1, 1, 1, 1, 1],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 1],
    ],
    // L
    [
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 1],
    ],
    // L
    [
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 0, 0, 0, 0],
        [1, 1, 1, 1, 1],
    ],
    // O
    [
        [0, 1, 1, 1, 0],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [1, 0, 0, 0, 1],
        [0, 1, 1, 1, 0],
    ],
]

/// One letter, one gap, one cursor column: 5*5 + 4 + 2 = 31 columns.
private let letterColumns = 5
private let gapColumns = 1
private let cursorColumns = 2

private let letterDuration = 0.44
private let gapDuration = 0.14

/// When the write head reaches each column of the whole word, in seconds.
/// The gap columns between letters get an entry too, because the draw loop
/// counts them in the same column index it uses to read this list.
private func columnRevealTimes() -> [Double] {
    var times: [Double] = []
    var time = 0.0
    for letter in 0..<helloGlyphs.count {
        for col in 0..<letterColumns {
            times.append(time + (Double(col) / Double(letterColumns)) * letterDuration)
        }
        time += letterDuration
        if letter < helloGlyphs.count - 1 {
            for _ in 0..<gapColumns {
                times.append(time)
            }
            time += gapDuration
        }
    }
    return times
}

private let revealTimes = columnRevealTimes()
private let totalWriteSeconds = (revealTimes.last ?? 0) + 0.22

private func smoothstep(_ edge0: Double, _ edge1: Double, _ x: Double) -> Double {
    let t = min(1, max(0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3 - 2 * t)
}

private struct PixelHelloArt: View, Animatable {
    var progress: Double
    /// Seconds since the word was fully written; drives the cursor blink.
    var elapsed: Double = 0

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Canvas { context, size in
            let seconds = progress * totalWriteSeconds
            let columns = helloGlyphs.count * letterColumns
                + (helloGlyphs.count - 1) * gapColumns
                + cursorColumns
            let rows = Double(pixelRows)
            // Keep the pixel grid crisp and centred inside the notch.
            let cell = min(
                size.width / (Double(columns) + 1.5),
                size.height / (rows + 1.5)
            )
            guard cell > 0.5 else { return }
            let gridWidth = Double(columns) * cell
            let gridHeight = rows * cell
            let originX = (size.width - gridWidth) / 2
            let originY = (size.height - gridHeight) / 2

            // The head moves one column at a time so the pixels fill in like
            // a real dot-matrix display being written.
            var headColumn = -1
            for (index, start) in revealTimes.enumerated() where seconds >= start {
                headColumn = index
            }

            func pixel(_ x: Double, _ y: Double, alpha: Double, grow: Double) {
                guard alpha > 0.005 else { return }
                let inset = cell * (1 - grow) * 0.5
                let rect = CGRect(
                    x: originX + x * cell + inset,
                    y: originY + y * cell + inset,
                    width: cell - inset * 2,
                    height: cell - inset * 2
                )
                let corner = min(cell * 0.24, 2.2)
                let path = Path(roundedRect: rect, cornerRadius: corner)
                context.fill(path, with: .color(Color.white.opacity(0.94 * alpha)))
                if grow > 0.75 {
                    context.fill(
                        path,
                        with: .color(Color.white.opacity(0.22 * alpha))
                    )
                }
            }

            var colIndex = 0
            for (letter, glyph) in helloGlyphs.enumerated() {
                for col in 0..<letterColumns {
                    // The column list includes the gap columns; the guard keeps
                    // the draw safe even if the glyph table changes later.
                    let reveal = revealTimes.indices.contains(colIndex)
                        ? revealTimes[colIndex]
                        : (revealTimes.last ?? 0)
                    // Stagger rows a hair so each column ripples in smoothly.
                    for row in 0..<pixelRows where glyph[row][col] == 1 {
                        let rowDelay = Double(row) * 0.004
                        let rowAlpha = smoothstep(0, 0.13, seconds - reveal - rowDelay)
                        let rowGrow = 0.35 + 0.65 * smoothstep(0, 0.16, seconds - reveal - rowDelay)
                        if rowAlpha > 0 {
                            pixel(
                                Double(colIndex),
                                Double(row),
                                alpha: rowAlpha,
                                grow: rowGrow
                            )
                        }
                    }
                    colIndex += 1
                }
                if letter < helloGlyphs.count - 1 {
                    colIndex += gapColumns
                }
            }

            // Block cursor: follows the write head, then blinks at the end.
            let finished = seconds >= totalWriteSeconds
            let blinkOn = !finished || (elapsed.truncatingRemainder(dividingBy: 0.9) < 0.55)
            if blinkOn {
                let cursorStart = (revealTimes.last ?? 0) + 0.2
                let cursorAlpha = finished
                    ? 0.85
                    : smoothstep(0, 0.12, seconds - cursorStart) * 0.85
                let left = Double(max(0, headColumn + 1))
                let rect = CGRect(
                    x: originX + left * cell + cell * 0.08,
                    y: originY + cell * 0.08,
                    width: cell * 0.84,
                    height: gridHeight - cell * 0.16
                )
                context.fill(
                    Path(roundedRect: rect, cornerRadius: min(cell * 0.22, 2)),
                    with: .color(Color.white.opacity(cursorAlpha))
                )
            }
        }
    }
}

struct HelloAnimation: View {
    @State private var progress: Double = 0
    @State private var finishedAt: Date?

    var onFinish: () -> Void

    var body: some View {
        TimelineView(.animation) { timeline in
            let elapsed: Double = {
                guard let finishedAt else { return 0 }
                return max(0, timeline.date.timeIntervalSince(finishedAt))
            }()
            PixelHelloArt(progress: progress, elapsed: elapsed)
        }
        .task {
            // Let the notch finish opening first.
            try? await Task.sleep(for: .seconds(0.35))
            withAnimation(.linear(duration: totalWriteSeconds)) {
                progress = 1
            }
            try? await Task.sleep(for: .seconds(totalWriteSeconds))
            finishedAt = Date()
            // Hold the finished word with its blinking cursor for a moment.
            try? await Task.sleep(for: .seconds(1.0))
            onFinish()
        }
        .accessibilityHidden(true)
    }
}

#Preview {
    HelloAnimation(onFinish: {})
        .frame(width: 300, height: 100)
        .background(Color.black)
}
