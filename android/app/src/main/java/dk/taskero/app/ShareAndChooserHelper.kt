package dk.taskero.app

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

object ShareAndChooserHelper {

    data class CameraCapturePlan(
        val camFile: File,
        val camUri: Uri,
        val cameraIntent: Intent
    )

    fun extractSharePayload(context: Context, intent: Intent?): JSONObject? {
        if (intent?.action != Intent.ACTION_SEND) return null
        val mime = intent.type ?: ""
        val sharedUri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
        return JSONObject().apply {
            if (sharedUri != null) {
                put("uri", sharedUri.toString())
                put("fileName", resolveFileName(context, sharedUri))
            }
            if (mime.isNotBlank()) put("mimeType", mime)
            if (!sharedText.isNullOrBlank()) put("text", sharedText)
        }
    }

    fun resolveFileName(context: Context, uri: Uri): String {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) return c.getString(0) ?: "delt-fil"
        }
        return uri.lastPathSegment ?: "delt-fil"
    }

    fun buildDirectCameraCapture(context: Context): CameraCapturePlan {
        cleanupStaleCameraFiles(context.cacheDir)
        val camFile = File(context.cacheDir, "seddel_${System.currentTimeMillis()}.jpg")
        val camUri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", camFile)
        val camIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, camUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            clipData = ClipData.newRawUri("photo", camUri)
        }
        return CameraCapturePlan(camFile, camUri, camIntent)
    }

    fun buildDocumentPicker(): Intent = Intent(Intent.ACTION_GET_CONTENT).apply {
        type = "*/*"
        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "application/pdf"))
        addCategory(Intent.CATEGORY_OPENABLE)
    }

    fun resolveWebFileChooserUris(
        resultCode: Int,
        data: Intent?,
        camFile: File?,
        camUri: Uri?
    ): Array<Uri>? {
        if (resultCode == Activity.RESULT_OK) {
            data?.data?.let { return arrayOf(it) }
            if (camFile != null && camFile.exists() && camFile.length() > 0L && camUri != null) {
                return arrayOf(camUri)
            }
        }
        camFile?.delete()
        return null
    }

    fun buildCameraResultJson(resultCode: Int, camFile: File?, camUri: Uri?): JSONObject {
        if (resultCode != Activity.RESULT_OK) {
            camFile?.delete()
            return JSONObject().put("ok", false).put("cancelled", true)
        }
        if (camFile != null && camFile.exists() && camFile.length() > 0L && camUri != null) {
            return JSONObject()
                .put("ok", true)
                .put("uri", camUri.toString())
                .put("mimeType", "image/jpeg")
                .put("fileName", camFile.name)
        }
        camFile?.delete()
        return JSONObject().put("ok", false).put("error", "Kameraet gemte ikke et billede — prøv igen")
    }

    fun readExifRotationDegrees(bytes: ByteArray): Int = try {
        val orientation = ExifInterface(ByteArrayInputStream(bytes))
            .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90
            ExifInterface.ORIENTATION_ROTATE_180 -> 180
            ExifInterface.ORIENTATION_ROTATE_270 -> 270
            else -> 0
        }
    } catch (_: Exception) {
        0
    }

    fun deleteAllCameraFiles(cacheDir: File) {
        cacheDir.listFiles { f ->
            f.name.startsWith("seddel_") && f.name.endsWith(".jpg")
        }?.forEach { it.delete() }
    }

    private fun cleanupStaleCameraFiles(cacheDir: File) {
        val cutoffMs = System.currentTimeMillis() - 60L * 60L * 1000L
        cacheDir.listFiles { f ->
            f.name.startsWith("seddel_") && f.name.endsWith(".jpg") && f.lastModified() < cutoffMs
        }?.forEach { it.delete() }
    }
}
