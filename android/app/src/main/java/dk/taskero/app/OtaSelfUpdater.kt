package dk.taskero.app

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * Checks public Taskero release metadata (`/api/beta-meta`) without requiring an account
 * and opens `/beta/apk` in the user's external browser so Android updates without
 * `REQUEST_INSTALL_PACKAGES`. Strictly disabled (`otaEnabled = false`) on Play flavor.
 */
class OtaSelfUpdater internal constructor(
    private val installedVersionCodeProvider: () -> Int,
    private val installedVersionNameProvider: () -> String,
    private val tokenProvider: () -> String?,
    private val otaEnabled: Boolean = BuildConfig.ENABLE_BETA_OTA,
    private val openBrowserUrl: (String) -> Boolean,
    private val httpFetcher: ((url: String, bearerToken: String?) -> HttpFetchResult)? = null,
    private val emitEvent: (JSONObject) -> Unit = {},
) {
    internal data class HttpFetchResult(val code: Int, val body: String)

    private data class Candidate(
        val versionCode: Int,
        val versionName: String,
        val sizeBytes: Long,
        val uploadedAt: String,
        val baseUrl: String,
        val downloadUrl: String,
    )

    constructor(
        context: Context,
        store: AulaSessionStore,
        otaEnabled: Boolean = BuildConfig.ENABLE_BETA_OTA,
        emitEvent: (JSONObject) -> Unit,
    ) : this(
        installedVersionCodeProvider = { readInstalledVersionCode(context) },
        installedVersionNameProvider = { readInstalledVersionName(context) },
        tokenProvider = { store.getTaskeroAccountToken() },
        otaEnabled = otaEnabled,
        openBrowserUrl = { url -> launchExternalBrowser(context, url) },
        httpFetcher = null,
        emitEvent = emitEvent,
    ) {
        runCatching {
            File(context.filesDir, OTA_DIR_NAME).takeIf { it.exists() }?.deleteRecursively()
        }
    }

    companion object {
        const val DEFAULT_API_BASE = "https://taskero.dk"
        private const val OTA_DIR_NAME = "ota"

        internal fun isAllowedUpdateUrl(rawUrl: String): Boolean = try {
            val u = URL(rawUrl)
            val h = u.host.lowercase(Locale.ROOT)
            u.protocol.equals("https", ignoreCase = true) && (h == "taskero.dk" || h == "www.taskero.dk")
        } catch (_: Exception) {
            false
        }

        internal fun buildAuthorizationHeader(token: String?): String? =
            token?.trim()?.takeIf { it.isNotBlank() }?.let { "Bearer $it" }

        internal fun shouldRunOtaAction(otaEnabled: Boolean): Boolean = otaEnabled

        internal fun resolveEffectiveOtaState(otaEnabled: Boolean, rawState: String): String =
            if (otaEnabled) rawState else "idle"

        private fun readPackageInfo(context: Context): PackageInfo? = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
        } catch (_: Exception) { null }

        private fun readInstalledVersionCode(context: Context): Int {
            val info = readPackageInfo(context) ?: return 0
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt()
            else @Suppress("DEPRECATION") info.versionCode
        }

        private fun readInstalledVersionName(context: Context): String =
            readPackageInfo(context)?.versionName ?: "0.0.0"

        private fun launchExternalBrowser(context: Context, targetUrl: String): Boolean = runCatching {
            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(browserIntent)
            true
        }.getOrDefault(false)
    }

    @Volatile private var state: String = "idle"
    @Volatile private var candidate: Candidate? = null
    @Volatile private var activeBaseUrl: String = DEFAULT_API_BASE
    @Volatile private var lastError: String? = null
    @Volatile private var activeConn: HttpURLConnection? = null

    fun installedVersionCode(): Int = installedVersionCodeProvider()

    fun installedVersionName(): String = installedVersionNameProvider()

    private fun normalizeBaseUrl(raw: String?): String {
        val trimmed = raw?.trim()?.trimEnd('/').orEmpty()
        return when {
            trimmed.isEmpty() -> DEFAULT_API_BASE
            trimmed.startsWith("https://") -> trimmed
            else -> "https://$trimmed"
        }
    }

    private fun failStatus(msg: String, fromNotification: Boolean = false): JSONObject {
        lastError = msg
        state = "error"
        emitProgress(fromNotification)
        return getStatusJson()
    }

    fun isOtaEnabled(): Boolean = otaEnabled

    fun getStatusJson(): JSONObject {
        if (!otaEnabled) {
            return JSONObject()
                .put("state", "idle")
                .put("currentVersionCode", installedVersionCode())
                .put("currentVersionName", installedVersionName())
                .put("availableVersionCode", JSONObject.NULL)
                .put("availableVersionName", JSONObject.NULL)
                .put("sizeBytes", 0L)
                .put("bytesDownloaded", 0L)
                .put("percent", 0)
                .put("uploadedAt", JSONObject.NULL)
                .put("canInstallPackages", false)
                .put("hasDownloadedApk", false)
                .put("otaEnabled", false)
                .put("error", JSONObject.NULL)
        }
        val cand = candidate
        return JSONObject()
            .put("state", state)
            .put("currentVersionCode", installedVersionCode())
            .put("currentVersionName", installedVersionName())
            .put("availableVersionCode", cand?.versionCode ?: JSONObject.NULL)
            .put("availableVersionName", cand?.versionName ?: JSONObject.NULL)
            .put("sizeBytes", cand?.sizeBytes ?: 0L)
            .put("bytesDownloaded", 0L)
            .put("percent", 0)
            .put("uploadedAt", cand?.uploadedAt?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
            .put("canInstallPackages", true)
            .put("hasDownloadedApk", false)
            .put("otaEnabled", true)
            .put("error", if (state == "error" && lastError != null) lastError else JSONObject.NULL)
    }

    private fun emitProgress(fromNotification: Boolean = false) {
        val payload = getStatusJson().put("type", "ota_update_progress")
        if (fromNotification) payload.put("fromNotification", true)
        emitEvent(payload)
    }

    fun checkForUpdate(baseUrlOverride: String? = null, fromNotification: Boolean = false): JSONObject {
        if (!shouldRunOtaAction(otaEnabled)) return getStatusJson()
        if (state == "checking") return getStatusJson()
        val token = tokenProvider()?.trim()?.takeIf { it.isNotBlank() }

        val cleanBase = normalizeBaseUrl(baseUrlOverride)
        val metaUrl = "$cleanBase/api/beta-meta"
        if (!isAllowedUpdateUrl(metaUrl)) return failStatus("Ugyldig opdateringsserver.", fromNotification)

        activeBaseUrl = cleanBase
        lastError = null
        state = "checking"
        emitProgress(fromNotification)

        return try {
            val res = httpFetcher?.invoke(metaUrl, token) ?: fetchHttpsAllowlisted(metaUrl, token, 10_000, 20_000)
            if (res.code !in 200..299) {
                val msg = runCatching { JSONObject(res.body).optString("error") }.getOrNull().orEmpty()
                throw RuntimeException(msg.ifBlank { "Opdateringstjek fejlede (HTTP ${res.code})" })
            }

            val json = JSONObject(res.body)
            val remoteCode = json.optInt("versionCode", 0)
            val remoteName = json.optString("versionName", "").trim().ifBlank { "0.0.0" }
            val sizeBytes = json.optLong("sizeBytes", 0L)
            val uploadedAt = json.optString("uploadedAt", "").trim()
                .ifBlank { json.optString("updatedAt", "").trim() }
            val rawPath = json.optString("downloadUrl", "").trim()
                .ifBlank { json.optString("downloadPath", "").trim() }
                .ifBlank { "/beta/apk" }
            val downloadUrl = when {
                rawPath.startsWith("https://") -> rawPath
                rawPath.startsWith("/") -> "$cleanBase$rawPath"
                else -> "$cleanBase/$rawPath"
            }
            if (!isAllowedUpdateUrl(downloadUrl)) throw RuntimeException("Ikke-godkendt download-URL fra server.")

            if (remoteCode > installedVersionCode()) {
                candidate = Candidate(remoteCode, remoteName, sizeBytes, uploadedAt, cleanBase, downloadUrl)
                state = "available"
            } else {
                candidate = null
                state = "up_to_date"
            }
            emitProgress(fromNotification)
            getStatusJson()
        } catch (err: Exception) {
            failStatus(err.message ?: "Kunne ikke tjekke for opdateringer.", fromNotification)
        } finally {
            activeConn = null
        }
    }

    fun startDownloadAndInstall(): JSONObject = openUpdateInBrowser()

    fun installDownloadedApk(): JSONObject = openUpdateInBrowser()

    private fun openUpdateInBrowser(): JSONObject {
        if (!shouldRunOtaAction(otaEnabled)) return getStatusJson()
        if (state == "checking") return getStatusJson()
        val activeCand = candidate ?: run {
            checkForUpdate(activeBaseUrl)
            candidate
        } ?: return getStatusJson()

        val cleanBase = normalizeBaseUrl(activeCand.baseUrl)
        val targetUrl = activeCand.downloadUrl.trim().ifBlank { "$cleanBase/beta/apk" }
        if (!isAllowedUpdateUrl(targetUrl)) return failStatus("Ikke-tilladt download-URL fra server.")

        val launched = runCatching { openBrowserUrl(targetUrl) }.getOrDefault(false)
        if (!launched) return failStatus("Kunne ikke åbne browseren til opdateringen.")

        lastError = null
        state = "browser_opened"
        emitProgress()
        return getStatusJson()
    }

    private fun fetchHttpsAllowlisted(
        rawUrl: String,
        bearerToken: String?,
        connectMs: Int,
        readMs: Int,
    ): HttpFetchResult {
        var current = rawUrl
        val authHeader = buildAuthorizationHeader(bearerToken)
        for (hop in 0..5) {
            if (!isAllowedUpdateUrl(current)) throw SecurityException("Ikke-tilladt opdaterings-URL")
            val parsed = URL(current)
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                instanceFollowRedirects = false
                connectTimeout = connectMs
                readTimeout = readMs
                authHeader?.let { setRequestProperty("Authorization", it) }
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "TaskeroAndroid/${installedVersionCode()}")
            }
            activeConn = conn
            try {
                val code = conn.responseCode
                if (code in listOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")
                    if (loc.isNullOrBlank()) throw RuntimeException("Tom redirect fra server")
                    current = URL(parsed, loc).toString()
                    continue
                }
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                return HttpFetchResult(code, body)
            } finally {
                activeConn = null
                conn.disconnect()
            }
        }
        throw RuntimeException("For mange redirects under opdatering")
    }

    fun shutdown() {
        try { activeConn?.disconnect() } catch (_: Exception) {}
        activeConn = null
    }
}
