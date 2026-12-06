package dk.taskero.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.encryption.AccessPermission
import com.tom_roush.pdfbox.pdmodel.encryption.StandardProtectionPolicy
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import com.tom_roush.pdfbox.pdmodel.graphics.image.LosslessFactory
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * On-device instrumentation benchmark and edge-case verification for
 * [NativePdfTextExtractor] and [PdfAndImageOcrHelper] (PdfBox-Android + ML Kit).
 */
@RunWith(AndroidJUnit4::class)
class PdfBoxDeviceBenchTest {
    companion object {
        private const val LOG_TAG = "TaskeroPdfBoxBench"
    }

    private fun createHelper(): PdfAndImageOcrHelper {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        return PdfAndImageOcrHelper(ctx, AulaHttpBridge(AulaSessionStore(ctx)))
    }

    private fun renderDanishSlipBitmap(lines: List<String>): Bitmap {
        val bmp = Bitmap.createBitmap(1080, 640, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.WHITE)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.BLACK
            textSize = 42f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        lines.forEachIndexed { idx, line ->
            canvas.drawText(line, 56f, 130f + idx * 110f, paint)
        }
        return bmp
    }

    private fun buildImageOnlyPdfBytes(lines: List<String>): ByteArray {
        val bmp = renderDanishSlipBitmap(lines)
        val pdfDoc = PdfDocument()
        return try {
            val pageInfo = PdfDocument.PageInfo.Builder(1080, 640, 1).create()
            val page = pdfDoc.startPage(pageInfo)
            page.canvas.drawBitmap(bmp, 0f, 0f, null)
            pdfDoc.finishPage(page)
            ByteArrayOutputStream().use { baos ->
                pdfDoc.writeTo(baos)
                baos.toByteArray()
            }
        } finally {
            pdfDoc.close()
            bmp.recycle()
        }
    }

    private fun runPdfBytes(helper: PdfAndImageOcrHelper, bytes: ByteArray, fileName: String): JSONObject {
        val args = JSONObject()
            .put("base64Data", Base64.encodeToString(bytes, Base64.NO_WRAP))
            .put("mimeType", "application/pdf")
            .put("fileName", fileName)
        return helper.extractImageOrPdfText(args)
    }

    @Test
    fun pdfBoxBatchFromArgs() {
        val batchArg = InstrumentationRegistry.getArguments().getString("pdfBenchDir")?.trim().orEmpty()
        if (batchArg.isEmpty()) return

        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val externalRoot = ctx.getExternalFilesDir(null)
        val dir = if (batchArg.startsWith("/")) File(batchArg) else File(externalRoot, batchArg)
        assertTrue("Missing pdfBenchDir: ${dir.absolutePath}", dir.isDirectory)

        val rawFiles = dir.listFiles()
            ?: error("Cannot read pdfBenchDir (use app external files dir): ${dir.absolutePath}")
        val files = rawFiles.filter { it.isFile && it.extension.equals("pdf", ignoreCase = true) }.sortedBy { it.name }
        assertTrue("No PDFs found in ${dir.absolutePath}", files.isNotEmpty())

        val helper = createHelper()
        val outFile = File(dir, "pdfbox_results.jsonl")
        var okCount = 0
        val batchT0 = System.currentTimeMillis()
        outFile.bufferedWriter(Charsets.UTF_8).use { writer ->
            for (file in files) {
                val args = JSONObject()
                    .put("sourceUri", Uri.fromFile(file).toString())
                    .put("mimeType", "application/pdf")
                    .put("fileName", file.name)
                val t0 = System.currentTimeMillis()
                val res = try {
                    helper.extractImageOrPdfText(args)
                } catch (err: Throwable) {
                    JSONObject()
                        .put("ok", false)
                        .put("pages", 0)
                        .put("engine", "error")
                        .put("text", "")
                        .put("error", err.message ?: err.javaClass.simpleName)
                }
                val ms = (System.currentTimeMillis() - t0).coerceAtLeast(0L)
                val ok = res.optBoolean("ok")
                if (ok) okCount += 1
                val row = JSONObject()
                    .put("file", file.name)
                    .put("ok", ok)
                    .put("ms", ms)
                    .put("pages", res.optInt("pages", 0))
                    .put("engine", res.optString("engine", ""))
                    .put("text", res.optString("text", ""))
                val errMsg = res.optString("error", "")
                if (errMsg.isNotEmpty()) row.put("error", errMsg)
                writer.append(row.toString()).append('\n')
            }
        }
        val totalMs = (System.currentTimeMillis() - batchT0).coerceAtLeast(0L)
        Log.i(
            LOG_TAG,
            JSONObject()
                .put("kind", "pdfbox_batch")
                .put("deviceModel", Build.MODEL)
                .put("sdkInt", Build.VERSION.SDK_INT)
                .put("dir", dir.absolutePath)
                .put("count", files.size)
                .put("okCount", okCount)
                .put("totalMs", totalMs)
                .toString(),
        )
    }

