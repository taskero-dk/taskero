package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MitIdAppSwitchHelperTest {
    private val redirectUri = "https://app-private.aula.dk"
    private val encodedReturnUrl = "https%3A%2F%2Ftaskero.dk%2Fmitid-return"

    @Test
    fun `buildAppswitchUrl uses https verified Taskero return URL instead of Chrome`() {
        assertNull(MitIdAppSwitchHelper.buildAppswitchUrl(""))
        assertNull(MitIdAppSwitchHelper.buildAppswitchUrl("   "))

        val url = MitIdAppSwitchHelper.buildAppswitchUrl("tk+abc/123==")!!
        assertTrue(url.startsWith("https://appswitch.mitid.dk?ticket="))
        assertTrue(url.contains("returnUrl=$encodedReturnUrl"))
        assertFalse(url.contains("returnUrl=Chrome"))
    }

    @Test
    fun `rewrites Chrome, browser, and legacy taskero callback params to https return URL while keeping ticket intact`() {
        val rawChrome = "https://appswitch.mitid.dk?ticket=abc%2B123%3D&returnUrl=Chrome"
        assertEquals(
            "https://appswitch.mitid.dk?ticket=abc%2B123%3D&returnUrl=$encodedReturnUrl",
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(rawChrome)
        )

        val pkgChrome = "https://appswitch.mitid.dk/?ticket=t1&returnUrl=com.android.chrome"
        assertEquals(
            "https://appswitch.mitid.dk/?ticket=t1&returnUrl=$encodedReturnUrl",
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(pkgChrome)
        )

        val googleChrome = "https://appswitch.mitid.dk/?ticket=t2&redirectUrl=googlechrome%3A%2F%2Fnavigate%3Furl%3Dfoo"
        assertEquals(
            "https://appswitch.mitid.dk/?ticket=t2&redirectUrl=$encodedReturnUrl",
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(googleChrome)
        )

        val legacyScheme = "https://appswitch.mitid.dk?ticket=t2b&returnUrl=taskero%3A%2F%2Fmitid-return"
        assertEquals(
            "https://appswitch.mitid.dk?ticket=t2b&returnUrl=$encodedReturnUrl",
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(legacyScheme)
        )

        val missingReturn = "https://appswitch.mitid.dk?ticket=t3"
        assertEquals(
            "https://appswitch.mitid.dk?ticket=t3&returnUrl=$encodedReturnUrl",
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(missingReturn)
        )

        val idempotent = "https://appswitch.mitid.dk?ticket=t4&returnUrl=$encodedReturnUrl"
        assertEquals(idempotent, MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(idempotent))
    }

    @Test
    fun `parses and rewrites intent, Firebase page link, mitid-app, and mitid schemes`() {
        val pageLinkIntent = "intent://appswitchmitid.page.link/?link=" +
            "https%3A%2F%2Fappswitch.mitid.dk%3Fticket%3Dt9%26returnUrl%3DChrome" +
            "&apn=dk.mitid.app.android&afl=https%3A%2F%2Fnemlog-in.mitid.dk%2Flogin%2Fmitid" +
            "#Intent;scheme=https;package=com.google.android.gms;end"
        assertEquals(
            MitIdWebNavAction.LaunchMitIdApp(
                appSwitchUrl = "https://appswitch.mitid.dk?ticket=t9&returnUrl=$encodedReturnUrl",
                fallbackUrl = "https://nemlog-in.mitid.dk/login/mitid"
            ),
            MitIdAppSwitchHelper.classifyWebNavigation(pageLinkIntent, isPortalMode = false, oauthRedirectUri = redirectUri)
        )

        val deadEndFallbackIntent = "intent://appswitch.mitid.dk?ticket=t10&returnUrl=Chrome" +
            "#Intent;scheme=https;package=dk.mitid.app.android;S.browser_fallback_url=https%3A%2F%2Fappswitch.mitid.dk;end"
        assertEquals(
            MitIdWebNavAction.LaunchMitIdApp(
                appSwitchUrl = "https://appswitch.mitid.dk?ticket=t10&returnUrl=$encodedReturnUrl",
                fallbackUrl = null
            ),
            MitIdAppSwitchHelper.classifyWebNavigation(deadEndFallbackIntent, isPortalMode = false, oauthRedirectUri = redirectUri)
        )

        val authorityLessMitIdApp = "mitid-app://?ticket=t11&returnUrl=Chrome"
        assertEquals(
            MitIdWebNavAction.LaunchMitIdApp("mitid-app://?ticket=t11&returnUrl=$encodedReturnUrl", null),
            MitIdAppSwitchHelper.classifyWebNavigation(authorityLessMitIdApp, isPortalMode = false, oauthRedirectUri = redirectUri)
        )

        val mitIdScheme = "mitid://appswitch?ticket=t12&appSwitch=android-app://com.android.chrome"
        assertEquals(
            MitIdWebNavAction.LaunchMitIdApp("mitid://appswitch?ticket=t12&appSwitch=$encodedReturnUrl", null),
            MitIdAppSwitchHelper.classifyWebNavigation(mitIdScheme, isPortalMode = false, oauthRedirectUri = redirectUri)
        )

        val mitIdIntent = "intent://open?ticket=t13&returnUrl=Chrome#Intent;scheme=mitid;package=dk.mitid.app.android;end"
        assertEquals(
            MitIdWebNavAction.LaunchMitIdApp("mitid://open?ticket=t13&returnUrl=$encodedReturnUrl", null),
            MitIdAppSwitchHelper.classifyWebNavigation(mitIdIntent, isPortalMode = false, oauthRedirectUri = redirectUri)
        )
    }

    @Test
    fun `keeps https NemLog-in, UniLogin, Aula, and non-return taskero pages inside the in-app WebView`() {
        val urls = listOf(
            "https://login.aula.dk/simplesaml/module.php/oidc/authorize.php?client_id=abc",
            "https://broker.unilogin.dk/auth/realms/broker/broker/nemlogin3/endpoint",
            "https://nemlog-in.mitid.dk/login/mitid",
            "https://nemlog-in.mitid.dk/loginoption",
            "https://www.aula.dk/portal/",
            "https://taskero.dk/hjaelp"
        )
        for (url in urls) {
            assertEquals(
                "Expected $url to stay inside WebView",
                MitIdWebNavAction.AllowInWebView,
                MitIdAppSwitchHelper.classifyWebNavigation(url, isPortalMode = false, oauthRedirectUri = redirectUri)
            )
        }
    }

    @Test
    fun `swallows both https and taskero mitid-return links and blocks Chrome redirects`() {
        val returnLinks = listOf(
            "https://taskero.dk/mitid-return",
            "https://taskero.dk/mitid-return/",
            "https://taskero.dk/mitid-return?status=ok",
            "https://www.taskero.dk/mitid-return",
            "HTTPS://WWW.TASKERO.DK/MitId-Return?ticket=1",
            "taskero://mitid-return",
            "taskero://mitid-return/",
            "taskero://mitid-return?status=ok",
            "TASKERO://MITID-RETURN?ticket=1"
        )
        for (link in returnLinks) {
            assertTrue("Expected $link to be recognized as return URI", MitIdAppSwitchHelper.isTaskeroReturnUri(link))
            assertEquals(
                "Expected $link to return SwallowReturnLink",
                MitIdWebNavAction.SwallowReturnLink,
                MitIdAppSwitchHelper.classifyWebNavigation(link, isPortalMode = false, oauthRedirectUri = redirectUri)
            )
        }

        assertEquals(
            MitIdWebNavAction.SwallowReturnLink,
            MitIdAppSwitchHelper.classifyWebNavigation(
                "intent://mitid-return#Intent;scheme=taskero;package=dk.taskero.app;end",
                isPortalMode = false,
                oauthRedirectUri = redirectUri
            )
        )

        val nonReturnLinks = listOf(
            "https://taskero.dk/",
            "https://taskero.dk/hjaelp",
            "https://evil.taskero.dk/mitid-return",
            "https://taskero.dk/mitid-return-other",
            "http://taskero.dk/mitid-return",
            "taskero://app/index.html"
        )
        for (link in nonReturnLinks) {
            assertFalse("Expected $link NOT to match isTaskeroReturnUri", MitIdAppSwitchHelper.isTaskeroReturnUri(link))
        }

        assertEquals(
            MitIdWebNavAction.LoadInWebView("https://nemlog-in.mitid.dk/login/mitid"),
            MitIdAppSwitchHelper.classifyWebNavigation(
                "googlechrome://navigate?url=https%3A%2F%2Fnemlog-in.mitid.dk%2Flogin%2Fmitid",
                isPortalMode = false,
                oauthRedirectUri = redirectUri
            )
        )

        assertEquals(
            MitIdWebNavAction.CompleteOAuth("https://app-private.aula.dk?code=c1&state=s1"),
            MitIdAppSwitchHelper.classifyWebNavigation(
                "intent://app-private.aula.dk?code=c1&state=s1#Intent;scheme=https;package=com.android.chrome;end",
                isPortalMode = false,
                oauthRedirectUri = redirectUri
            )
        )

        assertEquals(
            MitIdWebNavAction.SwallowUnsupportedAppSwitch,
            MitIdAppSwitchHelper.classifyWebNavigation(
                "intent://www.google.com/#Intent;scheme=https;package=com.android.chrome;end",
                isPortalMode = false,
                oauthRedirectUri = redirectUri
            )
        )

        assertEquals(
            MitIdWebNavAction.SwallowUnsupportedAppSwitch,
            MitIdAppSwitchHelper.classifyWebNavigation("https://appswitch.mitid.dk", isPortalMode = false, oauthRedirectUri = redirectUri)
        )
    }

    @Test
    fun `detects NemLog-in pages and upstream MitID or UniLogin error URLs without false positives on normal broker pages`() {
        assertTrue(MitIdAppSwitchHelper.isNemLogInPageUrl("https://nemlog-in.mitid.dk/login/mitid"))
        assertTrue(MitIdAppSwitchHelper.isNemLogInPageUrl("https://nemlog-in.mitid.dk/loginoption"))
        assertTrue(MitIdAppSwitchHelper.isNemLogInPageUrl("https://www.mitid.dk/login"))
        assertTrue(MitIdAppSwitchHelper.isNemLogInPageUrl("https://mitid.dk/"))
        assertFalse(MitIdAppSwitchHelper.isNemLogInPageUrl("https://appswitch.mitid.dk?ticket=abc"))
        assertFalse(MitIdAppSwitchHelper.isNemLogInPageUrl("https://www.mitid.dk/mitid-app?ticket=abc"))
        assertFalse(MitIdAppSwitchHelper.isNemLogInPageUrl("https://broker.unilogin.dk/auth/realms/broker/protocol/saml"))
        assertFalse(MitIdAppSwitchHelper.isNemLogInPageUrl("https://login.aula.dk/simplesaml/module.php/oidc/authorize.php"))
        assertFalse(MitIdAppSwitchHelper.isNemLogInPageUrl(null))

        val errorUrls = listOf(
            "https://nemlog-in.mitid.dk/error",
            "https://nemlog-in.mitid.dk/error?code=500",
            "https://nemlog-in.mitid.dk/Error/Index",
            "https://nemlog-in.mitid.dk/fejl",
            "https://www.mitid.dk/error",
            "https://mitid.dk/error/maintenance",
            "https://nemlog-in.mitid.dk/login/mitid?error=MitIDCoreClientError",
            "https://broker.unilogin.dk/auth/realms/broker/broker/nemlogin3/endpoint?error=identity_provider_error",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/authenticate?error=temporarily_unavailable",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/error?session_code=s1",
            "https://broker.unilogin.dk/auth/realms/broker/fejl"
        )
        for (url in errorUrls) {
            assertTrue("Expected upstream error match for $url", MitIdAppSwitchHelper.isMitIdUpstreamErrorUrl(url))
        }

        val normalUrls = listOf(
            "https://broker.unilogin.dk/auth/realms/broker/protocol/saml?SAMLRequest=abc&RelayState=xyz",
            "https://broker.unilogin.dk/auth/realms/broker/broker/nemlogin3/endpoint",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/authenticate?session_code=s1&execution=e1&client_id=https%3A%2F%2Flogin.aula.dk&tab_id=t1",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/authenticate?error=",
            "https://nemlog-in.mitid.dk/login/mitid",
            "https://nemlog-in.mitid.dk/login/mitid?error=user_cancelled",
            "https://www.aula.dk/error",
            null,
            ""
        )
        for (url in normalUrls) {
            assertFalse("Expected NO upstream error match for $url", MitIdAppSwitchHelper.isMitIdUpstreamErrorUrl(url))
        }

        assertTrue(MitIdAppSwitchHelper.isMitIdOutageHttpError("https://nemlog-in.mitid.dk/login/mitid", 503, isMainFrame = false))
        assertTrue(MitIdAppSwitchHelper.isMitIdOutageHttpError("https://broker.unilogin.dk/auth/realms/broker/protocol/saml", 502, isMainFrame = true))
        assertFalse(MitIdAppSwitchHelper.isMitIdOutageHttpError("https://nemlog-in.mitid.dk/favicon.ico", 500, isMainFrame = false))
        assertFalse(MitIdAppSwitchHelper.isMitIdOutageHttpError("https://nemlog-in.mitid.dk/login/mitid", 400, isMainFrame = true))
        assertFalse(MitIdAppSwitchHelper.isMitIdOutageHttpError("https://www.aula.dk/portal/", 503, isMainFrame = true))
    }

    @Test
    fun `detects broker or aula login bounce-back after visiting NemLog-in without OAuth code or portal session`() {
        assertEquals(12_000L, MitIdAppSwitchHelper.NEMLOGIN_LOAD_TIMEOUT_MS)
        assertTrue(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE.contains("digitaliser.dk/da/artikler/mitid"))

        val bounceUrls = listOf(
            "https://broker.unilogin.dk/auth/realms/broker/protocol/saml?SAMLRequest=abc&RelayState=xyz",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/authenticate?session_code=s1&execution=e1&tab_id=t1",
            "https://broker.unilogin.dk/auth/realms/broker/broker/nemlogin3/endpoint",
            "https://login.aula.dk/simplesaml/module.php/oidc/authorize.php?client_id=abc"
        )
        for (url in bounceUrls) {
            assertTrue(
                "Expected bounce-back warning for $url",
                MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(
                    visitedNemLogIn = true,
                    landedUrl = url,
                    elapsedMs = 1_500L
                )
            )
            assertFalse(
                "Must NOT trigger before NemLog-in visit for $url",
                MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(
                    visitedNemLogIn = false,
                    landedUrl = url,
                    elapsedMs = 1_500L
                )
            )
        }

        val safeNonBounceUrls = listOf(
            "https://app-private.aula.dk?code=c1&state=s1",
            "https://login.aula.dk/simplesaml/module.php/oidc/authorize.php?code=c1&state=s1",
            "https://www.aula.dk/portal/",
            "https://login.aula.dk/simplesaml/module.php/saml/sp/saml2-acs.php/uni-sp",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/post-broker-login?session_code=s1",
            "https://broker.unilogin.dk/auth/realms/broker/login-actions/first-broker-login?session_code=s1"
        )
        for (url in safeNonBounceUrls) {
            assertFalse(
                "Must NOT trigger outage bounce-back on $url",
                MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(
                    visitedNemLogIn = true,
                    landedUrl = url,
                    elapsedMs = 1_500L
                )
            )
        }

        assertFalse(
            MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(
                visitedNemLogIn = true,
                landedUrl = "https://broker.unilogin.dk/auth/realms/broker/protocol/saml",
                elapsedMs = -1L
            )
        )
        assertFalse(
            MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(
                visitedNemLogIn = true,
                landedUrl = "https://broker.unilogin.dk/auth/realms/broker/protocol/saml",
                elapsedMs = 120_000L
            )
        )
    }
}
