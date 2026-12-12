import XCTest
@testable import Taskero

final class HoldsportBridgeTests: XCTestCase {

    private final class MockTransport: HoldsportTransportProtocol {
        var captured: [HoldsportTransportRequest] = []
        var handler: (HoldsportTransportRequest) throws -> HoldsportTransportResponse = { _ in
            HoldsportTransportResponse(status: 200, body: "[]")
        }

        func execute(_ request: HoldsportTransportRequest) throws -> HoldsportTransportResponse {
            captured.append(request)
            return try handler(request)
        }
    }

    private final class FailingSecretStore: SecretStoreProtocol {
        func get(_ key: String) -> String? { nil }
        func set(_ value: String?, forKey key: String) {}
        func removeAll(keys: [String]) {}
    }

    func testAllowlistEnforcesExactApiHostAndSafeV1PathsOnly() {
        XCTAssertTrue(HoldsportBridge.isAllowedApiUrl("https://api.holdsport.dk/v1/profiles"))
        XCTAssertTrue(HoldsportBridge.isAllowedApiUrl("https://api.holdsport.dk/v1/teams/42/activities?date=2026-12-11"))
        XCTAssertEqual(
            HoldsportBridge.resolveApiUrl("/v1/teams/7/notes"),
            "https://api.holdsport.dk/v1/teams/7/notes"
        )

        let blockedUrls = [
            "http://api.holdsport.dk/v1/profiles",
            "https://www.holdsport.dk/v1/profiles",
            "https://sub.api.holdsport.dk/v1/profiles",
            "https://api.holdsport.dk.evil.com/v1/profiles",
            "https://evil.com/v1/profiles",
            "https://api.holdsport.dk:8443/v1/profiles",
            "https://user:pass@api.holdsport.dk/v1/profiles",
            "https://api.holdsport.dk/graphql",
            "https://api.holdsport.dk/v1/../admin",
            "https://api.holdsport.dk/v1/%2e%2e/admin"
        ]
        for url in blockedUrls {
            XCTAssertFalse(HoldsportBridge.isAllowedApiUrl(url), "Expected URL to be blocked: \(url)")
        }

        let blockedPaths = [
            "",
            "https://evil.com/v1/profiles",
            "//evil.com/v1/profiles",
            "/v2/profiles",
            "/v1/../secret",
            "/v1/profiles@evil.com",
            "/v1/profiles\r\nX-Injected: 1",
            "/v1/profiles\\evil"
        ]
        for path in blockedPaths {
            XCTAssertNil(HoldsportBridge.resolveApiUrl(path), "Expected path to be rejected: \(path)")
        }
    }

    func testPaymentUrlAllowlistAcceptsHoldsportAndSportmemberHttpsOnly() {
        XCTAssertTrue(HoldsportBridge.isAllowedPaymentUrl("https://www.holdsport.dk/payments/123?token=abc"))
        XCTAssertTrue(HoldsportBridge.isAllowedPaymentUrl("https://holdsport.dk/pay"))
        XCTAssertTrue(HoldsportBridge.isAllowedPaymentUrl("https://www.sportmember.dk/payments/123"))
        XCTAssertTrue(HoldsportBridge.isAllowedPaymentUrl("https://sportmember.dk/pay"))

        XCTAssertFalse(HoldsportBridge.isAllowedPaymentUrl("http://www.holdsport.dk/payments/123"))
        XCTAssertFalse(HoldsportBridge.isAllowedPaymentUrl("https://holdsport.dk.evil.com/pay"))
        XCTAssertFalse(HoldsportBridge.isAllowedPaymentUrl("https://evil.example/pay"))
        XCTAssertFalse(HoldsportBridge.isAllowedPaymentUrl("https://user:pass@www.holdsport.dk/pay"))
        XCTAssertFalse(HoldsportBridge.isAllowedPaymentUrl("javascript:alert(1)"))
    }

    func testBasicAuthHeaderEncodesUtf8CredentialsWithoutNewlines() throws {
        let header = HoldsportBridge.buildBasicAuthHeader(loginId: "forælder@eksempel.dk", password: "København!42")
        XCTAssertTrue(header.hasPrefix("Basic "))
        XCTAssertFalse(header.contains("\n"))
        let b64 = String(header.dropFirst("Basic ".count))
        let decoded = try XCTUnwrap(Data(base64Encoded: b64).flatMap { String(data: $0, encoding: .utf8) })
        XCTAssertEqual(decoded, "forælder@eksempel.dk:København!42")
    }

