package dk.taskero.app

import android.graphics.drawable.ColorDrawable
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Aligns Activity window, edge-to-edge bar spacers, WebView surface, and system bar
 * icon contrast with the 3B "Papir & Ler" light (#F8F5EE) and Pejselys dark (#141210) palette.
 */
object SystemThemeAppearance {

    const val LIGHT_CANVAS_HEX = "#F8F5EE"
    const val DARK_CANVAS_HEX = "#141210"
    const val LIGHT_CANVAS_COLOR: Int = 0xFFF8F5EE.toInt()
    const val DARK_CANVAS_COLOR: Int = 0xFF141210.toInt()

    fun canvasColor(isDark: Boolean): Int =
        if (isDark) DARK_CANVAS_COLOR else LIGHT_CANVAS_COLOR

    fun apply(
        activity: AppCompatActivity,
        rootView: ViewGroup,
        webView: WebView,
        isDark: Boolean
    ): View {
        val bgColor = canvasColor(isDark)
        activity.window.setBackgroundDrawable(ColorDrawable(bgColor))
        rootView.setBackgroundColor(bgColor)
        for (i in 0 until rootView.childCount) {
            val child = rootView.getChildAt(i)
            if (child !== webView) {
                child.setBackgroundColor(bgColor)
            }
        }
        webView.setBackgroundColor(bgColor)
        val controller = WindowInsetsControllerCompat(activity.window, rootView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
        return rootView
    }
}
