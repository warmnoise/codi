import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  NodeSqliteExecutor,
  type SqliteExecutor,
  type SqlParam,
  type SqlRow,
} from '../../../packages/domain/src/index.ts';
import { MerchantApiClient } from '../src/services/apiClient.ts';
import { MerchantController } from '../src/controller/merchantController.ts';
import {
  DEMO_DB_NAME,
  PRODUCTION_DB_NAME,
  VAULT_PBKDF2_ITERATIONS,
  VaultError,
  deriveVaultEncryptionKey,
  resolveOrProvisionVaultSalt,
  unlockEncryptedVault,
  type VaultStatus,
  type VaultStorageAdapter,
} from '../src/security/vaultLifecycle.ts';

const EXPECTED_ORIGINAL_SHA256 = '597b4c07c7c71492cf96afc845b551de66442302b93de73ad5ce45f93b6b86bd';

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

class NamespacedKeystoreStorage implements VaultStorageAdapter {
  private readonly dir: string;
  readonly prefsPath: string;
  readonly keyAlias: string;
  private readonly masterKey: Buffer;

  constructor(params: { dir: string; prefsFileName: string; keyAlias: string; masterKey: Buffer }) {
    this.dir = params.dir;
    this.prefsPath = join(params.dir, params.prefsFileName);
    this.keyAlias = params.keyAlias;
    this.masterKey = params.masterKey;
  }

  private readPrefs(): Record<string, string> {
    if (!existsSync(this.prefsPath)) return {};
    return JSON.parse(readFileSync(this.prefsPath, 'utf8')) as Record<string, string>;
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
    const decipher = createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8');
  }

  async getVaultStatus(dbName: string): Promise<VaultStatus> {
    const prefs = this.readPrefs();
    const p = join(this.dir, dbName);
    const present = existsSync(p);
    const size = present ? statSync(p).size : 0;
    return {
      hasSalt: Boolean(prefs.ct && prefs.iv),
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
    return this.decryptSalt(prefs.ct!, prefs.iv!);
  }

  async provisionVaultSaltIfAbsent(dbName: string): Promise<string> {
    const prefs = this.readPrefs();
    if (prefs.ct && prefs.iv) {
      return this.decryptSalt(prefs.ct, prefs.iv);
    }
    const p = join(this.dir, dbName);
    if (existsSync(p) && statSync(p).size > 0) {
      throw new VaultError('EXISTING_DB_WITHOUT_SALT', 'Existing DB without salt');
    }
    const saltHex = randomBytes(16).toString('hex');
    writeFileSync(this.prefsPath, JSON.stringify(this.encryptSalt(saltHex)), 'utf8');
    return saltHex;
  }
}

class KeyCheckedSqlite implements SqliteExecutor {
  private readonly inner: NodeSqliteExecutor;
  private readonly expectedKey: string;
  private readonly providedKey: string;
  private closed = false;
  private readonly onClose: () => void;

  constructor(params: {
    filePath: string;
    providedKey: string;
    registry: Map<string, string>;
    onClose: () => void;
  }) {
    this.providedKey = params.providedKey;
    const prev = params.registry.get(params.filePath);
    this.expectedKey = prev ?? params.providedKey;
    if (!prev) params.registry.set(params.filePath, params.providedKey);
    this.inner = new NodeSqliteExecutor(params.filePath);
    this.onClose = params.onClose;
  }

  private verify(): void {
    if (this.providedKey !== this.expectedKey) {
      throw new Error('hmac check failed for pgno=1: file is not a database');
    }
  }

  initSchema(): void {
    this.verify();
    this.inner.initSchema();
  }
  exec(sql: string): void {
    this.verify();
    this.inner.exec(sql);
  }
  run(sql: string, params?: readonly SqlParam[]) {
    this.verify();
    return this.inner.run(sql, params);
  }
  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]) {
    this.verify();
    return this.inner.get<T>(sql, params);
  }
  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlParam[]) {
    this.verify();
    return this.inner.all<T>(sql, params);
  }
  transaction<T>(fn: () => T): T {
    this.verify();
    return this.inner.transaction(fn);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.inner.close();
    this.onClose();
  }
}

