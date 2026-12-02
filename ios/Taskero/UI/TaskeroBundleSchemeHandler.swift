import Foundation
import WebKit

public final class TaskeroBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    public static let scheme = "taskero"
    public static let host = "app"
    public static let baseUrlString = "taskero://app"

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "application/javascript; charset=utf-8",
        "mjs": "application/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "svg": "image/svg+xml",
        "json": "application/json; charset=utf-8",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "woff2": "font/woff2",
        "ico": "image/x-icon"
    ]

    public func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url,
              let rootUrl = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true) else {
            finishWithError(urlSchemeTask, code: 404)
            return
        }

        var relPath = url.path
        while relPath.hasPrefix("/") { relPath.removeFirst() }
        if relPath.isEmpty { relPath = "index.html" }

        let targetUrl = rootUrl.appendingPathComponent(relPath).standardizedFileURL
        let rootStd = rootUrl.standardizedFileURL
        guard targetUrl.path.hasPrefix(rootStd.path),
              let data = try? Data(contentsOf: targetUrl) else {
            finishWithError(urlSchemeTask, code: 404)
            return
        }

        let ext = targetUrl.pathExtension.lowercased()
        let mime = Self.mimeTypes[ext] ?? "application/octet-stream"
        let headers = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-cache"
        ]
        if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(resp)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } else {
            finishWithError(urlSchemeTask, code: 500)
        }
    }

    public func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private func finishWithError(_ task: WKURLSchemeTask, code: Int) {
        let err = NSError(domain: NSURLErrorDomain, code: code, userInfo: nil)
        task.didFailWithError(err)
    }
}
