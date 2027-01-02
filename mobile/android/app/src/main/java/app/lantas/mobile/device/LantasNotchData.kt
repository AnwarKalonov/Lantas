package app.lantas.mobile.device

import android.app.PendingIntent
import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import java.io.File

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

/** One notification row shown on the Live page. */
data class NotchNotification(
    val key: String = "",
    val title: String = "",
    val text: String = "",
    val appLabel: String = "",
    val icon: Drawable? = null,
    val time: Long = 0L,
    val pendingIntent: PendingIntent? = null,
)

/** One app that can receive a share (Quick Share page). */
data class NotchShareTarget(
    val label: String,
    val packageName: String,
    val icon: Drawable? = null,
)

/** What the Quick Share page will send. kind is "screen", "file" or "text". */
data class NotchSharePayload(
    val kind: String,
    val text: String = "",
    val file: File? = null,
    val label: String = "",
)
