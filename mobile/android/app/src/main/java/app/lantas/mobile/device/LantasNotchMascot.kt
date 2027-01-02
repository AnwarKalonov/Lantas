package app.lantas.mobile.device

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/**
 * The Lantas cloud mascot, drawn and animated on a Canvas for the notch.
 *
 * It uses the same stepped-cloud silhouette, eye and mouth shapes as the
 * Lantas mascot in the app (see mobile/src/lib/mascot.ts) so the face in the
 * notch is the same character. Every state has its own motion:
 *  - idle: slow breathing, glances around and blinks
 *  - listening: eyes merge into one pulsing eye
 *  - thinking: wide eyes, bobbing and scanning
 *  - speaking: the mouth moves as words come out
 *  - done: happy eyes, a grin and a hop
 *  - error: droops and frowns
 *
 * Original Kotlin code written for Lantas. Smart Island and Boring Notch were
 * feature and look references only; no code from them is copied here.
 */
object LantasNotchMascot {

    private const val VIEW_X = 113f
    private const val VIEW_Y = 10f
    private const val VIEW_SIZE = 272f
    private const val PIVOT_X = 249f
    private const val PIVOT_Y = 196f

    private val BODY = Path().apply {
        moveTo(230f, 88f)
        lineTo(281f, 88f)
        lineTo(281f, 100f)
        lineTo(294f, 100f)
        lineTo(294f, 116f)
        lineTo(332f, 116f)
        lineTo(332f, 128f)
        lineTo(345f, 128f)
        lineTo(345f, 144f)
        lineTo(358f, 144f)
        lineTo(358f, 156f)
        lineTo(371f, 156f)
        lineTo(371f, 192f)
        lineTo(358f, 192f)
        lineTo(358f, 200f)
        lineTo(141f, 200f)
        lineTo(141f, 192f)
        lineTo(128f, 192f)
        lineTo(128f, 156f)
        lineTo(141f, 156f)
        lineTo(141f, 144f)
        lineTo(153f, 144f)
        lineTo(153f, 128f)
        lineTo(166f, 128f)
        lineTo(166f, 116f)
        lineTo(179f, 116f)
        lineTo(179f, 104f)
        lineTo(217f, 104f)
        lineTo(217f, 100f)
        lineTo(230f, 100f)
        close()
    }

    private const val CELL = 6f
    private const val EYE_L_X = 221f
    private const val EYE_L_Y = 142f
    private const val EYE_R_X = 278f
    private const val EYE_R_Y = 142f
    private const val MOUTH_X = 249.5f
    private const val MOUTH_Y = 176f
    private const val FACE_X = 249.5f
    private const val FACE_Y = 144f

    private val EYE_OPEN = arrayOf("####", "####", "####", "####", "####", "####")
    private val EYE_CLOSED = arrayOf("####")
    private val EYE_WIDE = arrayOf("####", "####", "####", "####", "####", "####", "####")
    private val EYE_HALF = arrayOf("####", "####", "####")
    private val EYE_HAPPY = arrayOf(".##.", "#..#", "#..#")
    private val EYE_DROOP = arrayOf("####", "####", "..##")
    private val MERGE_CIRCLE = arrayOf(
        "..#####..",
        ".#######.",
        "#########",
        "#########",
        "#########",
        ".#######.",
        "..#####..",
    )

    private val MOUTH_NEUTRAL = arrayOf("##########", "##########")
    private val MOUTH_SMILE = arrayOf("##......##", "###....###", ".########.")
    private val MOUTH_GRIN = arrayOf("##########", "#........#", "##########", ".########.")
    private val MOUTH_FROWN = arrayOf(".########.", "###....###", "##......##")
    private val MOUTH_FLAT = arrayOf("############")
    private val MOUTH_TINY = arrayOf("##", "##")
    private val MOUTH_OPEN_A = arrayOf(".######.", "########", "########", ".######.")
    private val MOUTH_OPEN_O = arrayOf(".##.", "####", "####", ".##.")
    private val MOUTH_HALF_A = arrayOf(".####.", "######")
    private val MOUTH_CYCLE = listOf("openA", "openO", "halfA", "openO", "tiny", "openA", "halfA", "openO")

