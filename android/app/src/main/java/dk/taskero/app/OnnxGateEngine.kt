package dk.taskero.app

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.LongBuffer
import kotlin.math.exp

/**
 * Bundled CPU-only ONNX Runtime sentence classifier (`skole-gate-da-int8.onnx`).
 * Lazy-loads the quantized Danish ELECTRA-small gate in `noBackupFilesDir` and runs
 * 4-class inference (`stoej`, `pakke`, `opgave`, `aendring`) with fail-safe error isolation.
 */
class OnnxGateEngine(private val context: Context) {
    companion object {
        private const val ASSET_DIR = "models"
        private const val DEFAULT_MODEL_ID = "skole-gate-da-v7"
        private const val DEFAULT_VERSION = 7
        private const val DEFAULT_MODEL_FILE = "skole-gate-da-fp16.onnx"
        private const val VOCAB_ASSET = "$ASSET_DIR/vocab.txt"
        private const val META_ASSET = "$ASSET_DIR/model_meta.json"
        private const val MAX_BATCH = 32
        private const val DEFAULT_MAX_LEN = 96
        private const val DEFAULT_NOISE_THRESHOLD = 0.80
        private const val DEFAULT_RESCUE_THRESHOLD = 0.99
        private val DEFAULT_LABELS = listOf("stoej", "pakke", "opgave", "aendring")
    }

    private data class MetaConfig(
        val modelId: String,
        val version: Int,
        val modelFile: String,
        val sha256: String,
        val sizeBytes: Long,
        val maxLength: Int,
        val labels: List<String>,
        val noiseThreshold: Double,
        val rescueThreshold: Double,
    )

    private val lock = Any()
    @Volatile private var ortEnv: OrtEnvironment? = null
    @Volatile private var ortSession: OrtSession? = null
    @Volatile private var tokenizer: WordPieceTokenizer? = null
    @Volatile private var metaConfig: MetaConfig? = null
    @Volatile private var lastLatencyMs: Long? = null
    @Volatile private var lastError: String? = null

    fun isAssetPresent(): Boolean = try {
        val list = context.assets.list(ASSET_DIR) ?: emptyArray()
        val modelFile = tryLoadMeta()?.modelFile ?: DEFAULT_MODEL_FILE
        modelFile in list && "vocab.txt" in list
    } catch (_: Throwable) {
        false
    }

    fun getStatusJson(): JSONObject = synchronized(lock) {
        val assetReady = isAssetPresent()
        val meta = tryLoadMeta()
        JSONObject().apply {
            put("available", assetReady)
            put("ready", ortSession != null)
            put("modelId", meta?.modelId ?: if (assetReady) DEFAULT_MODEL_ID else JSONObject.NULL)
            put("version", meta?.version ?: DEFAULT_VERSION)
            put("sizeBytes", meta?.sizeBytes ?: 0L)
            put("backend", "CPU")
            put("noiseThreshold", meta?.noiseThreshold ?: DEFAULT_NOISE_THRESHOLD)
            put("rescueThreshold", meta?.rescueThreshold ?: DEFAULT_RESCUE_THRESHOLD)
            put("lastLatencyMs", lastLatencyMs ?: JSONObject.NULL)
            put("error", lastError ?: JSONObject.NULL)
        }
    }

    fun classifyBatch(texts: List<String>): JSONObject = synchronized(lock) {
        if (texts.isEmpty()) {
            val meta = tryLoadMeta()
            return@synchronized JSONObject()
                .put("available", isAssetPresent())
                .put("modelId", meta?.modelId ?: DEFAULT_MODEL_ID)
                .put("latencyMs", 0L)
                .put("noiseThreshold", meta?.noiseThreshold ?: DEFAULT_NOISE_THRESHOLD)
                .put("rescueThreshold", meta?.rescueThreshold ?: DEFAULT_RESCUE_THRESHOLD)
                .put("results", JSONArray())
        }
        return@synchronized try {
            val clamped = if (texts.size > MAX_BATCH) texts.take(MAX_BATCH) else texts
            val (session, tok, meta) = ensureInitialized()
            val env = ortEnv ?: OrtEnvironment.getEnvironment().also { ortEnv = it }
            val encoded = tok.encodeBatch(clamped, meta.maxLength)
            val shape = longArrayOf(encoded.batchSize.toLong(), encoded.seqLength.toLong())

            val t0 = System.currentTimeMillis()
            val logitsMatrix: Array<FloatArray> = OnnxTensor.createTensor(
                env, LongBuffer.wrap(encoded.inputIds), shape,
            ).use { idsTensor ->
                OnnxTensor.createTensor(
                    env, LongBuffer.wrap(encoded.attentionMask), shape,
                ).use { maskTensor ->
                    OnnxTensor.createTensor(
                        env, LongBuffer.wrap(encoded.tokenTypeIds), shape,
                    ).use { typeTensor ->
                        val inputs = mapOf(
                            "input_ids" to idsTensor,
                            "attention_mask" to maskTensor,
                            "token_type_ids" to typeTensor,
                        )
                        session.run(inputs).use { result ->
                            @Suppress("UNCHECKED_CAST")
                            result[0].value as Array<FloatArray>
                        }
                    }
                }
            }
            val elapsedMs = (System.currentTimeMillis() - t0).coerceAtLeast(0L)
            lastLatencyMs = elapsedMs
            lastError = null

            val resultsArr = JSONArray()
            for (row in logitsMatrix) {
                resultsArr.put(buildScoreObject(row, meta.labels))
            }
            JSONObject()
                .put("available", true)
                .put("modelId", meta.modelId)
                .put("latencyMs", elapsedMs)
                .put("noiseThreshold", meta.noiseThreshold)
                .put("rescueThreshold", meta.rescueThreshold)
                .put("results", resultsArr)
        } catch (t: Throwable) {
            val msg = t.message?.takeIf { it.isNotBlank() } ?: t.javaClass.simpleName
            lastError = msg
            Log.w("TaskeroOnnx", "ONNX gate failed: $msg", t)
            JSONObject()
                .put("available", false)
                .put("error", msg)
                .put("results", JSONArray())
        }
    }

