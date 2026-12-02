package dk.taskero.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class AulaAuthActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_MODE = "auth_mode"
        const val EXTRA_RESULT_MODE = "result_auth_mode"
        const val EXTRA_ERROR = "auth_error"
        private const val PORTAL_URL = "https://www.aula.dk/portal/"
        private const val MODE_OAUTH_APPSWITCH = 0
        private const val MODE_PORTAL_COOKIE = 1
        private val activeAuthCount = AtomicInteger(0)

        fun isAuthFlowActive(): Boolean = activeAuthCount.get() > 0
    }

    private lateinit var store: AulaSessionStore
    private lateinit var notifyBridge: NotificationAndWidgetBridge
    private lateinit var webView: KeepAliveAuthWebView
    private lateinit var keepAlivePulse: WebViewKeepAlivePulse
    private lateinit var outageWatchdog: MitIdOutageWatchdog
    private lateinit var modeSwitchBtn: Button
    private lateinit var outageBanner: LinearLayout
    private lateinit var outageBannerText: TextView

    private val ioExecutor = Executors.newSingleThreadExecutor()
    private var oauthAuthenticator: AulaOAuthPkceClient? = null
    private var authMode = MODE_OAUTH_APPSWITCH
    private var pendingOAuthStart = false

    @Volatile private var completed = false
    @Volatile private var cancelled = false
    @Volatile private var flowRunning = false

    private val notifyPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        val startOAuth = pendingOAuthStart
        pendingOAuthStart = false
        if (startOAuth && authMode == MODE_OAUTH_APPSWITCH && !cancelled && !completed) {
            showOAuthAppSwitchMode()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        activeAuthCount.incrementAndGet()
        store = AulaSessionStore(this)
        notifyBridge = NotificationAndWidgetBridge(this, store)
        // Route legacy "otp" / "srp" extras straight into official OAuth PKCE WebView + MitID app-switch.
        authMode = if (MitIdAppSwitchHelper.normalizeAuthMode(intent.getStringExtra(EXTRA_MODE)) == "cookie") {
            MODE_PORTAL_COOKIE
        } else {
            MODE_OAUTH_APPSWITCH
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F8FAFC"))
        }
        val (bar, switchBtn) = AulaAuthUiBuilder.buildHeaderBar(
            activity = this,
            onToggleMode = { toggleAuthMode() },
            onClose = {
                cancelled = true
                cleanupBackgroundHelpers()
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        )
        modeSwitchBtn = switchBtn
        val (banner, bannerText) = AulaAuthUiBuilder.buildOutageBanner(this) {
            outageBanner.visibility = View.GONE
        }
        outageBanner = banner
        outageBannerText = bannerText

        webView = KeepAliveAuthWebView(this) { completed || cancelled }.apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        keepAlivePulse = WebViewKeepAlivePulse(webView) {
            !completed && !cancelled && !isFinishing && !isDestroyed
        }
        outageWatchdog = MitIdOutageWatchdog(
            isCompleted = { completed || cancelled },
            onOutageDetected = { msg -> showOutageWarning(msg) }
        )
        AulaAuthWebHelper.configureWebView(
            wv = webView,
            isPortalMode = { authMode == MODE_PORTAL_COOKIE },
            isCompleted = { completed },
            onOAuthCallback = { uri -> handleOAuthCallback(uri) },
            onPortalLoaded = { probePortalCookieSession() },
            onExternalMitId = { appSwitchUrl, fallbackUrl ->
                outageWatchdog.onMitIdAppSwitch()
                keepAlivePulse.start()
                AulaAuthWebHelper.handleWebViewMitIdSwitch(this, webView, appSwitchUrl, fallbackUrl)
            },
            onMitIdReturn = { wakeActiveAuthFlowAfterMitIdReturn() },
            outageWatchdog = outageWatchdog
        )

        root.addView(bar)
        root.addView(outageBanner)
        root.addView(webView)
        setContentView(root)
        EdgeToEdgeHelper.applyAuthBarInsets(this, root, bar)

        if (authMode == MODE_PORTAL_COOKIE) {
            showWebFallback()
        } else {
            launchOAuthWithOptionalNotifyPrompt()
        }
    }

    private fun toast(msg: String, len: Int = Toast.LENGTH_SHORT) = Toast.makeText(this, msg, len).show()

    private fun showOutageWarning(msg: String) {
        runOnUiThread {
            if (completed || cancelled || isFinishing || isDestroyed) return@runOnUiThread
            outageBannerText.text = msg
            val wasVisible = outageBanner.visibility == View.VISIBLE
            outageBanner.visibility = View.VISIBLE
            if (!wasVisible) toast(msg, Toast.LENGTH_LONG)
        }
    }

    private fun cleanupBackgroundHelpers() {
        if (::keepAlivePulse.isInitialized) keepAlivePulse.stop()
        if (::outageWatchdog.isInitialized) outageWatchdog.reset()
        MitIdKeepAliveService.stop(this)
    }

    private fun launchOAuthWithOptionalNotifyPrompt() {
        if (MitIdReturnHelper.shouldPromptOAuthNotifications(this, notifyBridge)) {
            MitIdReturnHelper.markAskedNotifyPermission(this)
            pendingOAuthStart = true
            modeSwitchBtn.text = "Web-session"
            notifyPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        showOAuthAppSwitchMode()
    }

    private fun toggleAuthMode() {
        cancelled = true
        flowRunning = false
        pendingOAuthStart = false
        cleanupBackgroundHelpers()
        authMode = if (authMode == MODE_OAUTH_APPSWITCH) MODE_PORTAL_COOKIE else MODE_OAUTH_APPSWITCH
        if (authMode == MODE_OAUTH_APPSWITCH) {
            launchOAuthWithOptionalNotifyPrompt()
        } else {
            showWebFallback()
        }
    }

    private fun showOAuthAppSwitchMode() {
        cancelled = false
        flowRunning = false
        outageWatchdog.reset()
        outageBanner.visibility = View.GONE
        modeSwitchBtn.text = "Web-session"
        keepAlivePulse.start()
        val oauthAuth = AulaOAuthPkceClient()
        oauthAuthenticator = oauthAuth
        toast("Åbner Aula web-login → godkend i MitID-appen…")
        webView.loadUrl(oauthAuth.createOAuthAuthorizeUrl())
    }

    private fun showWebFallback() {
        cancelled = false
        flowRunning = false
        outageWatchdog.reset()
        outageBanner.visibility = View.GONE
        modeSwitchBtn.text = "MitID-app"
        keepAlivePulse.start()
        toast("Henter Aula Web-session…")
        webView.loadUrl(PORTAL_URL)
    }

    private fun finishAuthSuccess(mode: String, toastMsg: String? = null) {
        completed = true
        cleanupBackgroundHelpers()
        runOnUiThread {
            CookieManager.getInstance().flush()
            toastMsg?.let { toast(it) }
            setResult(Activity.RESULT_OK, Intent().putExtra(EXTRA_RESULT_MODE, mode))
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                notifyBridge.postMitIdApprovedReturnNotification()
                MitIdReturnHelper.bringTaskToFront(this)
            }
            finish()
        }
    }

    private fun handleOAuthCallback(uri: Uri) {
        if (completed || flowRunning) return
        val oauthAuth = oauthAuthenticator ?: return
        flowRunning = true
        runOnUiThread { toast("MitID godkendt — henter Aula-token…") }
        ioExecutor.execute {
            try {
                val tokens = oauthAuth.exchangeOAuthCode(uri.toString())
                store.saveOAuthTokens(tokens.accessToken, tokens.refreshToken, tokens.expiresInSec)
                finishAuthSuccess("oauth", "✓ MitID-login gennemført — henter Aula-data…")
            } catch (ex: Exception) {
                flowRunning = false
                cleanupBackgroundHelpers()
                runOnUiThread { toast("Aula token-fejl: ${ex.message ?: "ukendt fejl"}", Toast.LENGTH_LONG) }
            }
        }
    }

    private fun probePortalCookieSession() {
        ioExecutor.execute {
            if (AulaAuthWebHelper.probePortalCookieSession(store)) {
                finishAuthSuccess("cookie", "✓ MitID-login gennemført — henter Aula-data…")
            }
        }
    }

    private fun wakeActiveAuthFlowAfterMitIdReturn() {
        if (completed || cancelled) return
        AulaAuthWebHelper.wakeAuthWebViewAfterMitIdReturn(
            wv = webView,
            isWebMode = true,
            isPortalMode = authMode == MODE_PORTAL_COOKIE,
            isCompleted = completed,
            onProbePortal = { probePortalCookieSession() }
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val uri = intent.getStringExtra(MitIdAppSwitchHelper.EXTRA_MITID_RETURN_URI) ?: intent.dataString
        if (intent.action == MitIdAppSwitchHelper.ACTION_MITID_RETURN || MitIdAppSwitchHelper.isTaskeroReturnUri(uri)) {
            wakeActiveAuthFlowAfterMitIdReturn()
        }
    }

    override fun onResume() {
        super.onResume()
        wakeActiveAuthFlowAfterMitIdReturn()
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        cancelled = true
        activeAuthCount.updateAndGet { if (it > 0) it - 1 else 0 }
        cleanupBackgroundHelpers()
        if (::outageWatchdog.isInitialized) outageWatchdog.destroy()
        ioExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }
}
