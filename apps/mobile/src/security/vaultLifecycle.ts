import {
  deriveKeyPbkdf2Sha256,
  type SqliteExecutor,
} from '../../../../packages/domain/src/mobile.ts';

export const PRODUCTION_DB_NAME = 'merchant_os.db';
export const DEMO_DB_NAME = 'merchant_os_demo.db';
export const ACCEPTANCE_DB_NAME = 'merchant_os_acceptance.db';
export const VAULT_PBKDF2_ITERATIONS = 100_000;
export const VAULT_KEY_LENGTH_BYTES = 32;
export const VAULT_MIN_PASSPHRASE_LENGTH = 12;
export const VAULT_SALT_HEX_REGEX = /^[0-9a-f]{32,}$/;

export type VaultProfile = 'production' | 'demo' | 'acceptance';

export type VaultErrorCode =
  | 'INVALID_PASSPHRASE_POLICY'
  | 'INVALID_SALT_FORMAT'
  | 'NATIVE_KEYSTORE_UNAVAILABLE'
  | 'EXISTING_DB_WITHOUT_SALT'
  | 'EXISTING_DB_UNEXPECTED_STATE'
  | 'VAULT_SALT_CORRUPTED'
  | 'WRONG_PASSPHRASE_OR_KEY'
  | 'DATABASE_OPEN_FAILED'
  | 'SCHEMA_INIT_FAILED'
  | 'STORE_BOOTSTRAP_REQUIRED'
  | 'STORE_BOOTSTRAP_FAILED'
  | 'UNLOCK_IN_PROGRESS'
  | 'DEMO_DISABLED_IN_RELEASE'
  | 'DEMO_ISOLATION_VIOLATION';

