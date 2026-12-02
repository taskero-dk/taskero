package dk.taskero.app

import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** Tracks NemLog-in slow-load (12s), error redirects, HTTP 5xx, and SAML bounce-backs. */
class MitIdOutageWatchdog(
    private val isCompleted: () -> Boolean,
    private val onOutageDetected: (String) -> Unit,
    private val nowMs: () -> Long = { SystemClock.elapsedRealtime() }
) {
    private val handler = Handler(Looper.getMainLooper())
    private var visitedNemLogIn = false
    private var nemLogInEnteredAtMs = 0L
    private var timerArmed = false

    private val timeoutTask = Runnable {
        if (!isCompleted() && timerArmed) {
            timerArmed = false
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
        }
    }

    fun onNavigationUrl(url: String) {
        if (isCompleted()) return
        if (MitIdAppSwitchHelper.isMitIdUpstreamErrorUrl(url)) {
            cancelTimer()
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
        } else if (MitIdAppSwitchHelper.isNemLogInPageUrl(url)) {
            markEnteredNemLogIn()
        }
    }

    fun onPageStarted(url: String?) {
        if (isCompleted() || url.isNullOrBlank()) return
        if (MitIdAppSwitchHelper.isMitIdUpstreamErrorUrl(url)) {
            cancelTimer()
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
        } else if (MitIdAppSwitchHelper.isNemLogInPageUrl(url)) {
            markEnteredNemLogIn()
        } else {
            cancelTimer()
        }
    }

    fun onPageFinished(url: String?) {
        cancelTimer()
        if (isCompleted() || url.isNullOrBlank()) return
        if (MitIdAppSwitchHelper.isMitIdUpstreamErrorUrl(url)) {
            visitedNemLogIn = false
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
            return
        }
        if (MitIdAppSwitchHelper.isNemLogInPageUrl(url)) return
        val elapsedMs = if (nemLogInEnteredAtMs > 0L) nowMs() - nemLogInEnteredAtMs else -1L
        if (MitIdAppSwitchHelper.shouldSurfaceOutageWarningAfterBrokerReturn(visitedNemLogIn, url, elapsedMs)) {
            visitedNemLogIn = false
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
        } else if (url.startsWith("https://www.aula.dk/") || url.startsWith("https://app-private.aula.dk")) {
            reset()
        }
    }

    fun onHttpError(url: String?, statusCode: Int, isMainFrame: Boolean) {
        if (isCompleted()) return
        if (MitIdAppSwitchHelper.isMitIdOutageHttpError(url, statusCode, isMainFrame)) {
            cancelTimer()
            onOutageDetected(MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE)
        }
    }

    fun onMitIdAppSwitch() = cancelTimer()

    fun cancelTimer() {
        timerArmed = false
        handler.removeCallbacks(timeoutTask)
    }

    fun reset() {
        cancelTimer()
        visitedNemLogIn = false
        nemLogInEnteredAtMs = 0L
    }

    fun destroy() {
        reset()
        handler.removeCallbacksAndMessages(null)
    }

    private fun markEnteredNemLogIn() {
        visitedNemLogIn = true
        if (!timerArmed) {
            nemLogInEnteredAtMs = nowMs()
            timerArmed = true
            handler.removeCallbacks(timeoutTask)
            handler.postDelayed(timeoutTask, MitIdAppSwitchHelper.NEMLOGIN_LOAD_TIMEOUT_MS)
        }
    }
}
