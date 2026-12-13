package dk.taskero.app

import android.content.Intent

/**
 * Pure policy helpers and runtime orchestrator for daily local background
 * OTA update checks and single-shot lockscreen notifications (0 Google push).
 */
object OtaBackgroundNotifier {
    const val OTA_BG_CHECK_INTERVAL_MS = 24L * 3600_000L
    const val WEB_BUNDLE_RESUME_INTERVAL_MS = 5L * 60_000L

    @Volatile
    private var lastResumeWebBundleCheckMs = 0L

    fun shouldRunWebBundleResumeCheck(
        lastCheckedMs: Long,
        nowMs: Long,
        otaEnabled: Boolean = true,
    ): Boolean {
        if (!otaEnabled) return false
        if (lastCheckedMs <= 0L) return true
        return nowMs - lastCheckedMs >= WEB_BUNDLE_RESUME_INTERVAL_MS
    }

    fun shouldRunBackgroundOtaCheck(
        lastCheckedMs: Long,
        nowMs: Long,
        foregroundActive: Boolean,
        otaEnabled: Boolean = true
    ): Boolean {
        if (!otaEnabled) return false
        if (foregroundActive) return false
        if (lastCheckedMs <= 0L) return true
        return nowMs - lastCheckedMs >= OTA_BG_CHECK_INTERVAL_MS
    }

    fun shouldPostOtaNotification(
        installedVersionCode: Int,
        remoteVersionCode: Int,
        lastNotifiedVersionCode: Int
    ): Boolean =
        remoteVersionCode > installedVersionCode &&
            remoteVersionCode > lastNotifiedVersionCode

    fun shouldDismissInstalledNotification(
        installedVersionCode: Int,
        lastNotifiedVersionCode: Int
    ): Boolean =
        lastNotifiedVersionCode > 0 && installedVersionCode >= lastNotifiedVersionCode

    fun formatOtaNotificationTitle(versionName: String, versionCode: Int): String {
        val cleanName = versionName.trim().removePrefix("v").removePrefix("V").trim()
        return if (cleanName.isBlank()) {
            "📲 Ny Taskero-opdatering klar (build $versionCode)"
        } else {
            "📲 Ny Taskero-opdatering klar (v$cleanName · build $versionCode)"
        }
    }

    fun formatOtaNotificationBody(): String =
        "Tryk her for at hente seneste forbedringer i Taskero - alle lokale Aula-data og støjregler bevares."

    fun maybeCheckInBackground(
        services: TaskeroNativeServices,
        nowMs: Long = System.currentTimeMillis()
    ) {
        if (!services.otaUpdater.isOtaEnabled()) return
        if (services.foregroundCount.get() <= 0 && services.webBundleManager.isEnabled()) {
            runCatching { services.webBundleManager.checkAndStageUpdate() }
        }
        if (!shouldRunBackgroundOtaCheck(
                lastCheckedMs = services.store.getOtaBgLastCheckedMs(),
                nowMs = nowMs,
                foregroundActive = services.foregroundCount.get() > 0,
                otaEnabled = services.otaUpdater.isOtaEnabled()
            )
        ) {
            return
        }

        val status = services.otaUpdater.checkForUpdate()
        val state = status.optString("state", "")
        if (state != "available" && state != "up_to_date") return

        services.store.setOtaBgLastCheckedMs(nowMs)
        if (state != "available") return

        val installed = status.optInt("currentVersionCode", 0)
        val remote = status.optInt("availableVersionCode", 0)
        val verName = if (status.isNull("availableVersionName")) {
            ""
        } else {
            status.optString("availableVersionName", "")
        }
        val lastNotified = services.store.getOtaLastNotifiedVersionCode()
        if (!shouldPostOtaNotification(installed, remote, lastNotified)) return

        val posted = services.notifyBridge.postOtaUpdateNotification(verName, remote)
        if (posted) {
            services.store.setOtaLastNotifiedVersionCode(remote)
        }
    }

    fun onAppResumed(services: TaskeroNativeServices) {
        val installed = services.otaUpdater.installedVersionCode()
        val lastNotified = services.store.getOtaLastNotifiedVersionCode()
        if (shouldDismissInstalledNotification(installed, lastNotified)) {
            services.notifyBridge.dismissOtaUpdateNotification()
        }
        val nowMs = System.currentTimeMillis()
        if (shouldRunWebBundleResumeCheck(lastResumeWebBundleCheckMs, nowMs, services.webBundleManager.isEnabled())) {
            lastResumeWebBundleCheckMs = nowMs
            Thread(
                { runCatching { services.webBundleManager.checkAndStageUpdate() } },
                "taskero-web-bundle-resume-check",
            ).start()
        }
    }

    fun handleMainActivityIntent(intent: Intent?, services: TaskeroNativeServices): Boolean {
        if (!services.otaUpdater.isOtaEnabled()) return false
        if (intent == null || !intent.getBooleanExtra(NotificationAndWidgetBridge.EXTRA_OPEN_OTA_UPDATE, false)) {
            return false
        }
        intent.removeExtra(NotificationAndWidgetBridge.EXTRA_OPEN_OTA_UPDATE)
        services.notifyBridge.dismissOtaUpdateNotification()
        Thread(
            { services.otaUpdater.checkForUpdate(fromNotification = true) },
            "taskero-ota-notif-check"
        ).start()
        return true
    }
}
