package dk.taskero.app

import android.webkit.CookieManager
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

class AulaHttpBridge(private val store: AulaSessionStore) {

    private val scopedCookies = ConcurrentHashMap<String, MutableMap<String, String>>()

    fun clearScopedCookies() {
        scopedCookies.clear()
    }

    data class HttpResult(
        val status: Int,
        val bodyText: String,
        val headers: Map<String, String> = emptyMap()
    )

    private data class BinaryResult(
        val status: Int,
        val bytes: ByteArray,
        val headers: Map<String, String> = emptyMap()
    )

    companion object {
        private val ALLOWED_SUFFIXES = listOf(
            "aula.dk",
            "unilogin.dk",
            "mitid.dk",
            "minuddannelse.net",
            "meebook.com",
            "easyiqcloud.dk",
            "docendo.dk",
            "systematic-momo.dk",
            "docs.google.com",
            "taskero.dk"
        )

        private const val MAX_REDIRECT_HOPS = 10

        internal const val BROWSER_UA =
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

        fun isAllowedUrl(rawUrl: String): Boolean {
            return try {
                val u = URL(rawUrl)
                if (!u.protocol.equals("https", ignoreCase = true)) return false
                val host = u.host.lowercase(Locale.ROOT)
                ALLOWED_SUFFIXES.any { suffix ->
                    host == suffix || host.endsWith(".$suffix")
                }
            } catch (_: Exception) {
                false
            }
        }

        fun resolveAllowedRedirectUrl(currentUrl: String, location: String): String? {
            val clean = location.trim()
            if (clean.isEmpty()) return null
            return try {
                val resolved = URL(URL(currentUrl), clean).toString()
                if (isAllowedUrl(resolved)) resolved else null
            } catch (_: Exception) {
                null
            }
        }
    }

    private fun clearStaleAulaCookies() {
        if (store.getAuthMode() != "oauth") return
        try {
            val cm = CookieManager.getInstance()
            cm.setCookie("https://www.aula.dk", "PHPSESSID=; Max-Age=0; Path=/")
            cm.setCookie("https://www.aula.dk", "Csrfp-Token=; Max-Age=0; Path=/")
            cm.flush()
        } catch (_: Throwable) {
        }
    }

    fun executeJsonRequest(args: JSONObject): JSONObject {
        val url = args.optString("url", "")
        val method = args.optString("method", "GET").uppercase(Locale.ROOT)
        val body = if (args.isNull("body")) null else args.optString("body", "")
        val attachToken = args.optBoolean("attachAulaToken", false)
        val forceRefreshAulaToken = args.optBoolean("forceRefreshAulaToken", false)
        val followRedirects = args.optBoolean("followRedirects", true)
        val sessionKey = args.optString("sessionKey", "").trim()
        val headersObj = args.optJSONObject("headers")
        val headers = mutableMapOf<String, String>()
        if (headersObj != null) {
            val keys = headersObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                headers[k] = headersObj.optString(k, "")
            }
        }

