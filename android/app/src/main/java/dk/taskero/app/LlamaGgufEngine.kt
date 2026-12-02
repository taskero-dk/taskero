package dk.taskero.app

class LlamaGgufEngine {
    private val lock = Any()

    companion object {
        @Volatile
        private var libLoadAttempted = false

        @Volatile
        private var libLoaded = false

        @Volatile
        private var libLoadError: String? = null

        private fun ensureLibLoaded(): Boolean {
            if (libLoadAttempted) return libLoaded
            synchronized(this) {
                if (libLoadAttempted) return libLoaded
                libLoadAttempted = true
                try {
                    System.loadLibrary("taskero_llama")
                    libLoaded = true
                } catch (err: Throwable) {
                    libLoaded = false
                    libLoadError = err.message ?: "libtaskero_llama ikke indlæst"
                }
                return libLoaded
            }
        }
    }

    fun isAvailable(): Boolean = ensureLibLoaded()

    fun getLoadError(): String? {
        ensureLibLoaded()
        return libLoadError
    }

    fun loadModel(modelPath: String) {
        if (!ensureLibLoaded()) {
            throw IllegalStateException(libLoadError ?: "GGUF-motor er ikke tilgængelig på denne enhed")
        }
        synchronized(lock) {
            try {
                nativeLoadModel(modelPath)
            } catch (_: UnsatisfiedLinkError) {
                // Safe no-op if paired with a legacy prebuilt library lacking nativeLoadModel
            }
        }
    }

    fun runPrompt(
        modelPath: String,
        prompt: String,
        maxTokens: Int = 768,
        disableThinking: Boolean = true
    ): String {
        if (!ensureLibLoaded()) {
            throw IllegalStateException(libLoadError ?: "GGUF-motor er ikke tilgængelig på denne enhed")
        }
        synchronized(lock) {
            return nativeRunPrompt(modelPath, prompt, maxTokens, disableThinking)
        }
    }

    fun close() {
        if (!libLoaded) return
        synchronized(lock) {
            try {
                nativeUnload()
            } catch (_: Throwable) {
            }
        }
    }

    private external fun nativeLoadModel(modelPath: String)

    private external fun nativeRunPrompt(
        modelPath: String,
        prompt: String,
        maxTokens: Int,
        disableThinking: Boolean
    ): String

    private external fun nativeUnload()
}
