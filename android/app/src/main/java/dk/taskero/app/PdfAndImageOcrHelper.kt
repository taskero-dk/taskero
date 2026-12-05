package dk.taskero.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.min

class PdfAndImageOcrHelper(
    private val context: Context,
    private val httpBridge: AulaHttpBridge,
) {
    private val recognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    fun extractImageOrPdfText(args: JSONObject): JSONObject {
        val mime = args.optString("mimeType", "").lowercase()
        val fileName = args.optString("fileName", "").lowercase()
        val sourceUri = args.optString("sourceUri", "")
        val base64Data = args.optString("base64Data", "")
        val remoteUrl = args.optString("remoteUrl", "")

        val bytes = try {
            when {
                base64Data.isNotBlank() -> Base64.decode(base64Data, Base64.DEFAULT)
                sourceUri.isNotBlank() -> {
                    context.contentResolver.openInputStream(Uri.parse(sourceUri))?.use { it.readBytes() }
                        ?: return errorJson("Kunne ikke læse lokal fil")
                }
                remoteUrl.isNotBlank() -> {
                    val (status, raw) = httpBridge.downloadAllowlistedBytes(remoteUrl)
                    if (status !in 200..299 || raw.isEmpty()) {
                        return errorJson("Kunne ikke hente Aula-bilag (HTTP $status)")
                    }
                    raw
                }
                else -> return errorJson("Ingen billed- eller PDF-kilde angivet")
            }
        } catch (err: Exception) {
            return errorJson(err.message ?: "Fillæsningsfejl")
        }

        val isPdf = mime == "application/pdf" || fileName.endsWith(".pdf") ||
            (bytes.size >= 4 && String(bytes, 0, 4, Charsets.US_ASCII) == "%PDF")

        return if (isPdf) extractPdfWithMlKit(bytes) else extractBitmapWithMlKit(bytes)
    }

    private fun extractBitmapWithMlKit(bytes: ByteArray): JSONObject {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / sample > 2200 || bounds.outHeight / sample > 2200) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            ?: return errorJson("Ugyldigt billedformat")

        return try {
            val rotation = ShareAndChooserHelper.readExifRotationDegrees(bytes)
            val text = recognizeBitmapSync(bmp, rotation)
            JSONObject().apply {
                put("ok", true)
                put("text", text)
                put("pages", 1)
                put("engine", "ML Kit Offline OCR")
            }
        } finally {
            bmp.recycle()
        }
    }

    private fun extractPdfWithMlKit(bytes: ByteArray): JSONObject {
        val tempFile = File.createTempFile("taskero_pdf_", ".pdf", context.cacheDir)
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null
        return try {
            FileOutputStream(tempFile).use { it.write(bytes) }
            pfd = ParcelFileDescriptor.open(tempFile, ParcelFileDescriptor.MODE_READ_ONLY)
            renderer = PdfRenderer(pfd)

            val maxPages = min(renderer.pageCount, 8)
            val pagesText = StringBuilder()
            for (i in 0 until maxPages) {
                val page = renderer.openPage(i)
                val targetW = min(page.width * 2, 1800).coerceAtLeast(600)
                val targetH = (page.height.toFloat() * (targetW.toFloat() / page.width.coerceAtLeast(1)))
                    .toInt()
                    .coerceAtLeast(600)
                val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
                try {
                    Canvas(bmp).drawColor(Color.WHITE)
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    val text = recognizeBitmapSync(bmp).trim()
                    if (text.isNotEmpty()) {
                        if (pagesText.isNotEmpty()) pagesText.append("\n\n")
                        pagesText.append(text)
                    }
                } finally {
                    page.close()
                    bmp.recycle()
                }
            }

            JSONObject().apply {
                put("ok", true)
                put("text", pagesText.toString())
                put("pages", maxPages)
                put("engine", "PdfRenderer + ML Kit")
            }
        } catch (err: Exception) {
            errorJson(err.message ?: "PDF-læsning fejlede")
        } finally {
            try {
                renderer?.close()
                pfd?.close()
            } catch (_: Exception) {
            }
            tempFile.delete()
        }
    }

    private fun recognizeBitmapSync(bitmap: Bitmap, rotationDegrees: Int = 0): String {
        val uprightW = if (rotationDegrees == 90 || rotationDegrees == 270) bitmap.height else bitmap.width
        val uprightH = if (rotationDegrees == 90 || rotationDegrees == 270) bitmap.width else bitmap.height
        val image = InputImage.fromBitmap(bitmap, rotationDegrees)
        val latch = CountDownLatch(1)
        var out = ""
        var failure: Exception? = null
        recognizer.process(image)
            .addOnSuccessListener { result ->
                out = formatMlKitResult(result, uprightW, uprightH)
                latch.countDown()
            }
            .addOnFailureListener { err ->
                failure = err
                latch.countDown()
            }
        latch.await(25, TimeUnit.SECONDS)
        failure?.let { throw it }
        return out
    }

    private fun formatMlKitResult(
        result: Text,
        imageWidth: Int = 0,
        imageHeight: Int = 0,
    ): String {
        val blocks = result.textBlocks
        if (blocks.isEmpty()) return result.text
        val ocrBlocks = blocks.mapNotNull { block ->
            val trimmed = block.text.trim()
            if (trimmed.isEmpty()) {
                null
            } else {
                val box = block.boundingBox
                OcrBlock(
                    top = box?.top ?: Int.MAX_VALUE,
                    left = box?.left ?: Int.MAX_VALUE,
                    right = box?.right ?: (box?.left ?: Int.MAX_VALUE),
                    bottom = box?.bottom ?: (box?.top ?: Int.MAX_VALUE),
                    text = trimmed,
                )
            }
        }
        val ordered = orderOcrBlocksColumnAware(ocrBlocks, imageWidth, imageHeight)
        return ordered.ifEmpty { result.text }
    }

    private fun errorJson(message: String): JSONObject = JSONObject().apply {
        put("ok", false)
        put("text", "")
        put("pages", 0)
        put("engine", "error")
        put("error", message)
    }

    internal data class OcrBlock(
        val top: Int,
        val left: Int,
        val right: Int,
        val bottom: Int,
        val text: String,
    )

    companion object {
        internal fun orderOcrBlocks(blocks: List<Triple<Int?, Int?, String>>): String =
            blocks
                .sortedWith(
                    compareBy(
                        { (it.first ?: Int.MAX_VALUE) / 36 },
                        { it.second ?: Int.MAX_VALUE },
                    ),
                )
                .map { it.third.trim() }
                .filter { it.isNotEmpty() }
                .joinToString("\n")

        internal fun orderOcrBlocksColumnAware(
            blocks: List<OcrBlock>,
            imageWidth: Int,
            imageHeight: Int = 0,
        ): String {
            val cleaned = blocks.mapNotNull {
                val trimmed = it.text.trim()
                if (trimmed.isEmpty()) null else it.copy(text = trimmed)
            }
            if (cleaned.isEmpty()) return ""
            val rowFirst = compareBy<OcrBlock>({ it.top / 36 }, { it.left })
            if (imageWidth <= 0 || cleaned.size < 6) {
                return cleaned.sortedWith(rowFirst).joinToString("\n") { it.text }
            }

            val mid = imageWidth * 0.48
            val margin = maxOf(30.0, imageWidth * 0.025)
            val leftBlocks = mutableListOf<OcrBlock>()
            val rightBlocks = mutableListOf<OcrBlock>()
            val spanning = mutableListOf<OcrBlock>()
            for (b in cleaned) {
                val centerX = (b.left + b.right) / 2.0
                when {
                    b.right <= mid + margin && centerX < mid -> leftBlocks.add(b)
                    b.left >= mid - margin && centerX >= mid -> rightBlocks.add(b)
                    else -> spanning.add(b)
                }
            }
            if (leftBlocks.size >= 3 && rightBlocks.size >= 3) {
                val topCutoff = if (imageHeight > 0) (imageHeight * 0.14).toInt().coerceIn(100, 240) else 160
                val topSpan = spanning.filter { it.top < topCutoff }.sortedWith(rowFirst)
                val botSpan = spanning.filter { it.top >= topCutoff }.sortedWith(rowFirst)
                val leftSorted = leftBlocks.sortedWith(rowFirst)
                val rightSorted = rightBlocks.sortedWith(rowFirst)
                return (topSpan + leftSorted + rightSorted + botSpan).joinToString("\n") { it.text }
            }
            return cleaned.sortedWith(rowFirst).joinToString("\n") { it.text }
        }
    }
}
