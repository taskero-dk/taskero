import Foundation
import WebKit

public final class HeadlessSyncWebViewRunner: NSObject, WKNavigationDelegate {
    public struct RunResult {
        public let status: String
        public let error: String?
    }

    private let lock = NSLock()
    private var webView: WKWebView?
    private var dispatcher: TaskeroBridgeDispatcher?
    private var finished = false
    private let sem = DispatchSemaphore(value: 0)
    private var result = RunResult(status: "error", error: "Baggrundssynk tidsgrænse")

    public func run(services: TaskeroNativeServices, timeoutSec: TimeInterval = 45) -> RunResult {
        DispatchQueue.main.async { [weak self] in
            self?.startWebView(services: services)
        }
        _ = sem.wait(timeout: .now() + timeoutSec)
        cleanup()
        lock.lock()
        let out = result
        lock.unlock()
        return out
    }

    public func cancel() {
        complete(with: RunResult(status: "error", error: "Baggrundssynk afbrudt"))
        cleanup()
    }

    private func startWebView(services: TaskeroNativeServices) {
        lock.lock()
        let alreadyDone = finished
        lock.unlock()
        guard !alreadyDone else { return }

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(TaskeroBundleSchemeHandler(), forURLScheme: TaskeroBundleSchemeHandler.scheme)
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 320), configuration: config)

        let bridge = TaskeroBridgeDispatcher(
            services: services,
            uiHost: nil,
            onBackgroundReport: { [weak self] report in
                let ok = report["ok"] as? Bool ?? false
                let status = report["status"] as? String ?? (ok ? "synced" : "error")
                let err = (report["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                self?.complete(with: RunResult(status: status, error: err))
            },
            webViewProvider: { [weak wv] in wv }
        )
        config.userContentController.add(bridge, name: "TaskeroNative")
        wv.navigationDelegate = self
        self.dispatcher = bridge
        self.webView = wv

        if let url = URL(string: "\(TaskeroBundleSchemeHandler.baseUrlString)/bg-sync.html") {
            wv.load(URLRequest(url: url))
        } else {
            complete(with: RunResult(status: "error", error: "Mangler bg-sync.html"))
        }
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        complete(with: RunResult(status: "error", error: error.localizedDescription))
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        complete(with: RunResult(status: "error", error: error.localizedDescription))
    }

    private func complete(with res: RunResult) {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        result = res
        lock.unlock()
        sem.signal()
    }

    private func cleanup() {
        let tearDown = { [weak self] in
            guard let self else { return }
            self.webView?.stopLoading()
            self.webView?.configuration.userContentController.removeScriptMessageHandler(forName: "TaskeroNative")
            self.webView = nil
            self.dispatcher = nil
        }
        if Thread.isMainThread {
            tearDown()
        } else {
            DispatchQueue.main.sync(execute: tearDown)
        }
    }
}
