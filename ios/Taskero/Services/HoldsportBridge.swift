import Foundation

public final class HoldsportBridge {
    public static let apiHost = "api.holdsport.dk"
    public static let apiOrigin = "https://api.holdsport.dk"
    public static let keyUsername = "hs_username"
    public static let keyPassword = "hs_password"
    private static let userAgent = "Taskero/1.0"
    private static let allowedMethods: Set<String> = ["GET", "POST", "PUT", "DELETE"]
    private static let paymentHostSuffixes = ["holdsport.dk", "sportmember.dk"]
    private static let redirectStatuses: Set<Int> = [301, 302, 303, 307, 308]

    private let secretStore: SecretStoreProtocol
    private let transport: HoldsportTransportProtocol
    private let credLock = NSLock()

    public init(
        secretStore: SecretStoreProtocol = KeychainSecretStore(service: "dk.taskero.app.holdsport"),
        transport: HoldsportTransportProtocol = URLSessionHoldsportTransport()
    ) {
        self.secretStore = secretStore
        self.transport = transport
    }

    public static func isAllowedApiUrl(_ rawUrl: String) -> Bool {
        guard !rawUrl.isEmpty, !hasForbiddenUrlChars(rawUrl) else { return false }
        guard let comps = URLComponents(string: rawUrl),
              comps.scheme?.lowercased() == "https",
              comps.user == nil,
              comps.password == nil,
              comps.port == nil,
              comps.host?.lowercased() == apiHost else {
            return false
        }
        let encodedPath = comps.percentEncodedPath
        return encodedPath.hasPrefix("/v1/") && !hasDotTraversal(encodedPath) && !hasDotTraversal(comps.path)
    }

    public static func resolveApiUrl(_ rawPath: String) -> String? {
        let path = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard path.hasPrefix("/v1/"), !path.hasPrefix("//") else { return nil }
        guard !hasForbiddenUrlChars(path),
              !path.contains("\\"),
              !path.contains("@"),
              !path.contains("#") else {
            return nil
        }
        let candidate = "\(apiOrigin)\(path)"
        return isAllowedApiUrl(candidate) ? candidate : nil
    }

    public static func isAllowedPaymentUrl(_ rawUrl: String) -> Bool {
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !hasForbiddenUrlChars(trimmed) else { return false }
        guard let comps = URLComponents(string: trimmed),
              comps.scheme?.lowercased() == "https",
              comps.user == nil,
              comps.password == nil,
              let host = comps.host?.lowercased(), !host.isEmpty else {
            return false
        }
        return paymentHostSuffixes.contains { suffix in
            host == suffix || host.hasSuffix(".\(suffix)")
        }
    }

    public static func buildBasicAuthHeader(loginId: String, password: String) -> String {
        let encoded = Data("\(loginId):\(password)".utf8).base64EncodedString()
        return "Basic \(encoded)"
    }

