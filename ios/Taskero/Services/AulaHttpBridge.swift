import Foundation
import WebKit

private final class BridgeRedirectDelegate: NSObject, URLSessionTaskDelegate {
    let followRedirects: Bool
    var hopCount = 0
    var blockedRedirect = false
    private let maxHops = 10

    init(followRedirects: Bool) {
        self.followRedirects = followRedirects
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        guard followRedirects else {
            completionHandler(nil)
            return
        }
        guard hopCount < maxHops,
              let nextUrl = request.url,
              AulaHttpBridge.isAllowedUrl(nextUrl.absoluteString) else {
            blockedRedirect = true
            completionHandler(nil)
            return
        }
        hopCount += 1
        var nextReq = request
        let nextHost = nextUrl.host?.lowercased() ?? ""
        let isTaskero = nextHost == "taskero.dk" || nextHost.hasSuffix(".taskero.dk")
        let isCoreAula = nextHost == "www.aula.dk" || nextHost == "app-private.aula.dk"
        if isTaskero {
            nextReq.setValue(nil, forHTTPHeaderField: "Cookie")
            nextReq.setValue(nil, forHTTPHeaderField: "Authorization")
            nextReq.setValue(nil, forHTTPHeaderField: "csrfp-token")
        } else if !isCoreAula {
            nextReq.setValue(nil, forHTTPHeaderField: "csrfp-token")
        }
        completionHandler(nextReq)
    }
}

public final class AulaHttpBridge {
    public struct HttpResult {
        public let status: Int
        public let bodyText: String
        public let headers: [String: String]
    }

    private struct BinaryResult {
        let status: Int
        let bytes: Data
        let headers: [String: String]
    }

    private static let allowedSuffixes = [
        "aula.dk",
        "unilogin.dk",
        "mitid.dk",
        "minuddannelse.net",
        "meebook.com",
        "easyiqcloud.dk",
        "docendo.dk",
        "systematic-momo.dk",
        "docs.google.com",
        "taskero.dk"
    ]

    private static let browserUserAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"

    private let store: AulaSessionStore
    private let cookieLock = NSLock()
    private var scopedCookies: [String: [String: String]] = [:]
    private let sharedCookieStorage = HTTPCookieStorage.shared

    public init(store: AulaSessionStore) {
        self.store = store
    }

    public static func isAllowedUrl(_ rawUrl: String) -> Bool {
        guard let url = URL(string: rawUrl),
              url.scheme?.lowercased() == "https",
              let host = url.host?.lowercased(), !host.isEmpty else {
            return false
        }
        return allowedSuffixes.contains { suffix in
            host == suffix || host.hasSuffix(".\(suffix)")
        }
    }

    public static func resolveAllowedRedirectUrl(currentUrl: URL, location: String) -> URL? {
        let clean = location.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty,
              let resolved = URL(string: clean, relativeTo: currentUrl)?.absoluteURL,
              isAllowedUrl(resolved.absoluteString) else {
            return nil
        }
        return resolved
    }

    @MainActor
    public func syncCookiesFromWebKit() async {
        let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        for cookie in cookies {
            sharedCookieStorage.setCookie(cookie)
        }
    }

    private func clearAulaCoreCookies() {
        guard store.getAuthMode() == "oauth" else { return }
        sharedCookieStorage.cookies?
            .filter { $0.domain.lowercased().contains("aula.dk") }
            .forEach { sharedCookieStorage.deleteCookie($0) }
    }

    public func clearSharedCookies() {
        sharedCookieStorage.cookies?.forEach { sharedCookieStorage.deleteCookie($0) }
        cookieLock.lock()
        scopedCookies.removeAll()
        cookieLock.unlock()
    }

