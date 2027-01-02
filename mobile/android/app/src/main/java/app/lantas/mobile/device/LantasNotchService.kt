package app.lantas.mobile.device

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import androidx.core.content.FileProvider
import app.lantas.mobile.MainActivity
import app.lantas.mobile.R
import java.io.File

/**
 * Draws the Lantas notch over other apps (the Android "display over other apps"
 * permission). It is a foreground service so Android keeps it alive while the
 * assistant runs tasks. The JS side calls it through LantasDeviceModule.
 */
class LantasNotchService : Service() {

    private var view: LantasNotchView? = null
    private var params: WindowManager.LayoutParams? = null
    private var windowManager: WindowManager? = null
    private val main = Handler(Looper.getMainLooper())

    override fun onCreate() {
        super.onCreate()
        instance = this
        windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        // Always call startForeground after startForegroundService, even when the
        // permission was revoked, or Android stops the app for skipping it.
        startAsForeground()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        val v = LantasNotchView(this)
        v.onExpandRequested = { expandWindow() }
        v.onCollapseFinished = { shrinkWindow() }
        v.onLaunchApp = { launchLantas() }
        v.onOpenFile = { openFile(it) }
        view = v
        val lp = WindowManager.LayoutParams(
            dp(240),
            dp(66),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            android.graphics.PixelFormat.TRANSLUCENT,
        )
        lp.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        lp.x = 0
        lp.y = 0
        params = lp
        try {
            windowManager?.addView(v, lp)
        } catch (_: Throwable) {
            stopSelf()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val state = intent?.getStringExtra(EXTRA_STATE) ?: "idle"
        val title = intent?.getStringExtra(EXTRA_TITLE) ?: ""
        val detail = intent?.getStringExtra(EXTRA_DETAIL) ?: ""
        view?.applyState(state, title, detail)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        try {
            view?.let { windowManager?.removeView(it) }
        } catch (_: Throwable) {
        }
        view = null
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun startAsForeground() {
        try {
            val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr != null) {
                val channel = NotificationChannel(
                    CHANNEL,
                    "Lantas notch",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Keeps the Lantas notch on top of other apps."
                    setShowBadge(false)
                }
                mgr.createNotificationChannel(channel)
            }
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_UPDATE_CURRENT
            val tap = PendingIntent.getActivity(this, 0, open, flags)
            val builder: Notification.Builder =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL)
                else Notification.Builder(this)
            val notification = builder
                .setSmallIcon(R.drawable.ic_stat_lantas)
                .setContentTitle("Lantas notch is on")
                .setContentText("Lantas shows its progress at the top of the screen.")
                .setContentIntent(tap)
                .setOngoing(true)
                .setShowWhen(false)
                .build()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (_: Throwable) {
            // The overlay still shows even if Android refuses the foreground notice.
        }
    }

    private fun expandWindow() {
        val v = view ?: return
        val lp = params ?: return
        lp.width = WindowManager.LayoutParams.MATCH_PARENT
        lp.height = WindowManager.LayoutParams.MATCH_PARENT
        lp.flags = (
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
            )
        try {
            windowManager?.updateViewLayout(v, lp)
            v.beginExpand()
        } catch (_: Throwable) {
        }
    }

    private fun shrinkWindow() {
        val v = view ?: return
        val lp = params ?: return
        lp.width = dp(240)
        lp.height = dp(66)
        lp.flags = (
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
            )
        try {
            windowManager?.updateViewLayout(v, lp)
            v.resetCollapsed()
        } catch (_: Throwable) {
        }
    }

    private fun launchLantas() {
        try {
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            startActivity(open)
            view?.collapse()
        } catch (_: Throwable) {
        }
    }

    private fun openFile(file: File) {
        try {
            val uri = FileProvider.getUriForFile(this, "${packageName}.files", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeOf(file))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            view?.collapse()
        } catch (_: Throwable) {
            android.widget.Toast.makeText(this, "No app can open this file.", android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    private fun mimeOf(file: File): String {
        val ext = file.extension.lowercase()
        return when (ext) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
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

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        const val CHANNEL = "lantas_notch"
        const val NOTIFICATION_ID = 9101
        const val ACTION_STOP = "app.lantas.mobile.notch.STOP"
        const val EXTRA_STATE = "state"
        const val EXTRA_TITLE = "title"
        const val EXTRA_DETAIL = "detail"

        @Volatile
        var instance: LantasNotchService? = null
            private set

        fun isRunning(): Boolean = instance?.view != null

        fun update(context: Context, state: String, title: String, detail: String) {
            val intent = Intent(context, LantasNotchService::class.java).apply {
                putExtra(EXTRA_STATE, state)
                putExtra(EXTRA_TITLE, title.take(80))
                putExtra(EXTRA_DETAIL, detail.take(400))
            }
            val running = instance
            if (running != null) {
                running.main.post {
                    running.view?.applyState(state, title.take(80), detail.take(400))
                }
            } else {
                startService(context, intent)
            }
        }

        fun startService(context: Context, intent: Intent) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
            } catch (_: Throwable) {
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, LantasNotchService::class.java))
            } catch (_: Throwable) {
            }
        }
    }
}
