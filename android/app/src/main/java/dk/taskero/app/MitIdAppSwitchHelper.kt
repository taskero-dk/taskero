package dk.taskero.app

import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Locale

sealed class MitIdWebNavAction {
    object SwallowReturnLink : MitIdWebNavAction()
    data class CompleteOAuth(val callbackUrl: String) : MitIdWebNavAction()
    data class LaunchMitIdApp(val appSwitchUrl: String, val fallbackUrl: String?) : MitIdWebNavAction()
    object SwallowUnsupportedAppSwitch : MitIdWebNavAction()
    data class LoadInWebView(val url: String) : MitIdWebNavAction()
    object AllowInWebView : MitIdWebNavAction()
    data class LaunchExternalIntent(val rawUrl: String) : MitIdWebNavAction()
}

interface SanitizableIntentAdapter {
    val packageName: String?
    val scheme: String?
    val dataUriString: String?
    val browserFallbackUrl: String?
    fun addBrowsableCategory()
    fun clearComponent()
    fun clearSelector()
    fun addNewTaskFlag()
}

sealed class ExternalIntentDecision {
    object LaunchSanitizedIntent : ExternalIntentDecision()
    data class LoadFallbackInWebView(val fallbackUrl: String) : ExternalIntentDecision()
    object Reject : ExternalIntentDecision()
}

internal data class ParsedUri(val scheme: String, val authorityPath: String, val host: String, val path: String, val query: String, val fragment: String)
private data class ParsedIntent(val innerUrl: String, val pkg: String?, val fallback: String?)

/** Pure MitID app-switch URL parsing, intent sanitization, and deep-link routing helper. */
object MitIdAppSwitchHelper {
    const val TASKERO_RETURN_SCHEME = "taskero"
    const val TASKERO_RETURN_HOST = "mitid-return"
    const val TASKERO_RETURN_PATH = "/mitid-return"
    const val TASKERO_RETURN_URL = "https://taskero.dk/mitid-return"
    const val ACTION_MITID_RETURN = "dk.taskero.app.ACTION_MITID_RETURN"
    const val EXTRA_MITID_RETURN_URI = "mitid_return_uri"
    const val NEMLOGIN_LOAD_TIMEOUT_MS = 12_000L
    const val MITID_OUTAGE_WARNING_MESSAGE =
        "MitID / NemLog-in svarer langsomt eller har driftsforstyrrelser lige nu — tjek digitaliser.dk/da/artikler/mitid og prøv igen om lidt."

    val MITID_PACKAGES = listOf("dk.mitid.app.android", "dk.mitid.codeapp.android")
    val CHROME_PACKAGES = listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary")
    val ALLOWED_EXTERNAL_SCHEMES = setOf("https", "intent", "mitid", "mitid-app", "dk.mitid.app.android", "dk.mitid.codeapp.android")
    val ALLOWED_PARSED_INTENT_SCHEMES = setOf("https", "mitid", "mitid-app", "dk.mitid.app.android", "dk.mitid.codeapp.android")
    val ALLOWED_UI_EXTERNAL_SCHEMES = setOf("http", "https", "mailto", "tel", "sms", "smsto", "mobilepay")

    private val TASKERO_RETURN_HTTPS_HOSTS = setOf("taskero.dk", "www.taskero.dk")
    private val CALLBACK_KEYS = setOf(
        "returnurl", "return_url", "redirecturl", "redirect_url",
        "callbackurl", "callback_url", "appswitch", "app_switch", "returnappurl", "return_app_url"
    )
    private val IN_APP_AUTH_HOSTS = setOf(
        "login.aula.dk", "www.aula.dk", "broker.unilogin.dk", "nemlog-in.mitid.dk", "www.mitid.dk", "mitid.dk"
    )

    fun normalizeAuthMode(extraMode: String?): String =
        if (extraMode == "cookie") "cookie" else "oauth"

    fun normalizeAuthWebViewUserAgent(rawUa: String): String =
        rawUa.replace(Regex(";\\s*wv\\b"), "").replace(Regex("\\bVersion/\\d+\\.\\d+\\s+"), "")

