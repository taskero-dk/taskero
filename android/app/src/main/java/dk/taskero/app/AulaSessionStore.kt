package dk.taskero.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

class AulaSessionStore internal constructor(
    private val prefs: SharedPreferences,
    private val stateFile: File,
    private val sfoLogFile: File,
    private val codec: AesGcmCodec = AndroidKeystoreCipher(),
    private val attachmentsCacheDir: File? = null,
) {
    constructor(context: Context) : this(
        prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
        stateFile = File(context.applicationContext.filesDir, STATE_FILE_NAME),
        sfoLogFile = File(context.applicationContext.filesDir, SFO_LOG_FILE_NAME),
        codec = AndroidKeystoreCipher(),
        attachmentsCacheDir = File(context.applicationContext.cacheDir, "aula_attachments"),
    )

    private val stateLock = Any()
    private val refreshLock = ReentrantLock()

    companion object {
        const val CLIENT_ID = "_99949a54b8b65423862aac1bf629599ed64231607a"
        const val TOKEN_URL = "https://login.aula.dk/simplesaml/module.php/oidc/token.php"
        const val REDIRECT_URI = "https://app-private.aula.dk"
        private const val PREFS_NAME = "taskero_secure_prefs"
        private const val STATE_FILE_NAME = "taskero_app_state_v1.json"
        private const val SFO_LOG_FILE_NAME = "sfo_presence_log_v1.json"
        const val LEGACY_MITID_USERNAME_KEY = "mitid_username"

        val SENSITIVE_PREF_KEYS = listOf(
            "cookies_json", "access_token", "refresh_token", "csrf_token",
            "pending_pkce_verifier", "pending_oauth_state", "account_session_json",
            "acct_token", "acct_email", "widget_payload", "native_checked_ids",
        )
        private val SESSION_CLEAR_KEYS = listOf(
            "auth_mode", "access_token", "refresh_token", "cookies_json", "csrf_token",
            "pending_pkce_verifier", "pending_oauth_state", "expires_at",
            LEGACY_MITID_USERNAME_KEY, "reauth_notified_exp",
        )
        private val ACCOUNT_CLEAR_KEYS = listOf(
            "acct_token", "acct_email", "account_session_json", "acct_plan", "acct_plan_label",
            "acct_expires_iso", "acct_expires_ms", "acct_prorata_dkk", "acct_checked_ms",
            "acct_beta_founder", "acct_lifetime", "acct_school_pioneer", "acct_school_pioneer_name",
            "beta_feedback_pending", "ota_bg_last_checked_ms", LEGACY_MITID_USERNAME_KEY,
        )
    }

    fun readSensitivePref(key: String): String? {
        val raw = prefs.getString(key, null) ?: return null
        if (raw.isEmpty()) {
            if (prefs.contains(LEGACY_MITID_USERNAME_KEY)) prefs.edit().remove(LEGACY_MITID_USERNAME_KEY).apply()
            return ""
        }
        if (AesGcmWireCodec.isEncrypted(raw)) return codec.decrypt(raw)
        // Transparent one-time migration from Build <= 35 plaintext storage.
        codec.encrypt(raw)?.let { encrypted ->
            prefs.edit().putString(key, encrypted).remove(LEGACY_MITID_USERNAME_KEY).apply()
        }
        return raw
    }

    fun writeSensitivePref(key: String, value: String?): Boolean {
        val editor = prefs.edit().remove(LEGACY_MITID_USERNAME_KEY)
        if (!putSensitivePref(editor, key, value)) return false
        editor.apply()
        return true
    }

    private fun putSensitivePref(editor: SharedPreferences.Editor, key: String, value: String?): Boolean {
        if (value == null) { editor.remove(key); return true }
        if (value.isEmpty()) { editor.putString(key, ""); return true }
        val encrypted = codec.encrypt(value) ?: return false
        editor.putString(key, encrypted)
        return true
    }

    private fun removeKeys(editor: SharedPreferences.Editor, keys: List<String>) {
        for (k in keys) editor.remove(k)
    }

    fun migrateLegacyPlaintextStorage() {
        for (key in SENSITIVE_PREF_KEYS) readSensitivePref(key)
        if (prefs.contains(LEGACY_MITID_USERNAME_KEY)) prefs.edit().remove(LEGACY_MITID_USERNAME_KEY).apply()
        readAppStateJson()
        readSfoLogJson()
    }

    fun getAuthMode(): String = prefs.getString("auth_mode", "none") ?: "none"
    fun getAccessToken(): String? = readSensitivePref("access_token")
    fun getRefreshToken(): String? = readSensitivePref("refresh_token")
    fun getExpiresAt(): Long = prefs.getLong("expires_at", 0L)
    fun getLastApiVersion(): Int = prefs.getInt("last_api_version", 25)
    fun setLastApiVersion(ver: Int) { prefs.edit().putInt("last_api_version", ver).apply() }

    fun getModelPath(): String? = prefs.getString("model_path", null)
    fun setModelPath(path: String?) { prefs.edit().putString("model_path", path).apply() }
    fun getModelId(): String? = prefs.getString("model_id", null)
    fun setModelId(id: String?) { prefs.edit().putString("model_id", id).apply() }
    fun getModelLabel(): String? = prefs.getString("model_label", null)
    fun setModelLabel(label: String?) { prefs.edit().putString("model_label", label).apply() }

    fun isModelThinkingDisabled(): Boolean = prefs.getBoolean("model_disable_thinking", true)
    fun setModelThinkingDisabled(disabled: Boolean) { prefs.edit().putBoolean("model_disable_thinking", disabled).apply() }

    fun isBackgroundSyncEnabled(): Boolean = prefs.getBoolean("bg_sync_enabled", true)
    fun setBackgroundSyncEnabled(enabled: Boolean) { prefs.edit().putBoolean("bg_sync_enabled", enabled).apply() }

    fun saveOAuthTokens(accessToken: String, refreshToken: String?, expiresInSec: Long) {
        val expiresAtMs = System.currentTimeMillis() + (expiresInSec * 1000L)
        val editor = prefs.edit()
            .putString("auth_mode", "oauth")
            .putLong("expires_at", expiresAtMs)
            .remove("reauth_notified_exp")
            .remove(LEGACY_MITID_USERNAME_KEY)
        if (!putSensitivePref(editor, "access_token", accessToken)) return
        if (!refreshToken.isNullOrBlank() && !putSensitivePref(editor, "refresh_token", refreshToken)) return
        editor.apply()
    }

    fun saveCookieSession() {
        prefs.edit()
            .putString("auth_mode", "cookie")
            .remove("access_token")
            .remove("refresh_token")
            .remove(LEGACY_MITID_USERNAME_KEY)
            .putLong("expires_at", System.currentTimeMillis() + 12L * 3600_000L)
            .remove("reauth_notified_exp")
            .apply()
    }

    fun isConnected(): Boolean {
        val mode = getAuthMode()
        return (mode == "oauth" && !getAccessToken().isNullOrBlank()) || mode == "cookie"
    }

    fun getStatusJson(): JSONObject {
        val connected = isConnected()
        val exp = getExpiresAt()
        return JSONObject().apply {
            put("connected", connected)
            put("authMode", if (connected) getAuthMode() else "none")
            if (connected && exp > 0L) put("expiresAt", exp) else put("expiresAt", JSONObject.NULL)
            put("lastApiVersion", getLastApiVersion())
        }
    }

    fun clearAuthSession() {
        prefs.edit().also { removeKeys(it, SESSION_CLEAR_KEYS) }.apply()
    }

    fun wipeSession() {
        clearAuthSession()
        prefs.edit().remove("widget_payload").remove("native_checked_ids").apply()
        synchronized(stateLock) {
            stateFile.delete()
            sfoLogFile.delete()
            attachmentsCacheDir?.deleteRecursively()
            attachmentsCacheDir?.parentFile?.listFiles { f ->
                f.name.startsWith("seddel_") && f.name.endsWith(".jpg")
            }?.forEach { it.delete() }
        }
    }

    private fun readEncryptedJsonFile(file: File): String? = synchronized(stateLock) {
        if (!file.isFile) return null
        val raw = try {
            file.readText(Charsets.UTF_8).takeIf { it.isNotBlank() } ?: return null
        } catch (_: Exception) {
            return null
        }
        if (AesGcmWireCodec.isEncrypted(raw)) {
            return codec.decrypt(raw)?.takeIf { it.isNotBlank() }
        }
        // Transparent one-time migration for legacy plaintext JSON file from Build <= 35.
        writeEncryptedJsonFile(file, raw)
        if (prefs.contains(LEGACY_MITID_USERNAME_KEY)) prefs.edit().remove(LEGACY_MITID_USERNAME_KEY).apply()
        return raw
    }

    private fun writeEncryptedJsonFile(file: File, json: String): Unit = synchronized(stateLock) {
        try {
            if (json.isBlank()) { file.delete(); return }
            val encrypted = codec.encrypt(json) ?: return
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(encrypted, Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(encrypted, Charsets.UTF_8)
                tmp.delete()
            }
        } catch (_: Exception) {
        }
    }

    fun readAppStateJson(): String? = readEncryptedJsonFile(stateFile)

    fun writeAppStateJson(json: String) {
        if (json.isBlank()) {
            synchronized(stateLock) { stateFile.delete(); sfoLogFile.delete() }
            return
        }
        writeEncryptedJsonFile(stateFile, json)
    }

    fun readSfoLogJson(): String? = readEncryptedJsonFile(sfoLogFile)
    fun writeSfoLogJson(json: String) = writeEncryptedJsonFile(sfoLogFile, json)

    fun shouldNotifyReauthNeeded(): Boolean {
        val expTag = getExpiresAt()
        val key = if (expTag > 0L) expTag else 1L
        if (prefs.getLong("reauth_notified_exp", -1L) == key) return false
        prefs.edit().putLong("reauth_notified_exp", key).apply()
        return true
    }

    fun clearReauthNotified() { prefs.edit().remove("reauth_notified_exp").apply() }
    fun saveWidgetState(payloadJson: String) { writeSensitivePref("widget_payload", payloadJson) }
    fun getWidgetStateJson(): String? = readSensitivePref("widget_payload")

    private fun optCleanString(obj: JSONObject?, key: String): String =
        if (obj == null || obj.isNull(key)) "" else obj.optString(key, "").trim()

    fun saveTaskeroAccount(json: JSONObject) {
        val token = optCleanString(json, "token")
        if (token.isBlank()) { clearTaskeroAccount(); return }
        val active = json.optBoolean("active", true)
        val rawExpMs = json.optLong("expiresAtMs", 0L)
        val expiresMs = if (active) rawExpMs else 0L
        val checkedMs = json.optLong("checkedAtMs", System.currentTimeMillis())
        val pioneerObj = json.optJSONObject("schoolPioneer")
        val pioneerName = optCleanString(pioneerObj, "schoolName").ifBlank { optCleanString(json, "schoolPioneerName") }
        val pioneerActive = pioneerObj != null && pioneerObj.length() > 0 &&
            optCleanString(pioneerObj, "status").lowercase() != "revoked"
        val isPioneer = json.optBoolean("isSchoolPioneer", false) || pioneerActive
        val editor = prefs.edit()
            .putString("acct_plan", optCleanString(json, "plan").ifBlank { "trial_5d" })
            .putString("acct_plan_label", optCleanString(json, "planLabel"))
            .putString("acct_expires_iso", optCleanString(json, "expiresAt"))
            .putLong("acct_expires_ms", expiresMs)
            .putInt("acct_prorata_dkk", json.optInt("quotedProRataDkk", 87))
            .putLong("acct_checked_ms", checkedMs)
            .putBoolean("acct_beta_founder", json.optBoolean("isBetaFounder", false))
            .putBoolean("acct_lifetime", json.optBoolean("isLifetime", false))
            .putBoolean("acct_school_pioneer", isPioneer)
            .putString("acct_school_pioneer_name", if (isPioneer) pioneerName else "")
            .remove(LEGACY_MITID_USERNAME_KEY)
        if (!putSensitivePref(editor, "acct_token", token)) return
        if (!putSensitivePref(editor, "acct_email", optCleanString(json, "email"))) return
        editor.apply()
    }

    fun clearTaskeroAccount() {
        prefs.edit().also { removeKeys(it, ACCOUNT_CLEAR_KEYS) }.apply()
    }

    fun isBetaFounder(): Boolean = prefs.getBoolean("acct_beta_founder", false)
    fun isSchoolPioneer(): Boolean = prefs.getBoolean("acct_school_pioneer", false)
    fun getSchoolPioneerName(): String? = prefs.getString("acct_school_pioneer_name", null)?.takeIf { it.isNotBlank() }

    fun isBetaOrPioneerAccount(): Boolean {
        val plan = prefs.getString("acct_plan", null)
        val planLabel = prefs.getString("acct_plan_label", null)
        return isBetaFounder() || isSchoolPioneer() || plan == "school_pioneer" ||
            planLabel?.contains("pioner", ignoreCase = true) == true
    }

    fun ensureBetaFeedbackFirstSeen(nowMs: Long = System.currentTimeMillis()): Long = synchronized(this) {
        val existing = prefs.getLong("beta_feedback_first_seen_ms", 0L)
        if (existing > 0L) return existing
        if (nowMs <= 0L) return 0L
        prefs.edit().putLong("beta_feedback_first_seen_ms", nowMs).apply()
        nowMs
    }

    fun getBetaFeedbackLastPromptedAtMs(): Long = prefs.getLong("beta_feedback_last_prompted_at_ms", 0L)
    fun setBetaFeedbackLastPromptedAtMs(ms: Long) { prefs.edit().putLong("beta_feedback_last_prompted_at_ms", ms).apply() }
    fun getBetaFeedbackLastSubmittedAtMs(): Long = prefs.getLong("beta_feedback_last_submitted_at_ms", 0L)
    fun setBetaFeedbackLastSubmittedAtMs(ms: Long) { prefs.edit().putLong("beta_feedback_last_submitted_at_ms", ms).apply() }
    fun setPendingBetaFeedbackPrompt(pending: Boolean) { prefs.edit().putBoolean("beta_feedback_pending", pending).apply() }

    fun consumePendingBetaFeedbackPrompt(): Boolean = synchronized(this) {
        val pending = prefs.getBoolean("beta_feedback_pending", false)
        if (pending) prefs.edit().putBoolean("beta_feedback_pending", false).apply()
        pending
    }

    fun recordBetaFeedbackSubmitted(nowMs: Long = System.currentTimeMillis()) = synchronized(this) {
        prefs.edit()
            .putLong("beta_feedback_last_submitted_at_ms", nowMs)
            .putBoolean("beta_feedback_pending", false)
            .apply()
    }

    fun getOtaBgLastCheckedMs(): Long = prefs.getLong("ota_bg_last_checked_ms", 0L)
    fun setOtaBgLastCheckedMs(ms: Long) { prefs.edit().putLong("ota_bg_last_checked_ms", ms).apply() }
    fun getOtaLastNotifiedVersionCode(): Int = prefs.getInt("ota_last_notified_version_code", 0)
    fun setOtaLastNotifiedVersionCode(code: Int) { prefs.edit().putInt("ota_last_notified_version_code", code).apply() }

    fun getTaskeroAccountToken(): String? = readSensitivePref("acct_token")
    fun getTaskeroEntitlementCheckedMs(): Long = prefs.getLong("acct_checked_ms", 0L)

    fun hasValidTaskeroEntitlement(nowMs: Long = System.currentTimeMillis()): Boolean =
        !getTaskeroAccountToken().isNullOrBlank() && prefs.getLong("acct_expires_ms", 0L) > nowMs

    fun getTaskeroAccountJson(): JSONObject? {
        val token = getTaskeroAccountToken()
        if (token.isNullOrBlank()) return null
        val expiresMs = prefs.getLong("acct_expires_ms", 0L)
        return JSONObject().apply {
            put("token", token)
            put("email", readSensitivePref("acct_email") ?: "")
            put("plan", prefs.getString("acct_plan", "trial_5d") ?: "trial_5d")
            put("planLabel", prefs.getString("acct_plan_label", "") ?: "")
            put("expiresAt", prefs.getString("acct_expires_iso", "") ?: "")
            put("expiresAtMs", expiresMs)
            put("quotedProRataDkk", prefs.getInt("acct_prorata_dkk", 87))
            put("active", expiresMs > System.currentTimeMillis())
            put("checkedAtMs", getTaskeroEntitlementCheckedMs())
            put("isBetaFounder", prefs.getBoolean("acct_beta_founder", false))
            put("isLifetime", prefs.getBoolean("acct_lifetime", false))
            put("isSchoolPioneer", isSchoolPioneer())
            getSchoolPioneerName()?.let { put("schoolPioneerName", it) }
        }
    }

    fun recordNativeCheckedId(actionId: String) {
        if (actionId.isBlank()) return
        synchronized(this) {
            val arr = JSONArray(readSensitivePref("native_checked_ids") ?: "[]")
            for (i in 0 until arr.length()) {
                if (arr.optString(i) == actionId) return
            }
            arr.put(actionId)
            writeSensitivePref("native_checked_ids", arr.toString())
        }
    }

    fun consumeNativeCheckedIds(): JSONArray = synchronized(this) {
        val raw = readSensitivePref("native_checked_ids") ?: "[]"
        writeSensitivePref("native_checked_ids", "[]")
        try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }

    fun ensureValidAccessToken(): String? {
        if (getAuthMode() != "oauth") return null
        val current = getAccessToken() ?: return null
        if (getExpiresAt() - System.currentTimeMillis() > 300_000L) return current
        return renewAccessToken() ?: current
    }

    fun renewAccessToken(force: Boolean = false): String? = refreshLock.withLock {
        val currentExp = getExpiresAt()
        val currentTok = getAccessToken()
        if (!force && !currentTok.isNullOrBlank() && currentExp - System.currentTimeMillis() > 300_000L) return currentTok
        val refresh = getRefreshToken() ?: return null
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(TOKEN_URL).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"; connectTimeout = 15_000; readTimeout = 15_000; doOutput = true
                setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
                setRequestProperty("Accept", "application/json")
            }
            val form = "grant_type=refresh_token&refresh_token=${URLEncoder.encode(refresh, "UTF-8")}" +
                "&client_id=${URLEncoder.encode(CLIENT_ID, "UTF-8")}"
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(form) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            if (code == 200) {
                val json = JSONObject(body)
                val newAccess = json.optString("access_token", "")
                val newRefresh = json.optString("refresh_token", refresh)
                val expiresIn = json.optLong("expires_in", 3600L)
                if (newAccess.isNotBlank()) { saveOAuthTokens(newAccess, newRefresh, expiresIn); return newAccess }
            } else if (code in 400..401 && body.contains("invalid_grant")) {
                clearAuthSession()
            }
            return null
        } catch (_: Exception) {
            return null
        } finally {
            conn?.disconnect()
        }
    }
}
