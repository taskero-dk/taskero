package dk.taskero.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

class TaskeroWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateOne(context, appWidgetManager, appWidgetId)
        }
    }

    companion object {
        fun refreshAllWidgets(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, TaskeroWidgetProvider::class.java))
            for (id in ids) {
                updateOne(context, mgr, id)
            }
        }

        private fun updateOne(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int
        ) {
            val store = AulaSessionStore(context)
            val raw = store.getWidgetStateJson()
            var headline = "Taskero · Forbered i morgen"
            var presence = "Åbn appen for Aula-synk"
            var countText = "0"
            var itemsText = "• Ingen åbne pakkepunkter"

            if (!raw.isNullOrBlank()) {
                try {
                    val obj = JSONObject(raw)
                    headline = obj.optString("headline", headline)
                    presence = obj.optString("presenceLine", presence)
                    countText = obj.optInt("pendingCount", 0).toString()
                    val items = obj.optJSONArray("items") ?: JSONArray()
                    val lines = mutableListOf<String>()
                    for (i in 0 until items.length()) {
                        val item = items.optJSONObject(i) ?: continue
                        val mark = if (item.optBoolean("done", false)) "✓" else "•"
                        lines.add("$mark ${item.optString("label", "")}")
                    }
                    if (lines.isNotEmpty()) itemsText = lines.joinToString("\n")
                } catch (_: Exception) {
                }
            }

            val views = RemoteViews(context.packageName, R.layout.widget_taskero)
            views.setTextViewText(R.id.widget_headline, headline)
            views.setTextViewText(R.id.widget_presence, presence)
            views.setTextViewText(R.id.widget_badge, countText)
            views.setTextViewText(R.id.widget_items, itemsText)

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pending = PendingIntent.getActivity(
                context,
                appWidgetId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, pending)
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
