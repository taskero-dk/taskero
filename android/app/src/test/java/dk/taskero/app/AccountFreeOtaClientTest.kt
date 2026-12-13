package dk.taskero.app

import org.json.JSONObject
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

class AccountFreeOtaClientTest {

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

    private fun signMetaJson(
        zipBytes: ByteArray,
        keyPair: KeyPair,
        bundleVersion: Int,
        bundleLabel: String = "0.3.21-beta.1",
        minNative: Int = 61,
    ): String {
        val sha = WebBundleSignatureVerifier.sha256Hex(zipBytes)
        val payload = WebBundleSignatureVerifier.buildCanonicalPayload(
            bundleVersion = bundleVersion,
            minNativeVersionCode = minNative,
            maxNativeVersionCode = null,
            sizeBytes = zipBytes.size.toLong(),
            sha256Hex = sha,
        )
        val sig = Signature.getInstance("SHA256withECDSA").apply {
            initSign(keyPair.private)
            update(payload)
        }.sign()
        return JSONObject()
            .put("available", true)
            .put("bundleVersion", bundleVersion)
            .put("bundleLabel", bundleLabel)
            .put("minNativeVersionCode", minNative)
            .put("sizeBytes", zipBytes.size.toLong())
            .put("sha256", sha)
            .put("signature", Base64.getEncoder().encodeToString(sig))
            .put("downloadPath", "/api/auth/web-bundle")
            .toString()
    }

    @Test
    fun `OtaSelfUpdater checks beta-meta and opens direct beta apk without stored token`() {
        val fetched = mutableListOf<Pair<String, String?>>()
        val openedUrls = mutableListOf<String>()
        val updater = OtaSelfUpdater(
            installedVersionCodeProvider = { 61 },
            installedVersionNameProvider = { "0.3.21-beta" },
            tokenProvider = { null },
            otaEnabled = true,
            openBrowserUrl = { url -> openedUrls.add(url); true },
            httpFetcher = { url, token ->
                fetched.add(url to token)
                OtaSelfUpdater.HttpFetchResult(
                    code = 200,
                    body = JSONObject()
                        .put("versionCode", 62)
                        .put("versionName", "0.3.22-beta")
                        .put("sizeBytes", 116_000_000L)
                        .put("updatedAt", "2026-12-13T20:00:00.000Z")
                        .put("downloadUrl", "/beta/apk")
                        .toString(),
                )
            },
        )

        assertNull(OtaSelfUpdater.buildAuthorizationHeader(null))
        assertNull(OtaSelfUpdater.buildAuthorizationHeader("   "))
        assertEquals("Bearer legacy-tok", OtaSelfUpdater.buildAuthorizationHeader("legacy-tok"))

        val checkStatus = updater.checkForUpdate()
        assertEquals("available", checkStatus.getString("state"))
        assertEquals(62, checkStatus.getInt("availableVersionCode"))
        assertEquals("0.3.22-beta", checkStatus.getString("availableVersionName"))
        assertEquals("2026-12-13T20:00:00.000Z", checkStatus.getString("uploadedAt"))
        assertEquals(listOf("https://taskero.dk/api/beta-meta" to null), fetched)

        val openStatus = updater.startDownloadAndInstall()
        assertEquals("browser_opened", openStatus.getString("state"))
        assertEquals(listOf("https://taskero.dk/beta/apk"), openedUrls)
        // Must never require an extra /api/auth/apk-ticket roundtrip
        assertEquals(1, fetched.size)
    }

    @Test
    fun `OtaSelfUpdater forwards optional Bearer token when present and rejects untrusted download URLs`() {
        val fetchedTokens = mutableListOf<String?>()
        val updater = OtaSelfUpdater(
            installedVersionCodeProvider = { 61 },
            installedVersionNameProvider = { "0.3.21-beta" },
            tokenProvider = { "  legacy-token  " },
            otaEnabled = true,
            openBrowserUrl = { true },
            httpFetcher = { _, token ->
                fetchedTokens.add(token)
                OtaSelfUpdater.HttpFetchResult(
                    code = 200,
                    body = JSONObject()
                        .put("versionCode", 62)
                        .put("versionName", "0.3.22-beta")
                        .put("sizeBytes", 116_000_000L)
                        .put("downloadUrl", "https://evil.example/taskero.apk")
                        .toString(),
                )
            },
        )

        val status = updater.checkForUpdate()
        assertEquals(listOf("legacy-token"), fetchedTokens)
        assertEquals("error", status.getString("state"))
        assertTrue(status.getString("error").contains("Ikke-godkendt"))
    }

