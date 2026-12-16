import Foundation
import UIKit
import WebKit
#if canImport(WidgetKit)
import WidgetKit
#endif

public protocol TaskeroUiHost: AnyObject {
    func launchAulaAuth(mode: String, completion: @escaping ([String: Any]) -> Void)
    func launchCameraCapture(completion: @escaping ([String: Any]) -> Void)
    func openExternalUrl(_ urlString: String)
    func openAttachmentPreview(fileUrl: URL)
    func updateSystemBarTheme(isDark: Bool)
}

public final class TaskeroBridgeDispatcher: NSObject, WKScriptMessageHandler {
    private let services: TaskeroNativeServices
    public weak var uiHost: TaskeroUiHost?
    private let onBackgroundReport: (([String: Any]) -> Void)?
    private let bgSyncManager: BackgroundSyncManager?
    private let webViewProvider: () -> WKWebView?
    private let workerQueue = DispatchQueue(label: "dk.taskero.bridge", qos: .userInitiated, attributes: .concurrent)

    public init(
        services: TaskeroNativeServices,
        uiHost: TaskeroUiHost?,
        bgSyncManager: BackgroundSyncManager? = nil,
        onBackgroundReport: (([String: Any]) -> Void)? = nil,
        webViewProvider: @escaping () -> WKWebView?
    ) {
        self.services = services
        self.uiHost = uiHost
        self.bgSyncManager = bgSyncManager
        self.onBackgroundReport = onBackgroundReport
        self.webViewProvider = webViewProvider
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let callId = body["callId"] as? String,
              let method = body["method"] as? String else { return }
        let argsJson = body["argsJson"] as? String ?? "{}"
        let args = (try? JSONSerialization.jsonObject(with: Data(argsJson.utf8)) as? [String: Any]) ?? [:]
        handleCall(callId: callId, method: method, args: args)
    }

