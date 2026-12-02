package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LlmLifecycleAndTelemetryTest {
    private class FakeBackend : LocalLlmEngineBackend {
        val events = mutableListOf<String>()
        var litertCachedPath: String? = null
        var ggufCachedPath: String? = null
        var gpuFailed = false
        var gpuError: String? = null
        var modelSizeBytes: Long? = null
        var initDelayMs = 0L
        var ggufInitDelayMs = 0L
        var litertPromptDelayMs = 0L
        var ggufPromptDelayMs = 0L
        var initResult = LitertInitResult("GPU", false)
        var backendNameState: String = "GPU"
        var initError: Throwable? = null
        var ggufInitError: Throwable? = null
        var litertPromptError: Throwable? = null
        var ggufPromptError: Throwable? = null
        var abortPromptCalls = 0
        var abortInitCalls = 0

        override fun isLitertCached(modelPath: String): Boolean = litertCachedPath == modelPath
        override fun isGgufCached(modelPath: String): Boolean = ggufCachedPath == modelPath
        override fun getActiveBackendName(): String = backendNameState
        override fun didGpuInitFail(): Boolean = gpuFailed
        override fun getGpuInitError(): String? = gpuError
        override fun getModelFileSizeBytes(modelPath: String): Long? = modelSizeBytes

        override fun resetGpuFallback() {
            events.add("resetGpuFallback")
            gpuFailed = false
            gpuError = null
        }

        override fun initLitertEngine(modelPath: String): LitertInitResult {
            events.add("initLitertEngine:$modelPath")
            if (initDelayMs > 0L) Thread.sleep(initDelayMs)
            initError?.let {
                if (it is LitertGpuInitException) {
                    gpuFailed = true
                    gpuError = it.gpuErrorText
                    backendNameState = "none"
                }
                throw it
            }
            gpuFailed = initResult.gpuInitFailed
            gpuError = initResult.gpuInitError
            backendNameState = initResult.backend
            litertCachedPath = modelPath
            return initResult
        }

        override fun initGgufEngine(modelPath: String) {
            events.add("initGgufEngine:$modelPath")
            if (ggufInitDelayMs > 0L) Thread.sleep(ggufInitDelayMs)
            ggufInitError?.let { throw it }
            ggufCachedPath = modelPath
        }

        override fun runLitertPrompt(
            modelPath: String,
            prompt: String,
            maxOutputTokens: Int,
            disableThinking: Boolean,
        ): String {
            events.add("runLitertPrompt:$modelPath")
            if (litertPromptDelayMs > 0L) Thread.sleep(litertPromptDelayMs)
            litertPromptError?.let { throw it }
            return """{"items":[]}"""
        }

        override fun runGgufPrompt(
            modelPath: String,
            prompt: String,
            maxTokens: Int,
            disableThinking: Boolean,
        ): String {
            events.add("runGgufPrompt:$modelPath")
            if (ggufPromptDelayMs > 0L) Thread.sleep(ggufPromptDelayMs)
            ggufPromptError?.let { throw it }
            ggufCachedPath = modelPath
            return """{"items":[]}"""
        }

        override fun closeLitert() {
            events.add("closeLitert")
            litertCachedPath = null
            backendNameState = "none"
        }

        override fun closeGguf() {
            events.add("closeGguf")
            ggufCachedPath = null
        }

        override fun abortPendingPrompt() {
            abortPromptCalls += 1
            events.add("abortPendingPrompt")
        }

        override fun abortPendingInit() {
            abortInitCalls += 1
            events.add("abortPendingInit")
        }
    }

    @Test
    fun `closes GGUF before initializing LiteRT-LM and vice versa for RAM mutual exclusion`() {
        val backend = FakeBackend()
        val ctrl = LlmRuntimeController(backend = backend)
        try {
            val ggufRes = ctrl.runPrompt("/models/mimir.gguf", "Mimir", "prompt", true)
            assertTrue(ggufRes.available)
            assertEquals("Mimir (GGUF CPU)", ggufRes.modelName)

            val litertRes = ctrl.runPrompt("/models/gemma-4.litertlm", "Gemma 4", "prompt", true)
            assertTrue(litertRes.available)
            assertEquals("Gemma 4 (GPU)", litertRes.modelName)

            val closeGgufIdx = backend.events.indexOf("closeGguf")
            val initLitertIdx = backend.events.indexOf("initLitertEngine:/models/gemma-4.litertlm")
            assertTrue("Expected closeGguf before initLitertEngine", closeGgufIdx in 0 until initLitertIdx)

            ctrl.closeAll(wait = true, resetTelemetry = true)
            assertTrue(backend.events.contains("closeLitert"))
            assertEquals("none", ctrl.getBackendName())
            assertFalse(ctrl.isGpuInitFailed())
            assertNull(ctrl.getLastInitMs())
            assertNull(ctrl.getLastError())
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `separates cold Engine initialize 110s budget from 50s prompt timeout and emits preparing status`() {
        assertEquals(110_000L, LlmRuntimeController.DEFAULT_INIT_TIMEOUT_MS)
        assertEquals(50_000L, LlmRuntimeController.DEFAULT_PROMPT_TIMEOUT_MS)

        val backend = FakeBackend().apply {
            initDelayMs = 110L
            litertPromptDelayMs = 35L
            initResult = LitertInitResult("GPU", false)
        }
        val statuses = mutableListOf<LlmStatusEvent>()
        val logs = mutableListOf<String>()
        val ctrl = LlmRuntimeController(
            backend = backend,
            initTimeoutMs = 220L,
            promptTimeoutMs = 70L,
            onStatusEvent = { statuses.add(it) },
            logger = { logs.add(it) },
        )
        try {
            // Cold init takes 110ms (> 70ms prompt timeout), then prompt takes 35ms (< 70ms): must succeed.
            val first = ctrl.runPrompt("/models/gemma.litertlm", "Gemma 4", "p1", true)
            assertTrue("Expected cold init + prompt to succeed across separate budgets: ${first.error}", first.available)
            assertFalse(ctrl.isBusy())
            assertEquals("initializing", statuses.first().phase)
            assertEquals(LlmRuntimeController.PREPARING_MESSAGE, statuses.first().message)
            assertEquals("ready", statuses[1].phase)
            assertEquals("GPU", statuses[1].backend)
            assertTrue(logs.any { it.contains("backend=GPU") && it.contains("initMs=") })
            assertTrue(logs.any { it.contains("inferMs=") })

            // Warm call must skip cold init completely.
            statuses.clear()
            val second = ctrl.runPrompt("/models/gemma.litertlm", "Gemma 4", "p2", true)
            assertTrue(second.available)
            assertTrue(statuses.isEmpty())
            assertEquals(1, backend.events.count { it.startsWith("initLitertEngine:") })
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `recovers cleanly from cold init timeout and prompt timeout and never leaves llmBusy stuck`() {
        val backend = FakeBackend().apply { initDelayMs = 250L }
        val ctrl = LlmRuntimeController(backend = backend, initTimeoutMs = 50L, promptTimeoutMs = 50L)
        try {
            val initTimedOut = ctrl.runPrompt("/models/gemma.litertlm", "Gemma", "p1", true)
            assertFalse(initTimedOut.available)
            assertTrue(initTimedOut.error?.contains("klargøring tidsgrænse") == true)
            assertTrue(backend.abortInitCalls >= 1)
            assertFalse("llmBusy must reset after init timeout", ctrl.isBusy())

            // Subsequent run works cleanly (no 0.0s "Lokal AI arbejder stadig" lockup)
            backend.initDelayMs = 0L
            backend.litertPromptDelayMs = 250L
            val promptTimedOut = ctrl.runPrompt("/models/gemma.litertlm", "Gemma", "p2", true)
            assertFalse(promptTimedOut.available)
            assertTrue(promptTimedOut.error?.contains("tidsgrænse") == true)
            assertFalse(promptTimedOut.error?.contains("arbejder stadig") == true)
            assertTrue(backend.abortPromptCalls >= 1)
            assertFalse("llmBusy must reset after prompt timeout", ctrl.isBusy())

            backend.litertPromptDelayMs = 0L
            val recovered = ctrl.runPrompt("/models/gemma.litertlm", "Gemma", "p3", true)
            assertTrue(recovered.available)
            assertFalse(ctrl.isBusy())
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `catches OutOfMemoryError and JNI Error Throwables in GGUF and LiteRT-LM and resets llmBusy`() {
        val backend = FakeBackend()
        val ctrl = LlmRuntimeController(backend = backend)
        try {
            backend.ggufPromptError = OutOfMemoryError("GGUF OOM")
            val ggufOom = ctrl.runPrompt("/models/mimir.gguf", "Mimir", "p", true)
            assertFalse(ggufOom.available)
            assertEquals("GGUF OOM", ggufOom.error)
            assertFalse(ctrl.isBusy())
            assertTrue(backend.events.contains("closeGguf"))

            backend.ggufPromptError = null
            backend.gpuFailed = true
            backend.initError = UnsatisfiedLinkError("litert jni missing")
            val litertLinkErr = ctrl.runPrompt("/models/gemma.litertlm", "Gemma", "p", true)
            assertFalse(litertLinkErr.available)
            assertEquals("litert jni missing", litertLinkErr.error)
            assertTrue(ctrl.isGpuInitFailed())
            assertFalse(ctrl.isBusy())

            backend.initError = null
            backend.initResult = LitertInitResult("CPU", true)
            backend.litertPromptError = OutOfMemoryError("KV cache OOM")
            val litertPromptOom = ctrl.runPrompt("/models/gemma.litertlm", "Gemma", "p", true)
            assertFalse(litertPromptOom.available)
            assertEquals("KV cache OOM", litertPromptOom.error)
            assertFalse(ctrl.isBusy())
            assertEquals("none", ctrl.getBackendName())
            assertTrue(backend.events.contains("closeLitert"))
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `serializes DeviceLlmRuntimeInfo JSON accurately across CPU fallback, GGUF, and none`() {
        val backend = FakeBackend().apply {
            initResult = LitertInitResult("CPU", true, "OpenCL: Adreno/Tensor init failed")
        }
        val ctrl = LlmRuntimeController(backend = backend)
        try {
            val emptyJson = ctrl.buildDeviceLlmInfo(
                manufacturer = "Google",
                model = "Pixel 8",
                sdkInt = 35,
                totalMemMb = 8192,
                availMemMb = 4100,
                lowMemory = false,
                activeModelPath = null,
            ).toJsonString()
            assertTrue(emptyJson.contains("\"modelFormat\":\"none\""))
            assertTrue(emptyJson.contains("\"backend\":\"none\""))
            assertTrue(emptyJson.contains("\"activeModelKey\":null"))
            assertTrue(emptyJson.contains("\"gpuInitError\":null"))

            ctrl.runPrompt("/data/user/0/dk.taskero.app/files/gemma-4-E2B-it.litertlm", "Gemma 4 E2B", "p", true)
            backend.litertPromptError = RuntimeException("Fejl \"i\" linje\nny")
            ctrl.runPrompt("/data/user/0/dk.taskero.app/files/gemma-4-E2B-it.litertlm", "Gemma 4 E2B", "p", true)

            val json = ctrl.buildDeviceLlmInfo(
                manufacturer = "Samsung",
                model = "SM-S928B",
                sdkInt = 35,
                totalMemMb = 12288,
                availMemMb = 5120,
                lowMemory = false,
                activeModelPath = "/data/user/0/dk.taskero.app/files/gemma-4-E2B-it.litertlm",
            ).toJsonString()

            assertTrue(json.contains("\"manufacturer\":\"Samsung\""))
            assertTrue(json.contains("\"model\":\"SM-S928B\""))
            assertTrue(json.contains("\"sdkInt\":35"))
            assertTrue(json.contains("\"totalMemMb\":12288"))
            assertTrue(json.contains("\"availMemMb\":5120"))
            assertTrue(json.contains("\"lowMemory\":false"))
            assertTrue(json.contains("\"activeModelKey\":\"gemma-4-E2B-it.litertlm\""))
            assertTrue(json.contains("\"modelFormat\":\"litertlm\""))
            assertTrue(json.contains("\"backend\":\"CPU\""))
            assertTrue(json.contains("\"gpuInitFailed\":true"))
            assertTrue(json.contains("\"gpuInitError\":\"OpenCL: Adreno/Tensor init failed\""))
            assertNotNull(ctrl.getLastInitMs())
            assertTrue(json.contains("\"lastError\":\"Fejl \\\"i\\\" linje\\nny\""))
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `captures gpuInitError truncated to 240 chars and fails fast on E4B or large litertlm without CPU stall`() {
        val longErr = IllegalStateException("OpenCL driver fail: " + "x".repeat(300))
        val formatted = formatGpuInitError(longErr)
        assertTrue(formatted.startsWith("IllegalStateException: OpenCL driver fail:"))
        assertEquals(MAX_GPU_ERROR_CHARS, formatted.length)
        assertTrue(isLargeLitertModel("/models/gemma-4-E4B-it.litertlm"))
        assertTrue(isLargeLitertModel("/models/custom.litertlm", 3_000_000_000L))
        assertFalse(isLargeLitertModel("/models/gemma-4-E2B-it.litertlm", 2_588_147_712L))
        assertFalse(isLargeLitertModel("/models/dfm-mimir.gguf", 4_000_000_000L))

        val backend = FakeBackend().apply {
            initError = LitertGpuInitException("UnsatisfiedLinkError: libOpenCL_pixel.so failed", UnsatisfiedLinkError("missing"))
        }
        val ctrl = LlmRuntimeController(backend = backend)
        try {
            val first = ctrl.runPrompt("/models/gemma-4-E4B-it.litertlm", "Gemma 4 E4B", "p1", true)
            assertFalse(first.available)
            assertEquals("GPU-init fejlede (UnsatisfiedLinkError: libOpenCL_pixel.so failed) — bruger Dansk Hybrid-motor", first.error)
            assertTrue(ctrl.isGpuInitFailed())
            assertEquals("UnsatisfiedLinkError: libOpenCL_pixel.so failed", ctrl.getGpuInitError())
            assertEquals("none", ctrl.getBackendName())
            assertFalse(ctrl.isBusy())
            assertEquals(0, backend.events.count { it.startsWith("runLitertPrompt:") })

            val t0 = System.nanoTime()
            val second = ctrl.runPrompt("/models/gemma-4-E4B-it.litertlm", "Gemma 4 E4B", "p2", true)
            val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
            assertFalse(second.available)
            assertTrue("Expected fast-fail < 50ms, got ${elapsedMs}ms", elapsedMs < 50L)
            assertEquals(first.error, second.error)
            assertEquals(1, backend.events.count { it.startsWith("initLitertEngine:") })
            assertEquals(0, backend.events.count { it.startsWith("runLitertPrompt:") })
            assertFalse(ctrl.isBusy())
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `separates GGUF cold model load lastInitMs from first prompt inference duration`() {
        var fakeNow = 1_000L
        val backend = FakeBackend().apply {
            ggufInitDelayMs = 80L
            ggufPromptDelayMs = 35L
        }
        val wrappedBackend = object : LocalLlmEngineBackend by backend {
            override fun initGgufEngine(modelPath: String) {
                backend.events.add("initGgufEngine:$modelPath")
                fakeNow += 110L
                backend.ggufCachedPath = modelPath
            }
            override fun runGgufPrompt(
                modelPath: String,
                prompt: String,
                maxTokens: Int,
                disableThinking: Boolean,
            ): String {
                backend.events.add("runGgufPrompt:$modelPath")
                fakeNow += 45L
                return """{"items":[]}"""
            }
        }
        val statuses = mutableListOf<LlmStatusEvent>()
        val logs = mutableListOf<String>()
        val ctrl = LlmRuntimeController(
            backend = wrappedBackend,
            initTimeoutMs = 250L,
            promptTimeoutMs = 80L,
            clockMs = { fakeNow },
            onStatusEvent = { statuses.add(it) },
            logger = { logs.add(it) },
        )
        try {
            val first = ctrl.runPrompt("/models/dfm-mimir.gguf", "Mimir", "p1", true)
            assertTrue("Expected GGUF cold load + prompt to succeed: ${first.error}", first.available)
            assertEquals(110L, ctrl.getLastInitMs())
            assertEquals("initializing", statuses.first().phase)
            assertEquals("ready", statuses[1].phase)
            assertEquals(110L, statuses[1].initMs)
            assertTrue(logs.any { it.contains("Cold load ok") && it.contains("initMs=110") })
            assertTrue(logs.any { it.contains("Inference ok") && it.contains("format=gguf") && it.contains("inferMs=45") })

            val second = ctrl.runPrompt("/models/dfm-mimir.gguf", "Mimir", "p2", true)
            assertTrue(second.available)
            assertEquals(1, backend.events.count { it.startsWith("initGgufEngine:") })
            assertEquals(2, backend.events.count { it.startsWith("runGgufPrompt:") })
            assertEquals(110L, ctrl.getLastInitMs())
        } finally {
            ctrl.shutdown()
        }
    }
}
