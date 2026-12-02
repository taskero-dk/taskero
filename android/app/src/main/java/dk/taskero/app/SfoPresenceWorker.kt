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
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

class SfoPresenceWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    override fun doWork(): Result {
        val nowCph = ZonedDateTime.now(ZoneId.of("Europe/Copenhagen"))
        if (nowCph.dayOfWeek == DayOfWeek.SATURDAY || nowCph.dayOfWeek == DayOfWeek.SUNDAY) {
            return Result.success()
        }
        val mins = nowCph.hour * 60 + nowCph.minute
        if (mins !in (7 * 60)..(17 * 60 + 45)) {
            return Result.success()
        }

        val services = TaskeroNativeServices.get(applicationContext)
        val store = services.store
        if (!store.isBackgroundSyncEnabled() || !store.isConnected() || !store.hasValidTaskeroEntitlement()) {
            return Result.success()
        }

        val stateRaw = store.readAppStateJson() ?: return Result.success()
        val stateJson = try {
            JSONObject(stateRaw)
        } catch (_: Exception) {
            return Result.success()
        }
        val children = stateJson.optJSONArray("children") ?: return Result.success()
        if (children.length() == 0) return Result.success()
        val apiVer = stateJson.optJSONObject("session")?.optInt("lastApiVersion", 25)?.coerceAtLeast(22) ?: 25

        val todayIso = nowCph.toLocalDate().format(DateTimeFormatter.ISO_LOCAL_DATE)
        val cutoffIso = nowCph.toLocalDate().minusDays(16).format(DateTimeFormatter.ISO_LOCAL_DATE)
        val nowHHMM = nowCph.format(DateTimeFormatter.ofPattern("HH:mm"))

        val logObj = try {
            store.readSfoLogJson()?.let { JSONObject(it) } ?: JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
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
            val item = try {
                JSONObject(res.bodyText).optJSONArray("data")?.optJSONObject(0)
            } catch (_: Exception) {
                null
            } ?: continue
            if (mergeChildDailyOverview(logObj, childId, todayIso, nowHHMM, item)) {
                changed = true
            }
        }

        if (changed) {
            store.writeSfoLogJson(logObj.toString())
            val doneIntent = Intent(NotificationAndWidgetBridge.INTERNAL_BG_SYNC_DONE)
                .setPackage(applicationContext.packageName)
            applicationContext.sendBroadcast(doneIntent)
        }
        return Result.success()
    }

    private fun mergeChildDailyOverview(
        logObj: JSONObject,
        childId: String,
        todayIso: String,
        nowHHMM: String,
        raw: JSONObject
    ): Boolean {
        val status = raw.optInt("status", -1)
        val checkIn = extractTimeHHMM(raw.optString("checkInTime", ""))
        val checkOut = extractTimeHHMM(raw.optString("checkOutTime", ""))
        val exitWith = raw.optString("exitWith", "").trim().takeIf { it.isNotEmpty() && it != "null" }
        val location = parseLocation(raw.opt("location"))
        val activity = parseSpareTimeActivity(raw.opt("spareTimeActivity"))
        val sleep = parseSleepSummary(raw.optJSONArray("sleepIntervals"))
        val isPickedUp = status == 8 || checkOut != null
        if (status == 0 && checkIn == null && checkOut == null && location == null && sleep == null && activity == null) {
            return false
        }

        val childMap = logObj.optJSONObject(childId) ?: JSONObject().also { logObj.put(childId, it) }
        val arr = childMap.optJSONArray(todayIso) ?: JSONArray().also { childMap.put(todayIso, it) }
        val before = arr.toString()

        if (checkIn != null) upsertSingleton(arr, "checkin", checkIn, "Tjekket ind")
        if (location != null && !isPickedUp && status !in listOf(0, 1, 2)) appendLocationIfChanged(arr, nowHHMM, location)
        if (activity != null) appendActivityIfMissing(arr, nowHHMM, activity)
        if (sleep != null) upsertSingleton(arr, "sleep", sleep.first, "Lur ${sleep.second}")
        if (checkOut != null || isPickedUp) {
            val lbl = if (exitWith != null) "Hentet · $exitWith" else "Hentet"
            upsertCheckout(arr, checkOut ?: nowHHMM, lbl)
        }

        return arr.toString() != before
    }

    private fun extractTimeHHMM(raw: String): String? {
        if (raw.isBlank() || raw == "null") return null
        val match = Regex("""(\d{2}:\d{2})""").find(raw) ?: return null
        return match.groupValues[1]
    }

    private fun parseLocation(raw: Any?): String? = when (raw) {
        is JSONObject -> raw.optString("name", "").trim().ifBlank { raw.optString("description", "").trim() }.ifBlank { null }
        is String -> raw.trim().takeIf { it.isNotEmpty() && it != "null" }
        else -> null
    }

    private fun parseSpareTimeActivity(raw: Any?): String? = when (raw) {
        is JSONObject -> {
            val s = extractTimeHHMM(raw.optString("startTime", ""))
            val e = extractTimeHHMM(raw.optString("endTime", ""))
            val span = if (s != null && e != null) "$s-$e" else s ?: ""
            val txt = raw.optString("comment", "").trim().ifBlank { raw.optString("name", "").trim() }
            listOf(span, txt).filter { it.isNotBlank() }.joinToString(" ").ifBlank { null }
        }
        is String -> raw.trim().takeIf { it.isNotEmpty() && it != "null" }
        else -> null
    }

    private fun parseSleepSummary(arr: JSONArray?): Pair<String, String>? {
        if (arr == null || arr.length() == 0) return null
        val intervals = (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val s = extractTimeHHMM(o.optString("startTime", o.optString("start", o.optString("from", "")))) ?: return@mapNotNull null
            s to extractTimeHHMM(o.optString("endTime", o.optString("end", o.optString("to", ""))))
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

    companion object {
        private const val WORK_NAME = "taskero_sfo_presence_poll"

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
            val wm = WorkManager.getInstance(context.applicationContext)
            if (!enabled) {
                wm.cancelUniqueWork(WORK_NAME)
                return
            }
            val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
            val req = PeriodicWorkRequestBuilder<SfoPresenceWorker>(15, TimeUnit.MINUTES).setConstraints(constraints).build()
            wm.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req)
        }
    }
}
