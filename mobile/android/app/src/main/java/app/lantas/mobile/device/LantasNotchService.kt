package app.lantas.mobile.device

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import android.media.AudioManager
import android.media.ToneGenerator
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Base64
import android.view.Gravity
import android.view.KeyEvent
import android.view.WindowManager
import androidx.core.content.FileProvider
import app.lantas.mobile.MainActivity
import app.lantas.mobile.R
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * Draws the Lantas notch over other apps (the Android "display over other apps"
 * permission). It is a foreground service so Android keeps it alive while the
 * assistant runs tasks. The JS side calls it through LantasDeviceModule, and
 * the notch itself can send a prompt back to the Lantas assistant.
 *
 * The service owns the live data the notch shows: media sessions, notifications,
 * clipboard, timers, quick-share targets and the task prompt hub.
 */
class LantasNotchService : Service(), LantasNotchView.Host {

    private var view: LantasNotchView? = null
    private var params: WindowManager.LayoutParams? = null
    private var windowManager: WindowManager? = null
    private val main = Handler(Looper.getMainLooper())

    // Live data.
    private var media = NotchMedia()
    private var activeController: MediaController? = null
    private var notifications: List<NotchNotification> = emptyList()
    private var clipboardText = ""
    private var lastLiveRefresh = 0L
    private var lastPage = 0

    // Quick Share.
    private val shareCache = HashMap<String, List<NotchShareTarget>>()
    private val iconCache = ConcurrentHashMap<String, Drawable>()
    private var captureInFlight = false
    private var shareCaptureTried = false

    // Timer.
    private var timerRunning = false
    private var timerPaused = false
    private var timerEndAt = 0L
    private var timerRemainingMs = 0L

    private val tickRunnable = object : Runnable {
        override fun run() {
            val now = SystemClock.uptimeMillis()
            tickTimer()
            val v = view
            if (v != null && v.needsLiveRefresh()) {
                if (now - lastLiveRefresh >= 850L) refreshLiveData()
            }
            main.postDelayed(this, if (timerRunning) 250L else 500L)
        }
    }

