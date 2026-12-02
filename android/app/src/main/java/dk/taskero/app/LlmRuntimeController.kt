package dk.taskero.app

import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Coordinates mutually-exclusive native LLM lifecycle (LiteRT-LM & GGUF),
 * separates cold init timeouts from per-chunk inference timeouts, fails fast on
 * large E4B GPU init errors, and exposes runtime telemetry for diagnostics.
 */
class LlmRuntimeController(
    private val backend: LocalLlmEngineBackend,
    private val initTimeoutMs: Long = DEFAULT_INIT_TIMEOUT_MS,
    private val promptTimeoutMs: Long = DEFAULT_PROMPT_TIMEOUT_MS,
    lockWaitMs: Long = 500L,
    clockMs: () -> Long = { System.currentTimeMillis() },
    private val onStatusEvent: (LlmStatusEvent) -> Unit = {},
    private val logger: (String) -> Unit = {},
    executorFactory: () -> ExecutorService = { Executors.newSingleThreadExecutor() },
) {
    companion object {
        const val DEFAULT_INIT_TIMEOUT_MS = 110_000L
        const val DEFAULT_PROMPT_TIMEOUT_MS = 50_000L
        const val PREPARING_MESSAGE = "Forbereder lokal AI-model..."
        const val BUSY_MESSAGE = "Lokal AI arbejder stadig — brugte hurtig dansk hybrid-motor"
    }

    private val runner = LlmTimeoutRunner(lockWaitMs, clockMs, executorFactory)
    private val llmBusy = AtomicBoolean(false)

    @Volatile private var currentBackend: String = "none"
    @Volatile private var gpuInitFailed: Boolean = false
    @Volatile private var gpuInitError: String? = null
    @Volatile private var lastLitertPath: String? = null
    @Volatile private var lastInitMs: Long? = null
    @Volatile private var lastError: String? = null

    fun isBusy(): Boolean = llmBusy.get()
    fun getBackendName(): String = currentBackend
    fun isGpuInitFailed(): Boolean = gpuInitFailed
    fun getGpuInitError(): String? = gpuInitError
    fun getLastInitMs(): Long? = lastInitMs
    fun getLastError(): String? = lastError

    fun runPrompt(
        modelPath: String,
        displayName: String,
        prompt: String,
        disableThinking: Boolean,
    ): LlmPromptOutcome {
        if (!llmBusy.compareAndSet(false, true)) {
            return LlmPromptOutcome(available = false, error = BUSY_MESSAGE)
        }
        return try {
            if (modelPath.endsWith(".gguf", ignoreCase = true)) {
                runGguf(modelPath, displayName, prompt, disableThinking)
            } else {
                runLitert(modelPath, displayName, prompt, disableThinking)
            }
        } catch (err: Throwable) {
            val msg = runner.unwrapError(err).message ?: "Lokal AI fejl"
            lastError = msg
            logger("[TaskeroLLM] Unexpected error model=${File(modelPath).name} error=$msg")
            LlmPromptOutcome(available = false, error = msg)
        } finally {
            llmBusy.set(false)
        }
    }

    private fun runLitert(
        modelPath: String,
        displayName: String,
        prompt: String,
        disableThinking: Boolean,
    ): LlmPromptOutcome {
        val modelKey = File(modelPath).name
        if (lastLitertPath != null && lastLitertPath != modelPath) {
            gpuInitFailed = false
            gpuInitError = null
            backend.resetGpuFallback()
        }
        lastLitertPath = modelPath
        val isLarge = isLargeLitertModel(modelPath, backend.getModelFileSizeBytes(modelPath))
        if (isLarge && (gpuInitFailed || backend.didGpuInitFail())) {
            val errText = gpuInitError ?: backend.getGpuInitError()
            gpuInitFailed = true
            gpuInitError = errText
            currentBackend = "none"
            val msg = formatGpuFailFastMessage(errText)
            lastError = msg
            logger("[TaskeroLLM] Fail-fast large LiteRT model=$modelKey gpuInitError=$errText")
            emitStatus(LlmStatusEvent("error", msg, modelKey, "litertlm", "none", 0L))
            return LlmPromptOutcome(available = false, error = msg)
        }
        if (!backend.isLitertCached(modelPath)) {
            val initErr = runLitertColdInit(modelPath, modelKey, isLarge)
            if (initErr != null) return initErr
        }
        return runTimedInference(
            modelKey = modelKey,
            format = "litertlm",
            onTimeoutAbort = { backend.abortPendingPrompt() },
            onFatalError = {
                tryCloseLitertSafe()
                currentBackend = "none"
            },
            onSuccess = {
                val prevBackend = currentBackend
                val prevGpuFailed = gpuInitFailed
                currentBackend = backend.getActiveBackendName()
                gpuInitFailed = backend.didGpuInitFail()
                gpuInitError = backend.getGpuInitError() ?: gpuInitError
                if (currentBackend != prevBackend || gpuInitFailed != prevGpuFailed) {
                    emitStatus(LlmStatusEvent("ready", null, modelKey, "litertlm", currentBackend, null))
                }
            },
            onFailed = { root, msg, elapsedMs ->
                if (root is LitertGpuInitException) {
                    gpuInitFailed = true
                    gpuInitError = backend.getGpuInitError() ?: root.gpuErrorText
                    currentBackend = "none"
                    emitStatus(LlmStatusEvent("error", msg, modelKey, "litertlm", "none", elapsedMs))
                } else if (root !is Error && backend.didGpuInitFail()) {
                    gpuInitFailed = true
                    gpuInitError = backend.getGpuInitError() ?: gpuInitError
                    currentBackend = backend.getActiveBackendName()
                }
            },
            formatSuccessName = { "$displayName ($currentBackend)" },
            formatFailureMessage = { root -> formatLitertErrorMessage(modelPath, root) },
        ) {
            backend.closeGguf()
            backend.runLitertPrompt(modelPath, prompt, 768, disableThinking)
        }
    }

    private fun runLitertColdInit(modelPath: String, modelKey: String, isLarge: Boolean): LlmPromptOutcome? {
        logger("[TaskeroLLM] Cold init start model=$modelKey format=litertlm")
        emitStatus(LlmStatusEvent("initializing", PREPARING_MESSAGE, modelKey, "litertlm"))
        val result = runner.runLocked(
            timeoutMs = initTimeoutMs,
            onTimeoutAbort = { backend.abortPendingInit() },
            onErrorUnderLock = { err ->
                gpuInitFailed = backend.didGpuInitFail() || err is LitertGpuInitException
                gpuInitError = backend.getGpuInitError() ?: (err as? LitertGpuInitException)?.gpuErrorText ?: gpuInitError
                if (err is Error || err is LitertGpuInitException) tryCloseLitertSafe()
            },
        ) { cancelled ->
            backend.closeGguf()
            val initRes = backend.initLitertEngine(modelPath)
            if (cancelled.get() || Thread.currentThread().isInterrupted) {
                backend.closeLitert()
                throw InterruptedException("Cold init timed out during Engine.initialize")
            }
            initRes
        }
        return when (result) {
            is TimedResult.Success -> {
                val resolvedErr = result.value.gpuInitError ?: backend.getGpuInitError() ?: gpuInitError
                gpuInitFailed = result.value.gpuInitFailed
                gpuInitError = resolvedErr
                lastInitMs = result.elapsedMs
                if (result.value.gpuInitFailed && isLarge) {
                    tryCloseLitertSafe()
                    currentBackend = "none"
                    val msg = formatGpuFailFastMessage(resolvedErr)
                    lastError = msg
                    logger("[TaskeroLLM] Fail-fast after GPU init failure model=$modelKey gpuInitError=$resolvedErr")
                    emitStatus(LlmStatusEvent("error", msg, modelKey, "litertlm", "none", result.elapsedMs))
                    return LlmPromptOutcome(available = false, error = msg)
                }
                currentBackend = result.value.backend
                lastError = null
                logger("[TaskeroLLM] Cold init ok model=$modelKey backend=${result.value.backend} initMs=${result.elapsedMs} gpuInitFailed=${result.value.gpuInitFailed}")
                emitStatus(LlmStatusEvent("ready", null, modelKey, "litertlm", result.value.backend, result.elapsedMs))
                null
            }
            is TimedResult.TimedOut -> {
                val msg = "Lokal AI klargøring tidsgrænse (${initTimeoutMs / 1000}s) overskredet — brugte hurtig dansk hybrid-motor"
                recordInitFailure(modelKey, "litertlm", msg, result.elapsedMs)
                LlmPromptOutcome(available = false, error = msg)
            }
            is TimedResult.Failed -> {
                val gpuErr = result.root as? LitertGpuInitException
                if (gpuErr != null) {
                    gpuInitFailed = true
                    gpuInitError = gpuErr.gpuErrorText
                    currentBackend = "none"
                }
                val msg = formatLitertErrorMessage(modelPath, result.root)
                recordInitFailure(modelKey, "litertlm", msg, result.elapsedMs)
                LlmPromptOutcome(available = false, error = msg)
            }
        }
    }

    private fun runGguf(
        modelPath: String,
        displayName: String,
        prompt: String,
        disableThinking: Boolean,
    ): LlmPromptOutcome {
        val modelKey = File(modelPath).name
        if (!backend.isGgufCached(modelPath)) {
            val initErr = runGgufColdInit(modelPath, modelKey)
            if (initErr != null) return initErr
        }
        return runTimedInference(
            modelKey = modelKey,
            format = "gguf",
            onFatalError = { tryCloseGgufSafe() },
            onSuccess = { currentBackend = "CPU" },
            formatSuccessName = { "$displayName (GGUF CPU)" },
            formatFailureMessage = { root -> root.message ?: root.javaClass.simpleName.ifBlank { "GGUF-fejl" } },
        ) {
            backend.closeLitert()
            backend.runGgufPrompt(modelPath, prompt, 280, disableThinking)
        }
    }

    private fun runGgufColdInit(modelPath: String, modelKey: String): LlmPromptOutcome? {
        logger("[TaskeroLLM] Cold load start model=$modelKey format=gguf")
        emitStatus(LlmStatusEvent("initializing", PREPARING_MESSAGE, modelKey, "gguf"))
        val result = runner.runLocked(
            timeoutMs = initTimeoutMs,
            onErrorUnderLock = { err -> if (err is Error) tryCloseGgufSafe() },
        ) {
            backend.closeLitert()
            backend.initGgufEngine(modelPath)
        }
        return when (result) {
            is TimedResult.Success -> {
                currentBackend = "CPU"
                lastInitMs = result.elapsedMs
                lastError = null
                logger("[TaskeroLLM] Cold load ok model=$modelKey format=gguf backend=CPU initMs=${result.elapsedMs}")
                emitStatus(LlmStatusEvent("ready", null, modelKey, "gguf", "CPU", result.elapsedMs))
                null
            }
            is TimedResult.TimedOut -> {
                val msg = "Lokal AI klargøring tidsgrænse (${initTimeoutMs / 1000}s) overskredet — brugte hurtig dansk hybrid-motor"
                recordInitFailure(modelKey, "gguf", msg, result.elapsedMs)
                LlmPromptOutcome(available = false, error = msg)
            }
            is TimedResult.Failed -> {
                val msg = result.root.message ?: result.root.javaClass.simpleName.ifBlank { "GGUF-fejl" }
                recordInitFailure(modelKey, "gguf", msg, result.elapsedMs)
                LlmPromptOutcome(available = false, error = msg)
            }
        }
    }

    private fun runTimedInference(
        modelKey: String,
        format: String,
        onTimeoutAbort: () -> Unit = {},
        onFatalError: () -> Unit = {},
        onSuccess: () -> Unit = {},
        onFailed: (Throwable, String, Long) -> Unit = { _, _, _ -> },
        formatSuccessName: () -> String,
        formatFailureMessage: (Throwable) -> String,
        work: () -> String,
    ): LlmPromptOutcome {
        val result = runner.runLocked(
            timeoutMs = promptTimeoutMs,
            onTimeoutAbort = onTimeoutAbort,
            onErrorUnderLock = { err -> if (err is Error || err is LitertGpuInitException) onFatalError() },
        ) { work() }
        return when (result) {
            is TimedResult.Success -> {
                onSuccess()
                lastError = null
                logger("[TaskeroLLM] Inference ok model=$modelKey format=$format backend=$currentBackend inferMs=${result.elapsedMs}")
                LlmPromptOutcome(available = true, output = result.value, modelName = formatSuccessName())
            }
            is TimedResult.TimedOut -> {
                val msg = "Lokal AI tidsgrænse (${promptTimeoutMs / 1000}s) overskredet — brugte hurtig dansk hybrid-motor"
                lastError = msg
                logger("[TaskeroLLM] Inference timeout model=$modelKey format=$format backend=$currentBackend inferMs=${result.elapsedMs}")
                LlmPromptOutcome(available = false, error = msg)
            }
            is TimedResult.Failed -> {
                val msg = formatFailureMessage(result.root)
                onFailed(result.root, msg, result.elapsedMs)
                lastError = msg
                logger("[TaskeroLLM] Inference failed model=$modelKey format=$format backend=$currentBackend error=$msg")
                LlmPromptOutcome(available = false, error = msg)
            }
        }
    }

    fun closeAll(wait: Boolean, resetTelemetry: Boolean = false) {
        if (resetTelemetry) {
            backend.resetGpuFallback()
            currentBackend = "none"
            gpuInitFailed = false
            gpuInitError = null
            lastLitertPath = null
            lastInitMs = null
            lastError = null
        }
        runner.closeUnderLock(wait) {
            tryCloseLitertSafe()
            tryCloseGgufSafe()
            if (resetTelemetry) backend.resetGpuFallback()
        }
    }

    fun buildDeviceLlmInfo(
        manufacturer: String,
        model: String,
        sdkInt: Int,
        totalMemMb: Int?,
        availMemMb: Int?,
        lowMemory: Boolean?,
        activeModelPath: String?,
    ): DeviceLlmRuntimeInfoPayload = createDeviceLlmInfoPayload(
        manufacturer = manufacturer,
        model = model,
        sdkInt = sdkInt,
        totalMemMb = totalMemMb,
        availMemMb = availMemMb,
        lowMemory = lowMemory,
        activeModelPath = activeModelPath,
        currentBackend = currentBackend,
        gpuInitFailed = gpuInitFailed,
        gpuInitError = gpuInitError,
        lastInitMs = lastInitMs,
        lastError = lastError,
    )

    fun shutdown() = runner.shutdown()

    private fun recordInitFailure(modelKey: String, format: String, msg: String, elapsedMs: Long) {
        if (format == "litertlm") {
            gpuInitFailed = gpuInitFailed || backend.didGpuInitFail()
            gpuInitError = backend.getGpuInitError() ?: gpuInitError
        }
        lastInitMs = elapsedMs
        lastError = msg
        logger("[TaskeroLLM] Init failed model=$modelKey format=$format gpuInitFailed=$gpuInitFailed gpuInitError=$gpuInitError ms=$elapsedMs error=$msg")
        emitStatus(LlmStatusEvent("error", msg, modelKey, format, currentBackend, elapsedMs))
    }

    private fun tryCloseLitertSafe() {
        try { backend.closeLitert() } catch (_: Throwable) {}
    }

    private fun tryCloseGgufSafe() {
        try { backend.closeGguf() } catch (_: Throwable) {}
    }

    private fun emitStatus(event: LlmStatusEvent) {
        try { onStatusEvent(event) } catch (_: Throwable) {}
    }
}
