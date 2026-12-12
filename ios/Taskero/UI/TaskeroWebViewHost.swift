import SwiftUI
import UIKit
import WebKit

public final class TaskeroServicesContainer {
    public static let shared = TaskeroServicesContainer()
    public let services = TaskeroNativeServices()
    public lazy var bgSyncManager: BackgroundSyncManager = BackgroundSyncManager(
        services: services,
        onBackgroundCompleted: { [weak self] in
            self?.activeDispatcher?.emitNativeEvent(["type": "background_sync_completed"])
        }
    )
    weak var activeDispatcher: TaskeroBridgeDispatcher?
}

struct AuthSheetRequest: Identifiable {
    let id = UUID()
    let mode: String
    let completion: ([String: Any]) -> Void
}

struct CameraSheetRequest: Identifiable {
    let id = UUID()
    let completion: ([String: Any]) -> Void
}

final class TaskeroWebHostController: ObservableObject, TaskeroUiHost {
    @Published var authSheet: AuthSheetRequest?
    @Published var cameraSheet: CameraSheetRequest?
    @Published var attachmentPreview: AttachmentPreviewItem?
    @Published var isDark = false

    let dispatcher: TaskeroBridgeDispatcher
    weak var webView: WKWebView?
    var isWebLoaded = false

    init() {
        let container = TaskeroServicesContainer.shared
        weak var weakSelf: TaskeroWebHostController?
        let d = TaskeroBridgeDispatcher(
            services: container.services,
            uiHost: nil,
            bgSyncManager: container.bgSyncManager,
            webViewProvider: { weakSelf?.webView }
        )
        self.dispatcher = d
        weakSelf = self
        d.uiHost = self
        container.activeDispatcher = d
        container.services.onPackAckFromNotification = { [weak d] actionId in
            d?.emitNativeEvent(["type": "pack_ack", "actionId": actionId])
        }
        container.services.onOpenBetaFeedbackPrompt = { [weak container, weak d] in
            container?.services.store.setPendingBetaFeedbackPrompt(true)
            d?.emitNativeEvent(["type": BetaFeedbackReminderNotifier.eventOpenPrompt])
        }
    }

    func launchAulaAuth(mode: String, completion: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async {
            self.authSheet = AuthSheetRequest(mode: mode) { result in
                self.authSheet = nil
                completion(result)
            }
        }
    }

    func launchCameraCapture(completion: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async {
            self.cameraSheet = CameraSheetRequest { result in
                self.cameraSheet = nil
                completion(result)
            }
        }
    }

    func openExternalUrl(_ urlString: String) {
        guard let url = IosUrlAndImageHelper.normalizeExternalUrl(urlString) else { return }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
    }

    func openAttachmentPreview(fileUrl: URL) {
        DispatchQueue.main.async {
            self.attachmentPreview = AttachmentPreviewItem(url: fileUrl)
        }
    }

    static func canvasBackgroundColor(isDark: Bool) -> UIColor {
        isDark
            ? UIColor(red: 20 / 255, green: 18 / 255, blue: 16 / 255, alpha: 1)
            : UIColor(red: 248 / 255, green: 245 / 255, blue: 238 / 255, alpha: 1)
    }

    func updateSystemBarTheme(isDark: Bool) {
        DispatchQueue.main.async {
            self.isDark = isDark
            let bg = Self.canvasBackgroundColor(isDark: isDark)
            self.webView?.overrideUserInterfaceStyle = isDark ? .dark : .light
            self.webView?.backgroundColor = bg
            self.webView?.scrollView.backgroundColor = bg
        }
    }

    func flushPendingShareIfReady() {
        guard isWebLoaded, let payload = TaskeroAppGroup.consumePendingSharePayload() else { return }
        var event: [String: Any] = ["type": "shared_intake"]
        for (k, v) in payload.toJsonDictionary() { event[k] = v }
        dispatcher.emitNativeEvent(event)
    }

    func handleIncomingUrl(_ url: URL) {
        if MitIdAppSwitchHelper.isTaskeroReturnUri(url.absoluteString) {
            NotificationCenter.default.post(name: .taskeroMitIdDidReturn, object: nil)
            dispatcher.emitNativeEvent(["type": "mitid_return"])
            return
        }
        if url.scheme?.lowercased() == TaskeroBundleSchemeHandler.scheme &&
            url.host?.lowercased() == "share-intake" {
            flushPendingShareIfReady()
        }
    }

    func notifyAuthResumeIfActive() {
        guard authSheet != nil else { return }
        NotificationCenter.default.post(name: .taskeroMitIdDidReturn, object: nil)
    }
}

struct TaskeroWebViewRepresentable: UIViewRepresentable {
    let controller: TaskeroWebHostController

    func makeCoordinator() -> Coordinator {
        Coordinator(controller: controller)
    }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(TaskeroBundleSchemeHandler(), forURLScheme: TaskeroBundleSchemeHandler.scheme)
        cfg.userContentController.add(controller.dispatcher, name: "TaskeroNative")

        let bg = TaskeroWebHostController.canvasBackgroundColor(isDark: controller.isDark)
        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.isOpaque = false
        wv.overrideUserInterfaceStyle = controller.isDark ? .dark : .light
        wv.backgroundColor = bg
        wv.scrollView.backgroundColor = bg
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.bouncesZoom = false
        wv.scrollView.minimumZoomScale = 1.0
        wv.scrollView.maximumZoomScale = 1.0
        wv.scrollView.delegate = context.coordinator
        wv.scrollView.pinchGestureRecognizer?.isEnabled = false
        wv.allowsBackForwardNavigationGestures = false
        wv.navigationDelegate = context.coordinator
        controller.webView = wv

        if let url = URL(string: "\(TaskeroBundleSchemeHandler.baseUrlString)/index.html") {
            wv.load(URLRequest(url: url))
        }
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, UIScrollViewDelegate {
        let controller: TaskeroWebHostController

        init(controller: TaskeroWebHostController) {
            self.controller = controller
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            controller.isWebLoaded = true
            controller.flushPendingShareIfReady()
            webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }
            if url.scheme?.lowercased() == TaskeroBundleSchemeHandler.scheme {
                if url.host?.lowercased() == TaskeroBundleSchemeHandler.host {
                    decisionHandler(.allow)
                } else {
                    if MitIdAppSwitchHelper.isTaskeroReturnUri(url.absoluteString) {
                        controller.handleIncomingUrl(url)
                    }
                    decisionHandler(.cancel)
                }
                return
            }
            if MitIdAppSwitchHelper.isTaskeroReturnUri(url.absoluteString) {
                controller.handleIncomingUrl(url)
                decisionHandler(.cancel)
                return
            }
            controller.openExternalUrl(url.absoluteString)
            decisionHandler(.cancel)
        }
    }
}
