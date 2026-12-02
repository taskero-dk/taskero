package dk.taskero.app

import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

internal data class KnownModelMeta(
    val id: String,
    val label: String,
    val downloadUrl: String?,
    val expectedBytes: Long,
    val disableThinking: Boolean = true,
    val expectedSha256: String? = null,
)

/**
 * Pure file-system, HTTPS allowlist, and SHA-256 verification helpers for
 * multi-model retention, deterministic recovery scanning, and `.part` cleanup.
 */
internal object GemmaModelStorageHelper {
    const val MIN_VALID_MODEL_BYTES = 10_000_000L
    const val UNKNOWN_COMPLETE_MODEL_BYTES = 50_000_000L
    private const val HASH_BUFFER_BYTES = 64 * 1024

    private val KNOWN_MODELS = mapOf(
        "gemma-4-e2b-it.litertlm" to KnownModelMeta(
            id = "gemma-4-e2b-it",
            label = "Gemma 4 E2B (LiteRT-LM)",
            downloadUrl = "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm?download=true",
            expectedBytes = 2_588_147_712L,
            disableThinking = true,
            expectedSha256 = "181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c",
        ),
        "gemma-4-e4b-it.litertlm" to KnownModelMeta(
            id = "gemma-4-e4b-it",
            label = "Gemma 4 E4B (LiteRT-LM)",
            downloadUrl = "https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm?download=true",
            expectedBytes = 3_659_530_240L,
            disableThinking = true,
            expectedSha256 = "0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0",
        ),
        "dfm-mimir-v1.8-q4_k_m.gguf" to KnownModelMeta(
            id = "dfm-mimir-v1.8-q4",
            label = "DFM Mimir v1.8 (Dansk · GGUF)",
            downloadUrl = "https://huggingface.co/danish-foundation-models/DFM-Mimir-v1.8-GGUF/resolve/main/dfm-mimir-v1.8-q4_k_m.gguf?download=true",
            expectedBytes = 1_167_417_952L,
            disableThinking = true,
            expectedSha256 = "4260bbf62372581866adbc6b97550344c8b6c97e32298dad6ec13b499793163f",
        ),
    )

    fun isAllowedModelUrl(rawUrl: String): Boolean = try {
        val u = URL(rawUrl)
        val h = u.host.lowercase(Locale.ROOT)
        u.protocol.equals("https", ignoreCase = true) &&
            u.userInfo.isNullOrEmpty() && (
                h == "huggingface.co" || h == "hf.co" || h.endsWith(".hf.co") ||
                    h == "taskero.dk" || h.endsWith(".taskero.dk")
                )
    } catch (_: Exception) {
        false
    }