    @Test
    fun `OtaSelfUpdater completely blocks network and browser actions on Play flavor even when token is null`() {
        var fetchCalls = 0
        var browserCalls = 0
        val updater = OtaSelfUpdater(
            installedVersionCodeProvider = { 61 },
            installedVersionNameProvider = { "0.3.21" },
            tokenProvider = { null },
            otaEnabled = false,
            openBrowserUrl = { browserCalls += 1; true },
            httpFetcher = { _, _ ->
                fetchCalls += 1
                OtaSelfUpdater.HttpFetchResult(200, "{}")
            },
        )

        assertFalse(updater.isOtaEnabled())
        assertEquals("idle", updater.checkForUpdate().getString("state"))
        assertEquals("idle", updater.startDownloadAndInstall().getString("state"))
        assertFalse(updater.getStatusJson().getBoolean("otaEnabled"))
        assertEquals(0, fetchCalls)
        assertEquals(0, browserCalls)
    }

    @Test
    fun `WebBundleOtaManager checks, downloads, verifies signature, and stages with null token`() {
        val tmpDir = Files.createTempDirectory("web-ota-free-").toFile()
        try {
            val kp = generateTestKeyPair()
            val pubKeyB64 = Base64.getEncoder().encodeToString(kp.public.encoded)
            val zipBytes = buildZip(
                mapOf(
                    "index.html" to "<h1>v6101</h1>",
                    "bg-sync.html" to "<h1>bg6101</h1>",
                )
            )
            val metaCalls = mutableListOf<Pair<String, String?>>()
            val dlCalls = mutableListOf<Pair<String, String?>>()

            val mgr = WebBundleOtaManager(
                rootDir = File(tmpDir, "web-ota"),
                installedVersionCodeProvider = { 61 },
                installedVersionNameProvider = { "0.3.21-beta" },
                tokenProvider = { null },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64,
                fetchMetaJson = { url, token, _ ->
                    metaCalls.add(url to token)
                    signMetaJson(zipBytes, kp, bundleVersion = 6101, minNative = 61)
                },
                downloadZip = { url, token, _, outFile, _, _ ->
                    dlCalls.add(url to token)
                    outFile.writeBytes(zipBytes)
                },
            )

            assertNull(WebBundleStorage.buildAuthorizationHeader(null))
            assertNull(WebBundleStorage.buildAuthorizationHeader(" "))
            assertEquals("Bearer tok", WebBundleStorage.buildAuthorizationHeader("tok"))

            val st = mgr.checkAndStageUpdate()
            assertEquals("ready_to_reload", st.getString("state"))
            assertEquals(6101, st.getInt("pendingBundleVersion"))
            assertEquals(listOf("https://taskero.dk/api/auth/web-bundle-meta" to null), metaCalls)
            assertEquals(listOf("https://taskero.dk/api/auth/web-bundle" to null), dlCalls)

            val activeDir = mgr.resolveActiveBundleDir()
            assertNotNull(activeDir)
            assertEquals("<h1>v6101</h1>", File(activeDir!!, "index.html").readText())
            assertTrue(mgr.confirmBoot())
            assertEquals(6101, mgr.getStatusJson().getInt("activeBundleVersion"))
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun `WebBundleOtaManager forwards legacy token when present and stays hard-disabled on Play flavor`() {
        val tmpDir = Files.createTempDirectory("web-ota-play-null-").toFile()
        try {
            val kp = generateTestKeyPair()
            val pubKeyB64 = Base64.getEncoder().encodeToString(kp.public.encoded)
            val zipBytes = buildZip(mapOf("index.html" to "<h1>ok</h1>", "bg-sync.html" to "<h1>bg</h1>"))

            // Play flavor (otaEnabled = false) makes zero network calls even with null token
            var playFetchCalls = 0
            val playMgr = WebBundleOtaManager(
                rootDir = File(tmpDir, "play-ota"),
                installedVersionCodeProvider = { 61 },
                installedVersionNameProvider = { "0.3.21" },
                tokenProvider = { null },
                otaEnabled = false,
                publicKeySpkiBase64 = pubKeyB64,
                fetchMetaJson = { _, _, _ -> playFetchCalls += 1; "{}" },
                downloadZip = { _, _, _, _, _, _ -> playFetchCalls += 1 },
            )
            val playRes = playMgr.checkAndStageUpdate()
            assertFalse(playRes.getBoolean("otaEnabled"))
            assertEquals("idle", playRes.getString("state"))
            assertEquals(0, playFetchCalls)

            // Beta flavor forwards optional Bearer token when stored
            val seenTokens = mutableListOf<String?>()
            val betaMgr = WebBundleOtaManager(
                rootDir = File(tmpDir, "beta-ota"),
                installedVersionCodeProvider = { 61 },
                installedVersionNameProvider = { "0.3.21-beta" },
                tokenProvider = { "legacy-bearer" },
                otaEnabled = true,
                publicKeySpkiBase64 = pubKeyB64,
                fetchMetaJson = { _, token, _ ->
                    seenTokens.add(token)
                    signMetaJson(zipBytes, kp, bundleVersion = 6102, minNative = 61)
                },
                downloadZip = { _, token, _, outFile, _, _ ->
                    seenTokens.add(token)
                    outFile.writeBytes(zipBytes)
                },
            )
            val betaRes = betaMgr.checkAndStageUpdate()
            assertEquals("ready_to_reload", betaRes.getString("state"))
            assertEquals(listOf("legacy-bearer", "legacy-bearer"), seenTokens)
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
