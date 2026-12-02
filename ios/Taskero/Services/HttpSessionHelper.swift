import Foundation

public struct HttpSessionResponse {
    public let status: Int
    public let url: String
    public let body: String
    public let location: String?
}

private final class IsolatedRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

public final class HttpSessionHelper {
    private let userAgent: String
    private let cookieStorage = HTTPCookieStorage()
    private let redirectDelegate = IsolatedRedirectDelegate()
    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpCookieStorage = cookieStorage
        cfg.httpCookieAcceptPolicy = .always
        cfg.httpShouldSetCookies = true
        cfg.timeoutIntervalForRequest = 25
        cfg.timeoutIntervalForResource = 65
        return URLSession(configuration: cfg, delegate: redirectDelegate, delegateQueue: nil)
    }()

    public init(userAgent: String) {
        self.userAgent = userAgent
    }

    deinit {
        session.invalidateAndCancel()
    }

    public func request(
        method: String,
        url: String,
        body: String? = nil,
        contentType: String? = nil,
        extraHeaders: [String: String] = [:]
    ) throws -> HttpSessionResponse {
        guard let targetUrl = URL(string: url) else {
            throw NSError(domain: "HttpSessionHelper", code: 1, userInfo: [NSLocalizedDescriptionKey: "Ugyldig URL: \(url)"])
        }
        var req = URLRequest(url: targetUrl, timeoutInterval: 65)
        req.httpMethod = method
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("da-DK,da;q=0.9,en-US;q=0.8", forHTTPHeaderField: "Accept-Language")
        if let contentType {
            req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        for (k, v) in extraHeaders {
            req.setValue(v, forHTTPHeaderField: k)
        }
        if let cookies = cookieStorage.cookies(for: targetUrl), !cookies.isEmpty {
            let header = HTTPCookie.requestHeaderFields(with: cookies)
            for (k, v) in header {
                req.setValue(v, forHTTPHeaderField: k)
            }
        }
        if let body {
            req.httpBody = body.data(using: .utf8)
        } else if method == "POST" || method == "PUT" {
            req.httpBody = Data()
        }

        let sem = DispatchSemaphore(value: 0)
        var outResp: HttpSessionResponse?
        var outErr: Error?
        session.dataTask(with: req) { [weak self] data, response, err in
            defer { sem.signal() }
            if let err {
                outErr = err
                return
            }
            guard let http = response as? HTTPURLResponse else {
                outErr = NSError(domain: "HttpSessionHelper", code: 2, userInfo: [NSLocalizedDescriptionKey: "Intet HTTP-svar"])
                return
            }
            if let self {
                var headerFields: [String: String] = [:]
                for (k, v) in http.allHeaderFields {
                    headerFields[String(describing: k)] = String(describing: v)
                }
                let parsedCookies = HTTPCookie.cookies(withResponseHeaderFields: headerFields, for: targetUrl)
                self.cookieStorage.setCookies(parsedCookies, for: targetUrl, mainDocumentURL: targetUrl)
            }
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            outResp = HttpSessionResponse(
                status: http.statusCode,
                url: url,
                body: text,
                location: http.value(forHTTPHeaderField: "Location")
            )
        }.resume()
        if sem.wait(timeout: .now() + 68) == .timedOut {
            throw NSError(domain: "HttpSessionHelper", code: NSURLErrorTimedOut, userInfo: [NSLocalizedDescriptionKey: "Netværks-timeout fra \(url)"])
        }
        if let outErr { throw outErr }
        return outResp!
    }

    public func followRedirectsUntilPage(_ startUrl: String) throws -> HttpSessionResponse {
        var current = startUrl
        for _ in 0..<12 {
            let res = try request(method: "GET", url: current)
            if (300...399).contains(res.status), let loc = res.location, !loc.isEmpty {
                current = Self.resolveUrl(base: current, rel: loc)
            } else {
                return res
            }
        }
        throw NSError(domain: "HttpSessionHelper", code: 3, userInfo: [NSLocalizedDescriptionKey: "For mange redirects fra \(startUrl)"])
    }

    public func postFormFollowRedirects(url: String, data: [String: String], referer: String) throws -> HttpSessionResponse {
        let first = try request(
            method: "POST",
            url: url,
            body: Self.encodeForm(data),
            contentType: "application/x-www-form-urlencoded",
            extraHeaders: ["Referer": referer]
        )
        if (300...399).contains(first.status), let loc = first.location, !loc.isEmpty {
            return try followRedirectsUntilPage(Self.resolveUrl(base: url, rel: loc))
        }
        return first
    }

    public func findCookie(_ name: String) -> String {
        cookieStorage.cookies?.last(where: { $0.name == name })?.value ?? ""
    }

    public static func extractFirstForm(_ html: String) -> (String, String) {
        let pattern = #"<form\b([^>]*)>([\s\S]*?)</form>"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let attrsRange = Range(match.range(at: 1), in: html),
              let bodyRange = Range(match.range(at: 2), in: html) else {
            return ("", "")
        }
        let attrs = String(html[attrsRange])
        let action = firstCapture(pattern: #"\baction\s*=\s*(['"])(.*?)\1"#, in: attrs, group: 2) ?? ""
        return (decodeHtml(action), String(html[bodyRange]))
    }

    public static func extractFormContaining(_ html: String, needle: String) -> (String, String) {
        let pattern = #"<form\b([^>]*)>([\s\S]*?)</form>"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return extractFirstForm(html)
        }
        let matches = regex.matches(in: html, range: NSRange(html.startIndex..., in: html))
        for match in matches {
            guard let attrsRange = Range(match.range(at: 1), in: html),
                  let bodyRange = Range(match.range(at: 2), in: html) else { continue }
            let body = String(html[bodyRange])
            if body.contains(needle) {
                let attrs = String(html[attrsRange])
                let action = firstCapture(pattern: #"\baction\s*=\s*(['"])(.*?)\1"#, in: attrs, group: 2) ?? ""
                return (decodeHtml(action), body)
            }
        }
        return extractFirstForm(html)
    }

    public static func extractInputs(_ formHtml: String) -> [String: String] {
        var out: [String: String] = [:]
        guard let tagRegex = try? NSRegularExpression(pattern: #"<input\b[^>]*>"#, options: [.caseInsensitive]) else {
            return out
        }
        for match in tagRegex.matches(in: formHtml, range: NSRange(formHtml.startIndex..., in: formHtml)) {
            guard let range = Range(match.range, in: formHtml) else { continue }
            let tag = String(formHtml[range])
            guard let rawName = firstCapture(pattern: #"\bname\s*=\s*(['"])(.*?)\1"#, in: tag, group: 2) else { continue }
            let rawVal = firstCapture(pattern: #"\bvalue\s*=\s*(['"])(.*?)\1"#, in: tag, group: 2) ?? ""
            out[decodeHtml(rawName)] = decodeHtml(rawVal)
        }
        return out
    }

    public static func decodeHtml(_ raw: String) -> String {
        var out = raw
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
            .replacingOccurrences(of: "&#x27;", with: "'")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
        out = replaceNumericEntities(in: out, pattern: #"&#x([0-9a-fA-F]+);"#, radix: 16)
        out = replaceNumericEntities(in: out, pattern: #"&#(\d+);"#, radix: 10)
        return out
    }

    private static func replaceNumericEntities(in input: String, pattern: String, radix: Int) -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return input }
        let ns = input as NSString
        var result = input
        for m in regex.matches(in: input, range: NSRange(location: 0, length: ns.length)).reversed() {
            let codeStr = ns.substring(with: m.range(at: 1))
            if let code = UInt32(codeStr, radix: radix), let scalar = UnicodeScalar(code),
               let r = Range(m.range, in: result) {
                result.replaceSubrange(r, with: String(scalar))
            }
        }
        return result
    }

    public static func firstCapture(pattern: String, in text: String, group: Int) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let range = Range(match.range(at: group), in: text) else {
            return nil
        }
        return String(text[range])
    }

    public static func urlEnc(_ s: String) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    public static func encodeForm(_ map: [String: String]) -> String {
        map.map { "\(urlEnc($0.key))=\(urlEnc($0.value))" }.joined(separator: "&")
    }

    public static func resolveUrl(base: String, rel: String) -> String {
        if rel.hasPrefix("http://") || rel.hasPrefix("https://") { return rel }
        guard let baseUrl = URL(string: base), let resolved = URL(string: rel, relativeTo: baseUrl) else {
            return rel
        }
        return resolved.absoluteString
    }

    public static func parseQueryParams(_ query: String) -> [String: String] {
        var out: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2 else { continue }
            let k = String(parts[0]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String(parts[0])
            let v = String(parts[1]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String(parts[1])
            out[k] = v
        }
        return out
    }
}
