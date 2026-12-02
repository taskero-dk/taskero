package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest

class GemmaMultiModelStorageTest {
    @Rule
    @JvmField
    val tempDir = TemporaryFolder()

    private fun createSparseFile(name: String, lengthBytes: Long): File {
        val file = File(tempDir.root, name)
        RandomAccessFile(file, "rw").use { it.setLength(lengthBytes) }
        return file
    }

    private fun sha256OfBytes(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    @Test
    fun `keeps multiple downloaded models on finalize and deletes only part artifacts`() {
        val e4b = createSparseFile("gemma-4-E4B-it.litertlm", 3_659_530_240L)
        val e2b = createSparseFile("gemma-4-E2B-it.litertlm", 2_588_147_712L)
        val part1 = createSparseFile("gemma-4-E2B-it.litertlm.part", 1024L)
        val part2 = createSparseFile("other.litertlm.import.part", 2048L)
        val tinyCorrupt = createSparseFile("broken.litertlm", 4096L)

        GemmaModelStorageHelper.deletePartArtifacts(tempDir.root)

        assertTrue(e4b.exists())
        assertTrue(e2b.exists())
        assertFalse(part1.exists())
        assertFalse(part2.exists())
        assertTrue(tinyCorrupt.exists())

        val installed = GemmaModelStorageHelper.listInstalledModelFiles(tempDir.root).map { it.name }
        assertEquals(listOf("gemma-4-E2B-it.litertlm", "gemma-4-E4B-it.litertlm"), installed)
    }

    @Test
    fun `auto-scans valid models deterministically when stored path is blank or missing`() {
        val emptyDir = tempDir.newFolder("empty")
        assertNull(GemmaModelStorageHelper.findBestInstalledModel(emptyDir))

        createSparseFile("small-junk.litertlm", 5_000_000L)
        assertNull(GemmaModelStorageHelper.findBestInstalledModel(tempDir.root))

        createSparseFile("gemma-4-E4B-it.litertlm", 3_659_530_240L)
        createSparseFile("gemma-4-E2B-it.litertlm", 2_588_147_712L)
        createSparseFile("dfm-mimir-v1.8-q4_k_m.gguf", 1_167_417_952L)

        val picked = GemmaModelStorageHelper.findBestInstalledModel(tempDir.root)
        assertEquals("dfm-mimir-v1.8-q4_k_m.gguf", picked?.name)

        val e2bMeta = GemmaModelStorageHelper.inferModelMetadata("gemma-4-E2B-it.litertlm")
        assertEquals("gemma-4-e2b-it", e2bMeta.id)
        assertEquals("Gemma 4 E2B (LiteRT-LM)", e2bMeta.label)
        assertNotNull(e2bMeta.expectedSha256)
        val e4bMeta = GemmaModelStorageHelper.inferModelMetadata("gemma-4-E4B-it.litertlm")
        assertEquals("gemma-4-e4b-it", e4bMeta.id)
        assertNotNull(e4bMeta.expectedSha256)
        val mimirMeta = GemmaModelStorageHelper.inferModelMetadata("dfm-mimir-v1.8-q4_k_m.gguf")
        assertNotNull(mimirMeta.expectedSha256)
        val customMeta = GemmaModelStorageHelper.inferModelMetadata("qwen3-4b.litertlm")
        assertEquals("custom:qwen3-4b.litertlm", customMeta.id)
        assertNull(customMeta.expectedSha256)
    }

    @Test
    fun `detects complete existing files for instant 0-byte switching and deletes only active model`() {
        val e2b = createSparseFile("gemma-4-E2B-it.litertlm", 2_588_147_712L)
        val e4b = createSparseFile("gemma-4-E4B-it.litertlm", 3_659_530_240L)
        val custom = createSparseFile("custom-60mb.litertlm", 60_000_000L)
        val smallCustom = createSparseFile("custom-20mb.litertlm", 20_000_000L)
        val stalePart = createSparseFile("dfm-mimir.gguf.part", 4096L)

        assertTrue(GemmaModelStorageHelper.isModelFileComplete(e2b, 2_588_147_712L))
        assertTrue(GemmaModelStorageHelper.isModelFileComplete(custom, 0L))
        assertFalse(GemmaModelStorageHelper.isModelFileComplete(smallCustom, 0L))

        GemmaModelStorageHelper.deleteActiveModelAndParts(tempDir.root, e4b.absolutePath)

        assertFalse(e4b.exists())
        assertFalse(stalePart.exists())
        assertTrue(e2b.exists())
        assertTrue(custom.exists())

        val remaining = GemmaModelStorageHelper.listInstalledModelFiles(tempDir.root).map { it.name }
        assertEquals(
            listOf("custom-20mb.litertlm", "custom-60mb.litertlm", "gemma-4-E2B-it.litertlm"),
            remaining,
        )
    }

    @Test
    fun `rejects wildcard r2 dev URLs and enforces strict HTTPS model allowlist`() {
        assertFalse(GemmaModelStorageHelper.isAllowedModelUrl("https://pub-1234.r2.dev/gemma.litertlm"))
        assertFalse(GemmaModelStorageHelper.isAllowedModelUrl("https://evil.r2.dev/model.gguf"))
        assertFalse(GemmaModelStorageHelper.isAllowedModelUrl("http://huggingface.co/model.litertlm"))
        assertFalse(GemmaModelStorageHelper.isAllowedModelUrl("https://huggingface.co@evil.dk/model.litertlm"))
        assertFalse(GemmaModelStorageHelper.isAllowedModelUrl("https://evil.example/model.litertlm"))

        assertTrue(GemmaModelStorageHelper.isAllowedModelUrl("https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm"))
        assertTrue(GemmaModelStorageHelper.isAllowedModelUrl("https://hf.co/danish-foundation-models/DFM-Mimir-v1.8-GGUF/resolve/main/dfm-mimir-v1.8-q4_k_m.gguf"))
        assertTrue(GemmaModelStorageHelper.isAllowedModelUrl("https://cdn-lfs.hf.co/model.litertlm"))
        assertTrue(GemmaModelStorageHelper.isAllowedModelUrl("https://taskero.dk/models/model.litertlm"))
        assertTrue(GemmaModelStorageHelper.isAllowedModelUrl("https://models.taskero.dk/model.litertlm"))
    }

    @Test
    fun `rejects 95-percent truncated files, verifies exact size and SHA-256, and deletes failed part`() {
        val payload = "taskero-verified-gguf-payload-v1".repeat(40).toByteArray(Charsets.UTF_8)
        val expectedSha = sha256OfBytes(payload)
        val exactLen = payload.size.toLong()

        val truncatedPart = File(tempDir.root, "model.litertlm.part")
        truncatedPart.writeBytes(payload.copyOfRange(0, (exactLen * 95 / 100).toInt()))
        assertFalse(GemmaModelStorageHelper.isModelFileComplete(truncatedPart, exactLen))
        assertFalse(GemmaModelStorageHelper.isModelFileComplete(truncatedPart, exactLen, expectedSha))

        // 95%-truncated known model is also excluded by listInstalledModelFiles
        createSparseFile("gemma-4-E2B-it.litertlm", 2_588_147_712L * 95L / 100L)
        assertTrue(GemmaModelStorageHelper.listInstalledModelFiles(tempDir.root).isEmpty())

        // Promoting a 95%-truncated .part fails and deletes .part
        val dest = File(tempDir.root, "verified.litertlm")
        var truncatedErr: String? = null
        try {
            GemmaModelStorageHelper.verifyAndPromotePartFile(truncatedPart, dest, exactLen, expectedSha)
        } catch (e: RuntimeException) {
            truncatedErr = e.message
        }
        assertNotNull(truncatedErr)
        assertFalse("Truncated .part must be deleted on verification failure", truncatedPart.exists())
        assertFalse(dest.exists())

        // Wrong SHA-256 even with exact size fails and deletes .part
        val wrongShaPart = File(tempDir.root, "wrong-sha.litertlm.part")
        wrongShaPart.writeBytes(payload)
        var shaErr: String? = null
        try {
            GemmaModelStorageHelper.verifyAndPromotePartFile(wrongShaPart, dest, exactLen, "0".repeat(64))
        } catch (e: RuntimeException) {
            shaErr = e.message
        }
        assertNotNull(shaErr)
        assertFalse("Wrong-hash .part must be deleted on verification failure", wrongShaPart.exists())
        assertFalse(dest.exists())

        // Exact size + matching SHA-256 (ignoring case) succeeds and promotes .part -> dest
        val validPart = File(tempDir.root, "valid.litertlm.part")
        validPart.writeBytes(payload)
        assertEquals(expectedSha, GemmaModelStorageHelper.computeFileSha256Hex(validPart))
        assertTrue(GemmaModelStorageHelper.isModelFileComplete(validPart, exactLen, expectedSha.uppercase()))

        GemmaModelStorageHelper.verifyAndPromotePartFile(validPart, dest, exactLen, expectedSha.uppercase())
        assertFalse(validPart.exists())
        assertTrue(dest.isFile)
        assertEquals(exactLen, dest.length())
    }
}
