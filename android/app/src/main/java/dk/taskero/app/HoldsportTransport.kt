package dk.taskero.app

import java.io.ByteArrayOutputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class HoldsportTransportRequest(
    val url: String,
    val method: String,
    val headers: Map<String, String>,
    val body: String? = null,
)

data class HoldsportTransportResponse(
    val status: Int,
    val body: String,
    val headers: Map<String, String> = emptyMap(),
)

fun interface HoldsportTransport {
    fun execute(request: HoldsportTransportRequest): HoldsportTransportResponse
}

internal class UrlConnectionHoldsportTransport : HoldsportTransport {
    override fun execute(request: HoldsportTransportRequest): HoldsportTransportResponse {
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(request.url).openConnection() as HttpURLConnection).apply {
                requestMethod = request.method
                connectTimeout = 15_000
                readTimeout = 20_000
                useCaches = false
                instanceFollowRedirects = false
                for ((k, v) in request.headers) {
                    setRequestProperty(k, v)
                }
                if (request.body != null && request.method in setOf("POST", "PUT", "DELETE")) {
                    doOutput = true
                }
            }
            if (request.body != null && request.method in setOf("POST", "PUT", "DELETE")) {
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(request.body) }
            }
            val status = conn.responseCode
            val body = if (status == 304) {
                ""
            } else {
                val stream = if (status in 200..399) conn.inputStream else conn.errorStream
                if (stream != null) {
                    val buf = ByteArrayOutputStream()
                    stream.use { input ->
                        val chunk = ByteArray(8192)
                        while (true) {
                            val n = input.read(chunk)
                            if (n <= 0) break
                            buf.write(chunk, 0, n)
                        }
                    }
                    String(buf.toByteArray(), Charsets.UTF_8)
                } else {
                    ""
                }
            }
            val outHeaders = linkedMapOf<String, String>()
            for ((k, values) in conn.headerFields) {
                if (k != null && !values.isNullOrEmpty()) {
                    outHeaders[k] = values.first()
                }
            }
            return HoldsportTransportResponse(status, body, outHeaders)
        } finally {
            conn?.disconnect()
        }
    }
}