export class VaultError extends Error {
  readonly code: VaultErrorCode;
  constructor(code: VaultErrorCode, message: string) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

export interface VaultStatus {
  hasSalt: boolean;
  databaseFilePresent: boolean;
  databaseExists: boolean;
  databaseSizeBytes: number;
  kdfIterations?: number;
  kdfVersion?: number;
}

export interface VaultStorageAdapter {
  getVaultStatus(dbName: string): Promise<VaultStatus>;
  getVaultSalt(): Promise<string | null>;
  provisionVaultSaltIfAbsent(dbName: string): Promise<string>;
}

export interface ResolvedVaultSalt {
  saltHex: string;
  isFirstProvision: boolean;
  status: VaultStatus;
}

/**
 * Detects SQLCipher key/HMAC failures without exposing cryptographic internals.
 */
export function isSqlCipherAuthFailure(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /hmac check failed|file is not a database|not a database|sqlite_notadb|code 26|wrong key|sqlcipher.*key/i.test(
    msg,
  );
}

/**
 * Maps any internal/native error into a safe Spanish user message without leaking
 * passphrases, PINs, salts, or derived keys.
 */
export function formatSafeVaultErrorMessage(err: unknown): string {
  if (err instanceof VaultError) {
    return err.message;
  }
  if (isSqlCipherAuthFailure(err)) {
    return 'Frase secreta incorrecta o clave incompatible con la base de datos cifrada. No se sobrescribieron datos.';
  }
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (code === 'DEMO_DISABLED_IN_RELEASE') {
    return 'El entorno de pruebas está deshabilitado en compilaciones RELEASE.';
  }
  if (code === 'DEMO_ISOLATION_VIOLATION') {
    return 'Bloqueo de seguridad: el entorno demo no puede abrir ni modificar la base original.';
  }
  if (code === 'EXISTING_DB_WITHOUT_SALT') {
    return 'Se detectó una base de datos local cifrada sin sal registrada en Android Keystore. No se generará una sal nueva para proteger tus datos.';
  }
  if (code === 'VAULT_SALT_CORRUPTED' || code === 'VAULT_SALT_DECRYPT_FAILED') {
    return 'No se pudo recuperar la sal criptográfica desde Android Keystore. La base local no fue modificada.';
  }
  return 'No se pudo inicializar la bóveda local cifrada. Verifica tu frase secreta y vuelve a intentar.';
}

/**
 * Hard isolation guard ensuring the DEBUG-only demo environment can NEVER open, modify,
 * overwrite, or migrate `merchant_os.db`, and can NEVER run in RELEASE builds.
 */
export function assertVaultProfileIsolation(params: {
  profile?: VaultProfile;
  dbName: string;
  isDebugBuild?: boolean;
}): void {
  const cleanDb = params.dbName.trim();
  if (params.profile === 'demo') {
    if (!params.isDebugBuild) {
      throw new VaultError(
        'DEMO_DISABLED_IN_RELEASE',
        'El entorno de pruebas está deshabilitado en compilaciones RELEASE.',
      );
    }
    if (cleanDb === PRODUCTION_DB_NAME || cleanDb !== DEMO_DB_NAME) {
      throw new VaultError(
        'DEMO_ISOLATION_VIOLATION',
        'El entorno demo solo puede operar sobre merchant_os_demo.db y nunca sobre merchant_os.db.',
      );
    }
  }
  if (params.profile === 'acceptance') {
    if (!params.isDebugBuild) {
      throw new VaultError(
        'DEMO_DISABLED_IN_RELEASE',
        'El perfil de aceptación QA está deshabilitado en compilaciones RELEASE.',
      );
    }
    if (cleanDb === PRODUCTION_DB_NAME || cleanDb === DEMO_DB_NAME || cleanDb !== ACCEPTANCE_DB_NAME) {
      throw new VaultError(
        'DEMO_ISOLATION_VIOLATION',
        'El perfil de aceptación QA solo puede operar sobre merchant_os_acceptance.db.',
      );
    }
  }
}

/**
 * Resolves the persistent vault salt from secure storage or provisions one ONLY on a clean install.
 * NEVER regenerates a salt if a salt already exists OR if a non-empty database file already exists.
 */
export async function resolveOrProvisionVaultSalt(params: {
  storage: VaultStorageAdapter;
  dbName: string;
  injectedSaltHex?: string;
  profile?: VaultProfile;
  isDebugBuild?: boolean;
}): Promise<ResolvedVaultSalt> {
  assertVaultProfileIsolation({
    profile: params.profile,
    dbName: params.dbName,
    isDebugBuild: params.isDebugBuild,
  });
  const status = await params.storage.getVaultStatus(params.dbName);

  if (params.injectedSaltHex !== undefined) {
    const clean = params.injectedSaltHex.trim().toLowerCase();
    if (!VAULT_SALT_HEX_REGEX.test(clean)) {
      throw new VaultError(
        'INVALID_SALT_FORMAT',
        'La sal proporcionada no tiene un formato hexadecimal seguro (>= 16 bytes).',
      );
    }
    return {
      saltHex: clean,
      isFirstProvision: !status.databaseExists,
      status,
    };
  }

  if (status.hasSalt) {
    const existingSalt = await params.storage.getVaultSalt();
    if (!existingSalt || !VAULT_SALT_HEX_REGEX.test(existingSalt)) {
      throw new VaultError(
        'VAULT_SALT_CORRUPTED',
        'La sal persistida en Android Keystore está dañada o ilegible. Se bloquea la regeneración para proteger la base local.',
      );
    }
    return {
      saltHex: existingSalt,
      isFirstProvision: !status.databaseExists,
      status,
    };
  }

  // CRITICAL GUARD (Phase B & C): Refuse to generate a new salt if merchant_os.db already exists!
  if (status.databaseExists || status.databaseSizeBytes > 0) {
    throw new VaultError(
      'EXISTING_DB_WITHOUT_SALT',
      'Se detectó una base de datos local cifrada sin sal registrada en Android Keystore. ' +
        'No se generará una sal nueva ni se sobrescribirá la base existente.',
    );
  }

  const provisioned = await params.storage.provisionVaultSaltIfAbsent(params.dbName);
  if (!VAULT_SALT_HEX_REGEX.test(provisioned)) {
    throw new VaultError(
      'VAULT_SALT_CORRUPTED',
      'El módulo seguro devolvió una sal con formato inválido.',
    );
  }

  return {
    saltHex: provisioned,
    isFirstProvision: true,
    status,
  };
}

/**
 * Deterministically derives the 256-bit SQLCipher key using PBKDF2-HMAC-SHA256 (100,000 rounds).
 * Parameters are fixed and never weakened.
 */
export function deriveVaultEncryptionKey(passphrase: string, saltHex: string): string {
  if (passphrase.length < VAULT_MIN_PASSPHRASE_LENGTH) {
    throw new VaultError(
      'INVALID_PASSPHRASE_POLICY',
      `La frase secreta de cifrado local debe tener al menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
    );
  }
  const cleanSalt = saltHex.trim().toLowerCase();
  if (!VAULT_SALT_HEX_REGEX.test(cleanSalt)) {
    throw new VaultError(
      'INVALID_SALT_FORMAT',
      'La sal criptográfica debe tener al menos 16 bytes en formato hexadecimal.',
    );
  }
  return deriveKeyPbkdf2Sha256({
    passphrase,
    saltHex: cleanSalt,
    iterations: VAULT_PBKDF2_ITERATIONS,
    keyLengthBytes: VAULT_KEY_LENGTH_BYTES,
  });
}

export interface DatabaseProbeState {
  tableCount: number;
  hasStoresTable: boolean;
  storeCount: number;
}

/**
 * Forces SQLCipher page-1 decryption & HMAC verification via a read-only sqlite_master probe
 * BEFORE any schema DDL or bootstrap executes.
 */
export function probeDatabaseState(db: SqliteExecutor): DatabaseProbeState {
  let tableCountRow: { cnt: number } | undefined;
  try {
    tableCountRow = db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table'`,
    );
  } catch (err) {
    if (isSqlCipherAuthFailure(err)) {
      throw new VaultError(
        'WRONG_PASSPHRASE_OR_KEY',
        'Frase secreta incorrecta o clave incompatible con la base de datos cifrada. No se modificó ningún dato.',
      );
    }
    throw new VaultError(
      'DATABASE_OPEN_FAILED',
      'No se pudo validar la lectura de la base de datos local cifrada.',
    );
  }

  const tableCount = Number(tableCountRow?.cnt ?? 0);
  const storesTableRow = db.get<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stores'`,
  );
  const hasStoresTable = Boolean(storesTableRow?.name);
  let storeCount = 0;
  if (hasStoresTable) {
    const cntRow = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM stores`);
    storeCount = Number(cntRow?.cnt ?? 0);
  }

  return { tableCount, hasStoresTable, storeCount };
}

export interface UnlockVaultResult<T extends SqliteExecutor> {
  db: T;
  isExistingStore: boolean;
  probe: DatabaseProbeState;
  status: VaultStatus;
}

/**
 * End-to-end atomic vault unlock orchestration:
 * 1. Resolves/provisions persistent Keystore salt (refuses if DB exists without salt).
 * 2. Derives deterministic PBKDF2-HMAC-SHA256 (100k rounds) SQLCipher key.
 * 3. Opens SQLCipher DB and runs read-only HMAC verification probe BEFORE any DDL/bootstrap.
 * 4. Refuses to treat an unexpected non-empty 0-table DB as a clean install.
 * 5. Runs schema init + optional bootstrap ONLY when verified safe.
 * 6. Always closes the DB handle if ANY step fails (zero leaked connections).
 */
export async function unlockEncryptedVault<T extends SqliteExecutor>(params: {
  dbName: string;
  passphrase: string;
  dbEncryptionKeyOverride?: string;
  injectedSaltHex?: string;
  profile?: VaultProfile;
  isDebugBuild?: boolean;
  storage: VaultStorageAdapter;
  deriveKeyAsync?: (input: {
    passphrase: string;
    saltHex: string;
    iterations: number;
    keyLengthBytes: number;
  }) => Promise<string | null>;
  openDb: (config: { name: string; encryptionKey: string }) => T;
  onUnlocked: (ctx: {
    db: T;
    isExistingStore: boolean;
    probe: DatabaseProbeState;
    status: VaultStatus;
  }) => void;
}): Promise<UnlockVaultResult<T>> {
  assertVaultProfileIsolation({
    profile: params.profile,
    dbName: params.dbName,
    isDebugBuild: params.isDebugBuild,
  });
  let effectiveKey: string;
  let status: VaultStatus;

  if (params.dbEncryptionKeyOverride) {
    if (params.dbEncryptionKeyOverride.length < 16) {
      throw new VaultError(
        'INVALID_PASSPHRASE_POLICY',
        'La clave de cifrado inyectada debe tener al menos 16 caracteres.',
      );
    }
    status = await params.storage.getVaultStatus(params.dbName);
    effectiveKey = params.dbEncryptionKeyOverride;
  } else {
    const resolved = await resolveOrProvisionVaultSalt({
      storage: params.storage,
      dbName: params.dbName,
      injectedSaltHex: params.injectedSaltHex,
      profile: params.profile,
      isDebugBuild: params.isDebugBuild,
    });
    status = resolved.status;
    if (params.passphrase.length < VAULT_MIN_PASSPHRASE_LENGTH) {
      throw new VaultError(
        'INVALID_PASSPHRASE_POLICY',
        `La frase secreta de cifrado local debe tener al menos ${VAULT_MIN_PASSPHRASE_LENGTH} caracteres.`,
      );
    }
    const cleanSalt = resolved.saltHex.trim().toLowerCase();
    const nativeDerived = params.deriveKeyAsync
      ? await params.deriveKeyAsync({
          passphrase: params.passphrase,
          saltHex: cleanSalt,
          iterations: VAULT_PBKDF2_ITERATIONS,
          keyLengthBytes: VAULT_KEY_LENGTH_BYTES,
        })
      : null;
    effectiveKey = nativeDerived ?? deriveVaultEncryptionKey(params.passphrase, cleanSalt);
  }

  let db: T | null = null;
  try {
    try {
      db = params.openDb({ name: params.dbName, encryptionKey: effectiveKey });
    } catch (openErr) {
      if (isSqlCipherAuthFailure(openErr)) {
        throw new VaultError(
          'WRONG_PASSPHRASE_OR_KEY',
          'Frase secreta incorrecta o clave incompatible con la base de datos cifrada. No se modificó ningún dato.',
        );
      }
      throw new VaultError(
        'DATABASE_OPEN_FAILED',
        'No se pudo abrir la base de datos local cifrada.',
      );
    }

    // Mandatory read-only SQLCipher HMAC check BEFORE any DDL or bootstrap!
    const probe = probeDatabaseState(db);

    // Phase C Rule #6: Never blindly treat a pre-existing non-empty file with 0 tables as a fresh install
    if (status.databaseExists && status.databaseSizeBytes > 0 && probe.tableCount === 0) {
      throw new VaultError(
        'EXISTING_DB_UNEXPECTED_STATE',
        'La base de datos existente no contiene tablas esperadas. Se detuvo la inicialización para evitar sobrescritura.',
      );
    }

    const isExistingStore = probe.hasStoresTable && probe.storeCount > 0;
    params.onUnlocked({ db, isExistingStore, probe, status });

    return { db, isExistingStore, probe, status };
  } catch (err) {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore close error during failure cleanup
      }
    }
    throw err;
  }
}
