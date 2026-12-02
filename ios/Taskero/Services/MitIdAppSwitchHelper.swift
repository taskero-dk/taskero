import Foundation

public enum MitIdWebNavAction: Equatable {
    case swallowReturnLink
    case completeOAuth(String)
    case launchMitIdApp(appSwitchUrl: String, fallbackUrl: String?)
    case swallowUnsupportedAppSwitch
    case loadInWebView(String)
    case allowInWebView
    case launchExternal(String)
}

/// Pure MitID app-switch URL parsing, Safari/Chrome callback rewriting, and deep-link routing helper.
public enum MitIdAppSwitchHelper {
    public static let taskeroReturnScheme = "taskero"
    public static let taskeroReturnHost = "mitid-return"
    public static let taskeroReturnUrl = "taskero://mitid-return"

    private static let callbackKeys: Set<String> = [
        "returnurl", "return_url", "redirecturl", "redirect_url",
        "callbackurl", "callback_url", "appswitch", "app_switch", "returnappurl", "return_app_url"
    ]
    private static let inAppAuthHosts: Set<String> = [
        "login.aula.dk", "www.aula.dk", "broker.unilogin.dk", "nemlog-in.mitid.dk", "www.mitid.dk", "mitid.dk"
    ]
    private static let mitIdPackages: Set<String> = ["dk.mitid.app.android", "dk.mitid.codeapp.android"]
    private static let chromePackages: Set<String> = [
        "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary"
    ]

    private struct ParsedUri {
        let scheme: String
        let authorityPath: String
        let host: String
        let path: String
        let query: String
        let fragment: String
    }

    private struct ParsedIntent {
        let innerUrl: String
        let pkg: String?
        let fallback: String?
    }

    public static func isTaskeroReturnUri(_ rawUrl: String?) -> Bool {
        let trimmed = rawUrl?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard let parts = parseUri(trimmed) else { return false }
        if parts.scheme == taskeroReturnScheme && parts.host == taskeroReturnHost {
            return true
        }
        let isTaskeroWebHost = parts.host == "taskero.dk" || parts.host == "www.taskero.dk"
        let lowPath = parts.path.lowercased()
        return parts.scheme == "https" && isTaskeroWebHost && (lowPath == "/mitid-return" || lowPath == "/mitid-return/")
    }

    public static func isTaskeroSchemeUri(_ rawUrl: String?) -> Bool {
        let trimmed = rawUrl?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        return trimmed.hasPrefix("\(taskeroReturnScheme)://")
    }

    public static func isMitIdAppSwitchUrl(_ rawUrl: String) -> Bool {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        if trimmed.lowercased().hasPrefix("intent://") {
            guard let parsed = parseIntent(trimmed) else { return false }
            return parsed.pkg.map { mitIdPackages.contains($0.lowercased()) } == true || isMitIdAppSwitchUrl(parsed.innerUrl)
        }
        guard let parts = parseUri(trimmed) else { return false }
        return parts.scheme == "mitid-app" || parts.scheme == "mitid" ||
            parts.host == "appswitch.mitid.dk" || parts.host.hasSuffix(".appswitch.mitid.dk") ||
            parts.host == "appswitchmitid.page.link" || parts.host.hasSuffix(".appswitchmitid.page.link") ||
            ((parts.host == "www.mitid.dk" || parts.host == "mitid.dk") && parts.path.lowercased().hasPrefix("/mitid-app"))
    }

    public static func rewriteCallbackParamsForTaskero(_ rawUrl: String) -> String {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = parseUri(trimmed) else { return rawUrl }
        if parts.authorityPath.isEmpty && parts.query.isEmpty { return rawUrl }
        let encodedReturn = HttpSessionHelper.urlEnc(taskeroReturnUrl)
        let pairs = parts.query.isEmpty ? [] : parts.query.split(separator: "&").map(String.init).filter { !$0.isEmpty }
        var hasCallback = false
        var updated = pairs.map { pair -> String in
            let key = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? pair
            if callbackKeys.contains(key.lowercased()) {
                hasCallback = true
                return "\(key)=\(encodedReturn)"
            }
            return pair
        }
        if !hasCallback { updated.append("returnUrl=\(encodedReturn)") }
        let queryPart = updated.isEmpty ? "" : "?\(updated.joined(separator: "&"))"
        return "\(parts.scheme)://\(parts.authorityPath)\(queryPart)\(parts.fragment)"
    }

