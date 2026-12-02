package dk.taskero.app

import java.util.Locale

/** Pure URL & broker bounce detection helpers for MitID / NemLog-in upstream outages. */
internal object MitIdOutageDetector {
    private val NEMLOGIN_PAGE_HOSTS = setOf("nemlog-in.mitid.dk", "www.mitid.dk", "mitid.dk")
    private val NON_OUTAGE_ERROR_VALUES = setOf(
        "0", "false", "none", "null", "cancelled", "canceled", "user_cancelled", "user_canceled", "aborted"
    )
    private val ERROR_SEGMENT_RE = Regex("(?:^|/)(?:error|fejl)(?:/|$)")

    fun isNemLogInPageUrl(rawUrl: String?): Boolean {
        val url = rawUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        val parts = MitIdAppSwitchHelper.parseUri(url) ?: return false
        if (parts.scheme != "https" && parts.scheme != "http") return false
        val host = parts.host.substringBefore(':')
        if (host == "appswitch.mitid.dk" || host.endsWith(".appswitch.mitid.dk") ||
            MitIdAppSwitchHelper.isMitIdAppSwitchUrl(url)
        ) return false
        return host in NEMLOGIN_PAGE_HOSTS || host.endsWith(".nemlog-in.mitid.dk")
    }

    fun isMitIdOutageHost(rawUrl: String?): Boolean {
        val parts = MitIdAppSwitchHelper.parseUri(rawUrl?.trim().orEmpty()) ?: return false
        if (parts.scheme != "https" && parts.scheme != "http") return false
        val host = parts.host.substringBefore(':')
        return host == "mitid.dk" || host.endsWith(".mitid.dk") ||
            host == "nemlog-in.dk" || host.endsWith(".nemlog-in.dk") ||
            host == "unilogin.dk" || host.endsWith(".unilogin.dk")
    }

    fun isMitIdOutageHttpError(rawUrl: String?, statusCode: Int, isMainFrame: Boolean = true): Boolean {
        if (statusCode < 500 || !isMitIdOutageHost(rawUrl)) return false
        if (isMainFrame) return true
        val path = MitIdAppSwitchHelper.parseUri(rawUrl?.trim().orEmpty())?.path?.lowercase(Locale.ROOT).orEmpty()
        return !path.endsWith(".ico") && !path.endsWith(".png") && !path.endsWith(".jpg") &&
            !path.endsWith(".svg") && !path.endsWith(".css") && !path.endsWith(".woff2")
    }

    fun isMitIdUpstreamErrorUrl(rawUrl: String?): Boolean {
        val url = rawUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        val parts = MitIdAppSwitchHelper.parseUri(url) ?: return false
        if (parts.scheme != "https" && parts.scheme != "http") return false
        val host = parts.host.substringBefore(':')
        val isMitId = host in NEMLOGIN_PAGE_HOSTS || host.endsWith(".nemlog-in.mitid.dk") ||
            host == "nemlog-in.dk" || host.endsWith(".nemlog-in.dk") ||
            host == "appswitch.mitid.dk" || host.endsWith(".appswitch.mitid.dk")
        val isBroker = host == "broker.unilogin.dk" || host.endsWith(".unilogin.dk")
        if (!isMitId && !isBroker) return false
        if (ERROR_SEGMENT_RE.containsMatchIn(parts.path.lowercase(Locale.ROOT))) return true
        val err = (MitIdAppSwitchHelper.queryParam(parts.query, "error", true)
            ?: MitIdAppSwitchHelper.queryParam(parts.query, "error_code", true)
            ?: MitIdAppSwitchHelper.queryParam(parts.query, "errorcode", true))?.trim()?.lowercase(Locale.ROOT)
        return !err.isNullOrEmpty() && err !in NON_OUTAGE_ERROR_VALUES
    }

    fun shouldSurfaceOutageWarningAfterBrokerReturn(
        visitedNemLogIn: Boolean,
        landedUrl: String?,
        elapsedMs: Long
    ): Boolean {
        if (!visitedNemLogIn || elapsedMs < 0L || elapsedMs > 60_000L) return false
        val url = landedUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        val parts = MitIdAppSwitchHelper.parseUri(url) ?: return false
        if (parts.scheme != "https" && parts.scheme != "http") return false
        if (MitIdAppSwitchHelper.queryParam(parts.query, "code") != null) return false
        val host = parts.host.substringBefore(':')
        val lowPath = parts.path.lowercase(Locale.ROOT)
        if (host == "www.aula.dk" || host == "app-private.aula.dk") return false
        if (host == "broker.unilogin.dk" || host.endsWith(".unilogin.dk")) {
            if (lowPath.contains("post-broker-login") || lowPath.contains("first-broker-login") ||
                lowPath.contains("required-action")
            ) return false
            return lowPath.isEmpty() || lowPath == "/" || lowPath.contains("/protocol/saml") ||
                lowPath.contains("/protocol/openid-connect/auth") || lowPath.contains("/login-actions/authenticate") ||
                lowPath.contains("/login-actions/restart") || lowPath.contains("/broker/nemlogin3/endpoint") ||
                isMitIdUpstreamErrorUrl(url)
        }
        if (host == "login.aula.dk") {
            if (lowPath.contains("saml2-acs.php")) return false
            return lowPath.isEmpty() || lowPath == "/" || lowPath.contains("authorize.php") ||
                lowPath.contains("loginuserpass") || lowPath.contains("discoresp.php") ||
                lowPath.contains("/login") || isMitIdUpstreamErrorUrl(url)
        }
        return false
    }
}