    fun sanitizeModelFileName(raw: String, fallbackName: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^A-Za-z0-9._-]"), "-").trimStart('.')
        if (base.isBlank()) return fallbackName
        val lower = base.lowercase(Locale.ROOT)
        return if (lower.endsWith(".litertlm") || lower.endsWith(".task") || lower.endsWith(".gguf")) {
            base
        } else {
            "$base.litertlm"
        }
    }

    fun openHttpsFollowRedirects(rawUrl: String, rangeOffset: Long): HttpURLConnection {
        var current = rawUrl
        for (hop in 0..5) {
            val parsed = URL(current)
            if (!parsed.protocol.equals("https", ignoreCase = true)) {
                throw SecurityException("Kun HTTPS tilladt ved model-download")
            }
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"; instanceFollowRedirects = false; connectTimeout = 20_000; readTimeout = 30_000
                if (rangeOffset > 0L) setRequestProperty("Range", "bytes=$rangeOffset-")
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location"); conn.disconnect()
                if (loc.isNullOrBlank()) throw RuntimeException("Tom redirect fra server")
                current = URL(parsed, loc).toString(); continue
            }
            return conn
        }
        throw RuntimeException("For mange redirects under model-download")
    }

    fun parseTotalFromContentRange(header: String?): Long? {
        val slash = header?.lastIndexOf('/') ?: -1
        return if (slash >= 0 && slash + 1 < (header?.length ?: 0)) header!!.substring(slash + 1).trim().toLongOrNull() else null
    }

    fun isCompletedModelFileName(name: String): Boolean {
        val lower = name.lowercase(Locale.ROOT)
        if (lower.endsWith(".part")) return false
        return lower.endsWith(".litertlm") || lower.endsWith(".task") || lower.endsWith(".gguf")
    }

    fun inferModelMetadata(fileName: String): KnownModelMeta =
        KNOWN_MODELS[fileName.lowercase(Locale.ROOT)] ?: KnownModelMeta(
            id = "custom:$fileName",
            label = fileName,
            downloadUrl = null,
            expectedBytes = 0L,
            disableThinking = true,
            expectedSha256 = null,
        )

    fun knownExpectedBytes(fileName: String): Long? =
        KNOWN_MODELS[fileName.lowercase(Locale.ROOT)]?.expectedBytes

    fun knownExpectedSha256(fileName: String): String? =
        KNOWN_MODELS[fileName.lowercase(Locale.ROOT)]?.expectedSha256

    fun computeFileSha256Hex(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(HASH_BUFFER_BYTES)
        FileInputStream(file).use { input ->
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                if (n > 0) digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    fun listInstalledModelFiles(
        filesDir: File,
        minBytes: Long = MIN_VALID_MODEL_BYTES,
    ): List<File> =
        (filesDir.listFiles() ?: emptyArray())
            .filter { f ->
                if (!f.isFile || !isCompletedModelFileName(f.name)) return@filter false
                val knownBytes = knownExpectedBytes(f.name)
                if (knownBytes != null) f.length() == knownBytes else f.length() > minBytes
            }
            .sortedBy { it.name.lowercase(Locale.ROOT) }

    fun findBestInstalledModel(
        filesDir: File,
        minBytes: Long = MIN_VALID_MODEL_BYTES,
    ): File? = listInstalledModelFiles(filesDir, minBytes).firstOrNull()

    fun isModelFileComplete(
        file: File,
        expectedBytes: Long,
        expectedSha256: String? = null,
    ): Boolean {
        if (!file.isFile) return false
        val len = file.length()
        val sizeOk = if (expectedBytes > 0L) {
            len == expectedBytes
        } else {
            len > UNKNOWN_COMPLETE_MODEL_BYTES
        }
        if (!sizeOk) return false
        val cleanSha = expectedSha256?.trim()?.takeIf { it.isNotEmpty() } ?: return true
        return computeFileSha256Hex(file).equals(cleanSha, ignoreCase = true)
    }

    fun verifyModelPartFile(
        partFile: File,
        expectedBytes: Long,
        expectedSha256: String? = null,
    ): String? {
        if (!partFile.isFile || partFile.length() <= 0L) {
            partFile.delete()
            return "Model-filen mangler eller er tom"
        }
        val actualLen = partFile.length()
        if (expectedBytes > 0L && actualLen != expectedBytes) {
            partFile.delete()
            return "Model-filens størrelse stemmer ikke ($actualLen / $expectedBytes bytes)"
        }
        val cleanSha = expectedSha256?.trim()?.takeIf { it.isNotEmpty() }
        if (cleanSha != null) {
            val actualSha = computeFileSha256Hex(partFile)
            if (!actualSha.equals(cleanSha, ignoreCase = true)) {
                partFile.delete()
                return "Model-filens SHA-256 kontrolsum fejlede — download slettet"
            }
        }
        return null
    }

    fun verifyAndPromotePartFile(
        partFile: File,
        destFile: File,
        expectedBytes: Long,
        expectedSha256: String? = null,
    ) {
        val err = verifyModelPartFile(partFile, expectedBytes, expectedSha256)
        if (err != null) throw RuntimeException(err)
        if (destFile.exists()) destFile.delete()
        if (!partFile.renameTo(destFile)) {
            throw RuntimeException("Kunne ikke gemme model-fil i app-lager")
        }
    }

    fun deletePartArtifacts(filesDir: File) {
        filesDir.listFiles()?.forEach { f ->
            if (f.isFile && f.name.lowercase(Locale.ROOT).endsWith(".part")) {
                f.delete()
            }
        }
    }

    fun deleteActiveModelAndParts(filesDir: File, activeModelPath: String?) {
        val dirCanon = filesDir.canonicalPath
        activeModelPath?.takeIf { it.isNotBlank() }?.let { path ->
            val target = File(path)
            if (target.isFile && target.parentFile?.canonicalPath == dirCanon) {
                target.delete()
            }
        }
        deletePartArtifacts(filesDir)
    }
}
