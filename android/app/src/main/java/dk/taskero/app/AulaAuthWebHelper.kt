package dk.taskero.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.util.Locale

class KeepAliveAuthWebView(context: Context, private val isDone: () -> Boolean) : WebView(context) {
    override fun onWindowVisibilityChanged(visibility: Int) {
        if (visibility != View.VISIBLE && !isDone()) {
            super.onWindowVisibilityChanged(View.VISIBLE)
        } else {
            super.onWindowVisibilityChanged(visibility)
        }
    }
}

/** 1s periodic pulse keeping WebView timers active while MitID app is in the foreground. */
class WebViewKeepAlivePulse(
    private val webView: WebView,
    private val isActive: () -> Boolean
) {
    private val handler = Handler(Looper.getMainLooper())
    @Volatile private var running = false

    private val tick = object : Runnable {
        override fun run() {
            if (!running || !isActive()) {
                running = false
                return
            }
            webView.onResume()
            webView.resumeTimers()
            handler.postDelayed(this, 1000L)
        }
    }

    fun start() {
        if (!isActive()) return
        running = true
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, 1000L)
    }

    fun stop() {
        running = false
        handler.removeCallbacksAndMessages(null)
    }
}

object AulaAuthWebHelper {
    private const val RETURN_WAKEUP_JS =
        "try{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));}catch(e){}"

