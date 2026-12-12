package dk.taskero.app

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SfoSleepDurationTest {

    @Test
    fun `formatDanishDurationMinutes formats minutes, exact hours, and mixed durations`() {
        assertEquals("45 min", SfoPresenceWorker.formatDanishDurationMinutes(45))
        assertEquals("2 t", SfoPresenceWorker.formatDanishDurationMinutes(120))
        assertEquals("1 t 30 min", SfoPresenceWorker.formatDanishDurationMinutes(90))
    }

    @Test
    fun `computeTimeSpanMinutes handles colon, dot, and 10h cap`() {
        assertEquals(90, SfoPresenceWorker.computeTimeSpanMinutes("12:15", "13:45"))
        assertEquals(45, SfoPresenceWorker.computeTimeSpanMinutes("09.15", "10.00"))
        assertEquals(600, SfoPresenceWorker.computeTimeSpanMinutes("08:00", "18:00"))
        assertNull(SfoPresenceWorker.computeTimeSpanMinutes("08:00", "18:01"))
        assertNull(SfoPresenceWorker.computeTimeSpanMinutes("14:00", "12:00"))
        assertNull(SfoPresenceWorker.computeTimeSpanMinutes("12:00", "12:00"))
    }

    @Test
    fun `formatSleepSummaryWithDuration handles single, multi-nap total, and ongoing sleeps`() {
        assertNull(SfoPresenceWorker.formatSleepSummaryWithDuration(emptyList()))
        assertNull(SfoPresenceWorker.formatSleepSummaryWithDuration(listOf(null to "13:00")))

        assertEquals(
            "12:15" to "12:15-13:45 (1 t 30 min)",
            SfoPresenceWorker.formatSleepSummaryWithDuration(listOf("12:15" to "13:45"))
        )

        assertEquals(
            "09:15" to "09:15-10:00 (45 min), 13:00-14:30 (1 t 30 min) · i alt 2 t 15 min",
            SfoPresenceWorker.formatSleepSummaryWithDuration(
                listOf("09:15" to "10:00", "13:00" to "14:30")
            )
        )

        assertEquals(
            "12:15" to "fra 12:15",
            SfoPresenceWorker.formatSleepSummaryWithDuration(listOf("12:15" to null))
        )

        assertEquals(
            "09:15" to "09:15-10:00 (45 min), fra 13:00",
            SfoPresenceWorker.formatSleepSummaryWithDuration(
                listOf("09:15" to "10:00", "13:00" to null)
            )
        )

        assertEquals(
            "14:00" to "14:00-12:00",
            SfoPresenceWorker.formatSleepSummaryWithDuration(listOf("14:00" to "12:00"))
        )
    }

    private fun kindsOf(logObj: JSONObject, childId: String, day: String): List<String> {
        val arr = logObj.optJSONObject(childId)?.optJSONArray(day) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.optString("kind") }
    }

    @Test
    fun `absent statuses ignore stale fields and purge stale checkin without checkout`() {
        val today = "2026-12-03"
        for (statusVal in listOf<Any>(1, 2, 9, "syg", "sygemeldt")) {
            val logObj = JSONObject()
            val staleRaw = JSONObject()
                .put("status", statusVal)
                .put("checkInTime", "08:05")
                .put("location", "Stuen")
                .put("sleepIntervals", JSONArray().put(JSONObject().put("startTime", "12:15").put("endTime", "13:45")))
            assertFalse(SfoPresenceWorker.mergeChildDailyOverview(logObj, "c1", today, "14:00", staleRaw))
            assertNull(logObj.optJSONObject("c1"))

            // Pre-existing stale checkin/location/sleep without checkout gets purged
            val seededArr = JSONArray()
                .put(JSONObject().put("time", "08:05").put("kind", "checkin").put("label", "Tjekket ind"))
                .put(JSONObject().put("time", "08:10").put("kind", "location").put("label", "Stuen"))
                .put(JSONObject().put("time", "12:15").put("kind", "sleep").put("label", "Lur 12:15-13:45 (1 t 30 min)"))
            logObj.put("c1", JSONObject().put(today, seededArr))
            assertTrue(SfoPresenceWorker.mergeChildDailyOverview(logObj, "c1", today, "14:00", staleRaw))
            assertFalse(logObj.getJSONObject("c1").has(today))
        }

        // isSick flag with present status also purges when no checkout, but preserves timeline if checkout exists
        val logWithCheckout = JSONObject().put(
            "c1",
            JSONObject().put(
                today,
                JSONArray()
                    .put(JSONObject().put("time", "08:05").put("kind", "checkin").put("label", "Tjekket ind"))
                    .put(JSONObject().put("time", "10:30").put("kind", "checkout").put("label", "Hentet"))
            )
        )
        val sickFlagRaw = JSONObject().put("status", 3).put("isSick", true).put("checkInTime", "08:05")
        assertFalse(SfoPresenceWorker.mergeChildDailyOverview(logWithCheckout, "c1", today, "11:00", sickFlagRaw))
        assertEquals(listOf("checkin", "checkout"), kindsOf(logWithCheckout, "c1", today))

        // Status 0 and mismatched parent date do nothing
        val logZero = JSONObject()
        assertFalse(SfoPresenceWorker.mergeChildDailyOverview(logZero, "c1", today, "09:00", JSONObject().put("status", 0).put("checkInTime", "08:00")))
        assertFalse(SfoPresenceWorker.mergeChildDailyOverview(logZero, "c1", today, "09:00", JSONObject().put("status", 3).put("date", "2026-12-02").put("checkInTime", "08:00")))
    }

    @Test
    fun `early pickup rejects time-only yesterday nap and prunes pre-existing same-day sleep`() {
        val today = "2026-12-03"
        val logObj = JSONObject().put(
            "c1",
            JSONObject().put(
                today,
                JSONArray()
                    .put(JSONObject().put("time", "08:00").put("kind", "checkin").put("label", "Tjekket ind"))
                    .put(JSONObject().put("time", "12:15").put("kind", "sleep").put("label", "Lur 12:15-14:00 (1 t 45 min)"))
            )
        )
        val pickupRaw = JSONObject()
            .put("status", 8)
            .put("checkInTime", "08:00")
            .put("checkOutTime", "11:00")
            .put("sleepIntervals", JSONArray().put(JSONObject().put("startTime", "12:15").put("endTime", "14:00")))

        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(logObj, "c1", today, "11:05", pickupRaw))
        assertEquals(listOf("checkin", "checkout"), kindsOf(logObj, "c1", today))
        assertNull(
            SfoPresenceWorker.parseSleepSummary(
                pickupRaw.getJSONArray("sleepIntervals"),
                todayIso = today,
                nowHHMM = "11:05",
                checkInHHMM = "08:00",
                checkOutHHMM = "11:00"
            )
        )
    }

    @Test
    fun `sleep filtering rejects yesterday ISO dates and future naps while keeping valid today naps`() {
        val today = "2026-12-03"
        val logObj = JSONObject()

        val yesterdayIsoRaw = JSONObject()
            .put("status", 8)
            .put("checkInTime", "08:00")
            .put("checkOutTime", "15:10")
            .put(
                "sleepIntervals",
                JSONArray().put(
                    JSONObject()
                        .put("startTime", "2026-12-02T12:15:00+01:00")
                        .put("endTime", "2026-12-02T13:45:00+01:00")
                )
            )
        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(logObj, "c1", today, "15:15", yesterdayIsoRaw))
        assertEquals(listOf("checkin", "checkout"), kindsOf(logObj, "c1", today))

        val futureNapLog = JSONObject()
        val futureNapRaw = JSONObject()
            .put("status", 3)
            .put("checkInTime", "08:00")
            .put("sleepIntervals", JSONArray().put(JSONObject().put("startTime", "12:15").put("endTime", "14:00")))
        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(futureNapLog, "c1", today, "10:15", futureNapRaw))
        assertEquals(listOf("checkin"), kindsOf(futureNapLog, "c1", today))

        val validLog = JSONObject()
        val validRaw = JSONObject()
            .put("status", 8)
            .put("checkInTime", "08:00")
            .put("checkOutTime", "15:10")
            .put("sleepIntervals", JSONArray().put(JSONObject().put("startTime", "12:15").put("endTime", "13:45")))
        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(validLog, "c1", today, "15:15", validRaw))
        val arr = validLog.getJSONObject("c1").getJSONArray(today)
        assertEquals(listOf("checkin", "sleep", "checkout"), kindsOf(validLog, "c1", today))
        assertEquals("Lur 12:15-13:45 (1 t 30 min)", arr.getJSONObject(1).getString("label"))

        // UTC timestamp crossing midnight to today Copenhagen is accepted; sentinel 00:00/23:59 rejected
        assertEquals("00:30", SfoPresenceWorker.extractTimeForToday("2026-12-02T23:30:00Z", today))
        assertNull(SfoPresenceWorker.extractTimeForToday("00:00", today))
        assertNull(SfoPresenceWorker.extractTimeForToday("23:59", today))
    }

    @Test
    fun `stale morning rollover presence is rejected and self-heals polluted checkout`() {
        val today = "2026-12-10"
        val pollutedLog = JSONObject().put(
            "c1",
            JSONObject().put(
                today,
                JSONArray()
                    .put(JSONObject().put("time", "08:30").put("kind", "checkin").put("label", "Tjekket ind"))
                    .put(JSONObject().put("time", "15:52").put("kind", "checkout").put("label", "Hentet"))
            )
        )
        val staleRollover = JSONObject()
            .put("status", 8)
            .put("checkInTime", "08:30:00")
            .put("checkOutTime", "15:52:00")
        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(pollutedLog, "c1", today, "07:49", staleRollover))
        assertFalse(pollutedLog.getJSONObject("c1").has(today))

        val earlyLog = JSONObject()
        val staleEarly = JSONObject()
            .put("status", 8)
            .put("checkInTime", "06:43:00")
            .put("checkOutTime", "15:52:00")
        assertFalse(SfoPresenceWorker.mergeChildDailyOverview(earlyLog, "c1", today, "07:05", staleEarly))
        assertNull(earlyLog.optJSONObject("c1"))

        val activeLog = JSONObject().put(
            "c1",
            JSONObject().put(
                today,
                JSONArray()
                    .put(JSONObject().put("time", "08:30").put("kind", "checkin").put("label", "Tjekket ind"))
                    .put(JSONObject().put("time", "15:52").put("kind", "checkout").put("label", "Hentet"))
            )
        )
        val liveMorning = JSONObject()
            .put("status", 3)
            .put("checkInTime", "07:29:00")
            .put("checkOutTime", "15:52:00")
        assertTrue(SfoPresenceWorker.mergeChildDailyOverview(activeLog, "c1", today, "07:49", liveMorning))
        assertEquals(listOf("checkin"), kindsOf(activeLog, "c1", today))
        assertEquals("07:29", activeLog.getJSONObject("c1").getJSONArray(today).getJSONObject(0).getString("time"))
    }
}
