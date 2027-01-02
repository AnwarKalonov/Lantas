package app.lantas.mobile.device

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Reads the phone's notifications and media sessions for the Lantas notch.
 *
 * The user turns this on once in Settings → Notification access. With it on:
 *  - the Live page shows notifications and media track info,
 *  - Quick Share gets the latest notification targets,
 *  - other apps' media sessions can be read and controlled.
 * Without it the notch still works and plays/pauses music with the media keys.
 *
 * This is original Lantas code written on Android's public notification APIs.
 */
class LantasNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        LantasNotchService.instance?.onSystemDataChanged()
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        if (instance === this) instance = null
        LantasNotchService.instance?.onSystemDataChanged()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        LantasNotchService.instance?.onSystemDataChanged()
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        LantasNotchService.instance?.onSystemDataChanged()
    }

    companion object {
        @Volatile
        var instance: LantasNotificationListener? = null
            private set

        /** Active notifications from every app, or an empty list without access. */
        fun active(): List<StatusBarNotification> {
            val service = instance ?: return emptyList()
            return try {
                service.activeNotifications?.toList() ?: emptyList()
            } catch (_: Throwable) {
                emptyList()
            }
        }

        /** True when Lantas is allowed to read notifications (the listener may still be binding). */
        fun hasAccess(context: Context): Boolean {
            if (instance != null) return true
            val flat = try {
                Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: ""
            } catch (_: Throwable) {
                ""
            }
            return flat.split(':').any { it.contains(context.packageName) }
        }

        fun component(context: Context): ComponentName =
            ComponentName(context.packageName, LantasNotificationListener::class.java.name)
    }
}

