package dk.taskero.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import java.time.DayOfWeek
import java.time.Duration
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.Executors

object SfoAlarmScheduler {
    const val ACTION_SFO_POLL_ALARM = "dk.taskero.app.ACTION_SFO_POLL_ALARM"
    const val CORE_UNRESTRICTED_MS = 5L * 60_000L
    const val CORE_DOZE_MS = 9L * 60_000L
    const val MORNING_MS = 15L * 60_000L
    private const val ALARM_REQ_CODE = 4701
    private val cphZone = ZoneId.of("Europe/Copenhagen")

    private fun nextWeekdayOpen(nowCph: ZonedDateTime): ZonedDateTime {
        val isWeekday = nowCph.dayOfWeek != DayOfWeek.SATURDAY && nowCph.dayOfWeek != DayOfWeek.SUNDAY
        val openToday = nowCph.withHour(7).withMinute(5).withSecond(0).withNano(0)
        if (isWeekday && nowCph.isBefore(openToday)) return openToday
        for (offset in 1L..7L) {
            val cand = nowCph.plusDays(offset).withHour(7).withMinute(5).withSecond(0).withNano(0)
            if (cand.dayOfWeek != DayOfWeek.SATURDAY && cand.dayOfWeek != DayOfWeek.SUNDAY) return cand
        }
        return openToday.plusDays(1)
    }

    fun computeNextAlarmDelayMs(nowCph: ZonedDateTime, ignoringBatteryOptimizations: Boolean): Long {
        if (nowCph.dayOfWeek == DayOfWeek.SATURDAY || nowCph.dayOfWeek == DayOfWeek.SUNDAY) {
            return Duration.between(nowCph, nextWeekdayOpen(nowCph)).toMillis().coerceAtLeast(60_000L)
        }
        val mins = nowCph.hour * 60 + nowCph.minute
        if (mins < 7 * 60) {
            val openToday = nowCph.withHour(7).withMinute(5).withSecond(0).withNano(0)
            return Duration.between(nowCph, openToday).toMillis().coerceAtLeast(60_000L)
        }
        if (mins in (7 * 60) until (12 * 60)) {
            val noonAt = nowCph.withHour(12).withMinute(0).withSecond(0).withNano(0)
            val untilNoon = Duration.between(nowCph, noonAt).toMillis().coerceAtLeast(60_000L)
            return minOf(MORNING_MS, untilNoon)
        }
        if (mins in (12 * 60)..(17 * 60 + 45)) {
            val step = if (ignoringBatteryOptimizations) CORE_UNRESTRICTED_MS else CORE_DOZE_MS
            val nextAt = nowCph.plusNanos(step * 1_000_000L)
            val closeAt = nowCph.withHour(17).withMinute(45).withSecond(0).withNano(0)
            if (!nextAt.isAfter(closeAt)) return step
        }
        return Duration.between(nowCph, nextWeekdayOpen(nowCph)).toMillis().coerceAtLeast(60_000L)
    }

    fun isIgnoringBatteryOptimizations(context: Context): Boolean = runCatching {
        val pm = context.applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
        pm?.isIgnoringBatteryOptimizations(context.packageName) == true
    }.getOrDefault(false)

    fun openBatteryOptimizationSettings(context: Context): Boolean {
        val appCtx = context.applicationContext
        val details = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", appCtx.packageName, null),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (runCatching { appCtx.startActivity(details) }.isSuccess) return true
        val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching { appCtx.startActivity(fallback) }.isSuccess
    }

    private fun buildAlarmPendingIntent(context: Context): PendingIntent {
        val appCtx = context.applicationContext
        val intent = Intent(appCtx, SfoAlarmReceiver::class.java).setAction(ACTION_SFO_POLL_ALARM)
        return PendingIntent.getBroadcast(
            appCtx,
            ALARM_REQ_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun cancel(context: Context) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val pi = buildAlarmPendingIntent(appCtx)
        am?.cancel(pi)
        pi.cancel()
    }

    fun scheduleNext(context: Context, enabled: Boolean) {
        val appCtx = context.applicationContext
        if (!enabled) {
            cancel(appCtx)
            return
        }
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val delayMs = computeNextAlarmDelayMs(ZonedDateTime.now(cphZone), isIgnoringBatteryOptimizations(appCtx))
        val triggerAt = SystemClock.elapsedRealtime() + delayMs
        val pi = buildAlarmPendingIntent(appCtx)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
        } else {
            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
        }
    }
}

class SfoAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val appCtx = context.applicationContext
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            runCatching {
                if (TaskeroNativeServices.get(appCtx).store.isBackgroundSyncEnabled()) {
                    AulaSyncWorker.schedule(appCtx, true)
                }
            }
            return
        }
        if (action == SfoAlarmScheduler.ACTION_SFO_POLL_ALARM) {
            val pending = goAsync()
            receiverExecutor.execute {
                try {
                    runCatching { SfoPresenceWorker.pollNow(appCtx, minIntervalMs = 2L * 60_000L) }
                } finally {
                    val on = runCatching {
                        TaskeroNativeServices.get(appCtx).store.isBackgroundSyncEnabled()
                    }.getOrDefault(false)
                    runCatching { SfoAlarmScheduler.scheduleNext(appCtx, on) }
                    pending.finish()
                }
            }
        }
    }

    companion object {
        private val receiverExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "taskero-sfo-alarm").apply { isDaemon = true }
        }
    }
}
