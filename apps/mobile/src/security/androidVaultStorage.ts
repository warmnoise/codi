import { NativeModules, Platform } from 'react-native';
import {
  ACCEPTANCE_DB_NAME,
  DEMO_DB_NAME,
  PRODUCTION_DB_NAME,
  VaultError,
  type VaultProfile,
  type VaultStatus,
  type VaultStorageAdapter,
} from './vaultLifecycle';

export interface PersistedAuthSession {
  token: string;
  sessionId: string;
  userId: string;
  email: string;
  role: 'OWNER' | 'CASHIER';
  storeId: string;
  expSec: number;
  apiBaseUrl: string;
}

export interface AuthSessionStorageAdapter {
  saveSession(session: PersistedAuthSession): Promise<void>;
  loadSession(): Promise<PersistedAuthSession | null>;
  clearSession(): Promise<void>;
}

interface NativeVaultKeystoreSpec {
  isDebugBuild?: boolean;
  isDemoModeAllowed(): Promise<boolean>;
  getVaultStatus(dbName: string): Promise<VaultStatus>;
  getVaultSalt(): Promise<string | null>;
  provisionVaultSaltIfAbsent(dbName: string): Promise<string>;
  getDemoVaultStatus(dbName: string): Promise<VaultStatus>;
  getDemoVaultSalt(): Promise<string | null>;
  provisionDemoVaultSaltIfAbsent(dbName: string): Promise<string>;
  getAcceptanceVaultStatus(dbName: string): Promise<VaultStatus>;
  getAcceptanceVaultSalt(): Promise<string | null>;
  provisionAcceptanceVaultSaltIfAbsent(dbName: string): Promise<string>;
  saveEncryptedSession(profile: string, sessionJson: string): Promise<boolean>;
  loadEncryptedSession(profile: string): Promise<string | null>;
  clearEncryptedSession(profile: string): Promise<boolean>;
  derivePbkdf2Sha256?(
    passphrase: string,
    saltHex: string,
    iterations: number,
    keyLengthBytes: number,
  ): Promise<string>;
  derivePbkdf2Sha256Sync?(
    passphrase: string,
    saltHex: string,
    iterations: number,
    keyLengthBytes: number,
  ): string;
}

/**
 * Registers Android's native Conscrypt/JCA PBKDF2-HMAC-SHA256 implementation into the domain
 * crypto provider so 100,000-round local PIN hashing/verification runs in ~35ms instead of ~50s.
 */
export function registerNativeAndroidPbkdf2Provider(
  registerFn: (
    impl: ((passphrase: string, saltHex: string, iterations: number, keyLengthBytes: number) => string) | null,
  ) => void,
): boolean {
  try {
    const mod = NativeModules?.VaultKeystore as NativeVaultKeystoreSpec | undefined;
    if (mod && typeof mod.derivePbkdf2Sha256Sync === 'function') {
      registerFn((passphrase, saltHex, iterations, keyLengthBytes) =>
        mod.derivePbkdf2Sha256Sync!(passphrase, saltHex, iterations, keyLengthBytes),
      );
      return true;
    }
  } catch {
    // Fallback cleanly to portable pure-JS PBKDF2
  }
  return false;
}

/**
 * Native background-thread PBKDF2-HMAC-SHA256 helper for vault key derivation (100,000 rounds).
 * Returns null if native module is unavailable so caller can fall back deterministically.
 */
export async function deriveNativeAndroidPbkdf2Sha256(params: {
  passphrase: string;
  saltHex: string;
  iterations: number;
  keyLengthBytes: number;
}): Promise<string | null> {
  try {
    const mod = NativeModules?.VaultKeystore as NativeVaultKeystoreSpec | undefined;
    if (mod && typeof mod.derivePbkdf2Sha256 === 'function') {
      const hex = await mod.derivePbkdf2Sha256(
        params.passphrase,
        params.saltHex,
        params.iterations,
        params.keyLengthBytes,
      );
      if (typeof hex === 'string' && hex.length === params.keyLengthBytes * 2 && /^[0-9a-f]+$/.test(hex)) {
        return hex;
      }
    }
  } catch {
    // Fallback handled by caller
  }
  return null;
}

function getNativeVaultKeystore(): NativeVaultKeystoreSpec {
  const mod = NativeModules?.VaultKeystore as NativeVaultKeystoreSpec | undefined;
  if (!mod) {
    throw new VaultError(
      'NATIVE_KEYSTORE_UNAVAILABLE',
      Platform.OS === 'android'
        ? 'El módulo nativo Android Keystore (VaultKeystore) no está disponible. Recompila e instala el APK actualizado.'
        : 'Almacenamiento seguro nativo de sal no disponible en esta plataforma.',
    );
  }
  return mod;
}

/**
 * Checks native Android `BuildConfig.DEBUG` to guarantee Demo mode is strictly disabled in RELEASE.
 */
