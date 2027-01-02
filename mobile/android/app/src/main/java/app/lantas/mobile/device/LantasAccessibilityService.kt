// The screen reader and gesture layer follow OpenPhoneUse
// (https://github.com/joungminsung/OpenPhoneUse, MIT License, Copyright (c) 2026 joungminsung).
// Adapted for Lantas: the assistant stays in the Lantas app; the service only reads the screen
// and performs one step when the user's assistant asks for it.

package app.lantas.mobile.device

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.accessibilityservice.GestureDescription
import android.annotation.TargetApi
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class LantasAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Lantas reads the screen when the assistant asks; events are not collected.
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    /* ------------------------------------------------------------ screen */

    /**
     * Reads every window except the keyboard and Lantas itself into the OpenPhoneUse
     * UiNode model. Hidden windows are skipped and the read stops after [maxNodes].
     */
    internal fun readSnapshot(maxNodes: Int = 1200): ScreenSnapshot {
        val metrics = resources.displayMetrics
        val width = metrics.widthPixels
        val height = metrics.heightPixels
        val wins = try {
            windows
        } catch (_: Throwable) {
            emptyList()
        }
        val appRoots = ArrayList<UiNode>()
        val otherRoots = ArrayList<UiNode>()
        val systemIds = HashSet<Int>()
        var activePackage: String? = null
        var firstAppPackage: String? = null
        var ownApp = false
        var ownActive = false
        var activeIsSystem = false
        var keyboard = false
        val counter = intArrayOf(0)
        for (w in wins) {
            when (w.type) {
                AccessibilityWindowInfo.TYPE_INPUT_METHOD -> {
                    keyboard = true
                    continue
                }
                AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY -> continue
            }
            val root = try {
                w.root
            } catch (_: Throwable) {
                null
            } ?: continue
            val pkg = root.packageName?.toString()
            val isApp = w.type == AccessibilityWindowInfo.TYPE_APPLICATION
            if (isOwnWindow(pkg)) {
                if (isApp) ownApp = true
                if (w.isActive) ownActive = true
                continue
            }
            if (w.isActive && activePackage == null) {
                activePackage = pkg
                activeIsSystem = !isApp
            }
            if (isApp && firstAppPackage == null) firstAppPackage = pkg
            val node = convert(root, w.id, emptyList(), counter, maxNodes) ?: continue
            if (isApp) appRoots.add(node) else {
                otherRoots.add(node)
                systemIds.add(w.id)
            }
        }
        if (ownActive) {
            // Lantas itself is in front. Never describe the app behind it as if it
            // were on screen: the assistant must open the target app first.
            return ScreenSnapshot(
                packageName = this.packageName,
                displayWidth = width,
                displayHeight = height,
                roots = emptyList(),
                keyboardVisible = keyboard,
                density = metrics.density,
                systemWindowIds = emptySet(),
                ownAppInFront = true,
                ownAppVisible = true,
                activeIsSystem = false,
                truncated = false,
            )
        }
        val packageName = activePackage ?: firstAppPackage
        return ScreenSnapshot(
            packageName = packageName,
            displayWidth = width,
            displayHeight = height,
            roots = appRoots + otherRoots,
            keyboardVisible = keyboard,
            density = metrics.density,
            systemWindowIds = systemIds,
            ownAppInFront = false,
            ownAppVisible = ownApp,
            activeIsSystem = activeIsSystem,
            truncated = counter[0] >= maxNodes,
        )
    }

    private fun isOwnWindow(pkg: String?): Boolean = pkg == packageName

    private fun convert(
        n: AccessibilityNodeInfo,
        windowId: Int,
        path: List<Int>,
        counter: IntArray,
        maxNodes: Int,
    ): UiNode? {
        if (counter[0] >= maxNodes) return null
        counter[0] += 1
        val r = Rect()
        try {
            n.getBoundsInScreen(r)
        } catch (_: Throwable) {
            return null
        }
        val bounds = Bounds(r.left, r.top, r.right, r.bottom)
        val children = ArrayList<UiNode>()
        val count = try {
            n.childCount
        } catch (_: Throwable) {
            0
        }
        if (bounds.right > 0 && bounds.bottom > 0) {
            for (i in 0 until count) {
                if (counter[0] >= maxNodes) break
                val child = try {
                    n.getChild(i)
                } catch (_: Throwable) {
                    null
                } ?: continue
                val node = convert(child, windowId, path + i, counter, maxNodes) ?: break
                children.add(node)
            }
        }
        val hint = if (Build.VERSION.SDK_INT >= 26) {
            try {
                n.hintText?.toString()
            } catch (_: Throwable) {
                null
            }
        } else null
        return UiNode(
            windowId = windowId,
            path = path,
            className = try { n.className?.toString() } catch (_: Throwable) { null },
            text = try { n.text?.toString() } catch (_: Throwable) { null },
            contentDescription = try { n.contentDescription?.toString() } catch (_: Throwable) { null },
            hint = hint,
            showingHint = if (Build.VERSION.SDK_INT >= 26) {
                try { n.isShowingHintText } catch (_: Throwable) { false }
            } else false,
            heading = if (Build.VERSION.SDK_INT >= 28) {
                try { n.isHeading } catch (_: Throwable) { false }
            } else false,
            viewId = try { n.viewIdResourceName } catch (_: Throwable) { null },
            bounds = bounds,
            clickable = n.isClickable,
            longClickable = n.isLongClickable,
            editable = n.isEditable,
            scrollable = n.isScrollable,
            checkable = n.isCheckable,
            checked = try { n.isChecked } catch (_: Throwable) { false },
            enabled = n.isEnabled,
            focused = n.isFocused,
            selected = n.isSelected,
            password = n.isPassword,
            visibleToUser = try { n.isVisibleToUser } catch (_: Throwable) { true },
            hasRange = try { n.rangeInfo != null } catch (_: Throwable) { false },
            children = children,
        )
    }

    /* ------------------------------------------------------------- text */

    private fun normalize(raw: String): String =
        raw.replace(Regex("\\s+"), " ").trim().replace('"', '\'')

    private fun roleOf(n: UiNode): String {
        val simple = (n.className ?: "View").substringAfterLast('.')
        return when {
            n.editable -> "EditText"
            simple.contains("Switch") -> "Switch"
            simple.contains("CheckBox") || simple.contains("Toggle") -> "CheckBox"
            simple.endsWith("Button") -> "Button"
            simple.contains("ImageView") -> "Image"
            simple.contains("TextView") -> "Text"
            simple.isNotEmpty() -> simple
            else -> "View"
        }
    }

    /**
     * One compact line per element, in the OpenPhoneUse style:
     *   [3] Button "Search" (540,212) clickable
     * Element numbers and center points are what the assistant acts on.
     */
    internal fun screenText(snap: ScreenSnapshot): String {
        val sb = StringBuilder()
        sb.append("Screen: ").append(snap.packageName ?: "unknown")
        sb.append(" (").append(snap.displayWidth).append("x").append(snap.displayHeight).append(")")
        if (snap.keyboardVisible) sb.append(" · keyboard open")
        sb.append('\n')
        val appRoots = snap.roots.filter { it.windowId !in snap.systemWindowIds }
        val roots = if (appRoots.isNotEmpty()) appRoots else snap.roots
        val limit = 120
        val elements = ArrayList<String>()
        var hidden = 0

        fun walk(n: UiNode, depth: Int) {
            if (elements.size >= limit || depth > 80) return
            val b = n.bounds.clippedTo(snap.displayWidth, snap.displayHeight)
            val onScreen = !b.isEmpty && n.visibleToUser
            val rawLabel = when {
                n.password -> null
                !n.text.isNullOrBlank() -> n.text
                !n.contentDescription.isNullOrBlank() -> n.contentDescription
                n.showingHint && !n.hint.isNullOrBlank() -> n.hint
                else -> null
            }
            val label = rawLabel?.let { normalize(it) }?.take(90)?.takeIf { it.isNotEmpty() }
            val actionable = n.isActionable
            if (onScreen && (actionable || label != null) && (label != null || n.editable || n.checkable || n.scrollable)) {
                val flags = ArrayList<String>()
                if (actionable) flags.add("clickable")
                if (n.editable) flags.add("editable")
                if (n.checkable) flags.add(if (n.checked) "checked" else "unchecked")
                if (n.scrollable) flags.add("scrollable")
                if (n.focused) flags.add("focused")
                if (n.selected) flags.add("selected")
                if (!n.enabled) flags.add("disabled")
                if (n.password) flags.add("password")
                val text = when {
                    label != null -> "\"$label\""
                    n.password -> "(password field)"
                    else -> ""
                }
                val line = buildString {
                    append('[').append(elements.size + 1).append("] ")
                    append(roleOf(n)).append(' ')
                    if (text.isNotEmpty()) append(text).append(' ')
                    append('(').append(b.centerX).append(',').append(b.centerY).append(')')
                    if (flags.isNotEmpty()) append(' ').append(flags.joinToString(" "))
                }
                elements.add(line)
            } else if (onScreen && !actionable && label == null) {
                // Layout containers carry nothing to read.
            } else if (!onScreen) {
                hidden += 1
            }
            for (c in n.children) walk(c, depth + 1)
        }
        for (root in roots) walk(root, 0)
        if (elements.isEmpty()) {
            sb.append("No readable controls on the screen. Open the app or page you want, then read again.\n")
        } else {
            sb.append(elements.joinToString("\n")).append('\n')
        }
        if (snap.truncated || elements.size >= limit) {
            sb.append("(more items are below; scroll and read again)\n")
        }
        return sb.toString().trim()
    }

    /* ---------------------------------------------------------- gestures */

    private fun gesture(builder: GestureDescription.Builder): Boolean {
        val latch = CountDownLatch(1)
        val ok = AtomicReference(false)
        Handler(Looper.getMainLooper()).post {
            try {
                ok.set(dispatchGesture(builder.build(), null, null))
            } catch (_: Throwable) {
                ok.set(false)
            }
            latch.countDown()
        }
        latch.await(2, TimeUnit.SECONDS)
        return ok.get()
    }

    internal fun tap(x: Float, y: Float, holdMs: Long = 40): Boolean {
        val path = Path().apply { moveTo(x.coerceAtLeast(0f), y.coerceAtLeast(0f)) }
        val stroke = GestureDescription.StrokeDescription(path, 0, holdMs.coerceIn(1, 5000))
        return gesture(GestureDescription.Builder().addStroke(stroke))
    }

    internal fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long): Boolean {
        val path = Path().apply {
            moveTo(x1.coerceAtLeast(0f), y1.coerceAtLeast(0f))
            lineTo(x2.coerceAtLeast(0f), y2.coerceAtLeast(0f))
        }
        val stroke = GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(60, 3000))
        return gesture(GestureDescription.Builder().addStroke(stroke))
    }

    /* ----------------------------------------------------------- nodes */

    private fun hasText(n: AccessibilityNodeInfo, query: String): Int {
        val parts = ArrayList<String>()
        try { n.text?.toString()?.let { parts.add(it) } } catch (_: Throwable) {}
        try { n.contentDescription?.toString()?.let { parts.add(it) } } catch (_: Throwable) {}
        if (Build.VERSION.SDK_INT >= 26) {
            try { n.hintText?.toString()?.let { parts.add(it) } } catch (_: Throwable) {}
        }
        val joined = normalize(parts.joinToString(" "))
        if (joined.isEmpty()) return 0
        return when {
            joined == query -> 4
            joined.startsWith(query) -> 3
            joined.contains(query) -> 2
            else -> 0
        }
    }

    private fun nearestClickable(n: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var cur: AccessibilityNodeInfo? = n
        var steps = 0
        while (cur != null && steps < 5) {
            if (cur.isClickable && !cur.isEditable) return cur
            cur = try { cur.parent } catch (_: Throwable) { null }
            steps += 1
        }
        return null
    }

    /**
     * Finds the control whose text, description or hint matches [query]. Prefers an
     * exact match and a clickable target, the same rule OpenPhoneUse uses (NodeMatch).
     */
    internal fun tapText(query: String): Pair<Boolean, String> {
        val q = normalize(query).lowercase()
        if (q.isEmpty()) return false to "Give the text of the control to tap."
        var bestNode: AccessibilityNodeInfo? = null
        var bestClick: AccessibilityNodeInfo? = null
        var bestScore = 0
        var bestLabel = ""
        val roots = ArrayList<AccessibilityNodeInfo>()
        try {
            windows.forEach { w ->
                when (w.type) {
                    AccessibilityWindowInfo.TYPE_INPUT_METHOD, AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY -> return@forEach
                    else -> {
                        val root = w.root
                        if (root != null && !isOwnWindow(root.packageName?.toString())) roots.add(root)
                    }
                }
            }
        } catch (_: Throwable) {}
        try {
            val activeRoot = rootInActiveWindow
            if (activeRoot != null && !isOwnWindow(activeRoot.packageName?.toString())) roots.add(activeRoot)
        } catch (_: Throwable) {}
        val seen = HashSet<Int>()

        fun scoreOf(n: AccessibilityNodeInfo): Int {
            val raw = listOfNotNull(
                try { n.text?.toString() } catch (_: Throwable) { null },
                try { n.contentDescription?.toString() } catch (_: Throwable) { null },
                if (Build.VERSION.SDK_INT >= 26) try { n.hintText?.toString() } catch (_: Throwable) { null } else null,
            ).joinToString(" ")
            val t = normalize(raw).lowercase()
            if (t.isEmpty()) return 0
            return when {
                t == q -> 4
                t.startsWith(q) -> 3
                t.contains(q) -> 2
                else -> 0
            }
        }

        fun visit(n: AccessibilityNodeInfo, depth: Int) {
            if (depth > 60) return
            val key = System.identityHashCode(n)
            if (!seen.add(key)) return
            val base = scoreOf(n)
            if (base > 0) {
                val click = nearestClickable(n)
                var score = base
                if (click != null) score += 6
                if (n.isEditable) score += 1
                if (n.isVisibleToUser) score += 1
                if (score > bestScore) {
                    bestScore = score
                    bestNode = n
                    bestClick = click
                    bestLabel = (try { n.text?.toString() } catch (_: Throwable) { null })
                        ?: (try { n.contentDescription?.toString() } catch (_: Throwable) { null })
                        ?: query
                }
            }
            val count = try { n.childCount } catch (_: Throwable) { 0 }
            for (i in 0 until count) {
                val c = try { n.getChild(i) } catch (_: Throwable) { null } ?: continue
                visit(c, depth + 1)
            }
        }
        for (root in roots) visit(root, 0)
        val click = bestClick ?: bestNode ?: return false to "No control with \"$query\" is on the screen."
        try {
            if (click.isEditable) {
                // An editable field: focus it; typing comes next.
                click.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                val r = Rect()
                click.getBoundsInScreen(r)
                if (!r.isEmpty) {
                    tap((r.left + r.right) / 2f, (r.top + r.bottom) / 2f)
                    return true to "Tapped the text field \"${normalize(bestLabel).take(40)}\". Use type next."
                }
            }
            if (click.isClickable && click.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true to "Tapped \"${normalize(bestLabel).take(40)}\"."
            }
            val r = Rect()
            click.getBoundsInScreen(r)
            val b = Bounds(r.left, r.top, r.right, r.bottom).clippedTo(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
            if (b.isEmpty) return false to "\"${normalize(bestLabel).take(40)}\" is off the screen. Scroll, then read again."
            if (tap(b.centerX.toFloat(), b.centerY.toFloat())) {
                return true to "Tapped \"${normalize(bestLabel).take(40)}\"."
            }
        } catch (_: Throwable) {
        }
        return false to "Could not tap \"${normalize(bestLabel).take(40)}\". Read the screen and try again."
    }

    private fun findEditable(n: AccessibilityNodeInfo, depth: Int = 0): AccessibilityNodeInfo? {
        if (depth > 40) return null
        if (n.isEditable && n.isVisibleToUser) return n
        val count = try { n.childCount } catch (_: Throwable) { 0 }
        for (i in 0 until count) {
            val c = try { n.getChild(i) } catch (_: Throwable) { null } ?: continue
            findEditable(c, depth + 1)?.let { return it }
        }
        return null
    }

    internal fun typeText(text: String): Pair<Boolean, String> {
        val root = try { rootInActiveWindow } catch (_: Throwable) { null }
        if (root != null && isOwnWindow(root.packageName?.toString())) {
            return false to "Lantas is in front. Open the app you want to type in first."
        }
        val focused = try { root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) } catch (_: Throwable) { null }
        val editable = if (focused != null && focused.isEditable) focused else root?.let { findEditable(it) }
        if (editable == null) {
            return false to "No text field is selected. Tap a text field first, then type."
        }
        try {
            editable.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            }
            val ok = editable.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            return if (ok) true to "Typed ${text.length} characters."
            else false to "This field did not accept the text. Tap it and try again."
        } catch (e: Throwable) {
            return false to "Typing failed: ${e.message ?: "unknown error"}"
        }
    }

    internal fun pressKey(key: String): Pair<Boolean, String> {
        return when (key) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK) to "Pressed Back."
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME) to "Went to the home screen."
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS) to "Opened recent apps."
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS) to "Opened notifications."
            "enter", "done", "search", "go" -> {
                val ok = imeEnter()
                ok to if (ok) "Pressed Enter." else "This screen has no Enter key. Tap the button instead."
            }
            else -> false to "The key \"$key\" is not available. Use back, home, recents, notifications, enter, volume_up, volume_down, media_play_pause, media_next or media_previous."
        }
    }

    @android.annotation.SuppressLint("NewApi")
    private fun imeEnter(): Boolean {
        if (Build.VERSION.SDK_INT < 30) return false
        return try {
            val root = rootInActiveWindow
            if (root != null && isOwnWindow(root.packageName?.toString())) return false
            val focused = root?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: root?.let { findEditable(it) }
            focused?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) ?: false
        } catch (_: Throwable) {
            false
        }
    }

    /* --------------------------------------------------------- screenshot */

    @TargetApi(Build.VERSION_CODES.R)
    private fun screenshotBitmap(): Bitmap? {
        val latch = CountDownLatch(1)
        val out = AtomicReference<Bitmap?>(null)
        Handler(Looper.getMainLooper()).post {
            try {
                takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    mainExecutor,
                    object : TakeScreenshotCallback {
                        override fun onSuccess(result: ScreenshotResult) {
                            try {
                                val buffer = result.hardwareBuffer
                                val bitmap = Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)
                                    ?.copy(Bitmap.Config.ARGB_8888, false)
                                buffer.close()
                                out.set(bitmap)
                            } catch (_: Throwable) {
                                out.set(null)
                            } finally {
                                latch.countDown()
                            }
                        }

                        override fun onFailure(errorCode: Int) {
                            latch.countDown()
                        }
                    },
                )
            } catch (_: Throwable) {
                latch.countDown()
            }
        }
        latch.await(5, TimeUnit.SECONDS)
        return out.get()
    }

    private fun scaleDown(src: Bitmap, maxSide: Int): Bitmap {
        val longSide = maxOf(src.width, src.height)
        if (longSide <= maxSide) return src
        val ratio = maxSide.toFloat() / longSide.toFloat()
        val w = maxOf(1, (src.width * ratio).toInt())
        val h = maxOf(1, (src.height * ratio).toInt())
        return Bitmap.createScaledBitmap(src, w, h, true)
    }

    /** A JPEG of the whole screen as base64, or null when Android will not share it (secure pages). */
    internal fun captureJpeg(maxSide: Int = 1080, quality: Int = 62): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        return try {
            val bitmap = screenshotBitmap() ?: return null
            val scaled = scaleDown(bitmap, maxSide)
            val bytes = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
            Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
        } catch (_: Throwable) {
            null
        }
    }

    companion object {
        @Volatile
        var instance: LantasAccessibilityService? = null
            private set
    }
}