    func testSaveCredentialsVerifiesViaProfilesStoresInKeychainAndNeverReturnsPassword() throws {
        let store = InMemorySecretStore()
        let transport = MockTransport()
        transport.handler = { _ in
            HoldsportTransportResponse(status: 200, body: #"[{"id":101,"name":"Forælder"}]"#, headers: ["ETag": #""p1""#])
        }
        let bridge = HoldsportBridge(secretStore: store, transport: transport)

        XCTAssertFalse(bridge.hasCredentials())
        let res = bridge.saveCredentials(["username": " mor@eksempel.dk ", "password": "SuperHemmelig!99"])
        XCTAssertEqual(res["ok"] as? Bool, true)
        XCTAssertEqual(res["status"] as? Int, 200)
        XCTAssertTrue(res["error"] is NSNull)
        XCTAssertTrue(bridge.hasCredentials())
        XCTAssertEqual(bridge.hasCredentialsDict()["hasCredentials"] as? Bool, true)

        let jsonData = try JSONSerialization.data(withJSONObject: res)
        let jsonStr = String(data: jsonData, encoding: .utf8) ?? ""
        XCTAssertFalse(jsonStr.contains("SuperHemmelig"))

        XCTAssertEqual(transport.captured.count, 1)
        XCTAssertEqual(transport.captured[0].url, "https://api.holdsport.dk/v1/profiles")
        XCTAssertEqual(transport.captured[0].method, "GET")
        XCTAssertEqual(
            transport.captured[0].headers["Authorization"],
            HoldsportBridge.buildBasicAuthHeader(loginId: "mor@eksempel.dk", password: "SuperHemmelig!99")
        )
        XCTAssertEqual(store.get(HoldsportBridge.keyUsername), "mor@eksempel.dk")
        XCTAssertEqual(store.get(HoldsportBridge.keyPassword), "SuperHemmelig!99")
    }

    func testSaveCredentialsRejects401AndFailsClosedOnKeychainError() {
        let store401 = InMemorySecretStore()
        let transport401 = MockTransport()
        transport401.handler = { _ in
            HoldsportTransportResponse(
                status: 401,
                body: "HTTP Basic: Access denied.",
                headers: ["WWW-Authenticate": #"Basic realm="Application""#]
            )
        }
        let bridge401 = HoldsportBridge(secretStore: store401, transport: transport401)
        let res401 = bridge401.saveCredentials(["username": "u", "password": "badpass"])
        XCTAssertEqual(res401["ok"] as? Bool, false)
        XCTAssertEqual(res401["status"] as? Int, 401)
        XCTAssertFalse(bridge401.hasCredentials())
        XCTAssertNil(store401.get(HoldsportBridge.keyPassword))

        let failingBridge = HoldsportBridge(secretStore: FailingSecretStore(), transport: MockTransport())
        let resFail = failingBridge.saveCredentials(["username": "u", "password": "goodpass"])
        XCTAssertEqual(resFail["ok"] as? Bool, false)
        XCTAssertEqual(resFail["status"] as? Int, 500)
    }

    func testExecuteRequestHandlesProfileOverride304401422503RedirectsAndRedaction() {
        let store = InMemorySecretStore()
        let transport = MockTransport()
        let bridge = HoldsportBridge(secretStore: store, transport: transport)

        let saved = bridge.saveCredentials(["username": "parent@dk", "password": "SecretPass42"])
        XCTAssertEqual(saved["ok"] as? Bool, true)
        transport.captured.removeAll()

        // 304 Not Modified with profileId override and If-None-Match
        transport.handler = { _ in
            HoldsportTransportResponse(status: 304, body: "ignored-body", headers: ["ETag": #""etag-v2""#])
        }
        let res304 = bridge.executeRequest([
            "method": "GET",
            "path": "/v1/teams/9/activities?date=2026-12-11",
            "profileId": "777",
            "ifNoneMatch": #""etag-v1""#
        ])
        XCTAssertEqual(res304["status"] as? Int, 304)
        XCTAssertEqual(res304["body"] as? String, "")
        XCTAssertEqual(res304["etag"] as? String, #""etag-v2""#)
        XCTAssertTrue(res304["error"] is NSNull)
        XCTAssertEqual(
            transport.captured.last?.headers["Authorization"],
            HoldsportBridge.buildBasicAuthHeader(loginId: "777", password: "SecretPass42")
        )
        XCTAssertEqual(transport.captured.last?.headers["If-None-Match"], #""etag-v1""#)

        // 401 without WWW-Authenticate
        transport.handler = { _ in HoldsportTransportResponse(status: 401, body: "{}") }
        let res401 = bridge.executeRequest(["method": "GET", "path": "/v1/teams/9/notes"])
        XCTAssertEqual(res401["status"] as? Int, 401)
        XCTAssertEqual(res401["body"] as? String, "{}")
        XCTAssertTrue(res401["wwwAuthenticate"] is NSNull)
        XCTAssertNotNil(res401["error"] as? String)

        // 422 validation error with POST JSON body
        transport.handler = { _ in HoldsportTransportResponse(status: 422, body: #"{"error":"Already responded"}"#) }
        let res422 = bridge.executeRequest([
            "method": "POST",
            "path": "/v1/activities/55/activities_users",
            "body": #"{"activities_user":{"joined_status":1}}"#
        ])
        XCTAssertEqual(res422["status"] as? Int, 422)
        XCTAssertEqual(res422["body"] as? String, #"{"error":"Already responded"}"#)
        XCTAssertEqual(transport.captured.last?.headers["Content-Type"], "application/json; charset=utf-8")

        // 503 with Retry-After
        transport.handler = { _ in HoldsportTransportResponse(status: 503, body: "Overloaded", headers: ["Retry-After": "45"]) }
        let res503 = bridge.executeRequest(["method": "GET", "path": "/v1/teams"])
        XCTAssertEqual(res503["status"] as? Int, 503)
        XCTAssertEqual(res503["retryAfter"] as? String, "45")

        // Redirect blocked with 403
        transport.handler = { _ in HoldsportTransportResponse(status: 302, body: "", headers: ["Location": "https://evil.com/steal"]) }
        let resRedirect = bridge.executeRequest(["method": "GET", "path": "/v1/teams"])
        XCTAssertEqual(resRedirect["status"] as? Int, 403)

        // Disallowed path never reaches transport
        let countBefore = transport.captured.count
        let resBlocked = bridge.executeRequest(["method": "GET", "path": "https://evil.com/v1/x"])
        XCTAssertEqual(resBlocked["status"] as? Int, 403)
        XCTAssertEqual(transport.captured.count, countBefore)

        // Network error must redact credentials and Basic auth header
        transport.handler = { _ in
            throw NSError(
                domain: "Test",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Failed for parent@dk with SecretPass42 and Basic cGFyZW50QGRrOlNlY3JldFBhc3M0Mg=="]
            )
        }
        let resErr = bridge.executeRequest(["method": "GET", "path": "/v1/teams"])
        XCTAssertEqual(resErr["status"] as? Int, 0)
        let errMsg = resErr["error"] as? String ?? ""
        XCTAssertFalse(errMsg.contains("SecretPass42"))
        XCTAssertFalse(errMsg.contains("parent@dk"))
        XCTAssertFalse(errMsg.contains("cGFyZW50"))
        XCTAssertTrue(errMsg.contains("[REDACTED]"))
    }

    func testClearCredentialsWipesStorageAndBlocksSubsequentRequests() {
        let store = InMemorySecretStore()
        let transport = MockTransport()
        let bridge = HoldsportBridge(secretStore: store, transport: transport)

        XCTAssertEqual(bridge.saveCredentials(["username": "u", "password": "p"])["ok"] as? Bool, true)
        XCTAssertTrue(bridge.hasCredentials())

        let cleared = bridge.clearCredentials()
        XCTAssertEqual(cleared["ok"] as? Bool, true)
        XCTAssertFalse(bridge.hasCredentials())
        XCTAssertNil(store.get(HoldsportBridge.keyUsername))
        XCTAssertNil(store.get(HoldsportBridge.keyPassword))

        let callsAfterClear = transport.captured.count
        let res = bridge.executeRequest(["method": "GET", "path": "/v1/teams"])
        XCTAssertEqual(res["status"] as? Int, 401)
        XCTAssertEqual(transport.captured.count, callsAfterClear)
    }

    func testOpenPaymentUrlOpensAllowlistedUrlWithoutReturningTokenToJs() throws {
        let store = InMemorySecretStore()
        let transport = MockTransport()
        var activityBody = #"{"id":88,"actions":[{"action_method":"GET","action_path":"https://www.holdsport.dk/pay/88?token=one_time_secret"}]}"#
        transport.handler = { req in
            if req.url.hasSuffix("/v1/profiles") {
                return HoldsportTransportResponse(status: 200, body: "[]")
            }
            return HoldsportTransportResponse(status: 200, body: activityBody)
        }
        let bridge = HoldsportBridge(secretStore: store, transport: transport)
        XCTAssertEqual(bridge.saveCredentials(["username": "u", "password": "p"])["ok"] as? Bool, true)

        var openedUrl: String?
        let okRes = bridge.openPaymentUrl(["activityId": 88]) { openedUrl = $0 }
        XCTAssertEqual(okRes["ok"] as? Bool, true)
        XCTAssertEqual(openedUrl, "https://www.holdsport.dk/pay/88?token=one_time_secret")
        let resJson = String(data: try JSONSerialization.data(withJSONObject: okRes), encoding: .utf8) ?? ""
        XCTAssertFalse(resJson.contains("one_time_secret"))

        // Disallowed host in action_path must be rejected
        openedUrl = nil
        activityBody = #"{"id":88,"actions":[{"action_method":"GET","action_path":"https://evil.example/phish?token=1"}]}"#
        let blockedRes = bridge.openPaymentUrl(["activityId": 88]) { openedUrl = $0 }
        XCTAssertEqual(blockedRes["ok"] as? Bool, false)
        XCTAssertNil(openedUrl)
    }

    func testDispatcherRoutesHoldsportMethods() {
        let services = TaskeroNativeServices()
        let dispatcher = TaskeroBridgeDispatcher(services: services, uiHost: nil, webViewProvider: { nil })
        let clearRes = dispatcher.executeSyncMethod(method: "holdsportClearCredentials", args: [:]) as? [String: Any]
        XCTAssertEqual(clearRes?["ok"] as? Bool, true)
        let statusRes = dispatcher.executeSyncMethod(method: "holdsportHasCredentials", args: [:]) as? [String: Any]
        XCTAssertEqual(statusRes?["hasCredentials"] as? Bool, false)
    }
}
