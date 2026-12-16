package mx.merchantos.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Arrays
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

class VaultKeystoreException(
  val code: String,
  override val message: String,
  cause: Throwable? = null,
) : Exception(message, cause)

data class NativeVaultStatus(
  val hasSalt: Boolean,
  val databaseFilePresent: Boolean,
  val databaseExists: Boolean,
  val databaseSizeBytes: Long,
  val kdfIterations: Int,
  val kdfVersion: Int,
)

/**
 * Pure Android Keystore-backed salt vault engine.
 * Parameterized by `prefsName` and `keyAlias` so isolated debug tests can verify hardware Keystore
 * persistence without ever touching production `merchant_os.db` or `mx.merchantos.mobile.vault_meta`.
 */
class AndroidVaultKeystore(
  private val context: Context,
  private val prefsName: String = DEFAULT_PREFS_NAME,
  private val keyAlias: String = DEFAULT_KEY_ALIAS,
) {

  fun getVaultStatus(dbName: String): NativeVaultStatus {
    synchronized(LOCK) {
      val prefs = getPrefs()
      val hasSalt = prefs.contains(PREF_SALT_CIPHERTEXT) && prefs.contains(PREF_SALT_IV)
      val dbFile = resolveDatabaseFile(dbName)
      val present = dbFile.exists()
      val sizeBytes = if (present) dbFile.length() else 0L
      return NativeVaultStatus(
        hasSalt = hasSalt,
        databaseFilePresent = present,
        databaseExists = present && sizeBytes > 0L,
        databaseSizeBytes = sizeBytes,
        kdfIterations = KDF_ITERATIONS,
        kdfVersion = KDF_VERSION,
      )
    }
  }

  fun getVaultSalt(): String? {
    synchronized(LOCK) {
      val prefs = getPrefs()
      val ctB64 = prefs.getString(PREF_SALT_CIPHERTEXT, null)
      val ivB64 = prefs.getString(PREF_SALT_IV, null)
      if (ctB64 == null && ivB64 == null) {
        return null
      }
      if (ctB64.isNullOrBlank() || ivB64.isNullOrBlank()) {
        throw VaultKeystoreException(
          "VAULT_SALT_CORRUPTED",
          "Metadatos de sal incompletos en almacenamiento seguro.",
        )
      }
      val saltHex = try {
        decryptSalt(ctB64, ivB64)
      } catch (e: Exception) {
        throw VaultKeystoreException(
          "VAULT_SALT_DECRYPT_FAILED",
          "No se pudo descifrar la sal persistida en Android Keystore.",
          e,
        )
      }
      if (!HEX_SALT_REGEX.matches(saltHex)) {
        throw VaultKeystoreException(
          "VAULT_SALT_CORRUPTED",
          "La sal recuperada de Keystore no tiene un formato hexadecimal válido.",
        )
      }
      return saltHex
    }
  }

  fun provisionVaultSaltIfAbsent(dbName: String): String {
    synchronized(LOCK) {
      val prefs = getPrefs()
      val existingCt = prefs.getString(PREF_SALT_CIPHERTEXT, null)
      val existingIv = prefs.getString(PREF_SALT_IV, null)

      // Idempotent: if salt already exists, return it — NEVER regenerate!
      if (existingCt != null || existingIv != null) {
        if (existingCt.isNullOrBlank() || existingIv.isNullOrBlank()) {
          throw VaultKeystoreException(
            "VAULT_SALT_CORRUPTED",
            "Metadatos de sal dañados; se bloquea regeneración para proteger la base de datos.",
          )
        }
        val existingSalt = try {
          decryptSalt(existingCt, existingIv)
        } catch (e: Exception) {
          throw VaultKeystoreException(
            "VAULT_SALT_DECRYPT_FAILED",
            "No se pudo descifrar la sal persistida en Android Keystore.",
            e,
          )
        }
        if (!HEX_SALT_REGEX.matches(existingSalt)) {
          throw VaultKeystoreException(
            "VAULT_SALT_CORRUPTED",
            "La sal persistida no es válida; se bloquea regeneración.",
          )
        }
        return existingSalt
      }

      // Critical data-protection guard: NEVER generate a new salt if a non-empty DB already exists!
      val dbFile = resolveDatabaseFile(dbName)
      if (dbFile.exists() && dbFile.length() > 0L) {
        throw VaultKeystoreException(
          "EXISTING_DB_WITHOUT_SALT",
          "Existe una base de datos local cifrada sin sal registrada en Android Keystore. " +
            "No se generará una sal nueva para evitar pérdida o sobrescritura de datos.",
        )
      }

      // First clean provisioning: generate 16-byte CSPRNG salt and seal with Android Keystore AES-256-GCM
      val saltBytes = ByteArray(SALT_BYTE_LENGTH)
      SecureRandom().nextBytes(saltBytes)
      val saltHex = bytesToLowerHex(saltBytes)

      val (ctB64, ivB64) = encryptSalt(saltHex)
      val committed = prefs.edit()
        .putString(PREF_SALT_CIPHERTEXT, ctB64)
        .putString(PREF_SALT_IV, ivB64)
        .putInt(PREF_KDF_ITERATIONS, KDF_ITERATIONS)
        .putInt(PREF_KDF_VERSION, KDF_VERSION)
        .commit()

      if (!committed) {
        throw VaultKeystoreException(
          "VAULT_SALT_PERSIST_FAILED",
          "No se pudo persistir la sal en el almacenamiento privado.",
        )
      }

      return saltHex
    }
  }

  private fun getPrefs() = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

  private fun resolveDatabaseFile(dbName: String): File {
    val cleanName = dbName.trim()
    require(cleanName.isNotEmpty() && !cleanName.contains('/') && !cleanName.contains("..")) {
      "Invalid database filename"
    }
    return context.getDatabasePath(cleanName)
  }

  private fun getOrCreateMasterKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existingKey = keyStore.getKey(keyAlias, null) as? SecretKey
    if (existingKey != null) {
      return existingKey
    }

    val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setRandomizedEncryptionRequired(true)
      .build()
    keyGenerator.init(spec)
    return keyGenerator.generateKey()
  }

  private fun encryptSalt(saltHex: String): Pair<String, String> {
    val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateMasterKey())
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(saltHex.toByteArray(Charsets.UTF_8))
    return Pair(
      Base64.encodeToString(ciphertext, Base64.NO_WRAP),
      Base64.encodeToString(iv, Base64.NO_WRAP),
    )
  }

  private fun decryptSalt(ciphertextB64: String, ivB64: String): String {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val masterKey = keyStore.getKey(keyAlias, null) as? SecretKey
      ?: throw IllegalStateException("Android Keystore master key missing")
    val iv = Base64.decode(ivB64, Base64.NO_WRAP)
    val ciphertext = Base64.decode(ciphertextB64, Base64.NO_WRAP)
    val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, masterKey, GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv))
    val plaintext = cipher.doFinal(ciphertext)
    return String(plaintext, Charsets.UTF_8)
  }

  private fun bytesToLowerHex(bytes: ByteArray): String {
    val sb = StringBuilder(bytes.size * 2)
    for (b in bytes) {
      sb.append(String.format("%02x", b.toInt() and 0xff))
    }
    return sb.toString()
  }

  companion object {
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val PRODUCTION_DB_NAME = "merchant_os.db"
    const val DEFAULT_KEY_ALIAS = "mx.merchantos.mobile.vault_salt_wrapping_key_v1"
    const val DEFAULT_PREFS_NAME = "mx.merchantos.mobile.vault_meta"
    const val DEMO_DB_NAME = "merchant_os_demo.db"
    const val DEMO_KEY_ALIAS = "mx.merchantos.mobile.vault_salt_wrapping_key_demo_v1"
    const val DEMO_PREFS_NAME = "mx.merchantos.mobile.vault_meta_demo"
    const val ACCEPTANCE_DB_NAME = "merchant_os_acceptance.db"
    const val ACCEPTANCE_KEY_ALIAS = "mx.merchantos.mobile.vault_salt_wrapping_key_acceptance_v1"
    const val ACCEPTANCE_PREFS_NAME = "mx.merchantos.mobile.vault_meta_acceptance"
    private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_TAG_LENGTH_BITS = 128
    private const val PREF_SALT_CIPHERTEXT = "vault_salt_ct_v1"
    private const val PREF_SALT_IV = "vault_salt_iv_v1"
    private const val PREF_KDF_ITERATIONS = "vault_kdf_iterations_v1"
    private const val PREF_KDF_VERSION = "vault_kdf_version_v1"
    private const val SALT_BYTE_LENGTH = 16
    const val KDF_ITERATIONS = 100_000
    const val KDF_VERSION = 1
    private val HEX_SALT_REGEX = Regex("^[0-9a-f]{32,}$")
    private val LOCK = Any()
  }
}

