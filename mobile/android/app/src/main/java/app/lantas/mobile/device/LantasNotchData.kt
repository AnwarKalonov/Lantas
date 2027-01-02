package app.lantas.mobile.device

import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import org.json.JSONObject

/** What the notch shows about the phone's current music session. */
data class NotchMedia(
    /** Notification access is on, so the notch can read media sessions. */
    val permission: Boolean = false,
    /** A player has a media session (playing or paused). */
    val hasSession: Boolean = false,
    val playing: Boolean = false,
    val title: String = "",
    val artist: String = "",
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    /** SystemClock.elapsedRealtime() when this snapshot was read. */
    val fetchedAt: Long = 0L,
    val art: Bitmap? = null,
)

/** One action button of the phone Clock timer notification (Pause, Resume, Stop...). */
data class NotchTimerAction(
    /** pause, resume, plus1, stop or other. */
    val kind: String,
    val title: String,
    val pendingIntent: PendingIntent? = null,
)

/**
 * The phone's own Clock timer or stopwatch, mirrored from its notification.
 * Lantas never runs a timer of its own: it reads the Clock notification and
 * sends that notification's own actions back (Pause, Resume, +1 min, Stop).
 *
 * - Countdown running: [anchorMs] is the wall-clock end time.
 * - Countdown paused: [anchorMs] is the remaining time in ms, [running] false.
 * - Stopwatch running: [anchorMs] is the wall-clock start time.
 * - Stopwatch paused: [anchorMs] is the elapsed time in ms, [running] false.
 *
 * [totalMs] is the length seen when the timer started, used for the progress ring.
 */
data class NotchTimer(
    val title: String = "",
    val appLabel: String = "",
    val stopwatch: Boolean = false,
    val running: Boolean = true,
    val anchorMs: Long = 0L,
    val totalMs: Long = 0L,
    val icon: Drawable? = null,
    val pendingIntent: PendingIntent? = null,
    val key: String = "",
    val actions: List<NotchTimerAction> = emptyList(),
)

/** One clipboard history item, from this phone or from the paired computer. */
data class NotchClip(
    val id: String,
    val text: String,
    val at: Long,
    /** "phone" or "desktop". */
    val source: String = "phone",
)

/** One Shelf item: a file saved on this phone, or a synced computer file. */
data class NotchShelfItem(
    val id: String,
    val name: String,
    val path: String,
    val size: Long = 0L,
    val kind: String = "file",
    val added: Long = 0L,
    /** "phone" or "desktop". */
    val source: String = "phone",
    val mime: String = "",
)

/**
 * The user's notch look and behaviour, saved on the phone so the app and the
 * overlay always agree.
 *
 * style: 0 Black, 1 Graphite, 2 Frosted, 3 Outlined, 4 Lantas
 * size: 0 Compact, 1 Standard, 2 Large
 * shape: 0 Notch (hangs from the top / camera), 1 Capsule (floating pill)
 * hidden: true means nothing shows at rest; tap the camera (or the moved spot).
 * offX / offY: position offset from the camera cutout, in dp.
 */
data class NotchConfig(
    val style: Int = 0,
    val size: Int = 1,
    val shape: Int = 0,
    val hidden: Boolean = true,
    val offX: Float = 0f,
    val offY: Float = 0f,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("style", style)
        put("size", size)
        put("shape", shape)
        put("hidden", hidden)
        put("offX", offX.toDouble())
        put("offY", offY.toDouble())
    }

    /** Applies a flat patch from the React Native module ("style", "shape", "hidden"...). */
    fun withPatch(patch: JSONObject): NotchConfig {
        var c = this
        if (patch.has("style")) c = c.copy(style = patch.optInt("style", c.style).coerceIn(0, 4))
        if (patch.has("size")) c = c.copy(size = patch.optInt("size", c.size).coerceIn(0, 2))
        if (patch.has("shape")) c = c.copy(shape = patch.optInt("shape", c.shape).coerceIn(0, 1))
        if (patch.has("hidden")) c = c.copy(hidden = patch.optBoolean("hidden", c.hidden))
        if (patch.has("offX")) c = c.copy(offX = patch.optDouble("offX", c.offX.toDouble()).toFloat())
        if (patch.has("offY")) c = c.copy(offY = patch.optDouble("offY", c.offY.toDouble()).toFloat())
        return c
    }

    companion object {
        const val PREFS = "lantas_notch"

        fun load(ctx: Context): NotchConfig {
            val p = try {
                ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            } catch (_: Throwable) {
                null
            } ?: return NotchConfig()
            return NotchConfig(
                style = p.getInt("style", 0).coerceIn(0, 4),
                size = p.getInt("size", 1).coerceIn(0, 2),
                shape = p.getInt("shape", 0).coerceIn(0, 1),
                hidden = p.getBoolean("hidden", true),
                offX = p.getFloat("off_x", 0f),
                offY = p.getFloat("off_y", 0f),
            )
        }

        fun save(ctx: Context, c: NotchConfig) {
            try {
                ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
                    putInt("style", c.style)
                    putInt("size", c.size)
                    putInt("shape", c.shape)
                    putBoolean("hidden", c.hidden)
                    putFloat("off_x", c.offX)
                    putFloat("off_y", c.offY)
                }.apply()
            } catch (_: Throwable) {
            }
        }
    }
}
