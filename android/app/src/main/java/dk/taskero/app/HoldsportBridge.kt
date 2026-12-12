package dk.taskero.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.net.URL
import java.util.Base64
import java.util.Locale

class HoldsportBridge internal constructor(
    private val prefs: SharedPreferences,
    private val codec: AesGcmCodec = AndroidKeystoreCipher(),
    private val transport: HoldsportTransport = UrlConnectionHoldsportTransport(),
) {
    constructor(context: Context) : this(
        prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
        codec = AndroidKeystoreCipher(),
        transport = UrlConnectionHoldsportTransport(),
    )

    private val credLock = Any()

    companion object {
        const val API_HOST = "api.holdsport.dk"
        const val API_ORIGIN = "https://api.holdsport.dk"
        private const val PREFS_NAME = "taskero_holdsport_prefs"
        internal const val KEY_USERNAME = "hs_username"
        internal const val KEY_PASSWORD = "hs_password"
        private const val USER_AGENT = "Taskero/1.0"
        private val ALLOWED_METHODS = setOf("GET", "POST", "PUT", "DELETE")
        private val PAYMENT_HOST_SUFFIXES = listOf("holdsport.dk", "sportmember.dk")
        private val BASIC_HEADER_REGEX = Regex("(?i)Basic\\s+[A-Za-z0-9+/=]+")

        fun isAllowedApiUrl(rawUrl: String): Boolean {
            if (rawUrl.isBlank() || hasForbiddenUrlChars(rawUrl)) return false
            return try {
                val u = URL(rawUrl)
                if (!u.protocol.equals("https", ignoreCase = true)) return false
                if (!u.userInfo.isNullOrEmpty()) return false
                if (u.port != -1) return false
                if (u.host.lowercase(Locale.ROOT) != API_HOST) return false
                val path = u.path ?: ""
                path.startsWith("/v1/") && !hasDotTraversal(path)
            } catch (_: Exception) {
                false
            }
        }

        fun resolveApiUrl(rawPath: String): String? {
            val path = rawPath.trim()
            if (!path.startsWith("/v1/") || path.startsWith("//")) return null
            if (hasForbiddenUrlChars(path) || path.contains('\\') || path.contains('@') || path.contains('#')) {
                return null
            }
            val candidate = "$API_ORIGIN$path"
            return if (isAllowedApiUrl(candidate)) candidate else null
        }

        fun isAllowedPaymentUrl(rawUrl: String): Boolean {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty() || hasForbiddenUrlChars(trimmed)) return false
            return try {
                val u = URL(trimmed)
                if (!u.protocol.equals("https", ignoreCase = true)) return false
                if (!u.userInfo.isNullOrEmpty()) return false
                val host = u.host.lowercase(Locale.ROOT)
                if (host.isEmpty()) return false
                PAYMENT_HOST_SUFFIXES.any { suffix -> host == suffix || host.endsWith(".$suffix") }
            } catch (_: Exception) {
                false
            }
        }

        fun buildBasicAuthHeader(loginId: String, password: String): String {
            val raw = "$loginId:$password".toByteArray(Charsets.UTF_8)
            return "Basic ${Base64.getEncoder().encodeToString(raw)}"
        }

        fun redactSecrets(text: String, vararg secrets: String?): String {
            var out = BASIC_HEADER_REGEX.replace(text, "Basic [REDACTED]")
            for (secret in secrets) {
                if (!secret.isNullOrEmpty()) {
                    out = out.replace(secret, "[REDACTED]")
                }
            }
            return out
        }

        private fun hasForbiddenUrlChars(value: String): Boolean =
            value.any { it.isWhitespace() || it.code < 0x20 || it.code == 0x7F }

        private fun hasDotTraversal(path: String): Boolean {
            val low = path.lowercase(Locale.ROOT)
            if (low.contains("%2e") || low.contains("%2f") || low.contains("%5c")) return true
            return path.split('/').any { seg -> seg == ".." || seg == "." }
        }

        private fun findHeader(headers: Map<String, String>, name: String): String? =
            headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value?.trim()?.takeIf { it.isNotEmpty() }

        internal fun extractPaymentUrlFromActivityJson(body: String): String? {
            return try {
                val obj = JSONObject(body)
                val actions = obj.optJSONArray("actions") ?: return null
                for (i in 0 until actions.length()) {
                    val action = actions.optJSONObject(i) ?: continue
                    val method = action.optString("action_method", "").trim().uppercase(Locale.ROOT)
                    if (method != "GET") continue
                    val candidate = action.optString("action_path", "").trim()
                    if (isAllowedPaymentUrl(candidate)) return candidate
                }
                null
            } catch (_: Exception) {
                null
            }
        }

        private fun mapStatusError(status: Int, wwwAuth: String?): String? = when (status) {
            in 200..299, 304 -> null
            401 -> if (wwwAuth?.contains("Basic", ignoreCase = true) == true) {
                "Forkert brugernavn eller adgangskode"
            } else {
                "Ingen adgang til denne Holdsport-ressource (401)"
            }
            422 -> "Holdsport afviste handlingen (422)"
            503 -> "Holdsport er midlertidigt overbelastet (503)"
            else -> "Holdsport svarede med HTTP $status"
        }
    }

    fun hasCredentials(): Boolean = synchronized(credLock) {
        loadCredentialsLocked() != null
    }

    fun hasCredentialsJson(): JSONObject =
        JSONObject().put("hasCredentials", hasCredentials())

    fun clearCredentials(): JSONObject = synchronized(credLock) {
        prefs.edit().remove(KEY_USERNAME).remove(KEY_PASSWORD).apply()
        JSONObject().put("ok", true)
    }

    fun saveCredentials(args: JSONObject): JSONObject {
        val username = args.optString("username", "").trim()
        val password = args.optString("password", "")
        if (username.isEmpty() || password.isEmpty()) {
            return JSONObject()
                .put("ok", false)
                .put("status", 400)
                .put("error", "Brugernavn og adgangskode skal udfyldes")
        }

        val check = executeAuthedRequest(
            method = "GET",
            rawPath = "/v1/profiles",
            loginId = username,
            password = password,
            body = null,
            ifNoneMatch = null,
        )
        val status = check.optInt("status", 0)
        if (status !in 200..299) {
            val errMsg = if (check.isNull("error")) {
                "Kunne ikke logge ind på Holdsport"
            } else {
                check.optString("error", "").ifBlank { "Kunne ikke logge ind på Holdsport" }
            }
            return JSONObject()
                .put("ok", false)
                .put("status", status)
                .put("error", errMsg)
        }

        val saved = synchronized(credLock) { storeCredentialsLocked(username, password) }
        if (!saved) {
            return JSONObject()
                .put("ok", false)
                .put("status", 500)
                .put("error", "Kunne ikke gemme login krypteret på enheden")
        }
        return JSONObject()
            .put("ok", true)
            .put("status", status)
            .put("error", JSONObject.NULL)
    }

    fun executeRequest(args: JSONObject): JSONObject {
        val method = args.optString("method", "GET").trim().uppercase(Locale.ROOT)
        if (method !in ALLOWED_METHODS) {
            return errorResponse(403, "HTTP-metode ikke tilladt for Holdsport")
        }
        val path = args.optString("path", "")
        if (resolveApiUrl(path) == null) {
            return errorResponse(403, "URL er ikke tilladt af Holdsport-allowlist")
        }

        val creds = synchronized(credLock) { loadCredentialsLocked() }
            ?: return errorResponse(401, "Ingen gemt Holdsport-konto")

        val profileId = parseOptionalString(args, "profileId")
        val loginId = profileId?.takeIf { it.isNotEmpty() } ?: creds.first
        val body = if (args.isNull("body")) null else args.optString("body", "")
        val ifNoneMatch = parseOptionalString(args, "ifNoneMatch")

        return executeAuthedRequest(
            method = method,
            rawPath = path,
            loginId = loginId,
            password = creds.second,
            body = body,
            ifNoneMatch = ifNoneMatch,
        )
    }

    fun openPaymentUrl(args: JSONObject, openExternal: ((String) -> Unit)?): JSONObject {
        if (openExternal == null) {
            return JSONObject().put("ok", false).put("error", "Ikke tilgængelig i baggrunden")
        }
        val activityId = parsePositiveId(args, "activityId")
            ?: return JSONObject().put("ok", false).put("error", "Ugyldigt aktivitets-id")
        val profileId = parseOptionalString(args, "profileId")
        val reqArgs = JSONObject()
            .put("method", "GET")
            .put("path", "/v1/activities/$activityId")
        if (!profileId.isNullOrEmpty()) reqArgs.put("profileId", profileId)

        val res = executeRequest(reqArgs)
        val status = res.optInt("status", 0)
        if (status !in 200..299) {
            val err = res.optString("error", "").ifBlank { "Kunne ikke hente betalingslink fra Holdsport" }
            return JSONObject().put("ok", false).put("error", err)
        }
        val paymentUrl = extractPaymentUrlFromActivityJson(res.optString("body", ""))
            ?: return JSONObject().put("ok", false).put("error", "Intet gyldigt Holdsport-betalingslink fundet")
        openExternal(paymentUrl)
        return JSONObject().put("ok", true).put("error", JSONObject.NULL)
    }

    private fun executeAuthedRequest(
        method: String,
        rawPath: String,
        loginId: String,
        password: String,
        body: String?,
        ifNoneMatch: String?,
    ): JSONObject {
        val resolvedUrl = resolveApiUrl(rawPath)
            ?: return errorResponse(403, "URL er ikke tilladt af Holdsport-allowlist")
        val headers = linkedMapOf(
            "Authorization" to buildBasicAuthHeader(loginId, password),
            "Accept" to "application/json",
            "User-Agent" to USER_AGENT,
        )
        if (!ifNoneMatch.isNullOrBlank()) {
            headers["If-None-Match"] = ifNoneMatch.trim()
        }
        if (body != null && method in setOf("POST", "PUT", "DELETE")) {
            headers["Content-Type"] = "application/json; charset=utf-8"
        }

        val response = try {
            transport.execute(HoldsportTransportRequest(resolvedUrl, method, headers, body))
        } catch (err: Throwable) {
            val safeErr = redactSecrets(err.message ?: "Netværksfejl mod Holdsport", password, loginId)
            return errorResponse(0, safeErr)
        }

        if (response.status in intArrayOf(301, 302, 303, 307, 308)) {
            return errorResponse(403, "Redirect blokeret af Holdsport-allowlist")
        }

        val etag = findHeader(response.headers, "ETag")
        val retryAfter = findHeader(response.headers, "Retry-After")
        val wwwAuth = findHeader(response.headers, "WWW-Authenticate")
        val cleanBody = when {
            response.status == 304 -> ""
            response.status in 200..299 -> BASIC_HEADER_REGEX.replace(response.body, "Basic [REDACTED]")
            else -> redactSecrets(response.body, password.takeIf { it.length >= 4 })
        }
        val errMsg = mapStatusError(response.status, wwwAuth)

        return JSONObject().apply {
            put("status", response.status)
            put("body", cleanBody)
            put("etag", etag ?: JSONObject.NULL)
            put("retryAfter", retryAfter ?: JSONObject.NULL)
            put("wwwAuthenticate", wwwAuth ?: JSONObject.NULL)
            put("error", errMsg ?: JSONObject.NULL)
        }
    }

    private fun storeCredentialsLocked(username: String, password: String): Boolean {
        val encUser = codec.encrypt(username) ?: return false
        val encPass = codec.encrypt(password) ?: return false
        prefs.edit()
            .putString(KEY_USERNAME, encUser)
            .putString(KEY_PASSWORD, encPass)
            .apply()
        return true
    }

    private fun loadCredentialsLocked(): Pair<String, String>? {
        val rawUser = prefs.getString(KEY_USERNAME, null) ?: return null
        val rawPass = prefs.getString(KEY_PASSWORD, null) ?: return null
        if (!AesGcmWireCodec.isEncrypted(rawUser) || !AesGcmWireCodec.isEncrypted(rawPass)) {
            return null
        }
        val user = codec.decrypt(rawUser)?.takeIf { it.isNotEmpty() } ?: return null
        val pass = codec.decrypt(rawPass)?.takeIf { it.isNotEmpty() } ?: return null
        return user to pass
    }

    private fun parseOptionalString(args: JSONObject, key: String): String? {
        if (!args.has(key) || args.isNull(key)) return null
        val raw = args.opt(key) ?: return null
        return raw.toString().trim().takeIf { it.isNotEmpty() }
    }

    private fun parsePositiveId(args: JSONObject, key: String): Long? {
        if (!args.has(key) || args.isNull(key)) return null
        val raw = args.opt(key) ?: return null
        val parsed = when (raw) {
            is Number -> raw.toLong()
            else -> raw.toString().trim().toLongOrNull()
        } ?: return null
        return if (parsed > 0L) parsed else null
    }

    private fun errorResponse(status: Int, message: String): JSONObject = JSONObject().apply {
        put("status", status)
        put("body", "")
        put("etag", JSONObject.NULL)
        put("retryAfter", JSONObject.NULL)
        put("wwwAuthenticate", JSONObject.NULL)
        put("error", message)
    }
}