/**
 * Hardware-backed Android Keystore encrypted persistence for Bearer auth session payloads.
 * Uses strictly separate SharedPreferences and Keystore aliases for production vs DEBUG demo.
 * NEVER logs session tokens or stores them in plaintext.
 */
class AndroidSecureSessionStore(
  private val context: Context,
  private val prefsName: String,
  private val keyAlias: String,
) {
  fun save(payloadJson: String) {
    synchronized(SESSION_LOCK) {
      val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
      val iv = cipher.iv
      val ct = cipher.doFinal(payloadJson.toByteArray(Charsets.UTF_8))
      val ok = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        .edit()
        .putString(PREF_SESSION_CT, Base64.encodeToString(ct, Base64.NO_WRAP))
        .putString(PREF_SESSION_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
        .commit()
      if (!ok) {
        throw VaultKeystoreException("SESSION_PERSIST_FAILED", "No se pudo guardar la sesión cifrada.")
      }
    }
  }

  fun load(): String? {
    synchronized(SESSION_LOCK) {
      val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
      val ctB64 = prefs.getString(PREF_SESSION_CT, null)
      val ivB64 = prefs.getString(PREF_SESSION_IV, null)
      if (ctB64.isNullOrBlank() || ivB64.isNullOrBlank()) return null
      val ks = KeyStore.getInstance(AndroidVaultKeystore.ANDROID_KEYSTORE).apply { load(null) }
      val key = ks.getKey(keyAlias, null) as? SecretKey ?: return null
      val cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP)))
      val plain = cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP))
      return String(plain, Charsets.UTF_8)
    }
  }

  fun clear() {
    synchronized(SESSION_LOCK) {
      context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        .edit()
        .remove(PREF_SESSION_CT)
        .remove(PREF_SESSION_IV)
        .commit()
    }
  }

  private fun getOrCreateKey(): SecretKey {
    val ks = KeyStore.getInstance(AndroidVaultKeystore.ANDROID_KEYSTORE).apply { load(null) }
    val existing = ks.getKey(keyAlias, null) as? SecretKey
    if (existing != null) return existing
    val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, AndroidVaultKeystore.ANDROID_KEYSTORE)
    kg.init(
      KeyGenParameterSpec.Builder(
        keyAlias,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
        .build(),
    )
    return kg.generateKey()
  }

  companion object {
    const val PROD_SESSION_PREFS = "mx.merchantos.mobile.auth_session"
    const val PROD_SESSION_ALIAS = "mx.merchantos.mobile.auth_session_key_v1"
    const val DEMO_SESSION_PREFS = "mx.merchantos.mobile.auth_session_demo"
    const val DEMO_SESSION_ALIAS = "mx.merchantos.mobile.auth_session_key_demo_v1"
    const val ACCEPTANCE_SESSION_PREFS = "mx.merchantos.mobile.auth_session_acceptance"
    const val ACCEPTANCE_SESSION_ALIAS = "mx.merchantos.mobile.auth_session_key_acceptance_v1"
    private const val AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding"
    private const val PREF_SESSION_CT = "auth_session_ct_v1"
    private const val PREF_SESSION_IV = "auth_session_iv_v1"
    private val SESSION_LOCK = Any()
  }
}

