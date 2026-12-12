package dk.taskero.app

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

object SfoTimelineMerger {
    val CPH_ZONE: ZoneId = ZoneId.of("Europe/Copenhagen")
    val HHMM_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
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

    fun extractDateIsoCph(raw: String): String? {
        val t = raw.trim()
        if (t.isEmpty() || t == "null") return null
        return parseIsoCph(t)?.toLocalDate()?.format(DateTimeFormatter.ISO_LOCAL_DATE) ?: DATE_RE.find(t)?.groupValues?.get(1)
    }

    fun extractTimeForToday(raw: String, todayIso: String): String? {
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

    private fun isFutureClock(hhmm: String?, nowHHMM: String, toleranceMin: Int = 10): Boolean {
        val tM = hhmm?.let(::parseClockMins) ?: return false
        val nowM = parseClockMins(nowHHMM) ?: return false
        return tM > nowM + toleranceMin
    }

    private fun purgeFutureEntries(arr: JSONArray, nowHHMM: String): Boolean {
        val nowM = parseClockMins(nowHHMM) ?: return false
        return filterOut(arr) { o ->
            val kind = o.optString("kind")
            if (kind !in setOf("checkin", "checkout", "sleep")) false
            else (parseClockMins(o.optString("time")) ?: -1) > nowM + 10
        }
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

    fun mergeChildDailyOverview(
        logObj: JSONObject,
        childId: String,
        todayIso: String,
        nowHHMM: String,
        raw: JSONObject
    ): Boolean {
        val rawDate = extractDateIsoCph(optStr(raw, "date"))
        val rawByDate = extractDateIsoCph(optStr(raw, "byDate"))
        val rawDay = extractDateIsoCph(optStr(raw, "day"))
        val staleDate = (rawDate != null && rawDate != todayIso) ||
            (rawByDate != null && rawByDate != todayIso) ||
            (rawDay != null && rawDay != todayIso)

        val status = raw.optInt("status", -1)
        val statusStr = optStr(raw, "status")
        val isSickFlag = raw.optBoolean("isSick", false) || raw.optBoolean("sick", false) ||
            statusStr.equals("syg", ignoreCase = true) || statusStr.equals("sygemeldt", ignoreCase = true)

        val rawCheckInStr = optStr(raw, "checkInTime")
        val rawCheckOutStr = optStr(raw, "checkOutTime")
        val checkInWrongDate = extractDateIsoCph(rawCheckInStr)?.let { it != todayIso } == true
        val checkOutWrongDate = extractDateIsoCph(rawCheckOutStr)?.let { it != todayIso } == true
        val rawCheckIn = extractTimeForToday(rawCheckInStr, todayIso)
        val rawCheckOut = extractTimeForToday(rawCheckOutStr, todayIso)
        val checkInFuture = isFutureClock(rawCheckIn, nowHHMM)
        val checkOutFuture = isFutureClock(rawCheckOut, nowHHMM)
        val staleWholeRecord = staleDate || checkInWrongDate || checkInFuture ||
            (status == 8 && (checkOutWrongDate || checkOutFuture))

        if (status in listOf(1, 2, 9) || isSickFlag) {
            val childMap = logObj.optJSONObject(childId) ?: return false
            val arr = childMap.optJSONArray(todayIso) ?: return false
            val before = arr.toString()
            val hasCheckout = (0 until arr.length()).any { arr.optJSONObject(it)?.optString("kind") == "checkout" }
            if (!hasCheckout) {
                filterOut(arr) { it.optString("kind") in setOf("checkin", "location", "sleep") }
            }
            purgeFutureEntries(arr, nowHHMM)
            if (arr.toString() == before) return false
            if (arr.length() == 0) childMap.remove(todayIso)
            return true
        }

        if (staleWholeRecord || status == 0) {
            val childMap = logObj.optJSONObject(childId) ?: return false
            val arr = childMap.optJSONArray(todayIso) ?: return false
            if (!purgeFutureEntries(arr, nowHHMM)) return false
            if (arr.length() == 0) childMap.remove(todayIso)
            return true
        }

        val checkIn = rawCheckIn
        val checkOut = if (checkOutFuture) null else rawCheckOut
        val exitWith = optStr(raw, "exitWith").takeIf { it.isNotEmpty() && it != "null" }
        val location = parseLocation(raw.opt("location"))
        val activity = parseSpareTimeActivity(raw.opt("spareTimeActivity"))
        val sleep = parseSleepSummary(raw.optJSONArray("sleepIntervals"), todayIso, nowHHMM, checkIn, checkOut)
        val isPickedUp = status == 8 || checkOut != null

        val existingChildMap = logObj.optJSONObject(childId)
        val arr = existingChildMap?.optJSONArray(todayIso) ?: JSONArray()
        val before = arr.toString()

        if (checkIn != null) upsertSingleton(arr, "checkin", checkIn, "Tjekket ind")
        if (!isPickedUp) {
            filterOut(arr) { it.optString("kind") == "checkout" }
        }
        if (location != null && !isPickedUp) appendLocationIfChanged(arr, nowHHMM, location)
        if (activity != null) appendActivityIfMissing(arr, nowHHMM, activity)
        if (sleep != null) upsertSingleton(arr, "sleep", sleep.first, "Lur ${sleep.second}")
        if (checkOut != null || isPickedUp) {
            upsertCheckout(arr, checkOut ?: nowHHMM, if (exitWith != null) "Hentet · $exitWith" else "Hentet")
        }
        purgeFutureEntries(arr, nowHHMM)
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

    fun parseSleepSummary(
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
            if (o.optString("kind") == kind) { o.put("time", time); o.put("label", label); return }
        }
        arr.put(JSONObject().put("time", time).put("kind", kind).put("label", label))
    }

    private fun upsertCheckout(arr: JSONArray, time: String, label: String) {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            if (o.optString("kind") == "checkout") {
                val cur = o.optString("label", "")
                if (cur.contains("·") && !label.contains("·")) return
                o.put("time", time); o.put("label", label); return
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

    fun pruneOldDates(logObj: JSONObject, cutoffIso: String) {
        val childKeys = logObj.keys().asSequence().toList()
        for (cid in childKeys) {
            val dayMap = logObj.optJSONObject(cid) ?: continue
            val dateKeys = dayMap.keys().asSequence().toList()
            for (d in dateKeys) { if (d < cutoffIso) dayMap.remove(d) }
            if (dayMap.length() == 0) logObj.remove(cid)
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
}