    @Test
    fun emptyAndCorruptPdfEdgeCasesOnDevice() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val helper = createHelper()

        val emptyFile = File.createTempFile("empty_edge_", ".pdf", ctx.cacheDir)
        val corruptFile = File.createTempFile("corrupt_edge_", ".pdf", ctx.cacheDir)
        try {
            emptyFile.writeBytes(ByteArray(0))
            val emptyRes = helper.extractImageOrPdfText(
                JSONObject()
                    .put("sourceUri", Uri.fromFile(emptyFile).toString())
                    .put("mimeType", "application/pdf")
                    .put("fileName", "empty.pdf"),
            )
            assertFalse("0-byte PDF must return ok=false", emptyRes.optBoolean("ok"))
            assertEquals(0, emptyRes.optInt("pages", -1))
            assertTrue("0-byte PDF must provide error", emptyRes.optString("error").isNotBlank())

            corruptFile.writeBytes("%PDF-1.4\n%%%truncated_corrupt_xref_stream".toByteArray(Charsets.UTF_8))
            val corruptRes = helper.extractImageOrPdfText(
                JSONObject()
                    .put("sourceUri", Uri.fromFile(corruptFile).toString())
                    .put("mimeType", "application/pdf")
                    .put("fileName", "corrupt.pdf"),
            )
            assertFalse("Corrupt PDF must return ok=false", corruptRes.optBoolean("ok"))
            assertEquals(0, corruptRes.optInt("pages", -1))
            assertTrue("Corrupt PDF must provide error", corruptRes.optString("error").isNotBlank())
        } finally {
            emptyFile.delete()
            corruptFile.delete()
        }
    }

    @Test
    fun passwordEncryptedPdfEdgeCaseOnDevice() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        NativePdfTextExtractor.ensureInitialized(ctx)
        val helper = createHelper()

        val encryptedBytes = ByteArrayOutputStream().use { baos ->
            PDDocument().use { doc ->
                val page = PDPage()
                doc.addPage(page)
                PDPageContentStream(doc, page).use { cs ->
                    cs.beginText()
                    cs.setFont(PDType1Font.HELVETICA, 12f)
                    cs.newLineAtOffset(50f, 740f)
                    cs.showText("Fortrolig besked fra skolen om møde på fredag.")
                    cs.endText()
                }
                val ap = AccessPermission()
                val policy = StandardProtectionPolicy("owner123", "user123", ap)
                policy.encryptionKeyLength = 128
                doc.protect(policy)
                doc.save(baos)
            }
            baos.toByteArray()
        }

        val res = runPdfBytes(helper, encryptedBytes, "encrypted.pdf")
        assertFalse("Password-encrypted PDF must return ok=false", res.optBoolean("ok"))
        assertEquals(0, res.optInt("pages", -1))
        assertTrue(
            "Password-encrypted PDF must report a clear Danish error, got: $res",
            res.optString("error").contains("adgangskode"),
        )
    }

    @Test
    fun overEightPagePdfCapsAtEightPagesWithoutOomOnDevice() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        NativePdfTextExtractor.ensureInitialized(ctx)
        val helper = createHelper()

        val pdfBytes = ByteArrayOutputStream().use { baos ->
            PDDocument().use { doc ->
                for (pageNum in 1..10) {
                    val page = PDPage()
                    doc.addPage(page)
                    PDPageContentStream(doc, page).use { cs ->
                        cs.beginText()
                        cs.setFont(PDType1Font.HELVETICA, 12f)
                        cs.newLineAtOffset(50f, 740f)
                        cs.showText("Side $pageNum: Æblehaven Skole ugeplan på Øresund og Århus.")
                        cs.endText()
                    }
                }
                doc.save(baos)
            }
            baos.toByteArray()
        }

        val res = runPdfBytes(helper, pdfBytes, "ten_pages.pdf")
        assertTrue("10-page PDF extraction failed: $res", res.optBoolean("ok"))
        assertEquals(8, res.optInt("pages"))
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX, res.optString("engine"))
        val text = res.optString("text", "")
        assertTrue("Missing page 1 marker in: $text", text.contains("Side 1:"))
        assertTrue("Missing page 8 marker in: $text", text.contains("Side 8:"))
        assertTrue("Missing Danish diacritics in: $text", text.contains("Æblehaven") && text.contains("Øresund") && text.contains("Århus"))
        assertFalse("Page 9 should not be extracted", text.contains("Side 9:"))
        assertFalse("Page 10 should not be extracted", text.contains("Side 10:"))
    }

    @Test
    fun scannedImageOnlyPdfUsesMlKitOcrOnDevice() {
        val helper = createHelper()
        val scannedBytes = buildImageOnlyPdfBytes(
            listOf(
                "TUR TIL NATURCENTERET",
                "Torsdag d. 14. maj kl. 08:30-14:00",
                "Husk madpakke, drikkedunk og regntøj",
            ),
        )
        val res = runPdfBytes(helper, scannedBytes, "scanned_only.pdf")
        assertTrue("Scanned PDF extraction failed: $res", res.optBoolean("ok"))
        assertEquals(1, res.optInt("pages"))
        assertEquals(NativePdfTextExtractor.ENGINE_MLKIT, res.optString("engine"))
        val lower = res.optString("text", "").lowercase()
        assertTrue("Expected OCR tokens in \"$lower\"", lower.contains("naturcenteret") && lower.contains("madpakke"))

        val tallDoc = PdfDocument()
        val tallBytes = try {
            val info = PdfDocument.PageInfo.Builder(120, 2400, 1).create()
            val p = tallDoc.startPage(info)
            p.canvas.drawColor(Color.WHITE)
            tallDoc.finishPage(p)
            ByteArrayOutputStream().use { baos -> tallDoc.writeTo(baos); baos.toByteArray() }
        } finally {
            tallDoc.close()
        }
        val tallRes = runPdfBytes(helper, tallBytes, "tall_banner.pdf")
        assertTrue("Tall banner PDF must not OOM: $tallRes", tallRes.optBoolean("ok"))
        assertEquals(1, tallRes.optInt("pages"))
    }

    @Test
    fun mixedNativeAndScannedMultiPagePdfOnDevice() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        NativePdfTextExtractor.ensureInitialized(ctx)
        val helper = createHelper()

        val scanBmp = renderDanishSlipBitmap(
            listOf(
                "BILAG SIDE 2",
                "Medbring drikkedunk og gummistøvler",
            ),
        )
        val mixedBytes = try {
            ByteArrayOutputStream().use { baos ->
                PDDocument().use { doc ->
                    val p1 = PDPage()
                    doc.addPage(p1)
                    PDPageContentStream(doc, p1).use { cs ->
                        cs.beginText()
                        cs.setFont(PDType1Font.HELVETICA, 12f)
                        cs.newLineAtOffset(50f, 740f)
                        cs.showText("Kære forældre i 3.B: Husk svømmetøj på torsdag.")
                        cs.endText()
                    }
                    val p2 = PDPage()
                    doc.addPage(p2)
                    val pdImage = LosslessFactory.createFromImage(doc, scanBmp)
                    PDPageContentStream(doc, p2).use { cs ->
                        cs.drawImage(pdImage, 40f, 360f, 500f, 300f)
                    }
                    doc.save(baos)
                }
                baos.toByteArray()
            }
        } finally {
            scanBmp.recycle()
        }

        val res = runPdfBytes(helper, mixedBytes, "mixed_hybrid.pdf")
        assertTrue("Mixed PDF extraction failed: $res", res.optBoolean("ok"))
        assertEquals(2, res.optInt("pages"))
        assertEquals(NativePdfTextExtractor.ENGINE_PDFBOX_AND_MLKIT, res.optString("engine"))
        val text = res.optString("text", "")
        assertTrue("Missing native page 1 text: $text", text.contains("svømmetøj"))
        assertTrue("Missing OCR page 2 text: $text", text.lowercase().contains("drikkedunk"))
    }
}
