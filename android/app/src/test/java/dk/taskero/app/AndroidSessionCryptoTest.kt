package dk.taskero.app

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class AndroidSessionCryptoTest {
    @Rule
    @JvmField
    val tempDir = TemporaryFolder()

    private class InMemorySharedPreferences : SharedPreferences {
        val data = linkedMapOf<String, Any?>()

        override fun getAll(): MutableMap<String, *> = LinkedHashMap(data)
        override fun getString(key: String?, defValue: String?): String? =
            (data[key] as? String) ?: defValue

        @Suppress("UNCHECKED_CAST")
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            (data[key] as? MutableSet<String>) ?: defValues

        override fun getInt(key: String?, defValue: Int): Int = (data[key] as? Int) ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = (data[key] as? Long) ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = (data[key] as? Float) ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            (data[key] as? Boolean) ?: defValue

        override fun contains(key: String?): Boolean = data.containsKey(key)
        override fun edit(): SharedPreferences.Editor = EditorImpl(data)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class EditorImpl(private val target: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val pending = linkedMapOf<String, Any?>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = values
            }

            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = value
            }

            override fun remove(key: String?): SharedPreferences.Editor = apply {
                if (key != null) pending[key] = REMOVE_SENTINEL
            }

            override fun clear(): SharedPreferences.Editor = apply { clearAll = true }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() {
                if (clearAll) target.clear()
                for ((k, v) in pending) {
                    if (v === REMOVE_SENTINEL) target.remove(k) else target[k] = v
                }
                pending.clear()
                clearAll = false
            }

            private companion object {
                val REMOVE_SENTINEL = Any()
            }
        }
    }

    private fun generateTestKey(): SecretKey =
        KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun `AES-GCM codec roundtrips UTF-8 with fresh random IVs and fails closed on tampering`() {
        val codec = SecretKeyAesGcmCodec(generateTestKey())
        val otherCodec = SecretKeyAesGcmCodec(generateTestKey())
        val secret = """{"token":"tok_æøå_123","email":"foraelder@eksempel.dk"}"""

        val enc1 = codec.encrypt(secret)!!
        val enc2 = codec.encrypt(secret)!!
        assertTrue(enc1.startsWith(AesGcmWireCodec.ENC_PREFIX))
        assertTrue(enc2.startsWith(AesGcmWireCodec.ENC_PREFIX))
        assertNotEquals("Each encryption must use a fresh 12-byte random IV", enc1, enc2)

        assertEquals(secret, codec.decrypt(enc1))
        assertEquals(secret, codec.decrypt(enc2))

        // Fail closed on wrong key, tampered payload, truncated payload, bad base64, or missing prefix
        assertNull(otherCodec.decrypt(enc1))
        val flipped = enc1.dropLast(2) + if (enc1.endsWith("AA")) "BB" else "AA"
        assertNull(codec.decrypt(flipped))
        assertNull(codec.decrypt("enc:v1:c2hvcnQ="))
        assertNull(codec.decrypt("enc:v1:!!!not-base64!!!"))
        assertNull(codec.decrypt(secret))
    }

    @Test
    fun `AulaSessionStore encrypts tokens and state file while transparently migrating Build 35 plaintext`() {
        val prefs = InMemorySharedPreferences()
        val stateFile = File(tempDir.root, "taskero_app_state_v1.json")
        val sfoFile = File(tempDir.root, "sfo_presence_log_v1.json")
        val codec = SecretKeyAesGcmCodec(generateTestKey())

        // Simulate pre-Build-36 plaintext storage left by an existing Pixel beta tester.
        prefs.data["auth_mode"] = "oauth"
        prefs.data["access_token"] = "legacy-aula-access-999"
        prefs.data["refresh_token"] = "legacy-aula-refresh-888"
        prefs.data["cookies_json"] = """[{"name":"PHPSESSID","value":"abc"}]"""
        prefs.data["csrf_token"] = "legacy-csrf-xyz"
        prefs.data["pending_pkce_verifier"] = "legacy-pkce-verifier"
        prefs.data["pending_oauth_state"] = "legacy-oauth-state"
        prefs.data["account_session_json"] = """{"token":"sess_legacy"}"""
        prefs.data["acct_token"] = "legacy-acct-tok"
        prefs.data["acct_email"] = "mor@eksempel.dk"
        prefs.data["widget_payload"] = """{"pendingCount":2}"""
        prefs.data["mitid_username"] = "legacy_user_id"
        val legacyState = """{"mode":"live","children":[{"name":"Sofie"}]}"""
        stateFile.writeText(legacyState, Charsets.UTF_8)

        val store = AulaSessionStore(prefs, stateFile, sfoFile, codec)

        // Reading returns legacy plaintext seamlessly AND immediately re-persists enc:v1:
        assertEquals("legacy-aula-access-999", store.getAccessToken())
        val storedAccess = prefs.getString("access_token", null)!!
        assertTrue(storedAccess.startsWith("enc:v1:"))
        assertEquals("legacy-aula-access-999", codec.decrypt(storedAccess))
        assertFalse("Legacy mitid_username must be removed during migration", prefs.contains("mitid_username"))

        assertEquals(legacyState, store.readAppStateJson())
        val rawDiskState = stateFile.readText(Charsets.UTF_8)
        assertTrue(rawDiskState.startsWith("enc:v1:"))
        assertFalse(rawDiskState.contains("Sofie"))
        assertEquals(legacyState, codec.decrypt(rawDiskState))

        // Migrate remaining legacy sensitive pref keys and verify all are encrypted.
        store.migrateLegacyPlaintextStorage()
        for (key in listOf(
            "cookies_json",
            "access_token",
            "refresh_token",
            "csrf_token",
            "pending_pkce_verifier",
            "pending_oauth_state",
            "account_session_json",
            "acct_token",
            "acct_email",
            "widget_payload",
        )) {
            val raw = prefs.getString(key, null)
            assertNotNull("Expected key $key to remain present", raw)
            assertTrue("Expected $key to be enc:v1: encrypted", raw!!.startsWith("enc:v1:"))
        }
        assertEquals("""[{"name":"PHPSESSID","value":"abc"}]""", store.readSensitivePref("cookies_json"))
        assertEquals("legacy-csrf-xyz", store.readSensitivePref("csrf_token"))
        assertEquals("legacy-pkce-verifier", store.readSensitivePref("pending_pkce_verifier"))
        assertEquals("legacy-oauth-state", store.readSensitivePref("pending_oauth_state"))
        assertEquals("""{"token":"sess_legacy"}""", store.readSensitivePref("account_session_json"))
        assertEquals("legacy-acct-tok", store.getTaskeroAccountToken())
        assertEquals("""{"pendingCount":2}""", store.getWidgetStateJson())

        // Saving new OAuth tokens stores them encrypted too.
        store.saveOAuthTokens("fresh-access", "fresh-refresh", 3600L)
        assertTrue(prefs.getString("access_token", null)!!.startsWith("enc:v1:"))
        assertEquals("fresh-access", store.getAccessToken())
        assertEquals("fresh-refresh", store.getRefreshToken())

        // Corrupted enc:v1: fails closed instead of crashing or leaking ciphertext.
        prefs.data["access_token"] = "enc:v1:corrupted!!!"
        assertNull(store.getAccessToken())
        stateFile.writeText("enc:v1:tampered!!!", Charsets.UTF_8)
        assertNull(store.readAppStateJson())

        val attDir = File(tempDir.root, "aula_attachments").apply { mkdirs() }
        val cachedAtt = File(attDir, "ugeskema.pdf").apply { writeText("pdf-bytes", Charsets.UTF_8) }
        val camTemp = File(tempDir.root, "seddel_1700000000.jpg").apply { writeText("jpg-bytes", Charsets.UTF_8) }
        val unrelatedTemp = File(tempDir.root, "other_keep.tmp").apply { writeText("keep", Charsets.UTF_8) }
        val storeWithAtt = AulaSessionStore(prefs, stateFile, sfoFile, codec, attDir)
        storeWithAtt.saveOAuthTokens("acc-2", "ref-2", 3600L)
        storeWithAtt.writeAppStateJson(legacyState)
        storeWithAtt.writeSfoLogJson("""{"2026-12-06":{}}""")
        storeWithAtt.saveWidgetState("""{"pendingCount":1,"items":[{"title":"Madpakke"}]}""")
        storeWithAtt.recordNativeCheckedId("act-1")

        // invalid_grant clears auth tokens ONLY, keeping local school state & SFO log intact.
        storeWithAtt.clearAuthSession()
        assertFalse(storeWithAtt.isConnected())
        assertNull(prefs.getString("access_token", null))
        assertEquals(legacyState, storeWithAtt.readAppStateJson())
        assertEquals("""{"2026-12-06":{}}""", storeWithAtt.readSfoLogJson())
        assertTrue(cachedAtt.exists())
        assertTrue(camTemp.exists())

        // Full wipe deletes encrypted state files, widget/checked prefs, cached attachments, and seddel_*.jpg.
        storeWithAtt.wipeSession()
        assertNull(prefs.getString("access_token", null))
        assertFalse(stateFile.exists())
        assertFalse(sfoFile.exists())
        assertFalse(prefs.contains("mitid_username"))
        assertFalse(prefs.contains("widget_payload"))
        assertFalse(prefs.contains("native_checked_ids"))
        assertNull(storeWithAtt.getWidgetStateJson())
        assertFalse(attDir.exists())
        assertFalse(camTemp.exists())
        assertTrue(unrelatedTemp.exists())
    }

    @Test
    fun `ShareAndChooserHelper deleteAllCameraFiles removes seddel jpgs only`() {
        val dir = tempDir.newFolder("cam_cache")
        val cam1 = File(dir, "seddel_1.jpg").apply { writeText("a") }
        val cam2 = File(dir, "seddel_2.jpg").apply { writeText("b") }
        val keep = File(dir, "keep.jpg").apply { writeText("c") }
        ShareAndChooserHelper.deleteAllCameraFiles(dir)
        assertFalse(cam1.exists())
        assertFalse(cam2.exists())
        assertTrue(keep.exists())
    }

    @Test
    fun `CalendarSyncBridge reads and writes cross-platform taskero description tags`() {
        val desc = CalendarSyncBridge.buildDescriptionWithTag("Husk madpakke", "taskero:act-1")
        assertEquals("Husk madpakke\n\n[taskero:taskero:act-1]", desc)
        assertEquals("taskero:act-1", CalendarSyncBridge.extractExternalId("taskero:act-1", null))
        assertEquals("taskero:act-2", CalendarSyncBridge.extractExternalId(null, "Info\n\n[taskero:act-2]"))
        assertEquals("taskero:act-3", CalendarSyncBridge.extractExternalId("", "[taskero:taskero:act-3]"))
        assertNull(CalendarSyncBridge.extractExternalId(null, "Ingen tag"))
    }
}
