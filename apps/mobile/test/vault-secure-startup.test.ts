import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NodeSqliteExecutor,
  type SqliteExecutor,
  type SqlParam,
  type SqlRow,
} from '../../../packages/domain/src/index.ts';
import { MerchantApiClient } from '../src/services/apiClient.ts';
import { MerchantController } from '../src/controller/merchantController.ts';
import {
  VAULT_PBKDF2_ITERATIONS,
  VaultError,
  deriveVaultEncryptionKey,
  formatSafeVaultErrorMessage,
  resolveOrProvisionVaultSalt,
  unlockEncryptedVault,
  type VaultStatus,
  type VaultStorageAdapter,
} from '../src/security/vaultLifecycle.ts';

/**
 * File-backed simulator of `VaultKeystoreModule.kt` (Android Keystore AES-256-GCM + MODE_PRIVATE prefs)
 * so cold restarts and existing-DB guards are tested against real files on disk.
 */
class DiskKeystoreVaultStorage implements VaultStorageAdapter {
  private readonly dir: string;
  private readonly prefsPath: string;
  private readonly masterKey: Buffer;
  provisionCallCount = 0;

  constructor(dir: string, masterKey: Buffer) {
    this.dir = dir;
    this.prefsPath = join(dir, 'vault_meta.json');
    this.masterKey = masterKey;
  }

  private dbPath(dbName: string): string {
    return join(this.dir, dbName);
  }

  private readPrefs(): Record<string, string> {
    if (!existsSync(this.prefsPath)) return {};
    return JSON.parse(readFileSync(this.prefsPath, 'utf8')) as Record<string, string>;
  }

  private writePrefs(data: Record<string, string>): void {
    writeFileSync(this.prefsPath, JSON.stringify(data), 'utf8');
  }

  private encryptSalt(saltHex: string): { ct: string; iv: string } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.masterKey, iv);
    const ct = Buffer.concat([cipher.update(saltHex, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    return { ct: ct.toString('base64'), iv: iv.toString('base64') };
  }

  private decryptSalt(ctB64: string, ivB64: string): string {
    const raw = Buffer.from(ctB64, 'base64');
    const iv = Buffer.from(ivB64, 'base64');
    const tag = raw.subarray(raw.length - 16);
    const body = raw.subarray(0, raw.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  }

  async getVaultStatus(dbName: string): Promise<VaultStatus> {
    const prefs = this.readPrefs();
    const hasSalt = Boolean(prefs.ct && prefs.iv);
    const p = this.dbPath(dbName);
    const present = existsSync(p);
    const size = present ? statSync(p).size : 0;
    return {
      hasSalt,
      databaseFilePresent: present,
      databaseExists: present && size > 0,
      databaseSizeBytes: size,
      kdfIterations: VAULT_PBKDF2_ITERATIONS,
      kdfVersion: 1,
    };
  }

  async getVaultSalt(): Promise<string | null> {
    const prefs = this.readPrefs();
    if (!prefs.ct && !prefs.iv) return null;
    if (!prefs.ct || !prefs.iv) {
      throw new VaultError('VAULT_SALT_CORRUPTED', 'Corrupted salt metadata');
    }
    return this.decryptSalt(prefs.ct, prefs.iv);
  }

  async provisionVaultSaltIfAbsent(dbName: string): Promise<string> {
    this.provisionCallCount++;
    const prefs = this.readPrefs();
    if (prefs.ct && prefs.iv) {
      return this.decryptSalt(prefs.ct, prefs.iv);
    }
    const p = this.dbPath(dbName);
    if (existsSync(p) && statSync(p).size > 0) {
      throw new VaultError(
        'EXISTING_DB_WITHOUT_SALT',
        'Existe una base de datos local cifrada sin sal registrada en Android Keystore.',
      );
    }
    const saltHex = randomBytes(16).toString('hex');
    const sealed = this.encryptSalt(saltHex);
    this.writePrefs(sealed);
    return saltHex;
  }
}

/**
 * Disk-backed SQLite executor that enforces SQLCipher page-1 HMAC key validation semantics
 * (`hmac check failed for pgno=1 / file is not a database`) and tracks open/close handle counts.
 */
class SqlCipherSemanticsDb implements SqliteExecutor {
  private readonly inner: NodeSqliteExecutor;
  private readonly expectedKey: string;
  private readonly providedKey: string;
  private closed = false;
  private readonly onClose: () => void;

  constructor(params: {
    filePath: string;
    providedKey: string;
    expectedKeyRegistry: Map<string, string>;
    onClose: () => void;
  }) {
    this.providedKey = params.providedKey;
    const existingExpected = params.expectedKeyRegistry.get(params.filePath);
    if (existingExpected) {
      this.expectedKey = existingExpected;
    } else {
      this.expectedKey = params.providedKey;
      params.expectedKeyRegistry.set(params.filePath, params.providedKey);
    }
    this.inner = new NodeSqliteExecutor(params.filePath);
    this.onClose = params.onClose;
  }

  private assertKeyMatches(): void {
    if (this.providedKey !== this.expectedKey) {
      throw new Error('SQLCipher error: hmac check failed for pgno=1 (file is not a database)');
    }
  }

  initSchema(): void {
    this.assertKeyMatches();
    this.inner.initSchema();
  }

  exec(sql: string): void {
    this.assertKeyMatches();
    this.inner.exec(sql);
  }

  run(sql: string, params?: readonly SqlParam[]): { changes: number; lastInsertRowid: number } {
    this.assertKeyMatches();
    return this.inner.run(sql, params);
  }

  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]): T | undefined {
    this.assertKeyMatches();
    return this.inner.get<T>(sql, params);
  }

  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]): T[] {
    this.assertKeyMatches();
    return this.inner.all<T>(sql, params);
  }

  transaction<T>(fn: () => T): T {
    this.assertKeyMatches();
    return this.inner.transaction(fn);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.inner.close();
    this.onClose();
  }
}