    public static func extractAndRewriteMitIdAppSwitchUrl(_ rawUrl: String) -> String? {
        extractInternal(rawUrl.trimmingCharacters(in: .whitespacesAndNewlines), depth: 0)
    }

    public static func extractFallbackUrl(_ rawUrl: String) -> String? {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasPrefix("intent://") {
            guard let parsed = parseIntent(trimmed) else { return nil }
            return safeInAppUrl(parsed.fallback) ?? extractFallbackUrl(parsed.innerUrl)
        }
        guard let parts = parseUri(trimmed) else { return nil }
        if parts.host == "appswitchmitid.page.link" || parts.host.hasSuffix(".appswitchmitid.page.link") {
            return safeInAppUrl(queryParam(parts.query, key: "afl"))
        }
        return nil
    }

    public static func classifyWebNavigation(_ rawUrl: String, isPortalMode: Bool, oauthRedirectUri: String) -> MitIdWebNavAction {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .allowInWebView }
        if isTaskeroSchemeUri(trimmed) || isTaskeroReturnUri(trimmed) { return .swallowReturnLink }
        if !isPortalMode && trimmed.hasPrefix(oauthRedirectUri) { return .completeOAuth(trimmed) }

        if let appSwitch = extractAndRewriteMitIdAppSwitchUrl(trimmed) {
            return .launchMitIdApp(appSwitchUrl: appSwitch, fallbackUrl: extractFallbackUrl(trimmed))
        }
        if isMitIdAppSwitchUrl(trimmed) { return .swallowUnsupportedAppSwitch }

        if let wrapped = extractBrowserWrappedUrl(trimmed) {
            if !isPortalMode && wrapped.hasPrefix(oauthRedirectUri) { return .completeOAuth(wrapped) }
            if let appSwitch = extractAndRewriteMitIdAppSwitchUrl(wrapped) {
                return .launchMitIdApp(appSwitchUrl: appSwitch, fallbackUrl: extractFallbackUrl(trimmed))
            }
            return safeInAppUrl(wrapped) != nil ? .loadInWebView(wrapped) : .swallowUnsupportedAppSwitch
        }
        if isBrowserTargetUrl(trimmed) { return .swallowUnsupportedAppSwitch }

