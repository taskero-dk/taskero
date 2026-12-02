package dk.taskero.app

import android.content.Context
import android.os.Looper
import android.util.Log
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import org.json.JSONObject
import java.io.File

class OcrAndPdfBridge(
    private val context: Context,
    private val store: AulaSessionStore,
    private val httpBridge: AulaHttpBridge
) {
    private val ocrHelper = PdfAndImageOcrHelper(context, httpBridge)
    private val ggufEngine = LlamaGgufEngine()

    @Volatile private var cachedLlmPath: String? = null
    @Volatile private var cachedEngine: Engine? = null
    @Volatile private var cachedBackendName: String = "none"
    @Volatile private var gpuInitFailed: Boolean = false
    @Volatile private var lastGpuInitError: String? = null
    @Volatile private var lastTriedLitertPath: String? = null
    @Volatile private var cachedGgufPath: String? = null
    @Volatile private var activeConversation: Conversation? = null
    @Volatile private var eventSink: ((JSONObject) -> Unit)? = null

    private val engineBackend = object : LocalLlmEngineBackend {
        override fun isLitertCached(modelPath: String): Boolean =
            cachedEngine != null && cachedLlmPath == modelPath

        override fun isGgufCached(modelPath: String): Boolean =
            cachedGgufPath == modelPath

        override fun getActiveBackendName(): String =
            if (cachedEngine != null) cachedBackendName else "none"

        override fun didGpuInitFail(): Boolean = gpuInitFailed

        override fun getGpuInitError(): String? = lastGpuInitError

        override fun resetGpuFallback() {
            gpuInitFailed = false
            lastGpuInitError = null
            lastTriedLitertPath = null
        }

        override fun initLitertEngine(modelPath: String): LitertInitResult {
            // P0.1: Release resident GGUF memory before creating LiteRT-LM engine.
            ggufEngine.close()
            cachedGgufPath = null
            getOrCreateEngine(modelPath)
            return LitertInitResult(cachedBackendName, gpuInitFailed, lastGpuInitError)
        }

        override fun initGgufEngine(modelPath: String) {
            closeLitert()
            ggufEngine.loadModel(modelPath)
            cachedGgufPath = modelPath
        }

        override fun runLitertPrompt(
            modelPath: String,
            prompt: String,
            maxOutputTokens: Int,
            disableThinking: Boolean,
        ): String = executePromptLocked(modelPath, prompt, maxOutputTokens, disableThinking)

        override fun runGgufPrompt(
            modelPath: String,
            prompt: String,
            maxTokens: Int,
            disableThinking: Boolean,
        ): String {
            closeLitert()
            val out = ggufEngine.runPrompt(modelPath, prompt, maxTokens, disableThinking)
            cachedGgufPath = modelPath
            return out
        }

        override fun closeLitert() {
            try {
                cachedEngine?.close()
            } catch (_: Throwable) {
            }
            cachedEngine = null
            cachedLlmPath = null
            cachedBackendName = "none"
        }

        override fun closeGguf() {
            cachedGgufPath = null
            ggufEngine.close()
        }

        override fun abortPendingPrompt() {
            try {
                activeConversation?.cancelProcess()
            } catch (_: Throwable) {
            }
        }
    }

    private val llmController = LlmRuntimeController(
        backend = engineBackend,
        onStatusEvent = { event ->
            val payload = JSONObject().apply {
                put("type", "llm_runtime_status")
                put("phase", event.phase)
                put("message", event.message ?: JSONObject.NULL)
                put("modelKey", event.modelKey ?: JSONObject.NULL)
                put("modelFormat", event.modelFormat)
                if (event.backend != null) put("backend", event.backend)
                if (event.initMs != null) put("initMs", event.initMs)
            }
            eventSink?.invoke(payload)
        },
        logger = { msg -> Log.i("TaskeroLlm", msg) },
    )

    fun setEventSink(sink: ((JSONObject) -> Unit)?) {
        eventSink = sink
    }

    fun extractImageOrPdfText(args: JSONObject): JSONObject =
        ocrHelper.extractImageOrPdfText(args)

    fun closeLlm(resetTelemetry: Boolean = false) {
        llmController.closeAll(
            wait = Looper.myLooper() != Looper.getMainLooper(),
            resetTelemetry = resetTelemetry,
        )
    }

    fun runLocalGemmaPrompt(prompt: String): JSONObject {
        val modelPath = store.getModelPath()
        if (modelPath.isNullOrBlank() || !File(modelPath).isFile) {
            return JSONObject().put("available", false)
        }
        val displayName = store.getModelLabel()?.takeIf { it.isNotBlank() } ?: File(modelPath).name
        val outcome = llmController.runPrompt(
            modelPath = modelPath,
            displayName = displayName,
            prompt = prompt,
            disableThinking = store.isModelThinkingDisabled(),
        )
        return JSONObject().apply {
            put("available", outcome.available)
            if (outcome.output != null) put("output", outcome.output)
            if (outcome.modelName != null) put("modelName", outcome.modelName)
            if (outcome.error != null) put("error", outcome.error)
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
    ): DeviceLlmRuntimeInfoPayload = llmController.buildDeviceLlmInfo(
        manufacturer = manufacturer,
        model = model,
        sdkInt = sdkInt,
        totalMemMb = totalMemMb,
        availMemMb = availMemMb,
        lowMemory = lowMemory,
        activeModelPath = activeModelPath,
    )

    private fun executePromptLocked(
        modelPath: String,
        prompt: String,
        maxOutputTokens: Int,
        disableThinking: Boolean,
    ): String {
        ggufEngine.close()
        cachedGgufPath = null
        val sampler = SamplerConfig(topK = 40, topP = 0.95, temperature = 0.1)
        return executeLitertPromptWithFallback(
            modelPath = modelPath,
            disableThinking = disableThinking,
            activeBackendName = { cachedBackendName },
            getEngine = { getOrCreateEngine(modelPath) },
            runWithEngine = { targetEngine, withDisableThinking ->
                val cfg = ConversationConfig(
                    samplerConfig = sampler,
                    maxOutputToken = maxOutputTokens,
                    thinkingConfig = if (withDisableThinking) ThinkingConfig(enableThinking = false) else null
                )
                targetEngine.createConversation(cfg).use { conv ->
                    activeConversation = conv
                    try {
                        conv.sendMessage(prompt).toString()
                    } finally {
                        activeConversation = null
                    }
                }
            },
            onGpuFailure = { gpuErrText ->
                gpuInitFailed = true
                lastGpuInitError = gpuErrText
                Log.w("TaskeroLlm", "[TaskeroLLM] Send-time GPU/OpenCL error: $gpuErrText")
                engineBackend.closeLitert()
            },
        )
    }

    private fun getOrCreateEngine(path: String): Engine {
        val existing = cachedEngine
        if (existing != null && cachedLlmPath == path) return existing
        try {
            existing?.close()
        } catch (_: Throwable) {
        }
        cachedEngine = null
        cachedLlmPath = null
        if (lastTriedLitertPath != path) {
            gpuInitFailed = false
            lastGpuInitError = null
            lastTriedLitertPath = path
        }

        val cachePath = context.cacheDir.absolutePath
        var backendName = "GPU"
        var gpuErrMsg: String? = null
        var gpuEngine: Engine? = null
        val created = if (!gpuInitFailed) {
            try {
                val candidate = Engine(
                    EngineConfig(
                        modelPath = path,
                        backend = Backend.GPU(),
                        maxNumTokens = 2560,
                        cacheDir = cachePath
                    )
                )
                gpuEngine = candidate
                candidate.initialize()
                candidate
            } catch (gpuErr: Throwable) {
                gpuInitFailed = true
                val formattedErr = formatGpuInitError(gpuErr)
                lastGpuInitError = formattedErr
                gpuErrMsg = formattedErr
                Log.w("TaskeroLlm", "[TaskeroLLM] GPU init failed: $formattedErr")
                try {
                    gpuEngine?.close()
                } catch (_: Throwable) {
                }
                if (isLargeLitertModel(path)) {
                    throw LitertGpuInitException(formattedErr, gpuErr)
                }
                null
            }
        } else {
            val prevErr = lastGpuInitError ?: "tidligere GPU-init fejl"
            if (isLargeLitertModel(path)) {
                throw LitertGpuInitException(prevErr, IllegalStateException(prevErr))
            }
            gpuErrMsg = prevErr
            null
        } ?: run {
            if (Thread.currentThread().isInterrupted) {
                throw InterruptedException("LiteRT-LM init interrupted before CPU fallback")
            }
            backendName = "CPU"
            val cpuEngine = Engine(
                EngineConfig(
                    modelPath = path,
                    backend = Backend.CPU(),
                    maxNumTokens = 2560,
                    cacheDir = cachePath
                )
            )
            try {
                cpuEngine.initialize()
                if (Thread.currentThread().isInterrupted) {
                    throw InterruptedException("LiteRT-LM CPU init interrupted")
                }
            } catch (cpuErr: Throwable) {
                try {
                    cpuEngine.close()
                } catch (_: Throwable) {
                }
                if (cpuErr is InterruptedException) throw cpuErr
                throw RuntimeException(
                    "Kunne ikke starte LiteRT-LM (GPU: ${gpuErrMsg}; CPU: ${cpuErr.message})",
                    cpuErr
                )
            }
            cpuEngine
        }

        cachedEngine = created
        cachedLlmPath = path
        cachedBackendName = backendName
        return created
    }
}