test('Phase E: First provisioning, persistent salt across restarts, deterministic PBKDF2-100k derivation, data retention & clean close/reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-vault-e2e-'));
  const masterKey = randomBytes(32);
  const keyRegistry = new Map<string, string>();
  const dbName = 'merchant_os_isolated_test.db';
  const passphrase = 'MiFraseSecretaBoveda#2026!';
  let openHandles = 0;

  try {
    // 1. First clean provisioning
    const storageBoot1 = new DiskKeystoreVaultStorage(dir, masterKey);
    const resolved1 = await resolveOrProvisionVaultSalt({ storage: storageBoot1, dbName });
    assert.equal(resolved1.isFirstProvision, true);
    assert.match(resolved1.saltHex, /^[0-9a-f]{32}$/);
    assert.equal(storageBoot1.provisionCallCount, 1);

    // 2. Deterministic PBKDF2-HMAC-SHA256 (100,000 rounds, 32 bytes) matches Node native crypto byte-for-byte
    const key1 = deriveVaultEncryptionKey(passphrase, resolved1.saltHex);
    const key1Repeat = deriveVaultEncryptionKey(passphrase, resolved1.saltHex);
    const expectedNativeKey = pbkdf2Sync(
      passphrase,
      Buffer.from(resolved1.saltHex, 'hex'),
      VAULT_PBKDF2_ITERATIONS,
      32,
      'sha256',
    ).toString('hex');
    assert.equal(VAULT_PBKDF2_ITERATIONS, 100_000);
    assert.equal(key1, key1Repeat);
    assert.equal(key1, expectedNativeKey);

    // Unlock Boot 1: initializes schema, bootstraps store, creates product & sale
    let prodId = '';
    const unlock1 = await unlockEncryptedVault({
      dbName,
      passphrase,
      storage: storageBoot1,
      openDb: ({ name, encryptionKey }) => {
        openHandles++;
        return new SqlCipherSemanticsDb({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          expectedKeyRegistry: keyRegistry,
          onClose: () => {
            openHandles--;
          },
        });
      },
      onUnlocked: ({ db, isExistingStore }) => {
        assert.equal(isExistingStore, false);
        db.initSchema();
        const ctrl = new MerchantController({
          db,
          apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
          storeId: 'str_local',
          employeeId: 'emp_owner',
          deviceId: 'dev_android_1',
        });
        ctrl.bootstrapIfEmpty({
          ownerName: 'María',
          ownerPhone: '5511223344',
          ownerPin: '2580',
          storeName: 'Abarrotes La Estrella',
          openingFloatCents: 50000,
        });
        prodId = ctrl.registerManualProduct({
          name: 'Café Molido 500g',
          barcode: '7501010101',
          priceCents: 9500,
          costCents: 6000,
        }).id;
      },
    });
    assert.equal(openHandles, 1);

    // Record a sale before simulating app close / restart
    const ctrlBoot1 = new MerchantController({
      db: unlock1.db,
      apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
      storeId: 'str_local',
      employeeId: 'emp_owner',
      deviceId: 'dev_android_1',
    });
    await ctrlBoot1.checkoutSale({
      items: [{ productId: prodId, qtyMilli: 1000, unitPriceCents: 9500 }],
      payments: [{ method: 'CASH', tenderedCents: 9500 }],
    });
    unlock1.db.close();
    assert.equal(openHandles, 0);

    // 3. Cold Restart (new VaultStorage instance reading disk Keystore metadata) -> SAME salt recovered!
    const storageBoot2 = new DiskKeystoreVaultStorage(dir, masterKey);
    const resolved2 = await resolveOrProvisionVaultSalt({ storage: storageBoot2, dbName });
    assert.equal(resolved2.saltHex, resolved1.saltHex);
    assert.equal(resolved2.isFirstProvision, false);
    assert.equal(storageBoot2.provisionCallCount, 0);

    // Reopen SQLCipher after restart -> preserves ALL store data & does NOT re-bootstrap!
    let bootstrapCalledOnRestart = false;
    const unlock2 = await unlockEncryptedVault({
      dbName,
      passphrase,
      storage: storageBoot2,
      openDb: ({ name, encryptionKey }) => {
        openHandles++;
        return new SqlCipherSemanticsDb({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          expectedKeyRegistry: keyRegistry,
          onClose: () => {
            openHandles--;
          },
        });
      },
      onUnlocked: ({ db, isExistingStore }) => {
        assert.equal(isExistingStore, true);
        db.initSchema();
        const ctrl = new MerchantController({
          db,
          apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
          storeId: 'str_local',
          employeeId: 'emp_owner',
          deviceId: 'dev_android_1',
        });
        if (!isExistingStore) {
          bootstrapCalledOnRestart = true;
        }
        const snap = ctrl.getSnapshot();
        assert.equal(snap.storeName, 'Abarrotes La Estrella');
        assert.equal(snap.products.length, 1);
        assert.equal(snap.sales.length, 1);
        assert.equal(snap.summary.grossSalesCents, 9500);
        assert.equal(snap.summary.expectedCashInDrawerCents, 59500);
      },
    });
    assert.equal(bootstrapCalledOnRestart, false);
    assert.equal(openHandles, 1);
    unlock2.db.close();
    assert.equal(openHandles, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase E: Wrong passphrase & incompatible key rejected cleanly (HMAC failure blocks bootstrap, zero handle leaks, zero secret disclosure)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-vault-wrongkey-'));
  const masterKey = randomBytes(32);
  const keyRegistry = new Map<string, string>();
  const dbName = 'merchant_os_isolated_test.db';
  const correctPass = 'FraseCorrectaBoveda#2026!';
  const wrongPass = 'FraseEquivocadaTotal#9999!';
  let openHandles = 0;

  try {
    const storage = new DiskKeystoreVaultStorage(dir, masterKey);
    const u1 = await unlockEncryptedVault({
      dbName,
      passphrase: correctPass,
      storage,
      openDb: ({ name, encryptionKey }) => {
        openHandles++;
        return new SqlCipherSemanticsDb({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          expectedKeyRegistry: keyRegistry,
          onClose: () => {
            openHandles--;
          },
        });
      },
      onUnlocked: ({ db }) => {
        db.initSchema();
        const ctrl = new MerchantController({
          db,
          apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
          storeId: 'str_local',
          employeeId: 'emp_owner',
          deviceId: 'dev_1',
        });
        ctrl.bootstrapIfEmpty({
          ownerName: 'Luis',
          ownerPhone: '5500',
          ownerPin: '4321',
          storeName: 'Ferretería Luis',
          openingFloatCents: 10000,
        });
      },
    });
    u1.db.close();
    assert.equal(openHandles, 0);

    // 1. Wrong passphrase -> HMAC failure -> blocks onUnlocked/bootstrap & closes handle cleanly!
    let onUnlockedCalled = false;
    await assert.rejects(
      () =>
        unlockEncryptedVault({
          dbName,
          passphrase: wrongPass,
          storage,
          openDb: ({ name, encryptionKey }) => {
            openHandles++;
            return new SqlCipherSemanticsDb({
              filePath: join(dir, name),
              providedKey: encryptionKey,
              expectedKeyRegistry: keyRegistry,
              onClose: () => {
                openHandles--;
              },
            });
          },
          onUnlocked: () => {
            onUnlockedCalled = true;
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof VaultError);
        assert.equal(err.code, 'WRONG_PASSPHRASE_OR_KEY');
        const safeMsg = formatSafeVaultErrorMessage(err);
        assert.doesNotMatch(safeMsg, new RegExp(wrongPass));
        assert.doesNotMatch(safeMsg, /[0-9a-f]{32}/i);
        return true;
      },
    );
    assert.equal(onUnlockedCalled, false);
    assert.equal(openHandles, 0);

    // 2. Incompatible raw encryption key override -> rejected cleanly & zero handle leaks!
    const badKey = 'deadbeef'.repeat(8);
    await assert.rejects(
      () =>
        unlockEncryptedVault({
          dbName,
          passphrase: '',
          dbEncryptionKeyOverride: badKey,
          storage,
          openDb: ({ name, encryptionKey }) => {
            openHandles++;
            return new SqlCipherSemanticsDb({
              filePath: join(dir, name),
              providedKey: encryptionKey,
              expectedKeyRegistry: keyRegistry,
              onClose: () => {
                openHandles--;
              },
            });
          },
          onUnlocked: () => {
            onUnlockedCalled = true;
          },
        }),
      (err: unknown) => err instanceof VaultError && err.code === 'WRONG_PASSPHRASE_OR_KEY',
    );
    assert.equal(onUnlockedCalled, false);
    assert.equal(openHandles, 0);

    // 3. Original DB remains intact and still unlocks with the correct passphrase!
    const uRecovery = await unlockEncryptedVault({
      dbName,
      passphrase: correctPass,
      storage,
      openDb: ({ name, encryptionKey }) => {
        openHandles++;
        return new SqlCipherSemanticsDb({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          expectedKeyRegistry: keyRegistry,
          onClose: () => {
            openHandles--;
          },
        });
      },
      onUnlocked: ({ db, isExistingStore }) => {
        assert.equal(isExistingStore, true);
        const row = db.get<{ name: string }>(`SELECT name FROM stores LIMIT 1`);
        assert.equal(row?.name, 'Ferretería Luis');
      },
    });
    uRecovery.db.close();
    assert.equal(openHandles, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase E: Accidental salt regeneration blocked when existing DB exists without salt or unexpected empty schema', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-vault-guard-'));
  const masterKey = randomBytes(32);
  const dbName = 'merchant_os_isolated_test.db';

  try {
    // Simulate the reproduced 40 KB existing SQLCipher file on device with NO salt in Keystore
    const existingDbPath = join(dir, dbName);
    const originalCiphertext = randomBytes(40_960);
    writeFileSync(existingDbPath, originalCiphertext);

    const storage = new DiskKeystoreVaultStorage(dir, masterKey);
    let openDbCalled = false;
    await assert.rejects(
      () =>
        unlockEncryptedVault({
          dbName,
          passphrase: 'AlgunaFraseValida#2026!',
          storage,
          openDb: () => {
            openDbCalled = true;
            throw new Error('openDb must NOT be called');
          },
          onUnlocked: () => {
            throw new Error('onUnlocked must NOT be called');
          },
        }),
      (err: unknown) => err instanceof VaultError && err.code === 'EXISTING_DB_WITHOUT_SALT',
    );
    assert.equal(openDbCalled, false);
    assert.equal(storage.provisionCallCount, 0);
    // Guarantee the 40 KB database file was NOT modified, truncated, or deleted!
    assert.deepEqual(readFileSync(existingDbPath), originalCiphertext);

    // Also prove calling provisionVaultSaltIfAbsent directly refuses when DB exists!
    await assert.rejects(
      () => storage.provisionVaultSaltIfAbsent(dbName),
      (err: unknown) => err instanceof VaultError && err.code === 'EXISTING_DB_WITHOUT_SALT',
    );

    // Phase C Rule #6: Non-empty existing DB with a salt that unexpectedly contains 0 tables is NOT treated as a clean install
    const dir2 = mkdtempSync(join(tmpdir(), 'merchant-os-vault-empty-'));
    try {
      const storage2 = new DiskKeystoreVaultStorage(dir2, masterKey);
      const salt = await storage2.provisionVaultSaltIfAbsent(dbName);
      // Create a valid empty SQLite file (>0 bytes after pragma/vacuum) with 0 tables
      const rawDb = new NodeSqliteExecutor(join(dir2, dbName));
      rawDb.exec('CREATE TABLE _tmp (id INTEGER); DROP TABLE _tmp;');
      rawDb.close();
      assert.ok(statSync(join(dir2, dbName)).size > 0);

      let handles2 = 0;
      const keyReg2 = new Map<string, string>();
      const pass2 = 'OtraFraseValida#2026!';
      keyReg2.set(join(dir2, dbName), deriveVaultEncryptionKey(pass2, salt));

      await assert.rejects(
        () =>
          unlockEncryptedVault({
            dbName,
            passphrase: pass2,
            storage: storage2,
            openDb: ({ name, encryptionKey }) => {
              handles2++;
              return new SqlCipherSemanticsDb({
                filePath: join(dir2, name),
                providedKey: encryptionKey,
                expectedKeyRegistry: keyReg2,
                onClose: () => {
                  handles2--;
                },
              });
            },
            onUnlocked: () => {
              throw new Error('Must NOT bootstrap unexpected 0-table non-empty DB');
            },
          }),
        (err: unknown) => err instanceof VaultError && err.code === 'EXISTING_DB_UNEXPECTED_STATE',
      );
      assert.equal(handles2, 0);
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
