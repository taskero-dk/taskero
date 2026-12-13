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
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit

class AulaSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    override fun doWork(): Result {
        val services = TaskeroNativeServices.get(applicationContext)
        val store = services.store
        if (!store.isBackgroundSyncEnabled()) return Result.success()

        val acctToken = store.getTaskeroAccountToken()?.takeIf { it.isNotBlank() }
        val http = services.httpBridge
        val nowMs = System.currentTimeMillis()
        if (acctToken != null) {
            if (nowMs - store.getTaskeroEntitlementCheckedMs() > 6L * 3600_000L) {
                val entRes = http.performTextRequest(
                    rawUrl = "https://taskero.dk/api/auth/entitlement",
                    method = "GET",
                    customHeaders = mapOf("Authorization" to "Bearer $acctToken"),
                    body = null,
                    attachAulaToken = false,
                    allowRetry = false
                )
                if (entRes.status == 200) {
                    try {
                        val ent = JSONObject(entRes.bodyText).optJSONObject("entitlement")
                        if (ent != null) {
                            val expIso = ent.optString("expiresAt", "")
                            val parsedExpMs = try {
                                if (expIso.isNotBlank()) Instant.parse(expIso).toEpochMilli() else 0L
                            } catch (_: Exception) {
                                0L
                            }
                            store.saveTaskeroAccount(
                                JSONObject().apply {
                                    put("token", acctToken)
                                    put("email", ent.optString("email", ""))
                                    put("plan", ent.optString("plan", "free"))
                                    put("planLabel", ent.optString("planLabel", "Gratis"))
                                    put("expiresAt", expIso)
                                    put("expiresAtMs", parsedExpMs)
                                    put("quotedProRataDkk", 0)
                                    put("active", true)
                                    put("checkedAtMs", nowMs)
                                    put("isBetaFounder", ent.optBoolean("isBetaFounder", false))
                                    put("isLifetime", true)
                                }
                            )
                        }
                    } catch (_: Exception) {
                    }
                } else if (entRes.status == 401) {
                    store.clearTaskeroAccount()
                }
            }
            if (!store.getTaskeroAccountToken().isNullOrBlank()) {
                runCatching { OtaBackgroundNotifier.maybeCheckInBackground(services) }
            }
        }

        if (!store.isConnected()) return Result.success()
        runCatching { BetaFeedbackReminderNotifier.maybeNotifyInBackground(applicationContext, services) }
        if (services.foregroundSyncActive.get()) return Result.success()

        val acquired = try {
            services.syncMutex.tryLock(3, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
            false
        }
        if (!acquired) return Result.success()

        try {
            if (services.foregroundSyncActive.get()) return Result.success()
            services.backgroundSyncActive.set(true)
            val res = HeadlessSyncRunner.run(applicationContext, services)
            if (res.status == "synced") {
                store.clearReauthNotified()
                val doneIntent = Intent(NotificationAndWidgetBridge.INTERNAL_BG_SYNC_DONE)
                    .setPackage(applicationContext.packageName)
                applicationContext.sendBroadcast(doneIntent)
            } else if (res.status == "auth_expired") {
                if (store.shouldNotifyReauthNeeded()) {
                    services.notifyBridge.postSessionExpiredNotification()
                }
            }
        } finally {
            services.backgroundSyncActive.set(false)
            services.syncMutex.unlock()
            services.releaseIdleLlmIfBackgrounded()
        }
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "taskero_aula_periodic_sync"

        fun schedule(context: Context, enabled: Boolean) {
            SfoPresenceWorker.schedule(context, enabled)
            val wm = WorkManager.getInstance(context.applicationContext)
            if (!enabled) {
                wm.cancelUniqueWork(WORK_NAME)
                return
            }
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = PeriodicWorkRequestBuilder<AulaSyncWorker>(1, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()
            wm.enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }
    }
}
