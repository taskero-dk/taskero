package dk.taskero.app

import java.io.File

data class LitertInitResult(
    val backend: String,
    val gpuInitFailed: Boolean,
    val gpuInitError: String? = null,
)

data class LlmPromptOutcome(
    val available: Boolean,
    val output: String? = null,
    val modelName: String? = null,
    val error: String? = null,
)

data class LlmStatusEvent(
    val phase: String,
    val message: String?,
    val modelKey: String?,
    val modelFormat: String,
    val backend: String? = null,
    val initMs: Long? = null,
)

data class DeviceLlmRuntimeInfoPayload(
    val manufacturer: String,
    val model: String,
    val sdkInt: Int,
    val totalMemMb: Int?,
    val availMemMb: Int?,
    val lowMemory: Boolean?,
    val activeModelKey: String?,
    val modelFormat: String,
    val backend: String,
    val gpuInitFailed: Boolean,
    val gpuInitError: String?,
    val lastInitMs: Long?,
    val lastError: String?,
) {
    fun toJsonString(): String = buildString {
        append('{')
        append("\"manufacturer\":").append(jsonString(manufacturer)).append(',')
        append("\"model\":").append(jsonString(model)).append(',')
        append("\"sdkInt\":").append(sdkInt).append(',')
        append("\"totalMemMb\":").append(totalMemMb?.toString() ?: "null").append(',')
        append("\"availMemMb\":").append(availMemMb?.toString() ?: "null").append(',')
        append("\"lowMemory\":").append(lowMemory?.toString() ?: "null").append(',')
        append("\"activeModelKey\":").append(activeModelKey?.let(::jsonString) ?: "null").append(',')
        append("\"modelFormat\":").append(jsonString(modelFormat)).append(',')
        append("\"backend\":").append(jsonString(backend)).append(',')
        append("\"gpuInitFailed\":").append(gpuInitFailed).append(',')
        append("\"gpuInitError\":").append(gpuInitError?.let(::jsonString) ?: "null").append(',')
        append("\"lastInitMs\":").append(lastInitMs?.toString() ?: "null").append(',')
        append("\"lastError\":").append(lastError?.let(::jsonString) ?: "null")
        append('}')
    }
}

internal fun createDeviceLlmInfoPayload(
    manufacturer: String,
    model: String,
    sdkInt: Int,
    totalMemMb: Int?,
    availMemMb: Int?,
    lowMemory: Boolean?,
    activeModelPath: String?,
    currentBackend: String,
    gpuInitFailed: Boolean,
    gpuInitError: String?,
    lastInitMs: Long?,
    lastError: String?,
): DeviceLlmRuntimeInfoPayload {
    val modelKey = activeModelPath?.takeIf { it.isNotBlank() }?.let { File(it).name }
    val format = when {
        modelKey == null -> "none"
        modelKey.endsWith(".gguf", ignoreCase = true) -> "gguf"
        modelKey.endsWith(".litertlm", ignoreCase = true) -> "litertlm"
        else -> "none"
    }
    return DeviceLlmRuntimeInfoPayload(
        manufacturer = manufacturer,
        model = model,
        sdkInt = sdkInt,
        totalMemMb = totalMemMb,
        availMemMb = availMemMb,
        lowMemory = lowMemory,
        activeModelKey = modelKey,
        modelFormat = format,
        backend = if (modelKey == null) "none" else currentBackend,
        gpuInitFailed = gpuInitFailed,
        gpuInitError = gpuInitError,
        lastInitMs = lastInitMs,
        lastError = lastError,
    )
}

internal const val MAX_GPU_ERROR_CHARS = 240
// Binary 2.5 GiB threshold keeps 3.41 GiB E4B fail-fast while allowing 2.41 GiB E2B CPU fallback.
internal const val LARGE_LITERT_MIN_BYTES = 2_684_354_560L
private val GPU_OPENCL_ERROR_RE = Regex("opencl|libopencl|vulkan|clcreate|gpu", RegexOption.IGNORE_CASE)

internal class LitertGpuInitException(
    val gpuErrorText: String,
    cause: Throwable,
) : RuntimeException(formatGpuFailFastMessage(gpuErrorText), cause)

internal fun isGpuOrOpenClError(err: Throwable?): Boolean {
    var cur = err
    val seen = HashSet<Throwable>()
    while (cur != null && seen.add(cur)) {
        val msg = cur.message
        if (!msg.isNullOrBlank() && GPU_OPENCL_ERROR_RE.containsMatchIn(msg)) {
            return true
        }
        cur = cur.cause
    }
    return false
}

