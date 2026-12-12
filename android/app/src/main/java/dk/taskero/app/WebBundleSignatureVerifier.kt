package dk.taskero.app

import java.io.File
import java.io.FileInputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.Locale

/**
 * Verifies SHA-256 integrity and ECDSA P-256 (SHA256withECDSA) signatures on
 * Android beta web-bundle hot-update archives using a pinned public key.
 */
object WebBundleSignatureVerifier {
    /** Pinned SPKI DER Base64 ECDSA P-256 public key for Taskero beta web bundles. */
    const val DEFAULT_PUBLIC_KEY_SPKI_BASE64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEEGLHwaKtg/ZjJee+4mA0ybjoI+DG0Yyx6hHAL7+T7eytmGbrv80xfcFWMOUpFYwyFXSrHqpVVHxJHfDGsmr+qA=="

    data class BundleDescriptor(
        val bundleVersion: Int,
        val bundleLabel: String,
        val minNativeVersionCode: Int,
        val maxNativeVersionCode: Int?,
        val sizeBytes: Long,
        val sha256Hex: String,
        val signatureBase64: String,
        val uploadedAt: String? = null,
        val notes: String? = null,
    )

    fun buildCanonicalPayload(
        bundleVersion: Int,
        minNativeVersionCode: Int,
        maxNativeVersionCode: Int?,
        sizeBytes: Long,
        sha256Hex: String,
    ): ByteArray {
        val maxPart = maxNativeVersionCode?.toString() ?: ""
        val canonical = buildString {
            append("taskero-web-bundle:v1\n")
            append(bundleVersion).append('\n')
            append(minNativeVersionCode).append('\n')
            append(maxPart).append('\n')
            append(sizeBytes).append('\n')
            append(sha256Hex.trim().lowercase(Locale.ROOT))
        }
        return canonical.toByteArray(Charsets.UTF_8)
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return bytesToHex(digest)
    }

    fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                md.update(buf, 0, read)
            }
        }
        return bytesToHex(md.digest())
    }

    fun verifySignature(
        payload: ByteArray,
        signatureBase64: String,
        publicKeySpkiBase64: String = DEFAULT_PUBLIC_KEY_SPKI_BASE64,
    ): Boolean = try {
        val keyBytes = Base64.getDecoder().decode(publicKeySpkiBase64.trim())
        val sigBytes = Base64.getDecoder().decode(signatureBase64.trim())
        val pubKey = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(keyBytes))
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(pubKey)
        verifier.update(payload)
        verifier.verify(sigBytes)
    } catch (_: Exception) {
        false
    }

    fun verifyZipFile(
        zipFile: File,
        descriptor: BundleDescriptor,
        publicKeySpkiBase64: String = DEFAULT_PUBLIC_KEY_SPKI_BASE64,
    ): Boolean {
        if (!zipFile.isFile || zipFile.length() != descriptor.sizeBytes || descriptor.sizeBytes <= 0L) {
            return false
        }
        val expectedSha = descriptor.sha256Hex.trim().lowercase(Locale.ROOT)
        if (expectedSha.length != 64) return false
        val actualSha = runCatching { sha256Hex(zipFile) }.getOrNull() ?: return false
        if (!constantTimeEquals(actualSha, expectedSha)) return false
        val payload = buildCanonicalPayload(
            bundleVersion = descriptor.bundleVersion,
            minNativeVersionCode = descriptor.minNativeVersionCode,
            maxNativeVersionCode = descriptor.maxNativeVersionCode,
            sizeBytes = descriptor.sizeBytes,
            sha256Hex = expectedSha,
        )
        return verifySignature(payload, descriptor.signatureBase64, publicKeySpkiBase64)
    }

    private fun bytesToHex(bytes: ByteArray): String {
        val hex = CharArray(bytes.size * 2)
        val digits = "0123456789abcdef"
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xff
            hex[i * 2] = digits[v ushr 4]
            hex[i * 2 + 1] = digits[v and 0x0f]
        }
        return String(hex)
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.length != b.length || a.isEmpty()) return false
        var diff = 0
        for (i in a.indices) diff = diff or (a[i].code xor b[i].code)
        return diff == 0
    }
}
