package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayFlavorOtaDisabledTest {
    @Test
    fun `BuildConfig matches active distribution flavor contract`() {
        when (BuildConfig.DISTRIBUTION_CHANNEL) {
            "play" -> assertFalse(BuildConfig.ENABLE_BETA_OTA)
            "beta" -> assertTrue(BuildConfig.ENABLE_BETA_OTA)
            else -> throw AssertionError("Unexpected channel: ${BuildConfig.DISTRIBUTION_CHANNEL}")
        }
    }

    @Test
    fun `OtaSelfUpdater helpers force idle state and block OTA actions when disabled`() {
        assertFalse(OtaSelfUpdater.shouldRunOtaAction(false))
        assertTrue(OtaSelfUpdater.shouldRunOtaAction(true))
        assertEquals("idle", OtaSelfUpdater.resolveEffectiveOtaState(false, "available"))
        assertEquals("available", OtaSelfUpdater.resolveEffectiveOtaState(true, "available"))
    }

    @Test
    fun `OtaBackgroundNotifier suppresses background checks when OTA is disabled`() {
        val now = 1_764_300_000_000L
        assertFalse(
            OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(
                lastCheckedMs = 0L,
                nowMs = now,
                foregroundActive = false,
                otaEnabled = false
            )
        )
        assertTrue(
            OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(
                lastCheckedMs = 0L,
                nowMs = now,
                foregroundActive = false,
                otaEnabled = true
            )
        )
    }

    @Test
    fun `WebBundleOtaManager matches BuildConfig ENABLE_BETA_OTA contract`() {
        val tmpDir = java.nio.file.Files.createTempDirectory("play-web-bundle-").toFile()
        try {
            val mgr = WebBundleOtaManager(
                rootDir = tmpDir,
                installedVersionCodeProvider = { 61 },
                installedVersionNameProvider = { "0.3.21" },
                tokenProvider = { null },
                otaEnabled = BuildConfig.ENABLE_BETA_OTA,
            )
            assertEquals(BuildConfig.ENABLE_BETA_OTA, mgr.isEnabled())
            if (BuildConfig.DISTRIBUTION_CHANNEL == "play") {
                assertFalse(mgr.getStatusJson().getBoolean("otaEnabled"))
                assertFalse(mgr.confirmBoot())
                assertEquals("idle", mgr.checkAndStageUpdate().getString("state"))
                assertFalse(OtaBackgroundNotifier.shouldRunWebBundleResumeCheck(0L, 1_765_000_000_000L, false))
            } else {
                assertTrue(OtaBackgroundNotifier.shouldRunWebBundleResumeCheck(0L, 1_765_000_000_000L, true))
                assertFalse(OtaBackgroundNotifier.shouldRunWebBundleResumeCheck(1_765_000_000_000L, 1_765_000_060_000L, true))
            }
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
