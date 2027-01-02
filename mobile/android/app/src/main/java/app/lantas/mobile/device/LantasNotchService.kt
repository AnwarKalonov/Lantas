package app.lantas.mobile.device

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.media.AudioManager
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.WindowManager
import androidx.core.content.FileProvider
import app.lantas.mobile.MainActivity
import app.lantas.mobile.R
import org.json.JSONObject
import java.io.File
import java.util.Date
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max

/**
 * Owns the Lantas notch: its window, live data and prompt hub.
 *
 * The notch window is hosted by LantasAccessibilityService as a
 * TYPE_ACCESSIBILITY_OVERLAY, so it sits over the status bar and camera cutout
 * and gets taps there (the same way other Android smart-notch apps do it).
 * When accessibility is off but "display over other apps" is allowed, it falls
 * back to TYPE_APPLICATION_OVERLAY drawn below the status bar.
 *
 * This service mirrors the phone's own state; it does not run its own timers.
 * Music appears only while music is playing. Timers and stopwatches come from
 * the phone's Clock app notification. Notifications, media info and the Clock
 * timer need notification access; everything else works without it.
 *
 * Original Kotlin code written for Lantas. Smart Island (GPL-3.0), Boring Notch,
 * Dynamic Island, Dot Island and Material Island were feature and look
 * references only; no code was copied from them.
 */
class LantasNotchService : Service(), LantasNotchView.Host {

    private var view: LantasNotchView? = null
    private var config = NotchConfig()
    private val main = Handler(Looper.getMainLooper())

    // Window.
    private var ownWindowManager: WindowManager? = null
    private var params: WindowManager.LayoutParams? = null
    private var attached = false
    private var viaAccessibility = false
    private var keyboardMode = false
    private var expandedMode = false
    private val lastRect = Rect()

    // Live data.
    private var media = NotchMedia()
    private var activeController: MediaController? = null
    private var notifications: List<NotchNotification> = emptyList()
    private var phoneTimer: NotchTimer? = null
    private var clipboardText = ""
    private var clipboardReadable = false
    private var batteryPct = 0
    private var charging = false
    private var alarmText = ""
    private var lastLiveRefresh = 0L
    private val iconCache = ConcurrentHashMap<String, Drawable>()

    private val tickRunnable = object : Runnable {
        override fun run() {
            val v = view
            if (v != null && v.isExpandedNow()) {
                val now = SystemClock.uptimeMillis()
                if (now - lastLiveRefresh >= 850L) refreshLiveData()
            }
            main.postDelayed(this, 500L)
        }
    }

    /* --------------------------------------------------------- lifecycle */

