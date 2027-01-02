package app.lantas.mobile.device

import android.animation.ValueAnimator
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.media.AudioManager
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The Lantas notch: a black pill around the top cutout that opens into a
 * Boring Notch-style panel with four tabs (Home, Lantas, Clipboard, Shelf).
 * The Lantas tab shows what the assistant is working on (thinking, the current
 * step, and Done with the reply) the way the desktop notch does.
 *
 * This is an original Kotlin view. Smart Island (GPL-3.0) and Boring Notch were
 * used only as a feature and look reference; no code was copied from them.
 */
class LantasNotchView(context: Context) : View(context) {

    var onExpandRequested: (() -> Unit)? = null
    var onCollapseFinished: (() -> Unit)? = null
    var onLaunchApp: (() -> Unit)? = null
    var onOpenFile: ((File) -> Unit)? = null

    private val dm = resources.displayMetrics
    private val d = dm.density
    private val scaled = dm.scaledDensity

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif", Typeface.NORMAL) }
    private val textMedium = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
    private val textLight = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif-light", Typeface.NORMAL) }

    private var phase = "idle"
    private var title = ""
    private var detail = ""
    private var expanded = false
    private var tab = 0
    private var progress = 0f
    private var animator: ValueAnimator? = null

    private var clipboardText: String? = null
    private var clipTried = false
    private var shelfFiles: List<File> = emptyList()
    private var shelfLoaded = false

    private val hot = ArrayList<Pair<RectF, () -> Unit>>()
    private var downX = 0f
    private var downY = 0f
    private var downAt = 0L

    private val handler = Handler(Looper.getMainLooper())
    private val idleRunnable = Runnable {
        if (!expanded && (phase == "done" || phase == "error")) {
            phase = "idle"
            title = ""
            detail = ""
            invalidate()
        }
    }

    private val statusBarH: Float by lazy {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        if (id > 0) resources.getDimensionPixelSize(id).toFloat() else dp(30f)
    }

    private fun dp(v: Float): Float = v * d
    private fun sp(v: Float): Float = v * scaled

    private val cream = Color.parseColor("#EBE7DB")
    private val ink = Color.parseColor("#101012")
    private val green = Color.parseColor("#7FD18B")
    private val red = Color.parseColor("#FF7A7A")
    private val amber = Color.parseColor("#F5C257")

    /* ------------------------------------------------------------ state */

    fun applyState(state: String, newTitle: String, newDetail: String) {
        val s = when (state.lowercase()) {
            "thinking", "run", "working" -> "thinking"
            "done", "answer" -> "done"
            "error", "failed" -> "error"
            else -> "idle"
        }
        phase = s
        title = newTitle.trim()
        detail = newDetail.trim()
        handler.removeCallbacks(idleRunnable)
        if (s == "done" || s == "error") handler.postDelayed(idleRunnable, 6500)
        if (expanded && s == "thinking") {
            tab = 1
            refreshTabData()
        }
        invalidate()
    }

    fun beginExpand() {
        if (expanded) return
        expanded = true
        if (phase != "idle") tab = 1
        else if (tab == 1 && detail.isEmpty()) tab = 0
        refreshTabData()
        animateTo(1f, 300) { }
    }

    fun collapse() {
        if (!expanded) return
        animateTo(0f, 220) {
            expanded = false
            progress = 0f
            invalidate()
            onCollapseFinished?.invoke()
        }
    }

    fun resetCollapsed() {
        expanded = false
        progress = 0f
        invalidate()
    }

