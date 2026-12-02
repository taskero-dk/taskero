package dk.taskero.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/**
 * Short-lived foreground service that keeps Android 15 background DNS/sockets active
 * while the user switches briefly to the external MitID app to approve login.
 */
class MitIdKeepAliveService : Service() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val autoStopRunnable = Runnable {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        promoteToForeground()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        promoteToForeground()
        mainHandler.removeCallbacks(autoStopRunnable)
        mainHandler.postDelayed(autoStopRunnable, MAX_KEEPALIVE_MS)
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) {
        mainHandler.removeCallbacks(autoStopRunnable)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(autoStopRunnable)
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun promoteToForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            "MitID-godkendelse",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Holder Aula-forbindelsen aktiv mens du godkender i MitID-appen"
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)

        val notification = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Taskero afventer MitID-godkendelse")
            .setContentText("Holder Aula-loginforbindelsen aktiv i baggrunden")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    companion object {
        private const val CHANNEL_ID = "taskero_mitid_keepalive"
        private const val NOTIFICATION_ID = 4109
        private const val MAX_KEEPALIVE_MS = 125_000L

        fun start(context: Context) {
            try {
                val intent = Intent(context, MitIdKeepAliveService::class.java)
                context.startForegroundService(intent)
            } catch (_: Exception) {
                // Ignore if OS blocks foreground service launch outside interactive transition
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, MitIdKeepAliveService::class.java))
            } catch (_: Exception) {
            }
        }
    }
}
