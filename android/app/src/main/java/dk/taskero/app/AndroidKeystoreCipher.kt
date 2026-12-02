package dk.taskero.app

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface AesGcmCodec {
    fun encrypt(plaintext: String): String?
    fun decrypt(encoded: String): String?
}

/**
 * Pure AES-256-GCM wire codec (`enc:v1:<base64(iv12 + ciphertextAndTag)>`)
 * usable directly from JVM JUnit tests without AndroidKeyStore.
 */
object AesGcmWireCodec {
    const val ENC_PREFIX = "enc:v1:"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val IV_LENGTH_BYTES = 12
    const val GCM_TAG_BITS = 128

    fun isEncrypted(value: String?): Boolean = value?.startsWith(ENC_PREFIX) == true

    fun encryptBytes(
        plaintext: ByteArray,
        key: SecretKey,
        random: SecureRandom = SecureRandom(),
    ): String? = try {
        val iv = ByteArray(IV_LENGTH_BYTES).also { random.nextBytes(it) }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
        val ciphertext = cipher.doFinal(plaintext)
        encodeIvAndCiphertext(iv, ciphertext)
    } catch (_: Throwable) {
        null
    }

    fun decryptBytes(encoded: String, key: SecretKey): ByteArray? {
        if (!encoded.startsWith(ENC_PREFIX)) return null
        return try {
            val raw = Base64.getDecoder().decode(encoded.substring(ENC_PREFIX.length))
            if (raw.size < IV_LENGTH_BYTES + 16) return null
            val iv = raw.copyOfRange(0, IV_LENGTH_BYTES)
            val ciphertext = raw.copyOfRange(IV_LENGTH_BYTES, raw.size)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.doFinal(ciphertext)
        } catch (_: Throwable) {
            null
        }
    }

    fun encodeIvAndCiphertext(iv: ByteArray, ciphertext: ByteArray): String {
        require(iv.size == IV_LENGTH_BYTES) { "GCM IV must be $IV_LENGTH_BYTES bytes" }
        val combined = ByteArray(iv.size + ciphertext.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)
        return ENC_PREFIX + Base64.getEncoder().encodeToString(combined)
    }
}

/** SecretKey-backed AES-GCM codec for pure JVM unit tests. */
class SecretKeyAesGcmCodec(
    private val secretKey: SecretKey,
    private val random: SecureRandom = SecureRandom(),
) : AesGcmCodec {
    override fun encrypt(plaintext: String): String? =
        AesGcmWireCodec.encryptBytes(plaintext.toByteArray(Charsets.UTF_8), secretKey, random)

    override fun decrypt(encoded: String): String? =
        AesGcmWireCodec.decryptBytes(encoded, secretKey)?.toString(Charsets.UTF_8)
}

/** Android Keystore backed AES-256-GCM codec (`taskero_master_aes_v1`). */
class AndroidKeystoreCipher(
    private val keyAlias: String = DEFAULT_ALIAS,
) : AesGcmCodec {
    companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val DEFAULT_ALIAS = "taskero_master_aes_v1"
        private val keyLock = Any()
    }

    private fun getOrCreateKey(): SecretKey = synchronized(keyLock) {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = ks.getKey(keyAlias, null) as? SecretKey
        if (existing != null) return existing
        val spec = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        kg.init(spec)
        kg.generateKey()
    }

    override fun encrypt(plaintext: String): String? = try {
        // AndroidKeyStore defaults to randomizedEncryptionRequired=true and generates a 12-byte IV.
        val cipher = Cipher.getInstance(AesGcmWireCodec.TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        if (iv == null || iv.size != AesGcmWireCodec.IV_LENGTH_BYTES) return null
        val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        AesGcmWireCodec.encodeIvAndCiphertext(iv, ciphertext)
    } catch (_: Throwable) {
        null
    }

    override fun decrypt(encoded: String): String? = try {
        AesGcmWireCodec.decryptBytes(encoded, getOrCreateKey())?.toString(Charsets.UTF_8)
    } catch (_: Throwable) {
        null
    }
}
