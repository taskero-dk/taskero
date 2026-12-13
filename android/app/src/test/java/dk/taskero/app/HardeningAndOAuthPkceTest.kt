package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URL

class HardeningAndOAuthPkceTest {

    @Test
    fun `AulaHttpBridge and OtaSelfUpdater allow taskero dk and block workers dev`() {
        assertTrue(AulaHttpBridge.isAllowedUrl("https://taskero.dk/api/auth/login"))
        assertTrue(AulaHttpBridge.isAllowedUrl("https://www.taskero.dk/api/auth/login"))
        assertTrue(AulaHttpBridge.isAllowedUrl("https://api.taskero.dk/health"))
        assertTrue(AulaHttpBridge.isAllowedUrl("https://www.aula.dk/api/v25/?method=profiles.getProfilesByLogin"))

        assertFalse(AulaHttpBridge.isAllowedUrl("https://example.workers.dev/api/auth/login"))
        assertFalse(AulaHttpBridge.isAllowedUrl("https://taskero-preview.workers.dev/api/auth/login"))
        assertFalse(AulaHttpBridge.isAllowedUrl("https://sub.example.workers.dev/api/auth/login"))
        assertFalse(AulaHttpBridge.isAllowedUrl("http://taskero.dk/api/auth/login"))
        assertFalse(AulaHttpBridge.isAllowedUrl("https://taskero.dk.evil.com/api/auth/login"))

        assertTrue(OtaSelfUpdater.isAllowedUpdateUrl("https://taskero.dk/api/beta-meta"))
        assertTrue(OtaSelfUpdater.isAllowedUpdateUrl("https://www.taskero.dk/beta/apk"))
        assertTrue(OtaSelfUpdater.isAllowedUpdateUrl("https://taskero.dk/api/auth/web-bundle-meta"))
        assertTrue(OtaSelfUpdater.isAllowedUpdateUrl("https://taskero.dk/api/auth/web-bundle"))
        assertFalse(OtaSelfUpdater.isAllowedUpdateUrl("https://example.workers.dev/api/beta-meta"))
        assertFalse(OtaSelfUpdater.isAllowedUpdateUrl("https://taskero-preview.workers.dev/api/beta-meta"))
        assertFalse(OtaSelfUpdater.isAllowedUpdateUrl("https://workers.dev/api/beta-meta"))
        assertFalse(OtaSelfUpdater.isAllowedUpdateUrl("http://taskero.dk/api/beta-meta"))
        assertFalse(OtaSelfUpdater.isAllowedUpdateUrl("https://evil.taskero.dk/api/beta-meta"))

        assertEquals(
            "https://login.aula.dk/simplesaml/step2",
            AulaHttpBridge.resolveAllowedRedirectUrl(
                "https://www.aula.dk/portal",
                "https://login.aula.dk/simplesaml/step2"
            )
        )
        assertEquals(
            "https://www.easyiqcloud.dk/api/next",
            AulaHttpBridge.resolveAllowedRedirectUrl(
                "https://www.easyiqcloud.dk/api/start",
                "/api/next"
            )
        )
        assertNull(
            AulaHttpBridge.resolveAllowedRedirectUrl(
                "https://docs.google.com/document/d/1",
                "https://evil.example/exfiltrate"
            )
        )
        assertNull(
            AulaHttpBridge.resolveAllowedRedirectUrl(
                "https://www.aula.dk/portal",
                "http://www.aula.dk/downgrade"
            )
        )
        assertTrue(MitIdAppSwitchHelper.isAllowedUiExternalUrl("https://taskero.dk"))
        assertTrue(MitIdAppSwitchHelper.isAllowedUiExternalUrl("mobilepay://send?id=1"))
        assertFalse(MitIdAppSwitchHelper.isAllowedUiExternalUrl("javascript:alert(1)"))
        assertFalse(MitIdAppSwitchHelper.isAllowedUiExternalUrl("taskero://mitid-return"))
    }

    @Test
    fun `AulaOAuthPkceClient builds S256 PKCE authorize URLs and rejects invalid callbacks`() {
        val client = AulaOAuthPkceClient()
        val url1 = client.createOAuthAuthorizeUrl()
        val parsed = URL(url1)
        assertEquals("https", parsed.protocol)
        assertEquals("login.aula.dk", parsed.host)
        val params = HttpSessionHelper.parseQueryParams(parsed.query)
        assertEquals("code", params["response_type"])
        assertEquals(AulaSessionStore.CLIENT_ID, params["client_id"])
        assertEquals("aula-sensitive", params["scope"])
        assertEquals(AulaSessionStore.REDIRECT_URI, params["redirect_uri"])
        assertEquals("S256", params["code_challenge_method"])
        assertTrue((params["code_challenge"] ?: "").length >= 40)
        val state1 = params["state"] ?: ""
        assertTrue(state1.length >= 16)

        val errEx = runCatching {
            client.exchangeOAuthCode("${AulaSessionStore.REDIRECT_URI}?error=access_denied&error_description=Cancelled")
        }.exceptionOrNull()
        assertTrue(errEx?.message?.contains("Cancelled") == true)

        val missingCodeEx = runCatching {
            client.exchangeOAuthCode("${AulaSessionStore.REDIRECT_URI}?state=$state1")
        }.exceptionOrNull()
        assertTrue(missingCodeEx?.message?.contains("authorization code") == true)

        val mismatchEx = runCatching {
            client.exchangeOAuthCode("${AulaSessionStore.REDIRECT_URI}?code=abc&state=wrong-state")
        }.exceptionOrNull()
        assertTrue(mismatchEx?.message?.contains("state mismatch") == true)

        val url2 = client.createOAuthAuthorizeUrl()
        val state2 = HttpSessionHelper.parseQueryParams(URL(url2).query)["state"]
        assertNotEquals(state1, state2)
    }
}
