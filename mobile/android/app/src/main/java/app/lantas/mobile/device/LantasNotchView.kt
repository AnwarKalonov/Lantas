package app.lantas.mobile.device

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import java.io.File
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * The Lantas notch: a black island at the top of the screen that opens into a
 * Boring Notch-style panel with four pages, changed by swiping up or down:
 *
 *  0 Live       music playing with controls, timers, notifications
 *  1 File Shelf recent files (tap opens, hold shares)
 *  2 Quick Share share this screen, the latest image or clipboard text
 *  3 Lantas     the Lantas AI page: animated mascot, live steps, reply and an
 *               input box that sends a task to the Lantas assistant
 *
 * The Lantas tab and closed pill show the assistant's state the way the
 * desktop notch does: the mascot thinks, shows the current step, then hops
 * with a grin and "Done" when the task is finished.
 *
 * Original Kotlin code written for Lantas. Smart Island (GPL-3.0) and Boring
 * Notch were feature and look references only; no code was copied from them.
 */
class LantasNotchView(context: Context) : FrameLayout(context) {

    interface Host {
        fun onExpandRequested()
        fun onCollapseFinished()
        fun onLaunchApp()
        fun onOpenFile(file: File)
        fun onPageChanged(page: Int)
        fun onShareModeChanged()
        fun onKeyboard(show: Boolean)
        fun onSubmitPrompt(text: String)
        fun onRequestNotificationAccess()
        fun onOpenNotification(item: NotchNotification)
        fun onDismissNotification(item: NotchNotification)
        fun onClearNotifications()
        fun onMediaPrev()
        fun onMediaPlayPause()
        fun onMediaNext()
        fun onTimerAdd(minutes: Int)
        fun onTimerToggle()
        fun onTimerCancel()
        fun onShareTarget(target: NotchShareTarget, payload: NotchSharePayload)
        fun onSystemShare(payload: NotchSharePayload)
        fun onCaptureScreen()
    }

    var host: Host? = null

    private data class Hot(val rect: RectF, val action: () -> Unit, val longAction: (() -> Unit)? = null)
    private data class Geom(val panel: RectF, val headerH: Float, val content: RectF, val footerH: Float)

    private val handler = Handler(Looper.getMainLooper())
    private val dm = resources.displayMetrics
    private val d = dm.density
    private val scaled = dm.scaledDensity