    public static func redactSecrets(_ text: String, secrets: [String?]) -> String {
        var out = text
        if let regex = try? NSRegularExpression(pattern: "Basic\\s+[A-Za-z0-9+/=]+", options: [.caseInsensitive]) {
            let range = NSRange(out.startIndex..., in: out)
            out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: "Basic [REDACTED]")
        }
        for secret in secrets {
            if let s = secret, !s.isEmpty {
                out = out.replacingOccurrences(of: s, with: "[REDACTED]")
            }
        }
        return out
    }

    public func dispatch(method: String, args: [String: Any], uiHost: TaskeroUiHost?) -> Any? {
        switch method {
        case "holdsportSaveCredentials":
            return saveCredentials(args)
        case "holdsportHasCredentials":
            return hasCredentialsDict()
        case "holdsportClearCredentials":
            return clearCredentials()
        case "holdsportRequest":
            return executeRequest(args)
        case "holdsportOpenPaymentUrl":
            return openPaymentUrl(args, openExternal: uiHost.map { host in { url in host.openExternalUrl(url) } })
        default:
            return nil
        }
    }

    public func hasCredentials() -> Bool {
        credLock.lock()
        defer { credLock.unlock() }
        return loadCredentialsLocked() != nil
    }

    public func hasCredentialsDict() -> [String: Any] {
        ["hasCredentials": hasCredentials()]
    }

    public func clearCredentials() -> [String: Any] {
        credLock.lock()
        secretStore.removeAll(keys: [Self.keyUsername, Self.keyPassword])
        credLock.unlock()
        return ["ok": true]
    }

    public func saveCredentials(_ args: [String: Any]) -> [String: Any] {
        let username = (args["username"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let password = args["password"] as? String ?? ""
        guard !username.isEmpty, !password.isEmpty else {
            return ["ok": false, "status": 400, "error": "Brugernavn og adgangskode skal udfyldes"]
        }

        let check = executeAuthedRequest(
            method: "GET",
            rawPath: "/v1/profiles",
            loginId: username,
            password: password,
            body: nil,
            ifNoneMatch: nil
        )
        let status = check["status"] as? Int ?? 0
        guard (200...299).contains(status) else {
            let err = (check["error"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return [
                "ok": false,
                "status": status,
                "error": (err?.isEmpty == false ? err! : "Kunne ikke logge ind på Holdsport")
            ]
        }

        credLock.lock()
        secretStore.set(username, forKey: Self.keyUsername)
        secretStore.set(password, forKey: Self.keyPassword)
        let verifiedStored = loadCredentialsLocked() != nil
        credLock.unlock()

        guard verifiedStored else {
            return ["ok": false, "status": 500, "error": "Kunne ikke gemme login krypteret i Keychain"]
        }
        return ["ok": true, "status": status, "error": NSNull()]
    }

    public func executeRequest(_ args: [String: Any]) -> [String: Any] {
        let method = (args["method"] as? String ?? "GET").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard Self.allowedMethods.contains(method) else {
            return errorResponse(status: 403, message: "HTTP-metode ikke tilladt for Holdsport")
        }
        let path = args["path"] as? String ?? ""
        guard Self.resolveApiUrl(path) != nil else {
            return errorResponse(status: 403, message: "URL er ikke tilladt af Holdsport-allowlist")
        }

        credLock.lock()
        let creds = loadCredentialsLocked()
        credLock.unlock()
        guard let creds else {
            return errorResponse(status: 401, message: "Ingen gemt Holdsport-konto")
        }

        let profileId = Self.parseOptionalString(args["profileId"])
        let loginId = (profileId?.isEmpty == false) ? profileId! : creds.username
        let body = args["body"] as? String
        let ifNoneMatch = Self.parseOptionalString(args["ifNoneMatch"])

        return executeAuthedRequest(
            method: method,
            rawPath: path,
            loginId: loginId,
            password: creds.password,
            body: body,
            ifNoneMatch: ifNoneMatch
        )
    }

    public func openPaymentUrl(_ args: [String: Any], openExternal: ((String) -> Void)?) -> [String: Any] {
        guard let openExternal else {
            return ["ok": false, "error": "Ikke tilgængelig i baggrunden"]
        }
        guard let activityId = Self.parsePositiveId(args["activityId"]) else {
            return ["ok": false, "error": "Ugyldigt aktivitets-id"]
        }
        var reqArgs: [String: Any] = ["method": "GET", "path": "/v1/activities/\(activityId)"]
        if let profileId = Self.parseOptionalString(args["profileId"]) {
            reqArgs["profileId"] = profileId
        }
        let res = executeRequest(reqArgs)
        let status = res["status"] as? Int ?? 0
        guard (200...299).contains(status) else {
            let err = (res["error"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return ["ok": false, "error": (err?.isEmpty == false ? err! : "Kunne ikke hente betalingslink fra Holdsport")]
        }
        guard let paymentUrl = Self.extractPaymentUrlFromActivityJson(res["body"] as? String ?? "") else {
            return ["ok": false, "error": "Intet gyldigt Holdsport-betalingslink fundet"]
        }
        openExternal(paymentUrl)
        return ["ok": true, "error": NSNull()]
    }

    private func executeAuthedRequest(
        method: String,
        rawPath: String,
        loginId: String,
        password: String,
        body: String?,
        ifNoneMatch: String?
    ) -> [String: Any] {
        guard let resolvedUrl = Self.resolveApiUrl(rawPath) else {
            return errorResponse(status: 403, message: "URL er ikke tilladt af Holdsport-allowlist")
        }
        var headers: [String: String] = [
            "Authorization": Self.buildBasicAuthHeader(loginId: loginId, password: password),
            "Accept": "application/json",
            "User-Agent": Self.userAgent
        ]
        if let etag = ifNoneMatch, !etag.isEmpty {
            headers["If-None-Match"] = etag
        }
        if body != nil, ["POST", "PUT", "DELETE"].contains(method) {
            headers["Content-Type"] = "application/json; charset=utf-8"
        }

        let response: HoldsportTransportResponse
        do {
            response = try transport.execute(
                HoldsportTransportRequest(url: resolvedUrl, method: method, headers: headers, body: body)
            )
        } catch {
            let safeErr = Self.redactSecrets(error.localizedDescription, secrets: [password, loginId])
            return errorResponse(status: 0, message: safeErr)
        }

        if Self.redirectStatuses.contains(response.status) {
            return errorResponse(status: 403, message: "Redirect blokeret af Holdsport-allowlist")
        }

        let etag = Self.findHeader(response.headers, name: "ETag")
        let retryAfter = Self.findHeader(response.headers, name: "Retry-After")
        let wwwAuth = Self.findHeader(response.headers, name: "WWW-Authenticate")
        let cleanBody: String
        if response.status == 304 {
            cleanBody = ""
        } else if (200...299).contains(response.status) {
            cleanBody = Self.redactSecrets(response.body, secrets: [])
        } else {
            cleanBody = Self.redactSecrets(response.body, secrets: [password.count >= 4 ? password : nil])
        }
        let errMsg = Self.mapStatusError(status: response.status, wwwAuth: wwwAuth)

        return [
            "status": response.status,
            "body": cleanBody,
            "etag": etag ?? NSNull(),
            "retryAfter": retryAfter ?? NSNull(),
            "wwwAuthenticate": wwwAuth ?? NSNull(),
            "error": errMsg ?? NSNull()
        ]
    }

    private func loadCredentialsLocked() -> (username: String, password: String)? {
        guard let user = secretStore.get(Self.keyUsername), !user.isEmpty,
              let pass = secretStore.get(Self.keyPassword), !pass.isEmpty else {
            return nil
        }
        return (user, pass)
    }

    private func errorResponse(status: Int, message: String) -> [String: Any] {
        [
            "status": status,
            "body": "",
            "etag": NSNull(),
            "retryAfter": NSNull(),
            "wwwAuthenticate": NSNull(),
            "error": message
        ]
    }

    private static func hasForbiddenUrlChars(_ value: String) -> Bool {
        value.unicodeScalars.contains { scalar in
            CharacterSet.whitespacesAndNewlines.contains(scalar) || scalar.value < 0x20 || scalar.value == 0x7F
        }
    }

    private static func hasDotTraversal(_ path: String) -> Bool {
        let low = path.lowercased()
        if low.contains("%2e") || low.contains("%2f") || low.contains("%5c") { return true }
        return path.split(separator: "/").contains { $0 == ".." || $0 == "." }
    }

    private static func findHeader(_ headers: [String: String], name: String) -> String? {
        for (k, v) in headers where k.caseInsensitiveCompare(name) == .orderedSame {
            let trimmed = v.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        return nil
    }

    private static func parseOptionalString(_ raw: Any?) -> String? {
        if raw == nil || raw is NSNull || raw is Bool { return nil }
        if let s = raw as? String {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty ? nil : t
        }
        if let n = raw as? NSNumber {
            return n.stringValue
        }
        return nil
    }

    private static func parsePositiveId(_ raw: Any?) -> Int64? {
        if raw is Bool { return nil }
        if let n = raw as? NSNumber {
            let val = n.int64Value
            return val > 0 ? val : nil
        }
        if let s = raw as? String, let val = Int64(s.trimmingCharacters(in: .whitespacesAndNewlines)), val > 0 {
            return val
        }
        return nil
    }

    internal static func extractPaymentUrlFromActivityJson(_ body: String) -> String? {
        guard let data = body.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let actions = obj["actions"] as? [[String: Any]] else {
            return nil
        }
        for action in actions {
            let method = (action["action_method"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            guard method == "GET" else { continue }
            let candidate = (action["action_path"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if isAllowedPaymentUrl(candidate) {
                return candidate
            }
        }
        return nil
    }

    private static func mapStatusError(status: Int, wwwAuth: String?) -> String? {
        switch status {
        case 200...299, 304:
            return nil
        case 401:
            if wwwAuth?.range(of: "Basic", options: .caseInsensitive) != nil {
                return "Forkert brugernavn eller adgangskode"
            }
            return "Ingen adgang til denne Holdsport-ressource (401)"
        case 422:
            return "Holdsport afviste handlingen (422)"
        case 503:
            return "Holdsport er midlertidigt overbelastet (503)"
        default:
            return "Holdsport svarede med HTTP \(status)"
        }
    }
}
