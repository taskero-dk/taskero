import Foundation

public final class AulaSessionStore {
    public static let clientId = "_99949a54b8b65423862aac1bf629599ed64231607a"
    public static let tokenUrl = "https://login.aula.dk/simplesaml/module.php/oidc/token.php"
    public static let redirectUri = "https://app-private.aula.dk"

    private static let appStateFileName = "taskero_app_state_v1.json"
    private static let sfoLogFileName = "sfo_presence_log_v1.json"
    private static let accessTokenKey = "aula_access_token"
    private static let refreshTokenKey = "aula_refresh_token"
    private static let acctTokenKey = "taskero_acct_token"
    private static let acctEmailKey = "taskero_acct_email"

    private let secrets: SecretStoreProtocol
    private let defaults: UserDefaults
    private let fileRoot: URL?
    private let attachmentsRoot: URL?
    private let refreshLock = NSLock()
    private let stateLock = NSLock()

    public init(
        secretStore: SecretStoreProtocol = KeychainSecretStore(),
        defaults: UserDefaults = TaskeroAppGroup.sharedDefaults,
        fileRoot: URL? = nil,
        attachmentsRoot: URL? = nil
    ) {
        self.secrets = secretStore
        self.defaults = defaults
        self.fileRoot = fileRoot
        self.attachmentsRoot = attachmentsRoot
    }

    public func getAuthMode() -> String {
        defaults.string(forKey: "auth_mode") ?? "none"
    }

    public func getAccessToken() -> String? {
        secrets.get(Self.accessTokenKey)
    }

    public func getRefreshToken() -> String? {
        secrets.get(Self.refreshTokenKey)
    }

    public func getExpiresAtMs() -> Int64 {
        (defaults.object(forKey: "expires_at") as? NSNumber)?.int64Value ?? 0
    }

    public func getLastApiVersion() -> Int {
        let v = defaults.integer(forKey: "last_api_version")
        return v > 0 ? v : 25
    }

    public func setLastApiVersion(_ version: Int) {
        defaults.set(version, forKey: "last_api_version")
    }

    public func isBackgroundSyncEnabled() -> Bool {
        if defaults.object(forKey: "bg_sync_enabled") == nil { return true }
        return defaults.bool(forKey: "bg_sync_enabled")
    }

