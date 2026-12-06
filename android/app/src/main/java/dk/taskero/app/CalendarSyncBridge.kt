package dk.taskero.app

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.provider.CalendarContract
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

class CalendarSyncBridge(private val context: Context) {

    companion object {
        private const val SHARED_NAME = "Skole & Børn"
        private const val LOCAL_ACCOUNT = "Taskero"
        private val TASKERO_TAG_REGEX = Regex("""\[taskero:([^\]]+)\]""")

        fun buildDescriptionWithTag(description: String, externalId: String): String {
            val clean = description.trim()
            val cleanExt = externalId.trim()
            if (cleanExt.isEmpty()) return clean
            val tag = "[taskero:$cleanExt]"
            if (clean.contains(tag)) return clean
            return if (clean.isEmpty()) tag else "$clean\n\n$tag"
        }

        fun extractExternalId(customAppUri: String?, description: String?): String? {
            val cleanCustom = customAppUri?.trim().orEmpty()
            if (cleanCustom.startsWith("taskero:")) return cleanCustom
            val desc = description ?: return null
            val match = TASKERO_TAG_REGEX.find(desc) ?: return null
            val inner = match.groupValues.getOrNull(1)?.trim().orEmpty()
            if (inner.isEmpty()) return null
            return if (inner.startsWith("taskero:")) inner else "taskero:$inner"
        }
    }

