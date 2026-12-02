package dk.taskero.app

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

object HeadlessSyncRunner {

    data class RunResult(
        val status: String,
        val error: String? = null
    )

    @SuppressLint("SetJavaScriptEnabled")
    fun run(appContext: Context, services: TaskeroNativeServices): RunResult {
        val mainHandler = Handler(Looper.getMainLooper())
        val latch = CountDownLatch(1)
        val destroyed = AtomicBoolean(false)
        val resultRef = AtomicReference<RunResult?>(null)
        val webViewRef = AtomicReference<WebView?>(null)
        val jsRef = AtomicReference<TaskeroJsInterface?>(null)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(appContext))
            .build()

        mainHandler.post {
            try {
                val webView = WebView(appContext)
                webViewRef.set(webView)
                webView.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    allowFileAccess = false
                    allowContentAccess = false
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                }

                val js = TaskeroJsInterface(
                    appContext = appContext,
                    services = services,
                    modelManager = null,
                    uiHost = null,
                    onBackgroundReport = { report ->
                        val ok = report.optBoolean("ok", false)
                        val status = report.optString("status", if (ok) "synced" else "error")
                        val err = report.optString("error", "").takeIf { it.isNotBlank() }
                        resultRef.compareAndSet(null, RunResult(status, err))
                        latch.countDown()
                    },
                    dispatchCallback = { callId, ok, payload ->
                        val wrapper = if (ok) {
                            JSONObject().put("ok", true).put("result", payload).toString()
                        } else {
                            JSONObject().put("ok", false).put("error", payload.toString()).toString()
                        }
                        mainHandler.post {
                            if (!destroyed.get()) {
                                webViewRef.get()?.evaluateJavascript(
                                    "window.__taskeroResolve(${JSONObject.quote(callId)}, ${JSONObject.quote(wrapper)})",
                                    null
                                )
                            }
                        }
                    }
                )
                jsRef.set(js)
                webView.addJavascriptInterface(js, "TaskeroNative")
                webView.webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: WebResourceRequest
                    ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                    override fun onReceivedError(
                        view: WebView,
                        request: WebResourceRequest?,
                        error: WebResourceError?
                    ) {
                        if (request?.isForMainFrame == true) {
                            resultRef.compareAndSet(
                                null,
                                RunResult("error", error?.description?.toString() ?: "WebView load fejl")
                            )
                            latch.countDown()
                        }
                    }
                }
                webView.onResume()
                webView.loadUrl("https://appassets.androidplatform.net/assets/www/bg-sync.html")
            } catch (err: Throwable) {
                resultRef.compareAndSet(null, RunResult("error", err.message ?: "Headless WebView fejl"))
                latch.countDown()
            }
        }

        try {
            latch.await(165, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
            resultRef.compareAndSet(null, RunResult("error", "Baggrundssynk afbrudt"))
        } finally {
            destroyed.set(true)
            val cleanupLatch = CountDownLatch(1)
            mainHandler.post {
                try {
                    webViewRef.get()?.let { wv ->
                        wv.removeJavascriptInterface("TaskeroNative")
                        wv.stopLoading()
                        wv.destroy()
                    }
                } catch (_: Exception) {
                } finally {
                    cleanupLatch.countDown()
                }
            }
            try {
                cleanupLatch.await(5, TimeUnit.SECONDS)
            } catch (_: InterruptedException) {
            }
            jsRef.get()?.shutdown()
            services.releaseIdleLlmIfBackgrounded()
        }

        return resultRef.get() ?: RunResult("error", "Baggrundssynk tidsgrænse")
    }
}