    override fun onCreate() {
        super.onCreate()
        instance = this
        ownWindowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        startAsForeground()
        config = NotchConfig.load(this)
        if (!canShowNotch()) {
            stopSelf()
            return
        }
        val v = LantasNotchView(this)
        v.host = this
        view = v
        v.setConfig(config)
        attachWindow()
        if (view == null) return
        refreshLiveData()
        main.post(tickRunnable)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val state = intent?.getStringExtra(EXTRA_STATE) ?: "idle"
        val title = intent?.getStringExtra(EXTRA_TITLE) ?: ""
        val detail = intent?.getStringExtra(EXTRA_DETAIL) ?: ""
        val prompt = intent?.getStringExtra(EXTRA_PROMPT) ?: ""
        main.post { view?.applyState(state, title, detail, prompt) }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        main.removeCallbacks(tickRunnable)
        val v = view
        if (v != null) {
            try {
                if (viaAccessibility) LantasAccessibilityService.instance?.detachOverlay(v) else ownWindowManager?.removeView(v)
            } catch (_: Throwable) {
            }
        }
        view = null
        attached = false
        activeController = null
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun canShowNotch(): Boolean {
        return LantasAccessibilityService.instance != null || Settings.canDrawOverlays(this)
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
                    description = "Keeps the Lantas notch running over other apps."
                    setShowBadge(false)
                }
                mgr.createNotificationChannel(channel)
            }
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val tap = PendingIntent.getActivity(this, 0, open, pendingFlags)
            val builder: Notification.Builder =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL)
                else Notification.Builder(this)
            val notification = builder
                .setSmallIcon(R.drawable.ic_stat_lantas)
                .setContentTitle("Lantas notch is on")
                .setContentText("Tap the camera for the Lantas AI bar, clipboard, shelf and widgets.")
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
            // The notch still shows even if Android refuses the foreground notice.
        }
    }

    /* ------------------------------------------------------------ window */

    private fun statusBarHeight(): Int {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (id > 0) resources.getDimensionPixelSize(id) else dp(28)
    }

    /** Fallback mode cannot draw over the status bar, so keep the notch just below it. */
    private fun fallbackInset(): Int = statusBarHeight() + dp(4)

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun accessWm(): WindowManager? {
        val acc = LantasAccessibilityService.instance ?: return null
        return try {
            acc.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        } catch (_: Throwable) {
            null
        }
    }

    private fun readDisplay(): Triple<Int, Int, Rect?> {
        val wm = accessWm() ?: ownWindowManager
        var w = 0
        var h = 0
        var cutout: Rect? = null
        try {
            if (wm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val metrics = wm.currentWindowMetrics
                w = metrics.bounds.width()
                h = metrics.bounds.height()
                val dc = metrics.windowInsets.displayCutout
                if (dc != null && dc.boundingRects.isNotEmpty()) cutout = Rect(dc.boundingRects[0])
            } else if (wm != null) {
                val dm = android.util.DisplayMetrics()
                @Suppress("DEPRECATION")
                wm.defaultDisplay.getRealMetrics(dm)
                w = dm.widthPixels
                h = dm.heightPixels
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    @Suppress("DEPRECATION")
                    val dc = wm.defaultDisplay.cutout
                    if (dc != null && dc.boundingRects.isNotEmpty()) cutout = Rect(dc.boundingRects[0])
                }
            }
        } catch (_: Throwable) {
        }
        if (w <= 0 || h <= 0) {
            val dm = resources.displayMetrics
            w = dm.widthPixels
            h = dm.heightPixels
        }
        // Some skins pad the cutout rect; use it only when it looks like a real camera hole.
        val c = cutout
        if (c != null) {
            val sb = statusBarHeight()
            if (c.width() <= 0 || c.height() <= 0 || c.left < 0 || c.right > w || c.top > sb + dp(12) || c.bottom > sb + dp(24)) {
                cutout = null
            }
        }
        return Triple(w, h, cutout)
    }

    private fun flagsFor(focusable: Boolean): Int {
        // NOT_TOUCH_MODAL always stays on, so taps outside the small window go
        // to the app behind it. While open the window is focusable and watches
        // outside touches, so tapping outside closes the notch (like on macOS).
        var flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        if (!focusable) {
            flags = flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        } else if (expandedMode) {
            flags = flags or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
        }
        return flags
    }

    private fun buildParams(rect: Rect): WindowManager.LayoutParams {
        val type = if (viaAccessibility) {
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        val lp = WindowManager.LayoutParams(
            max(1, rect.width()),
            max(1, rect.height()),
            type,
            flagsFor(keyboardMode || expandedMode),
            PixelFormat.TRANSLUCENT,
        )
        lp.gravity = Gravity.TOP or Gravity.START
        lp.x = rect.left
        lp.y = rect.top
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
        lp.setTitle("Lantas notch")
        return lp
    }

    private fun attachWindow() {
        val v = view ?: return
        if (attached) return
        val (w, h, cut) = readDisplay()
        v.setDisplay(w, h, cut, statusBarHeight())
        val acc = LantasAccessibilityService.instance
        viaAccessibility = acc != null
        v.setSystemInset(if (viaAccessibility) 0 else fallbackInset())
        keyboardMode = false
        expandedMode = v.isExpandedNow()
        var rect = v.initialWindowRect()
        var lp = buildParams(rect)
        var ok = if (viaAccessibility) {
            acc?.attachOverlay(v, lp) ?: false
        } else {
            try {
                ownWindowManager?.addView(v, lp)
                true
            } catch (_: Throwable) {
                false
            }
        }
        if (!ok && viaAccessibility) {
            // Accessibility overlay failed; fall back to display over other apps.
            viaAccessibility = false
            v.setSystemInset(fallbackInset())
            rect = v.initialWindowRect()
            lp = buildParams(rect)
            ok = try {
                ownWindowManager?.addView(v, lp)
                true
            } catch (_: Throwable) {
                false
            }
        }
        attached = ok
        if (!ok) {
            params = null
            stopSelf()
            return
        }
        params = lp
        lastRect.set(lp.x, lp.y, lp.x + lp.width, lp.y + lp.height)
        v.setWindowOrigin(lp.x, lp.y)
        v.requestWindowSync()
    }

    private fun updateWindowLayout() {
        val v = view ?: return
        val lp = params ?: return
        if (!attached) return
        try {
            if (viaAccessibility) {
                val ok = LantasAccessibilityService.instance?.updateOverlay(v, lp) ?: false
                if (!ok) ownWindowManager?.updateViewLayout(v, lp)
            } else {
                ownWindowManager?.updateViewLayout(v, lp)
            }
        } catch (_: Throwable) {
        }
    }

    override fun onWindowRect(rect: Rect) {
        val v = view ?: return
        lastRect.set(rect)
        v.setWindowOrigin(rect.left, rect.top)
        val lp = params ?: return
        if (!attached) return
        lp.x = rect.left
        lp.y = rect.top
        lp.width = max(1, rect.width())
        lp.height = max(1, rect.height())
        updateWindowLayout()
    }

    override fun onKeyboard(show: Boolean) {
        if (keyboardMode == show) return
        keyboardMode = show
        applyWindowFlags()
    }

    override fun onExpandedChanged(expanded: Boolean) {
        if (expandedMode == expanded) return
        expandedMode = expanded
        applyWindowFlags()
    }

    private fun applyWindowFlags() {
        val lp = params ?: return
        lp.flags = flagsFor(keyboardMode || expandedMode)
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
        updateWindowLayout()
        view?.requestLayout()
    }

    /**
     * Called when Android connects or drops the accessibility service. The notch
     * moves between the accessibility overlay (over the camera/status bar) and
     * the display-over-other-apps fallback, keeping its shape and position.
     */
    fun onAccessibilityChanged(connected: Boolean) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            doAccessibilityChanged(connected)
        } else {
            main.post { doAccessibilityChanged(connected) }
        }
    }

    private fun doAccessibilityChanged(connected: Boolean) {
        val v = view ?: return
        if (attached) {
            try {
                if (viaAccessibility) {
                    val acc = LantasAccessibilityService.instance
                    if (acc != null) {
                        acc.detachOverlay(v)
                    } else {
                        try {
                            ownWindowManager?.removeView(v)
                        } catch (_: Throwable) {
                        }
                    }
                } else {
                    ownWindowManager?.removeView(v)
                }
            } catch (_: Throwable) {
            }
            attached = false
        }
        if (!connected && !Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        attachWindow()
        refreshLiveData()
        v.invalidate()
    }

    /* ---------------------------------------------------------- host calls */

    override fun onPageChanged(page: Int) {
        if (page < 0) return
        main.post { refreshLiveData() }
    }

    override fun onSubmitPrompt(text: String) {
        submitPrompt(text)
    }

    override fun onStopStreaming() {
        if (!LantasDeviceModule.emitNotchStop()) {
            // The JS side is not running, so there is no stream to stop.
            view?.applyState("idle", "", "")
        }
    }

    override fun onRefreshClipboard() {
        refreshClipboard()
        main.post { refreshLiveData() }
    }

    override fun onOpenFile(file: File) {
        try {
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mimeOf(file))
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            view?.collapseFromHost()
        } catch (_: Throwable) {
            toast("No app can open this file.")
        }
    }

    override fun onOpenApp() {
        launchLantas()
    }

    private fun launchLantas() {
        try {
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            }
            startActivity(open)
            view?.collapseFromHost()
        } catch (_: Throwable) {
        }
    }

    private fun bringAppToFront() {
        try {
            val open = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            }
            startActivity(open)
        } catch (_: Throwable) {
        }
    }

    override fun onConfigChanged(newConfig: NotchConfig) {
        applyConfig(newConfig, true)
    }

    private fun applyConfig(newConfig: NotchConfig, persist: Boolean) {
        val v = view
        val run = {
            config = newConfig
            if (persist) NotchConfig.save(this, newConfig)
            v?.setConfig(newConfig)
            refreshLiveData()
        }
        if (Looper.myLooper() == Looper.getMainLooper()) run() else main.post(run)
    }

    fun openCustomizer() {
        if (Looper.myLooper() == Looper.getMainLooper()) view?.openCustomizer() else main.post { view?.openCustomizer() }
    }

    fun startPlacement() {
        if (Looper.myLooper() == Looper.getMainLooper()) view?.startPlacement() else main.post { view?.startPlacement() }
    }

    fun submitPrompt(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        pendingPrompt = clean
        view?.applyState("thinking", "Thinking…", "", clean)
        if (!LantasDeviceModule.emitNotchPrompt()) {
            // The app's JS side is not running yet. Open Lantas; it picks up the
            // pending prompt as soon as it is ready.
            bringAppToFront()
        }
        main.postDelayed({ refreshLiveData() }, 200)
    }

    /* --------------------------------------------------------- live data */

    fun onSystemDataChanged() {
        main.post {
            refreshLiveData()
            view?.invalidate()
        }
    }

    private fun refreshLiveData() {
        refreshClipboard()
        refreshMedia()
        refreshPhoneTimer()
        refreshNotifications()
        refreshBattery()
        refreshAlarm()
        view?.setLiveData(
            media,
            notifications,
            LantasNotificationListener.hasAccess(this),
            clipboardText,
            clipboardReadable,
            phoneTimer,
            batteryPct,
            charging,
            alarmText,
        )
        lastLiveRefresh = SystemClock.uptimeMillis()
    }

    private fun refreshClipboard() {
        try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip
            if (clip != null && clip.itemCount > 0) {
                val value = clip.getItemAt(0).coerceToText(this)?.toString()?.trim().orEmpty()
                if (value.isNotEmpty()) {
                    clipboardText = value.take(400)
                    clipboardReadable = true
                }
            }
        } catch (_: Throwable) {
            // Android keeps other apps' clipboard private. Keep the last text Lantas could read.
        }
    }

    private fun refreshMedia() {
        val permission = LantasNotificationListener.hasAccess(this)
        var controller: MediaController? = null
        if (permission) {
            try {
                val msm = getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                val component = ComponentName(this, LantasNotificationListener::class.java)
                val sessions = msm?.getActiveSessions(component) ?: emptyList()
                val playing = sessions.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
                controller = playing ?: sessions.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
            } catch (_: Throwable) {
                controller = null
            }
        }
        activeController = controller
        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        val musicActive = try {
            am?.isMusicActive == true
        } catch (_: Throwable) {
            false
        }
        if (controller != null) {
            val meta = controller.metadata
            val state = controller.playbackState
            val title = meta?.getString(android.media.MediaMetadata.METADATA_KEY_TITLE)
                ?: meta?.description?.title?.toString()
                ?: ""
            val artist = meta?.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST)
                ?: meta?.getString(android.media.MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: meta?.description?.subtitle?.toString()
                ?: ""
            val duration = meta?.getLong(android.media.MediaMetadata.METADATA_KEY_DURATION) ?: 0L
            val playing = state?.state == PlaybackState.STATE_PLAYING || (state == null && musicActive)
            var position = state?.position ?: 0L
            if (position < 0L) position = 0L
            if (playing && state != null && state.lastPositionUpdateTime > 0L) {
                position += (SystemClock.elapsedRealtime() - state.lastPositionUpdateTime).coerceAtLeast(0L)
            }
            var art: Bitmap? = meta?.getBitmap(android.media.MediaMetadata.METADATA_KEY_ALBUM_ART)
                ?: meta?.getBitmap(android.media.MediaMetadata.METADATA_KEY_ART)
            if (art != null) {
                val side = maxOf(art.width, art.height)
                if (side > 256) {
                    val ratio = 256f / side
                    try {
                        art = Bitmap.createScaledBitmap(art, maxOf(1, (art.width * ratio).toInt()), maxOf(1, (art.height * ratio).toInt()), true)
                    } catch (_: Throwable) {
                    }
                }
            }
            media = NotchMedia(
                permission = true,
                hasSession = true,
                playing = playing,
                title = title.trim(),
                artist = artist.trim(),
                positionMs = position,
                durationMs = if (duration > 0L) duration else 0L,
                fetchedAt = SystemClock.elapsedRealtime(),
                art = art,
            )
        } else {
            media = NotchMedia(
                permission = permission,
                hasSession = false,
                playing = musicActive,
                fetchedAt = SystemClock.elapsedRealtime(),
            )
        }
    }

    private fun labelFor(pkg: String): String {
        return try {
            val pm = packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
        } catch (_: Throwable) {
            pkg
        }
    }

    private fun iconFor(pkg: String): Drawable? {
        iconCache[pkg]?.let { return it }
        return try {
            val drawable = packageManager.getApplicationIcon(pkg)
            iconCache[pkg] = drawable
            drawable
        } catch (_: Throwable) {
            null
        }
    }

    /**
     * Mirrors the phone's own Clock timer or stopwatch from its notification.
     * Lantas never creates a timer of its own.
     */
    private fun refreshPhoneTimer() {
        if (!LantasNotificationListener.hasAccess(this)) {
            phoneTimer = null
            return
        }
        val now = System.currentTimeMillis()
        var found: NotchTimer? = null
        val list = try {
            LantasNotificationListener.active()
        } catch (_: Throwable) {
            emptyList()
        }
        for (sbn in list) {
            if (found != null) break
            try {
                if (sbn.packageName == packageName) continue
                val n = sbn.notification
                val ex = n.extras
                val pkg = sbn.packageName
                val appLabel = labelFor(pkg)
                val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
                val text = (ex.getCharSequence(Notification.EXTRA_TEXT)
                    ?: ex.getCharSequence(Notification.EXTRA_BIG_TEXT)
                    ?: ex.getCharSequence(Notification.EXTRA_SUMMARY_TEXT))
                    ?.toString()
                    ?.replace(Regex("\\s+"), " ")
                    ?.trim()
                    .orEmpty()
                val lowerPkg = pkg.lowercase()
                val lowerApp = appLabel.lowercase()
                val combined = "$title $text".lowercase()
                val isClockApp = lowerPkg.contains("clock") || lowerPkg.contains("deskclock") || lowerApp.contains("clock") || lowerApp.contains("uhr") || lowerApp.contains("reloj") || lowerApp.contains("horloge")
                val mentionsTimer = combined.contains("timer") || combined.contains("stopwatch") || combined.contains("stoppuhr") || combined.contains("chronom")
                if (!isClockApp && !mentionsTimer) continue
                val showsChrono = ex.getBoolean("android.showChronometer", false) || ex.getBoolean("android.chronometerCountDown", false)
                val countDown = ex.getBoolean("android.chronometerCountDown", false)
                val stopwatch = combined.contains("stopwatch") || combined.contains("stoppuhr")
                val intent = n.contentIntent ?: try {
                    packageManager.getLaunchIntentForPackage(pkg)?.let { launch ->
                        PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    }
                } catch (_: Throwable) {
                    null
                }
                if (showsChrono && countDown) {
                    val endAt = n.`when`
                    if (endAt > now) {
                        found = NotchTimer(
                            title = title.ifEmpty { "Timer" },
                            appLabel = appLabel,
                            stopwatch = false,
                            running = true,
                            anchorMs = endAt,
                            icon = iconFor(pkg),
                            pendingIntent = intent,
                            key = sbn.key,
                        )
                    }
                } else if (showsChrono && !countDown && stopwatch) {
                    val startAt = n.`when`
                    if (startAt > 0L) {
                        found = NotchTimer(
                            title = title.ifEmpty { "Stopwatch" },
                            appLabel = appLabel,
                            stopwatch = true,
                            running = true,
                            anchorMs = startAt,
                            icon = iconFor(pkg),
                            pendingIntent = intent,
                            key = sbn.key,
                        )
                    }
                } else if (mentionsTimer) {
                    // A paused timer usually shows its remaining time as text instead of a chronometer.
                    val m = Regex("(\\d{1,2}:)?\\d{1,2}:\\d{2}").find(text)
                    if (m != null) {
                        val parts = m.value.split(":").mapNotNull { it.toLongOrNull() }
                        val remaining = when (parts.size) {
                            3 -> (parts[0] * 3600L + parts[1] * 60L + parts[2]) * 1000L
                            2 -> (parts[0] * 60L + parts[1]) * 1000L
                            else -> 0L
                        }
                        if (remaining > 0L) {
                            found = NotchTimer(
                                title = title.ifEmpty { "Timer" },
                                appLabel = appLabel,
                                stopwatch = false,
                                running = false,
                                anchorMs = remaining,
                                icon = iconFor(pkg),
                                pendingIntent = intent,
                                key = sbn.key,
                            )
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }
        phoneTimer = found
    }

    private fun refreshNotifications() {
        if (!LantasNotificationListener.hasAccess(this)) {
            notifications = emptyList()
            return
        }
        val timerKey = phoneTimer?.key
        val list = try {
            LantasNotificationListener.active()
                .filter { it.packageName != packageName && it.packageName != "android" && it.key != timerKey }
                .sortedByDescending { it.postTime }
                .take(8)
        } catch (_: Throwable) {
            emptyList()
        }
        val out = ArrayList<NotchNotification>()
        for (sbn in list) {
            if (out.size >= 3) break
            try {
                val n = sbn.notification
                val extras = n.extras
                val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
                val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
                    ?: extras.getCharSequence(Notification.EXTRA_TEXT)
                    ?: extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT))
                    ?.toString()
                    ?.replace(Regex("\\s+"), " ")
                    ?.trim()
                    .orEmpty()
                if (title.isEmpty() && text.isEmpty()) continue
                val appLabel = labelFor(sbn.packageName)
                val icon = iconFor(sbn.packageName) ?: try {
                    n.smallIcon?.loadDrawable(this)
                } catch (_: Throwable) {
                    null
                }
                out.add(
                    NotchNotification(
                        key = sbn.key,
                        title = title.ifEmpty { appLabel },
                        text = text,
                        appLabel = appLabel,
                        icon = icon,
                        time = sbn.postTime,
                        pendingIntent = n.contentIntent,
                    ),
                )
            } catch (_: Throwable) {
            }
        }
        notifications = out
    }

    private fun refreshBattery() {
        try {
            val i = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (i != null) {
                val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
                batteryPct = if (level >= 0 && scale > 0) (level * 100 / scale).coerceIn(0, 100) else batteryPct
                val status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
                charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            }
        } catch (_: Throwable) {
        }
    }

    private fun refreshAlarm() {
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val next = am?.nextAlarmClock
            alarmText = if (next != null) android.text.format.DateFormat.getTimeFormat(this).format(Date(next.triggerTime)) else ""
        } catch (_: Throwable) {
            alarmText = ""
        }
    }

    override fun onOpenNotification(item: NotchNotification) {
        try {
            item.pendingIntent?.send()
            view?.collapseFromHost()
        } catch (_: Throwable) {
            toast("Could not open that notification.")
        }
        main.postDelayed({ refreshLiveData() }, 400L)
    }

    override fun onDismissNotification(item: NotchNotification) {
        try {
            LantasNotificationListener.instance?.cancelNotification(item.key)
        } catch (_: Throwable) {
        }
        main.postDelayed({ refreshLiveData() }, 160L)
    }

    override fun onClearNotifications() {
        val listener = LantasNotificationListener.instance
        for (item in notifications) {
            try {
                listener?.cancelNotification(item.key)
            } catch (_: Throwable) {
            }
        }
        main.postDelayed({ refreshLiveData() }, 200L)
    }

    override fun onMediaPrev() {
        mediaAction("prev")
    }

    override fun onMediaPlayPause() {
        mediaAction("toggle")
    }

    override fun onMediaNext() {
        mediaAction("next")
    }

    private fun mediaAction(kind: String) {
        val tc = activeController?.transportControls
        var handled = false
        if (tc != null) {
            try {
                when (kind) {
                    "prev" -> {
                        tc.skipToPrevious()
                        handled = true
                    }
                    "next" -> {
                        tc.skipToNext()
                        handled = true
                    }
                    else -> {
                        if (media.playing) tc.pause() else tc.play()
                        handled = true
                    }
                }
            } catch (_: Throwable) {
                handled = false
            }
        }
        if (!handled) {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            val code = when (kind) {
                "prev" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
                "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
                else -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            }
            try {
                am?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
                am?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
            } catch (_: Throwable) {
            }
        }
        main.postDelayed({ refreshLiveData() }, 350L)
    }

    override fun onRequestNotificationAccess() {
        val ctx = this
        val detail = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                putExtra(
                    Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    LantasNotificationListener.component(ctx).flattenToString(),
                )
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } else {
            null
        }
        var opened = false
        if (detail != null) {
            try {
                startActivity(detail)
                opened = true
            } catch (_: Throwable) {
                opened = false
            }
        }
        if (!opened) {
            try {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Throwable) {
                openAppDetails()
            }
        }
    }

    private fun openAppDetails() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (_: Throwable) {
        }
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

    private fun toast(text: String) {
        try {
            android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_SHORT).show()
        } catch (_: Throwable) {
        }
    }

    companion object {
        const val CHANNEL = "lantas_notch"
        const val NOTIFICATION_ID = 9101
        const val ACTION_STOP = "app.lantas.mobile.notch.STOP"
        const val EXTRA_STATE = "state"
        const val EXTRA_TITLE = "title"
        const val EXTRA_DETAIL = "detail"
        const val EXTRA_PROMPT = "prompt"

        @Volatile
        var instance: LantasNotchService? = null
            private set

        @Volatile
        private var pendingPrompt: String = ""

        fun isRunning(): Boolean = instance?.view != null

        /** Returns the prompt typed in the notch once, then clears it. */
        fun takePrompt(): String {
            val value = pendingPrompt
            pendingPrompt = ""
            return value
        }

        fun update(context: Context, state: String, title: String, detail: String, prompt: String = "") {
            val intent = Intent(context, LantasNotchService::class.java).apply {
                putExtra(EXTRA_STATE, state)
                putExtra(EXTRA_TITLE, title.take(80))
                putExtra(EXTRA_DETAIL, detail.take(400))
                putExtra(EXTRA_PROMPT, prompt.take(240))
            }
            val running = instance
            if (running != null) {
                running.main.post {
                    running.view?.applyState(state, title.take(80), detail.take(400), prompt.take(240))
                }
            } else {
                startService(context, intent)
            }
        }

        /** Merges a config patch, saves it, and applies it live when the notch is on. */
        fun configure(context: Context, patch: JSONObject): NotchConfig {
            val running = instance
            val base = running?.config ?: NotchConfig.load(context)
            val next = base.withPatch(patch)
            NotchConfig.save(context, next)
            if (running != null) running.applyConfig(next, true)
            return next
        }

        fun loadConfig(context: Context): NotchConfig = instance?.config ?: NotchConfig.load(context)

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
