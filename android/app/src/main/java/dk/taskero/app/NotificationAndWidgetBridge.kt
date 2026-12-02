package dk.taskero.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class NotificationAndWidgetBridge(
    private val context: Context,
    private val store: AulaSessionStore
) {
    companion object {
        const val CHANNEL_ID = "taskero_prep"
        const val CHANNEL_MITID_RETURN = "taskero_mitid_return"
        const val REAUTH_NOTIF_ID = 9043
        const val MITID_RETURN_NOTIF_ID = 9044
        const val OTA_UPDATE_NOTIF_ID = 9045
        const val ACTION_PACK_DONE = "dk.taskero.app.ACTION_PACK_DONE"
        const val INTERNAL_PACK_ACK = "dk.taskero.app.INTERNAL_PACK_ACK"
        const val INTERNAL_BG_SYNC_DONE = "dk.taskero.app.INTERNAL_BG_SYNC_DONE"
        const val EXTRA_ACTION_ID = "action_id"
        const val EXTRA_NOTIF_ID = "notif_id"
        const val EXTRA_OPEN_OTA_UPDATE = "open_ota_update"
    }

    fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Forbered i morgen & Aula",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Konkrete huske-beskeder til skoletasken med Pakket-knap"
            }
            nm.createNotificationChannel(ch)
            val returnCh = NotificationChannel(
                CHANNEL_MITID_RETURN,
                "MitID-login",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Giver besked når MitID-godkendelsen er klar til at vende tilbage til Taskero"
                lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
            }
            nm.createNotificationChannel(returnCh)
        }
    }

    fun postMitIdApprovedReturnNotification() {
        if (!hasNotificationPermission()) return
        ensureChannel()
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPending = PendingIntent.getActivity(
            context,
            MITID_RETURN_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val body = "Tryk her for at vende tilbage til Taskero og hente dine Aula-data."
        val notif = NotificationCompat.Builder(context, CHANNEL_MITID_RETURN)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("✓ MitID godkendt — Tryk her for at åbne Taskero")
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setContentIntent(openPending)
            .build()
        NotificationManagerCompat.from(context).notify(MITID_RETURN_NOTIF_ID, notif)
    }

    fun dismissMitIdApprovedReturnNotification() {
        NotificationManagerCompat.from(context).cancel(MITID_RETURN_NOTIF_ID)
    }

    fun postSessionExpiredNotification() {
        if (!hasNotificationPermission()) return
        ensureChannel()
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            context,
            REAUTH_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val body = "Tryk for at logge ind med MitID igen, så Taskero kan synkronisere i baggrunden."
        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("🔑 Aula-session udløbet")
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        NotificationManagerCompat.from(context).notify(REAUTH_NOTIF_ID, notif)
    }

    fun dismissSessionExpiredNotification() {
        NotificationManagerCompat.from(context).cancel(REAUTH_NOTIF_ID)
    }

    fun postOtaUpdateNotification(versionName: String, versionCode: Int): Boolean {
        if (!hasNotificationPermission()) return false
        ensureChannel()
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            putExtra(EXTRA_OPEN_OTA_UPDATE, true)
        }
        val openPending = PendingIntent.getActivity(
            context,
            OTA_UPDATE_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = OtaBackgroundNotifier.formatOtaNotificationTitle(versionName, versionCode)
        val body = OtaBackgroundNotifier.formatOtaNotificationBody()
        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        return runCatching {
            NotificationManagerCompat.from(context).notify(OTA_UPDATE_NOTIF_ID, notif)
            true
        }.getOrDefault(false)
    }

    fun dismissOtaUpdateNotification() {
        NotificationManagerCompat.from(context).cancel(OTA_UPDATE_NOTIF_ID)
    }

    fun postPackNotification(args: JSONObject): JSONObject {
        if (!hasNotificationPermission()) {
            return JSONObject().put("ok", false).put("error", "Manglende notifikationstilladelse")
        }
        ensureChannel()
        val idKey = args.optString("id", "taskero-1")
        val title = args.optString("title", "Taskero")
        val body = args.optString("body", "Husk i tasken til i morgen")
        val actionId = if (args.isNull("actionId")) idKey else args.optString("actionId", idKey)
        val notifId = (idKey.hashCode() and 0x7FFFFFFF).coerceAtLeast(100)

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            context,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val packIntent = Intent(context, PackActionReceiver::class.java).apply {
            action = ACTION_PACK_DONE
            putExtra(EXTRA_ACTION_ID, actionId)
            putExtra(EXTRA_NOTIF_ID, notifId)
        }
        val packPending = PendingIntent.getBroadcast(
            context,
            notifId + 1,
            packIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .addAction(0, "Pakket ✓", packPending)
            .build()

        NotificationManagerCompat.from(context).notify(notifId, notif)
        return JSONObject().put("ok", true)
    }

    fun updateHomeWidget(args: JSONObject) {
        store.saveWidgetState(args.toString())
        TaskeroWidgetProvider.refreshAllWidgets(context)
    }
}
