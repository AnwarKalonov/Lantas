package app.lantas.mobile.device

import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import org.json.JSONObject

/** What the notch shows about the phone's current music session. */
data class NotchMedia(
    /** Notification access is on, so the notch can read media sessions and notifications. */
    val permission: Boolean = false,
    /** An app has an active media session. */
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

/** One notification row shown on the Widgets page. */
data class NotchNotification(
    val key: String = "",
    val title: String = "",
    val text: String = "",
    val appLabel: String = "",
    val icon: Drawable? = null,
    val time: Long = 0L,
    val pendingIntent: PendingIntent? = null,
)

/**
 * The phone's own Clock timer or stopwatch, mirrored from its notification.
 * Lantas never runs a timer of its own: this is read-only, and tapping it opens
 * the Clock app's notification.
 *
 * - Countdown running: [anchorMs] is the wall-clock end time.
 * - Countdown paused: [anchorMs] is the remaining time in ms, [running] false.
 * - Stopwatch running: [anchorMs] is the wall-clock start time.
 * - Stopwatch paused: [anchorMs] is the elapsed time in ms, [running] false.
 */
data class NotchTimer(
    val title: String = "",
    val appLabel: String = "",
    val stopwatch: Boolean = false,
    val running: Boolean = true,
    val anchorMs: Long = 0L,
    val icon: Drawable? = null,
    val pendingIntent: PendingIntent? = null,
    val key: String = "",
)

/**
 * The user's notch look and behaviour, saved on the phone so the app and the
 * overlay always agree.
 *
 * style: 0 Black, 1 Graphite, 2 Frosted, 3 Outlined, 4 Lantas
 * size: 0 Compact, 1 Standard, 2 Large
 * hidden: true means nothing shows at rest; tap the camera (or the moved spot).
 * offX / offY: position offset from the camera cutout, in dp.
 */
data class NotchConfig(
    val style: Int = 0,
    val size: Int = 1,
    val hidden: Boolean = true,
    val offX: Float = 0f,
    val offY: Float = 0f,
    val music: Boolean = true,
    val notifications: Boolean = true,
    val timer: Boolean = true,
    val clock: Boolean = true,
    val battery: Boolean = true,
    val alarm: Boolean = true,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("style", style)
        put("size", size)
        put("hidden", hidden)
        put("offX", offX.toDouble())
        put("offY", offY.toDouble())
        put(
            "widgets",
            JSONObject().apply {
                put("music", music)
                put("notifications", notifications)
                put("timer", timer)
                put("clock", clock)
                put("battery", battery)
                put("alarm", alarm)
            },
        )
    }

    /** Applies a flat patch from the React Native module ("style", "hidden", "w_music"...). */
    fun withPatch(patch: JSONObject): NotchConfig {
        var c = this
        if (patch.has("style")) c = c.copy(style = patch.optInt("style", c.style).coerceIn(0, 4))
        if (patch.has("size")) c = c.copy(size = patch.optInt("size", c.size).coerceIn(0, 2))
        if (patch.has("hidden")) c = c.copy(hidden = patch.optBoolean("hidden", c.hidden))
        if (patch.has("offX")) c = c.copy(offX = patch.optDouble("offX", c.offX.toDouble()).toFloat())
        if (patch.has("offY")) c = c.copy(offY = patch.optDouble("offY", c.offY.toDouble()).toFloat())
        if (patch.has("w_music")) c = c.copy(music = patch.optBoolean("w_music", c.music))
        if (patch.has("w_notifications")) c = c.copy(notifications = patch.optBoolean("w_notifications", c.notifications))
        if (patch.has("w_timer")) c = c.copy(timer = patch.optBoolean("w_timer", c.timer))
        if (patch.has("w_clock")) c = c.copy(clock = patch.optBoolean("w_clock", c.clock))
        if (patch.has("w_battery")) c = c.copy(battery = patch.optBoolean("w_battery", c.battery))
        if (patch.has("w_alarm")) c = c.copy(alarm = patch.optBoolean("w_alarm", c.alarm))
        val widgets = patch.optJSONObject("widgets")
        if (widgets != null) {
            c = c.copy(
                music = widgets.optBoolean("music", c.music),
                notifications = widgets.optBoolean("notifications", c.notifications),
                timer = widgets.optBoolean("timer", c.timer),
                clock = widgets.optBoolean("clock", c.clock),
                battery = widgets.optBoolean("battery", c.battery),
                alarm = widgets.optBoolean("alarm", c.alarm),
            )
        }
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
                hidden = p.getBoolean("hidden", true),
                offX = p.getFloat("off_x", 0f),
                offY = p.getFloat("off_y", 0f),
                music = p.getBoolean("w_music", true),
                notifications = p.getBoolean("w_notifications", true),
                timer = p.getBoolean("w_timer", true),
                clock = p.getBoolean("w_clock", true),
                battery = p.getBoolean("w_battery", true),
                alarm = p.getBoolean("w_alarm", true),
            )
        }

        fun save(ctx: Context, c: NotchConfig) {
            try {
                ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
                    putInt("style", c.style)
                    putInt("size", c.size)
                    putBoolean("hidden", c.hidden)
                    putFloat("off_x", c.offX)
                    putFloat("off_y", c.offY)
                    putBoolean("w_music", c.music)
                    putBoolean("w_notifications", c.notifications)
                    putBoolean("w_timer", c.timer)
                    putBoolean("w_clock", c.clock)
                    putBoolean("w_battery", c.battery)
                    putBoolean("w_alarm", c.alarm)
                }.apply()
            } catch (_: Throwable) {
            }
        }
    }
}
