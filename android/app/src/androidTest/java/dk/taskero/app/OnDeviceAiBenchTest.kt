package dk.taskero.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt

/**
 * Instrumented on-device smoke and throughput benchmark for Taskero's CPU ONNX classifier
 * and ML Kit offline OCR pipeline on synthetic Danish school texts.
 */
@RunWith(AndroidJUnit4::class)
class OnDeviceAiBenchTest {
    companion object {
        private const val LOG_TAG = "TaskeroDeviceBench"
    }

    @Test
    fun onnxGateV5OnDeviceSmokeAndBench() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val engine = OnnxGateEngine(ctx)
        val samples = listOf(
            "Tak for en rigtig god uge til alle i klassen!",
            "Husk at kigge i glemtekassen efter bortkomne vanter.",
            "Husk svømmetøj og håndklæde i tasken på torsdag.",
            "Medbring varmt regntøj og gummistøvler til skovturen i morgen.",
            "Svar senest fredag om dit barn deltager i klassefesten.",
            "Betal 45 kr. til fælleskassen inden onsdag.",
            "Svømning er aflyst på tirsdag, og børnene har fri kl. 13:00.",
            "Vi mødes først kl. 09:00 ved hovedindgangen i stedet for kl. 08:00.",
        )

        try {
            assertTrue("ONNX model assets missing in APK", engine.isAssetPresent())
            val status = engine.getStatusJson()
            assertTrue("ONNX status should report available", status.optBoolean("available"))

            val tCold0 = System.currentTimeMillis()
            val coldRes = engine.classifyBatch(samples)
            val coldWallMs = (System.currentTimeMillis() - tCold0).coerceAtLeast(0L)

            assertTrue("Cold ONNX classify failed: $coldRes", coldRes.optBoolean("available"))
            val results = coldRes.getJSONArray("results")
            assertEquals("Expected 8 scored sentences", samples.size, results.length())

            val noiseThreshold = coldRes.optDouble("noiseThreshold", 0.80)
            val s0 = results.getJSONObject(0)
            assertEquals("Expected greeting sentence 0 to be noise", "stoej", s0.getString("label"))
            for (actionIdx in listOf(2, 5, 6)) {
                val pNoise = results.getJSONObject(actionIdx).getJSONObject("probs").optDouble("stoej", 1.0)
                assertTrue(
                    "Action sample $actionIdx had unexpected noise prob $pNoise >= $noiseThreshold",
                    pNoise < noiseThreshold,
                )
            }

            val warmLatencies = mutableListOf<Long>()
            repeat(5) {
                val warmRes = engine.classifyBatch(samples)
                assertTrue("Warm ONNX classify failed: $warmRes", warmRes.optBoolean("available"))
                warmLatencies += warmRes.optLong("latencyMs", 0L)
            }
            val sortedWarm = warmLatencies.sorted()
            val warmAvgMs = ((warmLatencies.sum().toDouble() / warmLatencies.size) * 10.0).roundToInt() / 10.0
            val warmP50Ms = sortedWarm[sortedWarm.size / 2]
            val warmMsPerSentence = ((warmAvgMs / samples.size) * 100.0).roundToInt() / 100.0

            val preds = JSONArray()
            for (i in 0 until results.length()) {
                val row = results.getJSONObject(i)
                val roundedConf = (row.getDouble("confidence") * 1000.0).roundToInt() / 1000.0
                preds.put(JSONObject().put("label", row.getString("label")).put("confidence", roundedConf))
            }

            val payload = JSONObject()
                .put("kind", "onnx")
                .put("deviceModel", Build.MODEL)
                .put("sdkInt", Build.VERSION.SDK_INT)
                .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "unknown")
                .put("modelId", coldRes.optString("modelId", "unknown"))
                .put("batchSize", samples.size)
                .put("warmRuns", warmLatencies.size)
                .put("coldWallMs", coldWallMs)
                .put("coldInferMs", coldRes.optLong("latencyMs", 0L))
                .put("warmAvgMs", warmAvgMs)
                .put("warmP50Ms", warmP50Ms)
                .put("warmMsPerSentence", warmMsPerSentence)
                .put("predictions", preds)
            Log.i(LOG_TAG, payload.toString())
        } finally {
            engine.close()
        }
    }

    @Test
    fun mlKitOcrDanishSlipSmokeAndBench() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val bmp = Bitmap.createBitmap(1080, 640, Bitmap.Config.ARGB_8888)
        val b64 = try {
            val canvas = Canvas(bmp)
            canvas.drawColor(Color.WHITE)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.BLACK
                textSize = 44f
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            }
            val lines = listOf(
                "TUR TIL NATURCENTERET",
                "Torsdag d. 14. maj kl. 08:30-14:00",
                "Husk madpakke, drikkedunk og regntøj",
                "Svar senest mandag 12345678",
            )
            lines.forEachIndexed { idx, line ->
                canvas.drawText(line, 56f, 130f + idx * 115f, paint)
            }
            val baos = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 100, baos)
            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        } finally {
            bmp.recycle()
        }

        val ocr = PdfAndImageOcrHelper(ctx, AulaHttpBridge(AulaSessionStore(ctx)))
        val args = JSONObject()
            .put("base64Data", b64)
            .put("mimeType", "image/png")
            .put("fileName", "synthetic-slip.png")

        val tCold0 = System.currentTimeMillis()
        val coldRes = ocr.extractImageOrPdfText(args)
        val coldMs = (System.currentTimeMillis() - tCold0).coerceAtLeast(0L)
        assertTrue("Cold ML Kit OCR failed: $coldRes", coldRes.optBoolean("ok"))
        assertEquals("ML Kit Offline OCR", coldRes.optString("engine"))

        val tWarm0 = System.currentTimeMillis()
        val warmRes = ocr.extractImageOrPdfText(args)
        val warmMs = (System.currentTimeMillis() - tWarm0).coerceAtLeast(0L)
        assertTrue("Warm ML Kit OCR failed: $warmRes", warmRes.optBoolean("ok"))
        assertEquals("ML Kit Offline OCR", warmRes.optString("engine"))

        val extracted = warmRes.optString("text", "")
        val lower = extracted.lowercase()
        val expectedTokens = listOf("naturcenteret", "madpakke", "drikkedunk", "08:30", "12345678")
        val matched = expectedTokens.filter { it in lower }
        assertTrue(
            "Expected >= 3 synthetic Danish OCR tokens in \"$extracted\", matched=$matched",
            matched.size >= 3,
        )

        val payload = JSONObject()
            .put("kind", "mlkit_ocr")
            .put("deviceModel", Build.MODEL)
            .put("sdkInt", Build.VERSION.SDK_INT)
            .put("coldMs", coldMs)
            .put("warmMs", warmMs)
            .put("extractedChars", extracted.length)
            .put("matchedTokens", JSONArray(matched))
            .put("engine", warmRes.optString("engine"))
        Log.i(LOG_TAG, payload.toString())
    }

    @Test
    fun mlKitOcrBatchFromArgs() {
        val batchArg = InstrumentationRegistry.getArguments().getString("ocrBatchDir")?.trim().orEmpty()
        if (batchArg.isEmpty()) return

        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val externalRoot = ctx.getExternalFilesDir(null)
        val dir = if (batchArg.startsWith("/")) File(batchArg) else File(externalRoot, batchArg)
        assertTrue("Missing ocrBatchDir: ${dir.absolutePath}", dir.isDirectory)

        val supportedExts = setOf("png", "jpg", "jpeg", "pdf")
        val rawFiles = dir.listFiles()
            ?: error("Cannot read ocrBatchDir (use app external files dir): ${dir.absolutePath}")
        val files = rawFiles.filter { it.isFile && it.extension.lowercase() in supportedExts }.sortedBy { it.name }
        val ocr = PdfAndImageOcrHelper(ctx, AulaHttpBridge(AulaSessionStore(ctx)))
        val outFile = File(dir, "mlkit_results.jsonl")
        var okCount = 0
        val batchT0 = System.currentTimeMillis()
        outFile.bufferedWriter(Charsets.UTF_8).use { writer ->
            for (file in files) {
                val ext = file.extension.lowercase()
                val mimeType = when (ext) {
                    "pdf" -> "application/pdf"
                    "jpg", "jpeg" -> "image/jpeg"
                    else -> "image/png"
                }
                val args = JSONObject()
                    .put("sourceUri", Uri.fromFile(file).toString())
                    .put("mimeType", mimeType)
                    .put("fileName", file.name)
                val t0 = System.currentTimeMillis()
                val res = try {
                    ocr.extractImageOrPdfText(args)
                } catch (err: Exception) {
                    JSONObject().put("ok", false).put("engine", "error").put("text", "")
                        .put("error", err.message ?: err.javaClass.simpleName)
                }
                val ms = (System.currentTimeMillis() - t0).coerceAtLeast(0L)
                val ok = res.optBoolean("ok")
                if (ok) okCount += 1
                val row = JSONObject()
                    .put("file", file.name)
                    .put("ok", ok)
                    .put("ms", ms)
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
            JSONObject().put("kind", "mlkit_batch").put("dir", dir.absolutePath)
                .put("count", files.size).put("okCount", okCount).put("totalMs", totalMs).toString(),
        )
    }
}
