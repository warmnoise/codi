package mx.merchantos.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * Debug-only isolated Android Keystore verification receiver.
 *
 * Strict safety invariants:
 * - NEVER writes to, deletes, modifies, or associates a new salt with `merchant_os.db` or
 *   `mx.merchantos.mobile.vault_meta`.
 * - Runs all Keystore provisioning/restart/PBKDF2 tests exclusively against an isolated namespace
 *   (`merchant_os_keystore_selftest.db`, `mx.merchantos.mobile.vault_meta_selftest`,
 *   `mx.merchantos.mobile.vault_key_selftest_v1`) and cleans up only isolated test artifacts.
 * - NEVER writes salts, passphrases, PINs, or derived keys into logs or the JSON report.
 */
class VaultIsolatedSelfTestReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent?) {
    val report = JSONObject()
    val originalDb = context.getDatabasePath(ORIGINAL_DB_NAME)
    val reportFile = File(context.cacheDir, "vault_isolated_selftest_report.json")

    try {
      // 1. Read-only baseline hash of original merchant_os.db
      val originalExistsBefore = originalDb.exists()
      val originalSizeBefore = if (originalExistsBefore) originalDb.length() else 0L
      val originalShaBefore = if (originalExistsBefore) sha256File(originalDb) else null

      // 2. Verify production EXISTING_DB_WITHOUT_SALT protection on original DB (STRICTLY NON-DESTRUCTIVE)
      val prodVault = AndroidVaultKeystore(context)
      val prodStatus = prodVault.getVaultStatus(ORIGINAL_DB_NAME)
      var existingDbBlockedCode: String? = null
      try {
        prodVault.provisionVaultSaltIfAbsent(ORIGINAL_DB_NAME)
      } catch (e: VaultKeystoreException) {
        existingDbBlockedCode = e.code
      }

      // 3. Isolated hardware Android Keystore lifecycle test (completely separate DB, prefs & Keystore alias!)
      cleanupIsolatedArtifacts(context)
      val isolatedVault1 = AndroidVaultKeystore(
        context = context,
        prefsName = ISOLATED_PREFS_NAME,
        keyAlias = ISOLATED_KEY_ALIAS,
      )
      val initialStatus = isolatedVault1.getVaultStatus(ISOLATED_DB_NAME)
      val provisionedSalt = isolatedVault1.provisionVaultSaltIfAbsent(ISOLATED_DB_NAME)
      val secondProvisionSalt = isolatedVault1.provisionVaultSaltIfAbsent(ISOLATED_DB_NAME)

      // Inspect encrypted ciphertext in isolated prefs to confirm salt is NOT stored in plaintext
      val isolatedPrefs = context.getSharedPreferences(ISOLATED_PREFS_NAME, Context.MODE_PRIVATE)
      val storedCiphertext = isolatedPrefs.getString("vault_salt_ct_v1", "") ?: ""
      val saltStoredEncrypted = storedCiphertext.isNotEmpty() && !storedCiphertext.contains(provisionedSalt)

      // Simulate cold restart with a fresh AndroidVaultKeystore instance reading AndroidKeyStore + prefs
      val isolatedVaultRestarted = AndroidVaultKeystore(
        context = context,
        prefsName = ISOLATED_PREFS_NAME,
        keyAlias = ISOLATED_KEY_ALIAS,
      )
      val recoveredSalt = isolatedVaultRestarted.getVaultSalt()
      val postProvisionStatus = isolatedVaultRestarted.getVaultStatus(ISOLATED_DB_NAME)

      // Deterministic PBKDF2-HMAC-SHA256 (100,000 rounds, 256-bit) on real Android JVM/Conscrypt
      val saltBytes = hexToBytes(provisionedSalt)
      val recoveredBytes = hexToBytes(recoveredSalt ?: "")
      val keyBoot1 = derivePbkdf2Sha256("FraseAisladaPrueba#2026!", saltBytes)
      val keyBoot2 = derivePbkdf2Sha256("FraseAisladaPrueba#2026!", recoveredBytes)
      val keyWrongPass = derivePbkdf2Sha256("FraseIncorrectaPrueba#9999!", recoveredBytes)

      // 4. Isolated guard test: non-empty isolated orphan DB without salt MUST be rejected without modification
      val orphanFile = context.getDatabasePath(ISOLATED_ORPHAN_DB_NAME)
      orphanFile.parentFile?.mkdirs()
      val orphanBytes = ByteArray(40_960).also { SecureRandom().nextBytes(it) }
      orphanFile.writeBytes(orphanBytes)
      val orphanShaBefore = sha256File(orphanFile)

      val orphanVault = AndroidVaultKeystore(
        context = context,
        prefsName = ISOLATED_ORPHAN_PREFS_NAME,
        keyAlias = ISOLATED_ORPHAN_KEY_ALIAS,
      )
      var orphanGuardCode: String? = null
      try {
        orphanVault.provisionVaultSaltIfAbsent(ISOLATED_ORPHAN_DB_NAME)
      } catch (e: VaultKeystoreException) {
        orphanGuardCode = e.code
      }
      val orphanShaAfter = sha256File(orphanFile)

      // 4b. Isolated hardware Android Keystore encrypted auth session test (save -> cold restart load -> clear)
      val isolatedSessionStore1 = AndroidSecureSessionStore(
        context = context,
        prefsName = ISOLATED_SESSION_PREFS_NAME,
        keyAlias = ISOLATED_SESSION_KEY_ALIAS,
      )
      val sampleSession = """{"token":"selftest.token","userId":"usr_test","email":"test@demo.mx","role":"OWNER","storeId":"str_demo","sessionId":"ses_test","expSec":1999999999,"apiBaseUrl":"http://127.0.0.1:8787"}"""
      isolatedSessionStore1.save(sampleSession)
      val rawSessionCt = context.getSharedPreferences(ISOLATED_SESSION_PREFS_NAME, Context.MODE_PRIVATE)
        .getString("auth_session_ct_v1", "") ?: ""
      val sessionStoredEncrypted = rawSessionCt.isNotEmpty() && !rawSessionCt.contains("selftest.token")
      val isolatedSessionStoreRestarted = AndroidSecureSessionStore(
        context = context,
        prefsName = ISOLATED_SESSION_PREFS_NAME,
        keyAlias = ISOLATED_SESSION_KEY_ALIAS,
      )
      val recoveredSession = isolatedSessionStoreRestarted.load()
      val sessionRestartRecoveredMatch = recoveredSession == sampleSession
      isolatedSessionStoreRestarted.clear()
      val sessionClearedToNull = isolatedSessionStoreRestarted.load() == null

      // Clean up ONLY isolated test artifacts (NEVER touches merchant_os.db or production prefs!)
      cleanupIsolatedArtifacts(context)

      // 5. Post-test verification of original merchant_os.db integrity
      val originalSizeAfter = if (originalDb.exists()) originalDb.length() else 0L
      val originalShaAfter = if (originalDb.exists()) sha256File(originalDb) else null
      val prodPrefsFile = File(context.applicationInfo.dataDir, "shared_prefs/${AndroidVaultKeystore.DEFAULT_PREFS_NAME}.xml")

      report.put("ok", true)
      report.put("originalDbExists", originalExistsBefore && originalDb.exists())
      report.put("originalDbSizeBefore", originalSizeBefore)
      report.put("originalDbSizeAfter", originalSizeAfter)
      report.put("originalDbSha256Before", originalShaBefore)
      report.put("originalDbSha256After", originalShaAfter)
      report.put("originalDbUnchanged", originalShaBefore != null && originalShaBefore == originalShaAfter)
      report.put("prodStatusHasSalt", prodStatus.hasSalt)
      report.put("prodStatusDatabaseExists", prodStatus.databaseExists)
      report.put("prodStatusDatabaseSizeBytes", prodStatus.databaseSizeBytes)
      report.put("prodExistingDbBlockedCode", existingDbBlockedCode)
      report.put("prodPrefsFileCreated", prodPrefsFile.exists())
      report.put("isolatedInitialHasSalt", initialStatus.hasSalt)
      report.put("isolatedProvisionedSaltHexLength", provisionedSalt.length)
      report.put("isolatedIdempotentSaltMatch", provisionedSalt == secondProvisionSalt)
      report.put("isolatedSaltStoredEncrypted", saltStoredEncrypted)
      report.put("isolatedRestartSaltRecoveredMatch", provisionedSalt == recoveredSalt)
      report.put("isolatedPostProvisionHasSalt", postProvisionStatus.hasSalt)
      report.put("isolatedKdfIterations", postProvisionStatus.kdfIterations)
      report.put("isolatedPbkdf2DeterministicMatch", keyBoot1.contentEquals(keyBoot2))
      report.put("isolatedPbkdf2WrongPassDiffers", !keyBoot1.contentEquals(keyWrongPass))
      report.put("isolatedOrphanGuardCode", orphanGuardCode)
      report.put("isolatedOrphanUnchanged", orphanShaBefore == orphanShaAfter)
      report.put("isolatedSessionStoredEncrypted", sessionStoredEncrypted)
      report.put("isolatedSessionRestartRecoveredMatch", sessionRestartRecoveredMatch)
      report.put("isolatedSessionClearedToNull", sessionClearedToNull)
    } catch (e: Exception) {
      report.put("ok", false)
      report.put("errorClass", e.javaClass.simpleName)
      report.put("errorMessage", e.message ?: "unknown")
    } finally {
      reportFile.writeText(report.toString(2))
    }
  }

  private fun cleanupIsolatedArtifacts(context: Context) {
    context.deleteSharedPreferences(ISOLATED_PREFS_NAME)
    context.deleteSharedPreferences(ISOLATED_ORPHAN_PREFS_NAME)
    context.deleteSharedPreferences(ISOLATED_SESSION_PREFS_NAME)
    context.getDatabasePath(ISOLATED_DB_NAME).delete()
    context.getDatabasePath(ISOLATED_ORPHAN_DB_NAME).delete()
    val ks = KeyStore.getInstance(AndroidVaultKeystore.ANDROID_KEYSTORE).apply { load(null) }
    if (ks.containsAlias(ISOLATED_KEY_ALIAS)) ks.deleteEntry(ISOLATED_KEY_ALIAS)
    if (ks.containsAlias(ISOLATED_ORPHAN_KEY_ALIAS)) ks.deleteEntry(ISOLATED_ORPHAN_KEY_ALIAS)
    if (ks.containsAlias(ISOLATED_SESSION_KEY_ALIAS)) ks.deleteEntry(ISOLATED_SESSION_KEY_ALIAS)
  }

  private fun derivePbkdf2Sha256(passphrase: String, salt: ByteArray): ByteArray {
    val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
    val spec = PBEKeySpec(passphrase.toCharArray(), salt, AndroidVaultKeystore.KDF_ITERATIONS, 256)
    return try {
      factory.generateSecret(spec).encoded
    } finally {
      spec.clearPassword()
    }
  }

  private fun hexToBytes(hex: String): ByteArray {
    val out = ByteArray(hex.length / 2)
    for (i in out.indices) {
      out[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
    }
    return out
  }

  private fun sha256File(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buf = ByteArray(8192)
      while (true) {
        val read = input.read(buf)
        if (read <= 0) break
        md.update(buf, 0, read)
      }
    }
    return md.digest().joinToString("") { String.format("%02x", it.toInt() and 0xff) }
  }

  companion object {
    private const val ORIGINAL_DB_NAME = "merchant_os.db"
    private const val ISOLATED_DB_NAME = "merchant_os_keystore_selftest.db"
    private const val ISOLATED_PREFS_NAME = "mx.merchantos.mobile.vault_meta_selftest"
    private const val ISOLATED_KEY_ALIAS = "mx.merchantos.mobile.vault_salt_wrapping_key_selftest_v1"
    private const val ISOLATED_ORPHAN_DB_NAME = "merchant_os_orphan_selftest.db"
    private const val ISOLATED_ORPHAN_PREFS_NAME = "mx.merchantos.mobile.vault_meta_orphan_selftest"
    private const val ISOLATED_ORPHAN_KEY_ALIAS = "mx.merchantos.mobile.vault_salt_wrapping_key_orphan_selftest_v1"
    private const val ISOLATED_SESSION_PREFS_NAME = "mx.merchantos.mobile.auth_session_selftest"
    private const val ISOLATED_SESSION_KEY_ALIAS = "mx.merchantos.mobile.auth_session_key_selftest_v1"
  }
}
