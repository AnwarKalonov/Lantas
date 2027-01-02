// Portions of this file come from OpenPhoneUse (https://github.com/joungminsung/OpenPhoneUse),
// Copyright (c) 2026 joungminsung, MIT License. See mobile/THIRD_PARTY_NOTICES.md.
// Lantas keeps the same screen model so the assistant reads the phone the OpenPhoneUse way.

package app.lantas.mobile.device

import android.view.accessibility.AccessibilityNodeInfo

data class Bounds(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val centerX: Int get() = (left + right) / 2
    val centerY: Int get() = (top + bottom) / 2
    val isEmpty: Boolean get() = right <= left || bottom <= top

    /** These bounds cut to the (0, 0, width, height) display; unchanged if nothing would remain. */
    fun clippedTo(width: Int, height: Int): Bounds {
        val c = Bounds(maxOf(left, 0), maxOf(top, 0), minOf(right, width), minOf(bottom, height))
        return if (c.isEmpty) this else c
    }

    fun intersects(o: Bounds): Boolean =
        !isEmpty && !o.isEmpty && left < o.right && o.left < right && top < o.bottom && o.top < bottom

    fun contains(o: Bounds): Boolean = left <= o.left && top <= o.top && right >= o.right && bottom >= o.bottom

    fun containsPoint(x: Int, y: Int): Boolean = x in left until right && y in top until bottom
}

data class UiNode(
    val windowId: Int,
    val path: List<Int>,
    val className: String?,
    val text: String?,
    val contentDescription: String?,
    val hint: String?,
    val viewId: String?,
    val bounds: Bounds,
    val clickable: Boolean = false,
    val longClickable: Boolean = false,
    val editable: Boolean = false,
    val scrollable: Boolean = false,
    val checkable: Boolean = false,
    val checked: Boolean = false,
    val enabled: Boolean = true,
    val focused: Boolean = false,
    val selected: Boolean = false,
    val password: Boolean = false,
    val moreAfter: Boolean = false,
    val moreBefore: Boolean = false,
    val horizontal: Boolean = false,
    val visibleToUser: Boolean = true,
    val hasRange: Boolean = false,
    val uncovered: Bounds? = null,
    val covered: Boolean = false,
    val children: List<UiNode> = emptyList(),
    val showingHint: Boolean = false,
    val heading: Boolean = false,
    /** The live Android node, used to click or type into the element the model numbered. */
    val raw: AccessibilityNodeInfo? = null,
) {
    val isActionable: Boolean get() = clickable || longClickable || editable || scrollable || checkable
}

/** One numbered element of the latest screen. The model acts on it by [index]. */
data class ScreenTarget(
    val index: Int,
    val label: String,
    val role: String,
    val bounds: Bounds,
    val clickable: Boolean,
    val longClickable: Boolean,
    val editable: Boolean,
    val scrollable: Boolean,
    val node: AccessibilityNodeInfo?,
)

data class ScreenSnapshot(
    val packageName: String?,
    val displayWidth: Int,
    val displayHeight: Int,
    val roots: List<UiNode>,
    val keyboardVisible: Boolean = false,
    val density: Float = DEFAULT_DENSITY,
    val systemWindowIds: Set<Int> = emptySet(),
    val ownAppInFront: Boolean = false,
    val activeIsSystem: Boolean = false,
    val truncated: Boolean = false,
    val ownAppVisible: Boolean = ownAppInFront,
) {
    val appRoots: List<UiNode> get() = roots.filter { it.windowId !in systemWindowIds }

    companion object {
        /** A typical phone (xxhdpi-ish); used only when the real density is not known. */
        const val DEFAULT_DENSITY = 2.75f
    }
}
