package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IntentSanitizerAndAuthModeTest {
    private class FakeIntentAdapter(
        override val packageName: String?,
        override val scheme: String?,
        override val dataUriString: String?,
        override val browserFallbackUrl: String?,
    ) : SanitizableIntentAdapter {
        var componentCleared = false
        var selectorCleared = false
        var browsableAdded = false
        var newTaskFlagAdded = false

        override fun addBrowsableCategory() { browsableAdded = true }
        override fun clearComponent() { componentCleared = true }
        override fun clearSelector() { selectorCleared = true }
        override fun addNewTaskFlag() { newTaskFlagAdded = true }
    }

    @Test
    fun `sanitizeExternalIntent nulls component and selector and enforces CATEGORY_BROWSABLE`() {
        val adapter = FakeIntentAdapter(
            packageName = "dk.mitid.app.android",
            scheme = "mitid",
            dataUriString = "mitid://appswitch?ticket=abc",
            browserFallbackUrl = null,
        )

        val decision = MitIdAppSwitchHelper.sanitizeExternalIntent(adapter)
        assertEquals(ExternalIntentDecision.LaunchSanitizedIntent, decision)
        assertTrue(adapter.componentCleared)
        assertTrue(adapter.selectorCleared)
        assertTrue(adapter.browsableAdded)
        assertTrue(adapter.newTaskFlagAdded)

        val mitIdNullScheme = FakeIntentAdapter(
            packageName = "dk.mitid.app.android",
            scheme = null,
            dataUriString = null,
            browserFallbackUrl = null,
        )
        assertEquals(
            ExternalIntentDecision.LaunchSanitizedIntent,
            MitIdAppSwitchHelper.sanitizeExternalIntent(mitIdNullScheme),
        )
        assertTrue(mitIdNullScheme.componentCleared)
        assertTrue(mitIdNullScheme.selectorCleared)
        assertTrue(mitIdNullScheme.browsableAdded)
        assertTrue(mitIdNullScheme.newTaskFlagAdded)
    }

    @Test
    fun `rejects non-allowlisted external schemes and unsafe local or private HTTPS intents`() {
        for (bad in listOf(
            "http://login.aula.dk",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "content://com.android.contacts/raw",
            "tel:12345678",
            "sms:12345678",
            "market://details?id=com.evil",
        )) {
            assertFalse("Expected scheme rejection for $bad", MitIdAppSwitchHelper.isAllowedExternalScheme(bad))
        }
        for (good in listOf(
            "https://login.aula.dk",
            "intent://open#Intent;scheme=mitid;end",
            "mitid://appswitch?ticket=1",
            "mitid-app://?ticket=1",
            "dk.mitid.app.android://open",
            "dk.mitid.codeapp.android://open",
        )) {
            assertTrue("Expected scheme allow for $good", MitIdAppSwitchHelper.isAllowedExternalScheme(good))
        }

        // Disallowed inner scheme (e.g. file/http/javascript) inside intent:// is rejected even after stripping component/selector
        val fileIntent = FakeIntentAdapter(null, "file", "file:///data/data/dk.taskero.app", null)
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(fileIntent))
        assertTrue(fileIntent.componentCleared)
        assertTrue(fileIntent.selectorCleared)
        assertTrue(fileIntent.browsableAdded)

        val jsIntent = FakeIntentAdapter("dk.mitid.app.android", "javascript", "javascript:alert(1)", null)
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(jsIntent))

        val httpIntent = FakeIntentAdapter(null, "http", "http://login.aula.dk", null)
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(httpIntent))

        val localhostHttpsIntent = FakeIntentAdapter(null, "https", "https://localhost/phish", null)
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(localhostHttpsIntent))

        val privateIpHttpsIntent = FakeIntentAdapter(null, "https", "https://192.168.1.50/login", null)
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(privateIpHttpsIntent))
    }

    @Test
    fun `validates browser_fallback_url for safe external HTTPS IdPs while blocking localhost, private IPs, and dead-end app-switch`() {
        val validFallbacks = listOf(
            "https://login.aula.dk/simplesaml/login",
            "https://www.aula.dk/portal/",
            "https://nemlog-in.mitid.dk/login/mitid",
            "https://nemlogin.dk/fallback",
            "https://www.mitid.dk/en-gb/",
            "https://broker.unilogin.dk/auth/realms/broker",
            "https://idp.stil.dk/auth",
            "https://login.nemlog-in.dk/auth",
            "https://idp.kommune.dk/saml2/login",
        )
        for (url in validFallbacks) {
            assertTrue("Expected valid HTTPS fallback: $url", MitIdAppSwitchHelper.isSafeHttpsFallbackUrl(url))
        }

        val rejectedFallbacks = listOf(
            "https://localhost/login",
            "https://sub.localhost/login",
            "https://127.0.0.1:8443/login",
            "https://[::1]/login",
            "https://10.0.0.1/login",
            "https://192.168.0.10/login",
            "https://169.254.169.254/latest/meta-data",
            "https://login.aula.dk@evil.example/login",
            "http://nemlog-in.mitid.dk/login/mitid",
            "https://appswitch.mitid.dk?ticket=1",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "",
        )
        for (url in rejectedFallbacks) {
            assertFalse("Expected rejected fallback: $url", MitIdAppSwitchHelper.isSafeHttpsFallbackUrl(url))
        }

        val chromeLocalhostFallback = FakeIntentAdapter(
            packageName = "com.android.chrome",
            scheme = "https",
            dataUriString = "https://nemlog-in.mitid.dk/login/mitid",
            browserFallbackUrl = "https://localhost/phish",
        )
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(chromeLocalhostFallback))

        val chromeHttpFallback = FakeIntentAdapter(
            packageName = "com.android.chrome",
            scheme = "https",
            dataUriString = "https://nemlog-in.mitid.dk/login/mitid",
            browserFallbackUrl = "http://nemlogin.dk/fallback",
        )
        assertEquals(ExternalIntentDecision.Reject, MitIdAppSwitchHelper.sanitizeExternalIntent(chromeHttpFallback))

        val chromeExternalIdpFallback = FakeIntentAdapter(
            packageName = "com.android.chrome",
            scheme = "https",
            dataUriString = "https://nemlogin.dk/fallback",
            browserFallbackUrl = "https://nemlogin.dk/fallback",
        )
        assertEquals(
            ExternalIntentDecision.LoadFallbackInWebView("https://nemlogin.dk/fallback"),
            MitIdAppSwitchHelper.sanitizeExternalIntent(chromeExternalIdpFallback),
        )
    }

    @Test
    fun `retires otp and srp modes to oauth and uses clean Chrome Mobile UA without wv or Build markers`() {
        assertEquals("oauth", MitIdAppSwitchHelper.normalizeAuthMode("otp"))
        assertEquals("oauth", MitIdAppSwitchHelper.normalizeAuthMode("srp"))
        assertEquals("oauth", MitIdAppSwitchHelper.normalizeAuthMode("oauth"))
        assertEquals("oauth", MitIdAppSwitchHelper.normalizeAuthMode(null))
        assertEquals("cookie", MitIdAppSwitchHelper.normalizeAuthMode("cookie"))

        assertTrue(AulaHttpBridge.BROWSER_UA.contains("Chrome/"))
        assertTrue(AulaHttpBridge.BROWSER_UA.contains("Mobile Safari/"))
        assertFalse(AulaHttpBridge.BROWSER_UA.contains("; wv"))
        assertFalse(AulaHttpBridge.BROWSER_UA.contains("Version/"))
        assertFalse(AulaHttpBridge.BROWSER_UA.contains("Build/"))
    }
}
