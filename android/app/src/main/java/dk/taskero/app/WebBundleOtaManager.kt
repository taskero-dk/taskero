package dk.taskero.app

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONObject
import java.io.File

/**
 * Signed, beta-only WebView bundle hot-updater with atomic swap, native version gating,
 * and automatic boot-handshake rollback. Strictly disabled (`otaEnabled = false`) on Play.
 */
class WebBundleOtaManager internal constructor(
    private val rootDir: File,
    private val installedVersionCodeProvider: () -> Int,
    private val installedVersionNameProvider: () -> String,
    private val tokenProvider: () -> String?,
    private val otaEnabled: Boolean = BuildConfig.ENABLE_BETA_OTA,
    private val publicKeySpkiBase64: String = WebBundleSignatureVerifier.DEFAULT_PUBLIC_KEY_SPKI_BASE64,
    private val emitEvent: (JSONObject) -> Unit = {},
    private val fetchMetaJson: (url: String, token: String?, userAgent: String) -> String = { url, token, ua ->
        WebBundleStorage.fetchJsonString(url, token, ua)
    },
    private val downloadZip: (
        url: String,
        token: String?,
        userAgent: String,
        outFile: File,
        expectedBytes: Long,
        maxZipBytes: Long,
    ) -> Unit = { url, token, ua, outFile, expectedBytes, maxZipBytes ->
        WebBundleStorage.downloadZipToFile(url, token, ua, outFile, expectedBytes, maxZipBytes)
    },
) {
    constructor(
        context: Context,
        store: AulaSessionStore,
        emitEvent: (JSONObject) -> Unit,
    ) : this(
        rootDir = File(context.applicationContext.filesDir, ROOT_DIR_NAME),
        installedVersionCodeProvider = { readInstalledVersionCode(context.applicationContext) },
        installedVersionNameProvider = { readInstalledVersionName(context.applicationContext) },
        tokenProvider = { store.getTaskeroAccountToken() },
        otaEnabled = BuildConfig.ENABLE_BETA_OTA,
        publicKeySpkiBase64 = WebBundleSignatureVerifier.DEFAULT_PUBLIC_KEY_SPKI_BASE64,
        emitEvent = emitEvent,
    )

    companion object {
        const val ROOT_DIR_NAME = "web-ota"
        const val MAX_ZIP_BYTES = 5L * 1024L * 1024L
        const val MAX_BOOT_ATTEMPTS = 2

        private fun readPackageInfo(context: Context): PackageInfo? = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.PackageInfoFlags.of(0L),
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        } catch (_: Exception) {
            null
        }

        private fun readInstalledVersionCode(context: Context): Int {
            val info = readPackageInfo(context) ?: return 0
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt()
            else @Suppress("DEPRECATION") info.versionCode
        }

        private fun readInstalledVersionName(context: Context): String =
            readPackageInfo(context)?.versionName ?: "0.0.0"

        internal fun baselineBundleVersion(nativeVersionCode: Int): Int =
            if (nativeVersionCode > 0) nativeVersionCode * 100 else 0

        internal fun isCompatibleWithNative(
            installedVersionCode: Int,
            minNativeVersionCode: Int,
            maxNativeVersionCode: Int?,
        ): Boolean {
            if (installedVersionCode <= 0 || minNativeVersionCode <= 0) return false
            if (installedVersionCode < minNativeVersionCode) return false
            if (maxNativeVersionCode != null && installedVersionCode > maxNativeVersionCode) return false
            return true
        }
    }

    private val lock = Any()
    @Volatile private var checkState: String = "idle"
    @Volatile private var lastError: String? = null
    @Volatile private var activeLoadedVersion: Int = 0
    @Volatile private var activeLoadedLabel: String? = null

    fun isEnabled(): Boolean = otaEnabled

    /**
     * Resolve the verified on-disk web bundle directory for a WebView session, or null for APK assets.
     * Handles native APK upgrades and automatic rollback after unconfirmed boot attempts.
     */
    fun resolveActiveBundleDir(): File? = synchronized(lock) {
        if (!otaEnabled) {
            activeLoadedVersion = 0
            activeLoadedLabel = null
            return@synchronized null
        }

        val installedVc = installedVersionCodeProvider()
        var st = WebBundleStorage.loadState(rootDir)

        if (st.nativeVersionCode != 0 && installedVc > 0 && st.nativeVersionCode != installedVc) {
            WebBundleStorage.purgeAllBundles(rootDir)
            st = WebBundleStorage.PersistedState(nativeVersionCode = installedVc)
            WebBundleStorage.saveState(rootDir, st)
            activeLoadedVersion = 0
            activeLoadedLabel = null
            return@synchronized null
        }

        if (st.pendingVersion > 0) {
            val pendingDir = WebBundleStorage.bundleDir(rootDir, st.pendingVersion)
            if (!WebBundleStorage.isBundleDirValid(pendingDir) || st.pendingBootAttempts >= MAX_BOOT_ATTEMPTS) {
                pendingDir.deleteRecursively()
                val updatedBad = (st.badVersions + st.pendingVersion).distinct().takeLast(20)
                st = st.copy(
                    pendingVersion = 0,
                    pendingLabel = null,
                    pendingSizeBytes = 0L,
                    pendingNotes = null,
                    pendingBootAttempts = 0,
                    badVersions = updatedBad,
                )
                WebBundleStorage.saveState(rootDir, st)
            } else {
                st = st.copy(pendingBootAttempts = st.pendingBootAttempts + 1)
                WebBundleStorage.saveState(rootDir, st)
                activeLoadedVersion = st.pendingVersion
                activeLoadedLabel = st.pendingLabel
                return@synchronized pendingDir
            }
        }

        if (st.confirmedVersion > 0) {
            val confirmedDir = WebBundleStorage.bundleDir(rootDir, st.confirmedVersion)
            if (WebBundleStorage.isBundleDirValid(confirmedDir)) {
                activeLoadedVersion = st.confirmedVersion
                activeLoadedLabel = st.confirmedLabel
                return@synchronized confirmedDir
            }
            st = st.copy(confirmedVersion = 0, confirmedLabel = null)
            WebBundleStorage.saveState(rootDir, st)
        }

        activeLoadedVersion = 0
        activeLoadedLabel = null
        null
    }

    /** Promote the currently booted pending bundle to confirmed and prune superseded bundles. */
    fun confirmBoot(): Boolean = synchronized(lock) {
        if (!otaEnabled) return@synchronized false
        val st = WebBundleStorage.loadState(rootDir)
        if (st.pendingVersion > 0 && activeLoadedVersion == st.pendingVersion) {
            val promoted = st.copy(
                confirmedVersion = st.pendingVersion,
                confirmedLabel = st.pendingLabel,
                pendingVersion = 0,
                pendingLabel = null,
                pendingSizeBytes = 0L,
                pendingNotes = null,
                pendingBootAttempts = 0,
            )
            WebBundleStorage.saveState(rootDir, promoted)
            WebBundleStorage.pruneBundlesExcept(rootDir, promoted.confirmedVersion, 0)
            checkState = "up_to_date"
            lastError = null
            emitStatus()
        }
        true
    }

    fun getStatusJson(): JSONObject = synchronized(lock) {
        val installedVc = installedVersionCodeProvider()
        val installedName = installedVersionNameProvider()
        if (!otaEnabled) {
            return@synchronized JSONObject()
                .put("otaEnabled", false)
                .put("state", "idle")
                .put("nativeVersionCode", installedVc)
                .put("nativeVersionName", installedName)
                .put("activeBundleVersion", 0)
                .put("activeBundleLabel", JSONObject.NULL)
                .put("pendingBundleVersion", 0)
                .put("pendingBundleLabel", JSONObject.NULL)
                .put("sizeBytes", 0L)
                .put("notes", JSONObject.NULL)
                .put("error", JSONObject.NULL)
        }
        val st = WebBundleStorage.loadState(rootDir)
        val hasPendingNotLoaded = st.pendingVersion > 0 && st.pendingVersion != activeLoadedVersion
        val effectiveState = if (hasPendingNotLoaded) "ready_to_reload" else checkState
        JSONObject()
            .put("otaEnabled", true)
            .put("state", effectiveState)
            .put("nativeVersionCode", installedVc)
            .put("nativeVersionName", installedName)
            .put("activeBundleVersion", activeLoadedVersion)
            .put("activeBundleLabel", activeLoadedLabel ?: JSONObject.NULL)
            .put("pendingBundleVersion", if (hasPendingNotLoaded) st.pendingVersion else 0)
            .put("pendingBundleLabel", if (hasPendingNotLoaded) (st.pendingLabel ?: JSONObject.NULL) else JSONObject.NULL)
            .put("sizeBytes", if (hasPendingNotLoaded) st.pendingSizeBytes else 0L)
            .put("notes", if (hasPendingNotLoaded) (st.pendingNotes ?: JSONObject.NULL) else JSONObject.NULL)
            .put("error", if (effectiveState == "error" && lastError != null) lastError else JSONObject.NULL)
    }

    /** Check taskero.dk for a newer signed web bundle and stage it atomically if compatible (account-free). */
    fun checkAndStageUpdate(baseUrlOverride: String? = null): JSONObject {
        if (!otaEnabled) return getStatusJson()
        val token = tokenProvider()?.trim()?.takeIf { it.isNotBlank() }

        val cleanBase = normalizeBaseUrl(baseUrlOverride)
        val metaUrl = "$cleanBase/api/auth/web-bundle-meta"
        if (!OtaSelfUpdater.isAllowedUpdateUrl(metaUrl)) return failStatus("Ugyldig opdateringsserver.")

        synchronized(lock) {
            if (checkState == "checking" || checkState == "downloading") return getStatusJson()
            checkState = "checking"
            lastError = null
        }
        emitStatus()

        return try {
            val ua = "TaskeroAndroid/${installedVersionCodeProvider()}"
            val json = JSONObject(fetchMetaJson(metaUrl, token, ua))
            if (!json.optBoolean("available", false)) return markUpToDate()
            val descriptor = WebBundleStorage.parseDescriptor(json) ?: return markUpToDate()
            val installedVc = installedVersionCodeProvider()
            val st = synchronized(lock) { WebBundleStorage.loadState(rootDir) }
            val currentFloor = maxOf(baselineBundleVersion(installedVc), st.confirmedVersion, st.pendingVersion)
            if (!isCompatibleWithNative(installedVc, descriptor.minNativeVersionCode, descriptor.maxNativeVersionCode)) {
                return markUpToDate()
            }
            if (descriptor.bundleVersion <= currentFloor || descriptor.bundleVersion in st.badVersions) {
                return markUpToDate()
            }
            if (descriptor.sizeBytes !in 1L..MAX_ZIP_BYTES) {
                return failStatus("Web-opdateringen overskrider tilladt størrelse.")
            }

            val rawPath = json.optString("downloadPath", "").trim()
                .ifBlank { json.optString("downloadUrl", "").trim() }
                .ifBlank { "/api/auth/web-bundle" }
            val dlUrl = when {
                rawPath.startsWith("https://") -> rawPath
                rawPath.startsWith("/") -> "$cleanBase$rawPath"
                else -> "$cleanBase/$rawPath"
            }
            if (!OtaSelfUpdater.isAllowedUpdateUrl(dlUrl)) return failStatus("Ikke-godkendt download-URL fra server.")

            synchronized(lock) { checkState = "downloading" }
            emitStatus()

            val zipFile = File(WebBundleStorage.stagingDir(rootDir), "bundle-${descriptor.bundleVersion}.zip")
            try {
                downloadZip(dlUrl, token, ua, zipFile, descriptor.sizeBytes, MAX_ZIP_BYTES)
                stageVerifiedZipFile(zipFile, descriptor)
            } finally {
                zipFile.delete()
            }
        } catch (err: Exception) {
            failStatus(err.message ?: "Kunne ikke hente web-opdatering.")
        }
    }

    /** Verify signature, safely extract, and atomically stage a downloaded web-bundle ZIP. */
    internal fun stageVerifiedZipFile(
        zipFile: File,
        descriptor: WebBundleSignatureVerifier.BundleDescriptor,
    ): JSONObject = synchronized(lock) {
        if (!otaEnabled) return@synchronized getStatusJson()
        val installedVc = installedVersionCodeProvider()
        if (!isCompatibleWithNative(installedVc, descriptor.minNativeVersionCode, descriptor.maxNativeVersionCode)) {
            return@synchronized failStatusLocked("Opdateringen kræver en nyere app-version.")
        }
        val st = WebBundleStorage.loadState(rootDir)
        if (descriptor.bundleVersion in st.badVersions) return@synchronized markUpToDateLocked()
        if (descriptor.sizeBytes !in 1L..MAX_ZIP_BYTES) {
            return@synchronized failStatusLocked("Web-opdateringen overskrider tilladt størrelse.")
        }
        if (!WebBundleSignatureVerifier.verifyZipFile(zipFile, descriptor, publicKeySpkiBase64)) {
            return@synchronized failStatusLocked("Signaturkontrol på web-opdatering fejlede.")
        }

        val extractDir = File(WebBundleStorage.stagingDir(rootDir), "extract-${descriptor.bundleVersion}")
        extractDir.deleteRecursively()
        extractDir.mkdirs()
        try {
            WebBundleStorage.extractZipSafely(zipFile, extractDir)
            if (!WebBundleStorage.isBundleDirValid(extractDir)) {
                return@synchronized failStatusLocked("Web-opdateringen mangler startfiler.")
            }
            val targetDir = WebBundleStorage.bundleDir(rootDir, descriptor.bundleVersion)
            targetDir.parentFile?.mkdirs()
            targetDir.deleteRecursively()
            if (!extractDir.renameTo(targetDir)) {
                extractDir.copyRecursively(targetDir, overwrite = true)
                extractDir.deleteRecursively()
            }
            val updated = st.copy(
                nativeVersionCode = installedVc,
                pendingVersion = descriptor.bundleVersion,
                pendingLabel = descriptor.bundleLabel,
                pendingSizeBytes = descriptor.sizeBytes,
                pendingNotes = descriptor.notes,
                pendingBootAttempts = 0,
            )
            WebBundleStorage.saveState(rootDir, updated)
            WebBundleStorage.pruneBundlesExcept(rootDir, updated.confirmedVersion, updated.pendingVersion)
            checkState = "ready_to_reload"
            lastError = null
            val status = getStatusJson()
            emitEvent(JSONObject(status.toString()).put("type", "web_bundle_update"))
            status
        } catch (err: Exception) {
            extractDir.deleteRecursively()
            failStatusLocked(err.message ?: "Kunne ikke udpakke web-opdatering.")
        }
    }

    private fun normalizeBaseUrl(raw: String?): String {
        val trimmed = raw?.trim()?.trimEnd('/').orEmpty()
        return when {
            trimmed.isEmpty() -> OtaSelfUpdater.DEFAULT_API_BASE
            trimmed.startsWith("https://") -> trimmed
            else -> "https://$trimmed"
        }
    }

    private fun markUpToDate(): JSONObject = synchronized(lock) { markUpToDateLocked() }

    private fun markUpToDateLocked(): JSONObject {
        checkState = "up_to_date"
        lastError = null
        emitStatus()
        return getStatusJson()
    }

    private fun failStatus(msg: String): JSONObject = synchronized(lock) { failStatusLocked(msg) }

    private fun failStatusLocked(msg: String): JSONObject {
        checkState = "error"
        lastError = msg
        emitStatus()
        return getStatusJson()
    }

    private fun emitStatus() {
        emitEvent(JSONObject(getStatusJson().toString()).put("type", "web_bundle_update"))
    }
}
