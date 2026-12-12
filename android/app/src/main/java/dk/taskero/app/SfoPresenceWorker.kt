package dk.taskero.app

import android.content.Context
import android.content.Intent
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.DayOfWeek
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class SfoPresenceWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    override fun doWork(): Result {
        pollNow(applicationContext, minIntervalMs = 4L * 60_000L)
        val enabled = runCatching {
            TaskeroNativeServices.get(applicationContext).store.isBackgroundSyncEnabled()
        }.getOrDefault(false)
        SfoAlarmScheduler.scheduleNext(applicationContext, enabled)
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "taskero_sfo_presence_poll"
        private const val SCHED_PREFS_NAME = "taskero_sfo_sched"
        private const val KEY_LAST_POLL_MS = "last_poll_ms"
        private val pollingNow = AtomicBoolean(false)

        private fun parseJsonObj(raw: String?): JSONObject? = try {
            raw?.let(::JSONObject)
        } catch (_: Exception) {
            null
        }

        internal fun extractTimeForToday(raw: String, todayIso: String): String? =
            SfoTimelineMerger.extractTimeForToday(raw, todayIso)

        internal fun mergeChildDailyOverview(
            logObj: JSONObject,
            childId: String,
            todayIso: String,
            nowHHMM: String,
            raw: JSONObject
        ): Boolean = SfoTimelineMerger.mergeChildDailyOverview(logObj, childId, todayIso, nowHHMM, raw)

        internal fun parseSleepSummary(
            arr: JSONArray?,
            todayIso: String? = null,
            nowHHMM: String? = null,
            checkInHHMM: String? = null,
            checkOutHHMM: String? = null
        ): Pair<String, String>? =
            SfoTimelineMerger.parseSleepSummary(arr, todayIso, nowHHMM, checkInHHMM, checkOutHHMM)

        fun formatDanishDurationMinutes(mins: Int): String =
            SfoTimelineMerger.formatDanishDurationMinutes(mins)

        fun computeTimeSpanMinutes(start: String, end: String): Int? =
            SfoTimelineMerger.computeTimeSpanMinutes(start, end)

        fun formatSleepSummaryWithDuration(intervals: List<Pair<String?, String?>>): Pair<String, String>? =
            SfoTimelineMerger.formatSleepSummaryWithDuration(intervals)

        fun pollNow(context: Context, minIntervalMs: Long = 0L): Boolean {
            val appCtx = context.applicationContext
            val nowCph = ZonedDateTime.now(SfoTimelineMerger.CPH_ZONE)
            if (nowCph.dayOfWeek == DayOfWeek.SATURDAY || nowCph.dayOfWeek == DayOfWeek.SUNDAY) return false
            val mins = nowCph.hour * 60 + nowCph.minute
            if (mins !in (7 * 60)..(17 * 60 + 45)) return false

            val services = TaskeroNativeServices.get(appCtx)
            val store = services.store
            if (!store.isBackgroundSyncEnabled() || !store.isConnected() || !store.hasValidTaskeroEntitlement()) {
                return false
            }

            val schedPrefs = appCtx.getSharedPreferences(SCHED_PREFS_NAME, Context.MODE_PRIVATE)
            if (minIntervalMs > 0L && System.currentTimeMillis() - schedPrefs.getLong(KEY_LAST_POLL_MS, 0L) < minIntervalMs) {
                return false
            }
            if (!pollingNow.compareAndSet(false, true)) return false

            return try {
                val stateJson = parseJsonObj(store.readAppStateJson()) ?: return false
                val children = stateJson.optJSONArray("children") ?: return false
                if (children.length() == 0) return false
                schedPrefs.edit().putLong(KEY_LAST_POLL_MS, System.currentTimeMillis()).apply()

                val apiVer = stateJson.optJSONObject("session")?.optInt("lastApiVersion", 25)?.coerceAtLeast(22) ?: 25
                val todayIso = nowCph.toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
                val cutoffIso = nowCph.toLocalDate().minusDays(16).format(DateTimeFormatter.ISO_LOCAL_DATE)
                val nowHHMM = nowCph.format(SfoTimelineMerger.HHMM_FMT)

                val logObj = parseJsonObj(store.readSfoLogJson()) ?: JSONObject()
                SfoTimelineMerger.pruneOldDates(logObj, cutoffIso)

                var changed = false
                for (i in 0 until children.length()) {
                    val childId = children.optJSONObject(i)?.optString("id", "")?.trim().orEmpty()
                    if (childId.isEmpty()) continue
                    val encodedId = URLEncoder.encode(childId, "UTF-8")
                    val res = services.httpBridge.performTextRequest(
                        rawUrl = "https://www.aula.dk/api/v$apiVer/?method=presence.getDailyOverview&childIds[]=$encodedId",
                        method = "GET",
                        attachAulaToken = true
                    )
                    if (res.status !in 200..299) continue
                    val item = parseJsonObj(res.bodyText)?.optJSONArray("data")?.optJSONObject(0) ?: continue
                    if (mergeChildDailyOverview(logObj, childId, todayIso, nowHHMM, item)) changed = true
                }

                if (changed) {
                    store.writeSfoLogJson(logObj.toString())
                    appCtx.sendBroadcast(Intent(NotificationAndWidgetBridge.INTERNAL_BG_SYNC_DONE).setPackage(appCtx.packageName))
                }
                changed
            } finally {
                pollingNow.set(false)
            }
        }

        fun schedule(context: Context, enabled: Boolean) {
            SfoAlarmScheduler.scheduleNext(context, enabled)
            val wm = WorkManager.getInstance(context.applicationContext)
            if (!enabled) {
                wm.cancelUniqueWork(WORK_NAME)
                return
            }
            val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
            val req = PeriodicWorkRequestBuilder<SfoPresenceWorker>(15, TimeUnit.MINUTES).setConstraints(constraints).build()
            wm.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