    fun configureWebView(
        wv: WebView,
        isPortalMode: () -> Boolean,
        isCompleted: () -> Boolean,
        onOAuthCallback: (Uri) -> Unit,
        onPortalLoaded: () -> Unit,
        onExternalMitId: (appSwitchUrl: String, fallbackUrl: String?) -> Unit,
        onMitIdReturn: () -> Unit = {},
        outageWatchdog: MitIdOutageWatchdog? = null
    ) {
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(wv, true)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = AulaHttpBridge.BROWSER_UA
        }
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                val handled = handleNavigationUrl(
                    view = view,
                    url = url,
                    isPortalMode = isPortalMode(),
                    onOAuthCallback = onOAuthCallback,
                    onExternalMitId = onExternalMitId,
                    onMitIdReturn = onMitIdReturn
                )
                if (!handled) outageWatchdog?.onNavigationUrl(url)
                return handled
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                outageWatchdog?.onPageStarted(url)
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                outageWatchdog?.onPageFinished(url)
                if (isPortalMode() && !isCompleted() && url.startsWith("https://www.aula.dk/")) {
                    onPortalLoaded()
                }
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                super.onReceivedHttpError(view, request, errorResponse)
                outageWatchdog?.onHttpError(
                    url = request.url?.toString(),
                    statusCode = errorResponse.statusCode,
                    isMainFrame = request.isForMainFrame
                )
            }
        }
    }

    fun isMitIdAppSwitchUrl(url: String): Boolean =
        MitIdAppSwitchHelper.isMitIdAppSwitchUrl(url)

    fun extractMitIdAppSwitchUriString(rawUrl: String): String? =
        MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(rawUrl)

    fun dispatchReturnWakeupJs(wv: WebView) {
        val current = wv.url ?: return
        if (MitIdAppSwitchHelper.isTaskeroReturnUri(current) || MitIdAppSwitchHelper.isTaskeroSchemeUri(current)) return
        wv.evaluateJavascript(RETURN_WAKEUP_JS, null)
    }

    fun wakeAuthWebViewAfterMitIdReturn(
        wv: WebView,
        isWebMode: Boolean,
        isPortalMode: Boolean,
        isCompleted: Boolean,
        onProbePortal: () -> Unit
    ) {
        wv.onResume()
        wv.resumeTimers()
        if (!isWebMode) return
        wv.requestFocus()
        dispatchReturnWakeupJs(wv)
        if (isPortalMode && !isCompleted && wv.url?.startsWith("https://www.aula.dk/") == true) {
            onProbePortal()
        }
    }

    fun launchMitIdWithKeepAlive(context: Context, appSwitchUrl: String?): Boolean {
        MitIdKeepAliveService.start(context)
        val launched = launchExternalMitIdApp(context, appSwitchUrl)
        if (!launched) MitIdKeepAliveService.stop(context)
        return launched
    }

    fun handleWebViewMitIdSwitch(
        context: Context,
        wv: WebView,
        appSwitchUrl: String,
        fallbackUrl: String?
    ) {
        if (!launchMitIdWithKeepAlive(context, appSwitchUrl)) {
            if (MitIdAppSwitchHelper.isSafeHttpsFallbackUrl(fallbackUrl)) {
                wv.loadUrl(fallbackUrl!!.trim())
            } else {
                android.widget.Toast.makeText(
                    context,
                    "MitID-appen ikke fundet — fortsætter i browser",
                    android.widget.Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    fun handleNavigationUrl(
        view: WebView,
        url: String,
        isPortalMode: Boolean,
        onOAuthCallback: (Uri) -> Unit,
        onExternalMitId: (appSwitchUrl: String, fallbackUrl: String?) -> Unit,
        onMitIdReturn: () -> Unit = {}
    ): Boolean {
        val action = MitIdAppSwitchHelper.classifyWebNavigation(url, isPortalMode, AulaSessionStore.REDIRECT_URI)
        return when (action) {
            is MitIdWebNavAction.SwallowReturnLink -> {
                onMitIdReturn()
                true
            }
            is MitIdWebNavAction.CompleteOAuth -> {
                onOAuthCallback(Uri.parse(action.callbackUrl))
                true
            }
            is MitIdWebNavAction.LaunchMitIdApp -> {
                onExternalMitId(action.appSwitchUrl, action.fallbackUrl)
                true
            }
            is MitIdWebNavAction.SwallowUnsupportedAppSwitch -> true
            is MitIdWebNavAction.LoadInWebView -> {
                view.loadUrl(action.url)
                true
            }
            is MitIdWebNavAction.AllowInWebView -> false
            is MitIdWebNavAction.LaunchExternalIntent -> handleExternalIntentOrScheme(view, action.rawUrl)
        }
    }

    private fun handleExternalIntentOrScheme(view: WebView, url: String): Boolean {
        if (!MitIdAppSwitchHelper.isAllowedExternalScheme(url)) return true
        if (url.lowercase(Locale.ROOT).startsWith("intent://")) {
            return try {
                val intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                val adapter = object : SanitizableIntentAdapter {
                    override val packageName: String? get() = intent.`package`
                    override val scheme: String? get() = intent.scheme ?: intent.data?.scheme
                    override val dataUriString: String? get() = intent.dataString
                    override val browserFallbackUrl: String? get() = intent.getStringExtra("browser_fallback_url")
                    override fun addBrowsableCategory() { intent.addCategory(Intent.CATEGORY_BROWSABLE) }
                    override fun clearComponent() { intent.component = null }
                    override fun clearSelector() { intent.selector = null }
                    override fun addNewTaskFlag() { intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                }
                when (val decision = MitIdAppSwitchHelper.sanitizeExternalIntent(adapter)) {
                    is ExternalIntentDecision.Reject -> true
                    is ExternalIntentDecision.LoadFallbackInWebView -> {
                        view.loadUrl(decision.fallbackUrl)
                        true
                    }
                    is ExternalIntentDecision.LaunchSanitizedIntent -> try {
                        view.context.startActivity(intent)
                        true
                    } catch (_: ActivityNotFoundException) {
                        val fallback = intent.getStringExtra("browser_fallback_url")
                        if (MitIdAppSwitchHelper.isSafeHttpsFallbackUrl(fallback)) {
                            view.loadUrl(fallback!!.trim())
                        }
                        true
                    }
                }
            } catch (_: Exception) {
                true
            }
        }
        return try {
            view.context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            )
            true
        } catch (_: Exception) {
            true
        }
    }

    fun launchExternalMitIdApp(context: Context, url: String? = null): Boolean {
        val rewritten = url?.let {
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(it)
                ?: MitIdAppSwitchHelper.rewriteCallbackParamsForTaskero(it)
        }
        if (!rewritten.isNullOrBlank()) {
            val targetUri = Uri.parse(rewritten)
            val referrerUri = Uri.parse("android-app://${context.packageName}")
            for (pkg in MitIdAppSwitchHelper.MITID_PACKAGES) {
                try {
                    val targeted = Intent(Intent.ACTION_VIEW, targetUri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                        putExtra(Intent.EXTRA_REFERRER, referrerUri)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        setPackage(pkg)
                    }
                    context.startActivity(targeted)
                    return true
                } catch (_: Exception) {
                }
            }
            if (targetUri.scheme != "https" && targetUri.scheme != "http") {
                try {
                    val generic = Intent(Intent.ACTION_VIEW, targetUri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                        putExtra(Intent.EXTRA_REFERRER, referrerUri)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    context.startActivity(generic)
                    return true
                } catch (_: Exception) {
                }
            }
        }
        for (pkg in MitIdAppSwitchHelper.MITID_PACKAGES) {
            val direct = context.packageManager.getLaunchIntentForPackage(pkg)
            if (direct != null) {
                context.startActivity(direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            }
        }
        return false
    }

    fun probePortalCookieSession(store: AulaSessionStore): Boolean {
        val http = AulaHttpBridge(store)
        for (ver in store.getLastApiVersion()..(store.getLastApiVersion() + 12)) {
            val res = http.performTextRequest(
                "https://www.aula.dk/api/v$ver/?method=profiles.getProfilesByLogin",
                method = "GET",
                attachAulaToken = false
            )
            if (res.status == 410) continue
            if (res.status == 200 && res.bodyText.contains("\"OK\"")) {
                store.setLastApiVersion(ver)
                store.saveCookieSession()
                CookieManager.getInstance().flush()
                return true
            }
            break
        }
        return false
    }
}
