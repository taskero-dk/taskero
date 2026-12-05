package dk.taskero.app

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Duration
import java.time.ZoneId
import java.time.ZonedDateTime

class SfoAlarmSchedulerTest {
    private val cph = ZoneId.of("Europe/Copenhagen")

    private fun atCph(year: Int, month: Int, day: Int, hour: Int, minute: Int): ZonedDateTime =
        ZonedDateTime.of(year, month, day, hour, minute, 0, 0, cph)

    @Test
    fun `computeNextAlarmDelayMs adapts between 5m unrestricted and 9m Doze in afternoon SFO window`() {
        val wedAfternoon = atCph(2026, 12, 2, 13, 15)
        assertEquals(
            SfoAlarmScheduler.CORE_UNRESTRICTED_MS,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedAfternoon, ignoringBatteryOptimizations = true),
        )
        assertEquals(
            SfoAlarmScheduler.CORE_DOZE_MS,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedAfternoon, ignoringBatteryOptimizations = false),
        )
    }

    @Test
    fun `computeNextAlarmDelayMs uses 15m mornings and caps at noon transition`() {
        val wedMorning = atCph(2026, 12, 2, 9, 0)
        assertEquals(
            SfoAlarmScheduler.MORNING_MS,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedMorning, ignoringBatteryOptimizations = false),
        )

        val wedNearNoon = atCph(2026, 12, 2, 11, 52)
        assertEquals(
            8L * 60_000L,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedNearNoon, ignoringBatteryOptimizations = false),
        )
    }

    @Test
    fun `computeNextAlarmDelayMs respects 17_45 closing time and jumps overnight and weekends`() {
        val wedStillOpen = atCph(2026, 12, 2, 17, 35)
        assertEquals(
            SfoAlarmScheduler.CORE_UNRESTRICTED_MS,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedStillOpen, ignoringBatteryOptimizations = true),
        )

        val wedClosing = atCph(2026, 12, 2, 17, 42)
        val expectedThuOpen = Duration.between(wedClosing, atCph(2026, 12, 3, 7, 5)).toMillis()
        assertEquals(
            expectedThuOpen,
            SfoAlarmScheduler.computeNextAlarmDelayMs(wedClosing, ignoringBatteryOptimizations = true),
        )

        val friEvening = atCph(2026, 12, 4, 18, 0)
        val expectedMonFromFri = Duration.between(friEvening, atCph(2026, 12, 7, 7, 5)).toMillis()
        assertEquals(
            expectedMonFromFri,
            SfoAlarmScheduler.computeNextAlarmDelayMs(friEvening, ignoringBatteryOptimizations = false),
        )

        val satMorning = atCph(2026, 12, 5, 10, 0)
        val expectedMonFromSat = Duration.between(satMorning, atCph(2026, 12, 7, 7, 5)).toMillis()
        assertEquals(
            expectedMonFromSat,
            SfoAlarmScheduler.computeNextAlarmDelayMs(satMorning, ignoringBatteryOptimizations = true),
        )
    }
}
