package dk.taskero.app

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.os.Build

/** Helper for MitID return-to-app foregrounding and one-time notification permission prompt. */
object MitIdReturnHelper {
    private const val AUTH_UI_PREFS = "taskero_secure_prefs"
    private const val KEY_ASKED_NOTIFY_PERM_V1 = "asked_notify_perm_v1"

    fun hasAskedNotifyPermission(context: Context): Boolean =
        context.getSharedPreferences(AUTH_UI_PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_ASKED_NOTIFY_PERM_V1, false)

    fun markAskedNotifyPermission(context: Context) {
        context.getSharedPreferences(AUTH_UI_PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_ASKED_NOTIFY_PERM_V1, true)
            .apply()
    }

    fun shouldPromptOAuthNotifications(
        context: Context,
        notifyBridge: NotificationAndWidgetBridge
    ): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !notifyBridge.hasNotificationPermission() &&
            !hasAskedNotifyPermission(context)

    fun bringTaskToFront(activity: Activity) {
        try {
            val am = activity.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            if (am != null && activity.taskId != -1) {
                am.moveTaskToFront(activity.taskId, ActivityManager.MOVE_TASK_WITH_HOME)
                return
            }
        } catch (_: Exception) {
        }
        try {
            val launch = Intent(activity, MainActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
            activity.startActivity(launch)
        } catch (_: Exception) {
        }
    }
}
