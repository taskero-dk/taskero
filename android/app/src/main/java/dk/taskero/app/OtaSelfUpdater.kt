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
 * Checks Taskero release metadata and opens a short-lived, single-user download ticket
 * in the user's external browser so Android updates without REQUEST_INSTALL_PACKAGES.
 */
class OtaSelfUpdater(
    private val context: Context,
    private val store: AulaSessionStore,
    private val otaEnabled: Boolean = BuildConfig.ENABLE_BETA_OTA,
    private val emitEvent: (JSONObject) -> Unit
) {
    private data class Candidate(
        val versionCode: Int,
        val versionName: String,
        val sizeBytes: Long,
        val uploadedAt: String,
        val baseUrl: String
    )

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

        internal fun shouldRunOtaAction(otaEnabled: Boolean): Boolean = otaEnabled

        internal fun resolveEffectiveOtaState(otaEnabled: Boolean, rawState: String): String =
            if (otaEnabled) rawState else "idle"
    }

    @Volatile private var state: String = "idle"
    @Volatile private var candidate: Candidate? = null
    @Volatile private var activeBaseUrl: String = DEFAULT_API_BASE
    @Volatile private var lastError: String? = null
    @Volatile private var activeConn: HttpURLConnection? = null

    init {
        runCatching {
            File(context.filesDir, OTA_DIR_NAME).takeIf { it.exists() }?.deleteRecursively()
        }
    }

    private fun packageInfo(): PackageInfo? = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0L))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, 0)
        }
    } catch (_: Exception) { null }

    fun installedVersionCode(): Int {
        val info = packageInfo() ?: return 0
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt()
        else @Suppress("DEPRECATION") info.versionCode
    }

    fun installedVersionName(): String = packageInfo()?.versionName ?: "0.0.0"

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
        val token = store.getTaskeroAccountToken()?.trim().orEmpty()
        if (token.isBlank()) {
            return failStatus("Log ind med din Taskero-konto for at tjekke for opdateringer.", fromNotification)
        }

        val cleanBase = normalizeBaseUrl(baseUrlOverride)
        val metaUrl = "$cleanBase/api/auth/app-meta"
        if (!isAllowedUpdateUrl(metaUrl)) return failStatus("Ugyldig opdateringsserver.", fromNotification)

        activeBaseUrl = cleanBase
        lastError = null
        state = "checking"
        emitProgress(fromNotification)

        var conn: HttpURLConnection? = null
        return try {
            conn = openHttpsAllowlisted(metaUrl, "GET", token, 10_000, 20_000)
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val msg = runCatching { JSONObject(body).optString("error") }.getOrNull().orEmpty()
                throw RuntimeException(msg.ifBlank { "Opdateringstjek fejlede (HTTP $code)" })
            }

            val json = JSONObject(body)
            val remoteCode = json.optInt("versionCode", 0)
            val remoteName = json.optString("versionName", "").trim().ifBlank { "0.0.0" }
            val sizeBytes = json.optLong("sizeBytes", 0L)
            val uploadedAt = json.optString("uploadedAt", "").trim()
            val rawPath = json.optString("downloadPath", "/api/auth/apk").trim().ifBlank { "/api/auth/apk" }
            val downloadUrl = if (rawPath.startsWith("https://")) rawPath else "$cleanBase$rawPath"
            if (!isAllowedUpdateUrl(downloadUrl)) throw RuntimeException("Ikke-godkendt download-URL fra server.")

            if (remoteCode > installedVersionCode()) {
                candidate = Candidate(remoteCode, remoteName, sizeBytes, uploadedAt, cleanBase)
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
            conn?.disconnect()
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

        val token = store.getTaskeroAccountToken()?.trim().orEmpty()
        if (token.isBlank()) return failStatus("Log ind med din Taskero-konto for at hente opdateringen.")

        val cleanBase = normalizeBaseUrl(activeCand.baseUrl)
        val ticketUrl = "$cleanBase/api/auth/apk-ticket"
        if (!isAllowedUpdateUrl(ticketUrl)) return failStatus("Ugyldig opdateringsserver.")

        var conn: HttpURLConnection? = null
        return try {
            conn = openHttpsAllowlisted(ticketUrl, "POST", token, 10_000, 20_000)
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()

            val targetUrl = when {
                code == 404 -> "$cleanBase/#gratis"
                code in 200..299 -> {
                    val rawUrl = JSONObject(body).optString("downloadUrl", "").trim()
                    if (rawUrl.isBlank()) throw RuntimeException("Serveren returnerede intet download-link.")
                    if (rawUrl.startsWith("/")) "$cleanBase$rawUrl" else rawUrl
                }
                else -> {
                    val msg = runCatching { JSONObject(body).optString("error") }.getOrNull().orEmpty()
                    throw RuntimeException(msg.ifBlank { "Kunne ikke åbne opdatering (HTTP $code)" })
                }
            }

            if (!isAllowedUpdateUrl(targetUrl)) throw SecurityException("Ikke-tilladt download-URL fra server.")

            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val launched = runCatching {
                context.startActivity(browserIntent)
                true
            }.getOrDefault(false)
            if (!launched) return failStatus("Kunne ikke åbne browseren til opdateringen.")

            lastError = null
            state = "browser_opened"
            emitProgress()
            getStatusJson()
        } catch (err: Exception) {
            failStatus(err.message ?: "Kunne ikke åbne opdateringen i browseren.")
        } finally {
            activeConn = null
            conn?.disconnect()
        }
    }

    private fun openHttpsAllowlisted(
        rawUrl: String,
        method: String,
        bearerToken: String,
        connectMs: Int,
        readMs: Int
    ): HttpURLConnection {
        var current = rawUrl
        for (hop in 0..5) {
            if (!isAllowedUpdateUrl(current)) throw SecurityException("Ikke-tilladt opdaterings-URL")
            val parsed = URL(current)
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = method
                instanceFollowRedirects = false
                connectTimeout = connectMs
                readTimeout = readMs
                setRequestProperty("Authorization", "Bearer $bearerToken")
                setRequestProperty("Accept", "application/json")
                if (method == "POST") {
                    val bodyBytes = "{}".toByteArray(Charsets.UTF_8)
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setFixedLengthStreamingMode(bodyBytes.size)
                    outputStream.use { it.write(bodyBytes) }
                }
            }
            activeConn = conn
            val code = conn.responseCode
            val canRedirect = code in listOf(307, 308) || (method == "GET" && code in listOf(301, 302, 303))
            if (canRedirect) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw RuntimeException("Tom redirect fra server")
                current = URL(parsed, loc).toString()
                continue
            }
            return conn
        }
        throw RuntimeException("For mange redirects under opdatering")
    }

    fun shutdown() {
        try { activeConn?.disconnect() } catch (_: Exception) {}
        activeConn = null
    }
}
