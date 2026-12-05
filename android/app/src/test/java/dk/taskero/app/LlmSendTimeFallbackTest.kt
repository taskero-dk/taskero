package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LlmSendTimeFallbackTest {
    private class SendFallbackBackend(
        private val simulateLargeModel: Boolean = false,
    ) : LocalLlmEngineBackend {
        val events = mutableListOf<String>()
        var cachedPath: String? = null
        var activeBackend = "GPU"
        var gpuFailed = false
        var gpuError: String? = null
        var failSendOnGpuWithOpenCl = true
        var lastMaxOutputTokens = -1

        override fun isLitertCached(modelPath: String): Boolean = cachedPath == modelPath
        override fun isGgufCached(modelPath: String): Boolean = false
        override fun getActiveBackendName(): String = activeBackend
        override fun didGpuInitFail(): Boolean = gpuFailed
        override fun getGpuInitError(): String? = gpuError

        override fun resetGpuFallback() {
            gpuFailed = false
            gpuError = null
            activeBackend = "GPU"
        }

        override fun initLitertEngine(modelPath: String): LitertInitResult {
            events.add("init:$modelPath")
            cachedPath = modelPath
            activeBackend = "GPU"
            return LitertInitResult("GPU", false)
        }

        override fun runLitertPrompt(
            modelPath: String,
            prompt: String,
            maxOutputTokens: Int,
            disableThinking: Boolean,
        ): String {
            lastMaxOutputTokens = maxOutputTokens
            return executeLitertPromptWithFallback(
            modelPath = modelPath,
            disableThinking = disableThinking,
            activeBackendName = { activeBackend },
            getEngine = {
                if (cachedPath == modelPath) activeBackend else {
                    cachedPath = modelPath
                    activeBackend = if (gpuFailed) "CPU" else "GPU"
                    activeBackend
                }
            },
            runWithEngine = { eng, withDisableThinking ->
                events.add("send:$eng:disableThinking=$withDisableThinking")
                if (eng == "GPU" && failSendOnGpuWithOpenCl) {
                    throw RuntimeException("Can not find OpenCL library on this device")
                }
                """{"items":[]}"""
            },
            onGpuFailure = { formatted ->
                gpuFailed = true
                gpuError = formatted
                closeLitert()
            },
            isLargeModel = { simulateLargeModel },
        )
        }

        override fun runGgufPrompt(
            modelPath: String,
            prompt: String,
            maxTokens: Int,
            disableThinking: Boolean,
        ): String = ""

        override fun closeLitert() {
            events.add("closeLitert")
            cachedPath = null
            activeBackend = "none"
        }

        override fun closeGguf() {}
    }

    @Test
    fun `detects OpenCL, Vulkan, clCreate, and GPU failures across exception cause chain`() {
        assertTrue(isGpuOrOpenClError(RuntimeException("Can not find OpenCL library on this device")))
        assertTrue(isGpuOrOpenClError(IllegalStateException("wrapper", UnsatisfiedLinkError("libOpenCL-pixel.so missing"))))
        assertTrue(isGpuOrOpenClError(RuntimeException("Vulkan device lost")))
        assertTrue(isGpuOrOpenClError(RuntimeException("clCreateContext failed (-6)")))
        assertTrue(isGpuOrOpenClError(RuntimeException("GPU delegate error")))
        assertFalse(isGpuOrOpenClError(RuntimeException("JSON parse timeout")))
        assertFalse(isGpuOrOpenClError(InterruptedException("cancelled")))
        assertFalse(isGpuOrOpenClError(null))
    }

    @Test
    fun `skips runCfg(false) retry on OpenCL or InterruptedException and falls back E2B to CPU cleanly`() {
        val backend = SendFallbackBackend(simulateLargeModel = false)
        val statuses = mutableListOf<LlmStatusEvent>()
        val ctrl = LlmRuntimeController(backend = backend, onStatusEvent = { statuses.add(it) })
        try {
            val res = ctrl.runPrompt("/models/gemma-4-E2B-it.litertlm", "Gemma 4 E2B (LiteRT-LM)", "p1", true)
            assertTrue("Expected E2B CPU fallback to succeed: ${res.error}", res.available)
            assertEquals(768, backend.lastMaxOutputTokens)
            assertEquals("Gemma 4 E2B (LiteRT-LM) (CPU)", res.modelName)
            assertEquals("CPU", ctrl.getBackendName())
            assertTrue(ctrl.isGpuInitFailed())
            assertTrue(ctrl.getGpuInitError()?.contains("Can not find OpenCL library") == true)
            assertFalse("Must NOT waste time retrying disableThinking=false on GPU", backend.events.contains("send:GPU:disableThinking=false"))
            assertTrue(backend.events.contains("send:CPU:disableThinking=true"))
            assertTrue(statuses.any { it.phase == "ready" && it.backend == "CPU" })

            // Subsequent run uses warm CPU engine without GPU retry
            backend.events.clear()
            val second = ctrl.runPrompt("/models/gemma-4-E2B-it.litertlm", "Gemma 4 E2B (LiteRT-LM)", "p2", true)
            assertTrue(second.available)
            assertEquals("Gemma 4 E2B (LiteRT-LM) (CPU)", second.modelName)
            assertEquals(listOf("send:CPU:disableThinking=true"), backend.events)
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `fails fast without CPU fallback when large E4B hits OpenCL error at send time`() {
        val backend = SendFallbackBackend(simulateLargeModel = true)
        val ctrl = LlmRuntimeController(backend = backend)
        try {
            val res = ctrl.runPrompt("/models/gemma-4-E4B-it.litertlm", "Gemma 4 E4B (LiteRT-LM)", "p1", true)
            assertFalse(res.available)
            assertTrue(res.error?.contains("GPU-init fejlede") == true)
            assertTrue(res.error?.contains("Can not find OpenCL library") == true)
            assertTrue(ctrl.isGpuInitFailed())
            assertEquals("none", ctrl.getBackendName())
            assertFalse(backend.events.contains("send:GPU:disableThinking=false"))
            assertFalse(backend.events.any { it.startsWith("send:CPU") })

            val info = ctrl.buildDeviceLlmInfo("Google", "Android Test Device", 36, 16384, 8000, false, "/models/gemma-4-E4B-it.litertlm")
            assertEquals("none", info.backend)
            assertTrue(info.gpuInitFailed)
            assertTrue(info.gpuInitError?.contains("Can not find OpenCL library") == true)
        } finally {
            ctrl.shutdown()
        }
    }

    @Test
    fun `never retries runCfg(false) on InterruptedException while still retrying non-GPU thinking errors`() {
        var sendCalls = 0
        try {
            executeLitertPromptWithFallback(
                modelPath = "/models/gemma-4-E2B-it.litertlm",
                disableThinking = true,
                activeBackendName = { "GPU" },
                getEngine = { "GPU" },
                runWithEngine = { _, _ ->
                    sendCalls += 1
                    throw InterruptedException("timed out")
                },
                onGpuFailure = {},
            )
            throw AssertionError("Expected InterruptedException")
        } catch (_: InterruptedException) {
            assertEquals(1, sendCalls)
        }

        val thinkingAttempts = mutableListOf<Boolean>()
        val ok = executeLitertPromptWithFallback(
            modelPath = "/models/gemma-4-E2B-it.litertlm",
            disableThinking = true,
            activeBackendName = { "GPU" },
            getEngine = { "GPU" },
            runWithEngine = { _, withDisableThinking ->
                thinkingAttempts.add(withDisableThinking)
                if (withDisableThinking) throw IllegalArgumentException("ThinkingConfig unsupported")
                "ok-output"
            },
            onGpuFailure = {},
        )
        assertEquals("ok-output", ok)
        assertEquals(listOf(true, false), thinkingAttempts)
    }

    @Test
    fun `orders ML Kit OCR text blocks top-to-bottom by 36px vertical bands then left-to-right`() {
        val ordered = PdfAndImageOcrHelper.orderOcrBlocks(
            listOf(
                Triple(320, 40, "Mange hilsner\nKasper"),
                Triple(48, 260, "d. 19. december"),
                Triple(38, 40, "Invitation til 6 års fødselsdag"),
                Triple(180, 50, "   "),
                Triple(190, 40, "Lærkevej 6"),
            ),
        )
        assertEquals(
            "Invitation til 6 års fødselsdag\nd. 19. december\nLærkevej 6\nMange hilsner\nKasper",
            ordered,
        )
    }

    @Test
    fun `orders two-column flyer blocks left-column-first and falls back on single-column text`() {
        val twoCol = PdfAndImageOcrHelper.orderOcrBlocksColumnAware(
            blocks = listOf(
                PdfAndImageOcrHelper.OcrBlock(top = 20, left = 100, right = 900, bottom = 90, text = "UGEBREV 2.A"),
                PdfAndImageOcrHelper.OcrBlock(top = 200, left = 40, right = 420, bottom = 240, text = "Mandag: Tur i skoven"),
                PdfAndImageOcrHelper.OcrBlock(top = 205, left = 540, right = 940, bottom = 245, text = "Torsdag: Juleklip"),
                PdfAndImageOcrHelper.OcrBlock(top = 310, left = 40, right = 420, bottom = 350, text = "Husk gummistøvler"),
                PdfAndImageOcrHelper.OcrBlock(top = 315, left = 540, right = 940, bottom = 355, text = "Medbring saks"),
                PdfAndImageOcrHelper.OcrBlock(top = 420, left = 40, right = 420, bottom = 460, text = "Madpakke med"),
                PdfAndImageOcrHelper.OcrBlock(top = 425, left = 540, right = 940, bottom = 465, text = "Kl. 14:00-16:00"),
                PdfAndImageOcrHelper.OcrBlock(top = 600, left = 100, right = 900, bottom = 650, text = "Mvh Lærerteamet"),
            ),
            imageWidth = 1000,
            imageHeight = 1400,
        )
        assertEquals(
            listOf(
                "UGEBREV 2.A",
                "Mandag: Tur i skoven",
                "Husk gummistøvler",
                "Madpakke med",
                "Torsdag: Juleklip",
                "Medbring saks",
                "Kl. 14:00-16:00",
                "Mvh Lærerteamet",
            ).joinToString("\n"),
            twoCol,
        )

        val singleCol = PdfAndImageOcrHelper.orderOcrBlocksColumnAware(
            blocks = listOf(
                PdfAndImageOcrHelper.OcrBlock(top = 300, left = 60, right = 820, bottom = 340, text = "Husk drikkedunk"),
                PdfAndImageOcrHelper.OcrBlock(top = 80, left = 60, right = 820, bottom = 120, text = "Kære forældre"),
            ),
            imageWidth = 1000,
            imageHeight = 1400,
        )
        assertEquals("Kære forældre\nHusk drikkedunk", singleCol)
    }
}
