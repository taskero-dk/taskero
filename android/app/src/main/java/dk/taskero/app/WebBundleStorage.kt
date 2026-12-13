package dk.taskero.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.ZipInputStream

/**
 * Atomic disk persistence and hardened ZIP extraction for Android beta web bundles.
 */
internal object WebBundleStorage {
    const val MAX_UNCOMPRESSED_BYTES = 15L * 1024L * 1024L
    const val MAX_ZIP_ENTRIES = 200
    private const val STATE_FILE_NAME = "state.json"
    const val BUNDLES_DIR_NAME = "bundles"
    const val STAGING_DIR_NAME = "staging"

    data class PersistedState(
        val nativeVersionCode: Int = 0,
        val confirmedVersion: Int = 0,
        val confirmedLabel: String? = null,
        val pendingVersion: Int = 0,
        val pendingLabel: String? = null,
        val pendingSizeBytes: Long = 0L,
        val pendingNotes: String? = null,
        val pendingBootAttempts: Int = 0,
        val badVersions: List<Int> = emptyList(),
    )

    fun bundleDir(rootDir: File, version: Int): File =
        File(File(rootDir, BUNDLES_DIR_NAME), version.toString())

    fun stagingDir(rootDir: File): File = File(rootDir, STAGING_DIR_NAME).apply { mkdirs() }

    fun isBundleDirValid(dir: File): Boolean =
        dir.isDirectory && File(dir, "index.html").isFile && File(dir, "bg-sync.html").isFile

    fun purgeAllBundles(rootDir: File) {
        File(rootDir, BUNDLES_DIR_NAME).deleteRecursively()
        File(rootDir, STAGING_DIR_NAME).deleteRecursively()
    }

    fun pruneBundlesExcept(rootDir: File, keepA: Int, keepB: Int) {
        val dir = File(rootDir, BUNDLES_DIR_NAME)
        val keepNames = setOf(keepA, keepB).filter { it > 0 }.map { it.toString() }.toSet()
        dir.listFiles()?.forEach { child ->
            if (child.name !in keepNames) child.deleteRecursively()
        }
    }

    fun loadState(rootDir: File): PersistedState {
        val file = File(rootDir, STATE_FILE_NAME)
        if (!file.isFile) return PersistedState()
        return runCatching {
            val j = JSONObject(file.readText(Charsets.UTF_8))
            val badArr = j.optJSONArray("badVersions")
            val badList = if (badArr != null) {
                List(badArr.length()) { i -> badArr.optInt(i, 0) }.filter { it > 0 }
            } else emptyList()
            PersistedState(
                nativeVersionCode = j.optInt("nativeVersionCode", 0),
                confirmedVersion = j.optInt("confirmedVersion", 0),
                confirmedLabel = j.optString("confirmedLabel", "").takeIf { it.isNotBlank() },
                pendingVersion = j.optInt("pendingVersion", 0),
                pendingLabel = j.optString("pendingLabel", "").takeIf { it.isNotBlank() },
                pendingSizeBytes = j.optLong("pendingSizeBytes", 0L),
                pendingNotes = j.optString("pendingNotes", "").takeIf { it.isNotBlank() },
                pendingBootAttempts = j.optInt("pendingBootAttempts", 0),
                badVersions = badList,
            )
        }.getOrDefault(PersistedState())
    }

    fun saveState(rootDir: File, st: PersistedState) {
        rootDir.mkdirs()
        val j = JSONObject()
            .put("nativeVersionCode", st.nativeVersionCode)
            .put("confirmedVersion", st.confirmedVersion)
            .put("confirmedLabel", st.confirmedLabel ?: JSONObject.NULL)
            .put("pendingVersion", st.pendingVersion)
            .put("pendingLabel", st.pendingLabel ?: JSONObject.NULL)
            .put("pendingSizeBytes", st.pendingSizeBytes)
            .put("pendingNotes", st.pendingNotes ?: JSONObject.NULL)
            .put("pendingBootAttempts", st.pendingBootAttempts)
            .put("badVersions", JSONArray(st.badVersions))
        val tmp = File(rootDir, "$STATE_FILE_NAME.tmp")
        val target = File(rootDir, STATE_FILE_NAME)
        tmp.writeText(j.toString(), Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(j.toString(), Charsets.UTF_8)
            tmp.delete()
        }
    }