    /* --------------------------------------------------------- lifecycle */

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
        v.host = this
        view = v
        val lp = WindowManager.LayoutParams(
            dp(240),
            collapsedHeight(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            collapsedFlags(),
            android.graphics.PixelFormat.TRANSLUCENT,
        )
        lp.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        lp.x = 0
        lp.y = 0
        params = lp
        try {
            windowManager?.addView(v, lp)
        } catch (_: Throwable) {
            view = null
            stopSelf()
            return
        }
        refreshLiveData()
        pushTimerToView()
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
        view?.applyState(state, title, detail, prompt)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        main.removeCallbacks(tickRunnable)
        try {
            view?.let { windowManager?.removeView(it) }
        } catch (_: Throwable) {
        }
        view = null
        activeController = null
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
                .setContentText("Lantas shows music, timers, alerts and its AI at the top of the screen.")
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

    /* ----------------------------------------------------------- window */

    private fun baseFlags(): Int =
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED

    private fun collapsedFlags(): Int =
        baseFlags() or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL

    private fun expandedFlags(): Int =
        baseFlags() or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE

    private fun statusBarHeight(): Int {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        return if (id > 0) resources.getDimensionPixelSize(id) else dp(28)
    }

    private fun collapsedHeight(): Int = statusBarHeight() + dp(52)

    override fun onExpandRequested() {
        val v = view ?: return
        val lp = params ?: return
        lp.width = WindowManager.LayoutParams.MATCH_PARENT
        lp.height = WindowManager.LayoutParams.MATCH_PARENT
        lp.flags = expandedFlags()
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
        try {
            windowManager?.updateViewLayout(v, lp)
            v.requestLayout()
            v.post { v.beginExpand() }
        } catch (_: Throwable) {
        }
    }

    override fun onCollapseFinished() {
        val v = view ?: return
        val lp = params ?: return
        lp.width = dp(240)
        lp.height = collapsedHeight()
        lp.flags = collapsedFlags()
        lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
        try {
            windowManager?.updateViewLayout(v, lp)
            v.resetCollapsed()
        } catch (_: Throwable) {
        }
    }

    override fun onKeyboard(show: Boolean) {
        val v = view ?: return
        val lp = params ?: return
        if (!v.isExpandedNow()) return
        lp.flags = if (show) baseFlags() else expandedFlags()
        lp.softInputMode = if (show) {
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
        } else {
            WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
        }
        try {
            windowManager?.updateViewLayout(v, lp)
            v.requestLayout()
        } catch (_: Throwable) {
        }
    }

    override fun onLaunchApp() {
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

    override fun onPageChanged(page: Int) {
        lastPage = page
        main.post {
            refreshLiveData()
            if (page == 2) {
                if (!shareCaptureTried) {
                    shareCaptureTried = true
                    triggerScreenCapture()
                }
                refreshShareTargetsForCurrent(true)
            }
        }
    }

    override fun onShareModeChanged() {
        main.post {
            refreshShareTargetsForCurrent(true)
            view?.invalidate()
        }
    }

    override fun onSubmitPrompt(text: String) {
        submitPrompt(text)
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

    /* ---------------------------------------------------------- timers */

    fun addTimer(minutes: Int) {
        addTimerMs(minutes * 60_000L)
    }

    fun addTimerMs(ms: Long) {
        if (ms <= 0L) return
        val now = SystemClock.uptimeMillis()
        if (timerRunning) {
            timerEndAt += ms
        } else {
            val base = if (timerPaused) timerRemainingMs else 0L
            timerEndAt = now + base + ms
            timerRunning = true
            timerPaused = false
        }
        timerRemainingMs = (timerEndAt - now).coerceAtLeast(0L)
        pushTimerToView()
        val message = formatTimerText(timerRemainingMs) + " left. Swipe to Live to watch it count down."
        view?.applyState("done", "Timer set", message)
        main.removeCallbacks(tickRunnable)
        main.post(tickRunnable)
    }

    fun timerToggle() {
        val now = SystemClock.uptimeMillis()
        if (timerRunning) {
            timerRemainingMs = (timerEndAt - now).coerceAtLeast(0L)
            timerRunning = false
            timerPaused = timerRemainingMs > 0L
        } else if (timerPaused) {
            timerEndAt = now + timerRemainingMs
            timerRunning = timerRemainingMs > 0L
            timerPaused = !timerRunning
        }
        pushTimerToView()
        view?.invalidate()
    }

    fun timerCancel() {
        timerRunning = false
        timerPaused = false
        timerEndAt = 0L
        timerRemainingMs = 0L
        pushTimerToView()
        view?.invalidate()
    }

    fun timerMessage(): String {
        return when {
            timerRunning || timerPaused -> {
                val label = if (timerPaused) "Timer paused at " else "Timer: "
                label + formatTimerText(timerRemainingMs) + " left."
            }
            else -> "No timer is running."
        }
    }

    private fun pushTimerToView() {
        view?.updateTimer(timerRemainingMs, timerRunning, timerPaused)
    }

    private fun tickTimer() {
        if (!timerRunning) return
        val remaining = timerEndAt - SystemClock.uptimeMillis()
        if (remaining <= 0L) {
            timerRunning = false
            timerPaused = false
            timerRemainingMs = 0L
            pushTimerToView()
            alarmTimerDone()
        } else {
            timerRemainingMs = remaining
            pushTimerToView()
        }
    }

    private fun alarmTimerDone() {
        view?.timerFinished()
        try {
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0L, 420L, 180L, 420L), -1))
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(longArrayOf(0L, 420L, 180L, 420L), -1)
                }
            }
        } catch (_: Throwable) {
        }
        try {
            val tone = ToneGenerator(AudioManager.STREAM_ALARM, 85)
            tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 700)
            main.postDelayed({
                try {
                    tone.release()
                } catch (_: Throwable) {
                }
            }, 1100L)
        } catch (_: Throwable) {
        }
    }

    override fun onTimerAdd(minutes: Int) {
        addTimer(minutes)
    }

    override fun onTimerToggle() {
        timerToggle()
    }

    override fun onTimerCancel() {
        timerCancel()
    }

    /* ----------------------------------------------------- live data */

    fun onSystemDataChanged() {
        main.post {
            refreshLiveData()
            view?.invalidate()
        }
    }

    private fun refreshLiveData() {
        refreshClipboard()
        refreshMedia()
        refreshNotifications()
        view?.setLiveData(media, notifications, LantasNotificationListener.hasAccess(this), clipboardText, clipboardText.isNotEmpty())
        lastLiveRefresh = SystemClock.uptimeMillis()
    }

    private fun refreshClipboard() {
        try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip
            if (clip != null && clip.itemCount > 0) {
                val value = clip.getItemAt(0).coerceToText(this)?.toString()?.trim().orEmpty()
                if (value.isNotEmpty()) clipboardText = value.take(400)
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
                controller = playing ?: sessions.firstOrNull { it.playbackState != null || it.metadata != null }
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

    private fun refreshNotifications() {
        if (!LantasNotificationListener.hasAccess(this)) {
            notifications = emptyList()
            return
        }
        val list = try {
            LantasNotificationListener.active()
                .filter { it.packageName != packageName }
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
                val appLabel = try {
                    val pm = packageManager
                    pm.getApplicationLabel(pm.getApplicationInfo(sbn.packageName, 0)).toString()
                } catch (_: Throwable) {
                    sbn.packageName
                }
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

    override fun onOpenNotification(item: NotchNotification) {
        try {
            item.pendingIntent?.send()
            view?.collapseFromHost()
        } catch (_: Throwable) {
            try {
                android.widget.Toast.makeText(this, "Could not open that notification.", android.widget.Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
            }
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

    /* ----------------------------------------------------- quick share */

    override fun onCaptureScreen() {
        triggerScreenCapture()
    }

    private fun triggerScreenCapture() {
        val v = view ?: return
        if (captureInFlight) return
        val acc = LantasAccessibilityService.instance
        if (acc == null) {
            v.setScreenCapture(null, "")
            return
        }
        captureInFlight = true
        v.setShareCapturing(true)
        Thread {
            var file: File? = null
            try {
                val base64 = acc.captureJpeg(1080, 80)
                if (base64 != null) {
                    val bytes = Base64.decode(base64, Base64.DEFAULT)
                    val dir = File(cacheDir, "notch_share").apply { mkdirs() }
                    val out = File(dir, "screen.jpg")
                    out.outputStream().use { it.write(bytes) }
                    file = out
                }
            } catch (_: Throwable) {
                file = null
            }
            main.post {
                captureInFlight = false
                view?.setScreenCapture(file, if (file != null) "Current screen" else "")
                view?.invalidate()
            }
        }.start()
    }

    private fun refreshShareTargetsForCurrent(force: Boolean) {
        val v = view ?: return
        val payload = v.currentSharePayload()
        val category = if (payload.kind == "text") "text" else "image"
        val mime = if (category == "text") {
            "text/plain"
        } else {
            val f = payload.file
            val raw = if (f != null) mimeOf(f) else "image/*"
            if (raw.startsWith("image/")) "image/*" else raw
        }
        val cacheKey = "$category::$mime"
        if (!force && shareCache.containsKey(cacheKey)) {
            v.setShareTargets(category, shareCache[cacheKey] ?: emptyList(), false)
            return
        }
        v.setShareTargets(category, shareCache[cacheKey] ?: emptyList(), true)
        Thread {
            val targets = queryShareTargets(mime)
            main.post {
                shareCache[cacheKey] = targets
                view?.setShareTargets(category, targets, false)
            }
        }.start()
    }

    private fun queryShareTargets(mime: String): List<NotchShareTarget> {
        val out = ArrayList<NotchShareTarget>()
        val seen = HashSet<String>()
        val pm = packageManager
        val send = Intent(Intent.ACTION_SEND).apply { type = mime }
        val matches = try {
            pm.queryIntentActivities(send, PackageManager.MATCH_DEFAULT_ONLY)
        } catch (_: Throwable) {
            emptyList()
        }
        for (info in matches) {
            val pkg = info.activityInfo?.packageName ?: continue
            if (pkg == packageName || !seen.add(pkg)) continue
            val label = try {
                info.loadLabel(pm).toString()
            } catch (_: Throwable) {
                pkg
            }
            out.add(NotchShareTarget(label, pkg, iconFor(pkg)))
            if (out.size >= 8) break
        }
        return out
    }

    override fun onShareTarget(target: NotchShareTarget, payload: NotchSharePayload) {
        val send = buildSendIntent(payload)
        if (send == null) {
            toast("Nothing to share yet.")
            return
        }
        val direct = Intent(send).apply {
            setPackage(target.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
            startActivity(direct)
            view?.collapseFromHost()
        } catch (_: Throwable) {
            try {
                startActivity(Intent.createChooser(send, "Share with").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                view?.collapseFromHost()
            } catch (_: Throwable) {
                toast("Could not share to ${target.label}.")
            }
        }
    }

    override fun onSystemShare(payload: NotchSharePayload) {
        val send = buildSendIntent(payload)
        if (send == null) {
            toast("Nothing to share yet.")
            return
        }
        try {
            startActivity(Intent.createChooser(send, "Share with").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            view?.collapseFromHost()
        } catch (_: Throwable) {
            toast("Could not open the share sheet.")
        }
    }

    private fun buildSendIntent(payload: NotchSharePayload): Intent? {
        if (payload.kind == "text") {
            val text = payload.text
            if (text.isBlank()) return null
            return Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
                putExtra(Intent.EXTRA_SUBJECT, "Shared from Lantas")
            }
        }
        val file = payload.file ?: return null
        if (!file.exists()) return null
        return try {
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            Intent(Intent.ACTION_SEND).apply {
                type = mimeOf(file)
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newUri(contentResolver, "Lantas file", uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun toast(text: String) {
        try {
            android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_SHORT).show()
        } catch (_: Throwable) {
        }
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

    private fun formatTimerText(ms: Long): String {
        val total = (ms + 999L) / 1000L
        val h = total / 3600L
        val m = (total % 3600L) / 60L
        val s = total % 60L
        return if (h > 0L) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%02d:%02d", m, s)
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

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
