package app.lantas.mobile.device

import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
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
 *    tap, type, swipe and press keys on the phone itself;
 *  - real media volume and media keys;
 *  - all-files access and battery exemption shortcuts;
 *  - opening any installed app by name.
 */
class LantasDeviceModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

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
            val intent: Intent = when (target) {
                "accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                "files" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    try {
                        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$pkg"))
                    } catch (_: Throwable) {
                        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                    }
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
                }
                "battery" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$pkg"))
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
                }
                "notifications" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg)
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
                }
                else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
            promise.resolve(JSONObject().put("ok", true).toString())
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

    private fun needService(): LantasAccessibilityService {
        return service() ?: throw IllegalStateException(
            "Android's accessibility service for Lantas is off. Open Settings → Mobile control → Turn on accessibility.",
        )
    }

    @ReactMethod
    fun run(action: String, args: ReadableMap, promise: Promise) {
        try {
            val out = when (action) {
                "screen" -> screen()
                "tap" -> tap(args)
                "long_press" -> longPress(args)
                "tap_text" -> tapText(args)
                "type" -> type(args)
                "swipe" -> swipe(args)
                "key" -> key(args)
                "open_app" -> openApp(args)
                "wait" -> waitFor(args)
                "volume" -> volume(args)
                "media" -> media(args)
                "screenshot" -> screenshot()
                else -> fail("Unknown device action \"$action\".")
            }
            promise.resolve(out.toString())
        } catch (e: Throwable) {
            promise.resolve(fail(e.message ?: "The phone did not do that.").toString())
        }
    }

    private fun screen(): JSONObject {
        val s = needService()
        if (!isAccessibilityEnabled()) {
            return fail("Android's accessibility service for Lantas is off. Open Settings → Mobile control → Turn on accessibility.")
        }
        val snap = s.readSnapshot()
        val text = s.screenText(snap)
        val shot = s.captureJpeg()
        val out = JSONObject()
        out.put("ok", true)
        out.put("text", if (shot != null) "$text\n\nA screenshot of the screen is attached." else text)
        out.put("packageName", snap.packageName ?: JSONObject.NULL)
        out.put("width", snap.displayWidth)
        out.put("height", snap.displayHeight)
        out.put("screenshot", shot ?: JSONObject.NULL)
        return out
    }

    private fun screenshot(): JSONObject {
        val s = needService()
        val shot = s.captureJpeg()
        if (shot == null) return fail("Android did not share the screen. Some secure pages block screenshots.")
        return ok("Screenshot taken.", { put("screenshot", shot) })
    }

    private fun tap(args: ReadableMap): JSONObject {
        val s = needService()
        val x = num(args, "x")
        val y = num(args, "y")
        if (x.isNaN() || y.isNaN()) return fail("Give x and y in screen pixels.")
        return if (s.tap(x.toFloat(), y.toFloat())) ok("Tapped (${x.toInt()}, ${y.toInt()}). Read the screen to see what changed.")
        else fail("The tap at (${x.toInt()}, ${y.toInt()}) was not sent.")
    }

    private fun longPress(args: ReadableMap): JSONObject {
        val s = needService()
        val x = num(args, "x")
        val y = num(args, "y")
        if (x.isNaN() || y.isNaN()) return fail("Give x and y in screen pixels.")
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
        val (done, message) = s.typeText(text)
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
                val pct = if (raw in 0.0..1.0) Math.round(raw * 100).toInt() else Math.round(raw).toInt()
                setVolumeLevel(pct)
            }
            else -> fail("Unknown volume mode \"$action\".")
        }
    }

    private fun media(args: ReadableMap): JSONObject {
        val am = audio() ?: return fail("This phone has no media audio to control.")
        val action = str(args, "action").lowercase()
        val code = when (action) {
            "play_pause", "pause", "resume", "play" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "next", "next_song" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "previous", "previous_song" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            "stop" -> KeyEvent.KEYCODE_MEDIA_STOP
            "play_only" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause_only" -> KeyEvent.KEYCODE_MEDIA_PAUSE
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
            "media_play_pause", "play_pause", "media_pause", "media_resume" -> media(simpleArgs("play_pause"))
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
        return com.facebook.react.bridge.JavaOnlyMap().apply {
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
        return ok("Waited ${ms} ms. Read the screen to see the new state.")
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
        return fail("I could not find an app called \"$query\" on this phone.")
    }
}
