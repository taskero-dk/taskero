package dk.taskero.app

import android.content.Context
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock

class TaskeroNativeServices private constructor(context: Context) {
    val appContext: Context = context.applicationContext
    val store = AulaSessionStore(appContext)
    val httpBridge = AulaHttpBridge(store)
    val holdsportBridge = HoldsportBridge(appContext)
    val ocrBridge = OcrAndPdfBridge(appContext, store, httpBridge)
    val onnxGate = OnnxGateEngine(appContext)
    val calendarBridge = CalendarSyncBridge(appContext)
    val notifyBridge = NotificationAndWidgetBridge(appContext, store)

    @Volatile
    private var otaEventSink: ((JSONObject) -> Unit)? = null
    val otaUpdater = OtaSelfUpdater(appContext, store) { detail -> otaEventSink?.invoke(detail) }
    val webBundleManager = WebBundleOtaManager(appContext, store) { detail -> otaEventSink?.invoke(detail) }

    @Volatile
    var uiHost: UiBridgeHost? = null
        private set

    @Volatile
    private var uiEventSink: ((JSONObject) -> Unit)? = null

    val foregroundCount = AtomicInteger(0)
    val foregroundSyncActive = AtomicBoolean(false)
    val backgroundSyncActive = AtomicBoolean(false)
    val syncMutex = ReentrantLock()

    fun setOtaEventSink(sink: ((JSONObject) -> Unit)?) {
        otaEventSink = sink
    }

    fun setUiBridge(host: UiBridgeHost?, sink: ((JSONObject) -> Unit)?) {
        uiHost = host
        uiEventSink = sink
    }

    fun emitUiEvent(detail: JSONObject) {
        uiEventSink?.invoke(detail)
    }

    fun onForegroundStart() {
        foregroundCount.incrementAndGet()
    }

    fun onForegroundStop() {
        if (foregroundCount.decrementAndGet() <= 0) {
            foregroundCount.set(0)
            releaseIdleLlmIfBackgrounded()
        }
    }

    fun releaseIdleLlmIfBackgrounded() {
        if (foregroundCount.get() <= 0 &&
            !backgroundSyncActive.get() &&
            !foregroundSyncActive.get()
        ) {
            ocrBridge.closeLlm()
            onnxGate.close()
        }
    }

    companion object {
        @Volatile
        private var instance: TaskeroNativeServices? = null

        fun get(context: Context): TaskeroNativeServices {
            val existing = instance
            if (existing != null) return existing
            return synchronized(this) {
                instance ?: TaskeroNativeServices(context).also { instance = it }
            }
        }
    }
}