internal fun isInterruptedError(err: Throwable?): Boolean {
    if (Thread.currentThread().isInterrupted) return true
    var cur = err
    val seen = HashSet<Throwable>()
    while (cur != null && seen.add(cur)) {
        if (cur is InterruptedException) return true
        cur = cur.cause
    }
    return false
}

internal fun <E> executeLitertPromptWithFallback(
    modelPath: String,
    disableThinking: Boolean,
    activeBackendName: () -> String,
    getEngine: () -> E,
    runWithEngine: (engine: E, withDisableThinking: Boolean) -> String,
    onGpuFailure: (gpuErrorText: String) -> Unit,
    isLargeModel: (String) -> Boolean = { isLargeLitertModel(it) },
): String {
    val engine = getEngine()
    fun runWithThinkingFallback(targetEngine: E): String = try {
        runWithEngine(targetEngine, disableThinking)
    } catch (err: Throwable) {
        if (!disableThinking || isInterruptedError(err) || isGpuOrOpenClError(err)) {
            throw err
        }
        runWithEngine(targetEngine, false)
    }
    return try {
        runWithThinkingFallback(engine)
    } catch (err: Throwable) {
        if (activeBackendName() != "GPU" || !isGpuOrOpenClError(err)) {
            throw err
        }
        val formatted = formatGpuInitError(err)
        onGpuFailure(formatted)
        if (isLargeModel(modelPath)) {
            throw LitertGpuInitException(formatted, err)
        }
        val cpuEngine = getEngine()
        runWithThinkingFallback(cpuEngine)
    }
}

internal fun formatGpuInitError(err: Throwable): String {
    val simpleName = err.javaClass.simpleName.ifBlank { "Throwable" }
    val detail = err.message?.trim()?.takeIf { it.isNotEmpty() }
        ?: err.cause?.message?.trim()?.takeIf { it.isNotEmpty() }
        ?: "ukendt fejl"
    val combined = "$simpleName: $detail"
    return if (combined.length <= MAX_GPU_ERROR_CHARS) {
        combined
    } else {
        combined.take(MAX_GPU_ERROR_CHARS - 1) + "…"
    }
}

internal fun formatGpuFailFastMessage(gpuInitError: String?): String {
    val detail = gpuInitError?.trim()?.takeIf { it.isNotEmpty() } ?: "ukendt GPU-fejl"
    return "GPU-init fejlede ($detail) — bruger Dansk Hybrid-motor"
}

internal fun isLargeLitertModel(modelPath: String, fileSizeBytes: Long? = null): Boolean {
    val file = File(modelPath)
    val name = file.name
    if (name.endsWith(".gguf", ignoreCase = true)) return false
    if (name.contains("e4b", ignoreCase = true)) return true
    val resolvedSize = fileSizeBytes ?: file.takeIf { it.isFile }?.length() ?: 0L
    return resolvedSize >= LARGE_LITERT_MIN_BYTES
}

internal fun formatLitertErrorMessage(modelPath: String, root: Throwable): String {
    if (root is LitertGpuInitException) {
        return root.message ?: formatGpuFailFastMessage(root.gpuErrorText)
    }
    val baseMsg = root.message ?: root.javaClass.simpleName.ifBlank { "LiteRT-LM fejl" }
    return if (modelPath.endsWith(".task", ignoreCase = true)) {
        "Brug en open source LiteRT-LM (.litertlm) model: $baseMsg"
    } else {
        baseMsg
    }
}

internal fun jsonString(value: String): String = buildString(value.length + 4) {
    append('"')
    for (ch in value) {
        when (ch) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000C' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (ch.code < 0x20) {
                append("\\u").append(ch.code.toString(16).padStart(4, '0'))
            } else {
                append(ch)
            }
        }
    }
    append('"')
}

interface LocalLlmEngineBackend {
    fun isLitertCached(modelPath: String): Boolean
    fun isGgufCached(modelPath: String): Boolean
    fun getActiveBackendName(): String
    fun didGpuInitFail(): Boolean
    fun getGpuInitError(): String? = null
    fun getModelFileSizeBytes(modelPath: String): Long? =
        File(modelPath).takeIf { it.isFile }?.length()
    fun resetGpuFallback()
    fun initLitertEngine(modelPath: String): LitertInitResult
    fun initGgufEngine(modelPath: String) {}
    fun runLitertPrompt(
        modelPath: String,
        prompt: String,
        maxOutputTokens: Int,
        disableThinking: Boolean,
    ): String

    fun runGgufPrompt(
        modelPath: String,
        prompt: String,
        maxTokens: Int,
        disableThinking: Boolean,
    ): String

    fun closeLitert()
    fun closeGguf()
    fun abortPendingPrompt() {}
    fun abortPendingInit() {}
}
