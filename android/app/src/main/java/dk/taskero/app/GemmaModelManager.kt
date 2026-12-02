package dk.taskero.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.StatFs
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class GemmaModelManager(
    private val context: Context,
    private val store: AulaSessionStore,
    private val emitEvent: (JSONObject) -> Unit,
    private val ocrBridge: OcrAndPdfBridge? = null,
    private val onBeforeReplace: () -> Unit = {}
) {
    private data class ModelTarget(
        val id: String,
        val label: String,
        val fileName: String,
        val downloadUrl: String,
        val expectedBytes: Long,
        val disableThinking: Boolean,
        val expectedSha256: String? = null,
    )

    companion object {
        const val DEFAULT_MODEL_ID = "gemma-4-e4b-it"
        const val DEFAULT_MODEL_LABEL = "Gemma 4 E4B (LiteRT-LM)"
        const val MODEL_FILE_NAME = "gemma-4-E4B-it.litertlm"
        const val MODEL_DOWNLOAD_URL =
            "https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm?download=true"
        const val EXPECTED_BYTES = 3_659_530_240L
        const val EXPECTED_SHA256 = "0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0"
        private const val MIN_FREE_MARGIN_BYTES = 400L * 1024L * 1024L
        private const val IMPORT_MARGIN_BYTES = 256L * 1024L * 1024L
        private const val BUFFER_SIZE = 256 * 1024
        private val REJECTED_EXTS = setOf(
            "jpg", "jpeg", "png", "webp", "gif", "pdf", "txt", "html", "json", "csv", "doc", "docx"
        )
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val transferLock = Any()
    private val transferSeq = AtomicLong(0L)
    @Volatile private var state: String = "idle"
    @Volatile private var bytesDownloaded: Long = 0L
    @Volatile private var totalBytes: Long = EXPECTED_BYTES
    @Volatile private var lastError: String? = null
    @Volatile private var activeConn: HttpURLConnection? = null
    @Volatile private var lastEmitMs: Long = 0L
    @Volatile private var activeTarget = ModelTarget(
        DEFAULT_MODEL_ID, DEFAULT_MODEL_LABEL, MODEL_FILE_NAME, MODEL_DOWNLOAD_URL, EXPECTED_BYTES, true, EXPECTED_SHA256
    )

    fun isOnWifi(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
    }

    fun availableStorageBytes(): Long = StatFs(context.filesDir.path).availableBytes
    fun isAllowedModelUrl(rawUrl: String): Boolean = GemmaModelStorageHelper.isAllowedModelUrl(rawUrl)
    fun sanitizeModelFileName(raw: String): String = GemmaModelStorageHelper.sanitizeModelFileName(raw, MODEL_FILE_NAME)
    private fun partFileFor(fileName: String): File = File(context.filesDir, "$fileName.part")

    private fun applyModelStore(file: File?, id: String?, label: String?, disableThinking: Boolean) {
        store.setModelPath(file?.absolutePath)
        store.setModelId(id)
        store.setModelLabel(label)
        store.setModelThinkingDisabled(disableThinking)
    }

    private fun resolveInstalledFile(): File? {
        val stored = store.getModelPath()?.takeIf { it.isNotBlank() }?.let { path ->
            File(path).takeIf { f ->
                if (!f.isFile || f.length() <= 0L) return@takeIf false
                val knownBytes = GemmaModelStorageHelper.knownExpectedBytes(f.name)
                knownBytes == null || f.length() == knownBytes
            }
        }
        if (stored != null) return stored
        val recovered = GemmaModelStorageHelper.findBestInstalledModel(context.filesDir) ?: return null
        val meta = GemmaModelStorageHelper.inferModelMetadata(recovered.name)
        applyModelStore(recovered, meta.id, meta.label, meta.disableThinking)
        return recovered
    }

    fun getStatusJson(): JSONObject {
        val installed = resolveInstalledFile()
        val installedArr = JSONArray(GemmaModelStorageHelper.listInstalledModelFiles(context.filesDir).map { it.name })
        val target = activeTarget
        val part = partFileFor(target.fileName)
        val isBusy = state == "downloading" || state == "copying"
        val effState = when {
            isBusy -> state
            installed != null -> "ready"
            state == "error" || state == "cancelled" -> state
            else -> "idle"
        }
        val effDl = if (isBusy) bytesDownloaded else installed?.length() ?: if (part.isFile) part.length() else 0L
        val effTotal = when {
            isBusy -> totalBytes.coerceAtLeast(1L)
            installed != null -> installed.length().coerceAtLeast(1L)
            else -> totalBytes.takeIf { it > 0L } ?: target.expectedBytes.takeIf { it > 0L } ?: EXPECTED_BYTES
        }
        val pct = if (effTotal > 0L) ((effDl * 100L) / effTotal).toInt().coerceIn(0, 100) else 0
        val inferred = installed?.let { GemmaModelStorageHelper.inferModelMetadata(it.name) }
        val installedId = store.getModelId()?.takeIf { it.isNotBlank() } ?: inferred?.id
        val installedLabel = store.getModelLabel()?.takeIf { it.isNotBlank() } ?: inferred?.label ?: installed?.name
        return JSONObject()
            .put("state", effState).put("bytesDownloaded", effDl).put("totalBytes", effTotal).put("percent", pct)
            .put("onWifi", isOnWifi()).put("freeMb", (availableStorageBytes() / (1024L * 1024L)).toInt())
            .put("modelPath", installed?.absolutePath ?: JSONObject.NULL)
            .put("modelName", installed?.name ?: JSONObject.NULL)
            .put("modelId", if (isBusy) target.id else installedId ?: JSONObject.NULL)
            .put("modelLabel", if (isBusy) target.label else installedLabel ?: JSONObject.NULL)
            .put("installedFiles", installedArr)
            .put("error", if (effState == "error" && lastError != null) lastError else JSONObject.NULL)
            .put("downloadUrl", target.downloadUrl)
    }

    private fun emitProgress(force: Boolean) {
        val now = System.currentTimeMillis()
        if (!force && now - lastEmitMs < 400L) return
        lastEmitMs = now
        emitEvent(getStatusJson().put("type", "gemma_model_progress"))
    }

    private fun beginTransfer(target: ModelTarget, newState: String, initialBytes: Long, expectedTotal: Long): Long {
        val gen = transferSeq.incrementAndGet()
        activeTarget = target; lastError = null; state = newState; bytesDownloaded = initialBytes; totalBytes = expectedTotal
        emitProgress(true)
        return gen
    }

    fun startDownload(allowCellular: Boolean, spec: JSONObject? = null): JSONObject {
        if (state == "downloading" || state == "copying") return JSONObject().put("ok", true).put("started", true)
        val url = spec?.optString("downloadUrl", "")?.takeIf { it.isNotBlank() } ?: MODEL_DOWNLOAD_URL
        if (!isAllowedModelUrl(url)) {
            return JSONObject().put("ok", false).put("started", false).put("error", "Ugyldig eller ikke-understøttet model-URL.")
        }
        val fileName = sanitizeModelFileName(spec?.optString("fileName", "")?.takeIf { it.isNotBlank() } ?: MODEL_FILE_NAME)
        val specSize = spec?.optLong("sizeBytes", 0L)?.takeIf { it > 0L }
        val knownMeta = GemmaModelStorageHelper.inferModelMetadata(fileName)
        val expectedForCheck = specSize ?: if (spec == null) EXPECTED_BYTES else knownMeta.expectedBytes
        val specSha = spec?.optString("sha256", "")?.trim()?.takeIf { it.isNotBlank() }
            ?: spec?.optString("expectedSha256", "")?.trim()?.takeIf { it.isNotBlank() }
        val target = ModelTarget(
            id = spec?.optString("id", "")?.takeIf { it.isNotBlank() } ?: DEFAULT_MODEL_ID,
            label = spec?.optString("name", "")?.takeIf { it.isNotBlank() } ?: fileName,
            fileName = fileName,
            downloadUrl = url,
            expectedBytes = expectedForCheck,
            disableThinking = spec?.optBoolean("disableThinking", true) ?: true,
            expectedSha256 = specSha ?: knownMeta.expectedSha256,
        )
        val existingModel = File(context.filesDir, target.fileName)
        if (GemmaModelStorageHelper.isModelFileComplete(existingModel, expectedForCheck, target.expectedSha256)) {
            synchronized(transferLock) {
                releaseLoadedLlmForModelChange()
                activeTarget = target
                applyModelStore(existingModel, target.id, target.label, target.disableThinking)
                bytesDownloaded = existingModel.length(); totalBytes = existingModel.length()
                state = "ready"; lastError = null; emitProgress(true)
            }
            return JSONObject().put("ok", true).put("started", false).put("activatedExisting", true)
        }
        if (existingModel.isFile) existingModel.delete()
        if (!allowCellular && !isOnWifi()) {
            return JSONObject().put("ok", false).put("started", false).put("needsWifiConfirm", true)
                .put("error", "Tilslut Wi-Fi for at hente modellen — eller bekræft mobildata.")
        }
        val existing = partFileFor(target.fileName).takeIf { it.isFile }?.length() ?: 0L
        val estTotal = target.expectedBytes.takeIf { it > 0L } ?: EXPECTED_BYTES
        val needed = (estTotal - existing).coerceAtLeast(0L) + MIN_FREE_MARGIN_BYTES
        if (availableStorageBytes() < needed) {
            val needGb = String.format(Locale.US, "%.1f", needed.toDouble() / 1_000_000_000.0)
            return JSONObject().put("ok", false).put("started", false)
                .put("error", "For lidt ledig plads på telefonen (kræver ca. $needGb GB ledig).")
        }
        releaseLoadedLlmForModelChange()
        val gen = beginTransfer(target, "downloading", existing, estTotal)
        executor.execute { runDownloadTask(gen, target) }
        return JSONObject().put("ok", true).put("started", true)
    }

    private fun runDownloadTask(gen: Long, target: ModelTarget) = synchronized(transferLock) {
        if (transferSeq.get() != gen) return@synchronized
        var conn: HttpURLConnection? = null
        val part = partFileFor(target.fileName)
        try {
            var existing = if (part.isFile) part.length() else 0L
            var opened = GemmaModelStorageHelper.openHttpsFollowRedirects(target.downloadUrl, existing)
            if (opened.responseCode == 416 && existing > 0L) {
                opened.disconnect(); part.delete(); existing = 0L
                opened = GemmaModelStorageHelper.openHttpsFollowRedirects(target.downloadUrl, 0L)
            }
            conn = opened; activeConn = opened
            val code = opened.responseCode
            if (code != 200 && code != 206) throw RuntimeException("Download fejlede (HTTP $code)")
            val append = code == 206 && existing > 0L
            val httpTotal = if (append) {
                GemmaModelStorageHelper.parseTotalFromContentRange(opened.getHeaderField("Content-Range"))
                    ?: (existing + opened.contentLengthLong).takeIf { opened.contentLengthLong > 0L } ?: 0L
            } else {
                existing = 0L; opened.contentLengthLong.takeIf { it > 0L } ?: 0L
            }
            val expectedTotal = target.expectedBytes.takeIf { it > 0L } ?: httpTotal
            bytesDownloaded = existing; totalBytes = expectedTotal.takeIf { it > 0L } ?: EXPECTED_BYTES; emitProgress(true)
            opened.inputStream.use { copyWithProgress(it, part, append, gen) }
            if (transferSeq.get() != gen) return@synchronized
            val finalLen = part.length()
            if (finalLen <= 0L || (httpTotal > 0L && finalLen != httpTotal) ||
                (target.expectedBytes > 0L && finalLen != target.expectedBytes)
            ) {
                part.delete()
                throw RuntimeException("Model-filen er ufuldstændig ($finalLen / $expectedTotal bytes)")
            }
            finalizeModelFile(part, target)
        } catch (err: Exception) {
            if (transferSeq.get() != gen) return@synchronized
            lastError = err.message ?: "Download fejlede"; state = "error"; emitProgress(true)
        } finally {
            activeConn = null; conn?.disconnect()
        }
    }

    private fun copyWithProgress(input: InputStream, destPart: File, append: Boolean, gen: Long) {
        val buf = ByteArray(BUFFER_SIZE)
        FileOutputStream(destPart, append).use { out ->
            while (transferSeq.get() == gen) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n); bytesDownloaded += n; emitProgress(false)
            }
            out.flush()
        }
    }

    private fun releaseLoadedLlmForModelChange() {
        try { ocrBridge?.closeLlm(resetTelemetry = true) } catch (_: Throwable) {}
        try { onBeforeReplace() } catch (_: Throwable) {}
    }

    private fun finalizeModelFile(tempFile: File, target: ModelTarget) {
        releaseLoadedLlmForModelChange()
        val dest = File(context.filesDir, target.fileName)
        GemmaModelStorageHelper.verifyAndPromotePartFile(tempFile, dest, target.expectedBytes, target.expectedSha256)
        GemmaModelStorageHelper.deletePartArtifacts(context.filesDir)
        applyModelStore(dest, target.id, target.label, target.disableThinking)
        bytesDownloaded = dest.length(); totalBytes = dest.length(); state = "ready"; lastError = null; emitProgress(true)
    }

    fun cancelDownload(deletePartial: Boolean): JSONObject {
        transferSeq.incrementAndGet(); closeActiveConn()
        if (deletePartial) {
            partFileFor(activeTarget.fileName).takeIf { it.exists() }?.delete()
            bytesDownloaded = 0L; state = "idle"
        } else if (state == "downloading" || state == "copying") {
            state = "cancelled"
        }
        lastError = null; emitProgress(true)
        return JSONObject().put("ok", true)
    }

    fun startImportFromUri(uri: Uri, displayName: String): JSONObject {
        if (state == "downloading" || state == "copying") {
            return JSONObject().put("ok", false).put("error", "En model hentes eller kopieres allerede.")
        }
        if (displayName.trim().lowercase(Locale.ROOT).substringAfterLast('.', "") in REJECTED_EXTS) {
            return JSONObject().put("ok", false).put("error", "Vælg en .litertlm- eller .gguf-modelfil.")
        }
        val targetName = sanitizeModelFileName(displayName)
        val sourceSize = queryUriSize(uri)?.takeIf { it > 0L }
        if (sourceSize != null && availableStorageBytes() < sourceSize + IMPORT_MARGIN_BYTES) {
            return JSONObject().put("ok", false).put("error", "For lidt ledig plads på telefonen til at kopiere modellen.")
        }
        val meta = GemmaModelStorageHelper.inferModelMetadata(targetName)
        val target = ModelTarget(
            id = if (meta.expectedBytes > 0L) meta.id else "custom:$targetName",
            label = if (meta.expectedBytes > 0L) meta.label else targetName,
            fileName = targetName,
            downloadUrl = meta.downloadUrl ?: activeTarget.downloadUrl,
            expectedBytes = meta.expectedBytes.takeIf { it > 0L } ?: (sourceSize ?: 0L),
            disableThinking = meta.disableThinking,
            expectedSha256 = meta.expectedSha256,
        )
        releaseLoadedLlmForModelChange()
        val gen = beginTransfer(target, "copying", 0L, target.expectedBytes.takeIf { it > 0L } ?: (sourceSize ?: EXPECTED_BYTES))
        executor.execute { runImportTask(uri, target, gen) }
        return JSONObject().put("ok", true).put("copying", true).put("fileName", targetName)
    }

    private fun queryUriSize(uri: Uri): Long? = try {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null
        }
    } catch (_: Exception) { null }

    private fun runImportTask(uri: Uri, target: ModelTarget, gen: Long) = synchronized(transferLock) {
        if (transferSeq.get() != gen) return@synchronized
        val tempPart = File(context.filesDir, "${target.fileName}.import.part")
        try {
            val input = context.contentResolver.openInputStream(uri) ?: throw RuntimeException("Kunne ikke åbne valgt model-fil")
            input.use { copyWithProgress(it, tempPart, append = false, gen = gen) }
            if (transferSeq.get() != gen) { tempPart.delete(); return@synchronized }
            finalizeModelFile(tempPart, target)
        } catch (err: Exception) {
            tempPart.delete()
            if (transferSeq.get() != gen) return@synchronized
            lastError = err.message ?: "Kunne ikke kopiere model"; state = "error"; emitProgress(true)
        }
    }

    fun deleteModel(onBeforeDelete: () -> Unit = {}): JSONObject {
        transferSeq.incrementAndGet(); closeActiveConn()
        synchronized(transferLock) {
            val activeFile = resolveInstalledFile()
            releaseLoadedLlmForModelChange()
            try { onBeforeDelete() } catch (_: Throwable) {}
            GemmaModelStorageHelper.deleteActiveModelAndParts(context.filesDir, activeFile?.absolutePath ?: store.getModelPath())
            applyModelStore(null, null, null, true)
            val nextModel = resolveInstalledFile()
            if (nextModel != null) {
                val meta = GemmaModelStorageHelper.inferModelMetadata(nextModel.name)
                activeTarget = ModelTarget(
                    meta.id, meta.label, nextModel.name, meta.downloadUrl ?: activeTarget.downloadUrl,
                    meta.expectedBytes.takeIf { it > 0L } ?: nextModel.length(), meta.disableThinking, meta.expectedSha256,
                )
                bytesDownloaded = nextModel.length(); totalBytes = nextModel.length(); lastError = null; state = "ready"
            } else {
                bytesDownloaded = 0L; totalBytes = EXPECTED_BYTES; lastError = null; state = "idle"
            }
            emitProgress(true)
        }
        return JSONObject().put("ok", true)
    }

    private fun closeActiveConn() { try { activeConn?.disconnect() } catch (_: Exception) {} }
    fun shutdown() { transferSeq.incrementAndGet(); closeActiveConn(); executor.shutdownNow() }
}
