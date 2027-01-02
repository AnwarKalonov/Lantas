package app.lantas.mobile.device

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.ClipData
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathEffect
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.text.InputType
import android.view.DragEvent
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * The Lantas notch. It mirrors the Lantas desktop notch: a pure black shape
 * that hugs the camera cutout (or hides until tapped), and opens into a single
 * one-line Lantas AI bar with an animated mascot, exactly like the desktop
 * resting bar. Swipe up for Clipboard & Shelf in one place, then widgets.
 * Long-press (or the tune icon) opens the customizer.
 *
 *  Page 0  Lantas AI bar (default when opened) + music strip only while playing
 *  Page 1  Clipboard and Shelf together: tap to open, drag files out, drag files in
 *  Page 2  Widgets: phone Clock timer, notifications, music, clock, battery, alarm
 *  Page 3  Customizer: look, size, hidden mode, position, widgets
 *
 * The window is hosted by LantasAccessibilityService as a
 * TYPE_ACCESSIBILITY_OVERLAY so it sits over the status bar and camera cutout
 * and gets taps there. Without accessibility it falls back to display-over-
 * other-apps, drawn below the status bar.
 *
 * Original Kotlin code written for Lantas. Smart Island (GPL-3.0), Boring Notch,
 * Dynamic Island, Dot Island and Material Island were feature and look
 * references only; no code was copied from them.
 */
class LantasNotchView(context: Context) : FrameLayout(context) {

    interface Host {
        fun onWindowRect(rect: Rect)
        fun onKeyboard(show: Boolean)
        fun onExpandedChanged(expanded: Boolean)
        fun onPageChanged(page: Int)
        fun onSubmitPrompt(text: String)
        fun onStopStreaming()
        fun onRequestNotificationAccess()
        fun onOpenNotification(item: NotchNotification)
        fun onDismissNotification(item: NotchNotification)
        fun onClearNotifications()
        fun onMediaPrev()
        fun onMediaPlayPause()
        fun onMediaNext()
        fun onOpenFile(file: File)
        fun onOpenApp()
        fun onRefreshClipboard()
        fun onConfigChanged(config: NotchConfig)
    }

    var host: Host? = null

    private data class Hot(val rect: RectF, val action: () -> Unit, val longAction: (() -> Unit)? = null)
    private data class ShelfHit(val rect: RectF, val file: File)
    private data class PageInfo(val panel: RectF, val band: Float, val rows: Int)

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

    private val cream = Color.parseColor("#EBE7DB")
    private val ink = Color.parseColor("#101012")
    private val red = Color.parseColor("#FF7A7A")
    private val softWhite = Color.parseColor("#F2F2F4")
    private val artPalette = intArrayOf(
        Color.parseColor("#3E4C66"),
        Color.parseColor("#5A4638"),
        Color.parseColor("#3F5A4A"),
        Color.parseColor("#55445F"),
        Color.parseColor("#5C5240"),
    )

    private fun dp(v: Float): Float = v * d
    private fun sp(v: Float): Float = v * scaled

    /* ------------------------------------------------------ display/window */

    private var screenW = 0
    private var screenH = 0
    private var cutout: Rect? = null
    private var statusBarPx = 0f
    private var systemInset = 0
    private var windowX = 0
    private var windowY = 0
    private var lastRequested: Rect? = null

    /* --------------------------------------------------------------- state */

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
    private var animating = false
    private var collapsing = false
    private var animator: ValueAnimator? = null

    private var media = NotchMedia()
    private var notifications: List<NotchNotification> = emptyList()
    private var notificationAccess = false
    private var clipboardText = ""
    private var clipboardReadable = false
    private var phoneTimer: NotchTimer? = null
    private var batteryPct = 0
    private var charging = false
    private var alarmText = ""

    private var config = NotchConfig()

    // Shelf.
    private var shelfFiles: List<File> = emptyList()
    private var shelfLoadedAt = 0L
    private val shelfHits = ArrayList<ShelfHit>()
    private val thumbCache = HashMap<String, Bitmap?>()
    private val thumbLoading = HashSet<String>()

    // Touches.
    private val hot = ArrayList<Hot>()
    private var hotEnabled = true
    private var downX = 0f
    private var downY = 0f
    private var downAt = 0L
    private var moved = false
    private var pressedHot: Hot? = null
    private var shelfPress: File? = null
    private var shelfDragStarted = false
    private var localDragStarting = false
    private var externalDragAccepted = false
    private var dragHover = false
    private var ignoreFocusLossUntil = 0L

    private var notice = ""
    private var noticeUntil = 0L

    // Placement mode.
    private var placing = false
    private var placingDrag = false
    private var placementAnchorX = 0f
    private var placementAnchorY = 0f
    private var placementExpandedBefore = false
    private var placementPageBefore = 0

    private var inputActive = false
    private val editText: EditText = NotchEditText(context)

