package app.lantas.mobile.device

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Shared board for the notch: clipboard history and the Shelf.
 *
 * Original Lantas code. It keeps two lists in SharedPreferences and the Shelf
 * files in Download/Lantas Shelf:
 *  - clipboard history: text copied on this phone, plus text synced from the
 *    paired computer (each item says where it came from, and can be deleted);
 *  - Shelf: files shared to Lantas from any app (Android share sheet), plus
 *    files synced from the computer.
 *
 * The phone sync bridge (JS) reads [exportForSync], sends it to the computer's
 * phone server, then writes the merged answer back with [applyBoard].
 * The notch and the app read [clips] and [shelf].
 */
object LantasBoardStore {

    private const val PREFS = "lantas_board"
    private const val MAX_CLIPS = 60
    private const val MAX_LOCAL_CLIPS = 40
    private const val MAX_TOMBSTONES = 200
    /** Files larger than this stay only on the phone. */
    private const val MAX_SYNC_FILE = 3 * 1024 * 1024
    private const val MAX_SYNC_TOTAL = 12 * 1024 * 1024
    private const val SHELF_FOLDER = "Lantas Shelf"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun readArray(ctx: Context, key: String): JSONArray =
        try {
            JSONArray(prefs(ctx).getString(key, "[]") ?: "[]")
        } catch (_: Throwable) {
            JSONArray()
        }

    private fun writeArray(ctx: Context, editor: android.content.SharedPreferences.Editor, key: String, value: JSONArray) {
        editor.putString(key, value.toString())
    }

    /** Tells the notch and the JS bridge that the board changed on this phone. */
    fun notifyChanged(ctx: Context) {
        try {
            LantasNotchService.instance?.onBoardChanged()
        } catch (_: Throwable) {
        }
        try {
            LantasDeviceModule.emitNotchBoard()
        } catch (_: Throwable) {
        }
    }

    /* -------------------------------------------------------------- shelf dirs */

    fun publicShelfDir(): File = File(Environment.getExternalStorageDirectory(), "Download/$SHELF_FOLDER")

    fun fallbackShelfDir(ctx: Context): File = File(ctx.getExternalFilesDir(null) ?: ctx.filesDir, "Shelf")

    fun writableShelfDir(ctx: Context): File {
        val pub = publicShelfDir()
        try {
            if (pub.isDirectory || pub.mkdirs()) {
                if (pub.isDirectory && pub.canWrite()) return pub
            }
        } catch (_: Throwable) {
        }
        val fb = fallbackShelfDir(ctx)
        try {
            fb.mkdirs()
        } catch (_: Throwable) {
        }
        return fb
    }

