package dk.taskero.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Lightweight deep-link trampoline receiving `taskero://mitid-return` from the MitID app.
 * Routes back to the live [AulaAuthActivity] (preserving its active WebView & OAuth state)
 * or falls back to [MainActivity] when no auth session is active.
 */
class MitIdReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val rawUri = intent?.dataString
        val safeReturnUri = if (MitIdAppSwitchHelper.isTaskeroReturnUri(rawUri)) {
            rawUri
        } else {
            MitIdAppSwitchHelper.TASKERO_RETURN_URL
        }
        val target = if (AulaAuthActivity.isAuthFlowActive()) {
            Intent(this, AulaAuthActivity::class.java).apply {
                action = MitIdAppSwitchHelper.ACTION_MITID_RETURN
                putExtra(MitIdAppSwitchHelper.EXTRA_MITID_RETURN_URI, safeReturnUri)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
        } else {
            Intent(this, MainActivity::class.java).apply {
                action = MitIdAppSwitchHelper.ACTION_MITID_RETURN
                putExtra(MitIdAppSwitchHelper.EXTRA_MITID_RETURN_URI, safeReturnUri)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
        }
        startActivity(target)
        finish()
    }
}