        let low = trimmed.lowercased()
        if low.hasPrefix("http://") || low.hasPrefix("https://") || low.hasPrefix("about:") {
            return .allowInWebView
        }
        return .launchExternal(trimmed)
    }

    private static func extractInternal(_ rawUrl: String, depth: Int) -> String? {
        guard !rawUrl.isEmpty, depth <= 4 else { return nil }
        if rawUrl.lowercased().hasPrefix("intent://") {
            guard let parsed = parseIntent(rawUrl) else { return nil }
            if let extracted = extractInternal(parsed.innerUrl, depth: depth + 1) { return extracted }
            if let pkg = parsed.pkg?.lowercased(), mitIdPackages.contains(pkg) {
                return rewriteCallbackParamsForTaskero(parsed.innerUrl)
            }
            return nil
        }
        guard let parts = parseUri(rawUrl) else { return nil }
        if parts.host == "appswitchmitid.page.link" || parts.host.hasSuffix(".appswitchmitid.page.link") {
            guard let inner = queryParam(parts.query, key: "link") else { return nil }
            return extractInternal(inner, depth: depth + 1)
        }
        if parts.scheme == "mitid-app" || parts.scheme == "mitid" {
            return rewriteCallbackParamsForTaskero(rawUrl)
        }
        let isAppswitch = parts.host == "appswitch.mitid.dk" || parts.host.hasSuffix(".appswitch.mitid.dk")
        let isMitIdPath = (parts.host == "www.mitid.dk" || parts.host == "mitid.dk") && parts.path.lowercased().hasPrefix("/mitid-app")
        return (isAppswitch || isMitIdPath) && !parts.query.isEmpty ? rewriteCallbackParamsForTaskero(rawUrl) : nil
    }

    private static func isBrowserTargetUrl(_ rawUrl: String) -> Bool {
        let low = rawUrl.lowercased()
        if low.hasPrefix("googlechrome://") || low.hasPrefix("googlechromes://") ||
            low.hasPrefix("x-safari-https://") || low.hasPrefix("x-safari-http://") ||
            low.hasPrefix("com.apple.mobilesafari://") || low.hasPrefix("android-app://com.android.chrome") {
            return true
        }
        return low.hasPrefix("intent://") && (parseIntent(rawUrl)?.pkg.map { chromePackages.contains($0.lowercased()) } ?? false)
    }

    private static func extractBrowserWrappedUrl(_ rawUrl: String) -> String? {
        let low = rawUrl.lowercased()
        if low.hasPrefix("intent://") {
            guard let parsed = parseIntent(rawUrl),
                  let pkg = parsed.pkg?.lowercased(), chromePackages.contains(pkg) else { return nil }
            let innerLow = parsed.innerUrl.lowercased()
            if innerLow.hasPrefix("googlechrome://") || innerLow.hasPrefix("googlechromes://") {
                return extractBrowserWrappedUrl(parsed.innerUrl) ?? parsed.fallback
            }
            return parsed.innerUrl
        }
        if low.hasPrefix("googlechrome://") || low.hasPrefix("googlechromes://") ||
            low.hasPrefix("x-safari-https://") || low.hasPrefix("x-safari-http://") {
            guard let parts = parseUri(rawUrl) else { return nil }
            if let wrapped = queryParam(parts.query, key: "url") { return wrapped }
            if !parts.authorityPath.isEmpty && parts.host != "navigate" {
                let targetScheme = parts.scheme == "x-safari-http" ? "http" : "https"
                let q = parts.query.isEmpty ? "" : "?\(parts.query)"
                return "\(targetScheme)://\(parts.authorityPath)\(q)\(parts.fragment)"
            }
        }
        return nil
    }

    private static func safeInAppUrl(_ candidate: String?) -> String? {
        guard let url = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !url.isEmpty,
              let parts = parseUri(url) else { return nil }
        return parts.scheme == "https" && !isMitIdAppSwitchUrl(url) && inAppAuthHosts.contains(parts.host) ? url : nil
    }

    private static func parseIntent(_ rawUrl: String) -> ParsedIntent? {
        guard rawUrl.lowercased().hasPrefix("intent://") else { return nil }
        let afterScheme = String(rawUrl.dropFirst(9))
        let body: String
        let meta: String
        if let idx = afterScheme.range(of: "#Intent;") {
            body = String(afterScheme[..<idx.lowerBound])
            meta = String(afterScheme[idx.upperBound...])
        } else {
            body = afterScheme
            meta = ""
        }
        var scheme = "https"
        var pkg: String?
        var fallback: String?
        for token in meta.split(separator: ";").map(String.init) {
            if token.hasPrefix("scheme=") {
                let s = String(token.dropFirst(7))
                if !s.isEmpty { scheme = s }
            } else if token.hasPrefix("package=") {
                let p = String(token.dropFirst(8))
                if !p.isEmpty { pkg = p }
            } else if token.hasPrefix("S.browser_fallback_url=") {
                fallback = decodeUrlComponent(String(token.dropFirst(23)))
            }
        }
        return ParsedIntent(innerUrl: "\(scheme)://\(body)", pkg: pkg, fallback: fallback)
    }

    private static func parseUri(_ rawUrl: String) -> ParsedUri? {
        guard let sepRange = rawUrl.range(of: "://") else { return nil }
        let scheme = String(rawUrl[..<sepRange.lowerBound]).lowercased()
        guard !scheme.isEmpty else { return nil }
        let rest = String(rawUrl[sepRange.upperBound...])
        let fragment: String
        let noFrag: String
        if let fragIdx = rest.firstIndex(of: "#") {
            fragment = String(rest[fragIdx...])
            noFrag = String(rest[..<fragIdx])
        } else {
            fragment = ""
            noFrag = rest
        }
        let authorityPath: String
        let query: String
        if let qIdx = noFrag.firstIndex(of: "?") {
            authorityPath = String(noFrag[..<qIdx])
            query = String(noFrag[noFrag.index(after: qIdx)...])
        } else {
            authorityPath = noFrag
            query = ""
        }
        let host: String
        let path: String
        if let slashIdx = authorityPath.firstIndex(of: "/") {
            host = String(authorityPath[..<slashIdx]).lowercased()
            path = String(authorityPath[slashIdx...])
        } else {
            host = authorityPath.lowercased()
            path = ""
        }
        return ParsedUri(scheme: scheme, authorityPath: authorityPath, host: host, path: path, query: query, fragment: fragment)
    }

    private static func queryParam(_ rawQuery: String, key: String) -> String? {
        for pair in rawQuery.split(separator: "&").map(String.init) {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            if parts.count == 2 && String(parts[0]) == key {
                let decoded = decodeUrlComponent(String(parts[1]))
                if !decoded.isEmpty { return decoded }
            }
        }
        return nil
    }

    private static func decodeUrlComponent(_ value: String) -> String {
        value.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? value
    }
}