    private val pFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val pStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val pText = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif", Typeface.NORMAL) }
    private val pMedium = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
    private val pLight = Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.create("sans-serif-light", Typeface.NORMAL) }

    private val cream = Color.parseColor("#EBE7DB")
    private val ink = Color.parseColor("#101012")
    private val green = Color.parseColor("#7FD18B")
    private val red = Color.parseColor("#FF7A7A")
    private val amber = Color.parseColor("#F5C257")
    private val artPalette = intArrayOf(
        Color.parseColor("#3E4C66"),
        Color.parseColor("#5A4638"),
        Color.parseColor("#3F5A4A"),
        Color.parseColor("#55445F"),
        Color.parseColor("#5C5240"),
    )

    private val statusBarH: Float by lazy {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        if (id > 0) resources.getDimensionPixelSize(id).toFloat() else dp(28f)
    }

    private fun dp(v: Float): Float = v * d
    private fun sp(v: Float): Float = v * scaled

    /* ------------------------------------------------------------ state */

    private var phase = "idle"
    private var title = ""
    private var detail = ""
    private var userPrompt = ""
    private var reply = ""
    private var stateAt = SystemClock.uptimeMillis()

    var expanded = false
        private set
    private var page = 0
    private var progress = 0f
    private var animator: ValueAnimator? = null
    private var pageAnim = 1f
    private var pageDir = 1
    private var pageAnimator: ValueAnimator? = null

    // Live page data, filled by the service.
    private var media = NotchMedia()
    private var notifications: List<NotchNotification> = emptyList()
    private var notificationAccess = false
    private var clipboardText = ""
    private var clipboardReadable = false

    // Shelf and Quick Share data.
    private var shelfFiles: List<File> = emptyList()
    private var latestImage: File? = null
    private var shelfLoaded = false
    private var shelfLoadedAt = 0L
    private var screenCaptureFile: File? = null
    private var screenCaptureLabel = ""
    private var shareCapturing = false
    private var shareMode = "file"
    private var shareTouched = false
    private var shareOverride: File? = null
    private val shareTargets = HashMap<String, List<NotchShareTarget>>()
    private val shareLoading = HashSet<String>()

    // Timer state, owned by the service and mirrored here for drawing.
    private var timerRemainingMs = 0L
    private var timerRunning = false
    private var timerPaused = false
    private var timerAlertUntil = 0L

    // EditText that takes input for the Lantas AI page.
    private var inputActive = false
    private val editText: EditText = NotchEditText(context)

    private val hot = ArrayList<Hot>()
    private var downX = 0f
    private var downY = 0f
    private var downAt = 0L

    private val thumbCache = HashMap<String, Bitmap?>()
    private val thumbLoading = HashSet<String>()

    private val idleRunnable = Runnable {
        // The reply stays in the AI page; only the running state and the pill go idle.
        if (phase == "done" || phase == "error") {
            phase = "idle"
            title = ""
            detail = ""
            invalidate()
        }
    }

    init {
        setWillNotDraw(false)
        clipChildren = false
        editText.visibility = View.GONE
        editText.setPadding(0, 0, 0, 0)
        editText.background = null
        editText.setTextSize(13f)
        editText.setTextColor(Color.WHITE)
        editText.setHintTextColor(Color.argb(120, 255, 255, 255))
        editText.setHint("Ask Lantas…")
        editText.includeFontPadding = false
        editText.gravity = Gravity.CENTER_VERTICAL or Gravity.START
        editText.isSingleLine = true
        editText.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
        editText.imeOptions = EditorInfo.IME_ACTION_SEND
        editText.setOnEditorActionListener { _, actionId, event ->
            val enter = event != null && event.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
            if (actionId == EditorInfo.IME_ACTION_SEND || actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO || enter) {
                submitInput()
                true
            } else {
                false
            }
        }
        addView(editText)
    }

    private inner class NotchEditText(ctx: Context) : EditText(ctx) {
        override fun onKeyPreIme(keyCode: Int, event: KeyEvent?): Boolean {
            if (keyCode == KeyEvent.KEYCODE_BACK && event?.action == KeyEvent.ACTION_UP) {
                closeKeyboard()
                return true
            }
            return super.onKeyPreIme(keyCode, event)
        }
    }

    /* ------------------------------------------------------- host updates */

    fun applyState(state: String, newTitle: String, newDetail: String, prompt: String = "") {
        val s = when (state.lowercase()) {
            "thinking", "run", "working" -> "thinking"
            "done", "answer" -> "done"
            "error", "failed" -> "error"
            else -> "idle"
        }
        val now = SystemClock.uptimeMillis()
        if (s != phase) stateAt = now
        phase = s
        if (newTitle.isNotEmpty()) title = newTitle.trim()
        if (newDetail.isNotEmpty() || s == "thinking") detail = newDetail.trim()
        if (s == "done") {
            if (newDetail.isNotEmpty() && newTitle != "Timer set") reply = newDetail.trim()
            if (newTitle.isNotEmpty()) title = newTitle.trim() else title = "Done"
        }
        if (s == "error" && newTitle.isEmpty()) title = "Stopped"
        if (prompt.isNotEmpty()) userPrompt = prompt.trim().take(240)
        if (s == "idle") {
            title = ""
            detail = ""
        }
        handler.removeCallbacks(idleRunnable)
        if (s == "done" || s == "error") handler.postDelayed(idleRunnable, 6500)
        if (expanded && s != "idle" && page != 3) {
            goPage(3, animate = true, dirOverride = 1)
        }
        invalidate()
    }

    fun setLiveData(
        newMedia: NotchMedia,
        newNotifications: List<NotchNotification>,
        access: Boolean,
        clipboard: String,
        clipboardCanRead: Boolean,
    ) {
        media = newMedia
        notifications = newNotifications
        notificationAccess = access
        clipboardText = clipboard
        clipboardReadable = clipboardCanRead
        if (page == 2 && !shareTouched && shareOverride == null && shareMode == "text" && clipboard.isEmpty()) {
            fallbackShareMode()
        }
        invalidate()
    }

    fun setShareTargets(category: String, targets: List<NotchShareTarget>, loading: Boolean) {
        if (loading) shareLoading.add(category) else {
            shareLoading.remove(category)
            shareTargets[category] = targets
        }
        invalidate()
    }

    fun setScreenCapture(file: File?, label: String) {
        screenCaptureFile = file
        screenCaptureLabel = label
        shareCapturing = false
        shareLoading.remove("screen")
        if (file != null && !shareTouched && shareOverride == null) {
            shareMode = "screen"
            host?.onShareModeChanged()
        } else if (file == null && shareMode == "screen") {
            shareMode = when {
                latestImage != null -> "file"
                clipboardText.isNotEmpty() -> "text"
                else -> "screen"
            }
            if (shareMode != "screen") {
                shareTouched = false
                host?.onShareModeChanged()
            }
        }
        invalidate()
    }

    fun setShareCapturing(capturing: Boolean) {
        shareCapturing = capturing
        if (capturing) shareLoading.add("screen") else shareLoading.remove("screen")
        invalidate()
    }

    fun updateTimer(remainingMs: Long, running: Boolean, paused: Boolean) {
        val changed = running != timerRunning || paused != timerPaused
        timerRemainingMs = remainingMs
        timerRunning = running
        timerPaused = paused
        if (changed || expanded) invalidate()
    }

    fun timerFinished() {
        timerRunning = false
        timerPaused = false
        timerRemainingMs = 0L
        timerAlertUntil = SystemClock.uptimeMillis() + 6500L
        invalidate()
    }

    fun needsLiveRefresh(): Boolean = expanded

    fun currentPage(): Int = page

    fun isExpandedNow(): Boolean = expanded

    fun isInputActiveNow(): Boolean = inputActive

    fun collapseFromHost() {
        collapse()
    }

    fun openShareFile(file: File) {
        shareOverride = file
        shareMode = "file"
        shareTouched = true
        if (expanded) goPage(2, animate = true, dirOverride = 1) else invalidate()
    }

    fun currentSharePayload(): NotchSharePayload {
        return when (shareMode) {
            "screen" -> NotchSharePayload("screen", file = screenCaptureFile, label = if (screenCaptureLabel.isNotEmpty()) screenCaptureLabel else "This screen")
            "text" -> NotchSharePayload("text", text = clipboardText, label = "Clipboard text")
            else -> {
                val f = shareOverride ?: latestImage
                NotchSharePayload("file", file = f, label = f?.name ?: "File")
            }
        }
    }

    fun forcePage(target: Int) {
        if (expanded) goPage(target, animate = false)
    }

    /* ---------------------------------------------------------- expand */

    fun beginExpand() {
        if (expanded) return
        expanded = true
        page = if (phase != "idle") 3 else 0
        pageDir = 1
        pageAnim = 1f
        loadShelf()
        host?.onPageChanged(page)
        requestLayout()
        animateTo(1f, 300) { }
        invalidate()
    }

    fun collapse() {
        if (!expanded) return
        closeKeyboard()
        animateTo(0f, 220) {
            expanded = false
            progress = 0f
            requestLayout()
            invalidate()
            host?.onCollapseFinished()
        }
    }

    fun resetCollapsed() {
        expanded = false
        progress = 0f
        requestLayout()
        invalidate()
    }

    private fun animateTo(target: Float, duration: Long, end: () -> Unit) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(progress, target).apply {
            this.duration = duration
            addUpdateListener {
                progress = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    progress = target
                    end()
                }
            })
            start()
        }
    }

    private fun goPage(target: Int, animate: Boolean = true, dirOverride: Int? = null) {
        val clamped = target.coerceIn(0, PAGE_COUNT - 1)
        if (clamped == page) {
            when (clamped) {
                1 -> loadShelf()
                2 -> ensureShareMode()
            }
            host?.onPageChanged(clamped)
            return
        }
        if (inputActive) closeKeyboard()
        val dir = dirOverride ?: if (clamped > page) 1 else -1
        pageDir = dir
        page = clamped
        when (clamped) {
            1 -> loadShelf()
            2 -> {
                if (!shelfLoaded || SystemClock.uptimeMillis() - shelfLoadedAt > 2500L) loadShelf()
                ensureShareMode()
            }
        }
        requestLayout()
        if (animate) {
            pageAnimator?.cancel()
            pageAnim = 0f
            pageAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 240
                addUpdateListener {
                    pageAnim = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        } else {
            pageAnim = 1f
        }
        host?.onPageChanged(clamped)
        invalidate()
    }

    private fun ensureShareMode() {
        if (shareTouched) return
        if (latestImage == null && clipboardText.isEmpty() && screenCaptureFile == null) return
        fallbackShareMode()
    }

    private fun fallbackShareMode() {
        val next = when {
            screenCaptureFile != null -> "screen"
            latestImage != null -> "file"
            clipboardText.isNotEmpty() -> "text"
            else -> shareMode
        }
        if (next != shareMode) {
            shareMode = next
            host?.onShareModeChanged()
        }
    }

    /* ----------------------------------------------------------- shelf */

    private fun loadShelf() {
        shelfLoaded = true
        val out = ArrayList<File>()
        var newestImage: File? = null
        try {
            val root = Environment.getExternalStorageDirectory()
            val dirs = listOf(
                File(root, "Download"),
                File(root, "Documents"),
                File(root, "Pictures/Screenshots"),
                File(root, "Pictures"),
                File(root, "DCIM/Screenshots"),
                File(root, "DCIM/Camera"),
            )
            for (dir in dirs) {
                val items = try { dir.listFiles() } catch (_: Throwable) { null } ?: continue
                for (f in items) {
                    if (!f.isFile || f.length() <= 0 || f.name.startsWith(".")) continue
                    out.add(f)
                    if (isImageFile(f) && (newestImage == null || f.lastModified() > newestImage.lastModified())) newestImage = f
                }
            }
        } catch (_: Throwable) {
        }
        shelfFiles = out.sortedByDescending { it.lastModified() }.take(12)
        latestImage = newestImage
        shelfLoadedAt = SystemClock.uptimeMillis()
        if (page == 2 && !shareTouched && shareOverride == null && shareMode == "file" && latestImage == null && clipboardText.isNotEmpty()) {
            fallbackShareMode()
        }
    }

    private fun isImageFile(f: File): Boolean {
        return when (f.extension.lowercase()) {
            "jpg", "jpeg", "png", "webp", "gif", "bmp" -> true
            else -> false
        }
    }

    private fun pickLatestImageFromShelf() {
        if (shelfLoaded) return
        loadShelf()
    }

    private fun thumbFor(file: File): Bitmap? {
        val key = file.absolutePath + ":" + file.lastModified()
        if (thumbCache.containsKey(key)) return thumbCache[key]
        if (thumbLoading.add(key)) {
            Thread {
                val bmp = decodeThumb(file)
                handler.post {
                    thumbCache[key] = bmp
                    if (expanded) invalidate()
                }
            }.start()
        }
        return null
    }

    private fun decodeThumb(file: File): Bitmap? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            val longSide = max(bounds.outWidth, bounds.outHeight)
            while (longSide / (sample * 2) >= 220) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = BitmapFactory.decodeFile(file.absolutePath, opts) ?: return null
            val side = max(bmp.width, bmp.height)
            if (side > 240) {
                val ratio = 240f / side
                Bitmap.createScaledBitmap(bmp, max(1, (bmp.width * ratio).toInt()), max(1, (bmp.height * ratio).toInt()), true)
            } else {
                bmp
            }
        } catch (_: Throwable) {
            null
        }
    }

    /* ------------------------------------------------------- keyboard */

    private fun openKeyboard() {
        if (inputActive) {
            focusEdit()
            return
        }
        if (page != 3 || !expanded) return
        inputActive = true
        editText.visibility = View.VISIBLE
        requestLayout()
        host?.onKeyboard(true)
        editText.postDelayed({ if (inputActive) focusEdit() }, 70)
        editText.postDelayed({ if (inputActive) focusEdit() }, 240)
        invalidate()
    }

    private fun focusEdit() {
        editText.requestFocus()
        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showSoftInput(editText, InputMethodManager.SHOW_IMPLICIT)
    }

    private fun closeKeyboard() {
        if (!inputActive) return
        inputActive = false
        try {
            val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.hideSoftInputFromWindow(editText.windowToken, 0)
        } catch (_: Throwable) {
        }
        editText.clearFocus()
        editText.visibility = View.GONE
        host?.onKeyboard(false)
        requestLayout()
        invalidate()
    }

    private fun submitInput() {
        if (!inputActive) {
            openKeyboard()
            return
        }
        val value = editText.text?.toString()?.trim().orEmpty()
        if (value.isEmpty()) {
            closeKeyboard()
            return
        }
        editText.setText("")
        closeKeyboard()
        firePrompt(value)
    }

    private fun firePrompt(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        applyState("thinking", "Thinking…", "", clean)
        host?.onSubmitPrompt(clean)
    }

    /* ---------------------------------------------------------- touch */

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                downAt = SystemClock.uptimeMillis()
                return true
            }
            MotionEvent.ACTION_UP -> {
                val dx = event.x - downX
                val dy = event.y - downY
                val moved = abs(dx) > dp(12f) || abs(dy) > dp(12f)
                val held = SystemClock.uptimeMillis() - downAt > 520L
                if (expanded && abs(dy) >= dp(46f) && abs(dy) > abs(dx) * 1.15f) {
                    if (dy < 0) goPage(page + 1, dirOverride = 1) else goPage(page - 1, dirOverride = -1)
                    return true
                }
                if (!moved) {
                    for (i in hot.indices.reversed()) {
                        val h = hot[i]
                        if (h.rect.contains(event.x, event.y)) {
                            if (held && h.longAction != null) h.longAction.invoke() else h.action()
                            performClick()
                            return true
                        }
                    }
                    if (expanded) {
                        if (inputActive) closeKeyboard() else collapse()
                    } else {
                        if (collapsedPillRect().contains(event.x, event.y)) host?.onExpandRequested()
                    }
                }
                return true
            }
            MotionEvent.ACTION_CANCEL -> return true
        }
        return super.onTouchEvent(event)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
            if (inputActive) {
                closeKeyboard()
                return true
            }
            if (expanded) {
                collapse()
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    /* -------------------------------------------------------- measure */

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        val r = aiEditRect()
        if (r != null && editText.visibility == View.VISIBLE) {
            val ew = max(1, (r.right - r.left).toInt())
            val eh = max(1, (r.bottom - r.top).toInt())
            editText.measure(
                MeasureSpec.makeMeasureSpec(ew, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(eh, MeasureSpec.EXACTLY),
            )
        } else {
            editText.measure(
                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED),
            )
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val r = aiEditRect()
        if (r != null && editText.visibility == View.VISIBLE) {
            editText.layout(r.left.toInt(), r.top.toInt(), r.right.toInt(), r.bottom.toInt())
        } else {
            editText.layout(0, 0, 0, 0)
        }
    }

    /* --------------------------------------------------------- drawing */

    override fun dispatchDraw(canvas: Canvas) {
        hot.clear()
        if (!expanded) drawCollapsed(canvas) else drawExpanded(canvas)
        super.dispatchDraw(canvas)
        scheduleNextFrame()
    }

    private fun scheduleNextFrame() {
        val now = SystemClock.uptimeMillis()
        when {
            expanded -> postInvalidateOnAnimation()
            phase == "thinking" -> postInvalidateOnAnimation()
            timerRunning -> postInvalidateDelayed(200)
            phase == "done" && now - stateAt < 1300 -> postInvalidateOnAnimation()
            now < timerAlertUntil -> postInvalidateDelayed(200)
            else -> {
                val m = now % 3800L
                val delay = if (m > 3580L) 80L else (3580L - m).coerceAtLeast(80L)
                postInvalidateDelayed(delay)
            }
        }
    }

    private fun collapsedPillRect(): RectF {
        val now = SystemClock.uptimeMillis()
        val wDp = when {
            phase == "thinking" -> 216f
            phase == "done" -> 142f
            phase == "error" -> 156f
            now < timerAlertUntil -> 166f
            timerRunning || timerPaused -> 150f
            else -> 118f
        }
        val h = dp(34f)
        val top = statusBarH + dp(4f)
        val cx = width / 2f
        return RectF(cx - dp(wDp) / 2f, top, cx + dp(wDp) / 2f, top + h)
    }

    private fun drawCollapsed(canvas: Canvas) {
        val pill = collapsedPillRect()
        val now = SystemClock.uptimeMillis()
        pFill.color = Color.BLACK
        pFill.alpha = 255
        canvas.drawRoundRect(pill, pill.height() / 2f, pill.height() / 2f, pFill)
        pStroke.color = Color.argb(30, 255, 255, 255)
        pStroke.strokeWidth = dp(0.8f)
        canvas.drawRoundRect(pill, pill.height() / 2f, pill.height() / 2f, pStroke)

        val cy = pill.centerY()
        val mood = when (phase) {
            "thinking" -> "thinking"
            "done" -> "done"
            "error" -> "error"
            else -> "idle"
        }
        val mx = pill.left + dp(19f)
        LantasNotchMascot.draw(canvas, mx, cy, dp(22f), mood, now, now - stateAt, pFill)
        val textX = pill.left + dp(36f)
        val maxTextW = pill.width() - dp(36f) - dp(32f)
        val baseline = cy - (pMedium.descent() + pMedium.ascent()) / 2f

        when {
            phase == "thinking" -> {
                pMedium.textSize = sp(12f)
                pMedium.color = Color.WHITE
                val shown = ellipsize(title.ifEmpty { "Thinking…" }, pMedium, maxTextW)
                canvas.drawText(shown, textX, baseline, pMedium)
                drawWave(canvas, pill.right - dp(19f), cy, dp(11f), Color.argb(220, 255, 255, 255))
            }
            phase == "done" -> {
                pMedium.textSize = sp(12f)
                pMedium.color = Color.WHITE
                canvas.drawText("Done", textX, baseline, pMedium)
                pStroke.color = green
                pStroke.strokeWidth = dp(1.5f)
                val cx = pill.right - dp(18f)
                canvas.drawCircle(cx, cy, dp(5.5f), pStroke)
                val check = Path().apply {
                    moveTo(cx - dp(2.6f), cy + dp(0.2f))
                    lineTo(cx - dp(0.6f), cy + dp(2.2f))
                    lineTo(cx + dp(2.8f), cy - dp(2.2f))
                }
                canvas.drawPath(check, pStroke)
            }
            phase == "error" -> {
                pMedium.textSize = sp(12f)
                pMedium.color = Color.WHITE
                val shown = ellipsize(title.ifEmpty { "Stopped" }, pMedium, maxTextW)
                canvas.drawText(shown, textX, baseline, pMedium)
                pFill.color = red
                canvas.drawCircle(pill.right - dp(17f), cy, dp(2.6f), pFill)
            }
            now < timerAlertUntil -> {
                pMedium.textSize = sp(12f)
                pMedium.color = amber
                canvas.drawText("Timer done", textX, baseline, pMedium)
                pFill.color = amber
                canvas.drawCircle(pill.right - dp(16f), cy, dp(2.4f), pFill)
            }
            timerRunning || timerPaused -> {
                pMedium.textSize = sp(12.5f)
                pMedium.color = if (timerPaused) Color.argb(150, 255, 255, 255) else Color.WHITE
                val label = if (timerPaused) "Paused " + formatTimer(timerRemainingMs) else formatTimer(timerRemainingMs)
                canvas.drawText(label, textX, baseline, pMedium)
                if (!timerPaused) drawDotPulse(canvas, pill.right - dp(15f), cy, amber, now)
            }
            else -> {
                pFill.color = Color.argb(95, 235, 231, 219)
                canvas.drawCircle(pill.right - dp(20f), cy, dp(1.6f), pFill)
            }
        }
    }

    private fun geom(): Geom {
        val screenW = width.toFloat()
        val screenH = height / d
        val panelW = min(screenW - dp(12f), dp(408f))
        val left = (screenW - panelW) / 2f
        val top = statusBarH + dp(4f)
        val headerH = dp(44f)
        val footerH = dp(22f)
        val availDp = screenH - (top / d) - 44f - 22f - 16f
        val contentDp = min(344f, max(250f, availDp))
        val panelH = headerH + dp(contentDp) + footerH + dp(10f)
        val panel = RectF(left, top, left + panelW, top + panelH)
        val content = RectF(left + dp(8f), top + headerH, left + panelW - dp(8f), top + headerH + dp(contentDp))
        return Geom(panel, headerH, content, footerH)
    }

    private fun aiInputBox(): RectF? {
        if (!expanded) return null
        val c = geom().content
        val pad = dp(10f)
        val top = c.top + pad + dp(78f)
        return RectF(c.left + pad, top, c.right - pad, top + dp(40f))
    }

    private fun aiEditRect(): RectF? {
        val box = aiInputBox() ?: return null
        return RectF(box.left + dp(14f), box.top + dp(4f), box.right - dp(46f), box.bottom - dp(4f))
    }

    private fun drawExpanded(canvas: Canvas) {
        val g = geom()
        val panel = g.panel
        val p = progress.coerceIn(0f, 1f)
        if (p <= 0.001f) return
        val screenW = width.toFloat()
        canvas.save()
        canvas.clipRect(0f, 0f, screenW, panel.top + panel.height() * p)
        val alpha = (p * 1.5f - 0.5f).coerceIn(0f, 1f)

        pFill.color = Color.BLACK
        pFill.alpha = 255
        val radii = floatArrayOf(
            dp(22f), dp(22f),
            dp(22f), dp(22f),
            dp(26f), dp(26f),
            dp(26f), dp(26f),
        )
        val panelPath = Path().apply { addRoundRect(panel, radii, Path.Direction.CW) }
        canvas.drawPath(panelPath, pFill)
        pStroke.color = Color.argb(32, 255, 255, 255)
        pStroke.strokeWidth = dp(0.8f)
        canvas.drawPath(panelPath, pStroke)

        drawHeader(canvas, g, alpha)

        canvas.save()
        val shiftDir = if (pageDir >= 0) 1f else -1f
        canvas.translate(0f, (1f - pageAnim) * shiftDir * dp(24f))
        val pageAlpha = alpha * (0.35f + 0.65f * pageAnim)
        canvas.save()
        canvas.clipRect(g.content.left - dp(4f), g.content.top - dp(2f), g.content.right + dp(4f), g.content.bottom + dp(2f))
        when (page) {
            0 -> drawLivePage(canvas, g.content, pageAlpha)
            1 -> drawShelfPage(canvas, g.content, pageAlpha)
            2 -> drawSharePage(canvas, g.content, pageAlpha)
            else -> drawAiPage(canvas, g.content, pageAlpha)
        }
        canvas.restore()
        canvas.restore()

        drawFooter(canvas, g, alpha)
        canvas.restore()
    }

    private fun drawHeader(canvas: Canvas, g: Geom, alpha: Float) {
        val titles = listOf("Live", "File Shelf", "Quick Share", "Lantas")
        val hints = listOf("Music, timers, alerts", "Swipe up or down", "Swipe up or down", "Your AI in the notch")
        val cy = g.panel.top + g.headerH / 2f
        val lx = g.panel.left + dp(18f)
        pMedium.textSize = sp(14f)
        pMedium.color = withAlpha(Color.WHITE, alpha)
        canvas.drawText(ellipsize(titles[page], pMedium, dp(112f)), lx, cy - dp(2f), pMedium)
        pText.textSize = sp(8.8f)
        pText.color = withAlpha(Color.argb(135, 255, 255, 255), alpha)
        canvas.drawText(ellipsize(hints[page], pText, dp(112f)), lx, cy + dp(11f), pText)

        val labels = listOf("Live", "Shelf", "Share", "Lantas")
        pMedium.textSize = sp(11f)
        val widths = FloatArray(4)
        for (i in 0 until 4) {
            widths[i] = if (i == page) dp(19f) + dp(4f) + pMedium.measureText(labels[i]) + dp(10f) else dp(28f)
        }
        var x = g.panel.right - dp(12f) - widths.sum()
        for (i in 0 until 4) {
            val selected = i == page
            val rect = RectF(x, cy - dp(14f), x + widths[i], cy + dp(14f))
            if (selected) {
                pFill.color = withAlpha(Color.argb(44, 255, 255, 255), alpha)
                canvas.drawRoundRect(rect, dp(14f), dp(14f), pFill)
            }
            val color = if (selected) withAlpha(Color.WHITE, alpha) else withAlpha(Color.argb(145, 255, 255, 255), alpha)
            drawTabIcon(canvas, i, x + dp(11f), cy, color)
            if (selected) {
                pMedium.color = color
                val baseline = cy - (pMedium.descent() + pMedium.ascent()) / 2f
                canvas.drawText(labels[i], x + dp(22f), baseline, pMedium)
            }
            val idx = i
            hot.add(Hot(rect, { goPage(idx) }, null))
            x += widths[i] + dp(2f)
        }
    }

    private fun drawFooter(canvas: Canvas, g: Geom, alpha: Float) {
        val cy = g.content.bottom + g.footerH / 2f
        val baseline = cy - (pText.descent() + pText.ascent()) / 2f
        pText.textSize = sp(8.8f)
        pText.color = withAlpha(Color.argb(125, 255, 255, 255), alpha)
        canvas.drawText("Swipe up or down", g.panel.left + dp(18f), baseline, pText)
        val widths = FloatArray(4) { if (it == page) dp(18f) else dp(5f) }
        val gap = dp(6f)
        val total = widths.sum() + gap * 3
        var x = g.panel.centerX() - total / 2f
        val dotH = dp(5f)
        for (i in 0 until 4) {
            val r = RectF(x, cy - dotH / 2f, x + widths[i], cy + dotH / 2f)
            pFill.color = withAlpha(if (i == page) cream else Color.argb(90, 255, 255, 255), alpha)
            canvas.drawRoundRect(r, dotH / 2f, dotH / 2f, pFill)
            val idx = i
            hot.add(Hot(RectF(x - dp(4f), cy - dp(11f), x + widths[i] + dp(4f), cy + dp(11f)), { goPage(idx) }, null))
            x += widths[i] + gap
        }
        val count = "${page + 1} of 4"
        pText.textSize = sp(8.8f)
        pText.color = withAlpha(Color.argb(125, 255, 255, 255), alpha)
        canvas.drawText(count, g.panel.right - dp(18f) - pText.measureText(count), baseline, pText)
    }

    /* ------------------------------------------------------- Live page */

    private fun drawCard(canvas: Canvas, rect: RectF, alpha: Float, radius: Float = dp(18f)) {
        pFill.color = withAlpha(Color.argb(19, 255, 255, 255), alpha)
        canvas.drawRoundRect(rect, radius, radius, pFill)
        pStroke.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
        pStroke.strokeWidth = dp(0.7f)
        canvas.drawRoundRect(rect, radius, radius, pStroke)
    }

    private fun drawLivePage(canvas: Canvas, c: RectF, alpha: Float) {
        val pad = dp(10f)
        val left = c.left + pad
        val right = c.right - pad
        var y = c.top + pad
        val musicH = dp(136f)
        val music = RectF(left, y, right, y + musicH)
        drawCard(canvas, music, alpha)
        drawMusicCard(canvas, music, alpha)
        y += musicH + dp(8f)
        val timerH = dp(58f)
        val timer = RectF(left, y, right, y + timerH)
        drawCard(canvas, timer, alpha)
        drawTimerCard(canvas, timer, alpha)
        y += timerH + dp(8f)
        val notif = RectF(left, y, right, c.bottom - pad)
        if (notif.height() > dp(36f)) {
            drawCard(canvas, notif, alpha)
            drawNotificationsCard(canvas, notif, alpha)
        }
    }

    private fun drawArt(canvas: Canvas, rect: RectF, alpha: Float) {
        val art = media.art
        if (art != null) {
            drawBitmapCover(canvas, art, rect, dp(13f), alpha)
            return
        }
        val colors = artPalette[(abs(media.title.hashCode()) % artPalette.size)]
        pFill.color = withAlpha(colors, alpha)
        canvas.drawRoundRect(rect, dp(13f), dp(13f), pFill)
        pLight.textSize = sp(24f)
        pLight.color = withAlpha(Color.argb(220, 255, 255, 255), alpha)
        val glyph = "♪"
        val baseline = rect.centerY() - (pLight.descent() + pLight.ascent()) / 2f
        canvas.drawText(glyph, rect.centerX() - pLight.measureText(glyph) / 2f, baseline, pLight)
    }

    private fun drawMusicCard(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(12f)
        val art = RectF(card.left + pad, card.top + pad, card.left + pad + dp(52f), card.top + pad + dp(52f))
        drawArt(canvas, art, alpha)

        val tx = art.right + dp(12f)
        val rightEdge = card.right - pad
        val hasAllow = !media.permission
        var titleMax = rightEdge - tx
        if (hasAllow) {
            val allow = RectF(rightEdge - dp(46f), card.top + pad, rightEdge, card.top + pad + dp(24f))
            drawPill(canvas, allow, "Allow", alpha, primary = true, textSize = 10f)
            hot.add(Hot(allow, { host?.onRequestNotificationAccess() }, null))
            titleMax -= dp(50f)
        }

        val now = SystemClock.elapsedRealtime()
        val hasTrack = media.title.isNotEmpty()
        val heading = when {
            hasTrack -> media.title
            media.playing -> "Music is playing"
            media.hasSession || media.permission -> "Nothing playing"
            else -> "Music"
        }
        pMedium.textSize = sp(13.5f)
        pMedium.color = withAlpha(Color.WHITE, alpha)
        canvas.drawText(ellipsize(heading, pMedium, titleMax), tx, art.top + dp(18f), pMedium)
        pText.textSize = sp(11f)
        pText.color = withAlpha(Color.argb(155, 255, 255, 255), alpha)
        val sub = when {
            hasTrack -> media.artist.ifEmpty { if (media.playing) "Playing" else "Paused" }
            !media.permission -> "Allow access to see the song"
            media.hasSession -> "Open a song in any app"
            media.playing -> "Playing on this phone"
            else -> "Tap play or start music"
        }
        canvas.drawText(ellipsize(sub, pText, titleMax), tx, art.top + dp(36f), pText)

        // Progress bar and times.
        val barY = card.top + dp(82f)
        val barL = card.left + pad
        val barR = card.right - pad
        val barH = dp(3.5f)
        pFill.color = withAlpha(Color.argb(36, 255, 255, 255), alpha)
        canvas.drawRoundRect(RectF(barL, barY, barR, barY + barH), barH / 2f, barH / 2f, pFill)
        var pos = media.positionMs
        if (media.playing) pos += (now - media.fetchedAt).coerceAtLeast(0L)
        pos = pos.coerceAtLeast(0L)
        if (media.durationMs > 0L) pos = min(pos, media.durationMs)
        val fraction = if (media.durationMs > 0L) (pos.toFloat() / media.durationMs).coerceIn(0f, 1f) else 0f
        if (fraction > 0f) {
            pFill.color = withAlpha(cream, alpha)
            val end = barL + (barR - barL) * fraction
            canvas.drawRoundRect(RectF(barL, barY, max(barL + barH, end), barY + barH), barH / 2f, barH / 2f, pFill)
        }
        pText.textSize = sp(8.5f)
        pText.color = withAlpha(Color.argb(130, 255, 255, 255), alpha)
        val baseTime = barY + dp(14f)
        canvas.drawText(formatClock(pos), barL, baseTime, pText)
        if (media.durationMs > 0L) {
            val total = formatClock(media.durationMs)
            canvas.drawText(total, barR - pText.measureText(total), baseTime, pText)
        }

        // Transport controls.
        val cy = card.top + dp(113f)
        val cx = card.centerX()
        val controls = listOf(
            Triple(cx - dp(54f), 0, 17f),
            Triple(cx, if (media.playing) 3 else 1, 20f),
            Triple(cx + dp(54f), 2, 17f),
        )
        for ((bx, kind, rDp) in controls) {
            val r = dp(rDp)
            pFill.color = withAlpha(if (kind == 1 || kind == 3) Color.argb(40, 255, 255, 255) else Color.argb(20, 255, 255, 255), alpha)
            canvas.drawCircle(bx, cy, r, pFill)
            val inkColor = withAlpha(Color.WHITE, alpha)
            drawTransport(canvas, kind, bx, cy, dp(if (kind == 1 || kind == 3) 13f else 11f), inkColor)
            val rect = RectF(bx - r, cy - r, bx + r, cy + r)
            when (kind) {
                0 -> hot.add(Hot(rect, { host?.onMediaPrev() }, null))
                2 -> hot.add(Hot(rect, { host?.onMediaNext() }, null))
                else -> hot.add(Hot(rect, { host?.onMediaPlayPause() }, null))
            }
        }
    }

    private fun drawTimerCard(canvas: Canvas, card: RectF, alpha: Float) {
        val now = SystemClock.uptimeMillis()
        val pad = dp(12f)
        val active = timerRunning || timerPaused
        val alert = now < timerAlertUntil
        val iconCx = card.left + pad + dp(10f)
        drawTimerIcon(canvas, iconCx, card.centerY(), dp(17f), withAlpha(if (alert) amber else cream, alpha))

        val tx = iconCx + dp(20f)
        pMedium.textSize = sp(10.5f)
        pMedium.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
        val label = when {
            alert -> "Timer done"
            timerPaused -> "Timer paused"
            timerRunning -> "Timer"
            else -> "Timer"
        }
        canvas.drawText(label, tx, card.top + dp(21f), pMedium)
        if (active) {
            pMedium.textSize = sp(17f)
            pMedium.color = withAlpha(if (timerPaused) Color.argb(175, 255, 255, 255) else Color.WHITE, alpha)
            canvas.drawText(formatTimer(timerRemainingMs), tx, card.top + dp(43f), pMedium)
        } else if (alert) {
            pMedium.textSize = sp(14f)
            pMedium.color = withAlpha(amber, alpha)
            canvas.drawText("Time is up", tx, card.top + dp(42f), pMedium)
        } else {
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.argb(120, 255, 255, 255), alpha)
            canvas.drawText("No timer running", tx, card.top + dp(39f), pText)
        }

        // Buttons, laid out from the right edge.
        val gap = dp(6f)
        var x = card.right - pad
        val by = card.centerY() - dp(14f)
        val bh = dp(28f)
        if (active) {
            x -= dp(28f)
            val cancel = RectF(x, by, x + dp(28f), by + bh)
            drawPill(canvas, cancel, "×", alpha, primary = false, textSize = 15f)
            hot.add(Hot(cancel, { host?.onTimerCancel() }, null))
            x -= gap + dp(28f)
            val toggle = RectF(x, by, x + dp(28f), by + bh)
            drawPill(canvas, toggle, "", alpha, primary = false, textSize = 10f)
            drawTransport(canvas, if (timerRunning) 3 else 1, toggle.centerX(), toggle.centerY(), dp(8.5f), withAlpha(Color.WHITE, alpha))
            hot.add(Hot(toggle, { host?.onTimerToggle() }, null))
            x -= gap
        }
        x -= dp(38f)
        val add5 = RectF(x, by, x + dp(38f), by + bh)
        drawPill(canvas, add5, "+5m", alpha, primary = false, textSize = 10f)
        hot.add(Hot(add5, { host?.onTimerAdd(5) }, null))
        x -= gap + dp(38f)
        val add1 = RectF(x, by, x + dp(38f), by + bh)
        drawPill(canvas, add1, "+1m", alpha, primary = false, textSize = 10f)
        hot.add(Hot(add1, { host?.onTimerAdd(1) }, null))
    }

    private fun drawNotificationsCard(canvas: Canvas, card: RectF, alpha: Float) {
        val pad = dp(12f)
        pMedium.textSize = sp(12f)
        pMedium.color = withAlpha(Color.WHITE, alpha * 0.96f)
        canvas.drawText("Notifications", card.left + pad, card.top + dp(17f), pMedium)

        if (!notificationAccess) {
            val allow = RectF(card.right - pad - dp(48f), card.top + dp(7f), card.right - pad, card.top + dp(27f))
            drawPill(canvas, allow, "Allow", alpha, primary = true, textSize = 10f)
            hot.add(Hot(allow, { host?.onRequestNotificationAccess() }, null))
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
            val lines = wrap(
                "Allow notification access to see alerts, songs and timers here.",
                pText,
                card.width() - pad * 2 - dp(8f),
                2,
            )
            var ty = card.top + dp(40f)
            for (line in lines) {
                canvas.drawText(line, card.left + pad, ty, pText)
                ty += dp(15f)
            }
            return
        }

        if (notifications.isEmpty()) {
            val clear = RectF(card.right - pad - dp(44f), card.top + dp(7f), card.right - pad, card.top + dp(27f))
            drawPill(canvas, clear, "Clear", alpha, primary = false, textSize = 9.5f)
            hot.add(Hot(clear, { host?.onClearNotifications() }, null))
            pText.textSize = sp(11f)
            pText.color = withAlpha(Color.argb(130, 255, 255, 255), alpha)
            canvas.drawText("No notifications right now.", card.left + pad, card.centerY() + dp(8f), pText)
            return
        }

        val clear = RectF(card.right - pad - dp(44f), card.top + dp(7f), card.right - pad, card.top + dp(27f))
        drawPill(canvas, clear, "Clear", alpha, primary = false, textSize = 9.5f)
        hot.add(Hot(clear, { host?.onClearNotifications() }, null))

        val rowsTop = card.top + dp(24f)
        val rowH = dp(29f)
        val maxRows = min(3, ((card.height() - dp(24f)) / rowH).toInt().coerceAtLeast(1))
        val shown = notifications.take(maxRows)
        for ((i, item) in shown.withIndex()) {
            val rowTop = rowsTop + i * rowH
            val cy = rowTop + rowH / 2f
            if (i > 0) {
                pStroke.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
                pStroke.strokeWidth = dp(0.7f)
                canvas.drawLine(card.left + dp(10f), rowTop, card.right - dp(10f), rowTop, pStroke)
            }
            val iconX = card.left + dp(14f)
            val icon = item.icon
            if (icon != null) {
                try {
                    val s = dp(9f)
                    icon.setBounds((iconX - s).toInt(), (cy - s).toInt(), (iconX + s).toInt(), (cy + s).toInt())
                    icon.alpha = (255 * alpha).toInt().coerceIn(0, 255)
                    icon.draw(canvas)
                } catch (_: Throwable) {
                    pFill.color = withAlpha(cream, alpha * 0.5f)
                    canvas.drawCircle(iconX, cy, dp(4f), pFill)
                }
            } else {
                pFill.color = withAlpha(cream, alpha * 0.5f)
                canvas.drawCircle(iconX, cy, dp(4f), pFill)
            }
            val tx = iconX + dp(15f)
            val dismissW = dp(22f)
            val textRight = card.right - dp(10f) - dismissW
            val maxW = textRight - tx
            pMedium.textSize = sp(11f)
            pMedium.color = withAlpha(Color.WHITE, alpha * 0.94f)
            canvas.drawText(ellipsize(item.title.ifEmpty { item.appLabel }, pMedium, maxW), tx, rowTop + dp(13f), pMedium)
            pText.textSize = sp(9.5f)
            pText.color = withAlpha(Color.argb(155, 255, 255, 255), alpha)
            val sub = if (item.text.isNotEmpty()) item.text else item.appLabel
            canvas.drawText(ellipsize(sub, pText, maxW), tx, rowTop + dp(24f), pText)

            val dismiss = RectF(textRight + dp(1f), rowTop + dp(4f), card.right - dp(6f), rowTop + rowH - dp(4f))
            pText.textSize = sp(13f)
            pText.color = withAlpha(Color.argb(140, 255, 255, 255), alpha)
            val xGlyph = "×"
            canvas.drawText(xGlyph, dismiss.centerX() - pText.measureText(xGlyph) / 2f, dismiss.centerY() - (pText.descent() + pText.ascent()) / 2f, pText)
            hot.add(Hot(dismiss, { host?.onDismissNotification(item) }, null))
            val rowRect = RectF(card.left + dp(6f), rowTop, textRight, rowTop + rowH)
            hot.add(Hot(rowRect, { host?.onOpenNotification(item) }, { host?.onDismissNotification(item) }))
        }
    }

    /* ------------------------------------------------------ Shelf page */

    private fun drawShelfPage(canvas: Canvas, c: RectF, alpha: Float) {
        val pad = dp(10f)
        val left = c.left + pad
        val right = c.right - pad
        loadShelfIfNeeded()
        pText.textSize = sp(10f)
        pText.color = withAlpha(Color.argb(135, 255, 255, 255), alpha)
        canvas.drawText(ellipsize("Tap to open · hold a file to share it", pText, right - left), left, c.top + dp(17f), pText)

        val top = c.top + dp(24f)
        val files = shelfFiles.take(9)
        if (files.isEmpty()) {
            pText.textSize = sp(12f)
            pText.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
            var y = c.top + dp(74f)
            for (line in wrap(
                "No recent files. Files from Downloads, Documents, Screenshots and Camera show here. Allow all files access in Lantas to fill the shelf.",
                pText,
                right - left - dp(12f),
                4,
            )) {
                canvas.drawText(line, left, y, pText)
                y += dp(18f)
            }
            val btn = RectF(left, c.bottom - dp(50f), left + dp(118f), c.bottom - dp(18f))
            drawPill(canvas, btn, "Open Lantas", alpha, primary = true, textSize = 12f)
            hot.add(Hot(btn, { host?.onLaunchApp() }, null))
            return
        }

        val gap = dp(8f)
        val tileW = (right - left - gap * 2) / 3f
        val gridH = c.bottom - pad - top
        val tileH = (gridH - gap * 2) / 3f
        for ((i, file) in files.withIndex()) {
            val col = i % 3
            val row = i / 3
            val l = left + col * (tileW + gap)
            val t = top + row * (tileH + gap)
            val tile = RectF(l, t, l + tileW, t + tileH)
            pFill.color = withAlpha(Color.argb(17, 255, 255, 255), alpha)
            canvas.drawRoundRect(tile, dp(13f), dp(13f), pFill)
            pStroke.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
            pStroke.strokeWidth = dp(0.7f)
            canvas.drawRoundRect(tile, dp(13f), dp(13f), pStroke)

            val thumbH = tileH - dp(40f)
            val thumb = RectF(l + dp(6f), t + dp(6f), l + tileW - dp(6f), t + dp(6f) + thumbH)
            val bmp = if (isImageFile(file)) thumbFor(file) else null
            if (bmp != null) {
                drawBitmapCover(canvas, bmp, thumb, dp(9f), alpha)
            } else {
                pFill.color = withAlpha(Color.argb(13, 255, 255, 255), alpha)
                canvas.drawRoundRect(thumb, dp(9f), dp(9f), pFill)
                drawFileIcon(canvas, file, thumb.centerX(), thumb.centerY(), alpha)
            }
            pText.textSize = sp(9.2f)
            pText.color = withAlpha(Color.argb(215, 255, 255, 255), alpha)
            val nameLines = wrap(file.name, pText, tileW - dp(12f), 2)
            var ny = t + dp(6f) + thumbH + dp(12f)
            for (line in nameLines) {
                canvas.drawText(line, l + tileW / 2f - pText.measureText(line) / 2f, ny, pText)
                ny += dp(11f)
            }
            if (tileH >= dp(88f)) {
                pText.textSize = sp(8f)
                pText.color = withAlpha(Color.argb(115, 255, 255, 255), alpha)
                val meta = formatSize(file.length())
                canvas.drawText(meta, l + tileW / 2f - pText.measureText(meta) / 2f, t + tileH - dp(5f), pText)
            }
            hot.add(Hot(tile, { host?.onOpenFile(file) }, { openShareFile(file) }))
        }
    }

    private fun loadShelfIfNeeded() {
        if (!shelfLoaded) loadShelf()
    }

    /* ------------------------------------------------------ Share page */

    private fun drawSharePage(canvas: Canvas, c: RectF, alpha: Float) {
        val pad = dp(10f)
        val left = c.left + pad
        val right = c.right - pad
        val w = right - left
        val top = c.top + pad
        pickLatestImageFromShelf()

        val cardH = dp(62f)
        val gap = dp(8f)
        val cardW = (w - gap * 2) / 3f
        val screenSub = when {
            shareCapturing -> "Capturing…"
            screenCaptureFile != null -> "Tap to re-capture"
            else -> "Tap to capture"
        }
        drawPayloadCard(
            canvas,
            RectF(left, top, left + cardW, top + cardH),
            "screen",
            "This screen",
            screenSub,
            alpha,
            enabled = true,
        )
        val fileSub = when {
            shareOverride != null -> shareOverride!!.name
            latestImage != null -> latestImage!!.name
            else -> "No image yet"
        }
        drawPayloadCard(
            canvas,
            RectF(left + cardW + gap, top, left + cardW * 2 + gap, top + cardH),
            "file",
            "Latest image",
            fileSub,
            alpha,
            enabled = shareOverride != null || latestImage != null,
        )
        val textSub = if (clipboardText.isNotEmpty()) clipboardText else "Empty or private"
        drawPayloadCard(
            canvas,
            RectF(left + (cardW + gap) * 2, top, right, top + cardH),
            "text",
            "Clipboard",
            textSub,
            alpha,
            enabled = clipboardText.isNotEmpty(),
        )

        val hintY = top + cardH + dp(15f)
        pText.textSize = sp(9.8f)
        pText.color = withAlpha(Color.argb(140, 255, 255, 255), alpha)
        val hint = when (shareMode) {
            "text" -> "Tap an app to send the clipboard text"
            "screen" -> "Tap an app to send this screen"
            else -> "Tap an app to share · hold a file in Shelf to share it"
        }
        canvas.drawText(ellipsize(hint, pText, w), left, hintY, pText)

        val bottomTop = c.bottom - pad - dp(28f)
        val payload = currentSharePayload()
        val hasPayload = when (payload.kind) {
            "text" -> payload.text.isNotBlank()
            else -> payload.file?.exists() == true
        }
        val more = RectF(left, bottomTop, left + dp(86f), bottomTop + dp(28f))
        drawPill(canvas, more, "More…", alpha * if (hasPayload) 1f else 0.45f, primary = false, textSize = 10.5f)
        if (hasPayload) hot.add(Hot(more, { host?.onSystemShare(payload) }, null))
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.argb(125, 255, 255, 255), alpha)
        val info = when {
            !hasPayload -> "Choose something to share"
            payload.kind == "text" -> "Sharing text (${payload.text.length} chars)"
            else -> "Sharing ${payload.file?.name ?: "file"}"
        }
        canvas.drawText(ellipsize(info, pText, w - dp(96f)), left + dp(94f), bottomTop + dp(18f), pText)

        val gridTop = hintY + dp(10f)
        val gridBottom = bottomTop - dp(8f)
        val gridH = gridBottom - gridTop
        if (gridH < dp(60f)) return
        val category = if (shareMode == "text") "text" else "image"
        val targets = shareTargets[category] ?: emptyList()
        val loading = shareLoading.contains(category)
        if (targets.isEmpty()) {
            pText.textSize = sp(11.5f)
            pText.color = withAlpha(Color.argb(150, 255, 255, 255), alpha)
            val msg = if (loading) "Finding apps…" else "No apps can share this."
            canvas.drawText(msg, left, gridTop + dp(26f), pText)
            return
        }
        val cols = 4
        val cellGap = dp(8f)
        val cellW = (w - cellGap * 3) / cols
        val cellH = min(dp(78f), (gridH - dp(6f)) / 2f)
        for ((i, target) in targets.take(8).withIndex()) {
            val col = i % cols
            val row = i / cols
            val l = left + col * (cellW + cellGap)
            val t = gridTop + row * (cellH + dp(8f))
            val cell = RectF(l, t, l + cellW, t + cellH)
            pFill.color = withAlpha(Color.argb(17, 255, 255, 255), alpha)
            canvas.drawRoundRect(cell, dp(13f), dp(13f), pFill)
            pStroke.color = withAlpha(Color.argb(14, 255, 255, 255), alpha)
            pStroke.strokeWidth = dp(0.7f)
            canvas.drawRoundRect(cell, dp(13f), dp(13f), pStroke)
            val iconCy = t + dp(28f)
            val icon = target.icon
            if (icon != null) {
                try {
                    val s = dp(15f)
                    icon.setBounds((cell.centerX() - s).toInt(), (iconCy - s).toInt(), (cell.centerX() + s).toInt(), (iconCy + s).toInt())
                    icon.alpha = (255 * alpha).toInt().coerceIn(0, 255)
                    icon.draw(canvas)
                } catch (_: Throwable) {
                    drawLetterTile(canvas, cell.centerX(), iconCy, dp(15f), target.label, alpha)
                }
            } else {
                drawLetterTile(canvas, cell.centerX(), iconCy, dp(15f), target.label, alpha)
            }
            pText.textSize = sp(9.2f)
            pText.color = withAlpha(Color.argb(205, 255, 255, 255), alpha)
            val label = ellipsize(target.label, pText, cellW - dp(8f))
            canvas.drawText(label, cell.centerX() - pText.measureText(label) / 2f, t + cellH - dp(8f), pText)
            hot.add(Hot(cell, { host?.onShareTarget(target, currentSharePayload()) }, null))
        }
    }

    private fun drawPayloadCard(
        canvas: Canvas,
        rect: RectF,
        mode: String,
        titleText: String,
        subText: String,
        alpha: Float,
        enabled: Boolean,
    ) {
        val selected = shareMode == mode
        val effective = alpha * if (enabled) 1f else 0.5f
        pFill.color = withAlpha(if (selected) Color.argb(36, 255, 255, 255) else Color.argb(15, 255, 255, 255), effective)
        canvas.drawRoundRect(rect, dp(14f), dp(14f), pFill)
        pStroke.color = withAlpha(if (selected) cream else Color.argb(28, 255, 255, 255), alpha)
        pStroke.strokeWidth = if (selected) dp(1.4f) else dp(0.7f)
        canvas.drawRoundRect(rect, dp(14f), dp(14f), pStroke)
        pMedium.textSize = sp(10.5f)
        pMedium.color = withAlpha(Color.WHITE, effective)
        val pad = dp(9f)
        canvas.drawText(ellipsize(titleText, pMedium, rect.width() - pad * 2 - dp(10f)), rect.left + pad, rect.top + dp(19f), pMedium)
        if (selected) {
            pFill.color = withAlpha(green, alpha)
            canvas.drawCircle(rect.right - pad - dp(3f), rect.top + dp(15f), dp(3f), pFill)
        }
        pText.textSize = sp(8.8f)
        pText.color = withAlpha(Color.argb(150, 255, 255, 255), effective)
        var y = rect.top + dp(35f)
        for (line in wrap(subText, pText, rect.width() - pad * 2, 2)) {
            canvas.drawText(line, rect.left + pad, y, pText)
            y += dp(12f)
        }
        hot.add(Hot(rect, {
            when (mode) {
                "screen" -> {
                    shareTouched = true
                    shareMode = "screen"
                    host?.onShareModeChanged()
                    host?.onCaptureScreen()
                    invalidate()
                }
                "file" -> {
                    val f = shareOverride ?: latestImage
                    if (f != null) {
                        shareTouched = true
                        shareMode = "file"
                        host?.onShareModeChanged()
                        invalidate()
                    }
                }
                else -> if (clipboardText.isNotEmpty()) {
                    shareTouched = true
                    shareMode = "text"
                    host?.onShareModeChanged()
                    invalidate()
                }
            }
        }, null))
    }

    private fun drawLetterTile(canvas: Canvas, cx: Float, cy: Float, r: Float, label: String, alpha: Float) {
        pFill.color = withAlpha(Color.argb(50, 255, 255, 255), alpha)
        canvas.drawRoundRect(RectF(cx - r, cy - r, cx + r, cy + r), dp(8f), dp(8f), pFill)
        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, alpha)
        val letter = label.trim().take(1).uppercase(Locale.US).ifEmpty { "?" }
        val baseline = cy - (pMedium.descent() + pMedium.ascent()) / 2f
        canvas.drawText(letter, cx - pMedium.measureText(letter) / 2f, baseline, pMedium)
    }

    /* ------------------------------------------------------- AI page */

    private fun drawAiPage(canvas: Canvas, c: RectF, alpha: Float) {
        val pad = dp(10f)
        val left = c.left + pad
        val right = c.right - pad
        val w = right - left
        val top = c.top + pad
        val now = SystemClock.uptimeMillis()

        // Hero: animated mascot and state.
        LantasNotchMascot.draw(canvas, left + dp(32f), top + dp(36f), dp(64f), phase, now, now - stateAt, pFill)
        val hx = left + dp(76f)
        val openBtn = RectF(right - dp(60f), top + dp(6f), right, top + dp(30f))
        drawPill(canvas, openBtn, "Open", alpha, primary = false, textSize = 9.8f)
        hot.add(Hot(openBtn, { host?.onLaunchApp() }, null))
        val maxHeadW = openBtn.left - dp(8f) - hx

        pMedium.textSize = sp(15.5f)
        pMedium.color = withAlpha(Color.WHITE, alpha)
        val heading = when (phase) {
            "thinking" -> title.ifEmpty { "Thinking…" }
            "done" -> "Done"
            "error" -> title.ifEmpty { "Stopped" }
            else -> "Lantas"
        }
        canvas.drawText(ellipsize(heading, pMedium, maxHeadW), hx, top + dp(24f), pMedium)
        pText.textSize = sp(10.5f)
        pText.color = withAlpha(Color.argb(160, 255, 255, 255), alpha)
        val sub = when (phase) {
            "thinking" -> "Working on your phone"
            "done" -> "Finished"
            "error" -> "Could not finish"
            else -> "Ask anything. It can use this phone."
        }
        val shownSub = ellipsize(sub, pText, maxHeadW - dp(if (phase == "thinking") 26f else 0f))
        canvas.drawText(shownSub, hx, top + dp(41f), pText)
        if (phase == "thinking") {
            val waveX = min(hx + pText.measureText(shownSub) + dp(15f), right - dp(10f))
            drawWave(canvas, waveX, top + dp(38f), dp(11f), withAlpha(Color.WHITE, alpha * 0.9f))
        }

        // Input box (the EditText child sits over it when active).
        val inputTop = top + dp(78f)
        val inputBox = RectF(left, inputTop, right, inputTop + dp(40f))
        pFill.color = withAlpha(Color.argb(22, 255, 255, 255), alpha)
        canvas.drawRoundRect(inputBox, dp(20f), dp(20f), pFill)
        pStroke.color = withAlpha(if (inputActive) cream else Color.argb(34, 255, 255, 255), alpha * if (inputActive) 0.7f else 1f)
        pStroke.strokeWidth = dp(if (inputActive) 1.3f else 0.8f)
        canvas.drawRoundRect(inputBox, dp(20f), dp(20f), pStroke)
        if (!inputActive) {
            pText.textSize = sp(13f)
            pText.color = withAlpha(Color.argb(120, 255, 255, 255), alpha)
            val ph = "Ask Lantas…"
            canvas.drawText(ph, inputBox.left + dp(16f), inputBox.centerY() - (pText.descent() + pText.ascent()) / 2f, pText)
        }
        val sendCx = inputBox.right - dp(23f)
        val sendCy = inputBox.centerY()
        val sendR = dp(15f)
        val hasTyped = inputActive && (editText.text?.isNullOrBlank() == false)
        pFill.color = withAlpha(if (hasTyped) cream else Color.argb(32, 255, 255, 255), alpha)
        canvas.drawCircle(sendCx, sendCy, sendR, pFill)
        val arrowColor = withAlpha(if (hasTyped) ink else Color.argb(190, 255, 255, 255), alpha)
        pStroke.color = arrowColor
        pStroke.strokeWidth = dp(1.7f)
        val arrow = Path().apply {
            moveTo(sendCx, sendCy + dp(4.5f))
            lineTo(sendCx, sendCy - dp(4.5f))
            moveTo(sendCx - dp(4f), sendCy - dp(0.5f))
            lineTo(sendCx, sendCy - dp(4.8f))
            lineTo(sendCx + dp(4f), sendCy - dp(0.5f))
        }
        canvas.drawPath(arrow, pStroke)
        hot.add(Hot(RectF(inputBox.left, inputBox.top, inputBox.right, inputBox.bottom), {
            if (inputActive) focusEdit() else openKeyboard()
        }, null))
        hot.add(Hot(RectF(sendCx - sendR - dp(4f), sendCy - sendR - dp(4f), sendCx + sendR + dp(4f), sendCy + sendR + dp(4f)), {
            if (inputActive) submitInput() else openKeyboard()
        }, null))

        // Reply / step card.
        val replyTop = inputTop + dp(48f)
        val replyH = dp(102f)
        val replyRect = RectF(left, replyTop, right, replyTop + replyH)
        pFill.color = withAlpha(Color.argb(16, 255, 255, 255), alpha)
        canvas.drawRoundRect(replyRect, dp(16f), dp(16f), pFill)
        pStroke.color = withAlpha(Color.argb(14, 255, 255, 255), alpha)
        pStroke.strokeWidth = dp(0.7f)
        canvas.drawRoundRect(replyRect, dp(16f), dp(16f), pStroke)
        val innerPad = dp(10f)
        val bodyTop = replyTop + dp(22f)
        if (userPrompt.isNotEmpty()) {
            pText.textSize = sp(10f)
            pText.color = withAlpha(Color.argb(135, 255, 255, 255), alpha)
            canvas.drawText(ellipsize("You: $userPrompt", pText, w - innerPad * 2), left + innerPad, replyTop + dp(18f), pText)
        }
        val body = when {
            phase == "thinking" -> detail.ifEmpty {
                if (title.isNotEmpty() && title != "Thinking…") title else "Reading the screen and taking the next step."
            }
            phase == "error" -> detail.ifEmpty { "Open Lantas to see what happened." }
            reply.isNotEmpty() -> reply
            else -> "Ask Lantas to open apps, tap, type, take screenshots, set timers and more. It keeps working while you stay in other apps."
        }
        pText.textSize = sp(12.2f)
        pText.color = withAlpha(
            if (phase == "error") red else if (reply.isNotEmpty() || phase == "thinking") Color.argb(224, 255, 255, 255) else Color.argb(155, 255, 255, 255),
            alpha,
        )
        val startY = bodyTop + pText.textSize
        val lines = wrap(body, pText, w - innerPad * 2, if (userPrompt.isNotEmpty()) 3 else 4)
        var by = startY
        for (line in lines) {
            canvas.drawText(line, left + innerPad, by, pText)
            by += dp(17f)
        }
        if (phase == "thinking") {
            val trackY = replyRect.bottom - dp(8f)
            pFill.color = withAlpha(Color.argb(24, 255, 255, 255), alpha)
            canvas.drawRoundRect(RectF(left + innerPad, trackY, right - innerPad, trackY + dp(2.5f)), dp(2f), dp(2f), pFill)
            pFill.color = withAlpha(cream, alpha)
            val total = w - innerPad * 2
            val seg = total * 0.3f
            val t = (now % 1400L) / 1400f
            val start = left + innerPad + (total - seg) * t
            canvas.drawRoundRect(RectF(start, trackY, start + seg, trackY + dp(2.5f)), dp(2f), dp(2f), pFill)
        }

        // Suggestion chips: 2 x 2.
        val chipsTop = replyTop + replyH + dp(8f)
        val chipGap = dp(8f)
        val chipW = (w - chipGap) / 2f
        val chipH = dp(32f)
        val chips = listOf(
            "Open apps" to "What apps can you open on my phone?",
            "What's on screen?" to "What is on my screen right now?",
            "Take a screenshot" to "Take a screenshot.",
            "5 min timer" to "",
        )
        for ((i, chip) in chips.withIndex()) {
            val col = i % 2
            val row = i / 2
            val l = left + col * (chipW + chipGap)
            val t = chipsTop + row * (chipH + chipGap)
            val rect = RectF(l, t, l + chipW, t + chipH)
            if (t + chipH > c.bottom - dp(4f)) continue
            pFill.color = withAlpha(Color.argb(22, 255, 255, 255), alpha)
            canvas.drawRoundRect(rect, chipH / 2f, chipH / 2f, pFill)
            pStroke.color = withAlpha(Color.argb(22, 255, 255, 255), alpha)
            pStroke.strokeWidth = dp(0.7f)
            canvas.drawRoundRect(rect, chipH / 2f, chipH / 2f, pStroke)
            pMedium.textSize = sp(11.2f)
            pMedium.color = withAlpha(Color.argb(230, 255, 255, 255), alpha)
            val label = ellipsize(chip.first, pMedium, chipW - dp(16f))
            canvas.drawText(label, rect.centerX() - pMedium.measureText(label) / 2f, rect.centerY() - (pMedium.descent() + pMedium.ascent()) / 2f, pMedium)
            if (chip.second.isNotEmpty()) {
                val prompt = chip.second
                hot.add(Hot(rect, { firePrompt(prompt) }, null))
            } else {
                hot.add(Hot(rect, { host?.onTimerAdd(5) }, null))
            }
        }
    }

    /* ------------------------------------------------------- helpers */

    private fun drawWave(canvas: Canvas, cx: Float, cy: Float, height: Float, color: Int) {
        val t = SystemClock.uptimeMillis() / 1000f
        val barW = max(dp(2f), height * 0.18f)
        val gap = barW * 0.85f
        pFill.color = color
        for (i in 0 until 4) {
            val wave = abs(kotlin.math.sin(t * 6.2f + i * 0.9f))
            val h = height * (0.28f + 0.72f * wave)
            val x = cx + (i - 1.5f) * (barW + gap)
            canvas.drawRoundRect(RectF(x - barW / 2f, cy - h / 2f, x + barW / 2f, cy + h / 2f), barW / 2f, barW / 2f, pFill)
        }
    }

    private fun drawDotPulse(canvas: Canvas, cx: Float, cy: Float, color: Int, now: Long) {
        val p = (now % 1200L) / 1200f
        pFill.color = color
        pFill.alpha = ((1f - p) * 190).toInt().coerceIn(0, 255)
        canvas.drawCircle(cx, cy, dp(2f) + dp(3.5f) * p, pFill)
        pFill.alpha = 255
        canvas.drawCircle(cx, cy, dp(2f), pFill)
    }

    private fun drawTabIcon(canvas: Canvas, index: Int, cx: Float, cy: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.4f)
        pFill.color = color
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
                canvas.drawPath(p, pStroke)
            }
            1 -> {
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
                canvas.drawPath(p, pStroke)
            }
            2 -> {
                val topX = cx
                val topY = cy - dp(4.6f)
                val leftX = cx - dp(4.8f)
                val leftY = cy + dp(4.2f)
                val rightX = cx + dp(4.8f)
                val rightY = cy + dp(4.2f)
                canvas.drawLine(topX, topY, leftX, leftY, pStroke)
                canvas.drawLine(topX, topY, rightX, rightY, pStroke)
                canvas.drawCircle(topX, topY, dp(1.9f), pFill)
                canvas.drawCircle(leftX, leftY, dp(1.9f), pFill)
                canvas.drawCircle(rightX, rightY, dp(1.9f), pFill)
            }
            else -> {
                val p = Path().apply {
                    moveTo(cx, cy - dp(5.8f))
                    lineTo(cx + dp(1.5f), cy - dp(1.5f))
                    lineTo(cx + dp(5.8f), cy)
                    lineTo(cx + dp(1.5f), cy + dp(1.5f))
                    lineTo(cx, cy + dp(5.8f))
                    lineTo(cx - dp(1.5f), cy + dp(1.5f))
                    lineTo(cx - dp(5.8f), cy)
                    lineTo(cx - dp(1.5f), cy - dp(1.5f))
                    close()
                }
                canvas.drawPath(p, pFill)
            }
        }
    }

    private fun drawTimerIcon(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        val r = size / 2f
        pStroke.color = color
        pStroke.strokeWidth = dp(1.5f)
        canvas.drawCircle(cx, cy + dp(1f), r * 0.82f, pStroke)
        canvas.drawLine(cx - r * 0.32f, cy - r * 0.72f, cx + r * 0.32f, cy - r * 0.72f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx, cy - r * 0.28f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx + r * 0.34f, cy + dp(1f) + r * 0.18f, pStroke)
    }

    private fun drawTransport(canvas: Canvas, kind: Int, cx: Float, cy: Float, size: Float, color: Int) {
        pFill.color = color
        when (kind) {
            0 -> {
                canvas.drawRect(cx - size * 0.5f, cy - size * 0.55f, cx - size * 0.32f, cy + size * 0.55f, pFill)
                val p = Path().apply {
                    moveTo(cx + size * 0.42f, cy - size * 0.58f)
                    lineTo(cx - size * 0.22f, cy)
                    lineTo(cx + size * 0.42f, cy + size * 0.58f)
                    close()
                }
                canvas.drawPath(p, pFill)
            }
            1 -> {
                val p = Path().apply {
                    moveTo(cx - size * 0.38f, cy - size * 0.55f)
                    lineTo(cx + size * 0.52f, cy)
                    lineTo(cx - size * 0.38f, cy + size * 0.55f)
                    close()
                }
                canvas.drawPath(p, pFill)
            }
            2 -> {
                val p = Path().apply {
                    moveTo(cx - size * 0.42f, cy - size * 0.58f)
                    lineTo(cx + size * 0.22f, cy)
                    lineTo(cx - size * 0.42f, cy + size * 0.58f)
                    close()
                }
                canvas.drawPath(p, pFill)
                canvas.drawRect(cx + size * 0.32f, cy - size * 0.55f, cx + size * 0.5f, cy + size * 0.55f, pFill)
            }
            else -> {
                canvas.drawRect(cx - size * 0.42f, cy - size * 0.55f, cx - size * 0.12f, cy + size * 0.55f, pFill)
                canvas.drawRect(cx + size * 0.12f, cy - size * 0.55f, cx + size * 0.42f, cy + size * 0.55f, pFill)
            }
        }
    }

    private fun drawFileIcon(canvas: Canvas, file: File, cx: Float, cy: Float, alpha: Float) {
        val ext = file.extension.lowercase()
        val pair = when (ext) {
            "pdf" -> "PDF" to Color.parseColor("#FF8A7A")
            "jpg", "jpeg", "png", "webp", "gif" -> "IMG" to Color.parseColor("#8AB4F8")
            "mp4", "mkv", "mov", "webm" -> "VID" to Color.parseColor("#B9A2FF")
            "mp3", "wav", "m4a", "ogg", "flac" -> "AUD" to Color.parseColor("#7FD18B")
            "zip", "rar", "7z", "tar", "gz" -> "ZIP" to Color.parseColor("#F5C257")
            "apk" -> "APK" to Color.parseColor("#7FD18B")
            "doc", "docx", "txt", "md" -> "DOC" to Color.parseColor("#8AB4F8")
            else -> "FILE" to Color.argb(160, 255, 255, 255)
        }
        val tint = pair.second
        pStroke.color = withAlpha(tint, alpha * 0.9f)
        pStroke.strokeWidth = dp(1.2f)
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
        canvas.drawPath(p, pStroke)
        pMedium.textSize = sp(7.5f)
        pMedium.color = withAlpha(tint, alpha)
        canvas.drawText(pair.first, cx - pMedium.measureText(pair.first) / 2f, cy + dp(9f), pMedium)
    }

    private fun drawPill(
        canvas: Canvas,
        rect: RectF,
        label: String,
        alpha: Float,
        primary: Boolean,
        textSize: Float,
    ) {
        if (primary) {
            pFill.color = withAlpha(cream, alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, pFill)
            pMedium.textSize = sp(textSize)
            pMedium.color = withAlpha(ink, alpha)
        } else {
            pFill.color = withAlpha(Color.argb(26, 255, 255, 255), alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, pFill)
            pMedium.textSize = sp(textSize)
            pMedium.color = withAlpha(Color.WHITE, alpha)
        }
        if (label.isEmpty()) return
        val baseline = rect.centerY() - (pMedium.descent() + pMedium.ascent()) / 2f
        canvas.drawText(label, rect.centerX() - pMedium.measureText(label) / 2f, baseline, pMedium)
    }

    private fun drawBitmapCover(canvas: Canvas, bmp: Bitmap, dst: RectF, radius: Float, alpha: Float) {
        canvas.save()
        val clip = Path().apply { addRoundRect(dst, radius, radius, Path.Direction.CW) }
        canvas.clipPath(clip)
        val bw = bmp.width.toFloat()
        val bh = bmp.height.toFloat()
        if (bw > 0f && bh > 0f) {
            val scale = max(dst.width() / bw, dst.height() / bh)
            val sw = dst.width() / scale
            val sh = dst.height() / scale
            val src = Rect(
                ((bw - sw) / 2f).toInt(),
                ((bh - sh) / 2f).toInt(),
                ((bw + sw) / 2f).toInt(),
                ((bh + sh) / 2f).toInt(),
            )
            pFill.alpha = (255 * alpha).toInt().coerceIn(0, 255)
            canvas.drawBitmap(bmp, src, dst, pFill)
            pFill.alpha = 255
        }
        canvas.restore()
    }

    /* ----------------------------------------------------------- text */

    private fun withAlpha(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }

    private fun formatTimer(ms: Long): String {
        val total = max(0L, (ms + 999L) / 1000L)
        val h = total / 3600L
        val m = (total % 3600L) / 60L
        val s = total % 60L
        return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun formatClock(ms: Long): String {
        val total = max(0L, ms / 1000L)
        return String.format(Locale.US, "%d:%02d", total / 60L, total % 60L)
    }

    private fun formatSize(bytes: Long): String {
        if (bytes >= 1024L * 1024L) return String.format(Locale.US, "%.1f MB", bytes / (1024f * 1024f))
        if (bytes >= 1024L) return String.format(Locale.US, "%d KB", bytes / 1024L)
        return "$bytes B"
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
        if (clean.isEmpty() || maxWidth <= 0f || maxLines <= 0) return emptyList()
        val words = clean.split(" ")
        val lines = ArrayList<String>()
        var current = StringBuilder()
        for (word in words) {
            val candidate = if (current.isEmpty()) word else "$current $word"
            if (paint.measureText(candidate) <= maxWidth) {
                current = StringBuilder(candidate)
            } else {
                if (current.isNotEmpty()) {
                    lines.add(current.toString())
                    if (lines.size >= maxLines) break
                }
                current = StringBuilder(word)
                if (paint.measureText(current.toString()) > maxWidth) {
                    var end = current.length
                    while (end > 1 && paint.measureText(current.substring(0, end) + "…") > maxWidth) end -= 1
                    current = StringBuilder(current.substring(0, end) + "…")
                }
            }
        }
        if (current.isNotEmpty() && lines.size < maxLines) lines.add(current.toString())
        if (lines.size == maxLines) {
            val last = lines[maxLines - 1]
            lines[maxLines - 1] = ellipsize("$last …", paint, maxWidth)
        }
        return lines
    }

    companion object {
        const val PAGE_COUNT = 4
    }
}
