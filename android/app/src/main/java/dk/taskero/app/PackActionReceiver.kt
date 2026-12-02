package dk.taskero.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

class PackActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != NotificationAndWidgetBridge.ACTION_PACK_DONE) return
        val actionId = intent.getStringExtra(NotificationAndWidgetBridge.EXTRA_ACTION_ID) ?: ""
        val notifId = intent.getIntExtra(NotificationAndWidgetBridge.EXTRA_NOTIF_ID, -1)
        if (notifId > 0) {
            NotificationManagerCompat.from(context).cancel(notifId)
        }
        if (actionId.isNotBlank()) {
            val store = AulaSessionStore(context)
            store.recordNativeCheckedId(actionId)
            markItemDoneInWidget(store, actionId)
            TaskeroWidgetProvider.refreshAllWidgets(context)

            val uiBroadcast = Intent(NotificationAndWidgetBridge.INTERNAL_PACK_ACK).apply {
                setPackage(context.packageName)
                putExtra(NotificationAndWidgetBridge.EXTRA_ACTION_ID, actionId)
            }
            context.sendBroadcast(uiBroadcast)
        }
    }

    private fun markItemDoneInWidget(store: AulaSessionStore, actionId: String) {
        val raw = store.getWidgetStateJson() ?: return
        try {
            val obj = JSONObject(raw)
            val items = obj.optJSONArray("items") ?: JSONArray()
            var remaining = 0
            for (i in 0 until items.length()) {
                val it = items.optJSONObject(i) ?: continue
                if (it.optString("id") == actionId) it.put("done", true)
                if (!it.optBoolean("done", false)) remaining += 1
            }
            obj.put("pendingCount", remaining)
            store.saveWidgetState(obj.toString())
        } catch (_: Exception) {
        }
    }
}