    private fun animateTo(target: Float, duration: Long, end: () -> Unit) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(progress, target).apply {
            this.duration = duration
            interpolator = if (target > progress) DecelerateInterpolator(1.8f) else AccelerateDecelerateInterpolator()
            addUpdateListener {
                progress = it.animatedValue as Float
                invalidate()
            }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: android.animation.Animator) {
                    progress = target
                    end()
                }
            })
            start()
        }
    }

    fun updateClockTick() {
        if (expanded && tab == 0) invalidate()
    }

    /* ------------------------------------------------------------- tabs */

    private fun refreshTabData() {
        if (tab == 2) refreshClipboard()
        if (tab == 3) loadShelf()
    }

    private fun refreshClipboard() {
        clipTried = true
        clipboardText = try {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip
            if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(context)?.toString()?.trim() else null
        } catch (_: Throwable) {
            null
        }
    }

    private fun loadShelf() {
        shelfLoaded = true
        val out = ArrayList<File>()
        try {
            val root = android.os.Environment.getExternalStorageDirectory()
            val dirs = listOf(
                File(root, "Download"),
                File(root, "Documents"),
                File(root, "Pictures/Screenshots"),
                File(root, "DCIM/Camera"),
                File(root, "Pictures"),
            )
            for (dir in dirs) {
                val items = try { dir.listFiles() } catch (_: Throwable) { null } ?: continue
                for (f in items) {
                    if (f.isFile && f.length() > 0 && !f.name.startsWith(".")) out.add(f)
                }
            }
        } catch (_: Throwable) {
        }
        shelfFiles = out.sortedByDescending { it.lastModified() }.take(8)
    }

    /* ------------------------------------------------------------ touch */

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                downAt = SystemClock.uptimeMillis()
                return true
            }
            MotionEvent.ACTION_UP -> {
                val moved = abs(event.x - downX) > dp(12f) || abs(event.y - downY) > dp(12f)
                val held = SystemClock.uptimeMillis() - downAt > 600
                if (!moved && !held) {
                    for (i in hot.indices.reversed()) {
                        val (rect, action) = hot[i]
                        if (rect.contains(event.x, event.y)) {
                            action()
                            performClick()
                            return true
                        }
                    }
                    if (expanded) {
                        collapse()
                    } else {
                        val pill = collapsedPillRect()
                        if (pill.contains(event.x, event.y)) onExpandRequested?.invoke()
                    }
                }
                return true
            }
            MotionEvent.ACTION_CANCEL -> return true
        }
        return super.onTouchEvent(event)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    private fun collapsedPillRect(): RectF {
        val w = when (phase) {
            "thinking" -> dp(206f)
            "done", "error" -> dp(190f)
            else -> dp(128f)
        }
        val h = dp(32f)
        val top = max(dp(3f), (statusBarH - h) / 2f + dp(1f))
        val cx = width / 2f
        return RectF(cx - w / 2f, top, cx + w / 2f, top + h)
    }

    /* ------------------------------------------------------------- draw */

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        hot.clear()
        if (!expanded) drawCollapsed(canvas) else drawExpanded(canvas)
        if (phase == "thinking" || (expanded && tab == 0) || (expanded && tab == 1 && phase == "thinking")) {
            postInvalidateOnAnimation()
        } else if (expanded && tab == 0) {
            postInvalidateDelayed(1000)
        }
    }

    private fun drawCollapsed(canvas: Canvas) {
        val pill = collapsedPillRect()
        fill.color = Color.BLACK
        canvas.drawRoundRect(pill, pill.height() / 2f, pill.height() / 2f, fill)
        val cy = pill.centerY()
        if (phase == "idle") {
            drawPixelMark(canvas, pill.left + dp(24f), cy, dp(7f), cream)
            // tiny mirrored dot so the pill reads as a camera cutout
            fill.color = Color.argb(90, 235, 231, 219)
            canvas.drawCircle(pill.right - dp(22f), cy, dp(1.4f), fill)
            return
        }
        val iconX = pill.left + dp(22f)
        drawOrb(canvas, iconX, cy, dp(17f), phase)
        textMedium.textSize = sp(12f)
        textMedium.color = Color.WHITE
        val label = when (phase) {
            "thinking" -> title.ifEmpty { "Thinking…" }
            "done" -> "Done"
            else -> title.ifEmpty { "Stopped" }
        }
        val labelX = pill.left + dp(38f)
        val maxLabelW = (pill.right - dp(12f)) - labelX
        val shown = ellipsize(label, textMedium, maxLabelW)
        val baseline = cy - (textMedium.descent() + textMedium.ascent()) / 2f
        canvas.drawText(shown, labelX, baseline, textMedium)
        if (phase == "error") {
            fill.color = red
            canvas.drawCircle(pill.left + dp(11f), cy, dp(2.2f), fill)
        } else if (phase == "thinking") {
            drawWave(canvas, labelX + textMedium.measureText(shown) + dp(9f), cy, dp(11f), Color.argb(210, 255, 255, 255))
        }
    }

    private fun drawExpanded(canvas: Canvas) {
        val screenW = width.toFloat()
        val panelW = min(screenW - dp(14f), dp(408f))
        val panelLeft = (screenW - panelW) / 2f
        val panelRight = panelLeft + panelW
        val headerH = dp(42f)
        val contentH = dp(232f)
        val panelH = headerH + contentH + dp(10f)

        val clipH = panelH * progress.coerceIn(0f, 1f)
        if (clipH <= 1f) return
        canvas.save()
        canvas.clipRect(0f, 0f, screenW, clipH)
        val contentAlpha = (progress.coerceIn(0f, 1f) * 1.4f - 0.4f).coerceIn(0f, 1f)

        // The black notch surface hanging from the top edge.
        fill.color = Color.BLACK
        val panelRect = RectF(panelLeft, 0f, panelRight, panelH)
        val radii = floatArrayOf(dp(8f), dp(8f), dp(8f), dp(8f), dp(26f), dp(26f), dp(26f), dp(26f))
        val panelPath = Path().apply { addRoundRect(panelRect, radii, Path.Direction.CW) }
        canvas.drawPath(panelPath, fill)

        // Tab bar: orb, then icon tabs (the selected tab shows its name).
        val tabY = headerH / 2f
        drawOrb(canvas, panelLeft + dp(22f), tabY, dp(20f), phase)
        val labels = listOf("Home", "Lantas", "Clipboard", "Shelf")
        var x = panelLeft + dp(42f)
        textMedium.textSize = sp(11f)
        for (i in labels.indices) {
            val selected = i == tab
            val labelW = if (selected) textMedium.measureText(labels[i]) else 0f
            val w = dp(22f) + if (selected) dp(5f) + labelW + dp(12f) else dp(6f)
            val rect = RectF(x, tabY - dp(14f), x + w, tabY + dp(14f))
            val color = if (selected) Color.WHITE else Color.argb(115, 255, 255, 255)
            drawTabIcon(canvas, i, x + dp(11f), tabY, color)
            if (selected) {
                textMedium.color = Color.WHITE
                val baseline = tabY - (textMedium.descent() + textMedium.ascent()) / 2f
                canvas.drawText(labels[i], x + dp(27f), baseline, textMedium)
            }
            hot.add(rect to {
                if (tab != i) {
                    tab = i
                    refreshTabData()
                    invalidate()
                }
            })
            x += w
        }

        // The content card.
        val card = RectF(panelLeft + dp(8f), headerH, panelRight - dp(8f), panelH - dp(8f))
        fill.color = Color.argb(18, 255, 255, 255)
        canvas.drawRoundRect(card, dp(20f), dp(20f), fill)
        stroke.color = Color.argb(14, 255, 255, 255)
        stroke.strokeWidth = dp(0.7f)
        canvas.drawRoundRect(card, dp(20f), dp(20f), stroke)

        canvas.save()
        canvas.translate(0f, (1f - progress) * dp(-10f))
        when (tab) {
            0 -> drawHomeTab(canvas, card, contentAlpha)
            1 -> drawLantasTab(canvas, card, contentAlpha)
            2 -> drawClipboardTab(canvas, card, contentAlpha)
            else -> drawShelfTab(canvas, card, contentAlpha)
        }
        canvas.restore()
        canvas.restore()
    }

    /* -------------------------------------------------------------- tabs */

    private fun drawHomeTab(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(18f)
        val now = Date()
        val time = SimpleDateFormat("h:mm", Locale.getDefault()).format(now)
        val date = SimpleDateFormat("EEEE, MMM d", Locale.getDefault()).format(now)
        textLight.textSize = sp(38f)
        textLight.color = withAlpha(Color.WHITE, alpha)
        canvas.drawText(time, card.left + pad, card.top + dp(58f), textLight)
        text.textSize = sp(12f)
        text.color = withAlpha(Color.argb(165, 255, 255, 255), alpha)
        canvas.drawText(date, card.left + pad, card.top + dp(80f), text)

        // Battery, right aligned.
        try {
            val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (battery != null) {
                val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                val pct = if (level >= 0 && scale > 0) Math.round(level * 100f / scale) else -1
                val charging = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1).let {
                    it == BatteryManager.BATTERY_STATUS_CHARGING || it == BatteryManager.BATTERY_STATUS_FULL
                }
                textMedium.textSize = sp(12f)
                textMedium.color = withAlpha(Color.WHITE, alpha * 0.86f)
                val label = if (pct >= 0) "$pct%${if (charging) " ⚡" else ""}" else ""
                if (label.isNotEmpty()) {
                    canvas.drawText(label, card.right - pad - textMedium.measureText(label), card.top + dp(40f), textMedium)
                }
            }
        } catch (_: Throwable) {
        }

        stroke.color = withAlpha(Color.argb(30, 255, 255, 255), alpha)
        stroke.strokeWidth = dp(1f)
        val dividerY = card.top + dp(100f)
        canvas.drawLine(card.left + pad, dividerY, card.right - pad, dividerY, stroke)

        // Music controls.
        textMedium.textSize = sp(12.5f)
        textMedium.color = withAlpha(Color.WHITE, alpha * 0.9f)
        canvas.drawText("Music", card.left + pad, dividerY + dp(26f), textMedium)
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        val playing = try { am?.isMusicActive == true } catch (_: Throwable) { false }
        text.textSize = sp(11f)
        text.color = withAlpha(Color.argb(150, 255, 255, 255), alpha)
        canvas.drawText(if (playing) "Playing on this phone" else "Tap a control to start music", card.left + pad, dividerY + dp(43f), text)

        val cy = card.bottom - dp(48f)
        val cx = card.centerX()
        val controls = listOf(
            Triple(cx - dp(62f), 0, KeyEvent.KEYCODE_MEDIA_PREVIOUS),
            Triple(cx, 1, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE),
            Triple(cx + dp(62f), 2, KeyEvent.KEYCODE_MEDIA_NEXT),
        )
        for ((bx, kind, key) in controls) {
            fill.color = withAlpha(if (kind == 1) Color.argb(34, 255, 255, 255) else Color.argb(18, 255, 255, 255), alpha)
            val r = dp(if (kind == 1) 22f else 18f)
            canvas.drawCircle(bx, cy, r, fill)
            val inkColor = withAlpha(Color.WHITE, alpha)
            drawTransport(canvas, kind, bx, cy, dp(if (kind == 1) 13f else 11f), inkColor)
            hot.add(RectF(bx - r, cy - r, bx + r, cy + r) to {
                try {
                    val code = if (kind == 1 && playing) KeyEvent.KEYCODE_MEDIA_PAUSE else if (kind == 1) KeyEvent.KEYCODE_MEDIA_PLAY else key
                    // Play/pause always uses the toggle key so any player reacts.
                    val send = if (kind == 1) KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE else code
                    am?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, send))
                    am?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, send))
                } catch (_: Throwable) {
                }
            })
        }
    }

    private fun drawLantasTab(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(18f)
        drawOrb(canvas, card.left + pad + dp(16f), card.top + dp(36f), dp(30f), phase)
        textMedium.textSize = sp(13.5f)
        textMedium.color = withAlpha(Color.WHITE, alpha)
        val head = when (phase) {
            "thinking" -> title.ifEmpty { "Thinking…" }
            "done" -> "Done"
            "error" -> title.ifEmpty { "Stopped" }
            else -> "Lantas"
        }
        canvas.drawText(ellipsize(head, textMedium, card.width() - pad * 2 - dp(46f)), card.left + pad + dp(44f), card.top + dp(34f), textMedium)
        text.textSize = sp(11f)
        text.color = withAlpha(Color.argb(150, 255, 255, 255), alpha)
        val sub = when (phase) {
            "thinking" -> "Working on your phone"
            "done" -> "Finished"
            "error" -> "Could not finish"
            else -> "Your assistant on this phone"
        }
        canvas.drawText(sub, card.left + pad + dp(44f), card.top + dp(50f), text)

        val body = when {
            detail.isNotEmpty() -> detail
            phase == "thinking" -> "Reading the screen and taking the next step."
            phase == "done" -> "The task is done."
            phase == "error" -> "Open Lantas to see what happened."
            else -> "Ask Lantas to open apps, tap, type and get things done. Progress shows here while it works."
        }
        text.textSize = sp(12.5f)
        text.color = withAlpha(
            if (phase == "error") red else Color.argb(214, 255, 255, 255),
            alpha,
        )
        val bodyTop = card.top + dp(72f)
        val bodyWidth = card.width() - pad * 2
        val lines = wrap(body, text, bodyWidth, 4)
        var y = bodyTop + text.textSize
        for (line in lines) {
            canvas.drawText(line, card.left + pad, y, text)
            y += dp(18f)
        }

        if (phase == "thinking") {
            val trackY = card.bottom - dp(14f)
            fill.color = withAlpha(Color.argb(22, 255, 255, 255), alpha)
            canvas.drawRoundRect(RectF(card.left + pad, trackY, card.right - pad, trackY + dp(2.5f)), dp(2f), dp(2f), fill)
            fill.color = withAlpha(cream, alpha)
            val total = card.width() - pad * 2
            val seg = total * 0.3f
            val t = (SystemClock.uptimeMillis() % 1400) / 1400f
            val start = card.left + pad + (total - seg) * t
            canvas.drawRoundRect(RectF(start, trackY, start + seg, trackY + dp(2.5f)), dp(2f), dp(2f), fill)
        }

        // Open Lantas button.
        val btn = RectF(card.left + pad, card.bottom - dp(50f), card.left + pad + dp(118f), card.bottom - dp(18f))
        drawButton(canvas, btn, "Open Lantas", alpha, primary = true)
        hot.add(btn to { onLaunchApp?.invoke() })
    }

    private fun drawClipboardTab(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(18f)
        textMedium.textSize = sp(12f)
        textMedium.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
        canvas.drawText("Clipboard", card.left + pad, card.top + dp(30f), textMedium)
        if (!clipTried) refreshClipboard()
        val value = clipboardText
        val bodyWidth = card.width() - pad * 2
        if (!value.isNullOrEmpty()) {
            text.textSize = sp(12.5f)
            text.color = withAlpha(Color.argb(220, 255, 255, 255), alpha)
            var y = card.top + dp(58f)
            for (line in wrap(value, text, bodyWidth, 6)) {
                canvas.drawText(line, card.left + pad, y, text)
                y += dp(18f)
            }
        } else {
            text.textSize = sp(12.5f)
            text.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
            var y = card.top + dp(62f)
            for (line in wrap(
                "Android keeps the clipboard private until you copy inside Lantas. Copy text in the app and it shows here.",
                text,
                bodyWidth,
                4,
            )) {
                canvas.drawText(line, card.left + pad, y, text)
                y += dp(18f)
            }
        }
        val btn = RectF(card.left + pad, card.bottom - dp(50f), card.left + pad + dp(118f), card.bottom - dp(18f))
        drawButton(canvas, btn, "Open Lantas", alpha, primary = true)
        hot.add(btn to { onLaunchApp?.invoke() })
    }

    private fun drawShelfTab(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(16f)
        textMedium.textSize = sp(12f)
        textMedium.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
        canvas.drawText("Recent files", card.left + pad, card.top + dp(28f), textMedium)
        if (!shelfLoaded) loadShelf()
        val files = shelfFiles
        if (files.isEmpty()) {
            text.textSize = sp(12.5f)
            text.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
            var y = card.top + dp(64f)
            for (line in wrap(
                "No recent files. Downloads, screenshots and camera photos show here. Allow all files access in Lantas to fill the shelf.",
                text,
                card.width() - pad * 2,
                4,
            )) {
                canvas.drawText(line, card.left + pad, y, text)
                y += dp(18f)
            }
            val btn = RectF(card.left + pad, card.bottom - dp(50f), card.left + pad + dp(118f), card.bottom - dp(18f))
            drawButton(canvas, btn, "Open Lantas", alpha, primary = true)
            hot.add(btn to { onLaunchApp?.invoke() })
            return
        }
        val gap = dp(8f)
        val cols = 4
        val tileW = (card.width() - pad * 2 - gap * (cols - 1)) / cols
        val tileH = dp(84f)
        val top = card.top + dp(40f)
        for ((i, file) in files.take(8).withIndex()) {
            val col = i % cols
            val row = i / cols
            val l = card.left + pad + col * (tileW + gap)
            val t = top + row * (tileH + gap)
            val r = RectF(l, t, l + tileW, t + tileH)
            fill.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
            canvas.drawRoundRect(r, dp(12f), dp(12f), fill)
            stroke.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
            stroke.strokeWidth = dp(0.7f)
            canvas.drawRoundRect(r, dp(12f), dp(12f), stroke)
            drawFileIcon(canvas, file, l + tileW / 2f, t + dp(30f), alpha)
            text.textSize = sp(9.5f)
            text.color = withAlpha(Color.argb(205, 255, 255, 255), alpha)
            val nameLines = wrap(file.name, text, tileW - dp(8f), 2)
            var ny = t + dp(52f)
            for (line in nameLines) {
                canvas.drawText(line, l + tileW / 2f - text.measureText(line) / 2f, ny, text)
                ny += dp(11.5f)
            }
            hot.add(r to { onOpenFile?.invoke(file) })
        }
    }

    /* ------------------------------------------------------------ icons */

    private fun drawOrb(canvas: Canvas, cx: Float, cy: Float, size: Float, phaseName: String) {
        val r = size / 2f
        when (phaseName) {
            "thinking" -> {
                fill.color = Color.argb(16, 255, 255, 255)
                canvas.drawCircle(cx, cy, r, fill)
                drawWave(canvas, cx, cy, size * 0.58f, Color.WHITE)
            }
            "done" -> {
                stroke.color = green
                stroke.strokeWidth = max(dp(1.4f), size * 0.09f)
                canvas.drawCircle(cx, cy, r * 0.88f, stroke)
                val p = Path().apply {
                    moveTo(cx - r * 0.42f, cy + r * 0.02f)
                    lineTo(cx - r * 0.10f, cy + r * 0.34f)
                    lineTo(cx + r * 0.44f, cy - r * 0.32f)
                }
                canvas.drawPath(p, stroke)
            }
            "error" -> {
                stroke.color = red
                stroke.strokeWidth = max(dp(1.4f), size * 0.09f)
                canvas.drawCircle(cx, cy, r * 0.88f, stroke)
                canvas.drawLine(cx - r * 0.34f, cy - r * 0.34f, cx + r * 0.34f, cy + r * 0.34f, stroke)
                canvas.drawLine(cx + r * 0.34f, cy - r * 0.34f, cx - r * 0.34f, cy + r * 0.34f, stroke)
            }
            else -> {
                fill.color = Color.argb(14, 235, 231, 219)
                canvas.drawCircle(cx, cy, r, fill)
                drawPixelMark(canvas, cx, cy, size * 0.62f, cream)
            }
        }
    }

    private fun drawPixelMark(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        // A small pixel Lantas mark: three columns of cream squares.
        val cell = size / 4f
        fill.color = color
        val pattern = arrayOf(
            intArrayOf(1, 0, 1, 1),
            intArrayOf(1, 1, 0, 1),
            intArrayOf(1, 0, 1, 1),
        )
        val rows = pattern.size
        val cols = pattern[0].size
        for (row in 0 until rows) {
            for (col in 0 until cols) {
                if (pattern[row][col] == 0) continue
                val left = cx - (cols * cell) / 2f + col * cell
                val top = cy - (rows * cell) / 2f + row * cell
                canvas.drawRect(left + cell * 0.08f, top + cell * 0.08f, left + cell * 0.92f, top + cell * 0.92f, fill)
            }
        }
    }

    private fun drawWave(canvas: Canvas, cx: Float, cy: Float, height: Float, color: Int) {
        val t = SystemClock.uptimeMillis() / 1000f
        val barW = max(dp(2f), height * 0.16f)
        val gap = barW * 0.9f
        fill.color = color
        for (i in 0 until 4) {
            val wave = abs(sin(t * 6.2 + i * 0.9)).toFloat()
            val h = height * (0.28f + 0.72f * wave)
            val x = cx + (i - 1.5f) * (barW + gap)
            canvas.drawRoundRect(RectF(x - barW / 2f, cy - h / 2f, x + barW / 2f, cy + h / 2f), barW / 2f, barW / 2f, fill)
        }
    }

    private fun drawTabIcon(canvas: Canvas, index: Int, cx: Float, cy: Float, color: Int) {
        stroke.color = color
        stroke.strokeWidth = dp(1.4f)
        when (index) {
            0 -> {
                val p = Path().apply {
                    moveTo(cx - dp(5.5f), cy - dp(0.5f))
                    lineTo(cx, cy - dp(5.5f))
                    lineTo(cx + dp(5.5f), cy - dp(0.5f))
                    moveTo(cx - dp(4f), cy - dp(1.5f))
                    lineTo(cx - dp(4f), cy + dp(5f))
                    lineTo(cx + dp(4f), cy + dp(5f))
                    lineTo(cx + dp(4f), cy - dp(1.5f))
                }
                canvas.drawPath(p, stroke)
            }
            1 -> {
                fill.color = color
                canvas.drawCircle(cx, cy, dp(2.6f), fill)
                stroke.strokeWidth = dp(1.1f)
                canvas.drawCircle(cx, cy, dp(5f), stroke)
            }
            2 -> {
                canvas.drawRoundRect(RectF(cx - dp(4.6f), cy - dp(5f), cx + dp(4.6f), cy + dp(5.5f)), dp(1.8f), dp(1.8f), stroke)
                fill.color = color
                canvas.drawRoundRect(RectF(cx - dp(2.2f), cy - dp(6.6f), cx + dp(2.2f), cy - dp(4.2f)), dp(1f), dp(1f), fill)
            }
            else -> {
                val p = Path().apply {
                    moveTo(cx - dp(5.5f), cy - dp(1f))
                    lineTo(cx - dp(5.5f), cy + dp(4f))
                    lineTo(cx + dp(5.5f), cy + dp(4f))
                    lineTo(cx + dp(5.5f), cy - dp(1f))
                    moveTo(cx - dp(5.5f), cy + dp(0.5f))
                    lineTo(cx - dp(2.6f), cy + dp(2.2f))
                    lineTo(cx + dp(2.6f), cy + dp(2.2f))
                    lineTo(cx + dp(5.5f), cy + dp(0.5f))
                }
                canvas.drawPath(p, stroke)
            }
        }
    }

    private fun drawTransport(canvas: Canvas, kind: Int, cx: Float, cy: Float, size: Float, color: Int) {
        fill.color = color
        when (kind) {
            0 -> {
                canvas.drawRect(cx - size * 0.5f, cy - size * 0.55f, cx - size * 0.32f, cy + size * 0.55f, fill)
                val p = Path().apply {
                    moveTo(cx + size * 0.42f, cy - size * 0.58f)
                    lineTo(cx - size * 0.22f, cy)
                    lineTo(cx + size * 0.42f, cy + size * 0.58f)
                    close()
                }
                canvas.drawPath(p, fill)
            }
            1 -> {
                val p = Path().apply {
                    moveTo(cx - size * 0.38f, cy - size * 0.55f)
                    lineTo(cx + size * 0.52f, cy)
                    lineTo(cx - size * 0.38f, cy + size * 0.55f)
                    close()
                }
                canvas.drawPath(p, fill)
            }
            else -> {
                val p = Path().apply {
                    moveTo(cx - size * 0.42f, cy - size * 0.58f)
                    lineTo(cx + size * 0.22f, cy)
                    lineTo(cx - size * 0.42f, cy + size * 0.58f)
                    close()
                }
                canvas.drawPath(p, fill)
                canvas.drawRect(cx + size * 0.32f, cy - size * 0.55f, cx + size * 0.5f, cy + size * 0.55f, fill)
            }
        }
    }

    private fun drawFileIcon(canvas: Canvas, file: File, cx: Float, cy: Float, alpha: Float) {
        val ext = file.extension.lowercase()
        val (label, tint) = when (ext) {
            "pdf" -> "PDF" to Color.parseColor("#FF8A7A")
            "jpg", "jpeg", "png", "webp", "gif" -> "IMG" to Color.parseColor("#8AB4F8")
            "mp4", "mkv", "mov", "webm" -> "VID" to Color.parseColor("#B9A2FF")
            "mp3", "wav", "m4a", "ogg", "flac" -> "AUD" to Color.parseColor("#7FD18B")
            "zip", "rar", "7z", "tar", "gz" -> "ZIP" to Color.parseColor("#F5C257")
            "apk" -> "APK" to Color.parseColor("#7FD18B")
            "doc", "docx", "txt", "md" -> "DOC" to Color.parseColor("#8AB4F8")
            else -> "FILE" to Color.argb(160, 255, 255, 255)
        }
        stroke.color = withAlpha(tint, alpha * 0.9f)
        stroke.strokeWidth = dp(1.2f)
        val w = dp(20f)
        val h = dp(25f)
        val p = Path().apply {
            moveTo(cx - w / 2f, cy - h / 2f)
            lineTo(cx + w / 2f - dp(6f), cy - h / 2f)
            lineTo(cx + w / 2f, cy - h / 2f + dp(6f))
            lineTo(cx + w / 2f, cy + h / 2f)
            lineTo(cx - w / 2f, cy + h / 2f)
            close()
        }
        canvas.drawPath(p, stroke)
        textMedium.textSize = sp(7.5f)
        textMedium.color = withAlpha(tint, alpha)
        canvas.drawText(label, cx - textMedium.measureText(label) / 2f, cy + dp(9f), textMedium)
    }

    private fun drawButton(canvas: Canvas, rect: RectF, label: String, alpha: Float, primary: Boolean) {
        if (primary) {
            fill.color = withAlpha(cream, alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, fill)
            textMedium.textSize = sp(12f)
            textMedium.color = withAlpha(ink, alpha)
        } else {
            fill.color = withAlpha(Color.argb(22, 255, 255, 255), alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, fill)
            textMedium.textSize = sp(12f)
            textMedium.color = withAlpha(Color.WHITE, alpha)
        }
        val baseline = rect.centerY() - (textMedium.descent() + textMedium.ascent()) / 2f
        canvas.drawText(label, rect.centerX() - textMedium.measureText(label) / 2f, baseline, textMedium)
    }

    /* ------------------------------------------------------------ text */

    private fun withAlpha(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }

    private fun ellipsize(value: String, paint: Paint, maxWidth: Float): String {
        if (maxWidth <= 0f) return ""
        if (paint.measureText(value) <= maxWidth) return value
        var end = value.length
        while (end > 1 && paint.measureText(value.substring(0, end) + "…") > maxWidth) end -= 1
        return value.substring(0, end).trimEnd() + "…"
    }

    private fun wrap(value: String, paint: Paint, maxWidth: Float, maxLines: Int): List<String> {
        val clean = value.replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty() || maxWidth <= 0f) return emptyList()
        val words = clean.split(" ")
        val lines = ArrayList<String>()
        var current = StringBuilder()
        var cut = false
        for (word in words) {
            val candidate = if (current.isEmpty()) word else "$current $word"
            if (paint.measureText(candidate) <= maxWidth) {
                current = StringBuilder(candidate)
            } else {
                if (current.isNotEmpty()) {
                    lines.add(current.toString())
                    if (lines.size >= maxLines) {
                        cut = true
                        break
                    }
                }
                current = StringBuilder(word)
                if (paint.measureText(current.toString()) > maxWidth) {
                    var end = current.length
                    while (end > 1 && paint.measureText(current.substring(0, end) + "…") > maxWidth) end -= 1
                    current = StringBuilder(current.substring(0, end) + "…")
                }
            }
        }
        if (!cut && current.isNotEmpty() && lines.size < maxLines) lines.add(current.toString())
        if (lines.size == maxLines && !cut) {
            val rest = words.drop(lines.sumOf { it.split(" ").size }).joinToString(" ")
            if (rest.isNotEmpty()) {
                val last = lines[maxLines - 1]
                lines[maxLines - 1] = ellipsize("$last …", paint, maxWidth)
            }
        }
        return lines
    }
}