    fun extractZipSafely(zipFile: File, destDir: File) {
        val canonicalDest = destDir.canonicalPath
        var entries = 0
        var totalUncompressed = 0L
        val buf = ByteArray(16 * 1024)
        ZipInputStream(BufferedInputStream(FileInputStream(zipFile))).use { zis ->
            while (true) {
                val entry = zis.nextEntry ?: break
                entries += 1
                if (entries > MAX_ZIP_ENTRIES) {
                    throw SecurityException("For mange filer i web-opdateringen.")
                }
                val name = entry.name
                if (name.isBlank() || name.startsWith("/") || name.contains("\\") || name.contains("..")) {
                    throw SecurityException("Ugyldig filsti i web-opdateringen.")
                }
                val outFile = File(destDir, name)
                val canonicalOut = outFile.canonicalPath
                if (canonicalOut != canonicalDest && !canonicalOut.startsWith(canonicalDest + File.separator)) {
                    throw SecurityException("Zip-slip blokeret i web-opdatering.")
                }
                if (entry.isDirectory) {
                    outFile.mkdirs()
                } else {
                    outFile.parentFile?.mkdirs()
                    FileOutputStream(outFile).use { fos ->
                        while (true) {
                            val n = zis.read(buf)
                            if (n <= 0) break
                            totalUncompressed += n
                            if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
                                throw SecurityException("Udpakket web-opdatering overskrider størrelsesgrænsen.")
                            }
                            fos.write(buf, 0, n)
                        }
                    }
                }
                zis.closeEntry()
            }
        }
    }

    fun parseDescriptor(json: JSONObject): WebBundleSignatureVerifier.BundleDescriptor? {
        val bundleVersion = json.optInt("bundleVersion", 0)
        val bundleLabel = json.optString("bundleLabel", "").trim()
        val minNative = json.optInt("minNativeVersionCode", 0)
        val maxNative = if (json.isNull("maxNativeVersionCode")) null
        else json.optInt("maxNativeVersionCode", 0).takeIf { it > 0 }
        val sizeBytes = json.optLong("sizeBytes", 0L)
        val sha256 = json.optString("sha256", "").trim()
        val signature = json.optString("signature", "").trim()
        if (bundleVersion <= 0 || bundleLabel.isBlank() || minNative <= 0 || sizeBytes <= 0L || sha256.length != 64 || signature.isBlank()) {
            return null
        }
        return WebBundleSignatureVerifier.BundleDescriptor(
            bundleVersion, bundleLabel, minNative, maxNative, sizeBytes, sha256, signature,
            json.optString("uploadedAt", "").takeIf { it.isNotBlank() },
            json.optString("notes", "").takeIf { it.isNotBlank() },
        )
    }

    internal fun buildAuthorizationHeader(token: String?): String? =
        token?.trim()?.takeIf { it.isNotBlank() }?.let { "Bearer $it" }

    fun fetchJsonString(urlStr: String, token: String?, userAgent: String): String {
        val conn = openConn(urlStr, token, userAgent, 10_000, 15_000)
        return try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val msg = runCatching { JSONObject(body).optString("error") }.getOrNull().orEmpty()
                throw RuntimeException(msg.ifBlank { "Web-opdateringstjek fejlede (HTTP $code)" })
            }
            body
        } finally {
            conn.disconnect()
        }
    }

    fun downloadZipToFile(
        urlStr: String,
        token: String?,
        userAgent: String,
        outFile: File,
        expectedBytes: Long,
        maxZipBytes: Long,
    ) {
        val conn = openConn(urlStr, token, userAgent, 10_000, 30_000)
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw RuntimeException("Download af web-opdatering fejlede (HTTP $code)")
            var total = 0L
            val buf = ByteArray(16 * 1024)
            conn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        total += n
                        if (total > maxZipBytes || total > expectedBytes) {
                            throw SecurityException("Downloadet web-opdatering overskrider forventet størrelse.")
                        }
                        output.write(buf, 0, n)
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun openConn(
        urlStr: String,
        token: String?,
        userAgent: String,
        connectMs: Int,
        readMs: Int,
    ): HttpURLConnection = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        instanceFollowRedirects = false
        connectTimeout = connectMs
        readTimeout = readMs
        buildAuthorizationHeader(token)?.let { setRequestProperty("Authorization", it) }
        setRequestProperty("Accept", "application/json, application/zip")
        setRequestProperty("User-Agent", userAgent)
    }
}