    fun hasCalendarPermission(): Boolean {
        val r = ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALENDAR)
        val w = ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_CALENDAR)
        return r == PackageManager.PERMISSION_GRANTED && w == PackageManager.PERMISSION_GRANTED
    }

    fun listWritableCalendars(): JSONArray {
        val out = JSONArray()
        if (!hasCalendarPermission()) return out

        val proj = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE
        )
        val sel = "${CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL} >= ?"
        val args = arrayOf(CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR.toString())

        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI,
            proj,
            sel,
            args,
            "${CalendarContract.Calendars._ID} ASC"
        )?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0).toString()
                val name = c.getString(1) ?: "Kalender"
                val acc = c.getString(2) ?: "Lokal"
                val accType = c.getString(3) ?: ""
                out.put(
                    JSONObject().apply {
                        put("id", id)
                        put("name", name)
                        put("accountName", acc)
                        put("isTaskeroShared", acc == LOCAL_ACCOUNT && accType == CalendarContract.ACCOUNT_TYPE_LOCAL)
                    }
                )
            }
        }
        return out
    }

    fun ensureTaskeroSharedCalendar(): JSONObject {
        if (!hasCalendarPermission()) {
            return JSONObject().put("ok", false).put("error", "Manglende kalendertilladelse")
        }
        val existingId = findTaskeroCalendarId()
        if (existingId != null) {
            return JSONObject().put("ok", true).put("calendarId", existingId.toString())
        }

        val syncUri = CalendarContract.Calendars.CONTENT_URI.buildUpon()
            .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
            .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, LOCAL_ACCOUNT)
            .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            .build()

        val values = ContentValues().apply {
            put(CalendarContract.Calendars.ACCOUNT_NAME, LOCAL_ACCOUNT)
            put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            put(CalendarContract.Calendars.NAME, SHARED_NAME)
            put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, SHARED_NAME)
            put(CalendarContract.Calendars.CALENDAR_COLOR, Color.parseColor("#2563EB"))
            put(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL, CalendarContract.Calendars.CAL_ACCESS_OWNER)
            put(CalendarContract.Calendars.OWNER_ACCOUNT, LOCAL_ACCOUNT)
            put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, "Europe/Copenhagen")
            put(CalendarContract.Calendars.VISIBLE, 1)
            put(CalendarContract.Calendars.SYNC_EVENTS, 1)
        }
        val inserted = context.contentResolver.insert(syncUri, values)
        val calId = inserted?.let { ContentUris.parseId(it) }
            ?: return JSONObject().put("ok", false).put("error", "Kunne ikke oprette lokal kalender")
        return JSONObject().put("ok", true).put("calendarId", calId.toString())
    }

    private fun findTaskeroCalendarId(): Long? {
        val proj = arrayOf(CalendarContract.Calendars._ID)
        val sel = "${CalendarContract.Calendars.ACCOUNT_NAME}=? AND ${CalendarContract.Calendars.ACCOUNT_TYPE}=?"
        val args = arrayOf(LOCAL_ACCOUNT, CalendarContract.ACCOUNT_TYPE_LOCAL)
        context.contentResolver.query(CalendarContract.Calendars.CONTENT_URI, proj, sel, args, null)?.use { c ->
            if (c.moveToFirst()) return c.getLong(0)
        }
        return null
    }

    fun syncActionsToCalendar(args: JSONObject): JSONObject {
        if (!hasCalendarPermission()) {
            return JSONObject().put("ok", false).put("error", "Giv kalendertilladelse først")
        }
        val calendarId = args.optString("calendarId", "").toLongOrNull()
            ?: return JSONObject().put("ok", false).put("error", "Ugyldigt kalender-ID")
        val events = args.optJSONArray("events") ?: JSONArray()

        val existingByExtId = loadExistingEventIds(calendarId)
        var upserted = 0
        var updated = 0

        for (i in 0 until events.length()) {
            val ev = events.optJSONObject(i) ?: continue
            val extId = ev.optString("externalId", "")
            val title = ev.optString("title", "Taskero")
            val desc = ev.optString("description", "")
            val location = if (ev.isNull("location")) null else ev.optString("location", "")
            val startIso = ev.optString("startIso", "")
            val endIso = if (ev.isNull("endIso")) null else ev.optString("endIso", "")
            val allDay = ev.optBoolean("allDay", true)
            val leadDays = ev.optInt("reminderDaysBefore", 1).coerceIn(0, 14)

            val (startMs, endMs, tz) = computeTimes(startIso, endIso, allDay) ?: continue
            val cv = ContentValues().apply {
                put(CalendarContract.Events.CALENDAR_ID, calendarId)
                put(CalendarContract.Events.TITLE, title)
                put(CalendarContract.Events.DESCRIPTION, buildDescriptionWithTag(desc, extId))
                if (!location.isNullOrBlank()) {
                    put(CalendarContract.Events.EVENT_LOCATION, location)
                } else {
                    putNull(CalendarContract.Events.EVENT_LOCATION)
                }
                put(CalendarContract.Events.DTSTART, startMs)
                put(CalendarContract.Events.DTEND, endMs)
                put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
                put(CalendarContract.Events.EVENT_TIMEZONE, tz)
                put(CalendarContract.Events.CUSTOM_APP_URI, extId)
            }

            val existingId = existingByExtId[extId]
            if (existingId != null) {
                val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, existingId)
                context.contentResolver.update(uri, cv, null, null)
                updated += 1
            } else {
                val insertedUri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, cv)
                val newEventId = insertedUri?.let { ContentUris.parseId(it) }
                if (newEventId != null && leadDays > 0) {
                    insertReminder(newEventId, leadDays, allDay)
                }
            }
            upserted += 1
        }

        return JSONObject().apply {
            put("ok", true)
            put("upserted", upserted)
            put("updated", updated)
        }
    }

    private fun loadExistingEventIds(calendarId: Long): Map<String, Long> {
        val map = mutableMapOf<String, Long>()
        val proj = arrayOf(
            CalendarContract.Events._ID,
            CalendarContract.Events.CUSTOM_APP_URI,
            CalendarContract.Events.DESCRIPTION
        )
        val sel = "${CalendarContract.Events.CALENDAR_ID}=? AND (" +
            "${CalendarContract.Events.CUSTOM_APP_URI} LIKE ? OR ${CalendarContract.Events.DESCRIPTION} LIKE ?)"
        val args = arrayOf(calendarId.toString(), "taskero:%", "%[taskero:%")
        context.contentResolver.query(CalendarContract.Events.CONTENT_URI, proj, sel, args, null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getLong(0)
                val ext = extractExternalId(c.getString(1), c.getString(2))
                if (!ext.isNullOrBlank()) map[ext] = id
            }
        }
        return map
    }

    private fun insertReminder(eventId: Long, leadDays: Int, allDay: Boolean) {
        val minutes = if (allDay) {
            ((leadDays * 24 * 60) - (18 * 60)).coerceAtLeast(30)
        } else {
            60
        }
        val rv = ContentValues().apply {
            put(CalendarContract.Reminders.EVENT_ID, eventId)
            put(CalendarContract.Reminders.MINUTES, minutes)
            put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
        }
        context.contentResolver.insert(CalendarContract.Reminders.CONTENT_URI, rv)
    }

    private fun computeTimes(
        startIso: String,
        endIso: String?,
        allDay: Boolean
    ): Triple<Long, Long, String>? {
        return try {
            if (allDay) {
                val d = LocalDate.parse(startIso.take(10))
                val startMs = d.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
                val endMs = d.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
                Triple(startMs, endMs, "UTC")
            } else {
                val sMs = Instant.parse(normalizeIsoOffset(startIso)).toEpochMilli()
                val eMs = if (!endIso.isNullOrBlank()) {
                    Instant.parse(normalizeIsoOffset(endIso)).toEpochMilli()
                } else {
                    sMs + 900_000L
                }
                Triple(sMs, eMs.coerceAtLeast(sMs + 300_000L), "Europe/Copenhagen")
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun normalizeIsoOffset(iso: String): String {
        val clean = iso.trim()
        return if (clean.endsWith("Z") || Regex("[+-]\\d{2}:\\d{2}$").containsMatchIn(clean)) {
            clean
        } else {
            "${clean}Z"
        }
    }
}
