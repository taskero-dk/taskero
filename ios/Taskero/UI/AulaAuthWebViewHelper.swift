import Foundation
import SwiftUI
import UIKit
import WebKit

public extension Notification.Name {
    static let taskeroMitIdDidReturn = Notification.Name("dk.taskero.app.mitIdDidReturn")
}

public enum AulaAuthWebHelper {
    public static let mobileUserAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
    private static let returnWakeupJs =
        "try{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));}catch(e){}"

    public static func isTaskeroReturnUri(_ rawUrl: String?) -> Bool {
        MitIdAppSwitchHelper.isTaskeroReturnUri(rawUrl)
    }

    public static func isTaskeroSchemeUri(_ rawUrl: String?) -> Bool {
        MitIdAppSwitchHelper.isTaskeroSchemeUri(rawUrl)
    }

    public static func isMitIdAppSwitchUrl(_ url: String) -> Bool {
        MitIdAppSwitchHelper.isMitIdAppSwitchUrl(url)
    }

    public static func rewriteCallbackParamsForTaskero(_ rawUrl: String) -> String {
        MitIdAppSwitchHelper.rewriteCallbackParamsForTaskero(rawUrl)
    }

    public static func extractMitIdAppSwitchUriString(_ rawUrl: String) -> String? {
        MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(rawUrl)
    }

    public static func launchExternalMitIdApp(_ rawUrl: String?, completion: ((Bool) -> Void)? = nil) {
        let cleaned = rawUrl.flatMap {
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl($0)
                ?? MitIdAppSwitchHelper.rewriteCallbackParamsForTaskero($0)
        }
        var candidates: [URL] = []
        if let cleaned, let url = URL(string: cleaned) { candidates.append(url) }
        for fallback in ["mitid-app://", "mitid://"] {
            if let url = URL(string: fallback), !candidates.contains(url) { candidates.append(url) }
        }

        func tryOpen(_ idx: Int) {
            guard idx < candidates.count else {
                completion?(false)
                return
            }
            let target = candidates[idx]
            let scheme = target.scheme?.lowercased() ?? ""
            let opts: [UIApplication.OpenExternalURLOptionsKey: Any] =
                (scheme == "https" || scheme == "http") ? [.universalLinksOnly: true] : [:]
            UIApplication.shared.open(target, options: opts) { ok in
                if ok { completion?(true) } else { tryOpen(idx + 1) }
            }
        }
        DispatchQueue.main.async { tryOpen(0) }
    }

    @MainActor
    public static func wakeAuthWebViewAfterMitIdReturn(
        _ webView: WKWebView,
        isPortalMode: Bool,
        httpBridge: AulaHttpBridge,
        onPortalLoaded: @escaping () -> Void
    ) {
        let current = webView.url?.absoluteString ?? ""
        if !MitIdAppSwitchHelper.isTaskeroSchemeUri(current) {
            webView.evaluateJavaScript(returnWakeupJs, completionHandler: nil)
        }
        if isPortalMode && current.hasPrefix("https://www.aula.dk/") {
            Task {
                await httpBridge.syncCookiesFromWebKit()
                onPortalLoaded()
            }
        }
    }

    public static func probePortalCookieSession(store: AulaSessionStore, httpBridge: AulaHttpBridge) -> Bool {
        let start = store.getLastApiVersion()
        for ver in start...(start + 12) {
            let res = httpBridge.performTextRequest(
                rawUrl: "https://www.aula.dk/api/v\(ver)/?method=profiles.getProfilesByLogin",
                method: "GET",
                attachAulaToken: false
            )
            if res.status == 410 { continue }
            if res.status == 200, res.bodyText.contains("\"OK\"") {
                store.setLastApiVersion(ver)
                store.saveCookieSession()
                return true
            }
            break
        }
        return false
    }
}