        val res = performTextRequest(
            url,
            method,
            headers,
            body,
            attachToken,
            allowRetry = true,
            sessionKey = sessionKey,
            followRedirects = followRedirects,
            forceRefreshAulaToken = forceRefreshAulaToken
        )
        return JSONObject().apply {
            put("status", res.status)
            put("body", res.bodyText)
            if (res.headers.isNotEmpty()) {
                put("headers", JSONObject(res.headers))
            }
        }
    }

    fun performTextRequest(
        rawUrl: String,
        method: String = "GET",
        customHeaders: Map<String, String> = emptyMap(),
        body: String? = null,
        attachAulaToken: Boolean = false,
        allowRetry: Boolean = true,
        sessionKey: String = "",
        followRedirects: Boolean = true,
        forceRefreshAulaToken: Boolean = false
    ): HttpResult {
        if (!isAllowedUrl(rawUrl)) {
            return HttpResult(403, """{"error":"Domain not in Taskero Aula allowlist"}""")
        }

        val binRes = performBinaryRequest(
            rawUrl,
            method,
            customHeaders,
            body,
            attachAulaToken,
            sessionKey,
            followRedirects,
            forceRefreshAulaToken
        )
        if ((binRes.status == 401 || binRes.status == 403) &&
            allowRetry &&
            attachAulaToken &&
            store.getAuthMode() == "oauth"
        ) {
            clearStaleAulaCookies()
            if (!store.renewAccessToken(force = true).isNullOrBlank()) {
                return performTextRequest(
                    rawUrl,
                    method,
                    customHeaders,
                    body,
                    attachAulaToken = true,
                    allowRetry = false,
                    sessionKey = sessionKey,
                    followRedirects = followRedirects,
                    forceRefreshAulaToken = false
                )
            }
        }
        return HttpResult(binRes.status, String(binRes.bytes, Charsets.UTF_8), binRes.headers)
    }

    fun downloadAllowlistedBytes(rawUrl: String): Pair<Int, ByteArray> {
        if (!isAllowedUrl(rawUrl)) return 403 to ByteArray(0)
        val isAulaHost = try {
            URL(rawUrl).host.lowercase(Locale.ROOT).endsWith("aula.dk")
        } catch (_: Exception) {
            false
        }
        val res = performBinaryRequest(
            rawUrl = rawUrl,
            method = "GET",
            customHeaders = emptyMap(),
            body = null,
            attachAulaToken = isAulaHost
        )
        if ((res.status == 401 || res.status == 403) && isAulaHost && store.getAuthMode() == "oauth") {
            clearStaleAulaCookies()
            if (!store.renewAccessToken(force = true).isNullOrBlank()) {
                val retry = performBinaryRequest(rawUrl, "GET", emptyMap(), null, attachAulaToken = true)
                return retry.status to retry.bytes
            }
        }
        return res.status to res.bytes
    }

    private fun performBinaryRequest(
        rawUrl: String,
        method: String,
        customHeaders: Map<String, String>,
        body: String?,
        attachAulaToken: Boolean,
        sessionKey: String = "",
        followRedirects: Boolean = true,
        forceRefreshAulaToken: Boolean = false
    ): BinaryResult {
        var currentUrl = rawUrl
        var currentMethod = method
        var currentBody = body
        try {
            for (hop in 0..MAX_REDIRECT_HOPS) {
                if (!isAllowedUrl(currentUrl)) {
                    return BinaryResult(403, """{"error":"Redirect target not in Taskero Aula allowlist"}""".toByteArray(Charsets.UTF_8))
                }
                val parsed = URL(currentUrl)
                val host = parsed.host.lowercase(Locale.ROOT)
                val isCoreAulaApi = host == "www.aula.dk" || host == "app-private.aula.dk"
                val isTaskeroBackend = host == "taskero.dk" || host.endsWith(".taskero.dk")

                var targetUrl = currentUrl
                if (!isTaskeroBackend && attachAulaToken && isCoreAulaApi && store.getAuthMode() == "oauth") {
                    val token = if (forceRefreshAulaToken && hop == 0) {
                        clearStaleAulaCookies()
                        store.renewAccessToken(force = true) ?: store.ensureValidAccessToken()
                    } else {
                        store.ensureValidAccessToken()
                    }
                    if (!token.isNullOrBlank() && !targetUrl.contains("access_token=")) {
                        val sep = if (targetUrl.contains("?")) "&" else "?"
                        targetUrl = "${targetUrl}${sep}access_token=${URLEncoder.encode(token, "UTF-8")}"
                    }
                }

                val useScopedJar = sessionKey.isNotEmpty() && !isTaskeroBackend
                val cm = if (!isTaskeroBackend && !useScopedJar) CookieManager.getInstance() else null
                val cookieHeader = if (useScopedJar) {
                    scopedCookies[sessionKey]?.entries?.takeIf { it.isNotEmpty() }
                        ?.joinToString("; ") { "${it.key}=${it.value}" }
                } else {
                    cm?.getCookie(targetUrl)
                }

                var conn: HttpURLConnection? = null
                try {
                    conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                        requestMethod = currentMethod
                        connectTimeout = 20_000
                        readTimeout = 25_000
                        instanceFollowRedirects = false
                        setRequestProperty("User-Agent", BROWSER_UA)
                        if (!cookieHeader.isNullOrBlank()) {
                            setRequestProperty("Cookie", cookieHeader)
                            val csrf = extractCookieValue(cookieHeader, "Csrfp-Token")
                            if (!csrf.isNullOrBlank() && isCoreAulaApi) setRequestProperty("csrfp-token", csrf)
                        }
                        for ((k, v) in customHeaders) {
                            if (isCoreAulaApi && k.equals("Authorization", ignoreCase = true)) continue
                            if (isTaskeroBackend && hop > 0 && k.equals("Authorization", ignoreCase = true)) continue
                            setRequestProperty(k, v)
                        }
                        if (currentMethod == "POST") {
                            doOutput = true
                            if (customHeaders.keys.none { it.equals("Content-Type", ignoreCase = true) }) {
                                setRequestProperty("Content-Type", "application/json")
                            }
                        }
                    }

                    if (currentMethod == "POST") {
                        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(currentBody ?: "") }
                    }

                    val status = conn.responseCode
                    val setCookies = conn.headerFields["Set-Cookie"] ?: conn.headerFields["set-cookie"]
                    if (setCookies != null && !isTaskeroBackend) {
                        if (useScopedJar) {
                            val jar = scopedCookies.computeIfAbsent(sessionKey) { ConcurrentHashMap() }
                            for (cookie in setCookies) {
                                val nv = cookie.substringBefore(";").trim()
                                val eq = nv.indexOf('=')
                                if (eq > 0) jar[nv.substring(0, eq).trim()] = nv.substring(eq + 1).trim()
                            }
                        } else if (cm != null) {
                            for (cookie in setCookies) cm.setCookie(targetUrl, cookie)
                            cm.flush()
                        }
                    }

                    val location = conn.getHeaderField("Location")
                    val isRedirect = followRedirects &&
                        status in intArrayOf(301, 302, 303, 307, 308) &&
                        !location.isNullOrBlank()
                    if (isRedirect) {
                        try { (if (status in 200..399) conn.inputStream else conn.errorStream)?.close() } catch (_: Exception) {}
                        if (hop >= MAX_REDIRECT_HOPS) {
                            return BinaryResult(599, """{"error":"Too many redirects"}""".toByteArray(Charsets.UTF_8))
                        }
                        val nextUrl = resolveAllowedRedirectUrl(currentUrl, location!!)
                            ?: return BinaryResult(403, """{"error":"Redirect target not in Taskero Aula allowlist"}""".toByteArray(Charsets.UTF_8))
                        if (status == 303 || ((status == 301 || status == 302) && currentMethod == "POST")) {
                            currentMethod = "GET"
                            currentBody = null
                        }
                        currentUrl = nextUrl
                        continue
                    }

                    val stream = if (status in 200..399) conn.inputStream else conn.errorStream
                    val bytes = if (stream != null) {
                        val buf = ByteArrayOutputStream()
                        stream.use { input ->
                            val chunk = ByteArray(8192)
                            while (true) {
                                val n = input.read(chunk)
                                if (n <= 0) break
                                buf.write(chunk, 0, n)
                            }
                        }
                        buf.toByteArray()
                    } else {
                        ByteArray(0)
                    }
                    val outHeaders = mutableMapOf<String, String>()
                    if (!location.isNullOrBlank()) outHeaders["location"] = location
                    return BinaryResult(status, bytes, outHeaders)
                } finally {
                    conn?.disconnect()
                }
            }
            return BinaryResult(599, """{"error":"Too many redirects"}""".toByteArray(Charsets.UTF_8))
        } catch (err: Exception) {
            val msg = JSONObject().put("error", err.message ?: "Network error").toString()
            return BinaryResult(599, msg.toByteArray(Charsets.UTF_8))
        }
    }

    private fun extractCookieValue(cookieHeader: String, name: String): String? {
        for (part in cookieHeader.split(";")) {
            val trimmed = part.trim()
            if (trimmed.startsWith("$name=")) {
                return trimmed.substring(name.length + 1)
            }
        }
        return null
    }
}