    private val idleRunnable = Runnable {
        if ((phase == "done" || phase == "error") && !inputActive) {
            phase = "idle"
            title = ""
            detail = ""
            reply = ""
            syncWindow()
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
        editText.setHintTextColor(Color.argb(110, 255, 255, 255))
        editText.setHint("Message Lantas…")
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
        setOnDragListener(object : View.OnDragListener {
            override fun onDrag(v: View?, event: DragEvent?): Boolean {
                if (event == null) return false
                when (event.action) {
                    DragEvent.ACTION_DRAG_STARTED -> {
                        if (localDragStarting) return false
                        val clip = event.clipData
                        val has = clip != null && (0 until clip.itemCount).any { idx ->
                            val item = clip.getItemAt(idx)
                            item.uri != null || !item.text.isNullOrBlank()
                        }
                        externalDragAccepted = has
                        return has
                    }
                    DragEvent.ACTION_DRAG_ENTERED -> {
                        if (externalDragAccepted && !dragHover) {
                            dragHover = true
                            invalidate()
                        }
                        return externalDragAccepted
                    }
                    DragEvent.ACTION_DRAG_LOCATION -> return externalDragAccepted
                    DragEvent.ACTION_DRAG_EXITED -> {
                        if (dragHover) {
                            dragHover = false
                            invalidate()
                        }
                        return true
                    }
                    DragEvent.ACTION_DROP -> {
                        dragHover = false
                        externalDragAccepted = false
                        importDrop(event.clipData)
                        invalidate()
                        return true
                    }
                    DragEvent.ACTION_DRAG_ENDED -> {
                        externalDragAccepted = false
                        if (dragHover) {
                            dragHover = false
                            invalidate()
                        }
                        return true
                    }
                }
                return false
            }
        })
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

    /* ---------------------------------------------------------- host calls */

    fun setDisplay(w: Int, h: Int, newCutout: Rect?, statusBarHeight: Int) {
        screenW = w
        screenH = h
        cutout = newCutout
        statusBarPx = if (statusBarHeight > 0) statusBarHeight.toFloat() else dp(28f)
        lastRequested = null
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun setSystemInset(px: Int) {
        val clean = max(0, px)
        if (clean == systemInset) return
        systemInset = clean
        lastRequested = null
        syncWindow()
        invalidate()
    }

    fun setWindowOrigin(x: Int, y: Int) {
        if (windowX == x && windowY == y) return
        windowX = x
        windowY = y
        requestLayout()
        invalidate()
    }

    fun initialWindowRect(): Rect {
        if (screenW <= 0 || screenH <= 0) {
            val dmReal = resources.displayMetrics
            screenW = dmReal.widthPixels
            screenH = dmReal.heightPixels
        }
        return computeWindowRect()
    }

    fun requestWindowSync() {
        lastRequested = null
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun setConfig(newConfig: NotchConfig) {
        if (newConfig == config) {
            invalidate()
            return
        }
        config = newConfig
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun currentConfig(): NotchConfig = config

    fun applyState(state: String, newTitle: String, newDetail: String, prompt: String = "") {
        val s = when (state.lowercase()) {
            "thinking", "run", "working" -> "thinking"
            "done", "answer" -> "done"
            "error", "failed" -> "error"
            else -> "idle"
        }
        val now = SystemClock.uptimeMillis()
        if (s != phase) stateAt = now
        if (s == "thinking") reply = ""
        phase = s
        if (newTitle.isNotEmpty()) title = newTitle.trim()
        if (newDetail.isNotEmpty() || s == "thinking") detail = newDetail.trim()
        if (s == "done") {
            if (newDetail.isNotEmpty()) reply = newDetail.trim()
            title = if (newTitle.isNotEmpty()) newTitle.trim() else "Done"
        }
        if (s == "error") {
            title = if (newTitle.isNotEmpty()) newTitle.trim() else "Stopped"
            if (newDetail.isNotEmpty()) reply = newDetail.trim() else if (reply.isEmpty()) reply = title
        }
        if (prompt.isNotEmpty()) userPrompt = prompt.trim().take(240)
        if (s == "idle") {
            title = ""
            detail = ""
            reply = ""
        }
        handler.removeCallbacks(idleRunnable)
        if (s == "done" || s == "error") handler.postDelayed(idleRunnable, 12_000L)
        if (expanded && page != PAGE_AI && page != PAGE_CUSTOMIZE && s != "idle") {
            if (inputActive) closeKeyboard()
            page = PAGE_AI
            host?.onPageChanged(PAGE_AI)
        }
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun setLiveData(
        newMedia: NotchMedia,
        newNotifications: List<NotchNotification>,
        access: Boolean,
        clipboard: String,
        clipboardCanRead: Boolean,
        timer: NotchTimer?,
        battery: Int,
        isCharging: Boolean,
        alarm: String,
    ) {
        media = newMedia
        notifications = newNotifications
        notificationAccess = access
        clipboardText = clipboard
        clipboardReadable = clipboardCanRead
        phoneTimer = timer
        batteryPct = battery
        charging = isCharging
        alarmText = alarm
        syncWindow()
        invalidate()
    }

    fun openCustomizer() {
        if (placing) return
        closeKeyboard()
        loadShelf()
        if (!expanded) {
            expanded = true
            collapsing = false
            page = PAGE_CUSTOMIZE
            progress = 0f
            animating = true
            ignoreFocusLossUntil = SystemClock.uptimeMillis() + 400L
            host?.onExpandedChanged(true)
            syncWindow()
            requestLayout()
            animateTo(1f, 280) {
                animating = false
                invalidate()
            }
        } else {
            page = PAGE_CUSTOMIZE
            syncWindow()
            requestLayout()
        }
        host?.onRefreshClipboard()
        host?.onPageChanged(PAGE_CUSTOMIZE)
        invalidate()
    }

    fun startPlacement() {
        if (placing) return
        closeKeyboard()
        placementExpandedBefore = expanded
        placementPageBefore = page
        placing = true
        placingDrag = false
        animating = false
        collapsing = false
        expanded = false
        progress = 0f
        animator?.cancel()
        animator = null
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 400L
        host?.onExpandedChanged(false)
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun collapseFromHost() {
        if (placing) {
            finishPlacement()
        } else if (expanded) {
            collapse()
        }
    }

    fun currentPage(): Int = page

    fun isExpandedNow(): Boolean = expanded

    fun isInputActiveNow(): Boolean = inputActive

    /* ------------------------------------------------------------ geometry */

    private fun basePillRect(cfg: NotchConfig = config): RectF {
        val shoulders = when (cfg.size) {
            0 -> 34f
            2 -> 74f
            else -> 52f
        }
        val minW = when (cfg.size) {
            0 -> 108f
            2 -> 164f
            else -> 136f
        }
        val holeW = cutout?.width()?.toFloat() ?: 0f
        val w = max(holeW + dp(shoulders * 2f), dp(minW)).coerceAtMost(max(dp(80f), screenW - dp(8f)))
        val h = max(dp(26f), statusBarPx + dp(2f))
        val baseCx = cutout?.centerX()?.toFloat() ?: (screenW / 2f)
        val askedLeft = baseCx + dp(cfg.offX) - w / 2f
        val left = askedLeft.coerceIn(dp(2f), max(dp(2f), screenW - w - dp(2f)))
        val maxTop = max(systemInset.toFloat(), screenH - dp(120f))
        val top = (dp(cfg.offY) + systemInset).coerceIn(systemInset.toFloat(), maxTop)
        return RectF(left, top, left + w, top + h)
    }

    private fun hotZoneRect(): RectF {
        val p = basePillRect()
        val w = max(p.width() + dp(8f), dp(132f)).coerceAtMost(max(dp(80f), screenW.toFloat()))
        val h = max(p.height() + dp(38f), dp(56f))
        val left = (p.centerX() - w / 2f).coerceIn(0f, max(0f, screenW - w))
        val top = p.top.coerceIn(0f, max(0f, screenH - h))
        return RectF(left, top, left + w, top + h)
    }

    private fun collapsedWindowRect(): Rect {
        val p = basePillRect()
        val l = (p.left - dp(4f)).coerceIn(0f, screenW.toFloat())
        val r = (p.right + dp(4f)).coerceIn(0f, screenW.toFloat())
        val t = (p.top - dp(2f)).coerceIn(0f, screenH.toFloat())
        val b = (p.bottom + dp(34f)).coerceIn(0f, screenH.toFloat())
        return Rect(l.toInt(), t.toInt(), max(r.toInt(), l.toInt() + 1), max(b.toInt(), t.toInt() + 1))
    }

    private fun panelWidth(): Float {
        val base = when (config.size) {
            0 -> dp(344f)
            2 -> dp(412f)
            else -> dp(384f)
        }
        return min(base, max(dp(240f), screenW - dp(20f)))
    }

    private fun aiReplyText(): String {
        return when (phase) {
            "done", "error" -> reply.ifEmpty { if (phase == "error") title else "" }
            else -> ""
        }
    }

    private fun aiReplyLines(pw: Float): List<String> {
        if (inputActive) return emptyList()
        val text = aiReplyText()
        if (text.isEmpty()) return emptyList()
        pText.textSize = sp(12.5f)
        return wrap(text, pText, pw - dp(32f), 4)
    }

    private fun aiMediaShown(): Boolean = config.music && media.playing

    private fun widgetsAccessRelevant(): Boolean = config.notifications || config.timer || config.music

    private fun widgetsHasAny(): Boolean {
        if (!notificationAccess && widgetsAccessRelevant()) return true
        if (config.timer && phoneTimer != null) return true
        if (config.music && media.playing) return true
        if (config.notifications && notifications.isNotEmpty()) return true
        if (config.clock || config.battery) return true
        if (config.alarm && alarmText.isNotEmpty()) return true
        return false
    }

    private fun widgetsBodyHeight(): Float {
        var h = dp(6f)
        var any = false
        if (!notificationAccess && widgetsAccessRelevant()) {
            h += dp(44f) + dp(6f)
            any = true
        }
        if (config.timer && phoneTimer != null) {
            h += dp(52f) + dp(6f)
            any = true
        }
        if (config.music && media.playing) {
            h += dp(48f) + dp(6f)
            any = true
        }
        val nc = if (config.notifications) min(3, notifications.size) else 0
        if (nc > 0) {
            h += dp(20f) + nc * dp(34f) + dp(4f)
            any = true
        }
        if (config.clock || config.battery) {
            h += dp(54f) + dp(6f)
            any = true
        }
        if (config.alarm && alarmText.isNotEmpty()) {
            h += dp(28f)
            any = true
        }
        if (!any) h += dp(42f)
        return h + dp(6f)
    }

    private fun pageInfo(pg: Int = page): PageInfo {
        val pill = basePillRect()
        val w = panelWidth()
        val left = (pill.centerX() - w / 2f).coerceIn(dp(6f), max(dp(6f), screenW - w - dp(6f)))
        val top = pill.top
        val attached = top <= dp(1f)
        val band = if (attached) max(pill.height(), statusBarPx) + dp(2f) else dp(10f)
        val start = top + band
        var h: Float
        var rows = 3
        when (pg) {
            PAGE_AI -> {
                val rowH = dp(40f)
                val replyCount = aiReplyLines(w).size
                val replyH = replyCount * dp(17f) + if (replyCount == 0) 0f else dp(6f)
                val mediaH = if (aiMediaShown()) dp(48f) else 0f
                h = band + rowH + replyH + mediaH + dp(26f)
            }
            PAGE_CLIP -> {
                val titleH = dp(26f)
                val clipH = dp(58f)
                val gap = dp(6f)
                val headH = dp(22f)
                val footH = dp(28f)
                val rowH = dp(60f)
                val gridTop = start + dp(4f) + titleH + clipH + gap + headH
                val maxBottom = min(screenH - dp(8f), top + dp(580f))
                rows = ((maxBottom - gridTop - footH) / rowH).toInt().coerceIn(2, 3)
                h = (gridTop - top) + rows * rowH + footH
            }
            PAGE_WIDGETS -> {
                val titleH = dp(26f)
                h = band + dp(4f) + titleH + widgetsBodyHeight() + dp(28f)
            }
            else -> {
                h = band + dp(4f) + dp(356f)
            }
        }
        val maxH = max(dp(120f), screenH - top - dp(8f))
        h = h.coerceAtMost(maxH)
        return PageInfo(RectF(left, top, left + w, top + h), band, rows)
    }

    private fun expandedWindowRect(): Rect {
        val panel = pageInfo().panel
        val m = dp(10f)
        val l = (panel.left - m).coerceAtLeast(0f)
        val r = (panel.right + m).coerceAtMost(screenW.toFloat())
        val t = panel.top.coerceAtLeast(0f)
        val b = (panel.bottom + m).coerceAtMost(screenH.toFloat())
        return Rect(l.toInt(), t.toInt(), max(r.toInt(), l.toInt() + 1), max(b.toInt(), t.toInt() + 1))
    }

    private fun computeWindowRect(): Rect {
        if (screenW <= 0 || screenH <= 0) return Rect(0, 0, 1, 1)
        if (placing) return Rect(0, 0, screenW, screenH)
        if (expanded) return expandedWindowRect()
        return if (config.hidden) {
            val hz = hotZoneRect()
            Rect(hz.left.toInt(), hz.top.toInt(), max(hz.right.toInt(), hz.left.toInt() + 1), max(hz.bottom.toInt(), hz.top.toInt() + 1))
        } else {
            collapsedWindowRect()
        }
    }

    private fun syncWindow() {
        if (screenW <= 0 || screenH <= 0) return
        val r = computeWindowRect()
        if (lastRequested == r) return
        lastRequested = Rect(r)
        host?.onWindowRect(r)
    }

    /* ------------------------------------------------------- expand/collapse */

    private fun animateTo(target: Float, durationMs: Long, end: () -> Unit) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(progress, target).apply {
            duration = durationMs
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

    private fun open() {
        if (expanded || placing || animating) return
        host?.onRefreshClipboard()
        loadShelf()
        expanded = true
        collapsing = false
        page = PAGE_AI
        progress = 0f
        animating = true
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 400L
        host?.onExpandedChanged(true)
        syncWindow()
        requestLayout()
        animateTo(1f, 280) {
            animating = false
            invalidate()
        }
        host?.onPageChanged(PAGE_AI)
        invalidate()
    }

    private fun collapse() {
        if (!expanded || collapsing || placing) return
        closeKeyboard()
        collapsing = true
        animating = false
        animateTo(0f, 210) {
            collapsing = false
            expanded = false
            progress = 0f
            ignoreFocusLossUntil = SystemClock.uptimeMillis() + 300L
            host?.onExpandedChanged(false)
            syncWindow()
            requestLayout()
            invalidate()
            host?.onPageChanged(-1)
        }
    }

    private fun goPage(target: Int) {
        val clamped = target.coerceIn(0, PAGE_COUNT - 1)
        if (clamped == page) return
        if (inputActive) closeKeyboard()
        page = clamped
        if (clamped == PAGE_CLIP) {
            loadShelf()
            host?.onRefreshClipboard()
        }
        if (clamped == PAGE_CUSTOMIZE) loadShelf()
        syncWindow()
        requestLayout()
        invalidate()
        host?.onPageChanged(clamped)
    }

    /* --------------------------------------------------------- config edits */

    private fun updateConfig(newConfig: NotchConfig) {
        config = newConfig
        host?.onConfigChanged(newConfig)
        syncWindow()
        invalidate()
    }

    private fun useClipboardPrompt() {
        if (clipboardText.isBlank()) {
            host?.onRefreshClipboard()
            return
        }
        editText.setText(clipboardText.replace(Regex("\\s+"), " ").trim().take(240))
        if (page != PAGE_AI) goPage(PAGE_AI)
        openKeyboard()
    }

    /* ---------------------------------------------------------- keyboard */

    private fun openKeyboard() {
        if (inputActive) {
            focusEdit()
            return
        }
        if (!expanded || page != PAGE_AI || animating || collapsing) return
        inputActive = true
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 600L
        editText.visibility = View.VISIBLE
        syncWindow()
        requestLayout()
        host?.onKeyboard(true)
        editText.postDelayed({ if (inputActive) focusEdit() }, 80)
        editText.postDelayed({ if (inputActive) focusEdit() }, 260)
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
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 500L
        host?.onKeyboard(false)
        syncWindow()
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

    private fun aiRowRect(): RectF {
        val info = pageInfo(PAGE_AI)
        val top = info.panel.top + info.band
        return RectF(info.panel.left + dp(40f), top, info.panel.right - dp(40f), top + dp(40f))
    }

    private fun aiEditScreenRect(): RectF? {
        if (!expanded || page != PAGE_AI) return null
        val r = aiRowRect()
        return RectF(r.left, r.top + dp(4f), r.right, r.bottom - dp(4f))
    }

    /* ------------------------------------------------------- measure/layout */

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(w, h)
        val r = aiEditScreenRect()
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
        val r = aiEditScreenRect()
        if (r != null && editText.visibility == View.VISIBLE) {
            editText.layout(
                (r.left - windowX).toInt(),
                (r.top - windowY).toInt(),
                (r.right - windowX).toInt(),
                (r.bottom - windowY).toInt(),
            )
        } else {
            editText.layout(0, 0, 0, 0)
        }
    }

    /* ------------------------------------------------------------- touches */

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val x = event.x + windowX
        val y = event.y + windowY
        val now = SystemClock.uptimeMillis()
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (animating || collapsing) return true
                downX = x
                downY = y
                downAt = now
                moved = false
                pressedHot = null
                shelfPress = null
                shelfDragStarted = false
                if (placing) {
                    handlePlacementDown(x, y)
                    return true
                }
                if (!expanded) return true
                for (i in hot.indices.reversed()) {
                    if (hot[i].rect.contains(x, y)) {
                        pressedHot = hot[i]
                        break
                    }
                }
                if (page == PAGE_CLIP) {
                    for (i in shelfHits.indices.reversed()) {
                        if (shelfHits[i].rect.contains(x, y)) {
                            shelfPress = shelfHits[i].file
                            break
                        }
                    }
                }
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (placing) {
                    handlePlacementMove(x, y)
                    return true
                }
                val dx = x - downX
                val dy = y - downY
                if (abs(dx) > dp(10f) || abs(dy) > dp(10f)) moved = true
                if (!animating && !collapsing && expanded) {
                    val f = shelfPress
                    if (f != null && !shelfDragStarted && hypot(dx.toDouble(), dy.toDouble()) > dp(10f)) {
                        shelfDragStarted = true
                        pressedHot = null
                        startShelfDrag(f)
                        return true
                    }
                }
                return true
            }
            MotionEvent.ACTION_UP -> {
                if (placing) {
                    placingDrag = false
                    return true
                }
                if (animating || collapsing) return true
                val dx = x - downX
                val dy = y - downY
                val movedLocal = moved || abs(dx) > dp(12f) || abs(dy) > dp(12f)
                val held = now - downAt > 520L
                if (shelfDragStarted) {
                    shelfDragStarted = false
                    shelfPress = null
                    return true
                }
                if (!expanded) {
                    if (!movedLocal) {
                        if (held) openCustomizer() else open()
                        performClick()
                    } else if (dy > dp(26f) && abs(dy) > abs(dx) * 1.1f) {
                        open()
                        performClick()
                    }
                    return true
                }
                if (abs(dy) >= dp(42f) && abs(dy) > abs(dx) * 1.2f) {
                    if (dy < 0) {
                        when (page) {
                            PAGE_AI -> goPage(PAGE_CLIP)
                            PAGE_CLIP -> goPage(PAGE_WIDGETS)
                            PAGE_CUSTOMIZE -> goPage(PAGE_AI)
                        }
                    } else {
                        when (page) {
                            PAGE_AI -> collapse()
                            PAGE_CUSTOMIZE -> goPage(PAGE_AI)
                            else -> goPage(page - 1)
                        }
                    }
                    pressedHot = null
                    return true
                }
                if (!movedLocal) {
                    val h = pressedHot
                    if (h != null) {
                        if (held && h.longAction != null) h.longAction?.invoke() else h.action()
                        performClick()
                        pressedHot = null
                        return true
                    }
                    val panel = pageInfo().panel
                    if (!panel.contains(x, y)) {
                        if (page == PAGE_CUSTOMIZE) goPage(PAGE_AI) else if (inputActive) closeKeyboard() else collapse()
                    }
                }
                pressedHot = null
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                placingDrag = false
                shelfDragStarted = false
                pressedHot = null
                shelfPress = null
                return true
            }
            MotionEvent.ACTION_OUTSIDE -> {
                if (expanded && !animating && !collapsing && !placing) {
                    if (inputActive) closeKeyboard() else collapse()
                }
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) return
        if (placing || !expanded || animating || collapsing || inputActive) return
        if (SystemClock.uptimeMillis() < ignoreFocusLossUntil) return
        collapse()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
            if (inputActive) {
                closeKeyboard()
                return true
            }
            if (placing) {
                finishPlacement()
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

    /* ---------------------------------------------------------- placement */

    private fun placementDoneRect(): RectF {
        val cx = screenW / 2f
        val top = screenH - dp(104f)
        return RectF(cx - dp(52f), top, cx + dp(52f), top + dp(40f))
    }

    private fun handlePlacementDown(x: Float, y: Float) {
        if (placementDoneRect().contains(x, y)) {
            finishPlacement()
            return
        }
        val pill = basePillRect()
        placingDrag = true
        val hit = RectF(pill.left - dp(14f), pill.top - dp(14f), pill.right + dp(14f), pill.bottom + dp(20f))
        if (hit.contains(x, y)) {
            placementAnchorX = x - pill.left
            placementAnchorY = y - pill.top
        } else {
            placementAnchorX = pill.width() / 2f
            placementAnchorY = pill.height() / 2f
            moveNotchTo(x, y)
        }
    }

    private fun handlePlacementMove(x: Float, y: Float) {
        if (!placingDrag) return
        moveNotchTo(x, y)
    }

    private fun moveNotchTo(x: Float, y: Float) {
        val base = basePillRect(config.copy(offX = 0f, offY = 0f))
        val newLeft = x - placementAnchorX
        val newTop = y - placementAnchorY
        val minOffX = (dp(2f) - base.left) / d
        val maxOffX = (screenW - dp(2f) - base.right) / d
        val maxOffY = (screenH - systemInset - dp(130f) - base.height()) / d
        val offX = ((newLeft - base.left) / d).coerceIn(minOffX, maxOffX.coerceAtLeast(minOffX))
        val offY = ((newTop - base.top) / d).coerceIn(0f, maxOffY.coerceAtLeast(0f))
        config = config.copy(offX = offX, offY = offY)
        invalidate()
    }

    private fun finishPlacement() {
        placing = false
        placingDrag = false
        val saved = config
        host?.onConfigChanged(saved)
        expanded = placementExpandedBefore
        page = placementPageBefore
        progress = if (expanded) 1f else 0f
        animating = false
        collapsing = false
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 400L
        host?.onExpandedChanged(expanded)
        syncWindow()
        requestLayout()
        invalidate()
        host?.onPageChanged(page)
        host?.onRefreshClipboard()
    }

    /* ------------------------------------------------------------- shelf */

    private fun shelfDir(): File = File(Environment.getExternalStorageDirectory(), "Download/Lantas Shelf")

    /** Used when the public Download folder cannot be written (for example without All files access). */
    private fun fallbackShelfDir(): File = File(context.getExternalFilesDir(null) ?: context.filesDir, "Shelf")

    private fun writableShelfDir(): File {
        val pub = shelfDir()
        try {
            if (pub.isDirectory || pub.mkdirs()) {
                if (pub.isDirectory && pub.canWrite()) return pub
            }
        } catch (_: Throwable) {
        }
        val fb = fallbackShelfDir()
        try {
            fb.mkdirs()
        } catch (_: Throwable) {
        }
        return fb
    }

    private fun loadShelf() {
        val out = ArrayList<File>()
        try {
            val root = Environment.getExternalStorageDirectory()
            val dirs = listOf(
                shelfDir(),
                fallbackShelfDir(),
                File(root, "Download"),
                File(root, "Documents"),
                File(root, "Pictures/Screenshots"),
                File(root, "Pictures"),
                File(root, "DCIM/Screenshots"),
                File(root, "DCIM/Camera"),
            )
            val seen = HashSet<String>()
            for (dir in dirs) {
                val items = try {
                    dir.listFiles()
                } catch (_: Throwable) {
                    null
                } ?: continue
                for (f in items) {
                    if (!f.isFile || f.length() <= 0L || f.name.startsWith(".")) continue
                    if (seen.add(f.absolutePath)) out.add(f)
                }
            }
        } catch (_: Throwable) {
        }
        shelfFiles = out.sortedByDescending { it.lastModified() }.take(12)
    }

    private fun isImageFile(f: File): Boolean {
        return when (f.extension.lowercase()) {
            "jpg", "jpeg", "png", "webp", "gif", "bmp" -> true
            else -> false
        }
    }

    private fun thumbFor(file: File): Bitmap? {
        val key = file.absolutePath + ":" + file.lastModified()
        if (thumbCache.containsKey(key)) return thumbCache[key]
        if (thumbLoading.add(key)) {
            Thread {
                val bmp = decodeThumb(file)
                handler.post {
                    thumbCache[key] = bmp
                    if (expanded && page == PAGE_CLIP) invalidate()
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

    private fun displayNameFor(uri: Uri): String? {
        try {
            if (uri.scheme == "content") {
                context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val i = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                        if (i >= 0) {
                            val v = c.getString(i)
                            if (!v.isNullOrBlank()) return v
                        }
                    }
                }
            }
            val seg = uri.lastPathSegment
            if (!seg.isNullOrBlank()) return seg.substringAfterLast('/')
        } catch (_: Throwable) {
        }
        return null
    }

    private fun uniqueFile(dir: File, rawName: String): File {
        val clean = rawName.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim().ifEmpty { "Dropped " + System.currentTimeMillis() }.take(120)
        val f = File(dir, clean)
        if (!f.exists()) return f
        val base = clean.substringBeforeLast('.', clean)
        val ext = if (clean.contains('.')) "." + clean.substringAfterLast('.') else ""
        var i = 2
        var next = f
        while (next.exists() && i < 1000) {
            next = File(dir, "$base ($i)$ext")
            i += 1
        }
        return next
    }

    private fun importDrop(clip: ClipData?) {
        if (clip == null || clip.itemCount == 0) return
        val items = ArrayList<ClipData.Item>()
        for (i in 0 until clip.itemCount) items.add(clip.getItemAt(i))
        Thread {
            val dir = writableShelfDir()
            var saved = 0
            var failed = 0
            for (item in items) {
                val uri = item.uri
                val text = item.text?.toString()
                try {
                    if (uri != null) {
                        val name = displayNameFor(uri) ?: ("Dropped " + System.currentTimeMillis())
                        val out = uniqueFile(dir, name)
                        val input = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("no stream")
                        input.use { src -> out.outputStream().use { dst -> src.copyTo(dst) } }
                        if (out.length() <= 0L) {
                            out.delete()
                            throw IllegalStateException("empty")
                        }
                        saved += 1
                        try {
                            android.media.MediaScannerConnection.scanFile(context, arrayOf(out.absolutePath), arrayOf(mimeOf(out)), null)
                        } catch (_: Throwable) {
                        }
                    } else if (!text.isNullOrBlank()) {
                        val stamp = SimpleDateFormat("yyyy-MM-dd HH-mm", Locale.US).format(Date())
                        val out = uniqueFile(dir, "Note $stamp.txt")
                        out.writeText(text)
                        saved += 1
                    }
                } catch (_: Throwable) {
                    failed += 1
                }
            }
            handler.post {
                if (saved > 0) {
                    loadShelf()
                    notice = if (failed > 0) "Saved $saved to Shelf · $failed failed" else "Saved to Shelf"
                    noticeUntil = SystemClock.uptimeMillis() + 2800L
                    if (expanded && page == PAGE_AI) {
                        // keep the AI bar; the footer and Shelf show the new items
                    }
                }
                if (failed > 0) {
                    toast(if (saved > 0) "Some files could not be read." else "Could not read that file. The app may not allow drops.")
                }
                invalidate()
            }
        }.start()
    }

    private fun mimeOf(file: File): String {
        val ext = file.extension.lowercase()
        return when (ext) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "bmp" -> "image/bmp"
            "pdf" -> "application/pdf"
            "txt", "md", "log", "json", "csv" -> "text/plain"
            "mp4" -> "video/mp4"
            "mkv" -> "video/x-matroska"
            "webm" -> "video/webm"
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "wav" -> "audio/wav"
            "ogg" -> "audio/ogg"
            "zip" -> "application/zip"
            "apk" -> "application/vnd.android.package-archive"
            "doc" -> "application/msword"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "xls" -> "application/vnd.ms-excel"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "ppt" -> "application/vnd.ms-powerpoint"
            "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            else -> "*/*"
        }
    }

    private inner class ShelfShadow(private val file: File, private val thumb: Bitmap?) : View.DragShadowBuilder() {
        private val side = max(1, dp(88f).toInt())

        override fun onProvideShadowMetrics(outShadowSize: android.graphics.Point, outShadowTouchPoint: android.graphics.Point) {
            outShadowSize.set(side, side)
            outShadowTouchPoint.set(side / 2, side / 2)
        }

        override fun onDrawShadow(canvas: Canvas) {
            val w = side.toFloat()
            val r = RectF(0f, 0f, w, w)
            pFill.color = Color.argb(246, 28, 28, 32)
            canvas.drawRoundRect(r, dp(18f), dp(18f), pFill)
            pStroke.color = Color.argb(70, 235, 231, 219)
            pStroke.strokeWidth = dp(1f)
            canvas.drawRoundRect(r, dp(18f), dp(18f), pStroke)
            val pad = dp(10f)
            val art = RectF(pad, pad, w - pad, w - dp(26f))
            if (thumb != null) {
                drawBitmapCover(canvas, thumb, art, dp(12f), 1f)
            } else if (isImageFile(file)) {
                pFill.color = Color.argb(40, 255, 255, 255)
                canvas.drawRoundRect(art, dp(12f), dp(12f), pFill)
                drawFileIcon(canvas, file, art.centerX(), art.centerY(), 1f, dp(30f))
            } else {
                pFill.color = Color.argb(36, 255, 255, 255)
                canvas.drawRoundRect(art, dp(12f), dp(12f), pFill)
                drawFileIcon(canvas, file, art.centerX(), art.centerY(), 1f, dp(30f))
            }
            pText.textSize = sp(9.5f)
            pText.color = Color.WHITE
            canvas.drawText(ellipsize(file.name, pText, w - dp(18f)), dp(10f), w - dp(10f), pText)
        }
    }

    private fun startShelfDrag(file: File) {
        val uri = try {
            FileProvider.getUriForFile(context, context.packageName + ".files", file)
        } catch (_: Throwable) {
            null
        }
        if (uri == null) {
            toast("Could not prepare this file to drag.")
            return
        }
        val clip = ClipData.newUri(context.contentResolver, file.name, uri)
        val shadow = ShelfShadow(file, thumbCache[file.absolutePath + ":" + file.lastModified()])
        val ok = try {
            localDragStarting = true
            val started = startDragAndDrop(clip, shadow, null, View.DRAG_FLAG_GLOBAL or View.DRAG_FLAG_GLOBAL_URI_READ)
            handler.post { localDragStarting = false }
            started
        } catch (_: Throwable) {
            localDragStarting = false
            false
        }
        if (!ok) toast("Could not start the drag.")
        invalidate()
    }

    private fun toast(text: String) {
        handler.post {
            try {
                android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
            }
        }
    }

    /* ----------------------------------------------------------- drawing */

    override fun dispatchDraw(canvas: Canvas) {
        hot.clear()
        shelfHits.clear()
        hotEnabled = placing || (!animating && !collapsing)
        val save = canvas.save()
        canvas.translate(-windowX.toFloat(), -windowY.toFloat())
        if (placing) {
            drawPlacement(canvas)
        } else if (expanded || collapsing) {
            drawOpen(canvas)
        } else {
            drawCollapsed(canvas)
        }
        canvas.restore()
        super.dispatchDraw(canvas)
        scheduleNextFrame()
    }

    private fun scheduleNextFrame() {
        val now = SystemClock.uptimeMillis()
        when {
            animating || collapsing -> postInvalidateOnAnimation()
            placing -> {}
            dragHover -> postInvalidateOnAnimation()
            phase == "thinking" && (expanded || !config.hidden) -> postInvalidateOnAnimation()
            !config.hidden && !expanded && (media.playing || phoneTimer != null) -> postInvalidateDelayed(220)
            expanded && page == PAGE_AI && media.playing && config.music -> postInvalidateDelayed(250)
            expanded && page == PAGE_WIDGETS && phoneTimer != null -> postInvalidateDelayed(250)
            now < noticeUntil -> postInvalidateDelayed(120)
            phase == "done" && now - stateAt < 1500L && (expanded || !config.hidden) -> postInvalidateOnAnimation()
            else -> {}
        }
    }

    private fun addHot(rect: RectF, longAction: (() -> Unit)? = null, action: () -> Unit) {
        if (hotEnabled) hot.add(Hot(rect, action, longAction))
    }

    private fun alphaColor(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }

    private fun withAlpha(color: Int, alpha: Float): Int = alphaColor(color, alpha)

    private fun baseline(cy: Float, paint: Paint): Float = cy - (paint.descent() + paint.ascent()) / 2f

    private fun styleFillColor(): Int = when (config.style) {
        1 -> Color.parseColor("#141416")
        2 -> Color.parseColor("#F016161A")
        else -> Color.BLACK
    }

    private fun styleStroke(): Pair<Int, Float>? = when (config.style) {
        0 -> Color.argb(16, 255, 255, 255) to 0.6f
        1 -> Color.argb(40, 255, 255, 255) to 0.7f
        2 -> Color.argb(78, 255, 255, 255) to 0.9f
        3 -> Color.argb(185, 255, 255, 255) to 1.2f
        4 -> Color.argb(110, 235, 231, 219) to 1.0f
        else -> null
    }

    private fun shapePath(rect: RectF, attached: Boolean, bottomR: Float, topR: Float = bottomR): Path {
        val maxR = min(rect.width(), rect.height()) / 2f
        val br = bottomR.coerceIn(0f, maxR)
        val tr = if (attached) 0f else topR.coerceIn(0f, maxR)
        val radii = floatArrayOf(tr, tr, tr, tr, br, br, br, br)
        return Path().apply { addRoundRect(rect, radii, Path.Direction.CW) }
    }

    private fun drawPanelShape(canvas: Canvas, rect: RectF, attached: Boolean, alpha: Float, radius: Float) {
        val path = shapePath(rect, attached, radius)
        if (!attached && alpha > 0.05f) {
            pFill.color = Color.argb((28 * alpha).toInt(), 0, 0, 0)
            canvas.drawRoundRect(RectF(rect.left + dp(2f), rect.top + dp(8f), rect.right - dp(2f), rect.bottom + dp(9f)), radius, radius, pFill)
            pFill.color = Color.argb((42 * alpha).toInt(), 0, 0, 0)
            canvas.drawRoundRect(RectF(rect.left + dp(1f), rect.top + dp(4f), rect.right - dp(1f), rect.bottom + dp(5f)), radius, radius, pFill)
        }
        pFill.color = alphaColor(styleFillColor(), alpha)
        canvas.drawPath(path, pFill)
        styleStroke()?.let { (color, width) ->
            pStroke.color = alphaColor(color, alpha)
            pStroke.strokeWidth = dp(width)
            canvas.drawPath(path, pStroke)
        }
    }

    private fun drawCollapsedShape(canvas: Canvas, pill: RectF, alpha: Float = 1f) {
        val attached = pill.top <= dp(1f)
        val radius = if (attached) min(dp(15f), pill.height() * 0.48f) else pill.height() * 0.5f
        if (!attached) {
            pFill.color = Color.argb((34 * alpha).toInt(), 0, 0, 0)
            canvas.drawRoundRect(RectF(pill.left, pill.top + dp(3f), pill.right, pill.bottom + dp(5f)), radius, radius, pFill)
        }
        val path = shapePath(pill, attached, radius, radius)
        pFill.color = alphaColor(styleFillColor(), alpha)
        canvas.drawPath(path, pFill)
        styleStroke()?.let { (color, width) ->
            pStroke.color = alphaColor(color, alpha)
            pStroke.strokeWidth = dp(width)
            canvas.drawPath(path, pStroke)
        }
    }

    private fun drawCollapsed(canvas: Canvas) {
        val pill = basePillRect()
        if (config.hidden && !dragHover) {
            hotEnabled = false
            return
        }
        val showShape = !config.hidden || dragHover
        if (showShape) drawCollapsedShape(canvas, pill)
        if (!dragHover) {
            val holeW = cutout?.width()?.toFloat() ?: 0f
            val inner = if (holeW > 0f) holeW else dp(54f)
            val side = max(dp(20f), (pill.width() - inner) / 2f)
            val leftCx = pill.left + side / 2f
            val rightCx = pill.right - side / 2f
            val cy = pill.centerY()
            if (config.music && media.playing) {
                val art = RectF(leftCx - dp(9f), cy - dp(9f), leftCx + dp(9f), cy + dp(9f))
                val bmp = media.art
                if (bmp != null) drawBitmapCover(canvas, bmp, art, dp(5f), 1f) else drawDefaultArt(canvas, art, dp(5f), 1f)
            }
            val timer = phoneTimer
            if (config.timer && timer != null) {
                pMedium.textSize = sp(10.5f)
                pMedium.color = Color.argb(235, 255, 255, 255)
                val text = ellipsize(timerText(timer, System.currentTimeMillis()), pMedium, side - dp(2f))
                canvas.drawText(text, rightCx - pMedium.measureText(text) / 2f, baseline(cy, pMedium), pMedium)
            } else if (phase == "thinking") {
                drawWave(canvas, rightCx, cy, dp(10f), withAlpha(cream, 0.92f))
            } else if (phase == "done" && SystemClock.uptimeMillis() - stateAt < 4000L) {
                drawDotPulse(canvas, rightCx, cy, cream, SystemClock.uptimeMillis())
            } else if (phase == "error" && SystemClock.uptimeMillis() - stateAt < 4000L) {
                drawDotPulse(canvas, rightCx, cy, red, SystemClock.uptimeMillis())
            }
        }
        if (dragHover) drawDropHint(canvas, pill)
    }

    private fun drawDropHint(canvas: Canvas, pill: RectF) {
        val w = dp(178f)
        val h = dp(26f)
        val left = (pill.centerX() - w / 2f).coerceIn(dp(4f), max(dp(4f), screenW - w - dp(4f)))
        val top = pill.bottom + dp(7f)
        val r = RectF(left, top, left + w, top + h)
        pFill.color = Color.argb(232, 26, 26, 30)
        canvas.drawRoundRect(r, h / 2f, h / 2f, pFill)
        pStroke.color = withAlpha(cream, 0.75f)
        pStroke.strokeWidth = dp(1f)
        canvas.drawRoundRect(r, h / 2f, h / 2f, pStroke)
        drawDropIcon(canvas, r.left + dp(15f), r.centerY(), dp(10f), withAlpha(cream, 0.95f))
        pMedium.textSize = sp(10f)
        pMedium.color = Color.WHITE
        canvas.drawText("Drop to save to Shelf", r.left + dp(27f), baseline(r.centerY(), pMedium), pMedium)
    }

    private fun drawOpen(canvas: Canvas) {
        val info = pageInfo()
        val panel = info.panel
        val pill = basePillRect()
        val p = progress.coerceIn(0f, 1f)
        val anim = p < 0.999f
        hotEnabled = !anim && !collapsing
        val rect: RectF
        val alpha: Float
        if (!anim) {
            rect = RectF(panel)
            alpha = 1f
        } else {
            val t = p * p * (3f - 2f * p)
            rect = RectF(
                lerp(pill.left, panel.left, t),
                lerp(pill.top, panel.top, t),
                lerp(pill.right, panel.right, t),
                lerp(pill.bottom, panel.bottom, t),
            )
            alpha = ((t - 0.25f) / 0.75f).coerceIn(0f, 1f)
        }
        val attachedNow = rect.top <= dp(1f)
        drawPanelShape(canvas, rect, attachedNow, alpha, dp(27f))
        canvas.save()
        val clip = shapePath(rect, attachedNow, dp(27f))
        canvas.clipPath(clip)
        if (alpha > 0.01f) {
            when (page) {
                PAGE_AI -> drawAiPage(canvas, info, alpha, anim)
                PAGE_CLIP -> drawClipShelfPage(canvas, info, alpha)
                PAGE_WIDGETS -> drawWidgetsPage(canvas, info, alpha)
                else -> drawCustomizePage(canvas, info, alpha)
            }
        }
        canvas.restore()
    }

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    /* ---------------------------------------------------------- AI page */

    private fun drawAiPage(canvas: Canvas, info: PageInfo, alpha: Float, anim: Boolean) {
        val panel = info.panel
        val pw = panel.width()
        val rowTop = panel.top + info.band
        val rowH = dp(40f)
        val rowCy = rowTop + rowH / 2f
        val nearEdge = panel.right - dp(22f)
        val textLeft = panel.left + dp(40f)
        val textRight = panel.right - dp(46f)
        val now = SystemClock.uptimeMillis()

        val mood = when (phase) {
            "thinking" -> "thinking"
            "done" -> "done"
            "error" -> "error"
            else -> "idle"
        }
        LantasNotchMascot.draw(canvas, panel.left + dp(20f), rowCy, dp(23f), mood, now, now - stateAt, pFill)

        if (!inputActive) {
            val isPlaceholder = phase != "thinking" && phase != "done" && phase != "error"
            val line = when {
                phase == "thinking" -> title.ifEmpty { "Thinking…" }
                phase == "error" -> title.ifEmpty { "Stopped" }
                phase == "done" -> "Done"
                else -> "Ask Lantas…"
            }
            if (isPlaceholder) {
                pText.textSize = sp(13f)
                pText.color = withAlpha(Color.WHITE, 0.38f * alpha)
                canvas.drawText(ellipsize(line, pText, textRight - textLeft), textLeft, baseline(rowCy, pText), pText)
            } else {
                pMedium.textSize = sp(13f)
                pMedium.color = if (phase == "error") withAlpha(red, 0.95f * alpha) else withAlpha(Color.WHITE, 0.9f * alpha)
                canvas.drawText(ellipsize(line, pMedium, textRight - textLeft), textLeft, baseline(rowCy, pMedium), pMedium)
            }
            if (!anim) {
                addHot(RectF(textLeft, rowTop, textRight, rowTop + rowH)) { openKeyboard() }
            }
        }

        // Right control: stop while working, send arrow otherwise.
        if (phase == "thinking") {
            val r = dp(15f)
            pFill.color = withAlpha(Color.WHITE, 0.16f * alpha)
            canvas.drawCircle(nearEdge, rowCy, r, pFill)
            drawStopIcon(canvas, nearEdge, rowCy, dp(8f), withAlpha(Color.WHITE, 0.95f * alpha))
            if (!anim) {
                addHot(RectF(nearEdge - dp(18f), rowCy - dp(18f), nearEdge + dp(18f), rowCy + dp(18f))) { host?.onStopStreaming() }
                addHot(RectF(panel.left + dp(4f), rowTop, panel.left + dp(38f), rowTop + rowH)) { collapse() }
            }
        } else {
            val r = dp(15f)
            pFill.color = withAlpha(Color.WHITE, 0.14f * alpha)
            canvas.drawCircle(nearEdge, rowCy, r, pFill)
            drawSendIcon(canvas, nearEdge, rowCy, dp(9f), withAlpha(Color.WHITE, 0.95f * alpha))
            if (!anim) {
                addHot(RectF(nearEdge - dp(18f), rowCy - dp(18f), nearEdge + dp(18f), rowCy + dp(18f))) {
                    if (inputActive) submitInput() else openKeyboard()
                }
                addHot(RectF(panel.left + dp(4f), rowTop, panel.left + dp(38f), rowTop + rowH)) { collapse() }
            }
        }

        // Reply lines under the bar.
        val lines = aiReplyLines(pw)
        var y = rowTop + rowH
        if (lines.isNotEmpty()) {
            pText.textSize = sp(12.5f)
            pText.color = withAlpha(Color.WHITE, 0.82f * alpha)
            for (line in lines) {
                canvas.drawText(line, panel.left + dp(16f), y + dp(13f), pText)
                y += dp(17f)
            }
            y += dp(4f)
            val openRect = RectF(panel.left, rowTop + rowH, panel.right, y)
            if (!anim) addHot(openRect) { host?.onOpenApp() }
        }

        // Music strip only while music is playing.
        if (aiMediaShown()) {
            val stripTop = rowTop + rowH + lines.size * dp(17f) + if (lines.isEmpty()) 0f else dp(6f)
            pStroke.color = withAlpha(Color.WHITE, 0.08f * alpha)
            pStroke.strokeWidth = dp(0.7f)
            canvas.drawLine(panel.left + dp(14f), stripTop, panel.right - dp(14f), stripTop, pStroke)
            val r = RectF(panel.left + dp(14f), stripTop + dp(2f), panel.right - dp(14f), stripTop + dp(42f))
            drawMusicContent(canvas, r, alpha, interactive = !anim)
        }

        drawFooter(canvas, info, alpha, !anim)
    }

    /* ------------------------------------------------- clipboard & shelf */

    private fun drawClipShelfPage(canvas: Canvas, info: PageInfo, alpha: Float) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val start = panel.top + info.band + dp(4f)

        // Title row.
        var y = start
        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
        canvas.drawText("Clipboard & Shelf", left, baseline(y + dp(13f), pMedium), pMedium)
        drawTuneIcon(canvas, right - dp(10f), y + dp(13f), dp(9f), withAlpha(Color.WHITE, 0.55f * alpha))
        addHot(RectF(right - dp(26f), y, right + dp(4f), y + dp(26f))) { openCustomizer() }
        y += dp(26f)

        // Clipboard card.
        val clip = RectF(left, y, right, y + dp(58f))
        drawCard(canvas, clip, alpha, dp(14f))
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Clipboard", clip.left + dp(12f), clip.top + dp(16f), pText)
        if (clipboardText.isNotBlank()) {
            pText.textSize = sp(12f)
            pText.color = withAlpha(Color.WHITE, 0.9f * alpha)
            val lines = wrap(clipboardText, pText, clip.width() - dp(24f), 2)
            var ly = clip.top + dp(29f)
            for (line in lines) {
                canvas.drawText(line, clip.left + dp(12f), ly + dp(4f), pText)
                ly += dp(15f)
            }
            addHot(clip) { useClipboardPrompt() }
        } else {
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
            val msg = if (clipboardReadable) "Clipboard is empty." else "Nothing readable. Android hides the clipboard from background apps; copy text again with Lantas open."
            val lines = wrap(msg, pText, clip.width() - dp(24f), 2)
            var ly = clip.top + dp(29f)
            for (line in lines) {
                canvas.drawText(line, clip.left + dp(12f), ly + dp(4f), pText)
                ly += dp(14f)
            }
            addHot(clip) { host?.onRefreshClipboard() }
        }
        y = clip.bottom + dp(6f)

        // Shelf header.
        val shown = shelfFiles.take(info.rows * 4)
        pMedium.textSize = sp(11f)
        pMedium.color = withAlpha(Color.WHITE, 0.82f * alpha)
        canvas.drawText("Shelf", left, baseline(y + dp(11f), pMedium), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
        val headRight = if (shown.isEmpty()) "Drag files in or out" else "${shelfFiles.size} items · drag in or out"
        canvas.drawText(headRight, right - pText.measureText(headRight), baseline(y + dp(11f), pText), pText)
        y += dp(22f)

        // Grid.
        val cols = 4
        val gap = dp(6f)
        val cellW = (right - left - gap * 3) / cols
        val rowH = dp(60f)
        val thumbSize = min(dp(44f), cellW - dp(8f))
        if (shown.isEmpty()) {
            pText.textSize = sp(11f)
            pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
            val msg = "Nothing here yet. Drag a photo or file onto the notch to save it to the Shelf."
            val lines = wrap(msg, pText, panel.width() - dp(64f), 2)
            var ty = y + dp(26f)
            for (line in lines) {
                canvas.drawText(line, panel.centerX() - pText.measureText(line) / 2f, ty, pText)
                ty += dp(15f)
            }
        } else {
            for ((i, file) in shown.withIndex()) {
                val col = i % cols
                val row = i / cols
                val cellLeft = left + col * (cellW + gap)
                val cellTop = y + row * rowH
                val cell = RectF(cellLeft, cellTop, cellLeft + cellW, cellTop + rowH - dp(4f))
                drawCard(canvas, cell, alpha, dp(12f))
                val thumb = RectF(cellLeft + (cellW - thumbSize) / 2f, cellTop + dp(3f), cellLeft + (cellW + thumbSize) / 2f, cellTop + dp(3f) + thumbSize)
                if (isImageFile(file)) {
                    val bmp = thumbFor(file)
                    if (bmp != null) {
                        drawBitmapCover(canvas, bmp, thumb, dp(9f), alpha)
                    } else {
                        pFill.color = withAlpha(Color.WHITE, 0.08f * alpha)
                        canvas.drawRoundRect(thumb, dp(9f), dp(9f), pFill)
                        drawImageGlyph(canvas, thumb.centerX(), thumb.centerY(), dp(14f), withAlpha(Color.WHITE, 0.4f * alpha))
                    }
                } else {
                    pFill.color = withAlpha(Color.WHITE, 0.05f * alpha)
                    canvas.drawRoundRect(thumb, dp(9f), dp(9f), pFill)
                    drawFileIcon(canvas, file, thumb.centerX(), thumb.centerY(), alpha, dp(24f))
                }
                pText.textSize = sp(9f)
                pText.color = withAlpha(Color.WHITE, 0.72f * alpha)
                val name = ellipsize(file.name, pText, cellW - dp(6f))
                canvas.drawText(name, cellLeft + (cellW - pText.measureText(name)) / 2f, cellTop + dp(51f), pText)
                shelfHits.add(ShelfHit(RectF(cellLeft, cellTop, cellLeft + cellW, cellTop + rowH - dp(2f)), file))
                addHot(RectF(cellLeft, cellTop, cellLeft + cellW, cellTop + rowH - dp(2f))) { host?.onOpenFile(file) }
            }
        }

        drawFooter(canvas, info, alpha, true)
    }

    /* ---------------------------------------------------------- widgets */

    private fun drawWidgetsPage(canvas: Canvas, info: PageInfo, alpha: Float) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val start = panel.top + info.band + dp(4f)

        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
        canvas.drawText("Widgets", left, baseline(start + dp(13f), pMedium), pMedium)
        drawTuneIcon(canvas, right - dp(10f), start + dp(13f), dp(9f), withAlpha(Color.WHITE, 0.55f * alpha))
        addHot(RectF(right - dp(26f), start, right + dp(4f), start + dp(26f))) { openCustomizer() }
        var y = start + dp(26f)

        if (!notificationAccess && widgetsAccessRelevant()) {
            val card = RectF(left, y, right, y + dp(44f))
            drawCard(canvas, card, alpha, dp(14f))
            pMedium.textSize = sp(10.5f)
            pMedium.color = withAlpha(Color.WHITE, 0.88f * alpha)
            pText.textSize = sp(9.5f)
            pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
            val line1 = ellipsize("Show notifications, music info and Clock timers", pMedium, card.width() - dp(76f))
            canvas.drawText(line1, card.left + dp(12f), card.top + dp(18f), pMedium)
            canvas.drawText("Allow notification access", card.left + dp(12f), card.top + dp(33f), pText)
            val btn = RectF(card.right - dp(62f), card.top + dp(11f), card.right - dp(8f), card.top + dp(33f))
            drawPill(canvas, btn, "Allow", alpha, true, 10f)
            addHot(card) { host?.onRequestNotificationAccess() }
            y += dp(44f) + dp(6f)
        }

        val timer = phoneTimer
        if (config.timer && timer != null) {
            val card = RectF(left, y, right, y + dp(52f))
            drawCard(canvas, card, alpha, dp(14f))
            val cy = card.centerY()
            val icon = timer.icon
            if (icon != null) {
                try {
                    icon.setBounds((card.left + dp(12f)).toInt(), (cy - dp(11f)).toInt(), (card.left + dp(34f)).toInt(), (cy + dp(11f)).toInt())
                    icon.alpha = (255 * alpha).toInt().coerceIn(0, 255)
                    icon.draw(canvas)
                } catch (_: Throwable) {
                }
            } else {
                drawTimerGlyph(canvas, card.left + dp(23f), cy, dp(11f), withAlpha(cream, alpha))
            }
            pMedium.textSize = sp(11.5f)
            pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
            val name = timer.title.ifEmpty { if (timer.stopwatch) "Stopwatch" else "Timer" }
            canvas.drawText(ellipsize(name, pMedium, card.width() - dp(150f)), card.left + dp(44f), cy - dp(2f), pMedium)
            pText.textSize = sp(9.5f)
            pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
            val sub = (if (timer.appLabel.isNotEmpty()) "from ${timer.appLabel}" else "Clock app") + (if (!timer.running) " · paused" else "")
            canvas.drawText(ellipsize(sub, pText, card.width() - dp(150f)), card.left + dp(44f), cy + dp(11f), pText)
            pMedium.textSize = sp(17f)
            pMedium.color = withAlpha(cream, alpha)
            val time = timerText(timer, System.currentTimeMillis())
            canvas.drawText(time, card.right - dp(14f) - pMedium.measureText(time), baseline(cy, pMedium), pMedium)
            addHot(card) {
                try {
                    timer.pendingIntent?.send()
                    collapse()
                } catch (_: Throwable) {
                    toast("Open the Clock app to see this timer.")
                }
            }
            y += dp(52f) + dp(6f)
        }

        if (config.music && media.playing) {
            val card = RectF(left, y, right, y + dp(48f))
            drawCard(canvas, card, alpha, dp(14f))
            drawMusicContent(canvas, RectF(card.left + dp(10f), card.top + dp(2f), card.right - dp(10f), card.bottom - dp(4f)), alpha, true)
            y += dp(48f) + dp(6f)
        }

        val nc = if (config.notifications) min(3, notifications.size) else 0
        if (nc > 0) {
            pMedium.textSize = sp(11f)
            pMedium.color = withAlpha(Color.WHITE, 0.82f * alpha)
            canvas.drawText("Notifications", left, baseline(y + dp(11f), pMedium), pMedium)
            pText.textSize = sp(10f)
            pText.color = withAlpha(Color.WHITE, 0.6f * alpha)
            val clear = "Clear"
            val clearRect = RectF(right - dp(42f), y, right, y + dp(20f))
            canvas.drawText(clear, right - pText.measureText(clear), baseline(y + dp(11f), pText), pText)
            addHot(clearRect) { host?.onClearNotifications() }
            y += dp(20f)
            for (item in notifications.take(3)) {
                val row = RectF(left, y, right, y + dp(32f))
                val cy = row.centerY()
                val icon = item.icon
                if (icon != null) {
                    try {
                        icon.setBounds((row.left + dp(1f)).toInt(), (cy - dp(11f)).toInt(), (row.left + dp(23f)).toInt(), (cy + dp(11f)).toInt())
                        icon.alpha = (255 * alpha).toInt().coerceIn(0, 255)
                        icon.draw(canvas)
                    } catch (_: Throwable) {
                    }
                } else {
                    drawLetterTile(canvas, row.left + dp(12f), cy, dp(11f), item.appLabel.ifEmpty { item.title }.take(1).uppercase(Locale.US), alpha)
                }
                val textLeft = row.left + dp(32f)
                val textRight = row.right - dp(30f)
                pMedium.textSize = sp(11f)
                pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
                canvas.drawText(ellipsize(item.title, pMedium, textRight - textLeft), textLeft, cy - dp(1.5f), pMedium)
                pText.textSize = sp(9.5f)
                pText.color = withAlpha(Color.WHITE, 0.48f * alpha)
                canvas.drawText(ellipsize(item.text.ifEmpty { item.appLabel }, pText, textRight - textLeft), textLeft, cy + dp(10.5f), pText)
                val xCx = row.right - dp(11f)
                pText.textSize = sp(15f)
                pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
                canvas.drawText("×", xCx - pText.measureText("×") / 2f, baseline(cy, pText), pText)
                addHot(RectF(xCx - dp(14f), cy - dp(14f), xCx + dp(14f), cy + dp(14f))) { host?.onDismissNotification(item) }
                addHot(RectF(row.left, row.top, row.right - dp(28f), row.bottom)) { host?.onOpenNotification(item) }
                y += dp(34f)
            }
            y += dp(4f)
        }

        val showClock = config.clock
        val showBattery = config.battery
        if (showClock || showBattery) {
            val gap = dp(8f)
            val cardH = dp(54f)
            if (showClock && showBattery) {
                val half = (right - left - gap) / 2f
                drawClockCard(canvas, RectF(left, y, left + half, y + cardH), alpha)
                drawBatteryCard(canvas, RectF(left + half + gap, y, right, y + cardH), alpha)
            } else if (showClock) {
                drawClockCard(canvas, RectF(left, y, right, y + cardH), alpha)
            } else {
                drawBatteryCard(canvas, RectF(left, y, right, y + cardH), alpha)
            }
            y += cardH + dp(6f)
        }

        if (config.alarm && alarmText.isNotEmpty()) {
            val card = RectF(left, y, right, y + dp(28f))
            drawCard(canvas, card, alpha, dp(12f))
            drawAlarmGlyph(canvas, card.left + dp(15f), card.centerY(), dp(8f), withAlpha(Color.WHITE, 0.6f * alpha))
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.WHITE, 0.72f * alpha)
            canvas.drawText("Next alarm · $alarmText", card.left + dp(29f), baseline(card.centerY(), pText), pText)
            y += dp(28f)
        }

        if (!widgetsHasAny()) {
            pText.textSize = sp(11f)
            pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
            val msg = if (!config.music && !config.notifications && !config.timer && !config.clock && !config.battery && !config.alarm) {
                "All widgets are off. Turn them on in Customize."
            } else {
                "Nothing active right now. Play music, start a timer or get a notification."
            }
            val lines = wrap(msg, pText, panel.width() - dp(64f), 2)
            var ty = y + dp(20f)
            for (line in lines) {
                canvas.drawText(line, panel.centerX() - pText.measureText(line) / 2f, ty, pText)
                ty += dp(15f)
            }
        }

        drawFooter(canvas, info, alpha, true)
    }

    private fun drawClockCard(canvas: Canvas, r: RectF, alpha: Float) {
        drawCard(canvas, r, alpha, dp(14f))
        val now = Date()
        pMedium.textSize = sp(18f)
        pMedium.color = withAlpha(Color.WHITE, 0.94f * alpha)
        canvas.drawText(SimpleDateFormat("HH:mm", Locale.getDefault()).format(now), r.left + dp(12f), r.top + dp(26f), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.48f * alpha)
        canvas.drawText(ellipsize(SimpleDateFormat("EEE, MMM d", Locale.getDefault()).format(now), pText, r.width() - dp(24f)), r.left + dp(12f), r.top + dp(42f), pText)
    }

    private fun drawBatteryCard(canvas: Canvas, r: RectF, alpha: Float) {
        drawCard(canvas, r, alpha, dp(14f))
        val pct = "$batteryPct%"
        pMedium.textSize = sp(18f)
        pMedium.color = if (charging) withAlpha(Color.parseColor("#8EF0A6"), alpha) else withAlpha(Color.WHITE, 0.94f * alpha)
        canvas.drawText(pct, r.left + dp(12f), r.top + dp(26f), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.48f * alpha)
        canvas.drawText(if (charging) "Charging" else "On battery", r.left + dp(12f), r.top + dp(42f), pText)
        // Small battery shell on the right.
        val shell = RectF(r.right - dp(38f), r.top + dp(14f), r.right - dp(12f), r.top + dp(27f))
        val okGreen = Color.parseColor("#8EF0A6")
        pStroke.color = withAlpha(if (charging) okGreen else Color.WHITE, alpha * 0.7f)
        pStroke.strokeWidth = dp(1.2f)
        canvas.drawRoundRect(shell, dp(3f), dp(3f), pStroke)
        pFill.color = withAlpha(if (charging) okGreen else Color.WHITE, alpha * 0.7f)
        canvas.drawRoundRect(RectF(shell.right, shell.centerY() - dp(2f), shell.right + dp(2f), shell.centerY() + dp(2f)), dp(1f), dp(1f), pFill)
        val fillW = max(0f, (shell.width() - dp(4f)) * (batteryPct.coerceIn(0, 100) / 100f))
        pFill.color = withAlpha(if (charging) okGreen else cream, alpha * 0.85f)
        canvas.drawRoundRect(RectF(shell.left + dp(2f), shell.top + dp(2f), shell.left + dp(2f) + fillW, shell.bottom - dp(2f)), dp(1.5f), dp(1.5f), pFill)
    }

    /* -------------------------------------------------------- customizer */

    private fun drawCustomizePage(canvas: Canvas, info: PageInfo, alpha: Float) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val contentW = right - left
        val start = panel.top + info.band + dp(4f)

        // Title + Done.
        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
        canvas.drawText("Customize", left, baseline(start + dp(13f), pMedium), pMedium)
        val done = RectF(right - dp(52f), start + dp(1f), right, start + dp(25f))
        drawPill(canvas, done, "Done", alpha, true, 10.5f)
        addHot(done) { goPage(PAGE_AI) }
        var y = start + dp(26f)

        // Look row.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Look", left, y + dp(10f), pText)
        y += dp(14f)
        val styleNames = listOf("Black", "Graphite", "Frosted", "Outline", "Lantas")
        val styleSwatches = intArrayOf(Color.BLACK, Color.parseColor("#1C1C1E"), Color.parseColor("#C9CDD6"), Color.BLACK, cream)
        val styleGap = dp(4f)
        val styleW = (contentW - styleGap * 4) / 5f
        val styleH = dp(34f)
        for (i in styleNames.indices) {
            val r = RectF(left + i * (styleW + styleGap), y, left + i * (styleW + styleGap) + styleW, y + styleH)
            val selected = config.style == i
            pFill.color = withAlpha(Color.WHITE, (if (selected) 0.18f else 0.055f) * alpha)
            canvas.drawRoundRect(r, dp(10f), dp(10f), pFill)
            if (selected) {
                pStroke.color = withAlpha(cream, 0.8f * alpha)
                pStroke.strokeWidth = dp(1f)
                canvas.drawRoundRect(r, dp(10f), dp(10f), pStroke)
            }
            pFill.color = withAlpha(styleSwatches[i], alpha)
            canvas.drawCircle(r.left + dp(9f), r.centerY(), dp(4f), pFill)
            if (i == 0 || i == 3) {
                pStroke.color = withAlpha(Color.WHITE, 0.55f * alpha)
                pStroke.strokeWidth = dp(0.8f)
                canvas.drawCircle(r.left + dp(9f), r.centerY(), dp(4f), pStroke)
            }
            pText.textSize = sp(8.8f)
            pText.color = withAlpha(Color.WHITE, (if (selected) 0.95f else 0.62f) * alpha)
            val label = styleNames[i]
            val avail = r.width() - dp(17f)
            val size = if (pText.measureText(label) <= avail) sp(8.8f) else sp(7.8f)
            pText.textSize = size
            canvas.drawText(label, r.left + dp(16f), baseline(r.centerY(), pText), pText)
            val idx = i
            addHot(r) { updateConfig(config.copy(style = idx)) }
        }
        y += styleH + dp(6f)

        // Size row.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Size", left, y + dp(10f), pText)
        y += dp(14f)
        val sizeNames = listOf("Compact", "Standard", "Large")
        val sizeW = (contentW - styleGap * 2) / 3f
        for (i in sizeNames.indices) {
            val r = RectF(left + i * (sizeW + styleGap), y, left + i * (sizeW + styleGap) + sizeW, y + styleH)
            val selected = config.size == i
            pFill.color = withAlpha(Color.WHITE, (if (selected) 0.18f else 0.055f) * alpha)
            canvas.drawRoundRect(r, dp(10f), dp(10f), pFill)
            if (selected) {
                pStroke.color = withAlpha(cream, 0.8f * alpha)
                pStroke.strokeWidth = dp(1f)
                canvas.drawRoundRect(r, dp(10f), dp(10f), pStroke)
            }
            pMedium.textSize = sp(10f)
            pMedium.color = withAlpha(Color.WHITE, (if (selected) 0.95f else 0.62f) * alpha)
            val label = sizeNames[i]
            canvas.drawText(label, r.centerX() - pMedium.measureText(label) / 2f, baseline(r.centerY(), pMedium), pMedium)
            val idx = i
            addHot(r) { updateConfig(config.copy(size = idx)) }
        }
        y += styleH + dp(6f)

        // Hidden toggle.
        val hiddenRow = RectF(left, y, right, y + dp(46f))
        pMedium.textSize = sp(12f)
        pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
        canvas.drawText("Hidden until tapped", hiddenRow.left, hiddenRow.top + dp(16f), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
        canvas.drawText(ellipsize("Tap the camera to open. Off shows the notch at rest.", pText, contentW - dp(54f)), hiddenRow.left, hiddenRow.top + dp(32f), pText)
        drawSwitch(canvas, right, hiddenRow.top + dp(18f), config.hidden, alpha)
        addHot(hiddenRow) { updateConfig(config.copy(hidden = !config.hidden)) }
        y += dp(46f)

        // Move / reset.
        val halfW = (contentW - dp(8f)) / 2f
        val placeBtn = RectF(left, y + dp(2f), left + halfW, y + dp(38f))
        drawPill(canvas, placeBtn, "Place notch…", alpha, true, 11f)
        addHot(placeBtn) { startPlacement() }
        val resetBtn = RectF(left + halfW + dp(8f), y + dp(2f), right, y + dp(38f))
        drawPill(canvas, resetBtn, "Reset position", alpha, false, 11f)
        addHot(resetBtn) {
            updateConfig(config.copy(offX = 0f, offY = 0f))
        }
        y += dp(46f)

        // Widgets.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Widgets", left, y + dp(10f), pText)
        y += dp(16f)
        val widgetDefs = listOf(
            Triple("Music", config.music, 0),
            Triple("Notifications", config.notifications, 1),
            Triple("Phone timer", config.timer, 2),
            Triple("Clock", config.clock, 3),
            Triple("Battery", config.battery, 4),
            Triple("Next alarm", config.alarm, 5),
        )
        val chipGap = dp(6f)
        val chipW = (contentW - chipGap) / 2f
        val chipH = dp(28f)
        for ((i, def) in widgetDefs.withIndex()) {
            val col = i % 2
            val row = i / 2
            val r = RectF(left + col * (chipW + chipGap), y + row * dp(32f), left + col * (chipW + chipGap) + chipW, y + row * dp(32f) + chipH)
            val on = def.second
            pFill.color = withAlpha(if (on) cream else Color.WHITE, (if (on) 0.17f else 0.055f) * alpha)
            canvas.drawRoundRect(r, dp(10f), dp(10f), pFill)
            // Toggle dot.
            pFill.color = if (on) withAlpha(cream, alpha) else withAlpha(Color.WHITE, 0.25f * alpha)
            canvas.drawCircle(r.left + dp(14f), r.centerY(), dp(4f), pFill)
            if (!on) {
                pStroke.color = withAlpha(Color.WHITE, 0.3f * alpha)
                pStroke.strokeWidth = dp(1f)
                canvas.drawCircle(r.left + dp(14f), r.centerY(), dp(4f), pStroke)
            }
            pMedium.textSize = sp(10.5f)
            pMedium.color = withAlpha(Color.WHITE, (if (on) 0.95f else 0.58f) * alpha)
            canvas.drawText(def.first, r.left + dp(24f), baseline(r.centerY(), pMedium), pMedium)
            val idx = def.third
            addHot(r) {
                updateConfig(
                    when (idx) {
                        0 -> config.copy(music = !config.music)
                        1 -> config.copy(notifications = !config.notifications)
                        2 -> config.copy(timer = !config.timer)
                        3 -> config.copy(clock = !config.clock)
                        4 -> config.copy(battery = !config.battery)
                        else -> config.copy(alarm = !config.alarm)
                    },
                )
            }
        }
    }

    /* ---------------------------------------------------------- placement */

    private fun drawPlacement(canvas: Canvas) {
        hotEnabled = true
        pFill.color = Color.argb(150, 0, 0, 0)
        canvas.drawRect(0f, 0f, screenW.toFloat(), screenH.toFloat(), pFill)
        pMedium.textSize = sp(13f)
        pMedium.color = Color.WHITE
        val hint = "Drag the notch where you want it"
        canvas.drawText(hint, screenW / 2f - pMedium.measureText(hint) / 2f, statusBarPx + dp(52f), pMedium)
        pText.textSize = sp(10.5f)
        pText.color = Color.argb(170, 255, 255, 255)
        val sub = if (config.hidden) "Tap the camera or this placed spot to open" else "Tap Done to save"
        canvas.drawText(sub, screenW / 2f - pText.measureText(sub) / 2f, statusBarPx + dp(70f), pText)

        val pill = basePillRect()
        drawCollapsedShape(canvas, pill)
        // Dashed guide around the placed spot.
        pStroke.color = withAlpha(cream, 0.9f)
        pStroke.strokeWidth = dp(1.4f)
        pStroke.pathEffect = android.graphics.DashPathEffect(floatArrayOf(dp(5f), dp(4f)), 0f)
        val guide = RectF(pill.left - dp(7f), (pill.top - dp(7f)).coerceAtLeast(dp(1f)), pill.right + dp(7f), pill.bottom + dp(7f))
        canvas.drawRoundRect(guide, dp(19f), dp(19f), pStroke)
        pStroke.pathEffect = null
        pText.textSize = sp(9.5f)
        pText.color = Color.argb(210, 235, 231, 219)
        val tag = "Tap zone"
        val tagW = pText.measureText(tag) + dp(16f)
        val tagRect = RectF((pill.centerX() - tagW / 2f).coerceIn(dp(4f), screenW - tagW - dp(4f)), pill.bottom + dp(10f), 0f, 0f)
        tagRect.right = tagRect.left + tagW
        tagRect.bottom = tagRect.top + dp(20f)
        pFill.color = Color.argb(220, 28, 28, 32)
        canvas.drawRoundRect(tagRect, dp(10f), dp(10f), pFill)
        canvas.drawText(tag, tagRect.centerX() - pText.measureText(tag) / 2f, baseline(tagRect.centerY(), pText), pText)

        val done = placementDoneRect()
        drawPill(canvas, done, "Done", 1f, true, 13f)
        addHot(done) { finishPlacement() }
    }

    /* ------------------------------------------------------------ footer */

    private fun drawFooter(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val panel = info.panel
        val cy = panel.bottom - dp(15f)
        val dots = 3
        val widths = FloatArray(dots) { if (it == page) dp(16f) else dp(5f) }
        val gap = dp(6f)
        val total = widths.sum() + gap * (dots - 1)
        var x = panel.centerX() - total / 2f
        val h = dp(5f)
        for (i in 0 until dots) {
            val r = RectF(x, cy - h / 2f, x + widths[i], cy + h / 2f)
            pFill.color = withAlpha(if (i == page) cream else Color.argb(90, 255, 255, 255), alpha)
            canvas.drawRoundRect(r, h / 2f, h / 2f, pFill)
            if (interactive) {
                val idx = i
                addHot(RectF(x - dp(6f), cy - dp(12f), x + widths[i] + dp(6f), cy + dp(12f))) { goPage(idx) }
            }
            x += widths[i] + gap
        }
        val now = SystemClock.uptimeMillis()
        if (now < noticeUntil && notice.isNotEmpty()) {
            pMedium.textSize = sp(9.5f)
            pMedium.color = withAlpha(cream, 0.95f * alpha)
            canvas.drawText(ellipsize(notice, pMedium, panel.width() - dp(78f)), panel.left + dp(16f), baseline(cy, pMedium), pMedium)
        } else if (page != PAGE_CUSTOMIZE) {
            pText.textSize = sp(9f)
            pText.color = withAlpha(Color.argb(125, 255, 255, 255), alpha)
            val hint = when (page) {
                PAGE_AI -> "Swipe up · tap outside to close"
                PAGE_CLIP -> "Swipe up for widgets"
                else -> "Swipe down"
            }
            canvas.drawText(ellipsize(hint, pText, panel.width() - dp(78f)), panel.left + dp(16f), baseline(cy, pText), pText)
        }
    }

    /* ------------------------------------------------------- primitives */

    private fun drawCard(canvas: Canvas, r: RectF, alpha: Float, radius: Float) {
        pFill.color = withAlpha(Color.WHITE, 0.055f * alpha)
        canvas.drawRoundRect(r, radius, radius, pFill)
        pStroke.color = withAlpha(Color.WHITE, 0.055f * alpha)
        pStroke.strokeWidth = dp(0.7f)
        canvas.drawRoundRect(r, radius, radius, pStroke)
    }

    private fun drawPill(canvas: Canvas, rect: RectF, label: String, alpha: Float, primary: Boolean, textSize: Float) {
        if (primary) {
            pFill.color = alphaColor(cream, alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, pFill)
            pMedium.textSize = sp(textSize)
            pMedium.color = alphaColor(ink, alpha)
        } else {
            pFill.color = withAlpha(Color.WHITE, 0.09f * alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, pFill)
            pMedium.textSize = sp(textSize)
            pMedium.color = withAlpha(Color.WHITE, 0.9f * alpha)
        }
        val w = pMedium.measureText(label)
        canvas.drawText(label, rect.centerX() - w / 2f, baseline(rect.centerY(), pMedium), pMedium)
    }

    private fun drawSwitch(canvas: Canvas, right: Float, centerY: Float, on: Boolean, alpha: Float) {
        val w = dp(38f)
        val h = dp(22f)
        val l = right - w
        val t = centerY - h / 2f
        val b = centerY + h / 2f
        pFill.color = if (on) withAlpha(cream, alpha) else withAlpha(Color.WHITE, 0.18f * alpha)
        canvas.drawRoundRect(RectF(l, t, right, b), h / 2f, h / 2f, pFill)
        val cx = if (on) right - h / 2f else l + h / 2f
        pFill.color = if (on) alphaColor(ink, alpha) else withAlpha(Color.WHITE, 0.9f * alpha)
        canvas.drawCircle(cx, centerY, h / 2f - dp(2.5f), pFill)
    }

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

    private fun drawMusicContent(canvas: Canvas, r: RectF, alpha: Float, interactive: Boolean) {
        val cy = r.centerY() - dp(1.5f)
        val artRect = RectF(r.left, cy - dp(14f), r.left + dp(28f), cy + dp(14f))
        val art = media.art
        if (art != null) drawBitmapCover(canvas, art, artRect, dp(6f), alpha) else drawDefaultArt(canvas, artRect, dp(6f), alpha)
        val textL = artRect.right + dp(9f)
        val nextCx = r.right - dp(11f)
        val playCx = nextCx - dp(28f)
        val prevCx = playCx - dp(28f)
        val textR = prevCx - dp(15f)
        pMedium.textSize = sp(11.5f)
        pMedium.color = withAlpha(Color.WHITE, 0.93f * alpha)
        canvas.drawText(ellipsize(media.title.ifEmpty { "Music" }, pMedium, max(0f, textR - textL)), textL, cy - dp(1f), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
        canvas.drawText(ellipsize(media.artist.ifEmpty { "Playing" }, pText, max(0f, textR - textL)), textL, cy + dp(11f), pText)
        drawTransport(canvas, 0, prevCx, cy, dp(10f), withAlpha(Color.WHITE, 0.82f * alpha))
        drawTransport(canvas, if (media.playing) 3 else 1, playCx, cy, dp(11f), withAlpha(Color.WHITE, 0.95f * alpha))
        drawTransport(canvas, 2, nextCx, cy, dp(10f), withAlpha(Color.WHITE, 0.82f * alpha))
        if (interactive) {
            addHot(RectF(prevCx - dp(15f), cy - dp(17f), prevCx + dp(15f), cy + dp(15f))) { host?.onMediaPrev() }
            addHot(RectF(playCx - dp(15f), cy - dp(17f), playCx + dp(15f), cy + dp(15f))) { host?.onMediaPlayPause() }
            addHot(RectF(nextCx - dp(15f), cy - dp(17f), nextCx + dp(15f), cy + dp(15f))) { host?.onMediaNext() }
        }
        val dur = media.durationMs
        if (dur > 0L) {
            val pos = (media.positionMs + if (media.playing) (SystemClock.elapsedRealtime() - media.fetchedAt).coerceAtLeast(0L) else 0L).coerceIn(0L, dur)
            val track = RectF(r.left, r.bottom - dp(3f), r.right, r.bottom - dp(1f))
            pFill.color = withAlpha(Color.WHITE, 0.14f * alpha)
            canvas.drawRoundRect(track, dp(1f), dp(1f), pFill)
            val fill = RectF(track.left, track.top, track.left + track.width() * (pos.toFloat() / dur.toFloat()), track.bottom)
            pFill.color = withAlpha(cream, 0.85f * alpha)
            canvas.drawRoundRect(fill, dp(1f), dp(1f), pFill)
        }
    }

    private fun drawDefaultArt(canvas: Canvas, rect: RectF, radius: Float, alpha: Float) {
        val idx = abs(media.title.hashCode()) % artPalette.size
        pFill.color = withAlpha(artPalette[idx], alpha)
        canvas.drawRoundRect(rect, radius, radius, pFill)
        pFill.color = withAlpha(Color.WHITE, alpha * 0.85f)
        val r = rect.width() * 0.12f
        canvas.drawOval(RectF(rect.centerX() - r * 1.7f, rect.centerY() + r * 0.4f, rect.centerX() - r * 0.2f, rect.centerY() + r * 1.7f), pFill)
        canvas.drawRect(rect.centerX() - r * 0.32f, rect.centerY() - r * 1.7f, rect.centerX() - r * 0.04f, rect.centerY() + r * 1.1f, pFill)
        canvas.drawRect(rect.centerX() - r * 0.04f, rect.centerY() - r * 1.7f, rect.centerX() + r * 1.2f, rect.centerY() - r * 1.1f, pFill)
    }

    private fun drawBitmapCover(canvas: Canvas, bmp: Bitmap, dst: RectF, radius: Float, alpha: Float) {
        val save = canvas.save()
        val path = Path().apply { addRoundRect(dst, radius, radius, Path.Direction.CW) }
        canvas.clipPath(path)
        val bw = bmp.width.toFloat()
        val bh = bmp.height.toFloat()
        if (bw > 0f && bh > 0f) {
            val scale = max(dst.width() / bw, dst.height() / bh)
            val dw = bw * scale
            val dh = bh * scale
            val left = dst.centerX() - dw / 2f
            val top = dst.centerY() - dh / 2f
            pFill.alpha = (255 * alpha.coerceIn(0f, 1f)).toInt()
            canvas.drawBitmap(bmp, null, RectF(left, top, left + dw, top + dh), pFill)
            pFill.alpha = 255
        }
        canvas.restoreToCount(save)
    }

    private fun drawLetterTile(canvas: Canvas, cx: Float, cy: Float, r: Float, label: String, alpha: Float) {
        pFill.color = withAlpha(Color.argb(60, 255, 255, 255), alpha)
        canvas.drawCircle(cx, cy, r, pFill)
        pMedium.textSize = sp(10f)
        pMedium.color = withAlpha(Color.WHITE, 0.9f * alpha)
        val text = label.ifEmpty { "?" }
        canvas.drawText(text, cx - pMedium.measureText(text) / 2f, baseline(cy, pMedium), pMedium)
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

    private fun drawSendIcon(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.8f)
        canvas.drawLine(cx, cy + size * 0.85f, cx, cy - size * 0.85f, pStroke)
        val p = Path().apply {
            moveTo(cx - size * 0.62f, cy - size * 0.2f)
            lineTo(cx, cy - size * 0.9f)
            lineTo(cx + size * 0.62f, cy - size * 0.2f)
        }
        canvas.drawPath(p, pStroke)
    }

    private fun drawStopIcon(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pFill.color = color
        canvas.drawRoundRect(RectF(cx - size * 0.75f, cy - size * 0.75f, cx + size * 0.75f, cy + size * 0.75f), dp(2f), dp(2f), pFill)
    }

    private fun drawTuneIcon(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.4f)
        val gap = size * 0.62f
        for (i in -1..1) {
            val y = cy + i * gap
            canvas.drawLine(cx - size, y, cx + size, y, pStroke)
        }
        pFill.color = color
        canvas.drawCircle(cx - size * 0.35f, cy - gap, dp(2f), pFill)
        canvas.drawCircle(cx + size * 0.4f, cy, dp(2f), pFill)
        canvas.drawCircle(cx - size * 0.1f, cy + gap, dp(2f), pFill)
    }

    private fun drawDropIcon(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.5f)
        canvas.drawLine(cx, cy - size, cx, cy + size * 0.35f, pStroke)
        val p = Path().apply {
            moveTo(cx - size * 0.45f, cy - size * 0.15f)
            lineTo(cx, cy + size * 0.38f)
            lineTo(cx + size * 0.45f, cy - size * 0.15f)
        }
        canvas.drawPath(p, pStroke)
        canvas.drawLine(cx - size * 0.75f, cy + size * 0.85f, cx + size * 0.75f, cy + size * 0.85f, pStroke)
    }

    private fun drawTimerGlyph(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        val r = size / 2f
        pStroke.color = color
        pStroke.strokeWidth = dp(1.5f)
        canvas.drawCircle(cx, cy + dp(1f), r * 0.82f, pStroke)
        canvas.drawLine(cx - r * 0.32f, cy - r * 0.72f, cx + r * 0.32f, cy - r * 0.72f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx, cy - r * 0.28f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx + r * 0.34f, cy + dp(1f) + r * 0.18f, pStroke)
    }

    private fun drawAlarmGlyph(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        val r = size * 0.62f
        pStroke.color = color
        pStroke.strokeWidth = dp(1.3f)
        canvas.drawCircle(cx, cy + dp(1f), r, pStroke)
        canvas.drawLine(cx - r * 0.95f, cy - r * 0.85f, cx - r * 0.55f, cy - r * 1.2f, pStroke)
        canvas.drawLine(cx + r * 0.95f, cy - r * 0.85f, cx + r * 0.55f, cy - r * 1.2f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx, cy - r * 0.35f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx + r * 0.4f, cy + dp(1f), pStroke)
    }

    private fun drawImageGlyph(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.4f)
        val r = RectF(cx - size, cy - size * 0.8f, cx + size, cy + size * 0.8f)
        canvas.drawRoundRect(r, dp(3f), dp(3f), pStroke)
        pFill.color = color
        canvas.drawCircle(r.left + r.width() * 0.3f, r.top + r.height() * 0.34f, size * 0.14f, pFill)
        val p = Path().apply {
            moveTo(r.left + r.width() * 0.12f, r.bottom - r.height() * 0.12f)
            lineTo(r.left + r.width() * 0.42f, r.top + r.height() * 0.55f)
            lineTo(r.left + r.width() * 0.62f, r.bottom - r.height() * 0.28f)
            lineTo(r.left + r.width() * 0.78f, r.top + r.height() * 0.62f)
            lineTo(r.right - r.width() * 0.08f, r.bottom - r.height() * 0.12f)
        }
        canvas.drawPath(p, pStroke)
    }

    private fun drawFileIcon(canvas: Canvas, file: File, cx: Float, cy: Float, alpha: Float, size: Float = dp(24f)) {
        val ext = file.extension.lowercase()
        val pair = when (ext) {
            "pdf" -> "PDF" to Color.parseColor("#FF8A7A")
            "jpg", "jpeg", "png", "webp", "gif", "bmp" -> "IMG" to Color.parseColor("#8AB4F8")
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
        val w = size * 0.82f
        val h = size
        val p = Path().apply {
            moveTo(cx - w / 2f, cy - h / 2f)
            lineTo(cx + w / 2f - w * 0.28f, cy - h / 2f)
            lineTo(cx + w / 2f, cy - h / 2f + w * 0.28f)
            lineTo(cx + w / 2f, cy + h / 2f)
            lineTo(cx - w / 2f, cy + h / 2f)
            close()
        }
        canvas.drawPath(p, pStroke)
        pMedium.textSize = sp(7.5f)
        pMedium.color = withAlpha(tint, alpha)
        canvas.drawText(pair.first, cx - pMedium.measureText(pair.first) / 2f, cy + h * 0.32f, pMedium)
    }

    /* -------------------------------------------------------------- text */

    private fun timerText(t: NotchTimer, nowMs: Long): String {
        if (t.stopwatch) {
            val elapsed = (if (t.running) nowMs - t.anchorMs else t.anchorMs).coerceAtLeast(0L)
            val total = elapsed / 1000L
            val h = total / 3600L
            val m = (total % 3600L) / 60L
            val s = total % 60L
            return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%02d:%02d", m, s)
        }
        val remaining = (if (t.running) t.anchorMs - nowMs else t.anchorMs).coerceAtLeast(0L)
        val total = (remaining + 999L) / 1000L
        val h = total / 3600L
        val m = (total % 3600L) / 60L
        val s = total % 60L
        return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%02d:%02d", m, s)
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
        const val PAGE_AI = 0
        const val PAGE_CLIP = 1
        const val PAGE_WIDGETS = 2
        const val PAGE_CUSTOMIZE = 3
        const val PAGE_COUNT = 4
    }
}