export async function isNativeDebugDemoAllowed(): Promise<boolean> {
  try {
    const mod = NativeModules?.VaultKeystore as NativeVaultKeystoreSpec | undefined;
    if (!mod || typeof mod.isDemoModeAllowed !== 'function') {
      return false;
    }
    return Boolean(await mod.isDemoModeAllowed());
  } catch {
    return false;
  }
}

/**
 * Production React Native adapter backed by `VaultKeystoreModule.kt` (Android Keystore AES-256-GCM).
 * Strictly isolated to `merchant_os.db`. Never falls back to ephemeral in-memory salts.
 */
export function createAndroidVaultStorage(): VaultStorageAdapter {
  return {
    async getVaultStatus(dbName: string): Promise<VaultStatus> {
      return getNativeVaultKeystore().getVaultStatus(dbName);
    },
    async getVaultSalt(): Promise<string | null> {
      return getNativeVaultKeystore().getVaultSalt();
    },
    async provisionVaultSaltIfAbsent(dbName: string): Promise<string> {
      return getNativeVaultKeystore().provisionVaultSaltIfAbsent(dbName);
    },
  };
}

/**
 * DEBUG-only Demo React Native adapter backed by dedicated Keystore alias & SharedPreferences
 * (`mx.merchantos.mobile.vault_meta_demo`). Hard-blocks any access to `merchant_os.db`.
 */
export function createAndroidDemoVaultStorage(): VaultStorageAdapter {
  const assertDemoDb = (dbName: string) => {
    const clean = dbName.trim();
    if (clean === PRODUCTION_DB_NAME || clean !== DEMO_DB_NAME) {
      throw new VaultError(
        'DEMO_ISOLATION_VIOLATION',
        'El entorno demo no puede abrir ni modificar la base original merchant_os.db.',
      );
    }
  };

  return {
    async getVaultStatus(dbName: string): Promise<VaultStatus> {
      assertDemoDb(dbName);
      return getNativeVaultKeystore().getDemoVaultStatus(DEMO_DB_NAME);
    },
    async getVaultSalt(): Promise<string | null> {
      return getNativeVaultKeystore().getDemoVaultSalt();
    },
    async provisionVaultSaltIfAbsent(dbName: string): Promise<string> {
      assertDemoDb(dbName);
      return getNativeVaultKeystore().provisionDemoVaultSaltIfAbsent(DEMO_DB_NAME);
    },
  };
}

/**
 * QA-only isolated Acceptance adapter backed by dedicated Keystore alias & SharedPreferences
 * (`mx.merchantos.mobile.vault_meta_acceptance`). Strictly blocks `merchant_os.db` and `merchant_os_demo.db`.
 */
export function createAndroidAcceptanceVaultStorage(): VaultStorageAdapter {
  const assertAcceptanceDb = (dbName: string) => {
    const clean = dbName.trim();
    if (clean === PRODUCTION_DB_NAME || clean === DEMO_DB_NAME || clean !== ACCEPTANCE_DB_NAME) {
      throw new VaultError(
        'DEMO_ISOLATION_VIOLATION',
        'El perfil de aceptación QA solo puede operar sobre merchant_os_acceptance.db.',
      );
    }
  };

  return {
    async getVaultStatus(dbName: string): Promise<VaultStatus> {
      assertAcceptanceDb(dbName);
      return getNativeVaultKeystore().getAcceptanceVaultStatus(ACCEPTANCE_DB_NAME);
    },
    async getVaultSalt(): Promise<string | null> {
      return getNativeVaultKeystore().getAcceptanceVaultSalt();
    },
    async provisionVaultSaltIfAbsent(dbName: string): Promise<string> {
      assertAcceptanceDb(dbName);
      return getNativeVaultKeystore().provisionAcceptanceVaultSaltIfAbsent(ACCEPTANCE_DB_NAME);
    },
  };
}

/**
 * Hardware-backed Android Keystore persistence for authenticated sessions, strictly separated
 * by profile (`production` vs `demo`). Never falls back to plaintext storage.
 */
export function createAndroidAuthSessionStorage(profile: VaultProfile): AuthSessionStorageAdapter {
  return {
    async saveSession(session: PersistedAuthSession): Promise<void> {
      await getNativeVaultKeystore().saveEncryptedSession(profile, JSON.stringify(session));
    },
    async loadSession(): Promise<PersistedAuthSession | null> {
      const raw = await getNativeVaultKeystore().loadEncryptedSession(profile);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as Partial<PersistedAuthSession>;
        if (
          typeof parsed.token === 'string' &&
          typeof parsed.userId === 'string' &&
          typeof parsed.email === 'string' &&
          (parsed.role === 'OWNER' || parsed.role === 'CASHIER') &&
          typeof parsed.storeId === 'string' &&
          typeof parsed.sessionId === 'string' &&
          typeof parsed.expSec === 'number'
        ) {
          return parsed as PersistedAuthSession;
        }
        return null;
      } catch {
        return null;
      }
    },
    async clearSession(): Promise<void> {
      await getNativeVaultKeystore().clearEncryptedSession(profile);
    },
  };
}
