package dk.taskero.app

import java.io.OutputStreamWriter
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.zip.GZIPInputStream

data class HttpSessionResponse(
    val status: Int,
    val url: String,
    val body: String,
    val location: String?
)

class HttpSessionHelper(private val userAgent: String) {
    private val cookieManager = CookieManager(null, CookiePolicy.ACCEPT_ALL)

    fun request(
        method: String,
        url: String,
        body: String? = null,
        contentType: String? = null,
        extraHeaders: Map<String, String> = emptyMap()
    ): HttpSessionResponse {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            instanceFollowRedirects = false
            connectTimeout = 25_000
            readTimeout = 65_000
            setRequestProperty("User-Agent", userAgent)
            setRequestProperty("Accept-Encoding", "gzip")
            setRequestProperty("Accept-Language", "da-DK,da;q=0.9,en-US;q=0.8")
            contentType?.let { setRequestProperty("Content-Type", it) }
            extraHeaders.forEach { (k, v) -> setRequestProperty(k, v) }
            cookieManager.get(URI(url), emptyMap())["Cookie"]?.takeIf { it.isNotEmpty() }?.let {
                setRequestProperty("Cookie", it.joinToString("; "))
            }
            if (body != null || method == "POST" || method == "PUT") {
                doOutput = true
                OutputStreamWriter(outputStream, Charsets.UTF_8).use { it.write(body ?: "") }
            }
        }
        return try {
            val status = conn.responseCode
            val cleanHeaders = conn.headerFields.filterKeys { it != null }
            cookieManager.put(URI(url), cleanHeaders)
            val stream = if (status in 200..399) conn.inputStream else conn.errorStream
            val text = if (stream != null) {
                val decoded = if ("gzip".equals(conn.contentEncoding, true)) GZIPInputStream(stream) else stream
                decoded.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                ""
            }
            HttpSessionResponse(status, url, text, conn.getHeaderField("Location"))
        } finally {
            conn.disconnect()
        }
    }

    fun followRedirectsUntilPage(startUrl: String): HttpSessionResponse {
        var current = startUrl
        repeat(12) {
            val res = request("GET", current)
            if (res.status in 300..399 && !res.location.isNullOrBlank()) {
                current = resolveUrl(current, res.location)
            } else {
                return res
            }
        }
        throw IllegalStateException("For mange redirects fra $startUrl")
    }

    fun postFormFollowRedirects(url: String, data: Map<String, String>, referer: String): HttpSessionResponse {
        val first = request(
            method = "POST",
            url = url,
            body = encodeForm(data),
            contentType = "application/x-www-form-urlencoded",
            extraHeaders = mapOf("Referer" to referer)
        )
        return if (first.status in 300..399 && !first.location.isNullOrBlank()) {
            followRedirectsUntilPage(resolveUrl(url, first.location))
        } else {
            first
        }
    }

    fun findCookie(name: String): String =
        cookieManager.cookieStore.cookies.lastOrNull { it.name == name }?.value ?: ""

    companion object {
        fun extractFirstForm(html: String): Pair<String, String> {
            val m = Regex("""<form\b([^>]*)>([\s\S]*?)</form>""", RegexOption.IGNORE_CASE).find(html) ?: return "" to ""
            val act = Regex("""\baction\s*=\s*(['"])(.*?)\1""", RegexOption.IGNORE_CASE)
                .find(m.groupValues[1])?.groupValues?.get(2) ?: ""
            return decodeHtml(act) to m.groupValues[2]
        }

        fun extractFormContaining(html: String, needle: String): Pair<String, String> {
            val forms = Regex("""<form\b([^>]*)>([\s\S]*?)</form>""", RegexOption.IGNORE_CASE).findAll(html)
            val match = forms.firstOrNull { it.groupValues[2].contains(needle) } ?: return extractFirstForm(html)
            val act = Regex("""\baction\s*=\s*(['"])(.*?)\1""", RegexOption.IGNORE_CASE)
                .find(match.groupValues[1])?.groupValues?.get(2) ?: ""
            return decodeHtml(act) to match.groupValues[2]
        }

        fun extractInputs(formHtml: String): Map<String, String> {
            val out = linkedMapOf<String, String>()
            val nameRe = Regex("""\bname\s*=\s*(['"])(.*?)\1""", RegexOption.IGNORE_CASE)
            val valRe = Regex("""\bvalue\s*=\s*(['"])(.*?)\1""", RegexOption.IGNORE_CASE)
            for (tag in Regex("""<input\b[^>]*>""", RegexOption.IGNORE_CASE).findAll(formHtml)) {
                val n = nameRe.find(tag.value)?.groupValues?.get(2)?.let(::decodeHtml) ?: continue
                val v = valRe.find(tag.value)?.groupValues?.get(2)?.let(::decodeHtml) ?: ""
                out[n] = v
            }
            return out
        }

        fun decodeHtml(raw: String): String {
            val named = raw.replace("&amp;", "&")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&#x27;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
            val hexDone = Regex("&#x([0-9a-fA-F]+);").replace(named) { m ->
                runCatching { m.groupValues[1].toInt(16).toChar().toString() }.getOrDefault(m.value)
            }
            return Regex("&#(\\d+);").replace(hexDone) { m ->
                runCatching { m.groupValues[1].toInt(10).toChar().toString() }.getOrDefault(m.value)
            }
        }

        fun urlEnc(s: String): String = URLEncoder.encode(s, "UTF-8")

        fun encodeForm(map: Map<String, String>): String =
            map.entries.joinToString("&") { "${urlEnc(it.key)}=${urlEnc(it.value)}" }

        fun resolveUrl(base: String, rel: String): String =
            if (rel.startsWith("http://") || rel.startsWith("https://")) rel else URL(URL(base), rel).toString()

        fun parseQueryParams(q: String): Map<String, String> = q.split('&').filter { it.contains('=') }.associate {
            URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('='), "UTF-8")
        }
    }
}
