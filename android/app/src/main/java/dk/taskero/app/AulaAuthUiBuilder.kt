package dk.taskero.app

import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/** Minimal header builder for official Aula/NemLog-in OAuth PKCE & web-session login. */
object AulaAuthUiBuilder {
    fun makePillButton(
        activity: AppCompatActivity,
        label: String,
        bgHex: String,
        textColor: Int,
        onClick: () -> Unit,
    ): Button {
        val dp = EdgeToEdgeHelper.dp(activity, 1)
        return Button(activity).apply {
            text = label
            setTextColor(textColor)
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            textSize = 13f
            background = roundedBg(Color.parseColor(bgHex), bgHex, dp * 12, 0)
            setPadding(dp * 14, dp * 10, dp * 14, dp * 10)
            minHeight = 0
            minimumHeight = 0
            setOnClickListener { onClick() }
        }
    }

    fun buildHeaderBar(
        activity: AppCompatActivity,
        onToggleMode: () -> Unit,
        onClose: () -> Unit,
    ): Pair<LinearLayout, Button> {
        val dp = { v: Int -> EdgeToEdgeHelper.dp(activity, v) }
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#2563EB"))
        }
        val titleView = TextView(activity).apply {
            text = "Aula MitID Login"
            setTextColor(Color.WHITE)
            setTypeface(null, Typeface.BOLD)
            textSize = 17f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val modeSwitchBtn = makePillButton(activity, "Web-session", "#1E40AF", Color.WHITE, onToggleMode).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                marginEnd = dp(8)
            }
        }
        val closeBtn = makePillButton(activity, "✕", "#1D4ED8", Color.WHITE, onClose)
        bar.addView(titleView)
        bar.addView(modeSwitchBtn)
        bar.addView(closeBtn)
        return bar to modeSwitchBtn
    }

    fun buildOutageBanner(
        activity: AppCompatActivity,
        onDismiss: () -> Unit,
    ): Pair<LinearLayout, TextView> {
        val dp = { v: Int -> EdgeToEdgeHelper.dp(activity, v) }
        val banner = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setBackgroundColor(Color.parseColor("#FEF3C7"))
            setPadding(dp(14), dp(8), dp(10), dp(8))
        }
        val msgView = TextView(activity).apply {
            text = MitIdAppSwitchHelper.MITID_OUTAGE_WARNING_MESSAGE
            setTextColor(Color.parseColor("#78350F"))
            textSize = 12.5f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }
        val closeBtn = TextView(activity).apply {
            text = "✕"
            setTextColor(Color.parseColor("#92400E"))
            setTypeface(null, Typeface.BOLD)
            textSize = 14f
            contentDescription = "Luk advarsel"
            setPadding(dp(8), dp(4), dp(8), dp(4))
            setOnClickListener { onDismiss() }
        }
        banner.addView(msgView)
        banner.addView(closeBtn)
        return banner to msgView
    }

    private fun roundedBg(fill: Int, strokeHex: String, radiusPx: Int, strokePx: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = radiusPx.toFloat()
            if (strokePx > 0) setStroke(strokePx, Color.parseColor(strokeHex))
        }
}
