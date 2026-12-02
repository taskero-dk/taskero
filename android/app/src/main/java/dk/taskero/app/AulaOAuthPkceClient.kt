package dk.taskero.app

import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

data class OAuthTokenResult(
    val accessToken: String,
    val refreshToken: String,
    val expiresInSec: Long
)

/** Official Aula OAuth 2.0 PKCE authorize URL builder and authorization-code exchanger. */
class AulaOAuthPkceClient {
    companion object {
        private const val AUTH_URL = "https://login.aula.dk/simplesaml/module.php/oidc/authorize.php"
        private const val SCOPE = "aula-sensitive"
    }

    private val http = HttpSessionHelper(AulaHttpBridge.BROWSER_UA)
    private var codeVerifier = ""
    private var expectedState = ""

    fun createOAuthAuthorizeUrl(): String {
        val rng = SecureRandom()
        val verifierBytes = ByteArray(32).also { rng.nextBytes(it) }
        val stateBytes = ByteArray(16).also { rng.nextBytes(it) }
        val enc = Base64.getUrlEncoder().withoutPadding()
        codeVerifier = enc.encodeToString(verifierBytes)
        expectedState = enc.encodeToString(stateBytes)
        val challenge = enc.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(codeVerifier.toByteArray(Charsets.US_ASCII))
        )

        return "$AUTH_URL?response_type=code" +
            "&client_id=${HttpSessionHelper.urlEnc(AulaSessionStore.CLIENT_ID)}" +
            "&scope=${HttpSessionHelper.urlEnc(SCOPE)}" +
            "&redirect_uri=${HttpSessionHelper.urlEnc(AulaSessionStore.REDIRECT_URI)}" +
            "&state=${HttpSessionHelper.urlEnc(expectedState)}" +
            "&code_challenge=${HttpSessionHelper.urlEnc(challenge)}" +
            "&code_challenge_method=S256"
    }

    fun exchangeOAuthCode(callbackUrl: String): OAuthTokenResult {
        val params = HttpSessionHelper.parseQueryParams(callbackUrl.substringAfter('?', ""))
        val error = params["error"]
        if (!error.isNullOrBlank()) {
            val desc = params["error_description"].orEmpty().ifBlank { error }
            throw IllegalStateException("Aula OAuth blev afvist ($desc)")
        }
        val code = params["code"] ?: throw IllegalStateException("Mangler authorization code i Aula callback")
        if (expectedState.isEmpty() || (params["state"] ?: "") != expectedState) {
            throw IllegalStateException("Aula OAuth state mismatch")
        }

        val body = HttpSessionHelper.encodeForm(
            linkedMapOf(
                "grant_type" to "authorization_code",
                "code" to code,
                "client_id" to AulaSessionStore.CLIENT_ID,
                "redirect_uri" to AulaSessionStore.REDIRECT_URI,
                "code_verifier" to codeVerifier
            )
        )
        var lastIo: IOException? = null
        var res: HttpSessionResponse? = null
        for (attempt in 1..4) {
            try {
                res = http.request(
                    method = "POST",
                    url = AulaSessionStore.TOKEN_URL,
                    body = body,
                    contentType = "application/x-www-form-urlencoded",
                    extraHeaders = mapOf("Accept" to "application/json")
                )
                break
            } catch (ex: IOException) {
                lastIo = ex
                if (attempt < 4) Thread.sleep(600L)
            }
        }
        val finalRes = res ?: throw (lastIo ?: IllegalStateException("Netværksfejl under Aula token exchange"))
        if (finalRes.status != 200) throw IllegalStateException("Aula token exchange fejlede (HTTP ${finalRes.status})")
        val json = JSONObject(finalRes.body)
        val access = json.optString("access_token", "")
        if (access.isBlank()) throw IllegalStateException("Aula returnerede tomt access_token")
        return OAuthTokenResult(access, json.optString("refresh_token", ""), json.optLong("expires_in", 3600L))
    }
}
