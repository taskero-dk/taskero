import CryptoKit
import Foundation

public struct OAuthTokenResult: Equatable {
    public let accessToken: String
    public let refreshToken: String
    public let expiresInSec: Int64

    public init(accessToken: String, refreshToken: String, expiresInSec: Int64) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.expiresInSec = expiresInSec
    }
}

public final class AulaOAuthPkceClient {
    private static let authUrl = "https://login.aula.dk/simplesaml/module.php/oidc/authorize.php"
    private static let scope = "aula-sensitive"
    private static let userAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"

    private let http = HttpSessionHelper(userAgent: userAgent)
    private var codeVerifier = ""
    private var expectedState = ""

    public init() {}

    public func createOAuthAuthorizeUrl() -> String {
        var vBytes = [UInt8](repeating: 0, count: 32)
        var sBytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, vBytes.count, &vBytes)
        _ = SecRandomCopyBytes(kSecRandomDefault, sBytes.count, &sBytes)
        codeVerifier = base64UrlNoPad(Data(vBytes))
        expectedState = base64UrlNoPad(Data(sBytes))
        let digest = Data(SHA256.hash(data: Data(codeVerifier.utf8)))
        let challenge = base64UrlNoPad(digest)

        return "\(Self.authUrl)?response_type=code" +
            "&client_id=\(HttpSessionHelper.urlEnc(AulaSessionStore.clientId))" +
            "&scope=\(HttpSessionHelper.urlEnc(Self.scope))" +
            "&redirect_uri=\(HttpSessionHelper.urlEnc(AulaSessionStore.redirectUri))" +
            "&state=\(HttpSessionHelper.urlEnc(expectedState))" +
            "&code_challenge=\(HttpSessionHelper.urlEnc(challenge))" +
            "&code_challenge_method=S256"
    }

    public func exchangeOAuthCode(callbackUrl: String) throws -> OAuthTokenResult {
        let query = callbackUrl.split(separator: "?", maxSplits: 1).dropFirst().first.map(String.init) ?? ""
        let params = HttpSessionHelper.parseQueryParams(query)
        if let err = params["error"], !err.isEmpty {
            let desc = params["error_description"]?.isEmpty == false ? params["error_description"]! : err
            throw authErr("Aula OAuth blev afvist (\(desc))")
        }
        guard let code = params["code"], !code.isEmpty else {
            throw authErr("Mangler authorization code i Aula callback")
        }
        guard !expectedState.isEmpty, (params["state"] ?? "") == expectedState else {
            throw authErr("Aula OAuth state mismatch")
        }

        let form = HttpSessionHelper.encodeForm([
            "grant_type": "authorization_code",
            "code": code,
            "client_id": AulaSessionStore.clientId,
            "redirect_uri": AulaSessionStore.redirectUri,
            "code_verifier": codeVerifier
        ])
        var lastError: Error?
        var finalRes: HttpSessionResponse?
        for attempt in 1...4 {
            do {
                finalRes = try http.request(
                    method: "POST",
                    url: AulaSessionStore.tokenUrl,
                    body: form,
                    contentType: "application/x-www-form-urlencoded",
                    extraHeaders: ["Accept": "application/json"]
                )
                break
            } catch {
                lastError = error
                if attempt < 4 { Thread.sleep(forTimeInterval: 0.6) }
            }
        }
        guard let res = finalRes else { throw lastError ?? authErr("Netværksfejl under Aula token exchange") }
        guard res.status == 200,
              let json = try? JSONSerialization.jsonObject(with: Data(res.body.utf8)) as? [String: Any],
              let access = json["access_token"] as? String, !access.isEmpty else {
            throw authErr("Aula token exchange fejlede (HTTP \(res.status))")
        }
        return OAuthTokenResult(
            accessToken: access,
            refreshToken: json["refresh_token"] as? String ?? "",
            expiresInSec: (json["expires_in"] as? NSNumber)?.int64Value ?? 3600
        )
    }

    private func base64UrlNoPad(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private func authErr(_ msg: String) -> NSError {
        NSError(domain: "AulaOAuthPkceClient", code: 1, userInfo: [NSLocalizedDescriptionKey: msg])
    }
}