/**
 * React Native bridge exposing strictly isolated production and DEBUG-only demo vaults
 * plus hardware-backed encrypted auth session persistence.
 */
class VaultKeystoreModule(
  reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val prodVault = AndroidVaultKeystore(
    context = reactContext,
    prefsName = AndroidVaultKeystore.DEFAULT_PREFS_NAME,
    keyAlias = AndroidVaultKeystore.DEFAULT_KEY_ALIAS,
  )

  private val demoVault = AndroidVaultKeystore(
    context = reactContext,
    prefsName = AndroidVaultKeystore.DEMO_PREFS_NAME,
    keyAlias = AndroidVaultKeystore.DEMO_KEY_ALIAS,
  )

  private val acceptanceVault = AndroidVaultKeystore(
    context = reactContext,
    prefsName = AndroidVaultKeystore.ACCEPTANCE_PREFS_NAME,
    keyAlias = AndroidVaultKeystore.ACCEPTANCE_KEY_ALIAS,
  )

  private val prodSessionStore = AndroidSecureSessionStore(
    context = reactContext,
    prefsName = AndroidSecureSessionStore.PROD_SESSION_PREFS,
    keyAlias = AndroidSecureSessionStore.PROD_SESSION_ALIAS,
  )

  private val demoSessionStore = AndroidSecureSessionStore(
    context = reactContext,
    prefsName = AndroidSecureSessionStore.DEMO_SESSION_PREFS,
    keyAlias = AndroidSecureSessionStore.DEMO_SESSION_ALIAS,
  )

  private val acceptanceSessionStore = AndroidSecureSessionStore(
    context = reactContext,
    prefsName = AndroidSecureSessionStore.ACCEPTANCE_SESSION_PREFS,
    keyAlias = AndroidSecureSessionStore.ACCEPTANCE_SESSION_ALIAS,
  )

  override fun getName(): String = NAME

  override fun getConstants(): MutableMap<String, Any> = hashMapOf(
    "isDebugBuild" to BuildConfig.DEBUG,
    "allowQaAcceptance" to BuildConfig.ALLOW_QA_ACCEPTANCE,
    "productionDbName" to AndroidVaultKeystore.PRODUCTION_DB_NAME,
    "demoDbName" to AndroidVaultKeystore.DEMO_DB_NAME,
    "acceptanceDbName" to AndroidVaultKeystore.ACCEPTANCE_DB_NAME,
  )

  @ReactMethod
  fun isDemoModeAllowed(promise: Promise) {
    promise.resolve(BuildConfig.ALLOW_QA_ACCEPTANCE)
  }

  @ReactMethod
  fun isAcceptanceModeAllowed(promise: Promise) {
    promise.resolve(BuildConfig.ALLOW_QA_ACCEPTANCE)
  }

  @ReactMethod
  fun getVaultStatus(dbName: String, promise: Promise) {
    if (dbName.trim() == AndroidVaultKeystore.DEMO_DB_NAME || dbName.trim() == AndroidVaultKeystore.ACCEPTANCE_DB_NAME) {
      promise.reject(
        "VAULT_NAMESPACE_MISMATCH",
        "Las bases aisladas demo/aceptación deben consultarse exclusivamente mediante su interfaz dedicada.",
      )
      return
    }
    try {
      promise.resolve(statusToWritableMap(prodVault.getVaultStatus(dbName)))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_STATUS_ERROR", "No se pudo inspeccionar el estado de la bóveda local.", e)
    }
  }

  @ReactMethod
  fun getVaultSalt(promise: Promise) {
    try {
      promise.resolve(prodVault.getVaultSalt())
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_DECRYPT_FAILED", "No se pudo descifrar la sal persistida en Android Keystore.", e)
    }
  }

  @ReactMethod
  fun provisionVaultSaltIfAbsent(dbName: String, promise: Promise) {
    if (dbName.trim() == AndroidVaultKeystore.DEMO_DB_NAME || dbName.trim() == AndroidVaultKeystore.ACCEPTANCE_DB_NAME) {
      promise.reject(
        "VAULT_NAMESPACE_MISMATCH",
        "Las bases aisladas demo/aceptación no pueden aprovisionarse en el espacio de llaves de producción.",
      )
      return
    }
    try {
      promise.resolve(prodVault.provisionVaultSaltIfAbsent(dbName))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_PROVISION_FAILED", "Error al aprovisionar la sal criptográfica en Android Keystore.", e)
    }
  }

  @ReactMethod
  fun getDemoVaultStatus(dbName: String, promise: Promise) {
    if (!BuildConfig.DEBUG) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El entorno de pruebas está deshabilitado en compilaciones RELEASE.")
      return
    }
    if (dbName.trim() != AndroidVaultKeystore.DEMO_DB_NAME) {
      promise.reject(
        "DEMO_ISOLATION_VIOLATION",
        "El entorno demo no puede acceder ni inspeccionar la base original.",
      )
      return
    }
    try {
      promise.resolve(statusToWritableMap(demoVault.getVaultStatus(AndroidVaultKeystore.DEMO_DB_NAME)))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_STATUS_ERROR", "No se pudo inspeccionar el estado de la bóveda demo.", e)
    }
  }

  @ReactMethod
  fun getDemoVaultSalt(promise: Promise) {
    if (!BuildConfig.DEBUG) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El entorno de pruebas está deshabilitado en compilaciones RELEASE.")
      return
    }
    try {
      promise.resolve(demoVault.getVaultSalt())
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_DECRYPT_FAILED", "No se pudo descifrar la sal de Tienda Demo en Android Keystore.", e)
    }
  }

  @ReactMethod
  fun provisionDemoVaultSaltIfAbsent(dbName: String, promise: Promise) {
    if (!BuildConfig.DEBUG) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El entorno de pruebas está deshabilitado en compilaciones RELEASE.")
      return
    }
    if (dbName.trim() != AndroidVaultKeystore.DEMO_DB_NAME) {
      promise.reject(
        "DEMO_ISOLATION_VIOLATION",
        "El entorno demo no puede aprovisionar ni modificar la base original.",
      )
      return
    }
    try {
      promise.resolve(demoVault.provisionVaultSaltIfAbsent(AndroidVaultKeystore.DEMO_DB_NAME))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_PROVISION_FAILED", "Error al aprovisionar la sal criptográfica de Tienda Demo.", e)
    }
  }

  @ReactMethod
  fun getAcceptanceVaultStatus(dbName: String, promise: Promise) {
    if (!BuildConfig.ALLOW_QA_ACCEPTANCE) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El perfil de aceptación QA está deshabilitado en RELEASE.")
      return
    }
    if (dbName.trim() != AndroidVaultKeystore.ACCEPTANCE_DB_NAME) {
      promise.reject(
        "DEMO_ISOLATION_VIOLATION",
        "El perfil de aceptación QA solo puede operar sobre merchant_os_acceptance.db.",
      )
      return
    }
    try {
      promise.resolve(statusToWritableMap(acceptanceVault.getVaultStatus(AndroidVaultKeystore.ACCEPTANCE_DB_NAME)))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_STATUS_ERROR", "No se pudo inspeccionar el estado de la bóveda QA.", e)
    }
  }

  @ReactMethod
  fun getAcceptanceVaultSalt(promise: Promise) {
    if (!BuildConfig.ALLOW_QA_ACCEPTANCE) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El perfil de aceptación QA está deshabilitado en RELEASE.")
      return
    }
    try {
      promise.resolve(acceptanceVault.getVaultSalt())
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_DECRYPT_FAILED", "No se pudo descifrar la sal QA en Android Keystore.", e)
    }
  }

  @ReactMethod
  fun provisionAcceptanceVaultSaltIfAbsent(dbName: String, promise: Promise) {
    if (!BuildConfig.ALLOW_QA_ACCEPTANCE) {
      promise.reject("DEMO_DISABLED_IN_RELEASE", "El perfil de aceptación QA está deshabilitado en RELEASE.")
      return
    }
    if (dbName.trim() != AndroidVaultKeystore.ACCEPTANCE_DB_NAME) {
      promise.reject(
        "DEMO_ISOLATION_VIOLATION",
        "El perfil de aceptación QA no puede aprovisionar ni modificar otras bases.",
      )
      return
    }
    try {
      promise.resolve(acceptanceVault.provisionVaultSaltIfAbsent(AndroidVaultKeystore.ACCEPTANCE_DB_NAME))
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("VAULT_SALT_PROVISION_FAILED", "Error al aprovisionar la sal criptográfica QA.", e)
    }
  }

  private fun resolveSessionStore(profile: String): AndroidSecureSessionStore {
    return when (profile.trim().lowercase()) {
      "production" -> prodSessionStore
      "demo" -> {
        if (!BuildConfig.DEBUG) {
          throw VaultKeystoreException(
            "DEMO_DISABLED_IN_RELEASE",
            "Las sesiones demo están deshabilitadas en compilaciones RELEASE.",
          )
        }
        demoSessionStore
      }
      "acceptance" -> {
        if (!BuildConfig.ALLOW_QA_ACCEPTANCE) {
          throw VaultKeystoreException(
            "DEMO_DISABLED_IN_RELEASE",
            "Las sesiones QA están deshabilitadas en compilaciones RELEASE.",
          )
        }
        acceptanceSessionStore
      }
      else -> throw VaultKeystoreException("INVALID_PROFILE", "Perfil de sesión inválido.")
    }
  }

  @ReactMethod
  fun saveEncryptedSession(profile: String, sessionJson: String, promise: Promise) {
    try {
      resolveSessionStore(profile).save(sessionJson)
      promise.resolve(true)
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("SESSION_PERSIST_FAILED", "No se pudo cifrar y guardar la sesión.", e)
    }
  }

  @ReactMethod
  fun loadEncryptedSession(profile: String, promise: Promise) {
    try {
      promise.resolve(resolveSessionStore(profile).load())
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      // If Keystore key was invalidated, return null safely rather than crashing boot
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun clearEncryptedSession(profile: String, promise: Promise) {
    try {
      resolveSessionStore(profile).clear()
      promise.resolve(true)
    } catch (e: VaultKeystoreException) {
      promise.reject(e.code, e.message, e)
    } catch (e: Exception) {
      promise.reject("SESSION_CLEAR_FAILED", "No se pudo eliminar la sesión cifrada.", e)
    }
  }

  private val kdfExecutor = Executors.newSingleThreadExecutor()

  private fun hexToBytes(hex: String): ByteArray {
    val clean = hex.trim().lowercase()
    require(clean.length >= 32 && clean.length % 2 == 0) { "Invalid salt hex length" }
    val out = ByteArray(clean.length / 2)
    for (i in out.indices) {
      val hi = Character.digit(clean[i * 2], 16)
      val lo = Character.digit(clean[i * 2 + 1], 16)
      require(hi >= 0 && lo >= 0) { "Invalid hex character in salt" }
      out[i] = ((hi shl 4) or lo).toByte()
    }
    return out
  }

  private fun bytesToHex(bytes: ByteArray): String {
    val sb = StringBuilder(bytes.size * 2)
    for (b in bytes) {
      sb.append(String.format("%02x", b.toInt() and 0xff))
    }
    return sb.toString()
  }

  private fun computePbkdf2Sha256Hex(
    passphrase: String,
    saltHex: String,
    iterations: Int,
    keyLengthBytes: Int,
  ): String {
    require(iterations >= 10_000) { "PBKDF2 iterations must be >= 10,000" }
    require(keyLengthBytes in 16..64) { "PBKDF2 keyLengthBytes out of range" }
    val saltBytes = hexToBytes(saltHex)
    val chars = passphrase.toCharArray()
    val spec = PBEKeySpec(chars, saltBytes, iterations, keyLengthBytes * 8)
    var derived: ByteArray? = null
    try {
      val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
      derived = factory.generateSecret(spec).encoded
      return bytesToHex(derived)
    } finally {
      spec.clearPassword()
      Arrays.fill(chars, '\u0000')
      if (derived != null) {
        Arrays.fill(derived, 0.toByte())
      }
    }
  }

  /**
   * Native Android JCA/Conscrypt RFC 2898 PBKDF2-HMAC-SHA256 on a background thread.
   * Preserves full 100,000-round strength while completing in ~30-150ms without blocking JS/UI.
   */
  @ReactMethod
  fun derivePbkdf2Sha256(
    passphrase: String,
    saltHex: String,
    iterations: Int,
    keyLengthBytes: Int,
    promise: Promise,
  ) {
    kdfExecutor.execute {
      try {
        val derivedHex = computePbkdf2Sha256Hex(passphrase, saltHex, iterations, keyLengthBytes)
        promise.resolve(derivedHex)
      } catch (e: Exception) {
        promise.reject("KDF_DERIVATION_FAILED", "No se pudo derivar la clave criptográfica local.", e)
      }
    }
  }

  /**
   * Native synchronous PBKDF2-HMAC-SHA256 (~35ms for 100k rounds on ARM64) for local PIN hashing/verification.
   */
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun derivePbkdf2Sha256Sync(
    passphrase: String,
    saltHex: String,
    iterations: Int,
    keyLengthBytes: Int,
  ): String {
    return computePbkdf2Sha256Hex(passphrase, saltHex, iterations, keyLengthBytes)
  }

  private fun statusToWritableMap(s: NativeVaultStatus) =
    Arguments.createMap().apply {
      putBoolean("hasSalt", s.hasSalt)
      putBoolean("databaseFilePresent", s.databaseFilePresent)
      putBoolean("databaseExists", s.databaseExists)
      putDouble("databaseSizeBytes", s.databaseSizeBytes.toDouble())
      putInt("kdfIterations", s.kdfIterations)
      putInt("kdfVersion", s.kdfVersion)
    }

  companion object {
    const val NAME = "VaultKeystore"
  }
}
