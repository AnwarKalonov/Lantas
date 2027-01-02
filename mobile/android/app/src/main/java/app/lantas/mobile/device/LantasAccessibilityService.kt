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
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.Display
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class LantasAccessibilityService : AccessibilityService() {

    /** The numbered elements from the last screen read. Actions by index use this list. */
    @Volatile
    private var lastTargets: List<ScreenTarget> = emptyList()

    /**
     * The Lantas notch window, when it is hosted by this accessibility service.
     * TYPE_ACCESSIBILITY_OVERLAY is the one window type a normal app can put
     * over the status bar and camera cutout that still receives taps there.
     */
    private var overlayView: View? = null
    private var overlayManager: WindowManager? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        LantasNotchService.instance?.onAccessibilityChanged(true)
    }

    internal fun attachOverlay(view: View, lp: WindowManager.LayoutParams): Boolean {
        val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return false
        return try {
            val old = overlayView
            if (old != null && old !== view) {
                try {
                    wm.removeView(old)
                } catch (_: Throwable) {
                }
            }
            overlayView = view
            overlayManager = wm
            wm.addView(view, lp)
            true
        } catch (_: Throwable) {
            if (overlayView === view) {
                overlayView = null
                overlayManager = null
            }
            false
        }
    }

    internal fun updateOverlay(view: View, lp: WindowManager.LayoutParams): Boolean {
        if (overlayView !== view) return false
        return try {
            overlayManager?.updateViewLayout(view, lp)
            true
        } catch (_: Throwable) {
            false
        }
    }

    internal fun detachOverlay(view: View): Boolean {
        if (overlayView !== view) return false
        overlayView = null
        val wm = overlayManager
        overlayManager = null
        return try {
            wm?.removeView(view)
            true
        } catch (_: Throwable) {
            false
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Lantas reads the screen when the assistant asks; events are not collected.
    }

    override fun onInterrupt() {}

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        // Remove the notch window first, then let the notch service fall back cleanly.
        overlayView?.let { detachOverlay(it) }
        if (instance === this) instance = null
        LantasNotchService.instance?.onAccessibilityChanged(false)
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        overlayView?.let { detachOverlay(it) }
        if (instance === this) instance = null
        LantasNotchService.instance?.onAccessibilityChanged(false)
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
        var moreAfter = false
        var moreBefore = false
        try {
            val actions = n.actionList
            if (actions != null) {
                for (action in actions) {
                    if (action.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD.id) moreAfter = true
                    if (action.id == AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD.id) moreBefore = true
                }
            }
        } catch (_: Throwable) {
        }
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
            moreAfter = moreAfter,
            moreBefore = moreBefore,
            visibleToUser = try { n.isVisibleToUser } catch (_: Throwable) { true },
            hasRange = try { n.rangeInfo != null } catch (_: Throwable) { false },
            children = children,
            raw = n,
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

    private fun ownLabel(n: UiNode): String? {
        if (n.password) return null
        val raw = when {
            !n.text.isNullOrBlank() -> n.text
            !n.contentDescription.isNullOrBlank() -> n.contentDescription
            n.showingHint && !n.hint.isNullOrBlank() -> n.hint
            else -> null
        }
        return raw?.let { normalize(it) }?.take(90)?.takeIf { it.isNotEmpty() }
    }

    /** Text from the first few children, folded into a clickable row with no label of its own. */
    private fun foldedLabel(n: UiNode, depth: Int = 0): String? {
        if (depth > 3) return null
        val parts = ArrayList<String>()
        for (child in n.children) {
            val own = ownLabel(child)
            if (own != null) parts.add(own)
            val nested = foldedLabel(child, depth + 1)
            if (nested != null && own == null) parts.add(nested)
            if (parts.joinToString(" ").length >= 60) break
        }
        val joined = normalize(parts.joinToString(" ")).take(80)
        return joined.takeIf { it.isNotEmpty() }
    }

    /**
     * One compact line per element, in the OpenPhoneUse style:
     *   [3] Button "Search" (540,212) clickable
     * Element numbers and center points are what the assistant acts on. The
     * numbered list is saved so tap, long_press, type and scroll can use the index.
     */
    internal fun screenText(snap: ScreenSnapshot): String {
        val sb = StringBuilder()
        sb.append("Screen: ").append(snap.packageName ?: "unknown")
        sb.append(" (").append(snap.displayWidth).append("x").append(snap.displayHeight).append(")")
        if (snap.keyboardVisible) sb.append(" · keyboard open")
        sb.append('\n')
        val appRoots = snap.roots.filter { it.windowId !in snap.systemWindowIds }
        val roots = if (appRoots.isNotEmpty()) appRoots else snap.roots
        val limit = 100
        val lines = ArrayList<String>()
        val targets = ArrayList<ScreenTarget>()
        var anyMore = false
        var scrollables = 0

        fun walk(n: UiNode, depth: Int, hideText: Boolean) {
            if (targets.size >= limit || depth > 80) return
            val b = n.bounds.clippedTo(snap.displayWidth, snap.displayHeight)
            val onScreen = !b.isEmpty && n.visibleToUser
            val actionable = n.isActionable
            val own = ownLabel(n)
            if (onScreen) {
                var label: String? = own
                if (label == null && actionable && (n.clickable || n.editable || n.checkable || n.longClickable)) {
                    label = foldedLabel(n)
                }
                val showText = own != null && !hideText && !actionable
                if (actionable || showText) {
                    if (label == null && n.editable) label = "(text field)"
                    val flags = ArrayList<String>()
                    if (n.clickable || n.longClickable) flags.add("clickable")
                    if (n.editable) flags.add("editable")
                    if (n.checkable) flags.add(if (n.checked) "checked" else "unchecked")
                    if (n.scrollable) flags.add("scrollable")
                    if (n.moreAfter) flags.add("more-below")
                    if (n.moreBefore) flags.add("more-above")
                    if (n.focused) flags.add("focused")
                    if (n.selected) flags.add("selected")
                    if (!n.enabled) flags.add("disabled")
                    if (n.password) flags.add("password")
                    val index = targets.size + 1
                    val role = roleOf(n)
                    val text = when {
                        label != null -> "\"$label\""
                        n.password -> "(password field)"
                        else -> ""
                    }
                    val line = buildString {
                        append('[').append(index).append("] ")
                        append(role).append(' ')
                        if (text.isNotEmpty()) append(text).append(' ')
                        append('(').append(b.centerX).append(',').append(b.centerY).append(')')
                        if (flags.isNotEmpty()) append(' ').append(flags.joinToString(" "))
                    }
                    lines.add(line)
                    targets.add(
                        ScreenTarget(
                            index = index,
                            label = label ?: "",
                            role = role,
                            bounds = b,
                            clickable = n.clickable,
                            longClickable = n.longClickable,
                            editable = n.editable,
                            scrollable = n.scrollable,
                            node = n.raw,
                        ),
                    )
                    if (n.moreAfter || n.scrollable) anyMore = true
                    if (n.scrollable) scrollables += 1
                }
            }
            val childHide = hideText || (n.clickable && actionable) || n.editable
            for (c in n.children) walk(c, depth + 1, childHide)
        }
        for (root in roots) walk(root, 0, false)
        lastTargets = targets
        if (lines.isEmpty()) {
            sb.append("No readable controls on the screen. Open the app or page you want, then read again.\n")
        } else {
            sb.append(lines.joinToString("\n")).append('\n')
        }
        if (snap.truncated || targets.size >= limit) {
            sb.append("(more items are below; scroll down and read again)\n")
        } else if (anyMore || scrollables > 0) {
            if (lines.any { it.contains("more-below") || (it.contains("scrollable") && !it.contains("more-above")) }) {
                sb.append("(a list here continues below; scroll down to see more)\n")
            }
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

    /* ----------------------------------------------------- indexed steps */

    private fun targetAt(index: Int): ScreenTarget? = lastTargets.firstOrNull { it.index == index }

    private fun describeTarget(t: ScreenTarget): String {
        val name = if (t.label.isNotEmpty()) "\"${t.label.take(40)}\"" else t.role
        return name
    }

    /** Taps the element with the given [index] from the last screen read. */
    internal fun tapIndex(index: Int, long: Boolean = false): Pair<Boolean, String> {
        val target = targetAt(index)
            ?: return false to "Element [$index] is not on the latest screen. Read the screen again first."
        if (target.bounds.isEmpty) return false to "Element [$index] has no size on screen. Scroll and read again."
        val node = target.node
        try {
            if (node != null) {
                if (long && target.longClickable) {
                    if (node.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) {
                        return true to "Long-pressed ${describeTarget(target)}."
                    }
                }
                if (!long && !target.editable && target.clickable) {
                    if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        return true to "Tapped ${describeTarget(target)}."
                    }
                }
            }
        } catch (_: Throwable) {
        }
        val ok = tap(target.bounds.centerX.toFloat(), target.bounds.centerY.toFloat(), if (long) 650 else 40)
        return if (ok) {
            if (long) true to "Long-pressed ${describeTarget(target)}."
            else true to "Tapped ${describeTarget(target)}."
        } else {
            false to "Could not tap element [$index]. Read the screen and try again."
        }
    }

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

    private fun currentEditable(): AccessibilityNodeInfo? {
        val root = try { rootInActiveWindow } catch (_: Throwable) { null } ?: return null
        if (isOwnWindow(root.packageName?.toString())) return null
        val focused = try { root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) } catch (_: Throwable) { null }
        return if (focused != null && focused.isEditable) focused else findEditable(root)
    }

    private fun setTextInto(node: AccessibilityNodeInfo, text: String): Boolean {
        return try {
            node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            }
            node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        } catch (_: Throwable) {
            false
        }
    }

    @android.annotation.SuppressLint("NewApi")
    private fun imeEnter(): Boolean {
        if (Build.VERSION.SDK_INT < 30) return false
        return try {
            val editable = currentEditable() ?: return false
            editable.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        } catch (_: Throwable) {
            false
        }
    }

    internal fun typeText(text: String, index: Int? = null, submit: Boolean = false): Pair<Boolean, String> {
        val root = try { rootInActiveWindow } catch (_: Throwable) { null }
        if (root != null && isOwnWindow(root.packageName?.toString())) {
            return false to "Lantas is in front. Open the app you want to type in first."
        }
        var editable: AccessibilityNodeInfo? = null
        if (index != null) {
            val target = targetAt(index)
                ?: return false to "Element [$index] is not on the latest screen. Read the screen again first."
            val node = target.node
            if (node != null && target.editable) {
                editable = node
            } else {
                // Tap the field (or the label of the field) first, then find the focused field.
                tap(target.bounds.centerX.toFloat(), target.bounds.centerY.toFloat())
                try { Thread.sleep(280) } catch (_: InterruptedException) {}
                editable = currentEditable()
            }
        } else {
            editable = currentEditable()
        }
        if (editable == null) {
            return false to "No text field is selected. Tap a text field first, then type."
        }
        val ok = setTextInto(editable, text)
        if (!ok) return false to "This field did not accept the text. Tap it and try again."
        var extra = ""
        if (submit) {
            try { Thread.sleep(150) } catch (_: InterruptedException) {}
            if (imeEnter()) extra = " Pressed Enter."
            else {
                val enter = performGlobalAction(GLOBAL_ACTION_BACK)
                extra = if (enter) " Closed the keyboard." else ""
            }
        }
        return true to "Typed ${text.length} characters.$extra"
    }

    internal fun scrollBy(direction: String, index: Int? = null): Pair<Boolean, String> {
        val dm = resources.displayMetrics
        val w = dm.widthPixels.toFloat()
        val h = dm.heightPixels.toFloat()
        var area: Bounds? = null
        if (index != null) {
            val target = targetAt(index)
                ?: return false to "Element [$index] is not on the latest screen. Read the screen again first."
            if (!target.scrollable) {
                // Not a list itself: scroll the screen where the element is.
                area = Bounds(0, (target.bounds.top - h * 0.05f).toInt(), w.toInt(), (target.bounds.bottom + h * 0.05f).toInt())
            } else {
                area = target.bounds
            }
        }
        val a = area ?: Bounds((w * 0.06f).toInt(), (h * 0.16f).toInt(), (w * 0.94f).toInt(), (h * 0.84f).toInt())
        val cx = (a.left + a.right) / 2f
        val cy = (a.top + a.bottom) / 2f
        val dx = (a.right - a.left) * 0.34f
        val dy = (a.bottom - a.top) * 0.34f
        val dir = direction.lowercase()
        // "down" means show content further down the list: the finger moves up.
        val (x1, y1, x2, y2) = when (dir) {
            "up" -> listOf(cx, cy - dy, cx, cy + dy)
            "left" -> listOf(cx - dx, cy, cx + dx, cy)
            "right" -> listOf(cx + dx, cy, cx - dx, cy)
            else -> listOf(cx, cy + dy, cx, cy - dy)
        }
        val ok = swipe(x1, y1, x2, y2, 320)
        return if (ok) true to "Scrolled ${dir.ifEmpty { "down" }}." else false to "The scroll was not sent."
    }

    internal fun pressKey(key: String): Pair<Boolean, String> {
        return when (key) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK) to "Pressed Back."
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME) to "Went to the home screen."
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS) to "Opened recent apps."
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS) to "Opened notifications."
            "quick_settings" -> {
                if (Build.VERSION.SDK_INT >= 31) {
                    performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS) to "Opened quick settings."
                } else {
                    false to "Quick settings needs Android 12 or newer. Open notifications instead."
                }
            }
            "enter", "done", "search", "go" -> {
                val ok = imeEnter()
                ok to if (ok) "Pressed Enter." else "This screen has no Enter key. Tap the button instead."
            }
            else -> false to "The key \"$key\" is not available. Use back, home, recents, notifications, quick_settings, enter."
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
    internal fun captureJpeg(maxSide: Int = 1080, quality: Int = 60): String? {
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
