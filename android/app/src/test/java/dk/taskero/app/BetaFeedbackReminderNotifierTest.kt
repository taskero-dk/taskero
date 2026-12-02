package dk.taskero.app

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.ZoneId
import java.time.ZonedDateTime
import javax.crypto.KeyGenerator

class BetaFeedbackReminderNotifierTest {
    @Rule
    @JvmField
    val tempDir = TemporaryFolder()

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
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class Editor(private val target: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val pending = linkedMapOf<String, Any?>()
            private var clearAll = false
            override fun putString(key: String?, value: String?) = apply { if (key != null) pending[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = apply { if (key != null) pending[key] = values }
            override fun putInt(key: String?, value: Int) = apply { if (key != null) pending[key] = value }
            override fun putLong(key: String?, value: Long) = apply { if (key != null) pending[key] = value }
            override fun putFloat(key: String?, value: Float) = apply { if (key != null) pending[key] = value }
            override fun putBoolean(key: String?, value: Boolean) = apply { if (key != null) pending[key] = value }
            override fun remove(key: String?) = apply { if (key != null) pending[key] = REMOVE }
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
            private companion object { val REMOVE = Any() }
        }
    }

    private val graceMs = BetaFeedbackReminderNotifier.FIRST_INSTALL_GRACE_MS
    private val cadenceMs = BetaFeedbackReminderNotifier.CADENCE_MS
    private val now = 1_796_000_000_000L

    private fun newStore(prefs: FakePrefs = FakePrefs()): AulaSessionStore {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        return AulaSessionStore(
            prefs = prefs,
            stateFile = File(tempDir.root, "state.json"),
            sfoLogFile = File(tempDir.root, "sfo.json"),
            codec = SecretKeyAesGcmCodec(key),
        )
    }

    @Test
    fun `constants and notification copy match contract without banned Danish phrases`() {
        assertEquals(24L * 3600_000L, graceMs)
        assertEquals(84L * 3600_000L, cadenceMs)
        assertEquals(15, BetaFeedbackReminderNotifier.CALM_START_HOUR)
        assertEquals(21, BetaFeedbackReminderNotifier.CALM_END_HOUR_EXCL)
        assertEquals("taskero_beta_feedback", BetaFeedbackReminderNotifier.CHANNEL_ID)
        assertEquals(7201, BetaFeedbackReminderNotifier.NOTIFICATION_ID)
        assertEquals(
            "dk.taskero.app.EXTRA_OPEN_BETA_FEEDBACK_PROMPT",
            BetaFeedbackReminderNotifier.EXTRA_OPEN_BETA_FEEDBACK_PROMPT
        )
        assertEquals("open_beta_feedback_prompt", BetaFeedbackReminderNotifier.EVENT_OPEN_BETA_FEEDBACK_PROMPT)

        val copy = (
            BetaFeedbackReminderNotifier.CHANNEL_NAME + "\n" +
                BetaFeedbackReminderNotifier.NOTIFICATION_TITLE + "\n" +
                BetaFeedbackReminderNotifier.NOTIFICATION_BODY
            ).lowercase()
        for (banned in listOf("rolig", "hjælp os forbedre", "assistent", "støtter aula", "hvis du stadig driller")) {
            assertFalse("Unexpected banned phrase '$banned'", copy.contains(banned))
        }
    }

    @Test
    fun `shouldPostReminder requires eligible account, connected Aula session, and notification permission`() {
        val firstSeen = now - graceMs
        assertTrue(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = 0L,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 17
            )
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = false,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = 0L,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 17
            )
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = false,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = 0L,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 17
            )
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = false,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = 0L,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 17
            )
        )
    }

    @Test
    fun `shouldPostReminder enforces 24h first-install grace period`() {
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, 0L, 0L, 0L, now, 16)
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, -1L, 0L, 0L, now, 16)
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, now + 1_000L, 0L, 0L, now, 16)
        )
        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, now - graceMs + 1L, 0L, 0L, now, 16)
        )
        assertTrue(
            BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, now - graceMs, 0L, 0L, now, 16)
        )
    }

    @Test
    fun `shouldPostReminder enforces calm Europe Copenhagen hours 15_00 through 20_59`() {
        val firstSeen = now - graceMs
        assertFalse(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 14))
        assertTrue(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 15))
        assertTrue(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 20))
        assertFalse(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 21))
        assertFalse(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 0))
        assertFalse(BetaFeedbackReminderNotifier.shouldPostReminder(true, true, true, firstSeen, 0L, 0L, now, 23))

        val cph = ZoneId.of("Europe/Copenhagen")
        val h1459Winter = ZonedDateTime.of(2026, 11, 30, 14, 59, 0, 0, cph).toInstant().toEpochMilli()
        val h1500Winter = ZonedDateTime.of(2026, 11, 30, 15, 0, 0, 0, cph).toInstant().toEpochMilli()
        val h2059Summer = ZonedDateTime.of(2026, 6, 15, 20, 59, 0, 0, cph).toInstant().toEpochMilli()
        val h2100Summer = ZonedDateTime.of(2026, 6, 15, 21, 0, 0, 0, cph).toInstant().toEpochMilli()
        assertEquals(14, BetaFeedbackReminderNotifier.copenhagenHourFor(h1459Winter))
        assertEquals(15, BetaFeedbackReminderNotifier.copenhagenHourFor(h1500Winter))
        assertEquals(20, BetaFeedbackReminderNotifier.copenhagenHourFor(h2059Summer))
        assertEquals(21, BetaFeedbackReminderNotifier.copenhagenHourFor(h2100Summer))
    }

    @Test
    fun `shouldPostReminder enforces 84h prompt and submit cooldowns independently`() {
        val firstSeen = now - 10L * 24L * 3600_000L

        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = now - cadenceMs + 1L,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 18
            )
        )
        assertTrue(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = now - cadenceMs,
                lastSubmittedAtMs = 0L,
                nowMs = now,
                copenhagenHour = 18
            )
        )

        assertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = now - cadenceMs - 10_000L,
                lastSubmittedAtMs = now - cadenceMs + 1L,
                nowMs = now,
                copenhagenHour = 18
            )
        )
        assertTrue(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer = true,
                hasAulaSession = true,
                notificationsPermitted = true,
                firstSeenAtMs = firstSeen,
                lastPromptedAtMs = now - cadenceMs,
                lastSubmittedAtMs = now - cadenceMs,
                nowMs = now,
                copenhagenHour = 18
            )
        )
    }

    @Test
    fun `AulaSessionStore tracks eligibility, firstSeen, pending flag, and submission cooldown`() {
        val prefs = FakePrefs()
        val store = newStore(prefs)
        assertFalse(store.isBetaOrPioneerAccount())

        prefs.data["acct_beta_founder"] = true
        assertTrue(store.isBetaFounder())
        assertTrue(store.isBetaOrPioneerAccount())

        prefs.data["acct_beta_founder"] = false
        prefs.data["acct_school_pioneer"] = true
        assertTrue(store.isSchoolPioneer())
        assertTrue(store.isBetaOrPioneerAccount())

        prefs.data["acct_school_pioneer"] = false
        prefs.data["acct_plan"] = "school_pioneer"
        assertTrue(store.isBetaOrPioneerAccount())

        prefs.data["acct_plan"] = "trial_5d"
        prefs.data["acct_plan_label"] = "Skole-Pioner · Gratis skoleår"
        assertTrue(store.isBetaOrPioneerAccount())

        prefs.data["acct_plan_label"] = "30 dages gratis prøve"
        assertFalse(store.isBetaOrPioneerAccount())

        assertEquals(1_000L, store.ensureBetaFeedbackFirstSeen(1_000L))
        assertEquals(1_000L, store.ensureBetaFeedbackFirstSeen(5_000L))

        assertFalse(store.consumePendingBetaFeedbackPrompt())
        store.setPendingBetaFeedbackPrompt(true)
        assertTrue(store.consumePendingBetaFeedbackPrompt())
        assertFalse(store.consumePendingBetaFeedbackPrompt())

        store.setPendingBetaFeedbackPrompt(true)
        store.setBetaFeedbackLastPromptedAtMs(2_000L)
        store.recordBetaFeedbackSubmitted(3_000L)
        assertEquals(2_000L, store.getBetaFeedbackLastPromptedAtMs())
        assertEquals(3_000L, store.getBetaFeedbackLastSubmittedAtMs())
        assertFalse(store.consumePendingBetaFeedbackPrompt())

        store.setPendingBetaFeedbackPrompt(true)
        store.clearTaskeroAccount()
        assertFalse(store.consumePendingBetaFeedbackPrompt())
        assertEquals(1_000L, store.ensureBetaFeedbackFirstSeen(9_999L))
        assertEquals(3_000L, store.getBetaFeedbackLastSubmittedAtMs())
    }
}
