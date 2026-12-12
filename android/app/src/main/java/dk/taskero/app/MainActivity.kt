package dk.taskero.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity(), UiBridgeHost {

    private lateinit var webView: WebView
    private lateinit var services: TaskeroNativeServices
    private lateinit var store: AulaSessionStore
    private lateinit var httpBridge: AulaHttpBridge
    private lateinit var ocrBridge: OcrAndPdfBridge
    private lateinit var calendarBridge: CalendarSyncBridge
    private lateinit var notifyBridge: NotificationAndWidgetBridge
    private lateinit var modelManager: GemmaModelManager
    private lateinit var jsInterface: TaskeroJsInterface

    private var pendingAuthCallId: String? = null
    private var pendingModelCallId: String? = null
    private var pendingCalCallId: String? = null
    private var pendingNotifyCallId: String? = null
    private var pendingCameraCallId: String? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFile: File? = null
    private var pendingSharePayload: JSONObject? = null
    private var webLoaded = false
    private lateinit var systemBarController: EdgeToEdgeHelper.SystemBarController
    @Volatile private lateinit var assetLoader: WebViewAssetLoader

    private val authLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val callId = pendingAuthCallId ?: return@registerForActivityResult
        pendingAuthCallId = null
        if (res.resultCode == Activity.RESULT_OK) {
            store.clearReauthNotified()
            notifyBridge.dismissSessionExpiredNotification()
            val mode = res.data?.getStringExtra(AulaAuthActivity.EXTRA_RESULT_MODE) ?: "oauth"
            resolveCall(callId, JSONObject().put("ok", true).put("authMode", mode))
        } else {
            val err = res.data?.getStringExtra(AulaAuthActivity.EXTRA_ERROR) ?: "Login annulleret"
            resolveCall(callId, JSONObject().put("ok", false).put("error", err))
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val cb = pendingFileCallback ?: return@registerForActivityResult
        pendingFileCallback = null
        val camFile = pendingCameraFile
        val camUri = pendingCameraUri
        pendingCameraFile = null
        pendingCameraUri = null
        cb.onReceiveValue(ShareAndChooserHelper.resolveWebFileChooserUris(res.resultCode, res.data, camFile, camUri))
    }

    private val cameraCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val callId = pendingCameraCallId ?: return@registerForActivityResult
        pendingCameraCallId = null
        val camFile = pendingCameraFile
        val camUri = pendingCameraUri
        pendingCameraFile = null
        pendingCameraUri = null
        resolveCall(callId, ShareAndChooserHelper.buildCameraResultJson(res.resultCode, camFile, camUri))
    }

    private val modelPickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { res ->
        val callId = pendingModelCallId ?: return@registerForActivityResult
        pendingModelCallId = null
        val uri = if (res.resultCode == Activity.RESULT_OK) res.data?.data else null
        if (uri == null) {
            resolveCall(callId, JSONObject().put("ok", false).put("error", "Ingen model valgt"))
            return@registerForActivityResult
        }
        val result = modelManager.startImportFromUri(uri, ShareAndChooserHelper.resolveFileName(this, uri))
        resolveCall(callId, result)
    }

    private val calendarPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val callId = pendingCalCallId ?: return@registerForActivityResult
        pendingCalCallId = null
        resolveCall(callId, grants[Manifest.permission.READ_CALENDAR] == true && grants[Manifest.permission.WRITE_CALENDAR] == true)
    }

    private val notifyPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val callId = pendingNotifyCallId ?: return@registerForActivityResult
        pendingNotifyCallId = null
        resolveCall(callId, granted)
    }

    private val packAckReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val actionId = intent.getStringExtra(NotificationAndWidgetBridge.EXTRA_ACTION_ID) ?: return
            emitNativeEvent(JSONObject().put("type", "pack_ack").put("actionId", actionId))
        }
    }

    private val bgSyncDoneReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            emitNativeEvent(JSONObject().put("type", "background_sync_completed"))
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO)
        super.onCreate(savedInstanceState)
        services = TaskeroNativeServices.get(this)
        store = services.store
        store.migrateLegacyPlaintextStorage()
        httpBridge = services.httpBridge; ocrBridge = services.ocrBridge
        calendarBridge = services.calendarBridge; notifyBridge = services.notifyBridge
        modelManager = GemmaModelManager(this, store, { detail -> emitNativeEvent(detail) }, ocrBridge)
        ocrBridge.setEventSink { detail -> emitNativeEvent(detail) }
        services.setOtaEventSink { detail -> emitNativeEvent(detail) }
        services.setUiBridge(this) { detail -> emitNativeEvent(detail) }
        jsInterface = TaskeroJsInterface(
            appContext = applicationContext,
            services = services,
            modelManager = modelManager,
            uiHost = this,
            onBackgroundReport = null,
            otaUpdater = services.otaUpdater,
            dispatchCallback = { callId, ok, payload ->
                if (ok) resolveCall(callId, payload) else rejectCall(callId, payload.toString())
            }
        )

        AulaSyncWorker.schedule(this, store.isBackgroundSyncEnabled())

        assetLoader = WebBundleAssetLoader.build(this, services.webBundleManager)

        webView = WebView(this)
        systemBarController = EdgeToEdgeHelper.wrapMainWebView(this, webView, false)
        setContentView(SystemThemeAppearance.apply(this, systemBarController.rootView, webView, false))
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) isAlgorithmicDarkeningAllowed = false
        }
        webView.addJavascriptInterface(jsInterface, "TaskeroNative")
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith("https://appassets.androidplatform.net/")) return false
                if (MitIdAppSwitchHelper.isTaskeroSchemeUri(url)) return true
                openExternalUrl(url)
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                webLoaded = true
                pendingSharePayload?.let { payload ->
                    pendingSharePayload = null
                    emitNativeEvent(JSONObject(payload.toString()).put("type", "shared_intake"))
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                launchWebFileChooser(fileChooserParams.isCaptureEnabled)
                return true
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        ContextCompat.registerReceiver(this, packAckReceiver, IntentFilter(NotificationAndWidgetBridge.INTERNAL_PACK_ACK), ContextCompat.RECEIVER_NOT_EXPORTED)
        ContextCompat.registerReceiver(this, bgSyncDoneReceiver, IntentFilter(NotificationAndWidgetBridge.INTERNAL_BG_SYNC_DONE), ContextCompat.RECEIVER_NOT_EXPORTED)

        OtaBackgroundNotifier.handleMainActivityIntent(intent, services)
        BetaFeedbackReminderNotifier.handleMainActivityIntent(intent, services)
        captureShareIntent(intent)
        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onStart() {
        super.onStart()
        services.onForegroundStart()
    }

    override fun onResume() {
        super.onResume()
        notifyBridge.dismissMitIdApprovedReturnNotification()
        OtaBackgroundNotifier.onAppResumed(services)
    }

    override fun onStop() {
        services.onForegroundStop()
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (OtaBackgroundNotifier.handleMainActivityIntent(intent, services)) return
        if (BetaFeedbackReminderNotifier.handleMainActivityIntent(intent, services)) return
        val returnUri = intent.getStringExtra(MitIdAppSwitchHelper.EXTRA_MITID_RETURN_URI) ?: intent.dataString
        if (intent.action == MitIdAppSwitchHelper.ACTION_MITID_RETURN || MitIdAppSwitchHelper.isTaskeroReturnUri(returnUri)) {
            emitNativeEvent(JSONObject().put("type", "mitid_return"))
            return
        }
        captureShareIntent(intent)
    }

    private fun captureShareIntent(intent: Intent?) {
        val payload = ShareAndChooserHelper.extractSharePayload(this, intent) ?: return
        if (webLoaded) {
            emitNativeEvent(JSONObject(payload.toString()).put("type", "shared_intake"))
        } else {
            pendingSharePayload = payload
        }
    }

    private fun clearPendingCamera() {
        pendingCameraFile = null
        pendingCameraUri = null
    }

    private fun launchWebFileChooser(captureEnabled: Boolean) {
        if (captureEnabled) {
            val plan = ShareAndChooserHelper.buildDirectCameraCapture(this)
            pendingCameraFile = plan.camFile
            pendingCameraUri = plan.camUri
            try {
                fileChooserLauncher.launch(plan.cameraIntent)
                return
            } catch (_: Exception) {
                clearPendingCamera()
                plan.camFile.delete()
            }
        }
        clearPendingCamera()
        try {
            fileChooserLauncher.launch(ShareAndChooserHelper.buildDocumentPicker())
        } catch (_: Exception) {
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = null
        }
    }

    override fun launchCameraCapture(callId: String) {
        runOnUiThread {
            val plan = ShareAndChooserHelper.buildDirectCameraCapture(this)
            pendingCameraCallId = callId
            pendingCameraFile = plan.camFile
            pendingCameraUri = plan.camUri
            try {
                cameraCaptureLauncher.launch(plan.cameraIntent)
            } catch (_: Exception) {
                pendingCameraCallId = null
                clearPendingCamera()
                plan.camFile.delete()
                resolveCall(callId, JSONObject().put("ok", false).put("error", "Kunne ikke åbne kamera-appen — brug 'Vælg PDF / Billede'"))
            }
        }
    }

    override fun launchAulaAuth(callId: String, mode: String) {
        pendingAuthCallId = callId
        val authIntent = Intent(this, AulaAuthActivity::class.java).putExtra(AulaAuthActivity.EXTRA_MODE, mode)
        authLauncher.launch(authIntent)
    }

    override fun launchModelPicker(callId: String) {
        pendingModelCallId = callId
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        modelPickerLauncher.launch(intent)
    }

    override fun requestCalendarPermissions(callId: String) {
        if (calendarBridge.hasCalendarPermission()) {
            resolveCall(callId, true)
            return
        }
        pendingCalCallId = callId
        calendarPermLauncher.launch(
            arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
        )
    }

    override fun requestNotificationPermission(callId: String) {
        if (notifyBridge.hasNotificationPermission() || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            resolveCall(callId, true)
            return
        }
        pendingNotifyCallId = callId
        notifyPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun consumePendingSharePayload(): JSONObject? {
        val p = pendingSharePayload
        pendingSharePayload = null
        return p
    }

    override fun openExternalUrl(url: String) {
        if (!MitIdAppSwitchHelper.isAllowedUiExternalUrl(url)) return
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
    }

    override fun updateSystemBarTheme(isDark: Boolean) {
        runOnUiThread { if (::systemBarController.isInitialized) SystemThemeAppearance.apply(this, systemBarController.rootView, webView, isDark) }
    }
    override fun reloadWebApp() = runOnUiThread { assetLoader = WebBundleAssetLoader.build(this, services.webBundleManager); webView.clearCache(true); webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html") }

    fun resolveCall(callId: String, result: Any) {
        val wrapper = JSONObject().put("ok", true).put("result", result).toString()
        runOnUiThread {
            webView.evaluateJavascript("window.__taskeroResolve(${JSONObject.quote(callId)}, ${JSONObject.quote(wrapper)})", null)
        }
    }

    fun rejectCall(callId: String, error: String) {
        val wrapper = JSONObject().put("ok", false).put("error", error).toString()
        runOnUiThread {
            webView.evaluateJavascript("window.__taskeroResolve(${JSONObject.quote(callId)}, ${JSONObject.quote(wrapper)})", null)
        }
    }

    private fun emitNativeEvent(detail: JSONObject) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('taskero:native-event', { detail: $detail }))",
                null
            )
        }
    }

    override fun onDestroy() {
        try { unregisterReceiver(packAckReceiver) } catch (_: Exception) {}
        try { unregisterReceiver(bgSyncDoneReceiver) } catch (_: Exception) {}
        services.foregroundSyncActive.set(false)
        modelManager.shutdown()
        services.setOtaEventSink(null)
        services.setUiBridge(null, null)
        services.releaseIdleLlmIfBackgrounded()
        ocrBridge.setEventSink(null)
        jsInterface.shutdown()
        webView.destroy()
        super.onDestroy()
    }
}
