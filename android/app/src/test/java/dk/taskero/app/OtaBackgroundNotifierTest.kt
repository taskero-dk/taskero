package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OtaBackgroundNotifierTest {

    @Test
    fun `shouldRunBackgroundOtaCheck enforces foreground guard and 24h interval`() {
        assertEquals(24L * 3600_000L, OtaBackgroundNotifier.OTA_BG_CHECK_INTERVAL_MS)

        val now = 1_764_300_000_000L
        assertFalse(OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(0L, now, foregroundActive = true))
        assertFalse(OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(now - OtaBackgroundNotifier.OTA_BG_CHECK_INTERVAL_MS, now, foregroundActive = true))

        assertTrue(OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(0L, now, foregroundActive = false))
        assertTrue(OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(-1L, now, foregroundActive = false))

        assertFalse(
            OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(
                lastCheckedMs = now - OtaBackgroundNotifier.OTA_BG_CHECK_INTERVAL_MS + 1L,
                nowMs = now,
                foregroundActive = false
            )
        )
        assertTrue(
            OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(
                lastCheckedMs = now - OtaBackgroundNotifier.OTA_BG_CHECK_INTERVAL_MS,
                nowMs = now,
                foregroundActive = false
            )
        )
        assertTrue(
            OtaBackgroundNotifier.shouldRunBackgroundOtaCheck(
                lastCheckedMs = now - OtaBackgroundNotifier.OTA_BG_CHECK_INTERVAL_MS - 60_000L,
                nowMs = now,
                foregroundActive = false
            )
        )
    }

    @Test
    fun `shouldPostOtaNotification notifies at most once per newer versionCode`() {
        assertTrue(OtaBackgroundNotifier.shouldPostOtaNotification(30, 31, 0))
        assertTrue(OtaBackgroundNotifier.shouldPostOtaNotification(30, 31, 30))
        assertFalse(OtaBackgroundNotifier.shouldPostOtaNotification(30, 31, 31))
        assertFalse(OtaBackgroundNotifier.shouldPostOtaNotification(30, 31, 32))
        assertTrue(OtaBackgroundNotifier.shouldPostOtaNotification(30, 32, 31))

        assertFalse(OtaBackgroundNotifier.shouldPostOtaNotification(30, 30, 0))
        assertFalse(OtaBackgroundNotifier.shouldPostOtaNotification(30, 29, 0))
    }

    @Test
    fun `shouldDismissInstalledNotification returns true only once notified build is installed`() {
        assertFalse(OtaBackgroundNotifier.shouldDismissInstalledNotification(30, 0))
        assertFalse(OtaBackgroundNotifier.shouldDismissInstalledNotification(30, 31))
        assertTrue(OtaBackgroundNotifier.shouldDismissInstalledNotification(31, 31))
        assertTrue(OtaBackgroundNotifier.shouldDismissInstalledNotification(32, 31))
    }

    @Test
    fun `formatOtaNotificationTitle formats clean versionName or falls back to build number`() {
        assertEquals(
            "📲 Ny Taskero-opdatering klar (v0.3.15-beta · build 31)",
            OtaBackgroundNotifier.formatOtaNotificationTitle("0.3.15-beta", 31)
        )
        assertEquals(
            "📲 Ny Taskero-opdatering klar (v0.3.15-beta · build 31)",
            OtaBackgroundNotifier.formatOtaNotificationTitle("  v0.3.15-beta  ", 31)
        )
        assertEquals(
            "📲 Ny Taskero-opdatering klar (build 31)",
            OtaBackgroundNotifier.formatOtaNotificationTitle("", 31)
        )
        assertEquals(
            "📲 Ny Taskero-opdatering klar (build 31)",
            OtaBackgroundNotifier.formatOtaNotificationTitle("   ", 31)
        )
    }

    @Test
    fun `formatOtaNotificationBody preserves calm Danish wording without forbidden phrases`() {
        val body = OtaBackgroundNotifier.formatOtaNotificationBody()
        assertEquals(
            "Tryk her for at hente seneste forbedringer i Taskero - alle lokale Aula-data og støjregler bevares.",
            body
        )
        assertFalse(body.contains("—"))
        val combined = (OtaBackgroundNotifier.formatOtaNotificationTitle("0.3.15-beta", 31) + "\n" + body).lowercase()
        for (forbidden in listOf("rolig", "hvis du stadig driller", "støtter aula", "hjælp os forbedre")) {
            assertFalse("Unexpected forbidden phrase '$forbidden'", combined.contains(forbidden))
        }
    }
}
