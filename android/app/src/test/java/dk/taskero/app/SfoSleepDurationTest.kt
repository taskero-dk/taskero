package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
}
