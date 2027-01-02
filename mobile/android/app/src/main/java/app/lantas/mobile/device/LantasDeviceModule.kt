package app.lantas.mobile.device

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.view.KeyEvent
import android.view.accessibility.AccessibilityManager
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import org.json.JSONObject

/**
 * The native side of Lantas for Android. It adds what Expo Go cannot:
 *  - Android's accessibility service (OpenPhoneUse style) to read the screen,
 *    tap, long-press, type, swipe, scroll, open apps/links and press keys;
 *  - the Lantas notch: a macOS-style notch at the camera (or a floating
 *    capsule) with a one-line AI bar, Shelf & Clipboard, a music player page
 *    and phone Clock timer controls, plus a customizer;
 *  - real media volume and media keys;
 *  - all-files access and battery exemption shortcuts;
 *  - opening any installed app by name.
 */
class LantasDeviceModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        contextRef = reactContext
    }

    override fun getName(): String = "LantasDevice"

    /* ------------------------------------------------------------ status */

    private fun service(): LantasAccessibilityService? = LantasAccessibilityService.instance

    private fun isAccessibilityEnabled(): Boolean {
        val manager = reactContext.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
        if (manager != null) {
            try {
                val enabled = manager.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                for (info in enabled) {
                    val serviceInfo = info.resolveInfo?.serviceInfo ?: continue
                    if (serviceInfo.packageName == reactContext.packageName &&
                        serviceInfo.name == LantasAccessibilityService::class.java.name
                    ) {
                        return true
                    }
                }
            } catch (_: Throwable) {
            }
        }
        if (service() != null) return true
        // The service can be enabled before Android connects it.
        val setting = try {
            Settings.Secure.getString(reactContext.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        } catch (_: Throwable) {
            ""
        }
        return setting.split(':').any {
            it.startsWith("${reactContext.packageName}/${LantasAccessibilityService::class.java.name}") ||
                it.startsWith("${reactContext.packageName}/.device.LantasAccessibilityService")
        }
    }

    private fun hasAllFiles(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                Environment.isExternalStorageManager()
            } catch (_: Throwable) {
                false
            }
        } else true
    }

    private fun audio(): AudioManager? =
        reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    private fun volumePercent(): Int {
        val am = audio() ?: return 0
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        if (max <= 0) return 0
        return Math.round(am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / max)
    }

    @ReactMethod
    fun status(promise: Promise) {
        try {
            val out = JSONObject()
            out.put("native", true)
            out.put("accessibility", isAccessibilityEnabled())
            out.put("allFiles", hasAllFiles())
            out.put("sdk", Build.VERSION.SDK_INT)
            out.put("volume", volumePercent())
            val am = audio()
            out.put("muted", am?.getStreamVolume(AudioManager.STREAM_MUSIC) == 0)
            out.put("overlay", Settings.canDrawOverlays(reactContext))
            out.put("notch", LantasNotchService.isRunning())
            promise.resolve(out.toString())
        } catch (e: Throwable) {
            promise.reject("E_STATUS", e.message ?: "Could not read the device status", e)
        }
    }

    @ReactMethod
    fun openSettings(target: String, promise: Promise) {
        try {
            val ctx = reactContext
            val pkg = ctx.packageName
            val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
            // Some phones do not have every settings page. Each list ends with the
            // app's own details page, so the button always opens something useful.
            val candidates: List<Intent> = when (target) {
                "accessibility" -> listOf(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS), details)
                "files" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    listOf(
                        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$pkg")),
                        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION),
                        details,
                    )
                } else {
                    listOf(details)
                }
                "overlay", "notch" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    listOf(
                        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$pkg")),
                        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
                        details,
                    )
                } else {
                    listOf(details)
                }
                "battery" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    listOf(
                        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$pkg")),
                        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                        details,
                    )
                } else {
                    listOf(details)
                }
                "notifications" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    listOf(
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg),
                        details,
                    )
                } else {
                    listOf(details)
                }
                "notificationaccess" -> {
                    val list = ArrayList<Intent>()
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        try {
                            list.add(
                                Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                                    putExtra(
                                        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                                        LantasNotificationListener.component(ctx).flattenToString(),
                                    )
                                },
                            )
                        } catch (_: Throwable) {
                        }
                    }
                    list.add(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                    list.add(details)
                    list
                }
                else -> listOf(details)
            }
            var lastError: Throwable? = null
            for (intent in candidates) {
                try {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    ctx.startActivity(intent)
                    promise.resolve(JSONObject().put("ok", true).toString())
                    return
                } catch (e: Throwable) {
                    lastError = e
                }
            }
            promise.reject("E_SETTINGS", lastError?.message ?: "Could not open Android settings", lastError)
        } catch (e: Throwable) {
            promise.reject("E_SETTINGS", e.message ?: "Could not open Android settings", e)
        }
    }

    /* -------------------------------------------------------------- run */

    private fun ok(text: String, extra: JSONObject.() -> Unit = {}): JSONObject {
        val out = JSONObject()
        out.put("ok", true)
        out.put("text", text)
        out.extra()
        return out
    }

    private fun fail(text: String): JSONObject {
        val out = JSONObject()
        out.put("ok", false)
        out.put("text", text)
        return out
    }

    private fun str(args: ReadableMap, key: String): String {
        if (!args.hasKey(key) || args.isNull(key)) return ""
        return try {
            args.getString(key) ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    private fun num(args: ReadableMap, key: String): Double {
        if (!args.hasKey(key) || args.isNull(key)) return Double.NaN
        return try {
            args.getDouble(key)
        } catch (_: Throwable) {
            Double.NaN
        }
    }

    private fun intOrNull(args: ReadableMap, key: String): Int? {
        if (!args.hasKey(key) || args.isNull(key)) return null
        val raw = num(args, key)
        if (!raw.isNaN()) return raw.toInt()
        val parsed = str(args, key).trim().toIntOrNull()
        return parsed
    }

    private fun bool(args: ReadableMap?, key: String, fallback: Boolean = false): Boolean {
        if (args == null || !args.hasKey(key) || args.isNull(key)) return fallback
        return try {
            args.getBoolean(key)
        } catch (_: Throwable) {
            fallback
        }
    }

    private fun needService(): LantasAccessibilityService {
        return service() ?: throw IllegalStateException(
            "Android's accessibility service for Lantas is off. Open Settings → Mobile control → Turn on accessibility.",
        )
    }

    @ReactMethod
    fun run(action: String, args: ReadableMap, promise: Promise) {
        try {
            val out = when (action) {
                "screen" -> screen(args)
                "tap" -> tap(args)
                "long_press" -> longPress(args)
                "tap_text" -> tapText(args)
                "type" -> type(args)
                "swipe" -> swipe(args)
                "scroll" -> scroll(args)
                "key" -> key(args)
                "open_app" -> openApp(args)
                "open_uri" -> openUri(args)
                "list_apps" -> listApps(args)
                "wait" -> waitFor(args)
                "volume" -> volume(args)
                "media" -> media(args)
                "screenshot" -> screenshot(args)
                "notch" -> notch(args)
                else -> fail("Unknown device action \"$action\".")
            }
            promise.resolve(out.toString())
        } catch (e: Throwable) {
            promise.resolve(fail(e.message ?: "The phone did not do that.").toString())
        }
    }

    private fun screen(args: ReadableMap): JSONObject {
        val s = needService()
        if (!isAccessibilityEnabled()) {
            return fail("Android's accessibility service for Lantas is off. Open Settings → Mobile control → Turn on accessibility.")
        }
        val snap = s.readSnapshot()
        if (snap.ownAppInFront) {
            return fail("Lantas is in front right now. Open the app you want to control (for example with open_app), wait a moment, then read the screen again.")
        }
        val text = s.screenText(snap)
        val wantShot = bool(args, "screenshot", true)
        val shot = if (wantShot) s.captureJpeg() else null
        val out = JSONObject()
        out.put("ok", true)
        out.put("text", if (shot != null) "$text\n\nA screenshot of the screen is attached." else text)
        out.put("packageName", snap.packageName ?: JSONObject.NULL)
        out.put("width", snap.displayWidth)
        out.put("height", snap.displayHeight)
        out.put("screenshot", shot ?: JSONObject.NULL)
        return out
    }

    private fun screenshot(args: ReadableMap): JSONObject {
        val s = needService()
        val shot = s.captureJpeg()
        if (shot == null) return fail("Android did not share the screen. Some secure pages block screenshots.")
        return ok("Screenshot taken.", { put("screenshot", shot) })
    }

    private fun tap(args: ReadableMap): JSONObject {
        val s = needService()
        val index = intOrNull(args, "index")
        if (index != null) {
            val (done, message) = s.tapIndex(index, false)
            return if (done) ok(message) else fail(message)
        }
        val x = num(args, "x")
        val y = num(args, "y")
        if (x.isNaN() || y.isNaN()) return fail("Give x and y in screen pixels, or an index from the screen list.")
        return if (s.tap(x.toFloat(), y.toFloat())) ok("Tapped (${x.toInt()}, ${y.toInt()}).")
        else fail("The tap at (${x.toInt()}, ${y.toInt()}) was not sent.")
    }

    private fun longPress(args: ReadableMap): JSONObject {
        val s = needService()
        val index = intOrNull(args, "index")
        if (index != null) {
            val (done, message) = s.tapIndex(index, true)
            return if (done) ok(message) else fail(message)
        }
        val x = num(args, "x")
        val y = num(args, "y")
        if (x.isNaN() || y.isNaN()) return fail("Give x and y in screen pixels, or an index from the screen list.")
        return if (s.tap(x.toFloat(), y.toFloat(), 650)) ok("Long-pressed (${x.toInt()}, ${y.toInt()}).")
        else fail("The long press was not sent.")
    }

    private fun tapText(args: ReadableMap): JSONObject {
        val s = needService()
        val text = str(args, "text").trim()
        if (text.isEmpty()) return fail("Give the text of the control to tap.")
        val (done, message) = s.tapText(text)
        return if (done) ok(message) else fail(message)
    }

    private fun type(args: ReadableMap): JSONObject {
        val s = needService()
        val text = str(args, "text")
        if (text.isEmpty()) return fail("Give the text to type.")
        val index = intOrNull(args, "index")
        val submit = bool(args, "submit", false)
        val (done, message) = s.typeText(text, index, submit)
        return if (done) ok(message) else fail(message)
    }

    private fun swipe(args: ReadableMap): JSONObject {
        val s = needService()
        val dm = reactContext.resources.displayMetrics
        val w = dm.widthPixels.toFloat()
        val h = dm.heightPixels.toFloat()
        val direction = str(args, "direction").lowercase()
        var x1 = num(args, "x1")
        var y1 = num(args, "y1")
        var x2 = num(args, "x2")
        var y2 = num(args, "y2")
        if (x1.isNaN() || y1.isNaN() || x2.isNaN() || y2.isNaN()) {
            when (direction) {
                "down" -> { x1 = w * 0.5; y1 = h * 0.28; x2 = w * 0.5; y2 = h * 0.74 }
                "left" -> { x1 = w * 0.82; y1 = h * 0.5; x2 = w * 0.18; y2 = h * 0.5 }
                "right" -> { x1 = w * 0.18; y1 = h * 0.5; x2 = w * 0.82; y2 = h * 0.5 }
                else -> { x1 = w * 0.5; y1 = h * 0.74; x2 = w * 0.5; y2 = h * 0.28 }
            }
        }
        val duration = num(args, "duration").let { if (it.isNaN()) 320L else it.toLong() }
        val done = s.swipe(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), duration)
        return if (done) ok("Swiped ${direction.ifEmpty { "up" }}.") else fail("The swipe was not sent.")
    }

    private fun scroll(args: ReadableMap): JSONObject {
        val s = needService()
        val direction = str(args, "direction").lowercase().ifEmpty { "down" }
        val index = intOrNull(args, "index")
        val (done, message) = s.scrollBy(direction, index)
        return if (done) ok(message) else fail(message)
    }

    private fun setVolumeLevel(percent: Int): JSONObject {
        val am = audio() ?: return fail("This phone has no media audio to change.")
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val level = Math.round(max.coerceAtLeast(1) * (percent.coerceIn(0, 100) / 100f))
        return try {
            am.setStreamVolume(AudioManager.STREAM_MUSIC, level, 0)
            ok("Media volume is now ${percent.coerceIn(0, 100)}%.")
        } catch (e: Throwable) {
            fail("Android would not change the volume: ${e.message ?: "unknown error"}")
        }
    }

    private fun volume(args: ReadableMap): JSONObject {
        val am = audio() ?: return fail("This phone has no media audio to change.")
        val action = str(args, "mode").lowercase()
        return when (action) {
            "mute" -> setVolumeLevel(0)
            "unmute" -> {
                if (volumePercent() > 0) ok("Media volume is already ${volumePercent()}%.")
                else setVolumeLevel(35)
            }
            "up" -> {
                val step = num(args, "step").let { if (it.isNaN()) 10.0 else it }
                setVolumeLevel(volumePercent() + Math.round(step).toInt())
            }
            "down" -> {
                val step = num(args, "step").let { if (it.isNaN()) 10.0 else it }
                setVolumeLevel(volumePercent() - Math.round(step).toInt())
            }
            "status" -> {
                val pct = volumePercent()
                ok("Media volume is ${pct}%${if (pct == 0) " (muted)" else ""}.")
            }
            "set" -> {
                val raw = num(args, "level")
                if (raw.isNaN()) return fail("Give a level from 0 to 100.")
                // 0-100 is a percent. A true fraction (0.4) still means 40%.
                val pct = if (raw > 0.0 && raw < 1.0) Math.round(raw * 100).toInt() else Math.round(raw).toInt()
                setVolumeLevel(pct)
            }
            else -> fail("Unknown volume mode \"$action\".")
        }
    }

    private fun media(args: ReadableMap): JSONObject {
        val am = audio() ?: return fail("This phone has no media audio to control.")
        val action = str(args, "action").lowercase()
        val code = when (action) {
            "play_pause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "pause", "pause_only" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            "resume", "play", "play_only" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "next", "next_song" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous", "previous_song" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            "stop" -> KeyEvent.KEYCODE_MEDIA_STOP
            else -> 0
        }
        if (code == 0) return fail("Unknown media action \"$action\".")
        return try {
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
            ok("Sent the media key: $action.")
        } catch (e: Throwable) {
            fail("The media key was not sent: ${e.message ?: "unknown error"}")
        }
    }

    private fun key(args: ReadableMap): JSONObject {
        val raw = str(args, "key").lowercase().replace(' ', '_').replace('-', '_')
        return when (raw) {
            "volume_up" -> volume(simpleArgs("up"))
            "volume_down" -> volume(simpleArgs("down"))
            "mute" -> volume(simpleArgs("mute"))
            "unmute" -> volume(simpleArgs("unmute"))
            "media_play_pause", "play_pause" -> media(simpleArgs("play_pause"))
            "media_pause", "pause" -> media(simpleArgs("pause"))
            "media_resume", "media_play", "resume" -> media(simpleArgs("resume"))
            "media_next", "next_song" -> media(simpleArgs("next"))
            "media_previous", "previous_song" -> media(simpleArgs("previous"))
            "media_stop" -> media(simpleArgs("stop"))
            else -> {
                val s = needService()
                val (done, message) = s.pressKey(raw)
                if (done) ok(message) else fail(message)
            }
        }
    }

    private fun simpleArgs(mode: String): ReadableMap {
        return JavaOnlyMap().apply {
            putString("mode", mode)
            putString("action", mode)
        }
    }

    private fun waitFor(args: ReadableMap): JSONObject {
        val raw = num(args, "ms")
        val ms = (if (raw.isNaN()) 800.0 else raw).toLong().coerceIn(0L, 5000L)
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
        }
        return ok("Waited ${ms} ms.")
    }

    private fun openUri(args: ReadableMap): JSONObject {
        val uri = str(args, "uri").ifEmpty { str(args, "url") }.ifEmpty { str(args, "target") }.trim()
        if (uri.isEmpty()) return fail("Give a link, an intent: link or a settings action.")
        return try {
            val ctx = reactContext
            val intent: Intent = when {
                uri.startsWith("android.settings.", ignoreCase = true) -> Intent(uri)
                uri.equals("settings", ignoreCase = true) -> Intent(Settings.ACTION_SETTINGS)
                uri.startsWith("intent:", ignoreCase = true) -> Intent.parseUri(uri, Intent.URI_INTENT_SCHEME)
                uri.contains("://") || uri.startsWith("tel:") || uri.startsWith("sms:") || uri.startsWith("smsto:") ||
                    uri.startsWith("mailto:") || uri.startsWith("geo:") -> Intent(Intent.ACTION_VIEW, Uri.parse(uri))
                else -> Intent(Intent.ACTION_VIEW, Uri.parse("https://$uri"))
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
            ok("Opened $uri.")
        } catch (e: Throwable) {
            fail("Could not open \"$uri\": ${e.message ?: "no app handles it"}")
        }
    }

    private fun listApps(args: ReadableMap): JSONObject {
        val query = str(args, "query").trim().lowercase()
        val pm = reactContext.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val activities = try {
            pm.queryIntentActivities(main, 0)
        } catch (_: Throwable) {
            emptyList()
        }
        val seen = HashSet<String>()
        val rows = ArrayList<Pair<String, String>>()
        for (info in activities) {
            val packageName = info.activityInfo?.packageName ?: continue
            if (!seen.add(packageName)) continue
            val label = try { info.loadLabel(pm).toString() } catch (_: Throwable) { packageName }
            if (query.isNotEmpty() && !label.lowercase().contains(query) && !packageName.lowercase().contains(query)) continue
            rows.add(label to packageName)
        }
        rows.sortBy { it.first.lowercase() }
        if (rows.isEmpty()) {
            return ok(if (query.isEmpty()) "No launchable apps were found." else "No installed app matches \"$query\".")
        }
        val shown = rows.take(80)
        val sb = StringBuilder()
        sb.append(if (query.isEmpty()) "Installed apps (${rows.size}" else "Apps matching \"$query\" (${rows.size}")
        sb.append(if (rows.size > shown.size) ", first ${shown.size} shown" else "")
        sb.append("):\n")
        for ((label, pkg) in shown) sb.append("- ").append(label).append(" — ").append(pkg).append('\n')
        return ok(sb.toString().trim())
    }

    private fun canShowNotch(): Boolean {
        return LantasAccessibilityService.instance != null || Settings.canDrawOverlays(reactContext)
    }

    private fun notch(args: ReadableMap): JSONObject {
        val ctx = reactContext
        val action = str(args, "action").lowercase()
        when (action) {
            "takeprompt" -> return ok(LantasNotchService.takePrompt())
            "off", "disable", "stop" -> {
                LantasNotchService.stop(ctx)
                return ok("Notch turned off.")
            }
            "getconfig" -> return ok(LantasNotchService.loadConfig(ctx).toJson().toString())
            "configure" -> {
                val patch = JSONObject()
                for (key in listOf("style", "size", "shape", "hidden", "offX", "offY")) {
                    if (!args.hasKey(key) || args.isNull(key)) continue
                    when (key) {
                        "style", "size", "shape" -> {
                            val n = num(args, key)
                            if (!n.isNaN()) patch.put(key, n.toInt())
                        }
                        "hidden" -> patch.put(key, bool(args, key))
                        else -> {
                            val n = num(args, key)
                            if (!n.isNaN()) patch.put(key, n)
                        }
                    }
                }
                val next = LantasNotchService.configure(ctx, patch)
                return ok(next.toJson().toString())
            }
            "getboard" -> {
                val withData = args.hasKey("data") && bool(args, "data")
                return ok(LantasBoardStore.exportForSync(ctx, withData).toString())
            }
            "applyboard" -> {
                val raw = str(args, "board")
                if (raw.isEmpty()) return fail("No board data.")
                return try {
                    LantasBoardStore.applyBoard(ctx, JSONObject(raw))
                    LantasNotchService.instance?.onBoardChanged()
                    ok("Board updated.")
                } catch (e: Throwable) {
                    fail("Could not apply the board: ${e.message}")
                }
            }
            "deleteclip" -> {
                LantasBoardStore.deleteClip(ctx, str(args, "id"))
                return ok("Clipboard item deleted.")
            }
            "clearclips" -> {
                LantasBoardStore.clearClips(ctx)
                return ok("Clipboard history cleared.")
            }
            "deleteshelf" -> {
                LantasBoardStore.deleteShelf(ctx, str(args, "id"))
                return ok("Shelf item deleted.")
            }
            "customize" -> {
                val svc = LantasNotchService.instance
                    ?: return fail("Turn the notch on first.")
                svc.openCustomizer()
                return ok("Notch look opened.")
            }
            "place" -> {
                val svc = LantasNotchService.instance
                    ?: return fail("Turn the notch on first.")
                svc.startPlacement()
                return ok("Drag the notch where you want it, then tap Done.")
            }
        }
        if (!canShowNotch()) {
            return fail("Turn on Lantas accessibility (so the notch can sit over the camera) or allow display over other apps.")
        }
        val rawState = str(args, "state").lowercase()
        val state = if (rawState.isEmpty() || rawState in listOf("on", "enable", "start")) "idle" else rawState
        LantasNotchService.update(ctx, state, str(args, "title"), str(args, "detail"), str(args, "prompt"))
        return ok(if (action == "on" || action == "enable" || action == "start") "Notch turned on." else "Notch updated.")
    }

    private fun openApp(args: ReadableMap): JSONObject {
        val query = str(args, "app").ifEmpty { str(args, "package") }.ifEmpty { str(args, "name") }.trim()
        if (query.isEmpty()) return fail("Say which app to open.")
        val pm = reactContext.packageManager
        val pkg = reactContext.packageName
        val wanted = query.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()

        fun launch(packageName: String): Boolean {
            return try {
                val intent = pm.getLaunchIntentForPackage(packageName) ?: return false
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactContext.startActivity(intent)
                true
            } catch (_: Throwable) {
                false
            }
        }

        if (query.contains('.') && launch(query)) {
            val label = try { pm.getApplicationLabel(pm.getApplicationInfo(query, 0)).toString() } catch (_: Throwable) { query }
            return ok("Opened $label.")
        }
        if (wanted == "lantas" || query.equals(pkg, ignoreCase = true)) {
            if (launch(pkg)) return ok("Opened Lantas.")
        }

        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val activities = try {
            pm.queryIntentActivities(main, 0)
        } catch (_: Throwable) {
            emptyList()
        }
        var bestPackage: String? = null
        var bestLabel = ""
        var bestScore = 0
        for (info in activities) {
            val packageName = info.activityInfo?.packageName ?: continue
            if (packageName == pkg) continue
            val label = try { info.loadLabel(pm).toString() } catch (_: Throwable) { packageName }
            val normLabel = label.lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()
            val normPkg = packageName.lowercase()
            val score = when {
                normLabel == wanted || normPkg == query.lowercase() -> 4
                normLabel.startsWith(wanted) -> 3
                normLabel.contains(wanted) || normPkg.endsWith(".$wanted") || normPkg.contains(wanted) -> 2
                else -> 0
            }
            if (score > bestScore) {
                bestScore = score
                bestPackage = packageName
                bestLabel = label
            }
        }
        if (bestPackage != null && launch(bestPackage)) return ok("Opened $bestLabel.")
        val known = mapOf(
            "youtube" to "com.google.android.youtube",
            "youtube music" to "com.google.android.apps.youtube.music",
            "spotify" to "com.spotify.music",
            "chrome" to "com.android.chrome",
            "maps" to "com.google.android.apps.maps",
            "gmail" to "com.google.android.gm",
            "settings" to "com.android.settings",
            "play store" to "com.android.vending",
            "whatsapp" to "com.whatsapp",
            "instagram" to "com.instagram.android",
            "telegram" to "org.telegram.messenger",
            "photos" to "com.google.android.apps.photos",
            "calendar" to "com.google.android.calendar",
            "clock" to "com.google.android.deskclock",
            "messages" to "com.google.android.apps.messaging",
            "phone" to "com.google.android.dialer",
        )
        val fallback = known[wanted] ?: known[query.lowercase()]
        if (fallback != null && launch(fallback)) return ok("Opened $query.")
        return fail("I could not find an app called \"$query\" on this phone. Use list_apps to see installed apps.")
    }

    companion object {
        @Volatile
        private var contextRef: ReactApplicationContext? = null

        /**
         * Tells the JS side that a prompt was typed in the notch. Returns false
         * when the React instance is not running, so the caller opens the app.
         */
        fun emitNotchPrompt(): Boolean {
            val ctx = contextRef ?: return false
            val active = try {
                ctx.hasActiveReactInstance()
            } catch (_: Throwable) {
                false
            }
            if (!active) return false
            return try {
                ctx.emitDeviceEvent("LantasNotchPrompt", "prompt")
                true
            } catch (_: Throwable) {
                false
            }
        }

        /** Tells the JS side that the notch stop button was tapped. */
        fun emitNotchStop(): Boolean {
            val ctx = contextRef ?: return false
            val active = try {
                ctx.hasActiveReactInstance()
            } catch (_: Throwable) {
                false
            }
            if (!active) return false
            return try {
                ctx.emitDeviceEvent("LantasNotchStop", "stop")
                true
            } catch (_: Throwable) {
                false
            }
        }

        /** Tells the JS side that the clipboard or Shelf changed on this phone. */
        fun emitNotchBoard(): Boolean {
            val ctx = contextRef ?: return false
            val active = try {
                ctx.hasActiveReactInstance()
            } catch (_: Throwable) {
                false
            }
            if (!active) return false
            return try {
                ctx.emitDeviceEvent("LantasNotchBoard", "board")
                true
            } catch (_: Throwable) {
                false
            }
        }
    }
}
