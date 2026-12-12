package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class WebBundleOtaManagerTest {

    private fun generateTestKeyPair(): KeyPair {
        val gen = KeyPairGenerator.getInstance("EC")
        gen.initialize(ECGenParameterSpec("secp256r1"))
        return gen.generateKeyPair()
    }

    private fun buildZip(files: Map<String, String>): ByteArray {
        val baos = ByteArrayOutputStream()
        ZipOutputStream(baos).use { zos ->
            for ((name, content) in files) {
                zos.putNextEntry(ZipEntry(name))
                zos.write(content.toByteArray(Charsets.UTF_8))
                zos.closeEntry()
            }
        }
        return baos.toByteArray()
    }

    private fun signBundle(
        zipBytes: ByteArray,
        keyPair: KeyPair,
        bundleVersion: Int,
        bundleLabel: String = "0.3.19-beta.1",
        minNative: Int = 59,
        maxNative: Int? = null,
    ): WebBundleSignatureVerifier.BundleDescriptor {
        val sha = WebBundleSignatureVerifier.sha256Hex(zipBytes)
        val payload = WebBundleSignatureVerifier.buildCanonicalPayload(
            bundleVersion = bundleVersion,
            minNativeVersionCode = minNative,
            maxNativeVersionCode = maxNative,
            sizeBytes = zipBytes.size.toLong(),
            sha256Hex = sha,
        )
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(keyPair.private)
        signer.update(payload)
        val sigB64 = Base64.getEncoder().encodeToString(signer.sign())
        return WebBundleSignatureVerifier.BundleDescriptor(
            bundleVersion = bundleVersion,
            bundleLabel = bundleLabel,
            minNativeVersionCode = minNative,
            maxNativeVersionCode = maxNative,
            sizeBytes = zipBytes.size.toLong(),
            sha256Hex = sha,
            signatureBase64 = sigB64,
        )
    }

    private fun pubKeyB64(keyPair: KeyPair): String =
        Base64.getEncoder().encodeToString(keyPair.public.encoded)

    @Test
    fun `pinned default public key parses cleanly as EC SPKI`() {
        val kp = generateTestKeyPair()
        val sample = "hello-taskero".toByteArray(Charsets.UTF_8)
        val sig = Signature.getInstance("SHA256withECDSA").apply {
            initSign(kp.private)
            update(sample)
        }.sign()
        // Signature from a different key must return false (not throw), proving pinned SPKI parses cleanly
        assertFalse(
            WebBundleSignatureVerifier.verifySignature(
                sample,
                Base64.getEncoder().encodeToString(sig),
                WebBundleSignatureVerifier.DEFAULT_PUBLIC_KEY_SPKI_BASE64,
            )
        )
    }

    @Test
    fun `play flavor hard-disables disk bundle resolution and staging`() {
        val tmpDir = Files.createTempDirectory("web-ota-play-").toFile()
        try {
            val kp = generateTestKeyPair()
            val zipBytes = buildZip(mapOf("index.html" to "<h1>v2</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val zipFile = File(tmpDir, "bundle.zip").apply { writeBytes(zipBytes) }
            val desc = signBundle(zipBytes, kp, bundleVersion = 5901)

            val mgr = WebBundleOtaManager(
                rootDir = File(tmpDir, "web-ota"),
                installedVersionCodeProvider = { 59 },
                installedVersionNameProvider = { "0.3.19" },
                tokenProvider = { "tok" },
                otaEnabled = false,
                publicKeySpkiBase64 = pubKeyB64(kp),
            )

            val res = mgr.stageVerifiedZipFile(zipFile, desc)
            assertFalse(res.getBoolean("otaEnabled"))
            assertEquals("idle", res.getString("state"))
            assertNull(mgr.resolveActiveBundleDir())
            assertFalse(mgr.confirmBoot())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `valid signed zip stages atomically, resolves, confirms boot, and prunes old bundles`() {
        val tmpDir = Files.createTempDirectory("web-ota-ok-").toFile()
        try {
            val kp = generateTestKeyPair()
            val root = File(tmpDir, "web-ota")
            val events = mutableListOf<String>()
            val mgr = WebBundleOtaManager(
                rootDir = root,
                installedVersionCodeProvider = { 59 },
                installedVersionNameProvider = { "0.3.19-beta" },
                tokenProvider = { "tok" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64(kp),
                emitEvent = { events.add(it.optString("state")) },
            )

            val zip1 = buildZip(
                mapOf(
                    "index.html" to "<h1>v5901</h1>",
                    "bg-sync.html" to "<h1>bg5901</h1>",
                    "assets/main.js" to "console.log(5901);",
                )
            )
            val f1 = File(tmpDir, "b1.zip").apply { writeBytes(zip1) }
            val status1 = mgr.stageVerifiedZipFile(f1, signBundle(zip1, kp, 5901, "0.3.19-beta.1"))
            assertEquals("ready_to_reload", status1.getString("state"))
            assertEquals(5901, status1.getInt("pendingBundleVersion"))
            assertTrue(events.contains("ready_to_reload"))

            val activeDir = mgr.resolveActiveBundleDir()
            assertNotNull(activeDir)
            assertEquals("<h1>v5901</h1>", File(activeDir!!, "index.html").readText())
            assertNotNull(WebBundleAssetLoader.resolveOverlayFile(activeDir, "www/assets/main.js"))
            assertNull(WebBundleAssetLoader.resolveOverlayFile(activeDir, "www/../state.json"))
            assertNull(WebBundleAssetLoader.resolveOverlayFile(activeDir, "models/skole-gate.onnx"))

            assertTrue(mgr.confirmBoot())
            val afterConfirm = mgr.getStatusJson()
            assertEquals(5901, afterConfirm.getInt("activeBundleVersion"))
            assertEquals(0, afterConfirm.getInt("pendingBundleVersion"))

            // Stage a second bundle and confirm it prunes 5901 after confirmation
            val zip2 = buildZip(mapOf("index.html" to "<h1>v5902</h1>", "bg-sync.html" to "<h1>bg5902</h1>"))
            val f2 = File(tmpDir, "b2.zip").apply { writeBytes(zip2) }
            mgr.stageVerifiedZipFile(f2, signBundle(zip2, kp, 5902, "0.3.19-beta.2"))
            val active2 = mgr.resolveActiveBundleDir()
            assertEquals("<h1>v5902</h1>", File(active2!!, "index.html").readText())
            assertTrue(mgr.confirmBoot())
            assertFalse(File(root, "bundles/5901").exists())
            assertTrue(File(root, "bundles/5902").exists())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `rejects tampered zip bytes and wrong signing key before extraction`() {
        val tmpDir = Files.createTempDirectory("web-ota-tamper-").toFile()
        try {
            val kp = generateTestKeyPair()
            val attackerKp = generateTestKeyPair()
            val root = File(tmpDir, "web-ota")
            val mgr = WebBundleOtaManager(
                rootDir = root,
                installedVersionCodeProvider = { 59 },
                installedVersionNameProvider = { "0.3.19-beta" },
                tokenProvider = { "tok" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64(kp),
            )

            val zipBytes = buildZip(mapOf("index.html" to "<h1>ok</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val desc = signBundle(zipBytes, kp, 5901)

            // 1. Tamper 1 byte in zip
            val tampered = zipBytes.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 0xFF).toByte() }
            val fTampered = File(tmpDir, "tampered.zip").apply { writeBytes(tampered) }
            val resTamper = mgr.stageVerifiedZipFile(fTampered, desc)
            assertEquals("error", resTamper.getString("state"))
            assertNull(mgr.resolveActiveBundleDir())

            // 2. Signed with attacker's key
            val fAttacker = File(tmpDir, "attacker.zip").apply { writeBytes(zipBytes) }
            val resAttacker = mgr.stageVerifiedZipFile(fAttacker, signBundle(zipBytes, attackerKp, 5901))
            assertEquals("error", resAttacker.getString("state"))
            assertNull(mgr.resolveActiveBundleDir())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `blocks zip-slip traversal even when signed`() {
        val tmpDir = Files.createTempDirectory("web-ota-zipslip-").toFile()
        try {
            val kp = generateTestKeyPair()
            val root = File(tmpDir, "web-ota")
            val mgr = WebBundleOtaManager(
                rootDir = root,
                installedVersionCodeProvider = { 59 },
                installedVersionNameProvider = { "0.3.19-beta" },
                tokenProvider = { "tok" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64(kp),
            )
            val evilZip = buildZip(
                mapOf(
                    "index.html" to "<h1>ok</h1>",
                    "bg-sync.html" to "<h1>bg</h1>",
                    "../../pwned.txt" to "evil",
                )
            )
            val fEvil = File(tmpDir, "evil.zip").apply { writeBytes(evilZip) }
            val res = mgr.stageVerifiedZipFile(fEvil, signBundle(evilZip, kp, 5901))
            assertEquals("error", res.getString("state"))
            assertFalse(File(tmpDir, "pwned.txt").exists())
            assertNull(mgr.resolveActiveBundleDir())
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `rolls back automatically after unconfirmed boot attempts and blacklists bad bundle`() {
        val tmpDir = Files.createTempDirectory("web-ota-rollback-").toFile()
        try {
            val kp = generateTestKeyPair()
            val root = File(tmpDir, "web-ota")
            val mgr = WebBundleOtaManager(
                rootDir = root,
                installedVersionCodeProvider = { 59 },
                installedVersionNameProvider = { "0.3.19-beta" },
                tokenProvider = { "tok" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64(kp),
            )

            // Confirm good bundle 5901
            val goodZip = buildZip(mapOf("index.html" to "<h1>good</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val fGood = File(tmpDir, "good.zip").apply { writeBytes(goodZip) }
            mgr.stageVerifiedZipFile(fGood, signBundle(goodZip, kp, 5901, "0.3.19-beta.1"))
            assertEquals("<h1>good</h1>", File(mgr.resolveActiveBundleDir()!!, "index.html").readText())
            assertTrue(mgr.confirmBoot())

            // Stage broken bundle 5902 that never calls confirmBoot()
            val badZip = buildZip(mapOf("index.html" to "<h1>crash</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val fBad = File(tmpDir, "bad.zip").apply { writeBytes(badZip) }
            mgr.stageVerifiedZipFile(fBad, signBundle(badZip, kp, 5902, "0.3.19-beta.2"))

            // Attempt 1 & 2 try 5902
            assertEquals("<h1>crash</h1>", File(mgr.resolveActiveBundleDir()!!, "index.html").readText())
            assertEquals("<h1>crash</h1>", File(mgr.resolveActiveBundleDir()!!, "index.html").readText())

            // Attempt 3 rolls back to confirmed 5901 and deletes + blacklists 5902
            val rolledBack = mgr.resolveActiveBundleDir()
            assertNotNull(rolledBack)
            assertEquals("<h1>good</h1>", File(rolledBack!!, "index.html").readText())
            assertFalse(File(root, "bundles/5902").exists())

            // Re-staging blacklisted 5902 is ignored
            val retryStatus = mgr.stageVerifiedZipFile(fBad, signBundle(badZip, kp, 5902, "0.3.19-beta.2"))
            assertEquals("up_to_date", retryStatus.getString("state"))
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `native APK upgrade invalidates older web bundles and enforces minNativeVersionCode`() {
        val tmpDir = Files.createTempDirectory("web-ota-upgrade-").toFile()
        try {
            val kp = generateTestKeyPair()
            val root = File(tmpDir, "web-ota")
            var installedVc = 59
            val mgr = WebBundleOtaManager(
                rootDir = root,
                installedVersionCodeProvider = { installedVc },
                installedVersionNameProvider = { "0.3.$installedVc" },
                tokenProvider = { "tok" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64(kp),
            )

            // Bundle requiring native vc 60 is rejected on vc 59
            val futureZip = buildZip(mapOf("index.html" to "<h1>vc60</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val fFuture = File(tmpDir, "future.zip").apply { writeBytes(futureZip) }
            val rejected = mgr.stageVerifiedZipFile(fFuture, signBundle(futureZip, kp, 6001, minNative = 60))
            assertEquals("error", rejected.getString("state"))

            // Valid bundle on vc 59 works
            val zip59 = buildZip(mapOf("index.html" to "<h1>vc59</h1>", "bg-sync.html" to "<h1>bg</h1>"))
            val f59 = File(tmpDir, "b59.zip").apply { writeBytes(zip59) }
            mgr.stageVerifiedZipFile(f59, signBundle(zip59, kp, 5901, minNative = 59))
            assertNotNull(mgr.resolveActiveBundleDir())
            assertTrue(mgr.confirmBoot())

            // Native APK upgrades to vc 60 -> stale 5901 bundle is purged and falls back to APK assets
            installedVc = 60
            assertNull(mgr.resolveActiveBundleDir())
            assertFalse(File(root, "bundles/5901").exists())
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
