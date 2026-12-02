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
import java.time.Instant
import java.time.ZoneId

/**
 * Local twice-weekly beta/pioneer feedback reminder notification scheduler and
 * intent/bridge coordinator (zero Google push).
 */
object BetaFeedbackReminderNotifier {
    const val CHANNEL_ID = "taskero_beta_feedback"
    const val CHANNEL_NAME = "Beta-feedback påmindelser"
    const val NOTIFICATION_ID = 7201
    const val EXTRA_OPEN_BETA_FEEDBACK_PROMPT = "dk.taskero.app.EXTRA_OPEN_BETA_FEEDBACK_PROMPT"
    const val EVENT_OPEN_BETA_FEEDBACK_PROMPT = "open_beta_feedback_prompt"

    const val FIRST_INSTALL_GRACE_MS = 24L * 3600_000L
    const val CADENCE_MS = 84L * 3600_000L
    const val CALM_START_HOUR = 15
    const val CALM_END_HOUR_EXCL = 21

    const val NOTIFICATION_TITLE = "🧪 Ugens hurtige beta-tjek (1 tryk)"
    const val NOTIFICATION_BODY = "Tryk her for at sende et anonymiseret snapshot af ugens Aula-data."

    private val COPENHAGEN_ZONE: ZoneId = ZoneId.of("Europe/Copenhagen")

    fun shouldPostReminder(
        isBetaOrPioneer: Boolean,
        hasAulaSession: Boolean,
        notificationsPermitted: Boolean,
        firstSeenAtMs: Long,
        lastPromptedAtMs: Long,
        lastSubmittedAtMs: Long,
        nowMs: Long,
        copenhagenHour: Int
    ): Boolean {
        if (!isBetaOrPioneer || !hasAulaSession || !notificationsPermitted) return false
        if (firstSeenAtMs <= 0L || nowMs - firstSeenAtMs < FIRST_INSTALL_GRACE_MS) return false
        if (lastPromptedAtMs > 0L && nowMs - lastPromptedAtMs < CADENCE_MS) return false
        if (lastSubmittedAtMs > 0L && nowMs - lastSubmittedAtMs < CADENCE_MS) return false
        return copenhagenHour in CALM_START_HOUR until CALM_END_HOUR_EXCL
    }

    fun copenhagenHourFor(nowMs: Long): Int =
        Instant.ofEpochMilli(nowMs).atZone(COPENHAGEN_ZONE).hour

    private fun hasNotificationsPermitted(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val ch = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Ugentlige påmindelser om 1-tryks beta-feedback i Taskero"
        }
        nm.createNotificationChannel(ch)
    }

    fun maybeNotifyInBackground(
        context: Context,
        services: TaskeroNativeServices,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        val store = services.store
        val isBetaOrPioneer = store.isBetaOrPioneerAccount()
        val hasAulaSession = store.isConnected()
        if (!isBetaOrPioneer || !hasAulaSession) return false

        val firstSeenAtMs = store.ensureBetaFeedbackFirstSeen(nowMs)
        val ok = shouldPostReminder(
            isBetaOrPioneer = isBetaOrPioneer,
            hasAulaSession = hasAulaSession,
            notificationsPermitted = hasNotificationsPermitted(context),
            firstSeenAtMs = firstSeenAtMs,
            lastPromptedAtMs = store.getBetaFeedbackLastPromptedAtMs(),
            lastSubmittedAtMs = store.getBetaFeedbackLastSubmittedAtMs(),
            nowMs = nowMs,
            copenhagenHour = copenhagenHourFor(nowMs)
        )
        if (!ok) return false

        ensureChannel(context)
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_OPEN_BETA_FEEDBACK_PROMPT, true)
        }
        val openPending = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(NOTIFICATION_TITLE)
            .setContentText(NOTIFICATION_BODY)
            .setStyle(NotificationCompat.BigTextStyle().bigText(NOTIFICATION_BODY))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()

        val posted = runCatching {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notif)
            true
        }.getOrDefault(false)
        if (posted) store.setBetaFeedbackLastPromptedAtMs(nowMs)
        return posted
    }

    fun handleMainActivityIntent(intent: Intent?, services: TaskeroNativeServices): Boolean {
        if (intent == null || !intent.getBooleanExtra(EXTRA_OPEN_BETA_FEEDBACK_PROMPT, false)) {
            return false
        }
        intent.removeExtra(EXTRA_OPEN_BETA_FEEDBACK_PROMPT)
        services.store.setPendingBetaFeedbackPrompt(true)
        runCatching { NotificationManagerCompat.from(services.appContext).cancel(NOTIFICATION_ID) }
        if (services.uiHost != null) {
            services.emitUiEvent(JSONObject().put("type", EVENT_OPEN_BETA_FEEDBACK_PROMPT))
        }
        return true
    }

    fun recordSubmitted(
        context: Context,
        services: TaskeroNativeServices,
        nowMs: Long = System.currentTimeMillis()
    ) {
        services.store.recordBetaFeedbackSubmitted(nowMs)
        runCatching { NotificationManagerCompat.from(context.applicationContext).cancel(NOTIFICATION_ID) }
    }
}