    fun close() = synchronized(lock) {
        try {
            ortSession?.close()
        } catch (_: Throwable) {
        }
        ortSession = null
    }

    private fun tryLoadMeta(): MetaConfig? {
        metaConfig?.let { return it }
        return try {
            val raw = context.assets.open(META_ASSET).bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(raw)
            val labelsJson = json.optJSONArray("labels")
            val labels = if (labelsJson != null && labelsJson.length() == 4) {
                List(4) { i -> labelsJson.getString(i) }
            } else {
                DEFAULT_LABELS
            }
            MetaConfig(
                modelId = json.optString("modelId", DEFAULT_MODEL_ID),
                version = json.optInt("version", DEFAULT_VERSION),
                modelFile = json.optString("modelFile", DEFAULT_MODEL_FILE),
                sha256 = json.optString("sha256", "v4"),
                sizeBytes = json.optLong("sizeBytes", 0L),
                maxLength = json.optInt("maxLength", DEFAULT_MAX_LEN),
                labels = labels,
                noiseThreshold = json.optDouble("noiseThreshold", DEFAULT_NOISE_THRESHOLD),
                rescueThreshold = json.optDouble("rescueThreshold", DEFAULT_RESCUE_THRESHOLD),
            ).also { metaConfig = it }
        } catch (_: Throwable) {
            null
        }
    }

    private fun ensureInitialized(): Triple<OrtSession, WordPieceTokenizer, MetaConfig> {
        val meta = tryLoadMeta() ?: MetaConfig(
            modelId = DEFAULT_MODEL_ID,
            version = DEFAULT_VERSION,
            modelFile = DEFAULT_MODEL_FILE,
            sha256 = "v4",
            sizeBytes = 0L,
            maxLength = DEFAULT_MAX_LEN,
            labels = DEFAULT_LABELS,
            noiseThreshold = DEFAULT_NOISE_THRESHOLD,
            rescueThreshold = DEFAULT_RESCUE_THRESHOLD,
        ).also { metaConfig = it }
        val tok = tokenizer ?: context.assets.open(VOCAB_ASSET).use {
            WordPieceTokenizer.fromVocabStream(it)
        }.also { tokenizer = it }
        val sess = ortSession ?: run {
            val modelFile = ensureExtractedModelFile(meta)
            val env = ortEnv ?: OrtEnvironment.getEnvironment().also { ortEnv = it }
            val opts = OrtSession.SessionOptions().apply {
                setIntraOpNumThreads(2)
                setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
            }
            opts.use { env.createSession(modelFile.absolutePath, it) }.also { ortSession = it }
        }
        return Triple(sess, tok, meta)
    }

    private fun ensureExtractedModelFile(meta: MetaConfig): File {
        val dir = File(context.noBackupFilesDir, "onnx").apply { mkdirs() }
        val shaTag = meta.sha256.take(8).ifBlank { "v${meta.version}" }
        val targetName = "skole-gate-da-$shaTag.onnx"
        val targetFile = File(dir, targetName)
        if (targetFile.isFile && (meta.sizeBytes <= 0L || targetFile.length() == meta.sizeBytes)) {
            return targetFile
        }
        dir.listFiles()?.forEach { f ->
            if (f.name.startsWith("skole-gate-da-") && f.name != targetName) {
                f.delete()
            }
        }
        val tmpFile = File(dir, "$targetName.tmp")
        val modelAssetPath = "$ASSET_DIR/${meta.modelFile}"
        context.assets.open(modelAssetPath).use { input ->
            tmpFile.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
        }
        if (targetFile.exists()) targetFile.delete()
        if (!tmpFile.renameTo(targetFile)) {
            tmpFile.copyTo(targetFile, overwrite = true)
            tmpFile.delete()
        }
        return targetFile
    }

    private fun buildScoreObject(logits: FloatArray, labels: List<String>): JSONObject {
        val maxVal = logits.maxOrNull() ?: 0f
        val exps = DoubleArray(logits.size) { i -> exp((logits[i] - maxVal).toDouble()) }
        val sum = exps.sum().coerceAtLeast(1e-12)
        val probs = DoubleArray(logits.size) { i -> exps[i] / sum }
        var bestIdx = 0
        for (i in 1 until probs.size) {
            if (probs[i] > probs[bestIdx]) bestIdx = i
        }
        val probsObj = JSONObject()
        for (i in labels.indices) {
            probsObj.put(labels[i], if (i < probs.size) probs[i] else 0.0)
        }
        return JSONObject()
            .put("label", labels.getOrElse(bestIdx) { "stoej" })
            .put("confidence", probs.getOrElse(bestIdx) { 0.0 })
            .put("probs", probsObj)
    }
}