    private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#EBE7DB")
    }
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.argb(46, 235, 231, 219)
    }
    private val inkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#101012")
    }
    private val sparkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.parseColor("#EBE7DB")
    }
    private val shadowBody: Path = Path(BODY).apply { offset(13f, 4f) }

    private fun rowsForMouth(name: String): Array<String> = when (name) {
        "smile" -> MOUTH_SMILE
        "grin" -> MOUTH_GRIN
        "frown" -> MOUTH_FROWN
        "flat" -> MOUTH_FLAT
        "tiny" -> MOUTH_TINY
        "openA" -> MOUTH_OPEN_A
        "openO" -> MOUTH_OPEN_O
        "halfA" -> MOUTH_HALF_A
        else -> MOUTH_NEUTRAL
    }

    private fun mouthBias(name: String): Float = when (name) {
        "smile", "grin", "frown", "halfA", "openA", "openO" -> 2f
        "flat" -> 2f
        else -> 0f
    }

    /**
     * Draws the mascot inside a square of [size] dp centred on (cx, cy).
     * [mood] is idle, listening, thinking, speaking, done or error.
     * [tMs] is a millisecond clock; [sinceStateMs] is how long the current
     * mood has lasted (used for the one-shot jump when a task is done).
     */
    fun draw(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        size: Float,
        mood: String,
        tMs: Long,
        sinceStateMs: Long,
        paint: Paint,
    ) {
        if (size <= 0f) return
        val t = tMs / 1000f
        val blinkPhase = (tMs % 3600L) / 3600f
        val blinking = blinkPhase > 0.952f && mood == "idle" || blinkPhase > 0.965f && mood == "done"
        var eyeL = "open"
        var eyeR = "open"
        var mouth = "smile"
        var merge = false
        var lookX = 0f
        var lookY = 0f
        var hy = 0f
        var sx = 1f
        var sy = 1f

        when (mood) {
            "listening" -> {
                merge = true
                mouth = "openO"
                val pulse = 1f + sin(t * 4.2f) * 0.055f
                sx = pulse
                sy = pulse
                hy = 1.5f
            }
            "thinking" -> {
                eyeL = "wide"
                eyeR = "wide"
                mouth = "tiny"
                lookX = sin(t * 2.3f) * 3.4f
                lookY = -1.5f + sin(t * 3.1f) * 0.9f
                hy = -1.5f + sin(t * 3.4f) * 2.4f
                sy = 1f + sin(t * 3.4f) * 0.02f
            }
            "speaking" -> {
                val step = ((tMs / 140L) % MOUTH_CYCLE.size).toInt().coerceIn(0, MOUTH_CYCLE.size - 1)
                mouth = MOUTH_CYCLE[step]
                val bob = sin(t * 5.1f)
                hy = -1.2f + bob * 1.3f
                sy = 1f + bob * 0.016f
            }
            "done" -> {
                eyeL = "happy"
                eyeR = "happy"
                mouth = "grin"
                val hopT = (sinceStateMs / 900f).coerceIn(0f, 1f)
                val hop = if (sinceStateMs in 0..900L) sin(hopT * PI).toFloat() else 0f
                val squashT = ((sinceStateMs - 900L) / 260f).coerceIn(0f, 1f)
                val squash = if (sinceStateMs in 900L..1160L) sin(squashT * PI).toFloat() else 0f
                hy = -16f * hop + 2f * squash
                sy = 1f + 0.10f * hop - 0.07f * squash
                sx = 1f - 0.05f * hop + 0.04f * squash
            }
            "error" -> {
                eyeL = "droop"
                eyeR = "droop"
                mouth = "frown"
                hy = 5f
                sy = 0.955f
                sx = 1.02f
            }
            else -> {
                mouth = "smile"
                lookX = sin(t * 0.85f) * 2.2f
                lookY = sin(t * 1.3f) * 0.7f
                hy = sin(t * 1.7f) * 1.4f
                sy = 1f + sin(t * 1.7f) * 0.012f
            }
        }
        if (blinking && !merge) {
            eyeL = "closed"
            eyeR = "closed"
        }

        canvas.save()
        canvas.translate(cx - size / 2f, cy - size / 2f)
        canvas.scale(size / VIEW_SIZE, size / VIEW_SIZE)
        canvas.translate(-VIEW_X, -VIEW_Y)

        // Soft shadow, then the cloud with the body transform around its base.
        canvas.drawPath(shadowBody, shadowPaint)
        canvas.save()
        canvas.translate(0f, hy)
        canvas.translate(PIVOT_X, PIVOT_Y)
        canvas.scale(sx, sy)
        canvas.translate(-PIVOT_X, -PIVOT_Y)
        canvas.drawPath(BODY, bodyPaint)

        if (merge) {
            drawMask(canvas, MERGE_CIRCLE, CELL, FACE_X, FACE_Y, 0f, 0f, inkPaint)
        } else {
            val lRows = when (eyeL) {
                "wide" -> EYE_WIDE
                "happy" -> EYE_HAPPY
                "droop" -> EYE_DROOP
                "half" -> EYE_HALF
                "closed" -> EYE_CLOSED
                else -> EYE_OPEN
            }
            val rRows = when (eyeR) {
                "wide" -> EYE_WIDE
                "happy" -> EYE_HAPPY
                "droop" -> EYE_DROOP
                "half" -> EYE_HALF
                "closed" -> EYE_CLOSED
                else -> EYE_OPEN
            }
            val waveBias = sin(t * 2.3f) * 0.8f
            drawMask(canvas, lRows, CELL, EYE_L_X + lookX, EYE_L_Y + lookY + waveBias, 0f, eyeBias(eyeL), inkPaint)
            drawMask(canvas, rRows, CELL, EYE_R_X + lookX, EYE_R_Y + lookY + waveBias, 0f, eyeBias(eyeR), inkPaint)
        }
        val mRows = rowsForMouth(mouth)
        drawMask(canvas, mRows, CELL, MOUTH_X, MOUTH_Y, 0f, mouthBias(mouth), inkPaint)

        // A small spark next to the head while it thinks.
        if (mood == "thinking") {
            val s = 0.65f + 0.35f * abs(sin(t * 5.4f))
            val sr = 7f * s
            val sx0 = 150f + sin(t * 2.0f) * 4f
            val sy0 = 84f
            sparkPaint.color = Color.argb((150 + 95 * s).toInt().coerceIn(0, 255), 235, 231, 219)
            canvas.drawCircle(sx0, sy0, sr, sparkPaint)
            canvas.drawCircle(350f, 118f, sr * 0.55f, sparkPaint)
        }
        // Small sound marks while listening.
        if (mood == "listening") {
            sparkPaint.color = Color.argb(170, 235, 231, 219)
            for (i in 0 until 2) {
                val grow = ((tMs / 500L + i) % 2L).toFloat() * 5f
                canvas.drawCircle(136f - grow, 118f, 4f, sparkPaint)
                canvas.drawCircle(363f + grow, 118f, 4f, sparkPaint)
            }
        }
        canvas.restore()
        canvas.restore()
    }

    private fun eyeBias(name: String): Float = when (name) {
        "wide" -> -2f
        "happy" -> 2f
        "droop" -> 4f
        "half" -> 6f
        "closed" -> 4f
        else -> 0f
    }

    private fun drawMask(
        canvas: Canvas,
        rows: Array<String>,
        cell: Float,
        centerX: Float,
        centerY: Float,
        biasX: Float,
        biasY: Float,
        paint: Paint,
    ) {
        val cols = rows.maxOfOrNull { it.length } ?: 0
        if (cols == 0) return
        val ox = centerX - cols * cell / 2f + biasX
        val oy = centerY - rows.size * cell / 2f + biasY
        for (r in rows.indices) {
            val row = rows[r]
            for (c in row.indices) {
                if (row[c] != '#') continue
                val left = ox + c * cell
                val top = oy + r * cell
                canvas.drawRect(left + 0.4f, top + 0.4f, left + cell - 0.4f, top + cell - 0.4f, paint)
            }
        }
    }
}
