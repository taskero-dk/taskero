package dk.taskero.app

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.util.Locale

/**
 * Downloads allowlisted *.aula.dk attachments using Taskero's authenticated session/cookies,
 * verifies they are real payloads (not CloudFront XML AccessDenied), and opens them via FileProvider.
 */
object AttachmentOpener {
    private const val CACHE_SUBDIR = "aula_attachments"
    private const val MAX_BYTES = 25 * 1024 * 1024
    private const val MAX_CACHED_FILES = 20

    private val EXT_TO_MIME = mapOf(
        "pdf" to "application/pdf",
        "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg",
        "png" to "image/png",
        "webp" to "image/webp",
        "gif" to "image/gif",
        "doc" to "application/msword",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" to "application/vnd.ms-excel",
        "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" to "application/vnd.ms-powerpoint",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" to "text/plain",
        "csv" to "text/csv",
    )

    private val MIME_TO_EXT = mapOf(
        "application/pdf" to "pdf",
        "image/jpeg" to "jpg",
        "image/png" to "png",
        "image/webp" to "webp",
        "image/gif" to "gif",
        "application/msword" to "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" to "docx",
        "application/vnd.ms-excel" to "xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" to "xlsx",
        "application/vnd.ms-powerpoint" to "ppt",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" to "pptx",
        "text/plain" to "txt",
        "text/csv" to "csv",
    )

    fun isAllowedAulaMediaUrl(rawUrl: String): Boolean {
        if (!AulaHttpBridge.isAllowedUrl(rawUrl)) return false
        return try {
            val host = URL(rawUrl).host.lowercase(Locale.ROOT)
            (host == "aula.dk" || host.endsWith(".aula.dk")) && host != "login.aula.dk"
        } catch (_: Exception) {
            false
        }
    }

    fun looksLikeAccessDeniedXml(bytes: ByteArray): Boolean {
        if (bytes.isEmpty()) return false
        val head = String(bytes, 0, minOf(bytes.size, 512), Charsets.UTF_8).trimStart()
        if (!head.startsWith("<?xml", ignoreCase = true) && !head.startsWith("<Error", ignoreCase = true)) {
            return false
        }
        return head.contains("<Code>AccessDenied</Code>", ignoreCase = true) ||
            head.contains("AccessDenied", ignoreCase = true) ||
            head.contains("Access denied", ignoreCase = true)
    }

    fun detectMimeType(fileName: String, bytes: ByteArray, hintMime: String = ""): String {
        magicMimeType(bytes)?.let { return it }
        val ext = fileName.trim().substringAfterLast('.', "").lowercase(Locale.ROOT)
        EXT_TO_MIME[ext]?.let { return it }
        val cleanHint = hintMime.trim().lowercase(Locale.ROOT)
        if (cleanHint.isNotBlank() && cleanHint != "application/octet-stream") return cleanHint
        return "application/octet-stream"
    }

    private fun magicMimeType(bytes: ByteArray): String? {
        if (bytes.size >= 4 &&
            bytes[0] == 0x25.toByte() && bytes[1] == 0x50.toByte() &&
            bytes[2] == 0x44.toByte() && bytes[3] == 0x46.toByte()
        ) {
            return "application/pdf"
        }
        if (bytes.size >= 3 &&
            bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() && bytes[2] == 0xFF.toByte()
        ) {
            return "image/jpeg"
        }
        if (bytes.size >= 4 &&
            bytes[0] == 0x89.toByte() && bytes[1] == 0x50.toByte() &&
            bytes[2] == 0x4E.toByte() && bytes[3] == 0x47.toByte()
        ) {
            return "image/png"
        }
        if (bytes.size >= 12 &&
            String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
            String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP"
        ) {
            return "image/webp"
        }
        if (bytes.size >= 4 && String(bytes, 0, 4, Charsets.US_ASCII) == "GIF8") {
            return "image/gif"
        }
        return null
    }

    fun sanitizeFileName(rawName: String, mimeType: String): String {
        val baseOnly = rawName.trim().substringAfterLast('/').substringAfterLast('\\')
        val cleaned = baseOnly
            .replace(Regex("[^a-zA-Z0-9æøåÆØÅ._-]"), "_")
            .replace(Regex("^\\.+"), "")
        val base = cleaned.ifBlank { "aula-bilag" }.take(80)
        val hasKnownExt = base.substringAfterLast('.', "").lowercase(Locale.ROOT) in EXT_TO_MIME
        if (hasKnownExt) return base
        val ext = MIME_TO_EXT[mimeType.lowercase(Locale.ROOT)] ?: "bin"
        return "${base.take(70)}.$ext"
    }

    fun writeCachedAttachment(cacheDir: File, fileName: String, mimeType: String, bytes: ByteArray): File {
        val dir = File(cacheDir, CACHE_SUBDIR).apply { mkdirs() }
        val safeName = sanitizeFileName(fileName, mimeType)
        val existing = dir.listFiles()?.filter { it.isFile && it.name != safeName }
            ?.sortedByDescending { it.lastModified() }
            ?: emptyList()
        for (old in existing.drop(MAX_CACHED_FILES - 1)) {
            old.delete()
        }
        val outFile = File(dir, safeName)
        outFile.writeBytes(bytes)
        outFile.setLastModified(System.currentTimeMillis())
        return outFile
    }

    fun clearCache(cacheDir: File) {
        File(cacheDir, CACHE_SUBDIR).deleteRecursively()
    }

    fun openRemoteAttachment(context: Context, httpBridge: AulaHttpBridge, args: JSONObject): JSONObject {
        val url = args.optString("url", "").trim()
        val fileName = args.optString("fileName", "").trim()
        val mimeHint = args.optString("mimeType", "").trim()
        if (!isAllowedAulaMediaUrl(url)) {
            return errorJson(403, "Ugyldigt Aula-fillink")
        }
        val (status, bytes) = httpBridge.downloadAllowlistedBytes(url)
        if (status !in 200..299 || bytes.isEmpty()) {
            return errorJson(status, "Kunne ikke hente bilaget fra Aula (HTTP $status)")
        }
        if (looksLikeAccessDeniedXml(bytes)) {
            return errorJson(403, "Aula afviste adgang til filen (udløbet link eller session)")
        }
        if (bytes.size > MAX_BYTES) {
            return errorJson(413, "Bilaget er for stort at åbne automatisk (> 25 MB)")
        }
        val mime = detectMimeType(fileName, bytes, mimeHint)
        return try {
            val outFile = writeCachedAttachment(context.cacheDir, fileName, mime, bytes)
            val authority = "${context.packageName}.fileprovider"
            val contentUri = FileProvider.getUriForFile(context, authority, outFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                clipData = ClipData.newUri(context.contentResolver, outFile.name, contentUri)
            }
            context.startActivity(intent)
            JSONObject().put("ok", true).put("status", status)
        } catch (_: ActivityNotFoundException) {
            errorJson(415, "Ingen app på telefonen kan åbne denne filtype ($mime)")
        } catch (err: Exception) {
            errorJson(500, err.message ?: "Kunne ikke åbne filen")
        }
    }

    private fun errorJson(status: Int, message: String): JSONObject =
        JSONObject().put("ok", false).put("status", status).put("error", message)
}
