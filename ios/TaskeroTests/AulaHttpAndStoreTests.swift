import XCTest
@testable import Taskero

final class AulaHttpAndStoreTests: XCTestCase {
    func testAllowlistAcceptsHttpsSchoolHostsAndBlocksSpoofs() {
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://www.aula.dk/api/v25/?method=profiles.getProfilesByLogin"))
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://taskero.dk/api/auth/login"))
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://www.taskero.dk/api/auth/login"))
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://sub.taskero.dk/api"))
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://sub.easyiqcloud.dk/api"))
        XCTAssertTrue(AulaHttpBridge.isAllowedUrl("https://systematic-momo.dk/api"))

        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("https://example.workers.dev/api/auth/login"))
        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("https://taskero-preview.workers.dev/api/auth/login"))
        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("http://www.aula.dk/api/v25/"))
        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("https://aula.dk.evil.com/steal"))
        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("https://example.com/"))
        XCTAssertFalse(AulaHttpBridge.isAllowedUrl("not-a-url"))
    }

    func testAppGroupBackupExclusionMarksContainerShareAndAtomicFiles() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("dk.taskero.backup.tests.\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: root) }

        TaskeroAppGroup.writeAtomicText(#"{"ok":true}"#, fileName: "state.json", root: root)
        var dirCheck = root
        dirCheck.removeAllCachedResourceValues()
        XCTAssertEqual(try dirCheck.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)

        var fileCheck = root.appendingPathComponent("state.json")
        fileCheck.removeAllCachedResourceValues()
        XCTAssertEqual(try fileCheck.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)

        var containerCheck = TaskeroAppGroup.containerURL
        containerCheck.removeAllCachedResourceValues()
        XCTAssertEqual(try containerCheck.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)

        var shareDirCheck = TaskeroAppGroup.pendingShareDirectory
        shareDirCheck.removeAllCachedResourceValues()
        XCTAssertEqual(try shareDirCheck.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func testWidgetPayloadSavesToExcludedJsonAndMigratesLegacyUserDefaults() throws {
        let suiteName = "dk.taskero.widget.tests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(suiteName, isDirectory: true)
        defer {
            defaults.removePersistentDomain(forName: suiteName)
            try? FileManager.default.removeItem(at: root)
        }

        let legacyPayload = WidgetPayload(
            headline: "Taskero · I morgen",
            subline: "Gymnastik",
            presenceLine: "SFO til 16:00",
            pendingCount: 1,
            items: [WidgetChecklistItem(id: "item-1", label: "Medbring idrætstøj", done: false)]
        )
        let legacyData = try JSONEncoder().encode(legacyPayload)
        defaults.set(legacyData, forKey: "widget_payload_v1")

        let migrated = TaskeroAppGroup.loadWidgetPayload(root: root, defaults: defaults)
        XCTAssertEqual(migrated, legacyPayload)
        XCTAssertNil(defaults.object(forKey: "widget_payload_v1"))

        var widgetFile = root.appendingPathComponent("widget_payload_v1.json")
        XCTAssertTrue(FileManager.default.fileExists(atPath: widgetFile.path))
        widgetFile.removeAllCachedResourceValues()
        XCTAssertEqual(try widgetFile.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)

        TaskeroAppGroup.markWidgetItemDone(actionId: "item-1", root: root, defaults: defaults)
        let updated = TaskeroAppGroup.loadWidgetPayload(root: root, defaults: defaults)
        XCTAssertEqual(updated.pendingCount, 0)
        XCTAssertEqual(updated.items.first?.done, true)
        XCTAssertEqual(TaskeroAppGroup.consumeNativeCheckedIds(defaults: defaults), ["item-1"])
        XCTAssertNil(defaults.object(forKey: "widget_payload_v1"))

        let freshPayload = WidgetPayload(
            headline: "Taskero · Fredag",
            subline: "Skovtur",
            presenceLine: "Afgang kl. 09:00",
            pendingCount: 1,
            items: [WidgetChecklistItem(id: "item-2", label: "Madpakke", done: false)]
        )
        defaults.set(Data("stale".utf8), forKey: "widget_payload_v1")
        TaskeroAppGroup.saveWidgetPayload(freshPayload, root: root, defaults: defaults)
        XCTAssertNil(defaults.object(forKey: "widget_payload_v1"))
        XCTAssertEqual(TaskeroAppGroup.loadWidgetPayload(root: root, defaults: defaults), freshPayload)
    }

    func testOAuthPkceClientAndAuthModeRetireOtp() throws {
        XCTAssertNil(AulaAuthMode(rawValue: "otp"))
        XCTAssertNil(AulaAuthMode(rawValue: "srp"))
        XCTAssertEqual(AulaAuthMode.from(rawMode: "otp"), .oauth)
        XCTAssertEqual(AulaAuthMode.from(rawMode: "srp"), .oauth)
        XCTAssertEqual(AulaAuthMode.from(rawMode: "cookie"), .cookie)

        let pkce = AulaOAuthPkceClient()
        let urlString = pkce.createOAuthAuthorizeUrl()
        let url = try XCTUnwrap(URL(string: urlString))
        XCTAssertEqual(url.scheme, "https")
        XCTAssertEqual(url.host, "login.aula.dk")
        let params = HttpSessionHelper.parseQueryParams(url.query ?? "")
        XCTAssertEqual(params["response_type"], "code")
        XCTAssertEqual(params["code_challenge_method"], "S256")
        XCTAssertEqual(params["scope"], "aula-sensitive")
        XCTAssertEqual(params["redirect_uri"], AulaSessionStore.redirectUri)
        XCTAssertFalse((params["code_challenge"] ?? "").isEmpty)
        XCTAssertFalse((params["state"] ?? "").isEmpty)

        XCTAssertThrowsError(try pkce.exchangeOAuthCode(callbackUrl: "\(AulaSessionStore.redirectUri)?code=c1&state=wrong"))
        XCTAssertThrowsError(try pkce.exchangeOAuthCode(callbackUrl: "\(AulaSessionStore.redirectUri)?error=access_denied"))
    }

    func testSessionStorePersistsAndWipesTokensAndEntitlements() throws {
        let suiteName = "dk.taskero.tests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent(suiteName, isDirectory: true)
        defer {
            defaults.removePersistentDomain(forName: suiteName)
            try? FileManager.default.removeItem(at: tempDir)
        }

        let secrets = InMemorySecretStore()
        let store = AulaSessionStore(secretStore: secrets, defaults: defaults, fileRoot: tempDir)

        XCTAssertFalse(store.isConnected())
        store.saveOAuthTokens(accessToken: "acc-123", refreshToken: "ref-456", expiresInSec: 3600)
        XCTAssertTrue(store.isConnected())
        XCTAssertEqual(store.getAuthMode(), "oauth")
        XCTAssertEqual(store.getAccessToken(), "acc-123")
        XCTAssertEqual(store.getRefreshToken(), "ref-456")

        let futureMs = Int64(Date().timeIntervalSince1970 * 1000) + 86_400_000
        store.saveTaskeroAccount([
            "token": "taskero-tok-1",
            "email": "test@example.dk",
            "plan": "schoolyear_signup",
            "planLabel": "Skoleårspas",
            "expiresAt": "2027-07-31T21:59:59.000Z",
            "expiresAtMs": NSNumber(value: futureMs),
            "active": true
        ])
        XCTAssertTrue(store.hasValidTaskeroEntitlement())
        XCTAssertEqual(store.getTaskeroAccountDict()?["email"] as? String, "test@example.dk")

        store.writeAppStateJson(#"{"mode":"live"}"#)
        XCTAssertEqual(store.readAppStateJson(), #"{"mode":"live"}"#)

        // invalid_grant clears auth tokens only, preserving local state & SFO files
        store.clearAuthSession()
        XCTAssertFalse(store.isConnected())
        XCTAssertNil(store.getAccessToken())
        XCTAssertEqual(store.readAppStateJson(), #"{"mode":"live"}"#)

        store.wipeSession()
        XCTAssertFalse(store.isConnected())
        XCTAssertNil(store.getAccessToken())
        XCTAssertNil(store.readAppStateJson())

        // Redirect allowlist validation must accept allowlisted hops and block arbitrary external hosts or HTTP downgrades
        let aulaStart = try XCTUnwrap(URL(string: "https://www.aula.dk/portal"))
        XCTAssertEqual(
            AulaHttpBridge.resolveAllowedRedirectUrl(currentUrl: aulaStart, location: "/api/v25")?.absoluteString,
            "https://www.aula.dk/api/v25"
        )
        XCTAssertNil(AulaHttpBridge.resolveAllowedRedirectUrl(currentUrl: aulaStart, location: "https://evil.example/steal"))
        XCTAssertNil(AulaHttpBridge.resolveAllowedRedirectUrl(currentUrl: aulaStart, location: "http://www.aula.dk/downgrade"))
    }

    func testHttpSessionHelperParsesFormsAndEntities() {
        let html = """
        <html><body>
        <form action="/login?step=2&amp;ok=1" method="post">
          <input type="hidden" name="RelayState" value="rs&#x3d;123" />
          <input type="hidden" name="SAMLResponse" value="PHNhbWw+" />
        </form>
        </body></html>
        """
        let (action, body) = HttpSessionHelper.extractFirstForm(html)
        XCTAssertEqual(action, "/login?step=2&ok=1")
        let inputs = HttpSessionHelper.extractInputs(body)
        XCTAssertEqual(inputs["RelayState"], "rs=123")
        XCTAssertEqual(inputs["SAMLResponse"], "PHNhbWw+")

        let resolved = HttpSessionHelper.resolveUrl(base: "https://broker.unilogin.dk/auth/step", rel: action)
        XCTAssertEqual(resolved, "https://broker.unilogin.dk/login?step=2&ok=1")
    }
}