    fun mimeOfName(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "bmp" -> "image/bmp"
            "heic", "heif" -> "image/heic"
            "pdf" -> "application/pdf"
            "txt", "md", "log", "json", "csv" -> "text/plain"
            "mp4" -> "video/mp4"
            "mov" -> "video/quicktime"
            "mkv" -> "video/x-matroska"
            "webm" -> "video/webm"
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "wav" -> "audio/wav"
            "ogg" -> "audio/ogg"
            "flac" -> "audio/flac"
            "zip" -> "application/zip"
            "apk" -> "application/vnd.android.package-archive"
            "doc" -> "application/msword"
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "xls" -> "application/vnd.ms-excel"
            "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            "ppt" -> "application/vnd.ms-powerpoint"
            "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            else -> "application/octet-stream"
        }
    }

    private fun cleanName(raw: String): String =
        raw.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim().ifEmpty { "Shared " + System.currentTimeMillis() }.take(120)

    private fun uniqueFile(dir: File, rawName: String): File {
        val clean = cleanName(rawName)
        val f = File(dir, clean)
        if (!f.exists()) return f
        val base = clean.substringBeforeLast('.', clean)
        val ext = if (clean.contains('.')) "." + clean.substringAfterLast('.') else ""
        var i = 2
        var next = f
        while (next.exists() && i < 1000) {
            next = File(dir, "$base ($i)$ext")
            i += 1
        }
        return next
    }

    /* ------------------------------------------------------------- clipboard */

    private fun clipArrayToItem(o: JSONObject, source: String): NotchClip {
        return NotchClip(
            id = o.optString("id", "c" + o.optLong("at", 0L)),
            text = o.optString("text", ""),
            at = o.optLong("at", 0L),
            source = source,
        )
    }

    private fun clipJson(id: String, text: String, at: Long, source: String): JSONObject = JSONObject().apply {
        put("id", id)
        put("text", text)
        put("at", at)
        put("source", source)
    }

    private fun clipDeletedIds(ctx: Context): Set<String> {
        val out = HashSet<String>()
        val arr = readArray(ctx, "clip_deleted")
        for (i in 0 until arr.length()) {
            val id = arr.optJSONObject(i)?.optString("id", "") ?: ""
            if (id.isNotEmpty()) out.add(id)
        }
        return out
    }

    /** Which source a clip id belongs to, so the phone knows what to push. */
    private fun isLocalClipId(id: String): Boolean = id.startsWith("p")

    fun clips(ctx: Context): List<NotchClip> {
        val deleted = clipDeletedIds(ctx)
        val cleared = prefs(ctx).getLong("cleared_at", 0L)
        val out = ArrayList<NotchClip>()
        val local = readArray(ctx, "clips")
        for (i in 0 until local.length()) {
            val o = local.optJSONObject(i) ?: continue
            val clip = clipArrayToItem(o, "phone")
            if (clip.text.isBlank() || clip.id in deleted || clip.at <= cleared) continue
            out.add(clip)
        }
        val desktop = readArray(ctx, "desktop_clips")
        for (i in 0 until desktop.length()) {
            val o = desktop.optJSONObject(i) ?: continue
            val clip = clipArrayToItem(o, "desktop")
            if (clip.text.isBlank() || clip.id in deleted || clip.at <= cleared) continue
            out.add(clip)
        }
        return out.sortedByDescending { it.at }.take(MAX_CLIPS)
    }

    /** Returns true when the clip was new (or moved to the top). */
    fun recordClip(ctx: Context, raw: String): Boolean {
        val text = raw.trim()
        if (text.isEmpty()) return false
        val now = System.currentTimeMillis()
        val local = readArray(ctx, "clips")
        val next = JSONArray()
        var existingId = ""
        var existingAt = 0L
        var topMatches = false
        for (i in 0 until local.length()) {
            val o = local.optJSONObject(i) ?: continue
            val t = o.optString("text", "")
            if (t == text) {
                if (i == 0) topMatches = true
                existingId = o.optString("id", "")
                existingAt = o.optLong("at", 0L)
                continue
            }
            next.put(o)
        }
        // The same clip at the top already: nothing changed.
        if (topMatches) return false
        // Same text that was already seen on the phone keeps its id, with a fresh time.
        val id = if (existingId.isNotEmpty() && isLocalClipId(existingId)) existingId else "p$now-${(100..999).random()}"
        val at = maxOf(now, existingAt + 1)
        val merged = JSONArray()
        merged.put(clipJson(id, text.take(4000), at, "phone"))
        for (i in 0 until next.length()) {
            if (merged.length() >= MAX_LOCAL_CLIPS) break
            merged.put(next.get(i))
        }
        prefs(ctx).edit().putString("clips", merged.toString()).apply()
        notifyChanged(ctx)
        return true
    }

    fun deleteClip(ctx: Context, id: String) {
        if (id.isEmpty()) return
        val editor = prefs(ctx).edit()
        for (key in listOf("clips", "desktop_clips")) {
            val arr = readArray(ctx, key)
            val next = JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                if (o.optString("id", "") != id) next.put(o)
            }
            editor.putString(key, next.toString())
        }
        val now = System.currentTimeMillis()
        val deleted = readArray(ctx, "clip_deleted")
        val nextTomb = JSONArray()
        nextTomb.put(JSONObject().apply { put("id", id); put("at", now) })
        for (i in 0 until deleted.length()) {
            if (nextTomb.length() >= MAX_TOMBSTONES) break
            val o = deleted.optJSONObject(i) ?: continue
            if (o.optString("id", "") != id) nextTomb.put(o)
        }
        editor.putString("clip_deleted", nextTomb.toString())
        editor.apply()
        notifyChanged(ctx)
    }

    fun clearClips(ctx: Context) {
        val now = System.currentTimeMillis()
        prefs(ctx).edit().apply {
            putString("clips", "[]")
            putString("desktop_clips", "[]")
            putString("clip_deleted", "[]")
            putLong("cleared_at", now)
        }.apply()
        notifyChanged(ctx)
    }

    /* ---------------------------------------------------------------- shelf */

    private fun itemFromJson(o: JSONObject): NotchShelfItem = NotchShelfItem(
        id = o.optString("id", ""),
        name = o.optString("name", "File"),
        path = o.optString("path", ""),
        size = o.optLong("size", 0L),
        kind = o.optString("kind", "file"),
        added = o.optLong("added", 0L),
        source = o.optString("source", "phone"),
        mime = o.optString("mime", ""),
    )

    private fun itemToJson(item: NotchShelfItem, includePath: Boolean = true): JSONObject = JSONObject().apply {
        put("id", item.id)
        put("name", item.name)
        if (includePath) put("path", item.path)
        put("size", item.size)
        put("kind", item.kind)
        put("added", item.added)
        put("source", item.source)
        put("mime", item.mime)
    }

    private fun shelfManifest(ctx: Context): JSONArray = readArray(ctx, "shelf")

    private fun saveShelfManifest(ctx: Context, items: List<NotchShelfItem>) {
        val arr = JSONArray()
        for (item in items) arr.put(itemToJson(item))
        prefs(ctx).edit().putString("shelf", arr.toString()).apply()
    }

    private fun shelfDeletedIds(ctx: Context): Set<String> {
        val out = HashSet<String>()
        val arr = readArray(ctx, "shelf_deleted")
        for (i in 0 until arr.length()) {
            val id = arr.optJSONObject(i)?.optString("id", "") ?: ""
            if (id.isNotEmpty()) out.add(id)
        }
        return out
    }

    fun shelf(ctx: Context): List<NotchShelfItem> {
        val deleted = shelfDeletedIds(ctx)
        val arr = shelfManifest(ctx)
        val out = ArrayList<NotchShelfItem>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val item = itemFromJson(o)
            if (item.id.isEmpty() || item.id in deleted) continue
            val f = File(item.path)
            if (!f.isFile || f.length() <= 0L) continue
            out.add(item.copy(path = f.absolutePath, size = f.length()))
        }
        return out.sortedByDescending { it.added }
    }

    private fun persistShelfItem(ctx: Context, item: NotchShelfItem) {
        val current = ArrayList<NotchShelfItem>()
        val arr = shelfManifest(ctx)
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val existing = itemFromJson(o)
            if (existing.id.isNotEmpty() && existing.id != item.id) current.add(existing)
        }
        current.add(0, item)
        saveShelfManifest(ctx, current.take(200))
    }

    fun deleteShelf(ctx: Context, id: String) {
        if (id.isEmpty()) return
        deleteShelfItem(ctx, id, removeFile = true)
        // Add a tombstone so the delete reaches the paired computer.
        val now = System.currentTimeMillis()
        val tomb = readArray(ctx, "shelf_deleted")
        val nextTomb = JSONArray()
        nextTomb.put(JSONObject().apply { put("id", id); put("at", now) })
        for (i in 0 until tomb.length()) {
            if (nextTomb.length() >= MAX_TOMBSTONES) break
            val o = tomb.optJSONObject(i) ?: continue
            if (o.optString("id", "") != id) nextTomb.put(o)
        }
        prefs(ctx).edit().putString("shelf_deleted", nextTomb.toString()).apply()
        notifyChanged(ctx)
    }

    /** Deletes the shelf entry and its file (used when the remove comes with the id). */
    fun deleteShelfItem(ctx: Context, id: String, removeFile: Boolean) {
        if (id.isEmpty()) return
        val all = ArrayList<NotchShelfItem>()
        val arr = shelfManifest(ctx)
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val item = itemFromJson(o)
            if (item.id == id) {
                if (removeFile) {
                    try {
                        val f = File(item.path)
                        if (f.isFile && (f.absolutePath.contains(SHELF_FOLDER) || f.absolutePath.contains("/Shelf/"))) f.delete()
                    } catch (_: Throwable) {
                    }
                }
                continue
            }
            all.add(item)
        }
        saveShelfManifest(ctx, all)
    }

    /* ------------------------------------------------------------- share in */

    private fun displayNameFor(ctx: Context, uri: Uri): String? {
        try {
            if (uri.scheme == "content") {
                ctx.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        val i = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                        if (i >= 0) {
                            val v = c.getString(i)
                            if (!v.isNullOrBlank()) return v
                        }
                    }
                }
            }
            val seg = uri.lastPathSegment
            if (!seg.isNullOrBlank()) return seg.substringAfterLast('/')
        } catch (_: Throwable) {
        }
        return null
    }

    private fun addSharedUri(ctx: Context, dir: File, uri: Uri, now: Long): Int {
        return try {
            val name = displayNameFor(ctx, uri) ?: ("Shared " + System.currentTimeMillis())
            val out = uniqueFile(dir, name)
            val input = ctx.contentResolver.openInputStream(uri) ?: return 0
            input.use { src -> out.outputStream().use { dst -> src.copyTo(dst) } }
            if (out.length() <= 0L) {
                out.delete()
                return 0
            }
            val mime = try {
                ctx.contentResolver.getType(uri) ?: mimeOfName(out.name)
            } catch (_: Throwable) {
                mimeOfName(out.name)
            }
            val item = NotchShelfItem(
                id = "s$now-${(100..999).random()}-${out.name.hashCode().toUInt().toString(16).take(4)}",
                name = out.name,
                path = out.absolutePath,
                size = out.length(),
                kind = "file",
                added = now,
                source = "phone",
                mime = mime,
            )
            persistShelfItem(ctx, item)
            scanFile(ctx, out)
            1
        } catch (_: Throwable) {
            0
        }
    }

    private fun scanFile(ctx: Context, file: File) {
        try {
            android.media.MediaScannerConnection.scanFile(ctx, arrayOf(file.absolutePath), arrayOf(mimeOfName(file.name)), null)
        } catch (_: Throwable) {
        }
    }

    /** Copies every file shared to Lantas into the Shelf, and notes as text files. */
    fun importShare(ctx: Context, intent: Intent?): Int {
        if (intent == null) return 0
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return 0
        val dir = writableShelfDir(ctx)
        val uris = ArrayList<Uri>()
        try {
            val clip = intent.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    val uri = clip.getItemAt(i)?.uri
                    if (uri != null) uris.add(uri)
                }
            }
            @Suppress("DEPRECATION")
            val single = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
            if (single != null && uris.none { it == single }) uris.add(single)
            @Suppress("DEPRECATION")
            val many = intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
            if (many != null) {
                for (uri in many) if (uri != null && uris.none { it == uri }) uris.add(uri)
            }
            val data = intent.data
            if (data != null && uris.none { it == data } && (action == Intent.ACTION_SEND || action == Intent.ACTION_SEND_MULTIPLE)) uris.add(data)
        } catch (_: Throwable) {
        }
        val now = System.currentTimeMillis()
        var saved = 0
        for (uri in uris.take(20)) {
            saved += addSharedUri(ctx, dir, uri, now + saved)
        }
        val isText = intent.type?.startsWith("text/") == true
        if (isText) {
            val text = try {
                intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim().orEmpty()
            } catch (_: Throwable) {
                ""
            }
            if (text.isNotEmpty() && saved == 0 && uris.isEmpty()) {
                try {
                    val stamp = SimpleDateFormat("yyyy-MM-dd HH-mm", Locale.US).format(Date(now))
                    val out = uniqueFile(dir, "Note $stamp.txt")
                    out.writeText(text)
                    val item = NotchShelfItem(
                        id = "s$now-${(100..999).random()}-note",
                        name = out.name,
                        path = out.absolutePath,
                        size = out.length(),
                        kind = "file",
                        added = now,
                        source = "phone",
                        mime = "text/plain",
                    )
                    persistShelfItem(ctx, item)
                    saved += 1
                } catch (_: Throwable) {
                }
            }
        }
        if (saved > 0) notifyChanged(ctx)
        return saved
    }

    /* ------------------------------------------------------------ sync in/out */

    /** Everything this phone wants to push to the computer. */
    fun exportForSync(ctx: Context, withData: Boolean): JSONObject {
        val root = JSONObject()
        val clips = JSONArray()
        val local = readArray(ctx, "clips")
        val deleted = clipDeletedIds(ctx)
        val cleared = prefs(ctx).getLong("cleared_at", 0L)
        for (i in 0 until local.length()) {
            val o = local.optJSONObject(i) ?: continue
            val clip = clipArrayToItem(o, "phone")
            if (clip.text.isBlank() || clip.id in deleted || clip.at <= cleared) continue
            clips.put(clipJson(clip.id, clip.text, clip.at, "phone"))
        }
        root.put("clips", clips)
        root.put("clipDeleted", readArray(ctx, "clip_deleted"))
        root.put("clearedAt", cleared)

        val shelf = JSONArray()
        var budget = MAX_SYNC_TOTAL
        for (item in shelf(ctx)) {
            val o = itemToJson(item, includePath = false)
            if (withData && item.source == "phone" && item.size in 1..MAX_SYNC_FILE.toLong() && item.size <= budget) {
                try {
                    val bytes = File(item.path).readBytes()
                    o.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    budget -= bytes.size
                } catch (_: Throwable) {
                }
            }
            shelf.put(o)
        }
        root.put("shelf", shelf)
        root.put("shelfDeleted", readArray(ctx, "shelf_deleted"))
        return root
    }

    /**
     * Writes the merged board from the computer back to this phone:
     *  - clips: the full merged clipboard list; items with source "desktop" are
     *    kept for display;
     *  - shelf: items not on this phone yet come with Base64 data and are saved;
     *  - shelfRemove: ids this phone has but the computer no longer has.
     */
    fun applyBoard(ctx: Context, board: JSONObject) {
        val p = prefs(ctx)
        val editor = p.edit()

        val remoteClear = board.optLong("clipClearedAt", 0L)
        val localClear = p.getLong("cleared_at", 0L)
        val cleared = maxOf(remoteClear, localClear)
        if (cleared > localClear) {
            editor.putLong("cleared_at", cleared)
            for (key in listOf("clips", "desktop_clips")) {
                val arr = readArray(ctx, key)
                val next = JSONArray()
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    if (o.optLong("at", 0L) > cleared) next.put(o)
                }
                editor.putString(key, next.toString())
            }
        }

        val clipDeleted = readArray(ctx, "clip_deleted")
        val deletedIds = HashSet<String>()
        for (i in 0 until clipDeleted.length()) {
            clipDeleted.optJSONObject(i)?.optString("id", "")?.takeIf { it.isNotEmpty() }?.let { deletedIds.add(it) }
        }
        val desktop = JSONArray()
        val remoteClips = board.optJSONArray("clips") ?: JSONArray()
        for (i in 0 until remoteClips.length()) {
            val o = remoteClips.optJSONObject(i) ?: continue
            val id = o.optString("id", "")
            val source = o.optString("source", "desktop")
            val text = o.optString("text", "")
            val at = o.optLong("at", 0L)
            if (id.isEmpty() || text.isBlank() || id in deletedIds || at <= cleared) continue
            if (source == "phone") continue // phone clips stay in the local list
            desktop.put(clipJson(id, text, at, "desktop"))
        }
        editor.putString("desktop_clips", desktop.toString())
        editor.apply()

        // Shelf: keep what is on disk, add what the computer sent, drop what it removed.
        val remoteShelf = board.optJSONArray("shelf") ?: JSONArray()
        val removeIds = HashSet<String>()
        val removeArr = board.optJSONArray("shelfRemove")
        if (removeArr != null) {
            for (i in 0 until removeArr.length()) {
                val id = removeArr.optString(i, "")
                if (id.isNotEmpty()) removeIds.add(id)
            }
        }
        val current = shelf(ctx).associateBy { it.id }.toMutableMap()
        val deletedShelf = shelfDeletedIds(ctx)
        val remoteIds = HashSet<String>()
        val dir = writableShelfDir(ctx)
        for (i in 0 until remoteShelf.length()) {
            val o = remoteShelf.optJSONObject(i) ?: continue
            val id = o.optString("id", "")
            if (id.isEmpty() || id in deletedShelf) continue
            remoteIds.add(id)
            if (current.containsKey(id)) continue
            val data = o.optString("data", "")
            if (data.isEmpty()) continue
            try {
                val name = cleanName(o.optString("name", "Shared file"))
                val out = uniqueFile(dir, name)
                out.writeBytes(Base64.decode(data, Base64.DEFAULT))
                if (out.length() <= 0L) {
                    out.delete()
                    continue
                }
                val item = NotchShelfItem(
                    id = id,
                    name = out.name,
                    path = out.absolutePath,
                    size = out.length(),
                    kind = "file",
                    added = o.optLong("added", System.currentTimeMillis()),
                    source = o.optString("source", "desktop"),
                    mime = o.optString("mime", mimeOfName(out.name)),
                )
                persistShelfItem(ctx, item)
                current[id] = item
                scanFile(ctx, out)
            } catch (_: Throwable) {
            }
        }
        // Items on this phone that the computer no longer has are removed too.
        for (id in removeIds) {
            deleteShelfItem(ctx, id, removeFile = true)
        }
        notifyChanged(ctx)
    }
}
