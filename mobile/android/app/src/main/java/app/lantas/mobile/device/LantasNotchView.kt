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
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.PathInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * The Lantas notch.
 *
 *  - Collapsed: a black notch on the camera (or a floating capsule) that shows
 *    live activity like a smart island: a running phone timer, and the album
 *    art with moving music bars while music plays. Tap the timer to open its
 *    controls, tap the music to open the player, tap anywhere else for the AI bar.
 *  - Page 0  Lantas AI: one-line prompt bar with the mascot and the reply.
 *  - Page 1  Shelf & Clipboard: clipboard history (Phone / Desktop, delete) and
 *            the Shelf (files shared to Lantas, and synced computer files).
 *  - Page 2  Music: only while a player has a session. Cover, name, wavy seek
 *            bar, previous / play / next, moving bars.
 *  - Page 3  Timer: opened from the collapsed timer. Ring, Pause/Resume,
 *            +1 min, Stop, Open Clock (the Clock app's own notification actions).
 *  - Page 4  Customize: look, size, shape (notch or capsule), hidden, position.
 *
 * Swiping left or right moves between pages with the finger; swiping down
 * closes. The window is hosted by LantasAccessibilityService as a
 * TYPE_ACCESSIBILITY_OVERLAY so it sits over the camera cutout.
 *
 * Original Kotlin code written for Lantas. Smart Island (GPL-3.0) was a UI
 * reference for the live music and timer layout only; no code was copied.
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
        fun onMediaPrev()
        fun onMediaPlayPause()
        fun onMediaNext()
        fun onTimerAction(kind: String)
        fun onCopyClip(text: String)
        fun onDeleteClip(id: String)
        fun onClearClips()
        fun onDeleteShelf(id: String)
        fun onOpenFile(file: File)
        fun onOpenApp()
        fun onRefreshBoard()
        fun onConfigChanged(config: NotchConfig)
    }

    var host: Host? = null

    private data class Hot(val rect: RectF, val action: () -> Unit, val longAction: (() -> Unit)? = null)
    private data class PageInfo(val panel: RectF, val band: Float)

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
    private val red = Color.parseColor("#FF8A8A")
    private val blue = Color.parseColor("#9EC1FF")
    private val green = Color.parseColor("#9DE8AE")
    private val artPalette = intArrayOf(
        Color.parseColor("#3E4C66"),
        Color.parseColor("#5A4638"),
        Color.parseColor("#3F5A4A"),
        Color.parseColor("#55445F"),
        Color.parseColor("#5C5240"),
    )
    private val easeOut = PathInterpolator(0.2f, 0.9f, 0.28f, 1f)
    private val easeInOut = PathInterpolator(0.3f, 0f, 0.2f, 1f)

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
    private var page = PAGE_AI
    private var progress = 0f
    private var animating = false
    private var collapsing = false
    private var animator: ValueAnimator? = null

    // Page slide: 0 is settled, +1 means the page enters from the right.
    private var pageSlide = 0f
    private var pageAnim: ValueAnimator? = null
    private var pageDragging = false
    private var hDrag = false

    private var media = NotchMedia()
    private var notificationAccess = false
    private var phoneTimer: NotchTimer? = null
    private var clips: List<NotchClip> = emptyList()
    private var shelf: List<NotchShelfItem> = emptyList()

    private var config = NotchConfig()

    // Thumbnails for shelf files.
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
    private var ignoreFocusLossUntil = 0L
    private val collapsedTimerRect = RectF()
    private val collapsedMusicRect = RectF()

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
        editText.setTextSize(13.5f)
        editText.setTextColor(Color.WHITE)
        editText.setHintTextColor(Color.argb(105, 255, 255, 255))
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
            goPage(PAGE_AI)
        }
        syncWindow()
        requestLayout()
        invalidate()
    }

    fun setLiveData(
        newMedia: NotchMedia,
        newTimer: NotchTimer?,
        newClips: List<NotchClip>,
        newShelf: List<NotchShelfItem>,
        access: Boolean,
    ) {
        val hadSession = media.hasSession
        media = newMedia
        phoneTimer = newTimer
        clips = newClips
        shelf = newShelf
        notificationAccess = access
        if (expanded && page == PAGE_MUSIC && !newMedia.hasSession) goPage(PAGE_AI)
        if (expanded && page == PAGE_TIMER && newTimer == null) goPage(PAGE_AI)
        if (hadSession != newMedia.hasSession) {
            syncWindow()
            requestLayout()
        }
        invalidate()
    }

    fun openCustomizer() {
        if (placing) return
        if (!expanded) {
            open(PAGE_CUSTOMIZE)
        } else if (page != PAGE_CUSTOMIZE) {
            closeKeyboard()
            loadBoard()
            goPage(PAGE_CUSTOMIZE)
        }
        host?.onRefreshBoard()
    }

    fun startPlacement() {
        if (placing) return
        closeKeyboard()
        stopPageAnim()
        placementExpandedBefore = expanded
        placementPageBefore = page
        placing = true
        placingDrag = false
        animating = false
        collapsing = false
        expanded = false
        progress = 0f
        pageSlide = 0f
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
        val baseCx = cutout?.centerX()?.toFloat() ?: (screenW / 2f)
        val holeW = cutout?.width()?.toFloat() ?: 0f
        val w: Float
        val h: Float
        var top: Float
        if (cfg.shape == SHAPE_CAPSULE) {
            w = when (cfg.size) {
                0 -> dp(150f)
                2 -> dp(194f)
                else -> dp(172f)
            }.let { max(it, holeW + dp(84f)) }.coerceAtMost(max(dp(96f), screenW - dp(16f)))
            h = when (cfg.size) {
                0 -> dp(38f)
                2 -> dp(46f)
                else -> dp(42f)
            }
            // The floating capsule sits just under the camera and status bar.
            top = systemInset + statusBarPx + dp(3f) + dp(cfg.offY)
        } else {
            val shoulders = when (cfg.size) {
                0 -> 38f
                2 -> 72f
                else -> 54f
            }
            val minW = when (cfg.size) {
                0 -> 118f
                2 -> 172f
                else -> 144f
            }
            w = max(holeW + dp(shoulders * 2f), dp(minW)).coerceAtMost(max(dp(80f), screenW - dp(8f)))
            h = max(dp(28f), statusBarPx + dp(2f))
            top = systemInset + dp(cfg.offY)
        }
        val maxTop = max(systemInset.toFloat(), screenH - dp(130f))
        top = top.coerceIn(systemInset.toFloat(), maxTop)
        val askedLeft = baseCx + dp(cfg.offX) - w / 2f
        val left = askedLeft.coerceIn(dp(2f), max(dp(2f), screenW - w - dp(2f)))
        return RectF(left, top, left + w, top + h)
    }

    private fun isAttachedToTop(pill: RectF): Boolean = config.shape == SHAPE_NOTCH && pill.top <= dp(1f)

    private fun hotZoneRect(): RectF {
        val p = basePillRect()
        val w = max(p.width() + dp(16f), dp(132f)).coerceAtMost(max(dp(80f), screenW.toFloat()))
        // The tap zone always starts at the camera, so a hidden capsule still
        // opens from a tap on the camera itself.
        val top = systemInset.toFloat()
        val h = max(p.bottom - top + dp(18f), dp(62f)).coerceAtMost(max(dp(62f), screenH - top))
        val left = (p.centerX() - w / 2f).coerceIn(0f, max(0f, screenW - w))
        return RectF(left, top, left + w, top + h)
    }

    private fun collapsedWindowRect(): Rect {
        val p = basePillRect()
        val l = (p.left - dp(8f)).coerceIn(0f, screenW.toFloat())
        val r = (p.right + dp(8f)).coerceIn(0f, screenW.toFloat())
        val t = (p.top - dp(6f)).coerceIn(0f, screenH.toFloat())
        val b = (p.bottom + dp(16f)).coerceIn(0f, screenH.toFloat())
        return Rect(l.toInt(), t.toInt(), max(r.toInt(), l.toInt() + 1), max(b.toInt(), t.toInt() + 1))
    }

    private fun panelWidth(): Float {
        val base = when (config.size) {
            0 -> dp(340f)
            2 -> dp(392f)
            else -> dp(366f)
        }
        return min(base, max(dp(260f), screenW - dp(20f)))
    }

    private fun expandedTop(): Float {
        if (config.shape == SHAPE_NOTCH) return basePillRect().top
        val wanted = systemInset + statusBarPx + dp(3f) + dp(config.offY)
        return wanted.coerceIn(systemInset + statusBarPx + dp(3f), max(systemInset + dp(2f), screenH - dp(180f)))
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
        return wrap(text, pText, pw - dp(34f), 3)
    }

    private fun shelfClipCount(): Int = min(2, clips.size)

    private fun shelfGridRows(): Int {
        if (shelf.isEmpty()) return 0
        return min(2, (min(shelf.size, 8) + 3) / 4)
    }

    private fun timerButtons(t: NotchTimer): List<Pair<String, String>> {
        val out = ArrayList<Pair<String, String>>()
        val kinds = t.actions.map { it.kind }.toSet()
        val main = if (t.running) "pause" else "resume"
        if (main in kinds) out.add(main to (if (t.running) "Pause" else "Resume"))
        if ("plus1" in kinds) out.add("plus1" to "+1 min")
        if ("stop" in kinds) out.add("stop" to "Stop")
        out.add("open" to (if (out.isEmpty()) "Open Clock" else "Open"))
        return out.take(3)
    }

    private fun pageInfo(pg: Int = page): PageInfo {
        val pill = basePillRect()
        val w = panelWidth()
        val left = (pill.centerX() - w / 2f).coerceIn(dp(6f), max(dp(6f), screenW - w - dp(6f)))
        val top = expandedTop()
        val attached = config.shape == SHAPE_NOTCH && top <= dp(1f)
        val band = if (attached) max(pill.height(), statusBarPx) + dp(2f) else dp(10f)
        var h: Float = when (pg) {
            PAGE_AI -> {
                val replyCount = aiReplyLines(w).size
                val replyH = if (replyCount == 0) 0f else replyCount * dp(17f) + dp(4f)
                band + dp(42f) + replyH + dp(26f)
            }
            PAGE_SHELF -> {
                val clipBlock = if (clips.isEmpty()) dp(26f) else shelfClipCount() * dp(36f)
                val rows = shelfGridRows()
                val shelfBlock = if (rows == 0) dp(34f) else rows * dp(56f)
                band + dp(6f) + dp(24f) + dp(14f) + clipBlock + dp(8f) + dp(20f) + shelfBlock + dp(26f)
            }
            PAGE_MUSIC -> band + dp(10f) + dp(166f) + dp(26f)
            PAGE_TIMER -> band + dp(10f) + dp(168f) + dp(26f)
            else -> band + dp(4f) + dp(304f)
        }
        val maxH = max(dp(120f), min(screenH - top - dp(8f), dp(440f)))
        h = h.coerceAtMost(maxH)
        return PageInfo(RectF(left, top, left + w, top + h), band)
    }

    private fun expandedWindowRect(): Rect {
        val panel = pageInfo().panel
        val m = dp(10f)
        val l = (panel.left - m).coerceAtLeast(0f)
        val r = (panel.right + m).coerceAtMost(screenW.toFloat())
        val t = (panel.top - m).coerceAtLeast(0f)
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

    private fun visiblePages(): List<Int> {
        val out = ArrayList<Int>(3)
        out.add(PAGE_AI)
        out.add(PAGE_SHELF)
        if (media.hasSession) out.add(PAGE_MUSIC)
        return out
    }

    private fun animateTo(target: Float, durationMs: Long, expanding: Boolean, end: () -> Unit) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(progress, target).apply {
            duration = durationMs
            interpolator = if (expanding) easeOut else easeInOut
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

    private fun loadBoard() {
        clips = LantasBoardStore.clips(context)
        shelf = LantasBoardStore.shelf(context)
    }

    private fun open(target: Int = PAGE_AI) {
        if (placing || animating || collapsing) return
        if (expanded) {
            goPage(target)
            return
        }
        host?.onRefreshBoard()
        loadBoard()
        var wanted = target
        if (wanted == PAGE_TIMER && phoneTimer == null) wanted = PAGE_AI
        if (wanted == PAGE_MUSIC && !media.hasSession) wanted = PAGE_AI
        if (wanted != PAGE_CUSTOMIZE && wanted != PAGE_TIMER && wanted !in visiblePages()) wanted = PAGE_AI
        expanded = true
        collapsing = false
        page = wanted
        pageSlide = 0f
        progress = 0f
        animating = true
        ignoreFocusLossUntil = SystemClock.uptimeMillis() + 420L
        host?.onExpandedChanged(true)
        syncWindow()
        requestLayout()
        animateTo(1f, 270, true) {
            animating = false
            invalidate()
        }
        host?.onPageChanged(page)
        invalidate()
    }

    private fun collapse() {
        if (!expanded || collapsing || placing) return
        closeKeyboard()
        stopPageAnim()
        pageDragging = false
        pageSlide = 0f
        collapsing = true
        animating = false
        animateTo(0f, 200, false) {
            collapsing = false
            expanded = false
            progress = 0f
            page = PAGE_AI
            ignoreFocusLossUntil = SystemClock.uptimeMillis() + 320L
            host?.onExpandedChanged(false)
            syncWindow()
            requestLayout()
            invalidate()
            host?.onPageChanged(-1)
        }
    }

    private fun stopPageAnim() {
        pageAnim?.cancel()
        pageAnim = null
    }

    private fun animatePageSlideTo(target: Float, duration: Long = 180L) {
        stopPageAnim()
        if (abs(pageSlide - target) < 0.001f) {
            pageSlide = target
            invalidate()
            return
        }
        pageAnim = ValueAnimator.ofFloat(pageSlide, target).apply {
            this.duration = duration
            interpolator = easeOut
            addUpdateListener {
                pageSlide = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun goPage(target: Int, enterFrom: Int = 0) {
        if (target == page) return
        if (target != PAGE_CUSTOMIZE && target != PAGE_TIMER && target !in visiblePages()) return
        if (inputActive) closeKeyboard()
        val from = page
        val pages = visiblePages()
        var dir = enterFrom
        if (dir == 0 && target != PAGE_CUSTOMIZE && target != PAGE_TIMER && from != PAGE_CUSTOMIZE && from != PAGE_TIMER) {
            val a = pages.indexOf(from)
            val b = pages.indexOf(target)
            if (a >= 0 && b >= 0) dir = if (b > a) 1 else -1
        }
        page = target
        pageDragging = false
        if (target == PAGE_SHELF || target == PAGE_CUSTOMIZE) {
            loadBoard()
            host?.onRefreshBoard()
        }
        syncWindow()
        requestLayout()
        host?.onPageChanged(target)
        if (dir == 0) {
            stopPageAnim()
            pageSlide = 0f
            invalidate()
        } else {
            stopPageAnim()
            pageSlide = dir.toFloat()
            pageAnim = ValueAnimator.ofFloat(dir.toFloat(), 0f).apply {
                duration = 230L
                interpolator = easeOut
                addUpdateListener {
                    pageSlide = it.animatedValue as Float
                    invalidate()
                }
                addListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        pageAnim = null
                        invalidate()
                    }
                })
                start()
            }
            invalidate()
        }
    }

    private fun goRelative(step: Int) {
        val pages = visiblePages()
        val idx = pages.indexOf(page)
        if (idx < 0) {
            animatePageSlideTo(0f)
            return
        }
        val target = idx + step
        if (target < 0 || target >= pages.size) {
            animatePageSlideTo(0f)
            return
        }
        goPage(pages[target], step)
    }

    /* --------------------------------------------------------- config edits */

    private fun updateConfig(newConfig: NotchConfig) {
        config = newConfig
        host?.onConfigChanged(newConfig)
        syncWindow()
        requestLayout()
        invalidate()
    }

    private fun useClipPrompt(clip: NotchClip) {
        host?.onCopyClip(clip.text)
        notice = "Copied to clipboard"
        noticeUntil = SystemClock.uptimeMillis() + 1800L
        if (page != PAGE_AI) goPage(PAGE_AI)
        editText.setText(clip.text.replace(Regex("\\s+"), " ").trim().take(240))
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
        return RectF(info.panel.left + dp(44f), top, info.panel.right - dp(48f), top + dp(42f))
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
                if (animating || collapsing || pageAnim?.isRunning == true) return true
                downX = x
                downY = y
                downAt = now
                moved = false
                pressedHot = null
                pageDragging = false
                hDrag = false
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
                if (!expanded || animating || collapsing || inputActive) return true
                if (!pageDragging) {
                    if (abs(dx) > dp(16f) && abs(dx) > abs(dy) * 1.3f) {
                        pageDragging = true
                        hDrag = true
                        pressedHot = null
                        stopPageAnim()
                    } else if (abs(dy) > dp(16f) && abs(dy) > abs(dx) * 1.3f) {
                        pageDragging = true
                        hDrag = false
                        pressedHot = null
                    }
                }
                if (pageDragging && hDrag) {
                    val w = pageInfo().panel.width().coerceAtLeast(1f)
                    pageSlide = (dx / (w * 0.78f)).coerceIn(-1f, 1f)
                    invalidate()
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
                if (!expanded) {
                    if (!movedLocal) {
                        if (held) {
                            openCustomizer()
                            return true
                        }
                        val target = when {
                            phoneTimer != null && collapsedTimerRect.contains(x, y) -> PAGE_TIMER
                            collapsedMusicRect.contains(x, y) && (media.playing || media.hasSession) -> PAGE_MUSIC
                            else -> PAGE_AI
                        }
                        open(target)
                        performClick()
                        return true
                    }
                    if (abs(dy) > dp(24f) && abs(dy) > abs(dx) * 1.1f) {
                        open(if (dy < 0) PAGE_SHELF else PAGE_AI)
                        performClick()
                        return true
                    }
                    if (media.hasSession && abs(dx) > dp(34f) && abs(dx) > abs(dy) * 1.2f) {
                        if (dx < 0) host?.onMediaNext() else host?.onMediaPrev()
                        return true
                    }
                    return true
                }
                if (pageDragging) {
                    pageDragging = false
                    if (hDrag) {
                        val w = pageInfo().panel.width().coerceAtLeast(1f)
                        if (abs(dx) > w * 0.2f || abs(pageSlide) > 0.34f) {
                            if (dx < 0) goRelative(1) else goRelative(-1)
                        } else {
                            animatePageSlideTo(0f)
                        }
                    } else if (dy > dp(34f)) {
                        collapse()
                    } else if (dy < -dp(34f)) {
                        goRelative(1)
                    }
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
                    pressedHot = null
                    return true
                }
                if (abs(dy) > dp(42f) && abs(dy) > abs(dx) * 1.2f) {
                    if (dy > 0) collapse() else goRelative(1)
                }
                pressedHot = null
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                placingDrag = false
                pageDragging = false
                pressedHot = null
                if (!animating && !collapsing) animatePageSlideTo(0f)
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
                if (page == PAGE_CUSTOMIZE || page == PAGE_TIMER) goPage(PAGE_AI) else collapse()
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
        return RectF(cx - dp(56f), top, cx + dp(56f), top + dp(40f))
    }

    private fun handlePlacementDown(x: Float, y: Float) {
        if (placementDoneRect().contains(x, y)) {
            finishPlacement()
            return
        }
        val pill = basePillRect()
        placingDrag = true
        val hit = RectF(pill.left - dp(16f), pill.top - dp(16f), pill.right + dp(16f), pill.bottom + dp(22f))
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
        val minOffY = 0f
        val maxOffY = ((screenH - systemInset - dp(160f)) - base.top) / d
        val offX = ((newLeft - base.left) / d).coerceIn(minOffX, maxOffX.coerceAtLeast(minOffX))
        val offY = ((newTop - base.top) / d).coerceIn(minOffY, maxOffY.coerceAtLeast(minOffY))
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
        host?.onRefreshBoard()
    }

    /* ------------------------------------------------------------ drawing */

    override fun dispatchDraw(canvas: Canvas) {
        hot.clear()
        val sliding = pageAnim?.isRunning == true
        hotEnabled = placing || (!animating && !collapsing && !sliding)
        val save = canvas.save()
        canvas.translate(-windowX.toFloat(), -windowY.toFloat())
        if (placing) {
            drawPlacement(canvas)
        } else if (expanded || collapsing) {
            drawOpen(canvas)
        } else {
            drawCollapsed(canvas)
        }
        canvas.restoreToCount(save)
        super.dispatchDraw(canvas)
        scheduleNextFrame()
    }

    private fun liveAnimating(): Boolean {
        val now = SystemClock.uptimeMillis()
        if (animating || collapsing || pageAnim?.isRunning == true) return true
        if (placing) return false
        if (now < noticeUntil) return true
        if (!expanded) {
            if (media.playing || phoneTimer != null) return true
            if (phase == "thinking" || phase == "done" || phase == "error") return now - stateAt < 4000L
            return false
        }
        return when (page) {
            PAGE_AI -> phase == "thinking" || (phase == "done" && now - stateAt < 1500L)
            PAGE_MUSIC -> media.hasSession
            PAGE_TIMER -> phoneTimer != null
            else -> false
        }
    }

    private fun scheduleNextFrame() {
        when {
            liveAnimating() -> postInvalidateOnAnimation()
            else -> {}
        }
    }

    private fun addHot(rect: RectF, longAction: (() -> Unit)? = null, action: () -> Unit) {
        if (hotEnabled) hot.add(Hot(rect, action, longAction))
    }

    private fun withAlpha(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }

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
            pFill.color = Color.argb((44 * alpha).toInt(), 0, 0, 0)
            canvas.drawRoundRect(RectF(rect.left + dp(1f), rect.top + dp(4f), rect.right - dp(1f), rect.bottom + dp(5f)), radius, radius, pFill)
        }
        pFill.color = withAlpha(styleFillColor(), alpha)
        canvas.drawPath(path, pFill)
        styleStroke()?.let { (color, width) ->
            pStroke.color = withAlpha(color, alpha)
            pStroke.strokeWidth = dp(width)
            pStroke.pathEffect = null
            canvas.drawPath(path, pStroke)
        }
    }

    private fun drawCollapsedShape(canvas: Canvas, pill: RectF, alpha: Float) {
        val attached = isAttachedToTop(pill)
        val radius = if (attached) min(dp(16f), pill.height() * 0.5f) else pill.height() * 0.5f
        if (!attached) {
            pFill.color = Color.argb((34 * alpha).toInt(), 0, 0, 0)
            canvas.drawRoundRect(RectF(pill.left, pill.top + dp(3f), pill.right, pill.bottom + dp(5f)), radius, radius, pFill)
        }
        val path = shapePath(pill, attached, radius, radius)
        pFill.color = withAlpha(styleFillColor(), alpha)
        canvas.drawPath(path, pFill)
        styleStroke()?.let { (color, width) ->
            pStroke.color = withAlpha(color, alpha)
            pStroke.strokeWidth = dp(width)
            pStroke.pathEffect = null
            canvas.drawPath(path, pStroke)
        }
    }

    /* ---------------------------------------------------------- collapsed */

    private fun drawCollapsed(canvas: Canvas) {
        val pill = basePillRect()
        val musicOn = media.playing && media.hasSession
        val musicActive = media.playing
        val timer = phoneTimer
        val live = musicOn || musicActive || timer != null
        if (config.hidden && !live) {
            collapsedTimerRect.setEmpty()
            collapsedMusicRect.setEmpty()
            return
        }
        collapsedTimerRect.setEmpty()
        collapsedMusicRect.setEmpty()
        drawCollapsedShape(canvas, pill, 1f)
        val cy = pill.centerY()
        val capsule = config.shape == SHAPE_CAPSULE
        val holeW = cutout?.width()?.toFloat() ?: 0f
        val inner = if (holeW > 0f) holeW else if (config.hidden) dp(0f) else dp(78f)
        val side: Float
        val leftCx: Float
        val rightCx: Float
        if (capsule) {
            side = 0f
            leftCx = pill.left + dp(8f)
            rightCx = pill.right - dp(8f)
        } else {
            side = max(dp(24f), (pill.width() - inner) / 2f)
            leftCx = pill.left + side / 2f
            rightCx = pill.right - side / 2f
        }

        if (timer != null) {
            if (musicOn) {
                collapsedTimerRect.set(if (capsule) RectF(pill.right - dp(68f), pill.top, pill.right, pill.bottom) else RectF(pill.centerX(), pill.top, pill.right, pill.bottom))
            } else if (capsule) {
                collapsedTimerRect.set(pill)
            } else {
                collapsedTimerRect.set(RectF(pill.centerX(), pill.top, pill.right, pill.bottom))
            }
        }
        if (musicOn || (musicActive && !hasTextInfo())) {
            collapsedMusicRect.set(
                when {
                    capsule && timer != null -> RectF(pill.left, pill.top, pill.right - dp(66f), pill.bottom)
                    capsule -> pill
                    timer != null -> RectF(pill.left, pill.top, pill.centerX(), pill.bottom)
                    else -> pill
                },
            )
        }

        if (capsule) {
            drawCollapsedCapsule(canvas, pill, cy, musicOn, musicActive, timer)
        } else {
            drawCollapsedNotch(canvas, pill, cy, leftCx, rightCx, side, musicOn, musicActive, timer)
        }
    }

    private fun hasTextInfo(): Boolean = media.hasSession && media.title.isNotEmpty()

    private fun drawCollapsedCapsule(canvas: Canvas, pill: RectF, cy: Float, musicOn: Boolean, musicActive: Boolean, timer: NotchTimer?) {
        val holeW = cutout?.width()?.toFloat() ?: 0f
        val holeCx = cutout?.centerX()?.toFloat() ?: -1f
        val contentL = pill.left + dp(9f)
        val contentR = pill.right - dp(9f)
        val safeL = if (holeW > 0f && holeCx in pill.left..pill.right) max(contentL, holeCx + holeW / 2f + dp(2f)) else contentL
        val safeR = if (holeW > 0f && holeCx in pill.left..pill.right) min(contentR, holeCx - holeW / 2f - dp(2f)) else contentR
        val timerReserve = if (timer != null) dp(58f) else 0f

        if (musicOn) {
            val artSize = pill.height() - dp(12f)
            val art = RectF(contentL, cy - artSize / 2f, contentL + artSize, cy + artSize / 2f)
            val bmp = media.art
            if (bmp != null) drawBitmapCover(canvas, bmp, art, dp(8f), 1f) else drawDefaultArt(canvas, art, dp(8f), 1f)
            val textL = art.right + dp(8f)
            val barsW = dp(24f)
            val textR = max(textL, contentR - timerReserve - barsW)
            val titleText = ellipsize(media.title.ifEmpty { "Music" }, pMedium, textR - textL)
            if (pill.height() >= dp(42f)) {
                pMedium.textSize = sp(11.5f)
                pMedium.color = Color.argb(242, 255, 255, 255)
                canvas.drawText(titleText, textL, cy - dp(1.5f), pMedium)
                pText.textSize = sp(9.5f)
                pText.color = Color.argb(130, 255, 255, 255)
                canvas.drawText(ellipsize(media.artist.ifEmpty { "Playing" }, pText, textR - textL), textL, cy + dp(11f), pText)
            } else {
                pMedium.textSize = sp(11f)
                pMedium.color = Color.argb(240, 255, 255, 255)
                canvas.drawText(titleText, textL, baseline(cy, pMedium), pMedium)
            }
            drawEq(canvas, min(contentR - timerReserve, safeR) - dp(1f), cy - dp(8f), dp(16f), cream, 1f, 1f)
        } else if (musicActive) {
            // Music is playing but the player does not expose its name (no notification access).
            val label = "Music"
            pMedium.textSize = sp(11.5f)
            pMedium.color = Color.argb(240, 255, 255, 255)
            canvas.drawText(label, contentL, baseline(cy, pMedium), pMedium)
            drawEq(canvas, contentR - timerReserve, cy - dp(8f), dp(16f), cream, 1f, 1f)
        }

        if (timer != null) {
            val color = if (timer.stopwatch) green else cream
            val text = timerText(timer, System.currentTimeMillis())
            pMedium.textSize = sp(11.5f)
            pMedium.color = withAlpha(color, if (timer.running) 0.96f else 0.55f)
            val w = pMedium.measureText(text)
            val rightX = contentR
            if (!musicOn && !musicActive) {
                // Timer only: timer glyph on the left, time on the right, name in the middle when there is room.
                drawTimerGlyph(canvas, contentL + dp(8f), cy, dp(10f), withAlpha(color, 0.95f))
                canvas.drawText(text, rightX - w, baseline(cy, pMedium), pMedium)
                val midL = contentL + dp(22f)
                val midR = rightX - w - dp(8f)
                if (midR - midL > dp(24f)) {
                    pText.textSize = sp(10f)
                    pText.color = Color.argb(130, 255, 255, 255)
                    canvas.drawText(ellipsize(timer.title.ifEmpty { if (timer.stopwatch) "Stopwatch" else "Timer" }, pText, midR - midL), safeL + dp(22f), baseline(cy, pText), pText)
                }
            } else {
                canvas.drawText(text, rightX - w, baseline(cy, pMedium), pMedium)
            }
        } else if (!musicOn && !musicActive) {
            drawCollapsedAiState(canvas, pill.centerX(), cy)
        }
    }

    private fun drawCollapsedNotch(
        canvas: Canvas,
        pill: RectF,
        cy: Float,
        leftCx: Float,
        rightCx: Float,
        side: Float,
        musicOn: Boolean,
        musicActive: Boolean,
        timer: NotchTimer?,
    ) {
        val artSize = min(dp(21f), side - dp(6f)).coerceAtLeast(dp(14f))
        if (musicOn) {
            val art = RectF(leftCx - artSize / 2f, cy - artSize / 2f, leftCx + artSize / 2f, cy + artSize / 2f)
            val bmp = media.art
            if (bmp != null) drawBitmapCover(canvas, bmp, art, dp(6f), 1f) else drawDefaultArt(canvas, art, dp(6f), 1f)
        } else if (timer != null) {
            val color = if (timer.stopwatch) green else cream
            drawTimerGlyph(canvas, leftCx, cy, dp(10f), withAlpha(color, if (timer.running) 0.95f else 0.5f))
        }
        if (timer != null) {
            val color = if (timer.stopwatch) green else cream
            pMedium.textSize = sp(10.5f)
            pMedium.color = withAlpha(color, if (timer.running) 0.96f else 0.55f)
            val text = ellipsize(timerText(timer, System.currentTimeMillis()), pMedium, side * 2f - dp(6f))
            canvas.drawText(text, rightCx - pMedium.measureText(text) / 2f, baseline(cy, pMedium), pMedium)
        } else if (musicOn || musicActive) {
            drawEq(canvas, rightCx + dp(9f), cy - dp(8f), dp(16f), cream, 1f, 1f)
        } else {
            drawCollapsedAiState(canvas, rightCx, cy)
        }
    }

    private fun drawCollapsedAiState(canvas: Canvas, cx: Float, cy: Float) {
        val now = SystemClock.uptimeMillis()
        if (phase == "thinking") {
            drawWave(canvas, cx, cy, dp(10f), withAlpha(cream, 0.92f))
        } else if (phase == "done" && now - stateAt < 4000L) {
            drawDotPulse(canvas, cx, cy, cream, now)
        } else if (phase == "error" && now - stateAt < 4000L) {
            drawDotPulse(canvas, cx, cy, red, now)
        }
    }

    /* --------------------------------------------------------------- open */

    private fun drawOpen(canvas: Canvas) {
        val info = pageInfo()
        val panel = info.panel
        val pill = basePillRect()
        val p = progress.coerceIn(0f, 1f)
        val anim = p < 0.999f || collapsing
        val sliding = pageAnim?.isRunning == true
        hotEnabled = !anim && !collapsing && !sliding
        val rect: RectF
        val alpha: Float
        if (!anim) {
            rect = RectF(panel)
            alpha = 1f
        } else {
            val t = easeOut.getInterpolation(p)
            rect = RectF(
                lerp(pill.left, panel.left, t),
                lerp(pill.top, panel.top, t),
                lerp(pill.right, panel.right, t),
                lerp(pill.bottom, panel.bottom, t),
            )
            alpha = ((t - 0.18f) / 0.82f).coerceIn(0f, 1f)
        }
        val attachedNow = config.shape == SHAPE_NOTCH && rect.top <= dp(1f)
        val radius = if (attachedNow) dp(28f) else dp(26f)
        drawPanelShape(canvas, rect, attachedNow, alpha, radius)
        val save = canvas.save()
        val clip = shapePath(rect, attachedNow, radius)
        canvas.clipPath(clip)
        if (alpha > 0.01f) {
            val slideAlpha = alpha * (1f - abs(pageSlide) * 0.85f).coerceIn(0f, 1f)
            val tx = pageSlide * panel.width() * 0.32f
            canvas.save()
            canvas.translate(tx, 0f)
            when (page) {
                PAGE_AI -> drawAiPage(canvas, info, slideAlpha, !anim && !sliding)
                PAGE_SHELF -> drawShelfPage(canvas, info, slideAlpha, !anim && !sliding)
                PAGE_MUSIC -> drawMusicPage(canvas, info, slideAlpha, !anim && !sliding)
                PAGE_TIMER -> drawTimerPage(canvas, info, slideAlpha, !anim && !sliding)
                else -> drawCustomizePage(canvas, info, slideAlpha, !anim && !sliding)
            }
            canvas.restore()
        }
        canvas.restoreToCount(save)
    }

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    /* ------------------------------------------------------------- AI page */

    private fun drawAiPage(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val panel = info.panel
        val pw = panel.width()
        val rowTop = panel.top + info.band
        val rowH = dp(42f)
        val rowCy = rowTop + rowH / 2f
        val nearEdge = panel.right - dp(23f)
        val textLeft = panel.left + dp(44f)
        val textRight = panel.right - dp(48f)
        val now = SystemClock.uptimeMillis()

        val mood = when (phase) {
            "thinking" -> "thinking"
            "done" -> "done"
            "error" -> "error"
            else -> "idle"
        }
        LantasNotchMascot.draw(canvas, panel.left + dp(22f), rowCy, dp(23f), mood, now, now - stateAt, pFill)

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
                pMedium.textSize = sp(13.5f)
                pMedium.color = if (phase == "error") withAlpha(red, 0.95f * alpha) else withAlpha(Color.WHITE, 0.92f * alpha)
                canvas.drawText(ellipsize(line, pMedium, textRight - textLeft), textLeft, baseline(rowCy, pMedium), pMedium)
            }
            if (interactive) {
                addHot(RectF(textLeft, rowTop, textRight, rowTop + rowH)) { openKeyboard() }
            }
        }

        if (phase == "thinking") {
            pFill.color = withAlpha(Color.WHITE, 0.16f * alpha)
            canvas.drawCircle(nearEdge, rowCy, dp(15f), pFill)
            drawStopIcon(canvas, nearEdge, rowCy, dp(8f), withAlpha(Color.WHITE, 0.95f * alpha))
            if (interactive) {
                addHot(RectF(nearEdge - dp(18f), rowCy - dp(18f), nearEdge + dp(18f), rowCy + dp(18f))) { host?.onStopStreaming() }
                addHot(RectF(panel.left + dp(4f), rowTop, panel.left + dp(40f), rowTop + rowH)) { collapse() }
            }
        } else {
            pFill.color = withAlpha(Color.WHITE, 0.14f * alpha)
            canvas.drawCircle(nearEdge, rowCy, dp(15f), pFill)
            drawSendIcon(canvas, nearEdge, rowCy, dp(9f), withAlpha(Color.WHITE, 0.95f * alpha))
            if (interactive) {
                addHot(RectF(nearEdge - dp(18f), rowCy - dp(18f), nearEdge + dp(18f), rowCy + dp(18f))) {
                    if (inputActive) submitInput() else openKeyboard()
                }
                addHot(RectF(panel.left + dp(4f), rowTop, panel.left + dp(40f), rowTop + rowH)) { collapse() }
            }
        }

        val lines = aiReplyLines(pw)
        var y = rowTop + rowH
        if (lines.isNotEmpty()) {
            pText.textSize = sp(12.5f)
            pText.color = withAlpha(Color.WHITE, 0.82f * alpha)
            for (line in lines) {
                canvas.drawText(line, panel.left + dp(17f), y + dp(13f), pText)
                y += dp(17f)
            }
            y += dp(4f)
            if (interactive) {
                addHot(RectF(panel.left, rowTop + rowH, panel.right, y)) { host?.onOpenApp() }
            }
        }

        drawFooter(canvas, info, alpha, interactive, "Swipe for Shelf · tap outside to close")
    }

    private fun drawFooter(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean, hint: String) {
        val panel = info.panel
        val cy = panel.bottom - dp(14f)
        val pages = visiblePages()
        val activeIdx = pages.indexOf(page)
        if (activeIdx >= 0) {
            val widths = FloatArray(pages.size) { if (it == activeIdx) dp(16f) else dp(5f) }
            val gap = dp(6f)
            val total = widths.sum() + gap * (pages.size - 1)
            var x = panel.centerX() - total / 2f
            val h = dp(5f)
            for (i in pages.indices) {
                val r = RectF(x, cy - h / 2f, x + widths[i], cy + h / 2f)
                pFill.color = withAlpha(if (i == activeIdx) cream else Color.argb(88, 255, 255, 255), alpha)
                canvas.drawRoundRect(r, h / 2f, h / 2f, pFill)
                if (interactive && i != activeIdx) {
                    val idx = pages[i]
                    addHot(RectF(x - dp(6f), cy - dp(12f), x + widths[i] + dp(6f), cy + dp(12f))) {
                        if (idx != page) goPage(idx)
                    }
                }
                x += widths[i] + gap
            }
        }
        val now = SystemClock.uptimeMillis()
        if (now < noticeUntil && notice.isNotEmpty()) {
            pMedium.textSize = sp(9.5f)
            pMedium.color = withAlpha(cream, 0.95f * alpha)
            canvas.drawText(ellipsize(notice, pMedium, panel.width() - dp(84f)), panel.left + dp(16f), baseline(cy, pMedium), pMedium)
        } else if (hint.isNotEmpty()) {
            pText.textSize = sp(9f)
            pText.color = Color.argb(112, 255, 255, 255)
            canvas.drawText(ellipsize(hint, pText, panel.width() - dp(84f)), panel.left + dp(16f), baseline(cy, pText), pText)
        }
    }

    /* ---------------------------------------------------- Shelf & Clipboard */

    private fun drawShelfPage(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val contentW = right - left
        var y = panel.top + info.band + dp(6f)

        // Header.
        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, 0.93f * alpha)
        canvas.drawText("Shelf & Clipboard", left, baseline(y + dp(12f), pMedium), pMedium)
        drawTuneIcon(canvas, right - dp(10f), y + dp(12f), dp(9f), withAlpha(Color.WHITE, 0.55f * alpha))
        if (interactive) addHot(RectF(right - dp(28f), y - dp(2f), right + dp(4f), y + dp(26f))) { openCustomizer() }
        y += dp(24f)

        // Clipboard label + Clear.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("CLIPBOARD", left + dp(2f), y + dp(10f), pText)
        if (clips.isNotEmpty()) {
            pMedium.textSize = sp(9.5f)
            pMedium.color = withAlpha(cream, 0.75f * alpha)
            val clear = "Clear"
            val clearX = right - pMedium.measureText(clear)
            canvas.drawText(clear, clearX, y + dp(10f), pMedium)
            if (interactive) addHot(RectF(clearX - dp(10f), y - dp(4f), right + dp(2f), y + dp(16f))) { host?.onClearClips() }
        }
        y += dp(14f)

        if (clips.isEmpty()) {
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
            val msg = if (notificationAccess || true) "Copied text from this phone or your computer shows here." else ""
            canvas.drawText(ellipsize(msg, pText, contentW), left + dp(2f), y + dp(15f), pText)
            y += dp(26f)
        } else {
            for (clip in clips.take(2)) {
                val row = RectF(left, y, right, y + dp(32f))
                val cy = row.centerY()
                drawCard(canvas, row, alpha, dp(10f))
                val phone = clip.source == "phone"
                val chipColor = if (phone) cream else blue
                val chip = RectF(row.left + dp(5f), cy - dp(9f), row.left + dp(49f), cy + dp(9f))
                pFill.color = withAlpha(chipColor, 0.16f * alpha)
                canvas.drawRoundRect(chip, dp(9f), dp(9f), pFill)
                pMedium.textSize = sp(8f)
                pMedium.color = withAlpha(chipColor, 0.95f * alpha)
                val chipLabel = if (phone) "Phone" else "Desktop"
                canvas.drawText(ellipsize(chipLabel, pMedium, chip.width() - dp(4f)).let { chipLabel }, chip.centerX() - pMedium.measureText(chipLabel) / 2f, baseline(cy, pMedium), pMedium)
                pText.textSize = sp(11.5f)
                pText.color = withAlpha(Color.WHITE, 0.88f * alpha)
                val textL = chip.right + dp(8f)
                val textR = row.right - dp(30f)
                canvas.drawText(ellipsize(clip.text.replace(Regex("\\s+"), " ").trim(), pText, textR - textL), textL, baseline(cy, pText), pText)
                val xCx = row.right - dp(14f)
                pText.textSize = sp(15f)
                pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
                canvas.drawText("×", xCx - pText.measureText("×") / 2f, baseline(cy, pText), pText)
                val clipId = clip.id
                if (interactive) {
                    addHot(RectF(row.left, row.top, row.right - dp(28f), row.bottom)) { useClipPrompt(clip) }
                    addHot(RectF(xCx - dp(14f), cy - dp(15f), xCx + dp(14f), cy + dp(15f))) { host?.onDeleteClip(clipId) }
                }
                y += dp(36f)
            }
        }
        y += dp(8f)

        // Shelf label with source legend.
        pMedium.textSize = sp(9.5f)
        pMedium.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("SHELF", left + dp(2f), y + dp(10f), pMedium)
        pText.textSize = sp(8.5f)
        pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
        val legend = "● Phone   ● Desktop"
        val legendX = right - pText.measureText(legend)
        val dotPhoneX = legendX + pText.measureText("● ") / 2f
        val dotDeskX = legendX + pText.measureText("● Phone   ● ") / 2f
        pFill.color = withAlpha(cream, 0.9f * alpha)
        canvas.drawCircle(dotPhoneX, y + dp(7f), dp(2.4f), pFill)
        pFill.color = withAlpha(blue, 0.9f * alpha)
        canvas.drawCircle(dotDeskX, y + dp(7f), dp(2.4f), pFill)
        pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
        val phoneWordX = legendX + pText.measureText("● ")
        val deskWordX = legendX + pText.measureText("● Phone   ● ")
        canvas.drawText("Phone", phoneWordX, y + dp(10f), pText)
        canvas.drawText("Desktop", deskWordX, y + dp(10f), pText)
        y += dp(20f)

        val rows = shelfGridRows()
        if (rows == 0) {
            pText.textSize = sp(10.5f)
            pText.color = withAlpha(Color.WHITE, 0.5f * alpha)
            val msg1 = "Nothing yet. Share a photo or file to Lantas"
            val msg2 = "and it saves to your Shelf."
            canvas.drawText(msg1, panel.centerX() - pText.measureText(msg1) / 2f, y + dp(12f), pText)
            canvas.drawText(msg2, panel.centerX() - pText.measureText(msg2) / 2f, y + dp(26f), pText)
        } else {
            val cols = 4
            val gap = dp(6f)
            val cellW = (contentW - gap * (cols - 1)) / cols
            val rowH = dp(56f)
            val thumbSize = min(dp(36f), cellW - dp(12f))
            for ((i, item) in shelf.take(rows * cols).withIndex()) {
                val col = i % cols
                val row = i / cols
                val cellLeft = left + col * (cellW + gap)
                val cellTop = y + row * rowH
                val cell = RectF(cellLeft, cellTop, cellLeft + cellW, cellTop + rowH - dp(3f))
                drawCard(canvas, cell, alpha, dp(12f))
                val thumb = RectF(cellLeft + (cellW - thumbSize) / 2f, cellTop + dp(4f), cellLeft + (cellW + thumbSize) / 2f, cellTop + dp(4f) + thumbSize)
                val file = File(item.path)
                if (isImageFile(file)) {
                    val bmp = thumbFor(item)
                    if (bmp != null) {
                        drawBitmapCover(canvas, bmp, thumb, dp(8f), alpha)
                    } else {
                        pFill.color = withAlpha(Color.WHITE, 0.08f * alpha)
                        canvas.drawRoundRect(thumb, dp(8f), dp(8f), pFill)
                        drawImageGlyph(canvas, thumb.centerX(), thumb.centerY(), dp(12f), withAlpha(Color.WHITE, 0.4f * alpha))
                    }
                } else {
                    pFill.color = withAlpha(Color.WHITE, 0.05f * alpha)
                    canvas.drawRoundRect(thumb, dp(8f), dp(8f), pFill)
                    drawFileIcon(canvas, file, thumb.centerX(), thumb.centerY(), alpha, dp(22f))
                }
                pText.textSize = sp(8.5f)
                pText.color = withAlpha(Color.WHITE, 0.72f * alpha)
                val name = ellipsize(item.name, pText, cellW - dp(6f))
                canvas.drawText(name, cellLeft + (cellW - pText.measureText(name)) / 2f, cellTop + dp(51f), pText)
                // Source dot.
                pFill.color = withAlpha(if (item.source == "phone") cream else blue, 0.95f * alpha)
                canvas.drawCircle(cell.left + dp(8f), cell.top + dp(8f), dp(2.4f), pFill)
                // Delete badge.
                val bx = cell.right - dp(9f)
                val by = cell.top + dp(9f)
                pFill.color = Color.argb((190 * alpha).toInt().coerceIn(0, 255), 24, 24, 28)
                canvas.drawCircle(bx, by, dp(8f), pFill)
                pText.textSize = sp(10.5f)
                pText.color = withAlpha(Color.WHITE, 0.85f * alpha)
                canvas.drawText("×", bx - pText.measureText("×") / 2f, baseline(by, pText), pText)
                val itemId = item.id
                if (interactive) {
                    addHot(RectF(cellLeft, cellTop + dp(12f), cellLeft + cellW, cellTop + rowH - dp(3f))) { host?.onOpenFile(file) }
                    addHot(RectF(bx - dp(13f), by - dp(13f), bx + dp(13f), by + dp(13f))) { host?.onDeleteShelf(itemId) }
                }
            }
        }

        drawFooter(canvas, info, alpha, interactive, "Tap a clip to use it · × deletes")
    }

    /* ----------------------------------------------------------- music page */

    private fun drawMusicPage(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val start = panel.top + info.band + dp(8f)

        val artSize = dp(86f)
        val art = RectF(left, start + dp(8f), left + artSize, start + dp(8f) + artSize)
        val bmp = media.art
        if (bmp != null) drawBitmapCover(canvas, bmp, art, dp(18f), alpha) else drawDefaultArt(canvas, art, dp(18f), alpha)
        // Soft glow ring while playing.
        if (media.playing) {
            pStroke.color = withAlpha(cream, 0.22f * alpha)
            pStroke.strokeWidth = dp(1.2f)
            pStroke.pathEffect = null
            val glow = RectF(art.left - dp(3f), art.top - dp(3f), art.right + dp(3f), art.bottom + dp(3f))
            canvas.drawRoundRect(glow, dp(21f), dp(21f), pStroke)
        }

        val colL = art.right + dp(14f)
        val colR = right
        pMedium.textSize = sp(14.5f)
        pMedium.color = withAlpha(Color.WHITE, 0.95f * alpha)
        canvas.drawText(ellipsize(media.title.ifEmpty { "Music" }, pMedium, colR - colL - dp(24f)), colL, art.top + dp(14f), pMedium)
        pText.textSize = sp(11.5f)
        pText.color = withAlpha(Color.WHITE, 0.55f * alpha)
        canvas.drawText(ellipsize(media.artist.ifEmpty { "Playing" }, pText, colR - colL - dp(24f)), colL, art.top + dp(32f), pText)
        drawEq(canvas, colR, art.top + dp(2f), dp(14f), cream, if (media.playing) 1f else 0.35f, alpha)

        // Wavy seek bar.
        val dur = media.durationMs
        val pos = currentPositionMs()
        val frac = if (dur > 0L) (pos.toFloat() / dur.toFloat()).coerceIn(0f, 1f) else 0f
        drawWavyProgress(canvas, colL, colR, art.top + dp(63f), dp(22f), frac, alpha, media.playing)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText(formatTime(pos), colL, art.top + dp(91f), pText)
        val total = formatTime(dur)
        canvas.drawText(total, colR - pText.measureText(total), art.top + dp(91f), pText)

        // Divider.
        pStroke.color = withAlpha(Color.WHITE, 0.07f * alpha)
        pStroke.strokeWidth = dp(0.8f)
        pStroke.pathEffect = null
        canvas.drawLine(left, start + dp(106f), right, start + dp(106f), pStroke)

        // Controls.
        val cy = start + dp(132f)
        val prevCx = panel.centerX() - dp(66f)
        val playCx = panel.centerX()
        val nextCx = panel.centerX() + dp(66f)
        drawTransport(canvas, 0, prevCx, cy, dp(11f), withAlpha(Color.WHITE, 0.85f * alpha))
        pFill.color = withAlpha(cream, alpha)
        canvas.drawCircle(playCx, cy, dp(21f), pFill)
        drawTransport(canvas, if (media.playing) 3 else 1, playCx, cy, dp(12f), withAlpha(ink, alpha))
        drawTransport(canvas, 2, nextCx, cy, dp(11f), withAlpha(Color.WHITE, 0.85f * alpha))
        if (interactive) {
            addHot(RectF(prevCx - dp(22f), cy - dp(22f), prevCx + dp(22f), cy + dp(22f))) { host?.onMediaPrev() }
            addHot(RectF(playCx - dp(26f), cy - dp(26f), playCx + dp(26f), cy + dp(26f))) { host?.onMediaPlayPause() }
            addHot(RectF(nextCx - dp(22f), cy - dp(22f), nextCx + dp(22f), cy + dp(22f))) { host?.onMediaNext() }
        }

        drawFooter(canvas, info, alpha, interactive, "Tap the cover in the notch to close · swipe down")
    }

    private fun currentPositionMs(): Long {
        val dur = media.durationMs
        var pos = media.positionMs
        if (media.playing) pos += (SystemClock.elapsedRealtime() - media.fetchedAt).coerceAtLeast(0L)
        if (pos < 0L) pos = 0L
        if (dur > 0L) pos = pos.coerceAtMost(dur)
        return pos
    }

    private fun drawWavyProgress(canvas: Canvas, left: Float, right: Float, cy: Float, height: Float, frac: Float, alpha: Float, playing: Boolean) {
        val w = right - left
        if (w <= 0f) return
        // Faint straight track under the wave.
        pFill.color = withAlpha(Color.WHITE, 0.10f * alpha)
        canvas.drawRoundRect(RectF(left, cy - dp(1f), right, cy + dp(1f)), dp(1f), dp(1f), pFill)
        val t = SystemClock.uptimeMillis() / 1000f
        val amp = height * 0.24f * if (playing) 1f else 0.35f
        val wavelength = dp(22f)
        for (part in 0..1) {
            val startX = if (part == 0) 0f else frac * w
            val endX = if (part == 0) frac * w else w
            if (endX - startX < dp(2f)) continue
            val path = Path()
            var x = startX
            var first = true
            val step = dp(2f).coerceAtLeast(1.5f)
            while (x <= endX + 0.01f) {
                val local = (x / w).coerceIn(0f, 1f)
                val env = 0.62f + 0.38f * sin(local * Math.PI).toFloat()
                val phase = t * 3.0f + (x / wavelength) * 2f * Math.PI.toFloat()
                val y = cy + sin(phase) * amp * env
                if (first) {
                    path.moveTo(left + x, y)
                    first = false
                } else {
                    path.lineTo(left + x, y)
                }
                x += step
            }
            pStroke.color = if (part == 0) withAlpha(cream, 0.95f * alpha) else withAlpha(Color.WHITE, 0.22f * alpha)
            pStroke.strokeWidth = dp(1.7f)
            pStroke.pathEffect = null
            canvas.drawPath(path, pStroke)
        }
        val kx = left + frac * w
        pFill.color = withAlpha(cream, alpha)
        canvas.drawCircle(kx, cy, dp(3.4f), pFill)
    }

    private fun drawEq(canvas: Canvas, rightX: Float, topY: Float, height: Float, color: Int, scale: Float, alpha: Float) {
        val t = SystemClock.uptimeMillis() / 1000f
        val barW = dp(2.2f)
        val gap = dp(2.4f)
        val count = 4
        pFill.color = withAlpha(color, 0.95f * alpha)
        for (i in 0 until count) {
            val speed = if (i % 2 == 0) 5.2f else 6.1f
            val wave = abs(sin(t * speed + i * 1.17f))
            val level = (0.28f + 0.72f * wave) * scale
            val h = max(dp(2.5f), height * level.coerceIn(0.18f, 1f))
            val x = rightX - (count - i) * (barW + gap)
            canvas.drawRoundRect(RectF(x, topY + (height - h), x + barW, topY + height), barW / 2f, barW / 2f, pFill)
        }
    }

    private fun formatTime(ms: Long): String {
        val total = (ms.coerceAtLeast(0L)) / 1000L
        val h = total / 3600L
        val m = (total % 3600L) / 60L
        val s = total % 60L
        return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%d:%02d", m, s)
    }

    /* ----------------------------------------------------------- timer page */

    private fun drawTimerPage(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val timer = phoneTimer
        val panel = info.panel
        val cx = panel.centerX()
        val start = panel.top + info.band + dp(10f)
        if (timer == null) {
            drawFooter(canvas, info, alpha, interactive, "No timer is running")
            return
        }
        val ringCy = start + dp(42f)
        val radius = dp(33f)
        pStroke.color = withAlpha(Color.WHITE, 0.12f * alpha)
        pStroke.strokeWidth = dp(4f)
        pStroke.pathEffect = null
        pStroke.strokeCap = Paint.Cap.ROUND
        canvas.drawCircle(cx, ringCy, radius, pStroke)

        val ring = RectF(cx - radius, ringCy - radius, cx + radius, ringCy + radius)
        val now = System.currentTimeMillis()
        val frac: Float
        val ringColor: Int
        if (timer.stopwatch) {
            val elapsed = (if (timer.running) now - timer.anchorMs else timer.anchorMs).coerceAtLeast(0L)
            frac = (elapsed % 60_000L) / 60_000f
            ringColor = green
        } else {
            val remaining = (if (timer.running) timer.anchorMs - now else timer.anchorMs).coerceAtLeast(0L)
            val total = if (timer.totalMs > remaining && timer.totalMs > 0L) timer.totalMs else max(remaining, 1L)
            frac = (remaining.toFloat() / total.toFloat()).coerceIn(0f, 1f)
            ringColor = cream
        }
        pStroke.color = withAlpha(ringColor, if (timer.running) 0.96f * alpha else 0.45f * alpha)
        pStroke.strokeWidth = dp(4f)
        if (frac > 0.001f) {
            canvas.drawArc(ring, -90f, 360f * frac, false, pStroke)
        }
        // Dot at the end of the arc while running.
        if (timer.running && frac > 0.01f) {
            val angle = Math.toRadians((-90f + 360f * frac).toDouble())
            val dx = cx + radius * kotlin.math.cos(angle).toFloat()
            val dy = ringCy + radius * kotlin.math.sin(angle).toFloat()
            pFill.color = withAlpha(ringColor, alpha)
            canvas.drawCircle(dx, dy, dp(3.4f), pFill)
        }

        pMedium.textSize = sp(19f)
        pMedium.color = withAlpha(Color.WHITE, if (timer.running) 0.96f * alpha else 0.62f * alpha)
        val label = timerText(timer, now)
        canvas.drawText(label, cx - pMedium.measureText(label) / 2f, baseline(ringCy, pMedium), pMedium)

        pText.textSize = sp(10.5f)
        pText.color = withAlpha(Color.WHITE, 0.58f * alpha)
        val name = timer.title.ifEmpty { if (timer.stopwatch) "Stopwatch" else "Timer" }
        val sub = buildString {
            append(name)
            if (timer.appLabel.isNotEmpty()) append(" · ").append(timer.appLabel)
            if (!timer.running) append(" · Paused")
        }
        val subText = ellipsize(sub, pText, panel.width() - dp(48f))
        canvas.drawText(subText, cx - pText.measureText(subText) / 2f, ringCy + radius + dp(20f), pText)

        val buttons = timerButtons(timer)
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val gap = dp(6f)
        val btnTop = start + dp(126f)
        val btnH = dp(34f)
        val btnW = ((right - left) - gap * (buttons.size - 1)) / buttons.size
        for ((i, def) in buttons.withIndex()) {
            val r = RectF(left + i * (btnW + gap), btnTop, left + i * (btnW + gap) + btnW, btnTop + btnH)
            val primary = def.first == "pause" || def.first == "resume"
            val danger = def.first == "stop"
            when {
                primary -> {
                    pFill.color = withAlpha(cream, alpha)
                    canvas.drawRoundRect(r, btnH / 2f, btnH / 2f, pFill)
                    pMedium.textSize = sp(11f)
                    pMedium.color = withAlpha(ink, alpha)
                }
                danger -> {
                    pFill.color = withAlpha(red, 0.16f * alpha)
                    canvas.drawRoundRect(r, btnH / 2f, btnH / 2f, pFill)
                    pMedium.textSize = sp(11f)
                    pMedium.color = withAlpha(red, 0.95f * alpha)
                }
                else -> {
                    pFill.color = withAlpha(Color.WHITE, 0.09f * alpha)
                    canvas.drawRoundRect(r, btnH / 2f, btnH / 2f, pFill)
                    pMedium.textSize = sp(11f)
                    pMedium.color = withAlpha(Color.WHITE, 0.9f * alpha)
                }
            }
            canvas.drawText(def.second, r.centerX() - pMedium.measureText(def.second) / 2f, baseline(r.centerY(), pMedium), pMedium)
            val kind = def.first
            if (interactive) {
                addHot(r) { host?.onTimerAction(kind) }
            }
        }

        drawFooter(canvas, info, alpha, interactive, if (timer.appLabel.isNotEmpty()) "From ${timer.appLabel} · swipes stay on the phone" else "Phone Clock timer")
    }

    /* -------------------------------------------------------- customizer */

    private fun drawCustomizePage(canvas: Canvas, info: PageInfo, alpha: Float, interactive: Boolean) {
        val panel = info.panel
        val left = panel.left + dp(16f)
        val right = panel.right - dp(16f)
        val contentW = right - left
        val start = panel.top + info.band + dp(4f)

        pMedium.textSize = sp(13f)
        pMedium.color = withAlpha(Color.WHITE, 0.93f * alpha)
        canvas.drawText("Customize", left, baseline(start + dp(13f), pMedium), pMedium)
        val done = RectF(right - dp(54f), start + dp(1f), right, start + dp(25f))
        drawPill(canvas, done, "Done", alpha, true, 10.5f)
        if (interactive) addHot(done) { goPage(PAGE_AI) }
        var y = start + dp(26f)

        // Look row.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Look", left, y + dp(10f), pText)
        y += dp(14f)
        val styleNames = listOf("Black", "Graphite", "Frosted", "Outlined", "Lantas")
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
                pStroke.pathEffect = null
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
            if (pText.measureText(label) > avail) pText.textSize = sp(7.8f)
            canvas.drawText(label, r.left + dp(16f), baseline(r.centerY(), pText), pText)
            val idx = i
            if (interactive) addHot(r) { updateConfig(config.copy(style = idx)) }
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
            if (interactive) addHot(r) { updateConfig(config.copy(size = idx)) }
        }
        y += styleH + dp(6f)

        // Shape row: hanging notch or floating capsule.
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.45f * alpha)
        canvas.drawText("Shape", left, y + dp(10f), pText)
        y += dp(14f)
        val shapeNames = listOf("Notch", "Capsule")
        val shapeW = (contentW - styleGap) / 2f
        for (i in shapeNames.indices) {
            val r = RectF(left + i * (shapeW + styleGap), y, left + i * (shapeW + styleGap) + shapeW, y + styleH)
            val selected = config.shape == i
            pFill.color = withAlpha(Color.WHITE, (if (selected) 0.18f else 0.055f) * alpha)
            canvas.drawRoundRect(r, dp(10f), dp(10f), pFill)
            if (selected) {
                pStroke.color = withAlpha(cream, 0.8f * alpha)
                pStroke.strokeWidth = dp(1f)
                canvas.drawRoundRect(r, dp(10f), dp(10f), pStroke)
            }
            val iconColor = withAlpha(cream, if (selected) 0.95f * alpha else 0.6f * alpha)
            pFill.color = iconColor
            val gx = r.left + dp(12f)
            val gy = r.centerY()
            if (i == 0) {
                val notchPath = Path().apply {
                    moveTo(gx, gy - dp(6f))
                    lineTo(gx + dp(18f), gy - dp(6f))
                    lineTo(gx + dp(18f), gy + dp(1f))
                    quadTo(gx + dp(18f), gy + dp(6f), gx + dp(13f), gy + dp(6f))
                    lineTo(gx + dp(5f), gy + dp(6f))
                    quadTo(gx, gy + dp(6f), gx, gy + dp(1f))
                    close()
                }
                canvas.drawPath(notchPath, pFill)
            } else {
                canvas.drawRoundRect(RectF(gx + dp(1f), gy - dp(4f), gx + dp(17f), gy + dp(4f)), dp(4f), dp(4f), pFill)
            }
            pMedium.textSize = sp(10.5f)
            pMedium.color = withAlpha(Color.WHITE, (if (selected) 0.95f else 0.62f) * alpha)
            val label = shapeNames[i]
            canvas.drawText(label, gx + dp(26f), baseline(r.centerY(), pMedium), pMedium)
            val idx = i
            if (interactive) addHot(r) { updateConfig(config.copy(shape = idx)) }
        }
        y += styleH + dp(6f)

        // Hidden toggle.
        val hiddenRow = RectF(left, y, right, y + dp(46f))
        pMedium.textSize = sp(12f)
        pMedium.color = withAlpha(Color.WHITE, 0.92f * alpha)
        canvas.drawText("Hidden at rest", hiddenRow.left, hiddenRow.top + dp(17f), pMedium)
        pText.textSize = sp(9.5f)
        pText.color = withAlpha(Color.WHITE, 0.42f * alpha)
        canvas.drawText(ellipsize("Tap the camera to open. Music and timers still show.", pText, contentW - dp(54f)), hiddenRow.left, hiddenRow.top + dp(33f), pText)
        drawSwitch(canvas, right, hiddenRow.top + dp(20f), config.hidden, alpha)
        if (interactive) addHot(hiddenRow) { updateConfig(config.copy(hidden = !config.hidden)) }
        y += dp(48f)

        // Move / reset.
        val halfW = (contentW - dp(8f)) / 2f
        val placeBtn = RectF(left, y, left + halfW, y + dp(36f))
        drawPill(canvas, placeBtn, "Place notch…", alpha, true, 11f)
        if (interactive) addHot(placeBtn) { startPlacement() }
        val resetBtn = RectF(left + halfW + dp(8f), y, right, y + dp(36f))
        drawPill(canvas, resetBtn, "Reset position", alpha, false, 11f)
        if (interactive) addHot(resetBtn) { updateConfig(config.copy(offX = 0f, offY = 0f)) }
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
        val sub = if (config.shape == SHAPE_CAPSULE) "Move the capsule to where you can reach it" else "Tap the camera or this placed spot to open"
        canvas.drawText(sub, screenW / 2f - pText.measureText(sub) / 2f, statusBarPx + dp(70f), pText)

        val pill = basePillRect()
        drawCollapsedShape(canvas, pill, 1f)
        pStroke.color = withAlpha(cream, 0.9f)
        pStroke.strokeWidth = dp(1.4f)
        pStroke.pathEffect = android.graphics.DashPathEffect(floatArrayOf(dp(5f), dp(4f)), 0f)
        val guide = RectF(pill.left - dp(8f), (pill.top - dp(8f)).coerceAtLeast(dp(1f)), pill.right + dp(8f), pill.bottom + dp(8f))
        val guideR = if (isAttachedToTop(pill)) dp(18f) else pill.height() / 2f + dp(8f)
        canvas.drawRoundRect(guide, guideR, guideR, pStroke)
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

    /* --------------------------------------------------------- primitives */

    private fun drawCard(canvas: Canvas, r: RectF, alpha: Float, radius: Float) {
        pFill.color = withAlpha(Color.WHITE, 0.06f * alpha)
        canvas.drawRoundRect(r, radius, radius, pFill)
        pStroke.color = withAlpha(Color.WHITE, 0.05f * alpha)
        pStroke.strokeWidth = dp(0.7f)
        pStroke.pathEffect = null
        canvas.drawRoundRect(r, radius, radius, pStroke)
    }

    private fun drawPill(canvas: Canvas, rect: RectF, label: String, alpha: Float, primary: Boolean, textSize: Float) {
        if (primary) {
            pFill.color = withAlpha(cream, alpha)
            canvas.drawRoundRect(rect, rect.height() / 2f, rect.height() / 2f, pFill)
            pMedium.textSize = sp(textSize)
            pMedium.color = withAlpha(ink, alpha)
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
        pFill.color = if (on) withAlpha(ink, alpha) else withAlpha(Color.WHITE, 0.9f * alpha)
        canvas.drawCircle(cx, centerY, h / 2f - dp(2.5f), pFill)
    }

    private fun drawWave(canvas: Canvas, cx: Float, cy: Float, height: Float, color: Int) {
        val t = SystemClock.uptimeMillis() / 1000f
        val barW = max(dp(2f), height * 0.18f)
        val gap = barW * 0.85f
        pFill.color = color
        for (i in 0 until 4) {
            val wave = abs(sin(t * 6.2f + i * 0.9f))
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
        pStroke.pathEffect = null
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
        pStroke.pathEffect = null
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

    private fun drawTimerGlyph(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        val r = size / 2f
        pStroke.color = color
        pStroke.strokeWidth = dp(1.5f)
        pStroke.pathEffect = null
        canvas.drawCircle(cx, cy + dp(1f), r * 0.82f, pStroke)
        canvas.drawLine(cx - r * 0.32f, cy - r * 0.72f, cx + r * 0.32f, cy - r * 0.72f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx, cy - r * 0.28f, pStroke)
        canvas.drawLine(cx, cy + dp(1f), cx + r * 0.34f, cy + dp(1f) + r * 0.18f, pStroke)
    }

    private fun drawImageGlyph(canvas: Canvas, cx: Float, cy: Float, size: Float, color: Int) {
        pStroke.color = color
        pStroke.strokeWidth = dp(1.4f)
        pStroke.pathEffect = null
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
            "jpg", "jpeg", "png", "webp", "gif", "bmp", "heic" -> "IMG" to Color.parseColor("#8AB4F8")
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
        pStroke.pathEffect = null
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

    /* -------------------------------------------------------------- shelf thumb */

    private fun isImageFile(f: File): Boolean {
        return when (f.extension.lowercase()) {
            "jpg", "jpeg", "png", "webp", "gif", "bmp", "heic" -> true
            else -> false
        }
    }

    private fun thumbFor(item: NotchShelfItem): Bitmap? {
        val file = File(item.path)
        val key = item.id + ":" + item.path + ":" + item.size
        if (thumbCache.containsKey(key)) return thumbCache[key]
        if (thumbLoading.add(key)) {
            Thread {
                val bmp = decodeThumb(file)
                handler.post {
                    thumbCache[key] = bmp
                    if (expanded && page == PAGE_SHELF) invalidate()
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
            while (longSide / (sample * 2) >= 200) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            val bmp = BitmapFactory.decodeFile(file.absolutePath, opts) ?: return null
            val side = max(bmp.width, bmp.height)
            if (side > 220) {
                val ratio = 220f / side
                Bitmap.createScaledBitmap(bmp, max(1, (bmp.width * ratio).toInt()), max(1, (bmp.height * ratio).toInt()), true)
            } else {
                bmp
            }
        } catch (_: Throwable) {
            null
        }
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
        const val SHAPE_NOTCH = 0
        const val SHAPE_CAPSULE = 1

        const val PAGE_AI = 0
        const val PAGE_SHELF = 1
        const val PAGE_MUSIC = 2
        const val PAGE_TIMER = 3
        const val PAGE_CUSTOMIZE = 4
    }
}
