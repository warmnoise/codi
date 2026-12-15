import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LocalAuthError,
  NodeSqliteExecutor,
  portableCryptoProvider,
} from '../../../packages/domain/src/index.ts';
import { MerchantApiClient } from '../src/services/apiClient.ts';
import { MerchantController } from '../src/controller/merchantController.ts';

test('Local-First Offline POS & Auth E2E: 0 HTTP calls, OWNER/CASHIER RBAC, brute-force, inactivity timeout, product edit, Cash/Card/Fiado/Cashbox & restart persistence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-local-first-'));
  const dbPath = join(dir, 'merchant_os_demo_offline.db');

  // Hard-block global fetch to PROVE zero network / backend dependency!
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    throw new Error('NETWORK_OFFLINE_NO_BACKEND');
  }) as unknown as typeof fetch;

  try {
    // === BOOT 1: First clean offline provisioning ===
    let db = new NodeSqliteExecutor(dbPath);
    db.initSchema();
    const offlineApiClient = new MerchantApiClient('http://127.0.0.1:8787', null);
    let ctrl = new MerchantController({
      db,
      apiClient: offlineApiClient,
      storeId: 'str_demo',
      employeeId: 'emp_demo_owner',
      deviceId: 'dev_demo_android',
    });
    ctrl.bootstrapIfEmpty({
      ownerName: 'María Dueña',
      ownerPhone: '5511002200',
      ownerPin: '2580',
      ownerUsername: 'dueno',
      storeName: 'Abarrotes Offline',
      openingFloatCents: 50000,
    });

    // Optional sync MUST default to disabled (0)
    assert.equal(ctrl.getSyncSettings().syncEnabled, false);

    // 1. OWNER local login (zero HTTP!)
    let nowMs = 1_766_000_000_000;
    const ownerSession = ctrl.localAuth.loginLocal({
      storeId: 'str_demo',
      username: 'dueno',
      pin: '2580',
      nowMs,
    });
    assert.equal(ownerSession.role, 'OWNER');
    assert.equal(ownerSession.username, 'dueno');
    ctrl.setActiveEmployee(ownerSession.employeeId);

    // 2. OWNER creates CASHIER with independent PIN & restricted permissions
    const cashier = ctrl.localAuth.createCashier({
      storeId: 'str_demo',
      actorEmployeeId: ownerSession.employeeId,
      fullName: 'Carlos Cajero',
      username: 'cajero1',
      pin: '4321',
      permissions: { canRecordExpense: true, canRecordMerma: true, canCreatePurchase: true },
    });
    assert.equal(cashier.role, 'CASHIER');
    assert.equal(cashier.username, 'cajero1');

    // 3. Brute-force protection (5 failed attempts -> ACCOUNT_LOCKED) + OWNER unlock
    for (let i = 0; i < 4; i++) {
      assert.throws(
        () => ctrl.localAuth.loginLocal({ storeId: 'str_demo', username: 'cajero1', pin: '9999', nowMs }),
        (err: unknown) => err instanceof LocalAuthError && err.code === 'INVALID_CREDENTIALS',
      );
    }
    assert.throws(
      () => ctrl.localAuth.loginLocal({ storeId: 'str_demo', username: 'cajero1', pin: '9999', nowMs }),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'ACCOUNT_LOCKED',
    );
    // Locked even with right PIN!
    assert.throws(
      () => ctrl.localAuth.loginLocal({ storeId: 'str_demo', username: 'cajero1', pin: '4321', nowMs }),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'ACCOUNT_LOCKED',
    );
    // OWNER unlocks CASHIER
    ctrl.localAuth.setEmployeeActiveOrUnlock({
      storeId: 'str_demo',
      actorEmployeeId: ownerSession.employeeId,
      targetEmployeeId: cashier.employeeId,
      unlock: true,
    });

    // 4. Logout OWNER & Login CASHIER
    ctrl.localAuth.logoutSession(ownerSession.sessionId, nowMs);
    const cashierSession = ctrl.localAuth.loginLocal({
      storeId: 'str_demo',
      username: 'cajero1',
      pin: '4321',
      nowMs,
    });
    assert.equal(cashierSession.role, 'CASHIER');
    ctrl.setActiveEmployee(cashierSession.employeeId);

    // CASHIER CANNOT perform OWNER administrative actions!
    assert.throws(
      () =>
        ctrl.localAuth.createCashier({
          storeId: 'str_demo',
          actorEmployeeId: cashierSession.employeeId,
          fullName: 'Intruso',
          username: 'intruso',
          pin: '1111',
        }),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'FORBIDDEN_OWNER_ONLY',
    );
    assert.throws(
      () =>
        ctrl.localAuth.resetEmployeePin({
          storeId: 'str_demo',
          actorEmployeeId: cashierSession.employeeId,
          targetEmployeeId: ownerSession.employeeId,
          newPin: '0000',
        }),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'FORBIDDEN_OWNER_ONLY',
    );

    // 5. Full Offline Commercial Operations as CASHIER (0 HTTP!)
    // Product create + edit + supplier + purchase + goods receipt
    const prod = ctrl.registerManualProduct({
      name: 'Agua 1L',
      barcode: '7501234567',
      priceCents: 1800,
      costCents: 1000,
    });
    ctrl.updateProduct({
      productId: prod.id,
      name: 'Agua Purificada 1L',
      barcode: '7501234567',
      priceCents: 2000,
      costCents: 1100,
    });
    const supId = ctrl.addSupplier({ name: 'Distribuidora Sur', phone: '5511223344' });
    const pur = ctrl.createPendingPurchase(supId, prod.id, 10000, 1100);
    ctrl.receivePurchase(pur.purchaseId, 11000); // +10 units, -$110 cash

    // Cash sale (2 units = $40) -> deducts inventory to 8 units
    const cashSale = await ctrl.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 2000, unitPriceCents: 2000 }],
      payments: [{ method: 'CASH', tenderedCents: 5000 }], // $50 tendered, $10 change
    });
    assert.equal(cashSale.sale.status, 'FULLY_PAID');
    assert.equal(cashSale.sale.changeCents, 1000);

    // External Card sale (1 unit = $20, offline confirmed) -> deducts inventory to 7 units
    const cardSale = await ctrl.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2000 }],
      payments: [{ method: 'CARD_EXTERNAL', tenderedCents: 2000 }],
    });
    assert.equal(cardSale.sale.status, 'FULLY_PAID');

    // Fiado sale (2 units = $40) + partial Cash Abono ($15) -> inventory to 5 units, open receivable $25
    const cusId = ctrl.addCustomer({ fullName: 'Don Pepe', phone: '5599887766', creditLimitCents: 100000 });
    await ctrl.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 2000, unitPriceCents: 2000 }],
      payments: [{ method: 'FIADO', tenderedCents: 4000 }],
      customerId: cusId,
    });
    const fiadoId = ctrl.getSnapshot().fiados[0]!.receivableId;
    ctrl.applyCashFiadoAbono(fiadoId, 1500);

    // Cashbox expense ($30)
    ctrl.recordExpense(3000, 'Hielo para mostrador');

    // Verify ZERO HTTP calls occurred for ALL local auth + POS + Stock + Fiado + Cashbox operations!
    assert.equal(fetchCalls, 0);

    // Verify CoDi QR offline NEVER fakes confirmation (fails cleanly when network unavailable)
    await assert.rejects(
      () =>
        ctrl.checkoutSale({
          items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2000 }],
          payments: [{ method: 'CODI_QR', tenderedCents: 2000 }],
        }),
      /NETWORK_OFFLINE_NO_BACKEND/,
    );
    assert.equal(fetchCalls, 1); // Only the explicit CoDi attempt touched fetch!

    // 6. Inactivity auto-lock after 11 minutes
    assert.throws(
      () => ctrl.localAuth.validateAndTouchSession(cashierSession.sessionId, nowMs + 11 * 60 * 1000),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'SESSION_INACTIVITY_EXPIRED',
    );

    const snapBeforeRestart = ctrl.getSnapshot();
    const auditBeforeRestart = ctrl.localAuth.listAuditLogs('str_demo');
    assert.ok(auditBeforeRestart.some((a) => a.eventType === 'SESSION_INACTIVITY_LOCKED'));
    assert.ok(auditBeforeRestart.some((a) => a.eventType === 'CASHIER_CREATED'));
    assert.ok(auditBeforeRestart.some((a) => a.eventType === 'ACCOUNT_LOCKED_BRUTE_FORCE'));
    // Audit logs MUST NEVER contain PINs or hashes
    assert.doesNotMatch(JSON.stringify(auditBeforeRestart), /2580|4321|pbkdf2_sha256/);

    // === SIMULATE APP CLOSE & COLD RESTART (STILL 100% OFFLINE) ===
    db.close();
    db = new NodeSqliteExecutor(dbPath);
    db.initSchema();
    ctrl = new MerchantController({
      db,
      apiClient: offlineApiClient,
      storeId: 'str_demo',
      employeeId: 'emp_demo_owner',
      deviceId: 'dev_demo_android',
    });

    // All data preserved identically across restart!
    const snapAfterRestart = ctrl.getSnapshot();
    assert.deepEqual(snapAfterRestart.summary, snapBeforeRestart.summary);
    assert.equal(snapAfterRestart.products[0]!.name, 'Agua Purificada 1L');
    assert.equal(snapAfterRestart.products[0]!.stockQtyMilli, 5000); // +10 -2 -1 -2 = 5 units
    assert.equal(snapAfterRestart.fiados[0]!.balanceCents, 2500); // $40 - $15 = $25
    // Expected cash: +50000(open) -11000(purchase) +4000(cash sale) +1500(fiado abono) -3000(expense) = 41500
    assert.equal(snapAfterRestart.summary.expectedCashInDrawerCents, 41500);
    assert.equal(ctrl.localAuth.listAccounts('str_demo').length, 2);
    assert.ok(snapAfterRestart.pendingOutboxCount > 0); // Outbox safely queued for optional future sync!

    // OWNER can reset CASHIER PIN and deactivate/reactivate completely offline
    const ownerRestartSession = ctrl.localAuth.loginLocal({
      storeId: 'str_demo',
      username: 'dueno',
      pin: '2580',
      nowMs: nowMs + 20 * 60 * 1000,
    });
    ctrl.localAuth.resetEmployeePin({
      storeId: 'str_demo',
      actorEmployeeId: ownerRestartSession.employeeId,
      targetEmployeeId: cashier.employeeId,
      newPin: '7890',
    });
    assert.throws(
      () => ctrl.localAuth.loginLocal({ storeId: 'str_demo', username: 'cajero1', pin: '4321', nowMs: nowMs + 20 * 60 * 1000 }),
      (err: unknown) => err instanceof LocalAuthError && err.code === 'INVALID_CREDENTIALS',
    );
    const cashierNewPinSession = ctrl.localAuth.loginLocal({
      storeId: 'str_demo',
      username: 'cajero1',
      pin: '7890',
      nowMs: nowMs + 20 * 60 * 1000,
    });
    assert.equal(cashierNewPinSession.role, 'CASHIER');

    db.close();

    // === LEGACY MIGRATION TEST (like existing 40 KB merchant_os_demo.db without local_auth_credentials) ===
    const legacyDb = new NodeSqliteExecutor(':memory:');
    legacyDb.initSchema();
    const now = '2026-12-15T10:00:00.000Z';
    legacyDb.run(
      `INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_leg', 'Dueño Demo', '55', NULL, ?, ?)`,
      [portableCryptoProvider.hashPin('1357'), now],
    );
    legacyDb.run(
      `INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at)
       VALUES ('str_demo', 'own_leg', 'Demo Existente', 'MXN', 'dev_demo_android', NULL, NULL, ?)`,
      [now],
    );
    legacyDb.run(
      `INSERT INTO employees (id, store_id, full_name, role, active, created_at)
       VALUES ('emp_demo_owner', 'str_demo', 'Dueño Demo', 'OWNER', 1, ?)`,
      [now],
    );
    const legacyCtrl = new MerchantController({
      db: legacyDb,
      apiClient: offlineApiClient,
      storeId: 'str_demo',
      employeeId: 'emp_demo_owner',
      deviceId: 'dev_demo_android',
    });
    assert.equal(legacyCtrl.ensureLocalAuthMigrated(), true);
    const migratedLogin = legacyCtrl.localAuth.loginLocal({
      storeId: 'str_demo',
      username: 'dueno',
      pin: '1357',
    });
    assert.equal(migratedLogin.role, 'OWNER');
    assert.equal(migratedLogin.employeeId, 'emp_demo_owner');
    legacyDb.close();
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