    public func executeJsonRequest(_ args: [String: Any]) -> [String: Any] {
        let url = args["url"] as? String ?? ""
        let method = (args["method"] as? String ?? "GET").uppercased()
        let body = args["body"] as? String
        let attachToken = args["attachAulaToken"] as? Bool ?? false
        let forceRefreshAulaToken = args["forceRefreshAulaToken"] as? Bool ?? false
        let followRedirects = args["followRedirects"] as? Bool ?? true
        let sessionKey = (args["sessionKey"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var headers: [String: String] = [:]
        if let rawHeaders = args["headers"] as? [String: Any] {
            for (k, v) in rawHeaders {
                headers[k] = String(describing: v)
            }
        }
        let res = performTextRequest(
            rawUrl: url,
            method: method,
            customHeaders: headers,
            body: body,
            attachAulaToken: attachToken,
            allowRetry: true,
            sessionKey: sessionKey,
            followRedirects: followRedirects,
            forceRefreshAulaToken: forceRefreshAulaToken
        )
        var out: [String: Any] = ["status": res.status, "body": res.bodyText]
        if !res.headers.isEmpty {
            out["headers"] = res.headers
        }
        return out
    }

    public func performTextRequest(
        rawUrl: String,
        method: String = "GET",
        customHeaders: [String: String] = [:],
        body: String? = nil,
        attachAulaToken: Bool = false,
        allowRetry: Bool = true,
        sessionKey: String = "",
        followRedirects: Bool = true,
        forceRefreshAulaToken: Bool = false
    ) -> HttpResult {
        guard Self.isAllowedUrl(rawUrl) else {
            return HttpResult(status: 403, bodyText: #"{"error":"Domain not in Taskero Aula allowlist"}"#, headers: [:])
        }
        let binRes = performBinaryRequest(
            rawUrl: rawUrl,
            method: method,
            customHeaders: customHeaders,
            body: body,
            attachAulaToken: attachAulaToken,
            sessionKey: sessionKey,
            followRedirects: followRedirects,
            forceRefreshAulaToken: forceRefreshAulaToken
        )
        if (binRes.status == 401 || binRes.status == 403) &&
            allowRetry &&
            attachAulaToken &&
            store.getAuthMode() == "oauth" {
            clearAulaCoreCookies()
            if let renewed = store.renewAccessToken(force: true), !renewed.isEmpty {
                return performTextRequest(
                    rawUrl: rawUrl,
                    method: method,
                    customHeaders: customHeaders,
                    body: body,
                    attachAulaToken: true,
                    allowRetry: false,
                    sessionKey: sessionKey,
                    followRedirects: followRedirects,
                    forceRefreshAulaToken: false
                )
            }
        }
        let text = String(data: binRes.bytes, encoding: .utf8) ?? ""
        return HttpResult(status: binRes.status, bodyText: text, headers: binRes.headers)
    }

    public func downloadAllowlistedBytes(_ rawUrl: String) -> (Int, Data) {
        guard Self.isAllowedUrl(rawUrl), let host = URL(string: rawUrl)?.host?.lowercased() else {
            return (403, Data())
        }
        let isAulaHost = host.hasSuffix("aula.dk")
        let res = performBinaryRequest(
            rawUrl: rawUrl,
            method: "GET",
            customHeaders: [:],
            body: nil,
            attachAulaToken: isAulaHost,
            sessionKey: "",
            followRedirects: true
        )
        if (res.status == 401 || res.status == 403) &&
            isAulaHost &&
            store.getAuthMode() == "oauth" {
            clearAulaCoreCookies()
            if let renewed = store.renewAccessToken(force: true), !renewed.isEmpty {
                let retry = performBinaryRequest(
                    rawUrl: rawUrl,
                    method: "GET",
                    customHeaders: [:],
                    body: nil,
                    attachAulaToken: true,
                    sessionKey: "",
                    followRedirects: true
                )
                return (retry.status, retry.bytes)
            }
        }
        return (res.status, res.bytes)
    }

    private func performBinaryRequest(
        rawUrl: String,
        method: String,
        customHeaders: [String: String],
        body: String?,
        attachAulaToken: Bool,
        sessionKey: String,
        followRedirects: Bool,
        forceRefreshAulaToken: Bool = false
    ) -> BinaryResult {
        guard let parsed = URL(string: rawUrl), let host = parsed.host?.lowercased() else {
            return BinaryResult(status: 400, bytes: Data(), headers: [:])
        }
        let isCoreAulaApi = host == "www.aula.dk" || host == "app-private.aula.dk"
        let isTaskeroBackend = host == "taskero.dk" || host.hasSuffix(".taskero.dk")

        var targetUrlStr = rawUrl
        if !isTaskeroBackend && attachAulaToken && isCoreAulaApi && store.getAuthMode() == "oauth" {
            let resolvedToken: String?
            if forceRefreshAulaToken {
                clearAulaCoreCookies()
                resolvedToken = store.renewAccessToken(force: true) ?? store.ensureValidAccessToken()
            } else {
                resolvedToken = store.ensureValidAccessToken()
            }
            if let token = resolvedToken, !token.isEmpty,
               !targetUrlStr.contains("access_token=") {
                let sep = targetUrlStr.contains("?") ? "&" : "?"
                targetUrlStr = "\(targetUrlStr)\(sep)access_token=\(HttpSessionHelper.urlEnc(token))"
            }
        }
        guard let targetUrl = URL(string: targetUrlStr) else {
            return BinaryResult(status: 400, bytes: Data(), headers: [:])
        }

        var req = URLRequest(url: targetUrl, timeoutInterval: 25)
        req.httpMethod = method
        req.httpShouldHandleCookies = false
        req.setValue(Self.browserUserAgent, forHTTPHeaderField: "User-Agent")

        let useScopedJar = !sessionKey.isEmpty && !isTaskeroBackend
        let cookieHeader = buildCookieHeader(for: targetUrl, useScopedJar: useScopedJar, sessionKey: sessionKey, isTaskeroBackend: isTaskeroBackend)
        if let cookieHeader, !cookieHeader.isEmpty {
            req.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
            if isCoreAulaApi, let csrf = extractCookieValue(cookieHeader, name: "Csrfp-Token"), !csrf.isEmpty {
                req.setValue(csrf, forHTTPHeaderField: "csrfp-token")
            }
        }
        for (k, v) in customHeaders {
            if isCoreAulaApi && k.caseInsensitiveCompare("Authorization") == .orderedSame { continue }
            req.setValue(v, forHTTPHeaderField: k)
        }
        if method == "POST" {
            if !customHeaders.keys.contains(where: { $0.caseInsensitiveCompare("Content-Type") == .orderedSame }) {
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            req.httpBody = (body ?? "").data(using: .utf8)
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 25
        config.httpCookieStorage = nil
        let delegate = BridgeRedirectDelegate(followRedirects: followRedirects)
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let sem = DispatchSemaphore(value: 0)
        var result = BinaryResult(status: 599, bytes: Data(#"{"error":"Network error"}"#.utf8), headers: [:])
        session.dataTask(with: req) { [weak self] data, response, err in
            defer { sem.signal() }
            if delegate.blockedRedirect {
                result = BinaryResult(
                    status: 403,
                    bytes: Data(#"{"error":"Redirect target not in Taskero Aula allowlist"}"#.utf8),
                    headers: [:]
                )
                return
            }
            if let err {
                let errJson = (try? JSONSerialization.data(withJSONObject: ["error": err.localizedDescription])) ?? Data()
                result = BinaryResult(status: 599, bytes: errJson, headers: [:])
                return
            }
            guard let http = response as? HTTPURLResponse else { return }
            if !isTaskeroBackend {
                self?.persistResponseCookies(http: http, url: targetUrl, useScopedJar: useScopedJar, sessionKey: sessionKey)
            }
            var outHeaders: [String: String] = [:]
            if let loc = http.value(forHTTPHeaderField: "Location"), !loc.isEmpty {
                outHeaders["location"] = loc
            }
            result = BinaryResult(status: http.statusCode, bytes: data ?? Data(), headers: outHeaders)
        }.resume()
        _ = sem.wait(timeout: .now() + 28)
        return result
    }

    private func buildCookieHeader(for url: URL, useScopedJar: Bool, sessionKey: String, isTaskeroBackend: Bool) -> String? {
        if isTaskeroBackend { return nil }
        if useScopedJar {
            cookieLock.lock()
            defer { cookieLock.unlock() }
            guard let jar = scopedCookies[sessionKey], !jar.isEmpty else { return nil }
            return jar.map { "\($0.key)=\($0.value)" }.joined(separator: "; ")
        }
        guard let cookies = sharedCookieStorage.cookies(for: url), !cookies.isEmpty else { return nil }
        return cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }

    private func persistResponseCookies(http: HTTPURLResponse, url: URL, useScopedJar: Bool, sessionKey: String) {
        var headerMap: [String: String] = [:]
        for (k, v) in http.allHeaderFields {
            headerMap[String(describing: k)] = String(describing: v)
        }
        let parsed = HTTPCookie.cookies(withResponseHeaderFields: headerMap, for: url)
        guard !parsed.isEmpty else { return }
        if useScopedJar {
            cookieLock.lock()
            var jar = scopedCookies[sessionKey] ?? [:]
            for c in parsed { jar[c.name] = c.value }
            scopedCookies[sessionKey] = jar
            cookieLock.unlock()
        } else {
            sharedCookieStorage.setCookies(parsed, for: url, mainDocumentURL: url)
        }
    }

    private func extractCookieValue(_ cookieHeader: String, name: String) -> String? {
        for part in cookieHeader.split(separator: ";") {
            let trimmed = part.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("\(name)=") {
                return String(trimmed.dropFirst(name.count + 1))
            }
        }
        return nil
    }
}