    fun isAllowedExternalScheme(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        val colon = trimmed.indexOf(':')
        if (colon <= 0) return false
        return trimmed.substring(0, colon).lowercase(Locale.ROOT) in ALLOWED_EXTERNAL_SCHEMES
    }

    fun isAllowedUiExternalUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty() || isTaskeroSchemeUri(trimmed)) return false
        val colon = trimmed.indexOf(':')
        if (colon <= 0) return false
        return trimmed.substring(0, colon).lowercase(Locale.ROOT) in ALLOWED_UI_EXTERNAL_SCHEMES
    }

    fun isSafeHttpsFallbackUrl(candidate: String?): Boolean {
        val url = candidate?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        if (isMitIdAppSwitchUrl(url)) return false
        return try {
            val u = URL(url)
            if (!u.protocol.equals("https", ignoreCase = true)) return false
            if (!u.userInfo.isNullOrEmpty()) return false
            val host = u.host.lowercase(Locale.ROOT).trim().removePrefix("[").removeSuffix("]").trimEnd('.')
            if (host.isBlank()) return false
            !isLocalOrPrivateHost(host)
        } catch (_: Exception) {
            false
        }
    }

    fun isAllowedAuthFallbackUrl(candidate: String?): Boolean = isSafeHttpsFallbackUrl(candidate)

    private fun isLocalOrPrivateHost(host: String): Boolean {
        if (host == "localhost" || host.endsWith(".localhost")) return true
        if (host == "0.0.0.0" || host == "::1" || host == "::" || host == "0:0:0:0:0:0:0:1") return true
        if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.")) {
            return true
        }
        if (Regex("^172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+$").matches(host)) return true
        if (host.contains(':')) {
            if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd") ||
                host.startsWith("::ffff:127.") || host.startsWith("::ffff:10.") ||
                host.startsWith("::ffff:192.168.") || host.startsWith("::ffff:169.254.")
            ) {
                return true
            }
        }
        return false
    }

    fun sanitizeExternalIntent(adapter: SanitizableIntentAdapter): ExternalIntentDecision {
        adapter.addBrowsableCategory()
        adapter.clearComponent()
        adapter.clearSelector()
        adapter.addNewTaskFlag()

        val fallback = adapter.browserFallbackUrl?.trim()?.takeIf { isSafeHttpsFallbackUrl(it) }
        val pkg = adapter.packageName?.lowercase(Locale.ROOT)
        if (pkg != null && pkg in CHROME_PACKAGES) {
            return if (fallback != null) ExternalIntentDecision.LoadFallbackInWebView(fallback)
            else ExternalIntentDecision.Reject
        }
        val parsedScheme = adapter.scheme?.lowercase(Locale.ROOT)
        if (pkg != null && pkg in MITID_PACKAGES && (parsedScheme == null || parsedScheme in ALLOWED_PARSED_INTENT_SCHEMES)) {
            return ExternalIntentDecision.LaunchSanitizedIntent
        }
        if (parsedScheme == null || parsedScheme !in ALLOWED_PARSED_INTENT_SCHEMES) {
            return ExternalIntentDecision.Reject
        }
        if (parsedScheme == "https" && pkg !in MITID_PACKAGES && !isSafeHttpsFallbackUrl(adapter.dataUriString)) {
            return if (fallback != null) ExternalIntentDecision.LoadFallbackInWebView(fallback)
            else ExternalIntentDecision.Reject
        }
        return ExternalIntentDecision.LaunchSanitizedIntent
    }

    fun buildAppswitchUrl(ticket: String): String? =
        if (ticket.isBlank()) null
        else "https://appswitch.mitid.dk?ticket=${encodeUtf8(ticket)}&returnUrl=${encodeUtf8(TASKERO_RETURN_URL)}"

    fun isTaskeroReturnUri(rawUrl: String?): Boolean {
        val parts = parseUri(rawUrl?.trim().orEmpty()) ?: return false
        if (parts.scheme == TASKERO_RETURN_SCHEME && parts.host == TASKERO_RETURN_HOST) return true
        if (parts.scheme == "https" && parts.host in TASKERO_RETURN_HTTPS_HOSTS) {
            val lowPath = parts.path.lowercase()
            return lowPath == TASKERO_RETURN_PATH || lowPath.startsWith("$TASKERO_RETURN_PATH/")
        }
        return false
    }

    fun isTaskeroSchemeUri(rawUrl: String?): Boolean =
        rawUrl?.trim()?.lowercase()?.startsWith("$TASKERO_RETURN_SCHEME://") == true

    fun isMitIdAppSwitchUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return false
        if (trimmed.lowercase().startsWith("intent://")) {
            val intent = parseIntent(trimmed) ?: return false
            return intent.pkg in MITID_PACKAGES || isMitIdAppSwitchUrl(intent.innerUrl)
        }
        val parts = parseUri(trimmed) ?: return false
        return parts.scheme == "mitid-app" || parts.scheme == "mitid" ||
            parts.host == "appswitch.mitid.dk" || parts.host.endsWith(".appswitch.mitid.dk") ||
            parts.host == "appswitchmitid.page.link" || parts.host.endsWith(".appswitchmitid.page.link") ||
            ((parts.host == "www.mitid.dk" || parts.host == "mitid.dk") && parts.path.lowercase().startsWith("/mitid-app"))
    }

    fun extractAndRewriteMitIdAppSwitchUrl(rawUrl: String): String? =
        extractInternal(rawUrl.trim(), 0)

    fun extractIntentFallbackUrl(rawUrl: String): String? {
        val trimmed = rawUrl.trim()
        if (trimmed.lowercase().startsWith("intent://")) {
            val parsed = parseIntent(trimmed) ?: return null
            return parsed.fallback?.trim()?.takeIf { isSafeHttpsFallbackUrl(it) }
                ?: extractIntentFallbackUrl(parsed.innerUrl)
        }
        val parts = parseUri(trimmed) ?: return null
        if (parts.host == "appswitchmitid.page.link" || parts.host.endsWith(".appswitchmitid.page.link")) {
            return queryParam(parts.query, "afl")?.trim()?.takeIf { isSafeHttpsFallbackUrl(it) }
        }
        return null
    }

    fun rewriteCallbackParamsForTaskero(rawUrl: String): String {
        val parts = parseUri(rawUrl.trim()) ?: return rawUrl
        if (parts.authorityPath.isBlank() && parts.query.isBlank()) return rawUrl
        val encodedReturn = encodeUtf8(TASKERO_RETURN_URL)
        val pairs = if (parts.query.isNotBlank()) parts.query.split('&').filter { it.isNotEmpty() } else emptyList()
        var hasCallback = false
        val updated = pairs.map { pair ->
            val key = pair.substringBefore('=')
            if (key.lowercase() in CALLBACK_KEYS) {
                hasCallback = true
                "$key=$encodedReturn"
            } else pair
        }.toMutableList()
        if (!hasCallback) updated.add("returnUrl=$encodedReturn")
        val queryPart = if (updated.isEmpty()) "" else "?${updated.joinToString("&")}"
        return "${parts.scheme}://${parts.authorityPath}$queryPart${parts.fragment}"
    }

    fun classifyWebNavigation(rawUrl: String, isPortalMode: Boolean, oauthRedirectUri: String): MitIdWebNavAction {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return MitIdWebNavAction.AllowInWebView
        if (isTaskeroReturnUri(trimmed) || isTaskeroSchemeUri(trimmed)) return MitIdWebNavAction.SwallowReturnLink
        if (trimmed.lowercase().startsWith("intent://")) {
            val parsed = parseIntent(trimmed)
            if (parsed != null && isTaskeroReturnUri(parsed.innerUrl)) return MitIdWebNavAction.SwallowReturnLink
        }
        if (!isPortalMode && trimmed.startsWith(oauthRedirectUri)) return MitIdWebNavAction.CompleteOAuth(trimmed)

        extractAndRewriteMitIdAppSwitchUrl(trimmed)?.let {
            return MitIdWebNavAction.LaunchMitIdApp(it, extractIntentFallbackUrl(trimmed))
        }
        if (isMitIdAppSwitchUrl(trimmed)) return MitIdWebNavAction.SwallowUnsupportedAppSwitch

        extractBrowserWrappedUrl(trimmed)?.let { wrapped ->
            if (isTaskeroReturnUri(wrapped) || isTaskeroSchemeUri(wrapped)) return MitIdWebNavAction.SwallowReturnLink
            if (!isPortalMode && wrapped.startsWith(oauthRedirectUri)) return MitIdWebNavAction.CompleteOAuth(wrapped)
            extractAndRewriteMitIdAppSwitchUrl(wrapped)?.let {
                return MitIdWebNavAction.LaunchMitIdApp(it, extractIntentFallbackUrl(trimmed))
            }
            return if (safeInAppUrl(wrapped) != null) MitIdWebNavAction.LoadInWebView(wrapped)
            else MitIdWebNavAction.SwallowUnsupportedAppSwitch
        }
        if (isBrowserTargetUrl(trimmed)) return MitIdWebNavAction.SwallowUnsupportedAppSwitch

        val low = trimmed.lowercase()
        return if (low.startsWith("http://") || low.startsWith("https://") || low.startsWith("about:")) {
            MitIdWebNavAction.AllowInWebView
        } else {
            MitIdWebNavAction.LaunchExternalIntent(trimmed)
        }
    }

    private fun extractInternal(rawUrl: String, depth: Int): String? {
        if (rawUrl.isEmpty() || depth > 4) return null
        if (rawUrl.lowercase().startsWith("intent://")) {
            val parsed = parseIntent(rawUrl) ?: return null
            return extractInternal(parsed.innerUrl, depth + 1)
                ?: if (parsed.pkg in MITID_PACKAGES) rewriteCallbackParamsForTaskero(parsed.innerUrl) else null
        }
        val parts = parseUri(rawUrl) ?: return null
        if (parts.host == "appswitchmitid.page.link" || parts.host.endsWith(".appswitchmitid.page.link")) {
            return queryParam(parts.query, "link")?.let { extractInternal(it, depth + 1) }
        }
        if (parts.scheme == "mitid-app" || parts.scheme == "mitid") {
            return rewriteCallbackParamsForTaskero(rawUrl)
        }
        val isAppswitch = parts.host == "appswitch.mitid.dk" || parts.host.endsWith(".appswitch.mitid.dk")
        val isMitIdPath = (parts.host == "www.mitid.dk" || parts.host == "mitid.dk") && parts.path.lowercase().startsWith("/mitid-app")
        return if ((isAppswitch || isMitIdPath) && parts.query.isNotBlank()) rewriteCallbackParamsForTaskero(rawUrl) else null
    }

    private fun isBrowserTargetUrl(rawUrl: String): Boolean {
        val low = rawUrl.lowercase()
        if (low.startsWith("googlechrome://") || low.startsWith("googlechromes://") || low.startsWith("android-app://com.android.chrome")) return true
        return low.startsWith("intent://") && parseIntent(rawUrl)?.pkg?.lowercase() in CHROME_PACKAGES
    }

    private fun extractBrowserWrappedUrl(rawUrl: String): String? {
        val low = rawUrl.lowercase()
        if (low.startsWith("intent://")) {
            val parsed = parseIntent(rawUrl) ?: return null
            if (parsed.pkg?.lowercase() !in CHROME_PACKAGES) return null
            val innerLow = parsed.innerUrl.lowercase()
            return if (innerLow.startsWith("googlechrome://") || innerLow.startsWith("googlechromes://")) {
                extractBrowserWrappedUrl(parsed.innerUrl) ?: parsed.fallback
            } else parsed.innerUrl
        }
        if (low.startsWith("googlechrome://") || low.startsWith("googlechromes://")) {
            val parts = parseUri(rawUrl) ?: return null
            queryParam(parts.query, "url")?.let { return it }
            if (parts.authorityPath.isNotBlank() && parts.host != "navigate") {
                val q = if (parts.query.isNotBlank()) "?${parts.query}" else ""
                return "https://${parts.authorityPath}$q${parts.fragment}"
            }
        }
        return null
    }

    private fun safeInAppUrl(candidate: String?): String? {
        val url = candidate?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val parts = parseUri(url) ?: return null
        return if (parts.scheme == "https" && !isMitIdAppSwitchUrl(url) && parts.host in IN_APP_AUTH_HOSTS) url else null
    }

    private fun parseIntent(rawUrl: String): ParsedIntent? {
        if (!rawUrl.lowercase().startsWith("intent://")) return null
        val idx = rawUrl.indexOf("#Intent;")
        val body = if (idx >= 0) rawUrl.substring(9, idx) else rawUrl.substring(9)
        val meta = if (idx >= 0) rawUrl.substring(idx + 8) else ""
        var scheme = "https"
        var pkg: String? = null
        var fallback: String? = null
        for (token in meta.split(';')) {
            when {
                token.startsWith("scheme=") -> token.substring(7).takeIf { it.isNotBlank() }?.let { scheme = it }
                token.startsWith("package=") -> pkg = token.substring(8).takeIf { it.isNotBlank() }
                token.startsWith("S.browser_fallback_url=") -> fallback = decodeUtf8(token.substring(23))
            }
        }
        return ParsedIntent("$scheme://$body", pkg, fallback)
    }

    internal fun parseUri(rawUrl: String): ParsedUri? {
        val sep = rawUrl.indexOf("://")
        if (sep <= 0) return null
        val scheme = rawUrl.substring(0, sep).lowercase()
        val rest = rawUrl.substring(sep + 3)
        val fragIdx = rest.indexOf('#')
        val fragment = if (fragIdx >= 0) rest.substring(fragIdx) else ""
        val noFrag = if (fragIdx >= 0) rest.substring(0, fragIdx) else rest
        val qIdx = noFrag.indexOf('?')
        val authorityPath = if (qIdx >= 0) noFrag.substring(0, qIdx) else noFrag
        val query = if (qIdx >= 0) noFrag.substring(qIdx + 1) else ""
        val slashIdx = authorityPath.indexOf('/')
        val host = (if (slashIdx >= 0) authorityPath.substring(0, slashIdx) else authorityPath).lowercase()
        val path = if (slashIdx >= 0) authorityPath.substring(slashIdx) else ""
        return ParsedUri(scheme, authorityPath, host, path, query, fragment)
    }

    fun isNemLogInPageUrl(rawUrl: String?): Boolean = MitIdOutageDetector.isNemLogInPageUrl(rawUrl)

    fun isMitIdOutageHost(rawUrl: String?): Boolean = MitIdOutageDetector.isMitIdOutageHost(rawUrl)

    fun isMitIdOutageHttpError(rawUrl: String?, statusCode: Int, isMainFrame: Boolean = true): Boolean =
        MitIdOutageDetector.isMitIdOutageHttpError(rawUrl, statusCode, isMainFrame)

    fun isMitIdUpstreamErrorUrl(rawUrl: String?): Boolean = MitIdOutageDetector.isMitIdUpstreamErrorUrl(rawUrl)

    fun shouldSurfaceOutageWarningAfterBrokerReturn(visitedNemLogIn: Boolean, landedUrl: String?, elapsedMs: Long): Boolean =
        MitIdOutageDetector.shouldSurfaceOutageWarningAfterBrokerReturn(visitedNemLogIn, landedUrl, elapsedMs)

    internal fun queryParam(rawQuery: String, key: String, ignoreCase: Boolean = false): String? {
        for (pair in rawQuery.split('&')) {
            val eq = pair.indexOf('=')
            if (eq > 0 && pair.substring(0, eq).equals(key, ignoreCase)) {
                decodeUtf8(pair.substring(eq + 1)).takeIf { it.isNotBlank() }?.let { return it }
            }
        }
        return null
    }

    private fun encodeUtf8(value: String): String = URLEncoder.encode(value, StandardCharsets.UTF_8.name())
    private fun decodeUtf8(value: String): String = runCatching { URLDecoder.decode(value, StandardCharsets.UTF_8.name()) }.getOrDefault(value)
}
