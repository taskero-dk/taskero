package dk.taskero.app

import android.content.SharedPreferences
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class HoldsportBridgeTest {

    private class FakePrefs : SharedPreferences {
        val data = linkedMapOf<String, Any?>()
        override fun getAll(): MutableMap<String, *> = LinkedHashMap(data)
        override fun getString(key: String?, defValue: String?): String? = (data[key] as? String) ?: defValue
        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            (data[key] as? MutableSet<String>) ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = (data[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (data[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (data[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = (data[key] as? Boolean) ?: defValue
        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun edit(): SharedPreferences.Editor = Editor(data)
        override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class Editor(private val target: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val pending = linkedMapOf<String, Any?>()
            private var clearAll = false
            override fun putString(k: String?, v: String?) = apply { if (k != null) pending[k] = v }
            override fun putStringSet(k: String?, v: MutableSet<String>?) = apply { if (k != null) pending[k] = v }
            override fun putInt(k: String?, v: Int) = apply { if (k != null) pending[k] = v }
            override fun putLong(k: String?, v: Long) = apply { if (k != null) pending[k] = v }
            override fun putFloat(k: String?, v: Float) = apply { if (k != null) pending[k] = v }
            override fun putBoolean(k: String?, v: Boolean) = apply { if (k != null) pending[k] = v }
            override fun remove(k: String?) = apply { if (k != null) pending[k] = REMOVE }
            override fun clear() = apply { clearAll = true }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() {
                if (clearAll) target.clear()
                for ((k, v) in pending) {
                    if (v === REMOVE) target.remove(k) else target[k] = v
                }
                pending.clear()
                clearAll = false
            }
            companion object { val REMOVE = Any() }
        }
    }

    private fun testCodec(): AesGcmCodec {
        val key: SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        return SecretKeyAesGcmCodec(key)
    }

    private fun failingCodec(): AesGcmCodec = object : AesGcmCodec {
        override fun encrypt(plaintext: String): String? = null
        override fun decrypt(encoded: String): String? = null
    }

    @Test
    fun `allowlist enforces exact api holdsport host and safe v1 paths only`() {
        assertTrue(HoldsportBridge.isAllowedApiUrl("https://api.holdsport.dk/v1/profiles"))
        assertTrue(HoldsportBridge.isAllowedApiUrl("https://api.holdsport.dk/v1/teams/42/activities?date=2026-12-11"))
        assertEquals(
            "https://api.holdsport.dk/v1/teams/7/notes",
            HoldsportBridge.resolveApiUrl("/v1/teams/7/notes"),
        )

        val blockedUrls = listOf(
            "http://api.holdsport.dk/v1/profiles",
            "https://www.holdsport.dk/v1/profiles",
            "https://sub.api.holdsport.dk/v1/profiles",
            "https://api.holdsport.dk.evil.com/v1/profiles",
            "https://evil.com/v1/profiles",
            "https://api.holdsport.dk:8443/v1/profiles",
            "https://user:pass@api.holdsport.dk/v1/profiles",
            "https://api.holdsport.dk/graphql",
            "https://api.holdsport.dk/v1/../admin",
            "https://api.holdsport.dk/v1/%2e%2e/admin",
        )
        for (url in blockedUrls) {
            assertFalse("Expected URL to be blocked: $url", HoldsportBridge.isAllowedApiUrl(url))
        }

        val blockedPaths = listOf(
            "",
            "https://evil.com/v1/profiles",
            "//evil.com/v1/profiles",
            "/v2/profiles",
            "/v1/../secret",
            "/v1/profiles@evil.com",
            "/v1/profiles\r\nX-Injected: 1",
            "/v1/profiles\\evil",
        )
        for (path in blockedPaths) {
            assertNull("Expected path to be rejected: $path", HoldsportBridge.resolveApiUrl(path))
        }
    }

    @Test
    fun `payment url allowlist accepts holdsport and sportmember https only`() {
        assertTrue(HoldsportBridge.isAllowedPaymentUrl("https://www.holdsport.dk/payments/123?token=abc"))
        assertTrue(HoldsportBridge.isAllowedPaymentUrl("https://holdsport.dk/pay"))
        assertTrue(HoldsportBridge.isAllowedPaymentUrl("https://www.sportmember.dk/payments/123"))
        assertTrue(HoldsportBridge.isAllowedPaymentUrl("https://sportmember.dk/pay"))

        assertFalse(HoldsportBridge.isAllowedPaymentUrl("http://www.holdsport.dk/payments/123"))
        assertFalse(HoldsportBridge.isAllowedPaymentUrl("https://holdsport.dk.evil.com/pay"))
        assertFalse(HoldsportBridge.isAllowedPaymentUrl("https://evil.example/pay"))
        assertFalse(HoldsportBridge.isAllowedPaymentUrl("https://user:pass@www.holdsport.dk/pay"))
        assertFalse(HoldsportBridge.isAllowedPaymentUrl("javascript:alert(1)"))
    }

    @Test
    fun `basic auth header encodes utf8 credentials without newlines`() {
        val header = HoldsportBridge.buildBasicAuthHeader("forælder@eksempel.dk", "København!42")
        assertTrue(header.startsWith("Basic "))
        assertFalse(header.contains("\n"))
        val decoded = String(Base64.getDecoder().decode(header.removePrefix("Basic ")), Charsets.UTF_8)
        assertEquals("forælder@eksempel.dk:København!42", decoded)
    }

    @Test
    fun `saveCredentials verifies via profiles, encrypts at rest, and never leaks password`() {
        val prefs = FakePrefs()
        val captured = mutableListOf<HoldsportTransportRequest>()
        val bridge = HoldsportBridge(prefs, testCodec()) { req ->
            captured.add(req)
            HoldsportTransportResponse(200, """[{"id":101,"name":"Forælder"}]""", mapOf("ETag" to "\"p1\""))
        }

        assertFalse(bridge.hasCredentials())
        val res = bridge.saveCredentials(
            JSONObject().put("username", " mor@eksempel.dk ").put("password", "SuperHemmelig!99"),
        )
        assertTrue(res.getBoolean("ok"))
        assertEquals(200, res.getInt("status"))
        assertTrue(res.isNull("error"))
        assertFalse("Password must never appear in response", res.toString().contains("SuperHemmelig"))
        assertTrue(bridge.hasCredentials())
        assertTrue(bridge.hasCredentialsJson().getBoolean("hasCredentials"))

        assertEquals(1, captured.size)
        assertEquals("https://api.holdsport.dk/v1/profiles", captured[0].url)
        assertEquals("GET", captured[0].method)
        assertEquals(
            HoldsportBridge.buildBasicAuthHeader("mor@eksempel.dk", "SuperHemmelig!99"),
            captured[0].headers["Authorization"],
        )

        val storedUser = prefs.getString(HoldsportBridge.KEY_USERNAME, null)!!
        val storedPass = prefs.getString(HoldsportBridge.KEY_PASSWORD, null)!!
        assertTrue(storedUser.startsWith(AesGcmWireCodec.ENC_PREFIX))
        assertTrue(storedPass.startsWith(AesGcmWireCodec.ENC_PREFIX))
        assertFalse(storedUser.contains("mor@eksempel.dk"))
        assertFalse(storedPass.contains("SuperHemmelig"))
    }

    @Test
    fun `saveCredentials rejects 401 and refuses plaintext fallback when encryption fails`() {
        val prefs401 = FakePrefs()
        val bridge401 = HoldsportBridge(prefs401, testCodec()) {
            HoldsportTransportResponse(
                401,
                "HTTP Basic: Access denied.",
                mapOf("WWW-Authenticate" to "Basic realm=\"Application\""),
            )
        }
        val res401 = bridge401.saveCredentials(JSONObject().put("username", "u").put("password", "badpass"))
        assertFalse(res401.getBoolean("ok"))
        assertEquals(401, res401.getInt("status"))
        assertFalse(bridge401.hasCredentials())
        assertTrue(prefs401.data.isEmpty())

        val prefsFail = FakePrefs()
        val bridgeFail = HoldsportBridge(prefsFail, failingCodec()) {
            HoldsportTransportResponse(200, "[]")
        }
        val resFail = bridgeFail.saveCredentials(JSONObject().put("username", "u").put("password", "goodpass"))
        assertFalse(resFail.getBoolean("ok"))
        assertEquals(500, resFail.getInt("status"))
        assertTrue("No plaintext credentials may be written on cipher failure", prefsFail.data.isEmpty())

        // Plaintext planted on disk must fail closed
        prefsFail.data[HoldsportBridge.KEY_USERNAME] = "plain_user"
        prefsFail.data[HoldsportBridge.KEY_PASSWORD] = "plain_pass"
        assertFalse(bridgeFail.hasCredentials())
    }

    @Test
    fun `executeRequest handles profileId override, ETag 304, 401, 422, 503, redirects, and network redaction`() {
        val prefs = FakePrefs()
        val captured = mutableListOf<HoldsportTransportRequest>()
        var nextResponse: () -> HoldsportTransportResponse = { HoldsportTransportResponse(200, "[]") }
        val bridge = HoldsportBridge(prefs, testCodec()) { req ->
            captured.add(req)
            nextResponse()
        }

        assertTrue(
            bridge.saveCredentials(JSONObject().put("username", "parent@dk").put("password", "SecretPass42"))
                .getBoolean("ok"),
        )
        captured.clear()

        // 304 Not Modified with profileId override and If-None-Match
        nextResponse = {
            HoldsportTransportResponse(304, "ignored-body", mapOf("ETag" to "\"etag-v2\""))
        }
        val res304 = bridge.executeRequest(
            JSONObject()
                .put("method", "GET")
                .put("path", "/v1/teams/9/activities?date=2026-12-11")
                .put("profileId", "777")
                .put("ifNoneMatch", "\"etag-v1\""),
        )
        assertEquals(304, res304.getInt("status"))
        assertEquals("", res304.getString("body"))
        assertEquals("\"etag-v2\"", res304.getString("etag"))
        assertTrue(res304.isNull("error"))
        assertEquals(HoldsportBridge.buildBasicAuthHeader("777", "SecretPass42"), captured.last().headers["Authorization"])
        assertEquals("\"etag-v1\"", captured.last().headers["If-None-Match"])

        // 401 without WWW-Authenticate (missing team permission vs invalid credentials)
        nextResponse = { HoldsportTransportResponse(401, "{}") }
        val res401Team = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "/v1/teams/9/notes"))
        assertEquals(401, res401Team.getInt("status"))
        assertEquals("{}", res401Team.getString("body"))
        assertTrue(res401Team.isNull("wwwAuthenticate"))
        assertFalse(res401Team.optString("error", "").isBlank())

        // 422 validation error on RSVP POST with JSON body
        nextResponse = { HoldsportTransportResponse(422, """{"error":"Already responded"}""") }
        val res422 = bridge.executeRequest(
            JSONObject()
                .put("method", "POST")
                .put("path", "/v1/activities/55/activities_users")
                .put("body", """{"activities_user":{"joined_status":1}}"""),
        )
        assertEquals(422, res422.getInt("status"))
        assertEquals("""{"error":"Already responded"}""", res422.getString("body"))
        assertEquals("application/json; charset=utf-8", captured.last().headers["Content-Type"])

        // 503 with Retry-After
        nextResponse = { HoldsportTransportResponse(503, "Overloaded", mapOf("Retry-After" to "45")) }
        val res503 = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "/v1/teams"))
        assertEquals(503, res503.getInt("status"))
        assertEquals("45", res503.getString("retryAfter"))

        // Redirect must be blocked with 403
        nextResponse = { HoldsportTransportResponse(302, "", mapOf("Location" to "https://evil.com/steal")) }
        val resRedirect = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "/v1/teams"))
        assertEquals(403, resRedirect.getInt("status"))

        // Disallowed path must never hit transport
        val callsBefore = captured.size
        val resBlocked = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "https://evil.com/v1/x"))
        assertEquals(403, resBlocked.getInt("status"))
        assertEquals(callsBefore, captured.size)

        // Network exception containing Basic auth / password must be redacted
        nextResponse = {
            throw RuntimeException("Failed for parent@dk with SecretPass42 and Basic cGFyZW50QGRrOlNlY3JldFBhc3M0Mg==")
        }
        val resNetErr = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "/v1/teams"))
        assertEquals(0, resNetErr.getInt("status"))
        val errText = resNetErr.getString("error")
        assertFalse(errText.contains("SecretPass42"))
        assertFalse(errText.contains("parent@dk"))
        assertFalse(errText.contains("cGFyZW50"))
        assertTrue(errText.contains("[REDACTED]"))
    }

    @Test
    fun `clearCredentials wipes encrypted storage and blocks subsequent requests`() {
        val prefs = FakePrefs()
        var calls = 0
        val bridge = HoldsportBridge(prefs, testCodec()) {
            calls++
            HoldsportTransportResponse(200, "[]")
        }
        assertTrue(bridge.saveCredentials(JSONObject().put("username", "u").put("password", "p")).getBoolean("ok"))
        assertTrue(bridge.hasCredentials())

        val cleared = bridge.clearCredentials()
        assertTrue(cleared.getBoolean("ok"))
        assertFalse(bridge.hasCredentials())
        assertFalse(prefs.contains(HoldsportBridge.KEY_USERNAME))
        assertFalse(prefs.contains(HoldsportBridge.KEY_PASSWORD))

        val callsAfterClear = calls
        val res = bridge.executeRequest(JSONObject().put("method", "GET").put("path", "/v1/teams"))
        assertEquals(401, res.getInt("status"))
        assertEquals(callsAfterClear, calls)
    }

    @Test
    fun `openPaymentUrl opens allowlisted token url without returning it to JS and blocks evil hosts`() {
        val prefs = FakePrefs()
        var activityBody = """{"id":88,"actions":[{"action_method":"GET","action_path":"https://www.holdsport.dk/pay/88?token=one_time_secret"}]}"""
        val bridge = HoldsportBridge(prefs, testCodec()) { req ->
            if (req.url.endsWith("/v1/profiles")) HoldsportTransportResponse(200, "[]")
            else HoldsportTransportResponse(200, activityBody)
        }
        assertTrue(bridge.saveCredentials(JSONObject().put("username", "u").put("password", "p")).getBoolean("ok"))

        var openedUrl: String? = null
        val okRes = bridge.openPaymentUrl(JSONObject().put("activityId", 88)) { openedUrl = it }
        assertTrue(okRes.getBoolean("ok"))
        assertEquals("https://www.holdsport.dk/pay/88?token=one_time_secret", openedUrl)
        assertFalse("Payment token URL must never be returned to JS", okRes.toString().contains("one_time_secret"))

        // Evil host in action_path must be rejected
        openedUrl = null
        activityBody = """{"id":88,"actions":[{"action_method":"GET","action_path":"https://evil.example/phish?token=1"}]}"""
        val blockedRes = bridge.openPaymentUrl(JSONObject().put("activityId", 88)) { openedUrl = it }
        assertFalse(blockedRes.getBoolean("ok"))
        assertNull(openedUrl)
    }
}