test('DEBUG Demo Environment: strict RELEASE disable, isolation from merchant_os.db, persistent demo salt & restart data retention', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-demo-env-'));
  const prodMasterKey = randomBytes(32);
  const demoMasterKey = randomBytes(32);
  const keyRegistry = new Map<string, string>();
  const demoPassphrase = 'FraseDemoTiendaSegura#2026!';
  let openHandles = 0;

  try {
    // Copy the real 40 KB backup bytes into our isolated temp dir to verify zero touch & exact SHA-256 preservation
    const realBackupPath = resolve(import.meta.dirname, '../../../backups/android-debug/merchant_os.db.20261215-113644.bak');
    assert.equal(existsSync(realBackupPath), true);
    assert.equal(sha256File(realBackupPath), EXPECTED_ORIGINAL_SHA256);

    const tempOriginalDbPath = join(dir, PRODUCTION_DB_NAME);
    copyFileSync(realBackupPath, tempOriginalDbPath);
    assert.equal(sha256File(tempOriginalDbPath), EXPECTED_ORIGINAL_SHA256);

    const prodStorage = new NamespacedKeystoreStorage({
      dir,
      prefsFileName: 'mx.merchantos.mobile.vault_meta.json',
      keyAlias: 'mx.merchantos.mobile.vault_salt_wrapping_key_v1',
      masterKey: prodMasterKey,
    });
    const demoStorage = new NamespacedKeystoreStorage({
      dir,
      prefsFileName: 'mx.merchantos.mobile.vault_meta_demo.json',
      keyAlias: 'mx.merchantos.mobile.vault_salt_wrapping_key_demo_v1',
      masterKey: demoMasterKey,
    });

    // 1. Requirement #10: Demo mode MUST be rejected in RELEASE (`isDebugBuild = false`)
    await assert.rejects(
      () =>
        unlockEncryptedVault({
          dbName: DEMO_DB_NAME,
          passphrase: demoPassphrase,
          profile: 'demo',
          isDebugBuild: false,
          storage: demoStorage,
          openDb: () => {
            throw new Error('Should never open DB in RELEASE');
          },
          onUnlocked: () => {},
        }),
      (err: unknown) => err instanceof VaultError && err.code === 'DEMO_DISABLED_IN_RELEASE',
    );
    assert.equal(existsSync(join(dir, DEMO_DB_NAME)), false);
    assert.equal(existsSync(demoStorage.prefsPath), false);

    // 2. Requirement #7: Demo mode MUST NEVER open or modify `merchant_os.db`
    await assert.rejects(
      () =>
        unlockEncryptedVault({
          dbName: PRODUCTION_DB_NAME,
          passphrase: demoPassphrase,
          profile: 'demo',
          isDebugBuild: true,
          storage: demoStorage,
          openDb: () => {
            throw new Error('Demo must NEVER open merchant_os.db');
          },
          onUnlocked: () => {},
        }),
      (err: unknown) => err instanceof VaultError && err.code === 'DEMO_ISOLATION_VIOLATION',
    );

    // 3. Requirement #8: Production `EXISTING_DB_WITHOUT_SALT` remains strictly active on `merchant_os.db`
    await assert.rejects(
      () =>
        resolveOrProvisionVaultSalt({
          storage: prodStorage,
          dbName: PRODUCTION_DB_NAME,
          profile: 'production',
          isDebugBuild: true,
        }),
      (err: unknown) => err instanceof VaultError && err.code === 'EXISTING_DB_WITHOUT_SALT',
    );

    // 4. Explicit Demo creation (`merchant_os_demo.db`) with dedicated prefs & Keystore alias + PBKDF2-100k
    let demoProdId = '';
    const demoBoot1 = await unlockEncryptedVault({
      dbName: DEMO_DB_NAME,
      passphrase: demoPassphrase,
      profile: 'demo',
      isDebugBuild: true,
      storage: demoStorage,
      openDb: ({ name, encryptionKey }) => {
        assert.equal(name, DEMO_DB_NAME);
        openHandles++;
        return new KeyCheckedSqlite({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          registry: keyRegistry,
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
          storeId: 'str_demo',
          employeeId: 'emp_demo_owner',
          deviceId: 'dev_demo_android',
        });
        ctrl.bootstrapIfEmpty({
          ownerName: 'Dueño Demo',
          ownerPhone: '5500000000',
          ownerPin: '1357',
          storeName: 'Tienda Demo Aislada',
          openingFloatCents: 20000,
        });
        demoProdId = ctrl.registerManualProduct({
          name: 'Refresco Demo 600ml',
          barcode: '7509990001',
          priceCents: 2400,
          costCents: 1400,
        }).id;
      },
    });
    const ctrlDemo1 = new MerchantController({
      db: demoBoot1.db,
      apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
      storeId: 'str_demo',
      employeeId: 'emp_demo_owner',
      deviceId: 'dev_demo_android',
    });
    await ctrlDemo1.checkoutSale({
      items: [{ productId: demoProdId, qtyMilli: 5000, unitPriceCents: 2400 }],
      payments: [{ method: 'CASH', tenderedCents: 12000 }],
    });
    const saltBoot1 = await demoStorage.getVaultSalt();
    assert.ok(saltBoot1);
    assert.match(saltBoot1, /^[0-9a-f]{32}$/);

    // Verify PBKDF2-HMAC-SHA256 100,000 rounds determinism
    const derivedDemoKey = deriveVaultEncryptionKey(demoPassphrase, saltBoot1);
    assert.equal(
      derivedDemoKey,
      pbkdf2Sync(demoPassphrase, Buffer.from(saltBoot1, 'hex'), VAULT_PBKDF2_ITERATIONS, 32, 'sha256').toString('hex'),
    );

    // Close Demo DB (simulate app shutdown/restart)
    demoBoot1.db.close();
    assert.equal(openHandles, 0);

    // 5. Cold Restart: new Demo storage instance recovers the EXACT same salt & preserves all Demo data!
    const demoStorageRestart = new NamespacedKeystoreStorage({
      dir,
      prefsFileName: 'mx.merchantos.mobile.vault_meta_demo.json',
      keyAlias: 'mx.merchantos.mobile.vault_salt_wrapping_key_demo_v1',
      masterKey: demoMasterKey,
    });
    const saltBoot2 = await demoStorageRestart.getVaultSalt();
    assert.equal(saltBoot2, saltBoot1);

    const demoBoot2 = await unlockEncryptedVault({
      dbName: DEMO_DB_NAME,
      passphrase: demoPassphrase,
      profile: 'demo',
      isDebugBuild: true,
      storage: demoStorageRestart,
      openDb: ({ name, encryptionKey }) => {
        openHandles++;
        return new KeyCheckedSqlite({
          filePath: join(dir, name),
          providedKey: encryptionKey,
          registry: keyRegistry,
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
          storeId: 'str_demo',
          employeeId: 'emp_demo_owner',
          deviceId: 'dev_demo_android',
        });
        const snap = ctrl.getSnapshot();
        assert.equal(snap.storeName, 'Tienda Demo Aislada');
        assert.equal(snap.products.length, 1);
        assert.equal(snap.sales.length, 1);
        assert.equal(snap.summary.grossSalesCents, 12000);
        assert.equal(snap.summary.expectedCashInDrawerCents, 32000);
      },
    });
    demoBoot2.db.close();
    assert.equal(openHandles, 0);

    // 6. Verify strict isolation of prefs, Keystore alias, AND exact SHA-256 of merchant_os.db!
    assert.notEqual(demoStorage.keyAlias, prodStorage.keyAlias);
    assert.notEqual(demoStorage.prefsPath, prodStorage.prefsPath);
    assert.equal(existsSync(demoStorage.prefsPath), true);
    assert.equal(existsSync(prodStorage.prefsPath), false);
    assert.equal(sha256File(tempOriginalDbPath), EXPECTED_ORIGINAL_SHA256);
    assert.equal(sha256File(realBackupPath), EXPECTED_ORIGINAL_SHA256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