    public func setBackgroundSyncEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: "bg_sync_enabled")
    }

    public func saveOAuthTokens(accessToken: String, refreshToken: String?, expiresInSec: Int64) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let expiresAtMs = nowMs + (expiresInSec * 1000)
        secrets.set(accessToken, forKey: Self.accessTokenKey)
        if let refreshToken, !refreshToken.isEmpty {
            secrets.set(refreshToken, forKey: Self.refreshTokenKey)
        }
        defaults.set("oauth", forKey: "auth_mode")
        defaults.set(NSNumber(value: expiresAtMs), forKey: "expires_at")
        defaults.removeObject(forKey: "reauth_notified_exp")
    }

    public func saveCookieSession() {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let expiresAtMs = nowMs + 12 * 3_600_000
        secrets.removeAll(keys: [Self.accessTokenKey, Self.refreshTokenKey])
        defaults.set("cookie", forKey: "auth_mode")
        defaults.set(NSNumber(value: expiresAtMs), forKey: "expires_at")
        defaults.removeObject(forKey: "reauth_notified_exp")
    }

    public func isConnected() -> Bool {
        let mode = getAuthMode()
        if mode == "oauth", let token = getAccessToken(), !token.isEmpty {
            return true
        }
        return mode == "cookie"
    }

    public func getStatusDict() -> [String: Any] {
        let connected = isConnected()
        let exp = getExpiresAtMs()
        return [
            "connected": connected,
            "authMode": connected ? getAuthMode() : "none",
            "expiresAt": (connected && exp > 0) ? NSNumber(value: exp) : NSNull(),
            "lastApiVersion": getLastApiVersion()
        ]
    }

    public func clearAuthSession() {
        secrets.removeAll(keys: [Self.accessTokenKey, Self.refreshTokenKey])
        for key in ["auth_mode", "expires_at", "mitid_username", "reauth_notified_exp"] {
            defaults.removeObject(forKey: key)
        }
    }

    public func wipeSession() {
        clearAuthSession()
        stateLock.lock()
        defer { stateLock.unlock() }
        TaskeroAppGroup.writeAtomicText("", fileName: Self.appStateFileName, root: fileRoot)
        TaskeroAppGroup.writeAtomicText("", fileName: Self.sfoLogFileName, root: fileRoot)
        TaskeroAppGroup.clearWidgetAndShareState(root: fileRoot, defaults: defaults)
        if let attachmentsRoot {
            AttachmentFileHelper.clearCache(baseDir: attachmentsRoot)
        } else if fileRoot == nil {
            AttachmentFileHelper.clearCache()
        }
    }

    public func readAppStateJson() -> String? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return TaskeroAppGroup.readAtomicText(fileName: Self.appStateFileName, root: fileRoot)
    }

    public func writeAppStateJson(_ json: String) {
        stateLock.lock()
        defer { stateLock.unlock() }
        if json.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            TaskeroAppGroup.writeAtomicText("", fileName: Self.appStateFileName, root: fileRoot)
            TaskeroAppGroup.writeAtomicText("", fileName: Self.sfoLogFileName, root: fileRoot)
            return
        }
        TaskeroAppGroup.writeAtomicText(json, fileName: Self.appStateFileName, root: fileRoot)
    }

    public func readSfoLogJson() -> String? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return TaskeroAppGroup.readAtomicText(fileName: Self.sfoLogFileName, root: fileRoot)
    }

    public func writeSfoLogJson(_ json: String) {
        stateLock.lock()
        defer { stateLock.unlock() }
        TaskeroAppGroup.writeAtomicText(json, fileName: Self.sfoLogFileName, root: fileRoot)
    }

    public func shouldNotifyReauthNeeded() -> Bool {
        let expTag = getExpiresAtMs()
        let key: Int64 = expTag > 0 ? expTag : 1
        let prev = (defaults.object(forKey: "reauth_notified_exp") as? NSNumber)?.int64Value ?? -1
        if prev == key { return false }
        defaults.set(NSNumber(value: key), forKey: "reauth_notified_exp")
        return true
    }

    public func clearReauthNotified() {
        defaults.removeObject(forKey: "reauth_notified_exp")
    }

    public func saveTaskeroAccount(_ json: [String: Any]) {
        let token = (json["token"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if token.isEmpty {
            clearTaskeroAccount()
            return
        }
        let active = (json["active"] as? Bool) ?? true
        let rawExpMs = (json["expiresAtMs"] as? NSNumber)?.int64Value ?? 0
        let expiresMs: Int64 = active ? rawExpMs : 0
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let checkedMs = (json["checkedAtMs"] as? NSNumber)?.int64Value ?? nowMs

        secrets.set(token, forKey: Self.acctTokenKey)
        secrets.set(json["email"] as? String ?? "", forKey: Self.acctEmailKey)
        defaults.removeObject(forKey: "acct_email")
        defaults.set(json["plan"] as? String ?? "trial_5d", forKey: "acct_plan")
        defaults.set(json["planLabel"] as? String ?? "", forKey: "acct_plan_label")
        defaults.set(json["expiresAt"] as? String ?? "", forKey: "acct_expires_iso")
        defaults.set(NSNumber(value: expiresMs), forKey: "acct_expires_ms")
        defaults.set((json["quotedProRataDkk"] as? NSNumber)?.intValue ?? 87, forKey: "acct_prorata_dkk")
        defaults.set(NSNumber(value: checkedMs), forKey: "acct_checked_ms")
        defaults.set((json["isBetaFounder"] as? Bool) ?? false, forKey: "acct_beta_founder")
        defaults.set((json["isLifetime"] as? Bool) ?? false, forKey: "acct_lifetime")
    }

    public func clearTaskeroAccount() {
        secrets.removeAll(keys: [Self.acctTokenKey, Self.acctEmailKey])
        for key in [
            "acct_email", "acct_plan", "acct_plan_label", "acct_expires_iso",
            "acct_expires_ms", "acct_prorata_dkk", "acct_checked_ms",
            "acct_beta_founder", "acct_lifetime", "beta_feedback_pending"
        ] {
            defaults.removeObject(forKey: key)
        }
    }

    public func getTaskeroAccountToken() -> String? {
        secrets.get(Self.acctTokenKey)
    }

    public func getTaskeroEntitlementCheckedMs() -> Int64 {
        (defaults.object(forKey: "acct_checked_ms") as? NSNumber)?.int64Value ?? 0
    }

    public func hasValidTaskeroEntitlement(nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> Bool {
        guard let token = getTaskeroAccountToken(), !token.isEmpty else { return false }
        let expMs = (defaults.object(forKey: "acct_expires_ms") as? NSNumber)?.int64Value ?? 0
        return expMs > nowMs
    }

    public func isBetaOrPioneerAccount() -> Bool {
        if defaults.bool(forKey: "acct_beta_founder") { return true }
        let plan = defaults.string(forKey: "acct_plan") ?? ""
        let label = defaults.string(forKey: "acct_plan_label") ?? ""
        return plan == "school_pioneer" || label.localizedCaseInsensitiveContains("pioner")
    }

    public func ensureBetaFeedbackFirstSeen(nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> Int64 {
        stateLock.lock()
        defer { stateLock.unlock() }
        let existing = (defaults.object(forKey: "beta_feedback_first_seen_ms") as? NSNumber)?.int64Value ?? 0
        if existing > 0 { return existing }
        if nowMs <= 0 { return 0 }
        defaults.set(NSNumber(value: nowMs), forKey: "beta_feedback_first_seen_ms")
        return nowMs
    }

    public func getBetaFeedbackLastPromptedAtMs() -> Int64 {
        (defaults.object(forKey: "beta_feedback_last_prompted_at_ms") as? NSNumber)?.int64Value ?? 0
    }

    public func setBetaFeedbackLastPromptedAtMs(_ ms: Int64) {
        defaults.set(NSNumber(value: ms), forKey: "beta_feedback_last_prompted_at_ms")
    }

    public func getBetaFeedbackLastSubmittedAtMs() -> Int64 {
        (defaults.object(forKey: "beta_feedback_last_submitted_at_ms") as? NSNumber)?.int64Value ?? 0
    }

    public func recordBetaFeedbackSubmitted(nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) {
        defaults.set(NSNumber(value: nowMs), forKey: "beta_feedback_last_submitted_at_ms")
        defaults.set(false, forKey: "beta_feedback_pending")
    }

    public func setPendingBetaFeedbackPrompt(_ pending: Bool) {
        defaults.set(pending, forKey: "beta_feedback_pending")
    }

    public func consumePendingBetaFeedbackPrompt() -> Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        let pending = defaults.bool(forKey: "beta_feedback_pending")
        if pending { defaults.set(false, forKey: "beta_feedback_pending") }
        return pending
    }

    public func getTaskeroAccountDict() -> [String: Any]? {
        guard let token = getTaskeroAccountToken(), !token.isEmpty else { return nil }
        let expiresMs = (defaults.object(forKey: "acct_expires_ms") as? NSNumber)?.int64Value ?? 0
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        var email = secrets.get(Self.acctEmailKey) ?? ""
        if email.isEmpty, let legacy = defaults.string(forKey: "acct_email"), !legacy.isEmpty {
            email = legacy
            secrets.set(legacy, forKey: Self.acctEmailKey)
            defaults.removeObject(forKey: "acct_email")
        }
        return [
            "token": token,
            "email": email,
            "plan": defaults.string(forKey: "acct_plan") ?? "trial_5d",
            "planLabel": defaults.string(forKey: "acct_plan_label") ?? "",
            "expiresAt": defaults.string(forKey: "acct_expires_iso") ?? "",
            "expiresAtMs": NSNumber(value: expiresMs),
            "quotedProRataDkk": defaults.integer(forKey: "acct_prorata_dkk"),
            "active": expiresMs > nowMs,
            "checkedAtMs": NSNumber(value: getTaskeroEntitlementCheckedMs()),
            "isBetaFounder": defaults.bool(forKey: "acct_beta_founder"),
            "isLifetime": defaults.bool(forKey: "acct_lifetime")
        ]
    }

    public func ensureValidAccessToken() -> String? {
        guard getAuthMode() == "oauth", let current = getAccessToken() else { return nil }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        if getExpiresAtMs() - nowMs > 300_000 {
            return current
        }
        return renewAccessToken() ?? current
    }

    public func renewAccessToken(force: Bool = false) -> String? {
        refreshLock.lock()
        defer { refreshLock.unlock() }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        if !force, let currentTok = getAccessToken(), !currentTok.isEmpty, getExpiresAtMs() - nowMs > 300_000 {
            return currentTok
        }
        guard let refresh = getRefreshToken(), !refresh.isEmpty,
              let url = URL(string: Self.tokenUrl) else {
            return nil
        }

        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let encRefresh = HttpSessionHelper.urlEnc(refresh)
        let encClient = HttpSessionHelper.urlEnc(Self.clientId)
        req.httpBody = "grant_type=refresh_token&refresh_token=\(encRefresh)&client_id=\(encClient)".data(using: .utf8)

        let sem = DispatchSemaphore(value: 0)
        var outToken: String?
        URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
            defer { sem.signal() }
            guard let self, let http = response as? HTTPURLResponse, let data else { return }
            let body = String(data: data, encoding: .utf8) ?? ""
            if http.statusCode == 200,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let newAccess = json["access_token"] as? String ?? ""
                let newRefresh = (json["refresh_token"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? refresh
                let expiresIn = (json["expires_in"] as? NSNumber)?.int64Value ?? 3600
                if !newAccess.isEmpty {
                    self.saveOAuthTokens(accessToken: newAccess, refreshToken: newRefresh, expiresInSec: expiresIn)
                    outToken = newAccess
                }
            } else if (400...401).contains(http.statusCode), body.contains("invalid_grant") {
                self.clearAuthSession()
            }
        }.resume()
        _ = sem.wait(timeout: .now() + 18)
        return outToken
    }
}
