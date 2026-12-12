package dk.taskero.app

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

interface UiBridgeHost {
    fun launchAulaAuth(callId: String, mode: String)
    fun launchModelPicker(callId: String)
    fun launchCameraCapture(callId: String)
    fun requestCalendarPermissions(callId: String)
    fun requestNotificationPermission(callId: String)
    fun consumePendingSharePayload(): JSONObject?
    fun openExternalUrl(url: String)
    fun updateSystemBarTheme(isDark: Boolean)
    fun reloadWebApp()
}

class TaskeroJsInterface(
    private val appContext: Context,
    private val services: TaskeroNativeServices,
    private val modelManager: GemmaModelManager?,
    private val uiHost: UiBridgeHost?,
    private val onBackgroundReport: ((JSONObject) -> Unit)?,
    private val otaUpdater: OtaSelfUpdater? = null,
    private val dispatchCallback: (callId: String, ok: Boolean, payloadOrError: Any) -> Unit
) {
    private val executor = Executors.newCachedThreadPool()
    private val store = services.store

    @JavascriptInterface
    fun callAsync(callId: String, method: String, argsJson: String) {
        val args = try {
            if (argsJson.isBlank()) JSONObject() else JSONObject(argsJson)
        } catch (_: Exception) {
            JSONObject()
        }

        when (method) {
            "startAulaMitIdLogin" -> {
                if (uiHost == null) {
                    dispatchCallback(callId, false, "Ikke tilgængelig i baggrunden")
                } else {
                    val mode = MitIdAppSwitchHelper.normalizeAuthMode(args.optString("mode", "oauth"))
                    uiHost.launchAulaAuth(callId, mode)
                }
                return
            }
            "pickLocalGemmaModel" -> {
                if (uiHost == null) {
                    dispatchCallback(callId, false, "Ikke tilgængelig i baggrunden")
                } else {
                    uiHost.launchModelPicker(callId)
                }
                return
            }
            "capturePhotoFromCamera" -> {
                if (uiHost == null) {
                    dispatchCallback(callId, false, "Ikke tilgængelig i baggrunden")
                } else {
                    uiHost.launchCameraCapture(callId)
                }
                return
            }
            "requestCalendarPermissions" -> {
                if (uiHost == null) {
                    dispatchCallback(callId, true, services.calendarBridge.hasCalendarPermission())
                } else {
                    uiHost.requestCalendarPermissions(callId)
                }
                return
            }
            "requestNotificationPermission" -> {
                if (uiHost == null) {
                    dispatchCallback(callId, true, services.notifyBridge.hasNotificationPermission())
                } else {
                    uiHost.requestNotificationPermission(callId)
                }
                return
            }
            "getPendingSharePayload" -> {
                dispatchCallback(callId, true, uiHost?.consumePendingSharePayload() ?: JSONObject.NULL)
                return
            }
            "openExternalUrl" -> {
                uiHost?.openExternalUrl(args.optString("url", ""))
                dispatchCallback(callId, true, true)
                return
            }
            "setSystemBarTheme" -> {
                uiHost?.updateSystemBarTheme(args.optBoolean("isDark", false))
                dispatchCallback(callId, true, true)
                return
            }
            "reloadWebApp" -> {
                val host = uiHost
                val canReload = host != null && services.webBundleManager.isEnabled()
                if (canReload) host.reloadWebApp()
                dispatchCallback(callId, true, canReload)
                return
            }
        }

        executor.execute {
            try {
                val result: Any = when (method) {
                    "getAulaSessionStatus" -> store.getStatusJson()
                    "logoutAulaAndWipeSession" -> {
                        store.wipeSession()
                        services.httpBridge.clearScopedCookies()
                        AttachmentOpener.clearCache(appContext.cacheDir)
                        ShareAndChooserHelper.deleteAllCameraFiles(appContext.cacheDir)
                        runCatching { TaskeroWidgetProvider.refreshAllWidgets(appContext) }
                        try {
                            CookieManager.getInstance().removeAllCookies(null)
                            CookieManager.getInstance().flush()
                        } catch (_: Exception) {
                        }
                        true
                    }
                    "clearAttachmentCache" -> {
                        AttachmentOpener.clearCache(appContext.cacheDir)
                        true
                    }
                    "aulaHttpRequest" -> services.httpBridge.executeJsonRequest(args)
                    "holdsportSaveCredentials" -> services.holdsportBridge.saveCredentials(args)
                    "holdsportHasCredentials" -> services.holdsportBridge.hasCredentialsJson()
                    "holdsportClearCredentials" -> services.holdsportBridge.clearCredentials()
                    "holdsportRequest" -> services.holdsportBridge.executeRequest(args)
                    "holdsportOpenPaymentUrl" -> services.holdsportBridge.openPaymentUrl(
                        args,
                        uiHost?.let { host -> { url -> host.openExternalUrl(url) } },
                    )
                    "extractImageOrPdfText" -> services.ocrBridge.extractImageOrPdfText(args)
                    "openAulaAttachment" -> AttachmentOpener.openRemoteAttachment(appContext, services.httpBridge, args)
                    "runLocalGemmaPrompt" -> services.ocrBridge.runLocalGemmaPrompt(args.optString("prompt", ""))
                    "getOnnxGateStatus" -> services.onnxGate.getStatusJson()
                    "classifySentencesOnnx" -> {
                        val arr = args.optJSONArray("texts")
                        val texts = if (arr != null) {
                            List(arr.length()) { i -> arr.optString(i, "") }
                        } else {
                            emptyList()
                        }
                        services.onnxGate.classifyBatch(texts)
                    }
                    "getGemmaModelStatus" ->
                        modelManager?.getStatusJson() ?: JSONObject().put("state", "idle")
                    "startGemmaModelDownload" ->
                        modelManager?.startDownload(
                            args.optBoolean("allowCellular", false),
                            args.optJSONObject("model")
                        ) ?: JSONObject().put("ok", false)
                    "cancelGemmaModelDownload" ->
                        modelManager?.cancelDownload(args.optBoolean("deletePartial", false))
                            ?: JSONObject().put("ok", false)
                    "deleteLocalGemmaModel" ->
                        modelManager?.deleteModel { services.ocrBridge.closeLlm(resetTelemetry = true) }
                            ?: JSONObject().put("ok", false)
                    "getDeviceInfo" -> buildDeviceInfoJson()
                    "getDeviceAndLlmInfo" -> getDeviceAndLlmInfo()
                    "listWritableCalendars" -> services.calendarBridge.listWritableCalendars()
                    "ensureTaskeroSharedCalendar" -> services.calendarBridge.ensureTaskeroSharedCalendar()
                    "syncActionsToCalendar" -> services.calendarBridge.syncActionsToCalendar(args)
                    "postPackNotification" -> services.notifyBridge.postPackNotification(args)
                    "updateHomeWidget" -> {
                        services.notifyBridge.updateHomeWidget(args)
                        true
                    }
                    "configureBackgroundSync" -> {
                        val enabled = args.optBoolean("enabled", true)
                        store.setBackgroundSyncEnabled(enabled)
                        AulaSyncWorker.schedule(appContext, enabled)
                        true
                    }
                    "consumeNativeCheckedIds" -> store.consumeNativeCheckedIds()
                    "consumePendingBetaFeedbackPrompt" -> store.consumePendingBetaFeedbackPrompt()
                    "recordBetaFeedbackSubmitted" -> {
                        BetaFeedbackReminderNotifier.recordSubmitted(appContext, services)
                        true
                    }
                    "getTaskeroAccount" -> store.getTaskeroAccountJson() ?: JSONObject.NULL
                    "saveTaskeroAccount" -> {
                        if (args.optBoolean("clear", false) || args.isNull("token") || args.optString("token", "").isBlank()) {
                            store.clearTaskeroAccount()
                        } else {
                            store.saveTaskeroAccount(args)
                        }
                        true
                    }
                    "readNativeAppState" -> store.readAppStateJson() ?: JSONObject.NULL
                    "writeNativeAppState" -> {
                        store.writeAppStateJson(args.optString("stateJson", ""))
                        true
                    }
                    "readNativeSfoLog" -> store.readSfoLogJson() ?: JSONObject.NULL
                    "setForegroundSyncActive" -> {
                        services.foregroundSyncActive.set(args.optBoolean("active", false))
                        true
                    }
                    "reportBackgroundSyncResult" -> {
                        onBackgroundReport?.invoke(args)
                        true
                    }
                    "pollSfoPresenceNow" ->
                        SfoPresenceWorker.pollNow(appContext, minIntervalMs = 3L * 60_000L)
                    "openBatteryOptimizationSettings" ->
                        SfoAlarmScheduler.openBatteryOptimizationSettings(appContext)
                    "getAppUpdateStatus" ->
                        otaUpdater?.getStatusJson() ?: JSONObject().put("state", "idle")
                    "checkAppUpdate" ->
                        otaUpdater?.checkForUpdate(args.optString("baseUrl", "").takeIf { it.isNotBlank() })
                            ?: JSONObject().put("state", "error").put("error", "Ikke tilgængelig")
                    "downloadAndInstallAppUpdate" ->
                        otaUpdater?.startDownloadAndInstall()
                            ?: JSONObject().put("state", "error").put("error", "Ikke tilgængelig")
                    "installDownloadedAppUpdate" ->
                        otaUpdater?.installDownloadedApk()
                            ?: JSONObject().put("state", "error").put("error", "Ikke tilgængelig")
                    "getWebBundleStatus" -> services.webBundleManager.getStatusJson()
                    "checkWebBundleUpdate" ->
                        services.webBundleManager.checkAndStageUpdate(
                            args.optString("baseUrl", "").takeIf { it.isNotBlank() }
                        )
                    "confirmWebBundleBoot" -> services.webBundleManager.confirmBoot()
                    else -> JSONObject().put("error", "Unknown bridge method: $method")
                }
                dispatchCallback(callId, true, result)
            } catch (err: Throwable) {
                dispatchCallback(callId, false, err.message ?: "Native bridge exception")
            }
        }
    }

    @JavascriptInterface
    fun getDeviceAndLlmInfo(): String = buildDeviceAndLlmInfoJson()

    private fun buildDeviceAndLlmInfoJson(): String {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val mi = am?.let { mgr -> ActivityManager.MemoryInfo().also { mgr.getMemoryInfo(it) } }
        val mp = store.getModelPath()
        val validModel = mp?.takeIf { it.isNotBlank() && File(it).isFile }
        val payload = services.ocrBridge.buildDeviceLlmInfo(
            manufacturer = Build.MANUFACTURER ?: "",
            model = Build.MODEL ?: "",
            sdkInt = Build.VERSION.SDK_INT,
            totalMemMb = mi?.let { (it.totalMem / (1024L * 1024L)).toInt() },
            availMemMb = mi?.let { (it.availMem / (1024L * 1024L)).toInt() },
            lowMemory = mi?.lowMemory,
            activeModelPath = validModel,
        )
        val effective = if (validModel == null && services.onnxGate.isAssetPresent()) {
            payload.copy(
                activeModelKey = "skole-gate-da-fp16.onnx",
                modelFormat = "onnx-gate",
                backend = "CPU",
            )
        } else {
            payload
        }
        return effective.toJsonString()
    }

    private fun buildDeviceInfoJson(): JSONObject {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val ramGb = ((mi.totalMem.toDouble() / (1024.0 * 1024.0 * 1024.0)) * 10).toInt() / 10.0
        val availMemMb = (mi.availMem / (1024L * 1024L)).toInt()
        return JSONObject().apply {
            put("ramGb", ramGb)
            put("availMemMb", availMemMb)
            put("lowMemory", mi.lowMemory)
            put("backgroundSyncRunning", services.backgroundSyncActive.get())
            val mp = store.getModelPath()
            val validModel = mp?.takeIf { it.isNotBlank() && File(it).isFile }
            if (validModel == null) put("modelPath", JSONObject.NULL) else put("modelPath", validModel)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("hasCalendarPerm", services.calendarBridge.hasCalendarPermission())
            put("hasNotificationPerm", services.notifyBridge.hasNotificationPermission())
            put("ignoringBatteryOptimizations", SfoAlarmScheduler.isIgnoringBatteryOptimizations(appContext))
            put("otaEnabled", BuildConfig.ENABLE_BETA_OTA)
            put("distributionChannel", BuildConfig.DISTRIBUTION_CHANNEL)
        }
    }

    fun shutdown() {
        executor.shutdownNow()
    }
}