    public func emitNativeEvent(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webViewProvider()?.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('taskero:native-event', { detail: \(json) }))",
                completionHandler: nil
            )
        }
    }

    private func handleCall(callId: String, method: String, args: [String: Any]) {
        if handleUiOrAsyncMethod(callId: callId, method: method, args: args) {
            return
        }
        workerQueue.async { [weak self] in
            guard let self else { return }
            let result = self.executeSyncMethod(method: method, args: args)
            self.resolveCall(callId: callId, ok: true, result: result)
        }
    }

    private func handleUiOrAsyncMethod(callId: String, method: String, args: [String: Any]) -> Bool {
        switch method {
        case "startAulaMitIdLogin":
            guard let uiHost else {
                resolveCall(callId: callId, ok: false, result: "Ikke tilgængelig i baggrunden")
                return true
            }
            let rawMode = args["mode"] as? String ?? "oauth"
            let mode = rawMode == "cookie" ? "cookie" : "oauth"
            uiHost.launchAulaAuth(mode: mode) { [weak self] res in
                self?.resolveCall(callId: callId, ok: true, result: res)
            }
            return true
        case "capturePhotoFromCamera":
            guard let uiHost else {
                resolveCall(callId: callId, ok: false, result: "Ikke tilgængelig i baggrunden")
                return true
            }
            uiHost.launchCameraCapture { [weak self] res in
                self?.resolveCall(callId: callId, ok: true, result: res)
            }
            return true
        case "requestCalendarPermissions":
            Task { [weak self] in
                guard let self else { return }
                let ok = await self.services.calendarBridge.requestCalendarPermissions()
                self.resolveCall(callId: callId, ok: true, result: ok)
            }
            return true
        case "requestNotificationPermission":
            Task { [weak self] in
                guard let self else { return }
                let ok = await self.services.notifyBridge.requestNotificationPermission()
                self.resolveCall(callId: callId, ok: true, result: ok)
            }
            return true
        case "openExternalUrl":
            uiHost?.openExternalUrl(args["url"] as? String ?? "")
            resolveCall(callId: callId, ok: true, result: true)
            return true
        case "openAulaAttachment":
            AttachmentFileHelper.openRemoteAttachment(
                args: args,
                httpBridge: services.httpBridge,
                uiHost: uiHost
            ) { [weak self] res in
                self?.resolveCall(callId: callId, ok: true, result: res)
            }
            return true
        case "setSystemBarTheme":
            uiHost?.updateSystemBarTheme(isDark: args["isDark"] as? Bool ?? false)
            resolveCall(callId: callId, ok: true, result: true)
            return true
        case "runLocalGemmaPrompt":
            Task { [weak self] in
                guard let self else { return }
                let prompt = args["prompt"] as? String ?? ""
                let res = await AppleIntelligenceBridge.shared.runPrompt(
                    prompt,
                    isBackgroundSync: self.services.isBackgroundSyncActive
                )
                self.resolveCall(callId: callId, ok: true, result: res)
            }
            return true
        case "getDeviceAndLlmInfo":
            Task { [weak self] in
                guard let self else { return }
                let deviceModel = await MainActor.run { UIDevice.current.model }
                let coreMlModelId = self.services.gateEngine.isAssetPresent()
                    ? (self.services.gateEngine.getStatusDict()["modelId"] as? String)
                    : nil
                let info = Self.buildDeviceAndLlmInfoDict(
                    model: deviceModel,
                    aiState: AppleIntelligenceBridge.detectState(),
                    coreMlModelId: coreMlModelId,
                    isBackgroundSync: self.services.isBackgroundSyncActive
                )
                self.resolveCall(callId: callId, ok: true, result: info)
            }
            return true
        default:
            return false
        }
    }

    func executeSyncMethod(method: String, args: [String: Any]) -> Any {
        if let hsResult = services.holdsportBridge.dispatch(method: method, args: args, uiHost: uiHost) {
            return hsResult
        }
        let store = services.store
        switch method {
        case "getAulaSessionStatus":
            return store.getStatusDict()
        case "logoutAulaAndWipeSession":
            store.wipeSession()
            AttachmentFileHelper.clearCache()
            services.httpBridge.clearSharedCookies()
            #if canImport(WidgetKit)
            WidgetCenter.shared.reloadAllTimelines()
            #endif
            DispatchQueue.main.async {
                WKWebsiteDataStore.default().removeData(
                    ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                    modifiedSince: .distantPast
                ) {}
            }
            return true
        case "clearAttachmentCache":
            AttachmentFileHelper.clearCache()
            return true
        case "aulaHttpRequest":
            return services.httpBridge.executeJsonRequest(args)
        case "extractImageOrPdfText":
            return services.ocrBridge.extractImageOrPdfText(args)
        case "runLocalGemmaPrompt":
            return ["available": false]
        case "getOnnxGateStatus":
            return services.gateEngine.getStatusDict()
        case "classifySentencesOnnx":
            let texts = args["texts"] as? [String] ?? []
            return services.gateEngine.classifyBatch(texts)
        case "pickLocalGemmaModel":
            return ["ok": false, "error": "Ikke understøttet på iOS — Apple Vision + Dansk Hybrid bruges lokalt"]
        case "getGemmaModelStatus":
            return [
                "state": "idle", "bytesDownloaded": 0, "totalBytes": 0, "percent": 0,
                "onWifi": true, "freeMb": freeDiskMb(), "modelPath": NSNull(),
                "modelName": NSNull(), "modelId": NSNull(), "modelLabel": NSNull(),
                "error": NSNull(), "downloadUrl": ""
            ]
        case "startGemmaModelDownload":
            return ["ok": false, "started": false, "error": "Ikke nødvendig på iOS"]
        case "cancelGemmaModelDownload", "deleteLocalGemmaModel":
            return ["ok": true]
        case "getDeviceInfo":
            return buildDeviceInfoDict()
        case "listWritableCalendars":
            return services.calendarBridge.listWritableCalendars()
        case "ensureTaskeroSharedCalendar":
            return services.calendarBridge.ensureTaskeroSharedCalendar()
        case "syncActionsToCalendar":
            return services.calendarBridge.syncActionsToCalendar(args)
        case "postPackNotification":
            return services.notifyBridge.postPackNotification(args)
        case "updateHomeWidget":
            services.notifyBridge.updateHomeWidget(args)
            return true
        case "configureBackgroundSync":
            let enabled = args["enabled"] as? Bool ?? true
            if let bgSyncManager {
                bgSyncManager.configureBackgroundSync(enabled: enabled)
            } else {
                store.setBackgroundSyncEnabled(enabled)
            }
            return true
        case "getPendingSharePayload":
            return TaskeroAppGroup.consumePendingSharePayload()?.toJsonDictionary() ?? NSNull()
        case "consumeNativeCheckedIds":
            return TaskeroAppGroup.consumeNativeCheckedIds()
        case "consumePendingBetaFeedbackPrompt":
            return store.consumePendingBetaFeedbackPrompt()
        case "recordBetaFeedbackSubmitted":
            BetaFeedbackReminderNotifier.recordSubmitted(services: services)
            return true
        case "getTaskeroAccount":
            return store.getTaskeroAccountDict() ?? NSNull()
        case "saveTaskeroAccount":
            if (args["clear"] as? Bool == true) || ((args["token"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
                store.clearTaskeroAccount()
            } else {
                store.saveTaskeroAccount(args)
            }
            return true
        case "readNativeAppState":
            return store.readAppStateJson() ?? NSNull()
        case "writeNativeAppState":
            store.writeAppStateJson(args["stateJson"] as? String ?? "")
            return true
        case "readNativeSfoLog":
            return store.readSfoLogJson() ?? NSNull()
        case "setForegroundSyncActive":
            services.setForegroundSyncActive(args["active"] as? Bool ?? false)
            return true
        case "reportBackgroundSyncResult":
            onBackgroundReport?(args)
            return true
        case "pollSfoPresenceNow":
            return SfoPresencePoller.pollIfStale(services: services, minIntervalMs: 180_000)
        case "openBatteryOptimizationSettings":
            return false
        case "getAppUpdateStatus", "checkAppUpdate", "downloadAndInstallAppUpdate", "installDownloadedAppUpdate":
            let appVer = Self.appVersionInfo()
            let versionName = appVer.shortVersion.contains("-") ? appVer.shortVersion : "\(appVer.shortVersion)-beta"
            return [
                "state": "idle", "currentVersionCode": appVer.versionCode, "currentVersionName": versionName,
                "availableVersionCode": NSNull(), "availableVersionName": NSNull(),
                "sizeBytes": 0, "bytesDownloaded": 0, "percent": 0,
                "uploadedAt": NSNull(), "canInstallPackages": false, "hasDownloadedApk": false, "error": NSNull()
            ]
        default:
            return ["error": "Unknown bridge method: \(method)"]
        }
    }

    public static func buildDeviceAndLlmInfoDict(
        model: String,
        osMajorVersion: Int = ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
        physicalMemoryBytes: UInt64 = ProcessInfo.processInfo.physicalMemory,
        aiState: AppleIntelligenceState = .unsupportedOs,
        coreMlModelId: String? = nil,
        isBackgroundSync: Bool = false
    ) -> [String: Any] {
        let totalMemMb = Int(physicalMemoryBytes / (1024 * 1024))
        if aiState.isReady && !isBackgroundSync {
            return [
                "manufacturer": "Apple",
                "model": model,
                "sdkInt": osMajorVersion,
                "totalMemMb": totalMemMb,
                "availMemMb": NSNull(),
                "lowMemory": false,
                "activeModelKey": AppleIntelligenceBridge.modelKey,
                "modelFormat": "foundation-models",
                "backend": "ANE",
                "gpuInitFailed": false,
                "gpuInitError": NSNull(),
                "lastInitMs": NSNull(),
                "lastError": NSNull()
            ]
        }
        if let coreMlModelId, !coreMlModelId.isEmpty {
            return [
                "manufacturer": "Apple",
                "model": model,
                "sdkInt": osMajorVersion,
                "totalMemMb": totalMemMb,
                "availMemMb": NSNull(),
                "lowMemory": false,
                "activeModelKey": coreMlModelId,
                "modelFormat": "onnx-gate",
                "backend": "CoreML",
                "gpuInitFailed": false,
                "gpuInitError": NSNull(),
                "lastInitMs": NSNull(),
                "lastError": aiState.diagnosticErrorValue
            ]
        }
        return [
            "manufacturer": "Apple",
            "model": model,
            "sdkInt": osMajorVersion,
            "totalMemMb": totalMemMb,
            "availMemMb": NSNull(),
            "lowMemory": false,
            "activeModelKey": NSNull(),
            "modelFormat": "none",
            "backend": "none",
            "gpuInitFailed": false,
            "gpuInitError": NSNull(),
            "lastInitMs": NSNull(),
            "lastError": aiState.diagnosticErrorValue
        ]
    }

    private static func appVersionInfo() -> (shortVersion: String, versionCode: Int) {
        let versionCode = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 63
        let shortVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.3.23"
        return (shortVersion, versionCode)
    }

    private func buildDeviceInfoDict() -> [String: Any] {
        let ramGb = Double(Int((Double(ProcessInfo.processInfo.physicalMemory) / (1024 * 1024 * 1024)) * 10)) / 10.0
        let ver = ProcessInfo.processInfo.operatingSystemVersion
        let osVersion = "\(ver.majorVersion).\(ver.minorVersion)"
        let appVer = Self.appVersionInfo()
        let aiReady = !services.isBackgroundSyncActive && AppleIntelligenceBridge.detectState().isReady
        return [
            "ramGb": ramGb,
            "availMemMb": freeDiskMb(),
            "lowMemory": false,
            "backgroundSyncRunning": services.isBackgroundSyncActive,
            "modelPath": aiReady ? AppleIntelligenceBridge.virtualModelPath : NSNull(),
            "sdkInt": ver.majorVersion,
            "platform": "ios",
            "osVersion": osVersion,
            "appVersion": appVer.shortVersion,
            "versionCode": appVer.versionCode,
            "hasCalendarPerm": services.calendarBridge.hasCalendarPermission(),
            "hasNotificationPerm": services.notifyBridge.hasNotificationPermission()
        ]
    }

    private func freeDiskMb() -> Int {
        let attrs = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory())
        let free = (attrs?[.systemFreeSize] as? NSNumber)?.int64Value ?? 0
        return Int(free / (1024 * 1024))
    }

    private func resolveCall(callId: String, ok: Bool, result: Any) {
        let wrapper: [String: Any] = ok ? ["ok": true, "result": result] : ["ok": false, "error": String(describing: result)]
        guard let payloadData = try? JSONSerialization.data(withJSONObject: wrapper),
              let payloadStr = String(data: payloadData, encoding: .utf8),
              let quotedIdData = try? JSONSerialization.data(withJSONObject: [callId]),
              let quotedPayloadData = try? JSONSerialization.data(withJSONObject: [payloadStr]),
              let quotedIdArr = String(data: quotedIdData, encoding: .utf8),
              let quotedPayloadArr = String(data: quotedPayloadData, encoding: .utf8) else { return }
        let quotedId = String(quotedIdArr.dropFirst().dropLast())
        let quotedPayload = String(quotedPayloadArr.dropFirst().dropLast())
        DispatchQueue.main.async { [weak self] in
            self?.webViewProvider()?.evaluateJavaScript("window.__taskeroResolve(\(quotedId), \(quotedPayload))", completionHandler: nil)
        }
    }
}