struct AuthWebViewRepresentable: UIViewRepresentable {
    let targetUrl: URL?
    let isPortalMode: Bool
    let httpBridge: AulaHttpBridge
    let onOAuthCallback: (URL) -> Void
    let onPortalLoaded: () -> Void
    let onExternalMitId: (String, String?, @escaping (URL) -> Void) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.customUserAgent = AulaAuthWebHelper.mobileUserAgent
        wv.navigationDelegate = context.coordinator
        wv.uiDelegate = context.coordinator
        context.coordinator.webView = wv
        if let targetUrl {
            context.coordinator.lastLoadedUrl = targetUrl
            wv.load(URLRequest(url: targetUrl))
        }
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.webView = uiView
        if let targetUrl, context.coordinator.lastLoadedUrl != targetUrl {
            context.coordinator.lastLoadedUrl = targetUrl
            uiView.load(URLRequest(url: targetUrl))
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var parent: AuthWebViewRepresentable
        var lastLoadedUrl: URL?
        weak var webView: WKWebView?
        private var returnObserver: NSObjectProtocol?

        init(parent: AuthWebViewRepresentable) {
            self.parent = parent
            super.init()
            returnObserver = NotificationCenter.default.addObserver(
                forName: .taskeroMitIdDidReturn,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                guard let self, let wv = self.webView else { return }
                Task { @MainActor in
                    AulaAuthWebHelper.wakeAuthWebViewAfterMitIdReturn(
                        wv,
                        isPortalMode: self.parent.isPortalMode,
                        httpBridge: self.parent.httpBridge,
                        onPortalLoaded: self.parent.onPortalLoaded
                    )
                }
            }
        }

        deinit {
            if let returnObserver { NotificationCenter.default.removeObserver(returnObserver) }
        }

        private func handleNavigationUrl(_ url: URL, in webView: WKWebView, allowInWindow: Bool) -> WKNavigationActionPolicy {
            let urlStr = url.absoluteString
            switch MitIdAppSwitchHelper.classifyWebNavigation(
                urlStr,
                isPortalMode: parent.isPortalMode,
                oauthRedirectUri: AulaSessionStore.redirectUri
            ) {
            case .swallowReturnLink:
                if MitIdAppSwitchHelper.isTaskeroReturnUri(urlStr) {
                    Task { @MainActor in
                        AulaAuthWebHelper.wakeAuthWebViewAfterMitIdReturn(
                            webView,
                            isPortalMode: parent.isPortalMode,
                            httpBridge: parent.httpBridge,
                            onPortalLoaded: parent.onPortalLoaded
                        )
                    }
                }
                return .cancel
            case .completeOAuth(let callbackUrl):
                if let cb = URL(string: callbackUrl) { parent.onOAuthCallback(cb) }
                return .cancel
            case .launchMitIdApp(let appSwitchUrl, let fallbackUrl):
                parent.onExternalMitId(appSwitchUrl, fallbackUrl) { fbUrl in
                    webView.load(URLRequest(url: fbUrl))
                }
                return .cancel
            case .swallowUnsupportedAppSwitch:
                return .cancel
            case .loadInWebView(let wrappedUrl):
                if let next = URL(string: wrappedUrl) { webView.load(URLRequest(url: next)) }
                return .cancel
            case .allowInWebView:
                if !allowInWindow { webView.load(URLRequest(url: url)) }
                return .allow
            case .launchExternal(let rawUrl):
                if let ext = URL(string: rawUrl) { UIApplication.shared.open(ext, options: [:], completionHandler: nil) }
                return .cancel
            }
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
            decisionHandler(handleNavigationUrl(url, in: webView, allowInWindow: true))
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard parent.isPortalMode, let cur = webView.url?.absoluteString, cur.hasPrefix("https://www.aula.dk/") else {
                return
            }
            Task {
                await parent.httpBridge.syncCookiesFromWebKit()
                parent.onPortalLoaded()
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                _ = handleNavigationUrl(url, in: webView, allowInWindow: false)
            }
            return nil
        }
    }
}
