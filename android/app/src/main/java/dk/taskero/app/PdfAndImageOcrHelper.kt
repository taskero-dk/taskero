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

        return if (isPdf) extractPdf(bytes) else extractBitmapWithMlKit(bytes)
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

    private fun extractPdf(bytes: ByteArray): JSONObject {
        if (bytes.isEmpty()) {
            return errorJson("Tom PDF-fil")
        }
        NativePdfTextExtractor.ensureInitialized(context)
        var tempFile: File? = null
        var pfd: ParcelFileDescriptor? = null
        var renderer: PdfRenderer? = null

        fun ensureRenderer(): PdfRenderer {
            renderer?.let { return it }
            val file = File.createTempFile("taskero_pdf_", ".pdf", context.cacheDir)
            tempFile = file
            FileOutputStream(file).use { it.write(bytes) }
            val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            pfd = descriptor
            val created = PdfRenderer(descriptor)
            renderer = created
            return created
        }

        return try {
            val result = NativePdfTextExtractor.extractText(
                bytes = bytes,
                fallbackPageCount = { ensureRenderer().pageCount },
                ocrPage = { pageIdx ->
                    val activeRenderer = ensureRenderer()
                    if (pageIdx !in 0 until activeRenderer.pageCount) {
                        ""
                    } else {
                        renderAndRecognizePage(activeRenderer, pageIdx)
                    }
                },
            )
            if (!result.ok) {
                errorJson(result.error ?: "PDF-læsning fejlede")
            } else {
                JSONObject().apply {
                    put("ok", true)
                    put("text", result.text)
                    put("pages", result.pages)
                    put("engine", result.engine)
                }
            }
        } catch (err: Exception) {
            errorJson(err.message ?: "PDF-læsning fejlede")
        } finally {
            try {
                renderer?.close()
                pfd?.close()
            } catch (_: Exception) {
            }
            tempFile?.delete()
        }
    }

    private fun renderAndRecognizePage(renderer: PdfRenderer, pageIndex: Int): String {
        val page = renderer.openPage(pageIndex)
        val srcW = page.width.coerceAtLeast(1)
        val srcH = page.height.coerceAtLeast(1)
        val maxSide = maxOf(srcW, srcH).toFloat()
        val minSide = minOf(srcW, srcH).toFloat()
        val upScale = maxOf(2f, 600f / minSide)
        val scale = min(upScale, 2200f / maxSide)
        val targetW = (srcW * scale).toInt().coerceIn(32, 2200)
        val targetH = (srcH * scale).toInt().coerceIn(32, 2200)
        val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
        return try {
            Canvas(bmp).drawColor(Color.WHITE)
            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            recognizeBitmapSync(bmp).trim()
        } finally {
            page.close()
            bmp.recycle()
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
        val finished = latch.await(25, TimeUnit.SECONDS)
        failure?.let { throw it }
        if (!finished) {
            throw IllegalStateException("OCR-genkendelse fik timeout")
        }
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
