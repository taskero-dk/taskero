package dk.taskero.app

import android.content.Context
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileInputStream
import java.util.Locale

/**
 * Shared WebViewAssetLoader factory for MainActivity (`index.html`) and HeadlessSyncRunner
 * (`bg-sync.html`). Serves verified beta web-bundle files from disk when active and falls
 * back seamlessly to bundled APK assets for unchanged files (such as fonts) or on Play builds.
 */
object WebBundleAssetLoader {
    private const val WWW_PREFIX = "www/"

    fun build(context: Context, webBundleManager: WebBundleOtaManager): WebViewAssetLoader {
        val activeDir = webBundleManager.resolveActiveBundleDir()
        val bundledHandler = WebViewAssetLoader.AssetsPathHandler(context)
        val pathHandler = if (activeDir == null) {
            bundledHandler
        } else {
            WebViewAssetLoader.PathHandler { path ->
                resolveOverlayFile(activeDir, path)?.let { file ->
                    try {
                        WebResourceResponse(
                            mimeTypeForPath(path),
                            charsetForPath(path),
                            FileInputStream(file),
                        )
                    } catch (_: Exception) {
                        bundledHandler.handle(path)
                    }
                } ?: bundledHandler.handle(path)
            }
        }
        return WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/assets/", pathHandler)
            .build()
    }

    internal fun resolveOverlayFile(activeDir: File, assetPath: String): File? {
        val clean = assetPath.trimStart('/')
        if (!clean.startsWith(WWW_PREFIX)) return null
        val rel = clean.removePrefix(WWW_PREFIX)
        if (rel.isBlank() || rel.contains("..") || rel.contains("\\")) return null
        val rootCanonical = runCatching { activeDir.canonicalPath }.getOrNull() ?: return null
        val candidate = File(activeDir, rel)
        val candidateCanonical = runCatching { candidate.canonicalPath }.getOrNull() ?: return null
        if (!candidateCanonical.startsWith(rootCanonical + File.separator)) return null
        return candidate.takeIf { it.isFile }
    }

    internal fun mimeTypeForPath(path: String): String {
        return when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "wasm" -> "application/wasm"
            else -> "application/octet-stream"
        }
    }

    internal fun charsetForPath(path: String): String? {
        return when (path.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "html", "htm", "js", "mjs", "css", "json", "svg" -> "utf-8"
            else -> null
        }
    }
}
