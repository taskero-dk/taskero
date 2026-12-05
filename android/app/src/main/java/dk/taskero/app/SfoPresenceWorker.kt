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
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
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
        private val CPH_ZONE: ZoneId = ZoneId.of("Europe/Copenhagen")
        private val HHMM_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
        private val DATE_RE = Regex("""(\d{4}-\d{2}-\d{2})""")
        private val TIME_RE = Regex("""(\d{2}:\d{2})""")
        private val SPAN_RE = Regex("""(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?""")
        private val SLEEP_DATE_KEYS = listOf("date", "day", "createdAt", "updatedAt", "startTime", "start", "from", "endTime", "end", "to")

        private fun optStr(o: JSONObject, key: String): String =
            if (o.isNull(key)) "" else o.optString(key, "").trim()

        private fun firstStr(o: JSONObject, vararg keys: String): String =
            keys.asSequence().map { optStr(o, it) }.firstOrNull { it.isNotEmpty() && it != "null" } ?: ""

        private fun parseIsoCph(raw: String): ZonedDateTime? =
            runCatching { OffsetDateTime.parse(raw).atZoneSameInstant(CPH_ZONE) }.getOrNull()
                ?: runCatching { ZonedDateTime.parse(raw).withZoneSameInstant(CPH_ZONE) }.getOrNull()
                ?: runCatching { Instant.parse(raw).atZone(CPH_ZONE) }.getOrNull()

        internal fun extractDateIsoCph(raw: String): String? {
            val t = raw.trim()
            if (t.isEmpty() || t == "null") return null
            return parseIsoCph(t)?.toLocalDate()?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: DATE_RE.find(t)?.groupValues?.get(1)
        }

        internal fun extractTimeForToday(raw: String, todayIso: String): String? {
            val t = raw.trim()
            if (t.isEmpty() || t == "null") return null
            parseIsoCph(t)?.let { zdt ->
                if (zdt.toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE) != todayIso) return null
                return zdt.format(HHMM_FMT).takeIf { it != "00:00" && it != "23:59" }
            }
            val dateIso = DATE_RE.find(t)?.groupValues?.get(1)
            if (dateIso != null && dateIso != todayIso) return null
            return extractTimeHHMM(t)
        }

        private fun filterOut(arr: JSONArray, pred: (JSONObject) -> Boolean): Boolean {
            var removed = false
            for (i in arr.length() - 1 downTo 0) {
                val o = arr.optJSONObject(i) ?: continue
                if (pred(o)) { arr.remove(i); removed = true }
            }
            return removed
        }

        private fun isSleepSpanValid(sM: Int, eM: Int?, inM: Int?, outM: Int?, nowM: Int?): Boolean {
            if (outM != null && (sM >= outM || (eM != null && eM > outM + 10))) return false
            if (inM != null && (sM < inM - 10 || (eM != null && eM <= inM))) return false
            if (nowM != null && (sM > nowM + 10 || (eM != null && eM > nowM + 10))) return false
            return true
        }

        private fun sleepEntryViolates(o: JSONObject, inM: Int?, outM: Int?, nowM: Int?): Boolean {
            val matches = SPAN_RE.findAll(optStr(o, "label")).toList()
            if (matches.isNotEmpty()) {
                return matches.any { m ->
                    val sM = parseClockMins(m.groupValues[1]) ?: return@any false
                    val eM = m.groupValues[2].takeIf { it.isNotEmpty() }?.let(::parseClockMins)
                    !isSleepSpanValid(sM, eM, inM, outM, nowM)
                }
            }
            val tM = parseClockMins(optStr(o, "time")) ?: return false
            return !isSleepSpanValid(tM, null, inM, outM, nowM)
        }

        internal fun mergeChildDailyOverview(
            logObj: JSONObject,
            childId: String,
            todayIso: String,
            nowHHMM: String,
            raw: JSONObject
        ): Boolean {
            val rawDate = extractDateIsoCph(optStr(raw, "date"))
            val rawByDate = extractDateIsoCph(optStr(raw, "byDate"))
            if ((rawDate != null && rawDate != todayIso) || (rawByDate != null && rawByDate != todayIso)) return false

            val status = raw.optInt("status", -1)
            val statusStr = optStr(raw, "status")
            val isSickFlag = raw.optBoolean("isSick", false) || raw.optBoolean("sick", false) ||
                statusStr.equals("syg", ignoreCase = true) || statusStr.equals("sygemeldt", ignoreCase = true)
            if (status in listOf(0, 1, 2, 9) || isSickFlag) {
                if (status !in listOf(1, 2, 9) && !isSickFlag) return false
                val childMap = logObj.optJSONObject(childId) ?: return false
                val arr = childMap.optJSONArray(todayIso) ?: return false
                val hasCheckout = (0 until arr.length()).any { arr.optJSONObject(it)?.optString("kind") == "checkout" }
                if (hasCheckout || !filterOut(arr) { it.optString("kind") in setOf("checkin", "location", "sleep") }) return false
                if (arr.length() == 0) childMap.remove(todayIso)
                return true
            }

            val checkIn = extractTimeForToday(optStr(raw, "checkInTime"), todayIso)
            val checkOut = extractTimeForToday(optStr(raw, "checkOutTime"), todayIso)
            val exitWith = optStr(raw, "exitWith").takeIf { it.isNotEmpty() && it != "null" }
            val location = parseLocation(raw.opt("location"))
            val activity = parseSpareTimeActivity(raw.opt("spareTimeActivity"))
            val sleep = parseSleepSummary(raw.optJSONArray("sleepIntervals"), todayIso, nowHHMM, checkIn, checkOut)
            val isPickedUp = status == 8 || checkOut != null

            val existingChildMap = logObj.optJSONObject(childId)
            val arr = existingChildMap?.optJSONArray(todayIso) ?: JSONArray()
            val before = arr.toString()

            if (checkIn != null) upsertSingleton(arr, "checkin", checkIn, "Tjekket ind")
            if (location != null && !isPickedUp) appendLocationIfChanged(arr, nowHHMM, location)
            if (activity != null) appendActivityIfMissing(arr, nowHHMM, activity)
            if (sleep != null) upsertSingleton(arr, "sleep", sleep.first, "Lur ${sleep.second}")
            if (checkOut != null || isPickedUp) {
                upsertCheckout(arr, checkOut ?: nowHHMM, if (exitWith != null) "Hentet · $exitWith" else "Hentet")
            }
            if (sleep == null && arr.length() > 0) {
                val (inM, outM, nowM) = Triple(checkIn?.let(::parseClockMins), checkOut?.let(::parseClockMins), parseClockMins(nowHHMM))
                filterOut(arr) { it.optString("kind") == "sleep" && sleepEntryViolates(it, inM, outM, nowM) }
            }

            if (arr.toString() == before) return false
            val childMap = existingChildMap ?: JSONObject().also { logObj.put(childId, it) }
            if (arr.length() == 0) childMap.remove(todayIso) else childMap.put(todayIso, arr)
            return true
        }

        private fun extractTimeHHMM(raw: String): String? {
            val t = raw.trim()
            if (t.isEmpty() || t == "null") return null
            val hhmm = TIME_RE.find(t)?.groupValues?.get(1) ?: return null
            return if (hhmm == "00:00" || hhmm == "23:59" || parseClockMins(hhmm) == null) null else hhmm
        }

        private fun parseLocation(raw: Any?): String? = when (raw) {
            is JSONObject -> firstStr(raw, "name", "description").ifBlank { null }
            is String -> raw.trim().takeIf { it.isNotEmpty() && it != "null" }
            else -> null
        }

        private fun parseSpareTimeActivity(raw: Any?): String? = when (raw) {
            is JSONObject -> {
                val s = extractTimeHHMM(optStr(raw, "startTime"))
                val e = extractTimeHHMM(optStr(raw, "endTime"))
                val span = if (s != null && e != null) "$s-$e" else s ?: ""
                listOf(span, firstStr(raw, "comment", "name")).filter { it.isNotBlank() }.joinToString(" ").ifBlank { null }
            }
            is String -> raw.trim().takeIf { it.isNotEmpty() && it != "null" }
            else -> null
        }

        internal fun parseSleepSummary(
            arr: JSONArray?,
            todayIso: String? = null,
            nowHHMM: String? = null,
            checkInHHMM: String? = null,
            checkOutHHMM: String? = null
        ): Pair<String, String>? {
            if (arr == null || arr.length() == 0) return null
            val (inM, outM, nowM) = Triple(checkInHHMM?.let(::parseClockMins), checkOutHHMM?.let(::parseClockMins), nowHHMM?.let(::parseClockMins))
            val intervals = (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                if (todayIso != null && SLEEP_DATE_KEYS.any { k ->
                        val v = optStr(o, k)
                        v.isNotEmpty() && v != "null" && extractDateIsoCph(v)?.let { it != todayIso } == true
                    }) return@mapNotNull null
                val rawS = firstStr(o, "startTime", "start", "from")
                val s = (if (todayIso != null) extractTimeForToday(rawS, todayIso) else extractTimeHHMM(rawS)) ?: return@mapNotNull null
                val rawE = firstStr(o, "endTime", "end", "to")
                val e = if (todayIso != null) extractTimeForToday(rawE, todayIso) else extractTimeHHMM(rawE)
                val sM = parseClockMins(s) ?: return@mapNotNull null
                if (!isSleepSpanValid(sM, e?.let(::parseClockMins), inM, outM, nowM)) return@mapNotNull null
                s to e
            }
            return formatSleepSummaryWithDuration(intervals)
        }

    private fun upsertSingleton(arr: JSONArray, kind: String, time: String, label: String) {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("kind") == kind) {
                o.put("time", time)
                o.put("label", label)
                return
            }
        }
        arr.put(JSONObject().put("time", time).put("kind", kind).put("label", label))
    }

    private fun upsertCheckout(arr: JSONArray, time: String, label: String) {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("kind") == "checkout") {
                val cur = o.optString("label", "")
                if (cur.contains("·") && !label.contains("·")) return
                o.put("time", time)
                o.put("label", label)
                return
            }
        }
        arr.put(JSONObject().put("time", time).put("kind", "checkout").put("label", label))
    }

    private fun appendLocationIfChanged(arr: JSONArray, time: String, label: String) {
        var lastLoc: String? = null
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("kind") == "location") lastLoc = o.optString("label")
        }
        if (lastLoc != null && lastLoc.trim().equals(label.trim(), ignoreCase = true)) return
        arr.put(JSONObject().put("time", time).put("kind", "location").put("label", label))
    }

    private fun appendActivityIfMissing(arr: JSONArray, time: String, label: String) {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("kind") == "activity" && o.optString("label").equals(label, ignoreCase = true)) return
        }
        arr.put(JSONObject().put("time", time).put("kind", "activity").put("label", label))
    }

    private fun pruneOldDates(logObj: JSONObject, cutoffIso: String) {
        val childKeys = logObj.keys().asSequence().toList()
        for (cid in childKeys) {
            val dayMap = logObj.optJSONObject(cid) ?: continue
            val dateKeys = dayMap.keys().asSequence().toList()
            for (d in dateKeys) {
                if (d < cutoffIso) dayMap.remove(d)
            }
            if (dayMap.length() == 0) logObj.remove(cid)
        }
    }

        private const val WORK_NAME = "taskero_sfo_presence_poll"
        private const val SCHED_PREFS_NAME = "taskero_sfo_sched"
        private const val KEY_LAST_POLL_MS = "last_poll_ms"
        private val pollingNow = AtomicBoolean(false)

        private fun parseJsonObj(raw: String?): JSONObject? = try {
            raw?.let(::JSONObject)
        } catch (_: Exception) {
            null
        }

        fun pollNow(context: Context, minIntervalMs: Long = 0L): Boolean {
            val appCtx = context.applicationContext
            val nowCph = ZonedDateTime.now(CPH_ZONE)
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
                val nowHHMM = nowCph.format(HHMM_FMT)

                val logObj = parseJsonObj(store.readSfoLogJson()) ?: JSONObject()
                pruneOldDates(logObj, cutoffIso)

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

        fun formatDanishDurationMinutes(mins: Int): String {
            val safe = mins.coerceAtLeast(0)
            if (safe < 60) return "$safe min"
            return if (safe % 60 == 0) "${safe / 60} t" else "${safe / 60} t ${safe % 60} min"
        }

        private fun parseClockMins(raw: String): Int? {
            val m = Regex("""^\s*(\d{1,2})[:.](\d{2})\s*$""").matchEntire(raw) ?: return null
            val h = m.groupValues[1].toIntOrNull() ?: return null
            val min = m.groupValues[2].toIntOrNull() ?: return null
            return if (h in 0..23 && min in 0..59) h * 60 + min else null
        }

        fun computeTimeSpanMinutes(start: String, end: String): Int? {
            val diff = (parseClockMins(end) ?: return null) - (parseClockMins(start) ?: return null)
            return if (diff in 1..600) diff else null
        }

        fun formatSleepSummaryWithDuration(intervals: List<Pair<String?, String?>>): Pair<String, String>? {
            val parts = mutableListOf<String>()
            var firstStart: String? = null
            var totalMins = 0
            var completed = 0
            for ((rawS, rawE) in intervals) {
                val s = rawS?.trim()?.takeIf { it.isNotEmpty() } ?: continue
                val e = rawE?.trim()?.takeIf { it.isNotEmpty() }
                if (firstStart == null) firstStart = s
                val mins = e?.let { computeTimeSpanMinutes(s, it) }
                if (e != null && mins != null) {
                    parts.add("$s-$e (${formatDanishDurationMinutes(mins)})")
                    totalMins += mins
                    completed += 1
                } else {
                    parts.add(if (e != null) "$s-$e" else "fra $s")
                }
            }
            if (firstStart == null || parts.isEmpty()) return null
            val joined = parts.joinToString(", ")
            return firstStart to if (completed >= 2) "$joined · i alt ${formatDanishDurationMinutes(totalMins)}" else joined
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
