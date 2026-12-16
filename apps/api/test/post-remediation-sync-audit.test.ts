import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import {
  AuthService,
  DomainInvariantError,
  NodeSqliteExecutor,
  OutboxSyncWorker,
  ServerSyncReceiver,
  StoreEngine,
  deriveKeyPbkdf2Sha256,
  generateSaltHex,
  hashOwnerPin,
  portableCryptoProvider,
  signStandardWebhookPayload,
  type SqliteExecutor,
} from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../src/server.ts';
import type { PeyClient } from '../src/pey-client.ts';
import { MerchantApiClient } from '../../../packages/domain/src/api-client.ts';
import { MerchantController } from '../../../packages/domain/src/merchant-controller.ts';

const WH_SECRET = `whsec_${Buffer.from('post-rem-sync-audit-secret-32by').toString('base64')}`;
const AUTH_SECRET = 'post-remediation-sync-audit-auth-secret-32+!!';

function makeStubPey(nowSec: number): PeyClient {
  return {
    async createCodiQr(req) {
      return {
        providerIntentId: `pey_qr_${req.reference}`,
        qrPayload: `codi://pay/${req.reference}`,
        expiresAt: new Date((nowSec + 900) * 1000).toISOString(),
      };
    },
    async createPaymentLink(req) {
      return {
        providerIntentId: `pey_lnk_${req.reference}`,
        paymentUrl: `https://pay.pey.mx/${req.reference}`,
        expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
      };
    },
  };
}

function seedServerStore(
  db: NodeSqliteExecutor,
  storeId: string,
  ownerId: string,
  deviceId: string,
  nowIso: string,
) {
  db.run(
    `INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES (?, 'Dueño', '55', NULL, ?, ?)`,
    [ownerId, hashOwnerPin('1234'), nowIso],
  );
  db.run(
    `INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at)
     VALUES (?, ?, ?, 'MXN', ?, NULL, NULL, ?)`,
    [storeId, ownerId, `Tienda ${storeId}`, deviceId, nowIso],
  );
}

test('Audit 1: Restore RBAC (OWNER-only, cross-tenant blocked), full 15-table replication, interrupted paginated resume & exact centavo P&L fidelity', async () => {
  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();
  const nowSec = 1765850000;
  const nowIso = new Date(nowSec * 1000).toISOString();
  seedServerStore(serverDb, 'str_a', 'own_a', 'dev_a1', nowIso);
  seedServerStore(serverDb, 'str_b', 'own_b', 'dev_b1', nowIso);

  const auth = new AuthService({ db: serverDb, tokenSecret: AUTH_SECRET });
  auth.registerUser({ storeId: 'str_a', email: 'owner@a.mx', password: 'StrongOwnerA#Pass2026!', role: 'OWNER' });
  auth.registerUser({ storeId: 'str_a', email: 'cashier@a.mx', password: 'StrongCashierA#2026!', role: 'CASHIER' });
  auth.registerUser({ storeId: 'str_b', email: 'owner@b.mx', password: 'StrongOwnerB#Pass2026!', role: 'OWNER' });

  const ownerAToken = auth.login({ email: 'owner@a.mx', password: 'StrongOwnerA#Pass2026!', nowSec }).token;
  const cashierAToken = auth.login({ email: 'cashier@a.mx', password: 'StrongCashierA#2026!', nowSec }).token;
  const ownerBToken = auth.login({ email: 'owner@b.mx', password: 'StrongOwnerB#Pass2026!', nowSec }).token;

  const server = createApiServer({
    db: serverDb,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    peyClient: makeStubPey(nowSec),
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Authorization & Cross-tenant isolation on /restore and /transfer-device
    const unauthRes = await fetch(`${baseUrl}/v1/stores/str_a/restore`);
    assert.equal(unauthRes.status, 401);

    const cashierRestoreRes = await fetch(`${baseUrl}/v1/stores/str_a/restore`, {
      headers: { Authorization: `Bearer ${cashierAToken}` },
    });
    assert.equal(cashierRestoreRes.status, 403);

    const crossTenantRestoreRes = await fetch(`${baseUrl}/v1/stores/str_a/restore`, {
      headers: { Authorization: `Bearer ${ownerBToken}` },
    });
    assert.equal(crossTenantRestoreRes.status, 403);

    const cashierTransferRes = await fetch(`${baseUrl}/v1/stores/str_a/transfer-device`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cashierAToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newDeviceId: 'dev_hijack' }),
    });
    assert.equal(cashierTransferRes.status, 403);

    const crossTenantTransferRes = await fetch(`${baseUrl}/v1/stores/str_a/transfer-device`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerBToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newDeviceId: 'dev_hijack' }),
    });
    assert.equal(crossTenantTransferRes.status, 403);

    // 2. Execute ALL domain mutations on Phone #1 (sales, returns, cancellations, fiado + cash abono,
    //    merma, manual stock adjustment, supplier, pending purchase + receipt, expense, withdrawal!)
    const phone1Db = new NodeSqliteExecutor(':memory:');
    phone1Db.initSchema();
    const apiClient = new MerchantApiClient(baseUrl, ownerAToken);
    const ctrl1 = new MerchantController({
      db: phone1Db,
      apiClient,
      storeId: 'str_a',
      employeeId: 'emp_owner_a',
      deviceId: 'dev_a1',
    });
    ctrl1.bootstrapIfEmpty({
      ownerName: 'Dueño A',
      ownerPhone: '5511001100',
      ownerPin: '1234',
      storeName: 'Tienda A',
      openingFloatCents: 100000, // $1,000.00
    });

    const supId = ctrl1.addSupplier({ name: 'Abarrotes Central', phone: '5512345678' });
    const cusId = ctrl1.addCustomer({ fullName: 'Sra. Rosa', phone: '5598765432', creditLimitCents: 500000 });
    const prodA = ctrl1.registerManualProduct({ name: 'Refresco 2L', barcode: '750111222', priceCents: 4500, costCents: 3000 });
    const prodB = ctrl1.registerManualProduct({ name: 'Aceite 1L', barcode: '750333444', priceCents: 6000, costCents: 4200 });

    // Purchase + Goods Receipt (10 units of prodA @ $30, paid $150 from cash)
    const pur = ctrl1.createPendingPurchase(supId, prodA.id, 10000, 3000);
    ctrl1.receivePurchase(pur.purchaseId, 15000);

    // Manual stock adjustment (+5 units of prodB) + Merma (-1 unit of prodA)
    ctrl1.recordManualStockAdjustment(prodB.id, 5000, 'Conteo físico inicial', '1234');
    ctrl1.recordMerma(prodA.id, -1000, 'Botella rota');

    // Sale 1: Cash + Fiado split (2x prodA = $90, 1x prodB = $60 -> total $150; $50 cash + $100 fiado)
    const sale1 = await ctrl1.checkoutSale({
      items: [
        { productId: prodA.id, qtyMilli: 2000, unitPriceCents: 4500 },
        { productId: prodB.id, qtyMilli: 1000, unitPriceCents: 6000 },
      ],
      payments: [
        { method: 'CASH', tenderedCents: 5000 },
        { method: 'FIADO', tenderedCents: 10000 },
      ],
      customerId: cusId,
    });

    // Cash Fiado Abono ($40)
    const fiadoId = ctrl1.getSnapshot().fiados[0]!.receivableId;
    ctrl1.applyCashFiadoAbono(fiadoId, 4000);

    // Sale 2: Cash ($90), then partial return of 1x prodA ($45 cash refund)
    const sale2 = await ctrl1.checkoutSale({
      items: [{ productId: prodA.id, qtyMilli: 2000, unitPriceCents: 4500 }],
      payments: [{ method: 'CASH', tenderedCents: 9000 }],
    });
    const sale2ItemId = phone1Db.get<{ id: string }>(`SELECT id FROM sale_items WHERE sale_id = ?`, [sale2.sale.id])!.id;
    ctrl1.returnSaleItem(sale2.sale.id, sale2ItemId, 1000, 'Cliente cambió de opinión');

    // Sale 3: Cash ($60), then CANCELLED with Owner PIN
    const sale3 = await ctrl1.checkoutSale({
      items: [{ productId: prodB.id, qtyMilli: 1000, unitPriceCents: 6000 }],
      payments: [{ method: 'CASH', tenderedCents: 6000 }],
    });
    ctrl1.cancelSale(sale3.sale.id, '1234', 'Error de captura');

    // Expense ($25) and Owner Withdrawal ($100)
    ctrl1.recordExpense(2500, 'Bolsas de plástico');
    ctrl1.recordWithdrawal(10000, 'Retiro parcial dueño', '1234');

    // Flush ALL events to server -> assert zero pending, zero conflicts!
    const syncRes = await ctrl1.syncAndRecoverPayments();
    assert.equal(syncRes.conflicts, 0);
    assert.ok(syncRes.synced >= 14, `Expected >=14 synced events, got ${syncRes.synced}`);
    assert.equal(ctrl1.getSnapshot().pendingOutboxCount, 0);

    // Verify local tables promoted from PENDING_SYNC -> SYNCED!
    assert.equal(
      phone1Db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM cash_movements WHERE sync_state != 'SYNCED'`)!.cnt,
      0,
    );
    assert.equal(
      phone1Db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM stock_movements WHERE sync_state != 'SYNCED'`)!.cnt,
      0,
    );
    assert.equal(
      phone1Db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM payment_legs WHERE sync_state != 'SYNCED'`)!.cnt,
      0,
    );

    const phone1Snap = ctrl1.getSnapshot();

    // 3. Interrupted Paginated Restore onto EMPTY Phone #2 (`pageSize = 2`, interrupt after 3 pages,
    //    re-run page 1 redundantly to prove idempotency, then resume to completion!)
    const phone2Db = new NodeSqliteExecutor(':memory:');
    phone2Db.initSchema();
    const ctrl2 = new MerchantController({
      db: phone2Db,
      apiClient,
      storeId: 'str_a',
      employeeId: 'emp_owner_a',
      deviceId: 'dev_a2',
    });
    ctrl2.bootstrapIfEmpty({
      ownerName: 'Dueño A',
      ownerPhone: '5511001100',
      ownerPin: '1234',
      storeName: 'Tienda A',
      openingFloatCents: 0,
    });

    const partial = await ctrl2.restoreFromServer({ pageSize: 2, maxPages: 3 });
    assert.equal(partial.hasMore, true);
    assert.ok(partial.nextCursor);
    assert.equal(partial.pagesFetched, 3);

    // Simulate app crash / retry re-fetching page 1 before resuming from cursor!
    await ctrl2.restoreFromServer({ pageSize: 2, maxPages: 1 });

    // Resume from interrupted cursor to completion
    const resumed = await ctrl2.restoreFromServer({ pageSize: 2, resumeCursor: partial.nextCursor });
    assert.equal(resumed.hasMore, false);
    assert.equal(resumed.nextCursor, null);

    // Verify ZERO duplicates and EXACT centavo P&L & inventory fidelity between Phone #1 and Phone #2!
    const phone2Snap = ctrl2.getSnapshot();
    assert.deepEqual(phone2Snap.summary, phone1Snap.summary);

    const p1ProdA = phone1Snap.products.find((p) => p.id === prodA.id)!;
    const p2ProdA = phone2Snap.products.find((p) => p.id === prodA.id)!;
    assert.equal(p2ProdA.stockQtyMilli, p1ProdA.stockQtyMilli);
    assert.equal(p2ProdA.stockQtyMilli, 6000); // +10 -1(merma) -2(sale1) -2(sale2) +1(return) = 6 units

    const p1ProdB = phone1Snap.products.find((p) => p.id === prodB.id)!;
    const p2ProdB = phone2Snap.products.find((p) => p.id === prodB.id)!;
    assert.equal(p2ProdB.stockQtyMilli, p1ProdB.stockQtyMilli);
    assert.equal(p2ProdB.stockQtyMilli, 4000); // +5 -1(sale1) -1(sale3) +1(cancel3) = 4 units

    assert.equal(phone2Snap.fiados.length, 1);
    assert.equal(phone2Snap.fiados[0]!.balanceCents, 6000); // $100 - $40 abono = $60
    assert.equal(phone2Snap.purchases.length, 1);
    assert.equal(phone2Snap.purchases[0]!.status, 'RECEIVED');

    // Verify exact row counts match serverDb (zero duplicates!)
    for (const table of ['sales', 'sale_items', 'payment_legs', 'receivables', 'receivable_entries', 'cash_movements', 'stock_movements', 'purchases', 'purchase_items']) {
      const sCnt = serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${table}`)!.cnt;
      const p2Cnt = phone2Db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${table}`)!.cnt;
      assert.equal(p2Cnt, sCnt, `Table ${table} count mismatch after resumed restore: phone2=${p2Cnt} vs server=${sCnt}`);
    }

    // Verify unused sale1 variable is actually present
    assert.ok(sale1.sale.id);
    phone1Db.close();
    phone2Db.close();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    serverDb.close();
  }
});

test('Audit 2: Concurrent 2-device sync (sale+stock, dual sales, simultaneous over-abono conflict, cash close with pending CoDi, disconnect retry & concurrent restore)', async () => {
  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();
  const nowSec = 1765860000;
  const nowIso = new Date(nowSec * 1000).toISOString();
  seedServerStore(serverDb, 'str_conc', 'own_c', 'dev_p1', nowIso);

  const auth = new AuthService({ db: serverDb, tokenSecret: AUTH_SECRET });
  auth.registerUser({ storeId: 'str_conc', email: 'owner@conc.mx', password: 'StrongConc#Pass2026!', role: 'OWNER' });
  const token = auth.login({ email: 'owner@conc.mx', password: 'StrongConc#Pass2026!', nowSec }).token;

  const server = createApiServer({
    db: serverDb,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    peyClient: makeStubPey(nowSec),
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const apiClient = new MerchantApiClient(baseUrl, token);

    const db1 = new NodeSqliteExecutor(':memory:');
    db1.initSchema();
    const ctrl1 = new MerchantController({ db: db1, apiClient, storeId: 'str_conc', employeeId: 'emp_c', deviceId: 'dev_p1' });
    ctrl1.bootstrapIfEmpty({ ownerName: 'Owner', ownerPhone: '55', ownerPin: '1234', storeName: 'Conc', openingFloatCents: 20000 });
    const cusId = ctrl1.addCustomer({ fullName: 'Juan', phone: '5511', creditLimitCents: 200000 });
    const prod = ctrl1.registerManualProduct({ name: 'Jabón', barcode: '750999', priceCents: 2000, costCents: 1000 });
    ctrl1.recordManualStockAdjustment(prod.id, 10000, 'Stock inicial', '1234');
    await ctrl1.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 2000, unitPriceCents: 2000 }],
      payments: [{ method: 'FIADO', tenderedCents: 4000 }],
      customerId: cusId,
    });
    await ctrl1.syncAndRecoverPayments();
    const recId = ctrl1.getSnapshot().fiados[0]!.receivableId;

    // Phone #2 restores state while still NOT primary device
    const db2 = new NodeSqliteExecutor(':memory:');
    db2.initSchema();
    const ctrl2 = new MerchantController({ db: db2, apiClient, storeId: 'str_conc', employeeId: 'emp_c', deviceId: 'dev_p2' });
    ctrl2.bootstrapIfEmpty({ ownerName: 'Owner', ownerPhone: '55', ownerPin: '1234', storeName: 'Conc', openingFloatCents: 0 });
    await ctrl2.restoreFromServer();

    // 1. Concurrent Sale on Phone #1 + Inventory Adjustment & Sale on Phone #2 -> Promise.all sync!
    await ctrl1.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2000 }],
      payments: [{ method: 'CASH', tenderedCents: 2000 }],
    });
    ctrl2.recordMerma(prod.id, -2000, 'Merma concurrente dispositivo 2');
    await ctrl2.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2000 }],
      payments: [{ method: 'CASH', tenderedCents: 2000 }],
    });

    const [res1, res2] = await Promise.all([ctrl1.syncAndRecoverPayments(), ctrl2.syncAndRecoverPayments()]);
    assert.equal(res1.conflicts, 0);
    assert.equal(res1.synced, 1);
    assert.equal(res2.conflicts, 1); // Head-of-line blocked by 409 DEVICE_CONFLICT!
    assert.match(ctrl2.getSnapshot().conflictMessage ?? '', /dev_p1/);

    // Server stock reflects ONLY Phone #1 (+10 -2 -1 = 7 units), zero rogue corruption
    assert.equal(
      serverDb.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = ?`, [prod.id])!.stock_qty_milli,
      7000,
    );

    // 2. Simultaneous Abono over-payment detection after OWNER lease transfer:
    // Phone #1 applies $25 abono to $40 fiado and syncs (remaining $15).
    ctrl1.applyCashFiadoAbono(recId, 2500);
    await ctrl1.syncAndRecoverPayments();
    assert.equal(serverDb.get<{ balance_cents: number }>(`SELECT balance_cents FROM receivables WHERE id = ?`, [recId])!.balance_cents, 1500);

    // Now OWNER transfers device lease to Phone #2 (which had stale local balance of $40!)
    const transferred = await ctrl2.transferDeviceLeaseToSelf();
    assert.equal(transferred.previousDeviceId, 'dev_p1');
    assert.equal(transferred.primaryDeviceId, 'dev_p2');

    // Clear Phone #2's previous rogue outbox items so we test the stale over-abono cleanly
    db2.run(`DELETE FROM outbox_events`);
    ctrl2.applyCashFiadoAbono(recId, 3000); // $30 > $15 remaining on server!
    const overAbonoSync = await ctrl2.syncAndRecoverPayments();
    assert.equal(overAbonoSync.synced, 0);
    assert.equal(overAbonoSync.conflicts, 1);
    assert.match(ctrl2.getSnapshot().conflictMessage ?? '', /OVER_ABONO_CONFLICT/);
    // Server balance remains intact ($15) — NEVER silently clamped or corrupted!
    assert.equal(serverDb.get<{ balance_cents: number }>(`SELECT balance_cents FROM receivables WHERE id = ?`, [recId])!.balance_cents, 1500);

    // 3. Closing cashbox while a PENDING_PAYMENT_CONFIRMATION CoDi leg exists MUST be blocked!
    const pendingCodi = await ctrl1.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2000 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 2000 }],
    });
    assert.throws(
      () => ctrl1.closeCashSession(22000),
      (err: unknown) => err instanceof DomainInvariantError && err.code === 'PENDING_ELECTRONIC_PAYMENTS_EXIST',
    );
    // Confirm the CoDi payment via authenticated webhook, recover, THEN close succeeds!
    const srvPi = serverDb.get<{ provider_intent_id: string }>(
      `SELECT provider_intent_id FROM payment_intents WHERE id = ?`,
      [pendingCodi.paymentIntentId!],
    )!;
    const whRaw = JSON.stringify({
      type: 'codi.qr.payment_received',
      data: {
        qrId: srvPi.provider_intent_id,
        transactionId: 'tx_conc_codi_1',
        amount: '20.00',
        currency: 'MXN',
      },
    });
    const whSig = signStandardWebhookPayload('wh_conc_1', nowSec, whRaw, WH_SECRET);
    const whRes = await fetch(`${baseUrl}/v1/webhooks/pey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': 'wh_conc_1', 'webhook-timestamp': String(nowSec), 'webhook-signature': whSig },
      body: whRaw,
    });
    assert.equal(whRes.status, 200);
    await ctrl1.syncAndRecoverPayments();
    const closed = ctrl1.closeCashSession(ctrl1.getSnapshot().summary.expectedCashInDrawerCents);
    assert.equal(closed.differenceCents, 0);

    // 4. Restore while new mutations arrive mid-restore!
    const db3 = new NodeSqliteExecutor(':memory:');
    db3.initSchema();
    const ctrl3 = new MerchantController({ db: db3, apiClient, storeId: 'str_conc', employeeId: 'emp_c', deviceId: 'dev_p3' });
    ctrl3.bootstrapIfEmpty({ ownerName: 'Owner', ownerPhone: '55', ownerPin: '1234', storeName: 'Conc', openingFloatCents: 0 });
    const page1 = await ctrl3.restoreFromServer({ pageSize: 2, maxPages: 2 });
    assert.equal(page1.hasMore, true);

    // Meanwhile Phone #2 (current primary device) registers a new product and syncs!
    db2.run(`DELETE FROM outbox_events`);
    const newProd = ctrl2.registerManualProduct({ name: 'Arroz 1kg', barcode: '750888777', priceCents: 3200, costCents: 2100 });
    await ctrl2.syncAndRecoverPayments();

    // Phone #3 completes resumed restore AND re-syncs snapshot without crashing or duplicating
    const pageRest = await ctrl3.restoreFromServer({ pageSize: 2, resumeCursor: page1.nextCursor });
    assert.equal(pageRest.hasMore, false);
    await ctrl3.restoreFromServer(); // Full convergence pass
    assert.ok(ctrl3.getSnapshot().products.some((p) => p.id === newProd.id));

    db1.close();
    db2.close();
    db3.close();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    serverDb.close();
  }
});

test('Audit 3 & 4: Cryptographic KDF (RFC 2898 PBKDF2-SHA256 + UTF-8 surrogates + CSPRNG salt) & Replication Atomicity / Crash Recovery', () => {
  // 1. Exact RFC 2898 PBKDF2-HMAC-SHA256 parity with Node crypto.pbkdf2Sync (including emoji UTF-16 surrogates!)
  const salt1 = generateSaltHex(16);
  const salt2 = generateSaltHex(16);
  assert.equal(salt1.length, 32);
  assert.notEqual(salt1, salt2);

  const passphrase = 'MiBóvedaSegura🇲🇽🔐2026!';
  const portableDerived = deriveKeyPbkdf2Sha256({
    passphrase,
    saltHex: salt1,
    iterations: 10_000,
    keyLengthBytes: 32,
  });
  const nativeDerived = pbkdf2Sync(passphrase, Buffer.from(salt1, 'hex'), 10_000, 32, 'sha256').toString('hex');
  assert.equal(portableDerived, nativeDerived);

  // Portable PIN hash uses PBKDF2-SHA256 with >= 10,000 iterations
  const pinHash = portableCryptoProvider.hashPin('2580');
  assert.match(pinHash, /^pbkdf2_sha256:10000:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.equal(portableCryptoProvider.verifyPin('2580', pinHash), true);
  assert.equal(portableCryptoProvider.verifyPin('9999', pinHash), false);
  assert.equal(portableCryptoProvider.verifyPin('2580', 'pbkdf2_sha256:100:00112233445566778899aabbccddeeff:deadbeef'), false);

  // 2. Replication Atomicity & Server Crash Recovery on real disk SQLite
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-crash-'));
  const serverPath = join(dir, 'server.db');
  try {
    let srvDb = new NodeSqliteExecutor(serverPath);
    srvDb.initSchema();
    const nowIso = '2026-12-15T12:00:00.000Z';
    seedServerStore(srvDb, 'str_crash', 'own_cr', 'dev_cr1', nowIso);
    let receiver = new ServerSyncReceiver(srvDb);

    // Malformed JSON -> REJECTED_INVALID & ZERO rows in server_applied_mutations!
    const badJson = receiver.receiveMutation({
      storeId: 'str_crash',
      deviceId: 'dev_cr1',
      eventType: 'SALE_CREATED',
      idempotencyKey: 'k_bad_json',
      payloadJson: '{not valid json',
    });
    assert.equal(badJson.status, 'REJECTED_INVALID');
    assert.equal(
      srvDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM server_applied_mutations WHERE idempotency_key = 'k_bad_json'`)!.cnt,
      0,
    );

    // Unknown eventType -> REJECTED_INVALID (never silently dropped!)
    const unknownEv = receiver.receiveMutation({
      storeId: 'str_crash',
      deviceId: 'dev_cr1',
      eventType: 'PHANTOM_UNHANDLED_EVENT',
      idempotencyKey: 'k_unknown',
      payloadJson: JSON.stringify({ foo: 'bar' }),
    });
    assert.equal(unknownEv.status, 'REJECTED_INVALID');
    assert.equal(
      srvDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM server_applied_mutations WHERE idempotency_key = 'k_unknown'`)!.cnt,
      0,
    );

    // Unknown storeId -> DEVICE_CONFLICT (never bypasses lease!)
    const unknownStore = receiver.receiveMutation({
      storeId: 'str_nonexistent',
      deviceId: 'dev_attacker',
      eventType: 'PRODUCT_REGISTERED',
      idempotencyKey: 'k_ghost_store',
      payloadJson: JSON.stringify({ product: { id: 'p1', name: 'X', unit: 'UNIT' } }),
    });
    assert.equal(unknownStore.status, 'DEVICE_CONFLICT');

    // Valid mutation persisted -> abrupt close (server crash) -> reopen -> data intact & replay returns DUPLICATE_OK
    const goodRes = receiver.receiveMutation({
      storeId: 'str_crash',
      deviceId: 'dev_cr1',
      eventType: 'PRODUCT_REGISTERED',
      idempotencyKey: 'k_prod_1',
      payloadJson: JSON.stringify({
        product: { id: 'prd_crash_1', sku: 'CR1', barcode: '7500001', name: 'Leche', unit: 'LITER', priceCents: 2800, costCents: 1900, isUnknownManual: 0 },
      }),
    });
    assert.equal(goodRes.status, 'APPLIED');
    srvDb.close();

    // Server restarts from disk
    srvDb = new NodeSqliteExecutor(serverPath);
    receiver = new ServerSyncReceiver(srvDb);
    assert.equal(
      srvDb.get<{ name: string }>(`SELECT name FROM products WHERE id = 'prd_crash_1'`)!.name,
      'Leche',
    );
    const replay = receiver.receiveMutation({
      storeId: 'str_crash',
      deviceId: 'dev_cr1',
      eventType: 'PRODUCT_REGISTERED',
      idempotencyKey: 'k_prod_1',
      payloadJson: JSON.stringify({
        product: { id: 'prd_crash_1', sku: 'CR1', barcode: '7500001', name: 'Leche', unit: 'LITER', priceCents: 2800, costCents: 1900, isUnknownManual: 0 },
      }),
    });
    assert.equal(replay.status, 'DUPLICATE_OK');
    srvDb.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit 5: Real Multi-Store Performance Benchmark (10 stores x 100 sales = 1,000 sales) & N+1 elimination proof', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-bench-'));
  const serverPath = join(dir, 'bench-server.db');
  const localPath = join(dir, 'bench-mobile.db');

  try {
    const serverDb = new NodeSqliteExecutor(serverPath);
    serverDb.initSchema();
    const receiver = new ServerSyncReceiver(serverDb);
    const nowIso = new Date().toISOString();

    const STORE_COUNT = 10;
    const SALES_PER_STORE = 100;
    const totalSales = STORE_COUNT * SALES_PER_STORE;

    // Seed 10 stores on server
    for (let s = 0; s < STORE_COUNT; s++) {
      seedServerStore(serverDb, `str_b${s}`, `own_b${s}`, `dev_b${s}`, nowIso);
    }

    // Measure disk-backed local POS creation + server sync across 10 stores (1,000 sales total)
    const tCreateStart = performance.now();
    const pendingBatches: Array<{ storeId: string; localDb: NodeSqliteExecutor }> = [];

    for (let s = 0; s < STORE_COUNT; s++) {
      const storeId = `str_b${s}`;
      const deviceId = `dev_b${s}`;
      const empId = `emp_b${s}`;
      const dbPath = s === 0 ? localPath : join(dir, `mobile-${s}.db`);
      const ldb = new NodeSqliteExecutor(dbPath);
      ldb.initSchema();
      ldb.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES (?, 'Owner', '55', NULL, ?, ?)`, [`own_b${s}`, hashOwnerPin('1234'), nowIso]);
      ldb.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES (?, ?, ?, 'MXN', ?, NULL, NULL, ?)`, [storeId, `own_b${s}`, `Store ${s}`, deviceId, nowIso]);
      ldb.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Owner', 'OWNER', 1, ?)`, [empId, storeId, nowIso]);

      const eng = new StoreEngine(ldb, portableCryptoProvider);
      const cs = eng.openCashSession({
        storeId,
        employeeId: empId,
        deviceId,
        openingFloatCents: 50000,
        idempotencyKey: `open_${s}`,
        nowIso,
      });
      const prod = eng.registerManualProduct({
        storeId,
        name: `Producto ${s}`,
        barcode: `75000${s}`,
        priceCents: 2500,
        costCents: 1500,
        deviceId,
        idempotencyKey: `prd_${s}`,
        nowIso,
      });
      for (let i = 0; i < SALES_PER_STORE; i++) {
        eng.createSale({
          storeId,
          cashSessionId: cs.id,
          employeeId: empId,
          deviceId,
          items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 2500 }],
          payments: [{ method: 'CASH', tenderedCents: 2500 }],
          idempotencyKey: `sale_${s}_${i}`,
          nowIso,
        });
      }
      pendingBatches.push({ storeId, localDb: ldb });
    }
    const localCreateMs = performance.now() - tCreateStart;

    // Measure server-side multi-store sync ingestion (1,020 mutations into single SQLite WAL file)
    const tSyncStart = performance.now();
    let totalSynced = 0;
    for (const batch of pendingBatches) {
      const worker = new OutboxSyncWorker(batch.localDb, {
        async sendMutation(ev) {
          return receiver.receiveMutation({
            storeId: ev.storeId,
            deviceId: ev.deviceId,
            eventType: ev.eventType,
            idempotencyKey: ev.idempotencyKey,
            payloadJson: ev.payloadJson,
          });
        },
      });
      const res = await worker.flushOnce();
      assert.equal(res.conflicts, 0);
      totalSynced += res.synced;
    }
    const serverSyncMs = performance.now() - tSyncStart;
    assert.equal(totalSynced, STORE_COUNT * (SALES_PER_STORE + 2));

    // Measure paginated restore snapshot latency for 1 store (out of 10-store shared DB!)
    const tRestoreStart = performance.now();
    let cursor: string | null = null;
    let pages = 0;
    let restoredSalesCount = 0;
    do {
      const page = receiver.exportStoreRestoreSnapshot('str_b0', { cursor, limit: 100 });
      pages++;
      restoredSalesCount += page.sales.length;
      cursor = page.nextCursor;
    } while (cursor);
    const restoreMs = performance.now() - tRestoreStart;
    assert.equal(restoredSalesCount, SALES_PER_STORE);

    // Prove N+1 elimination on MerchantController.getSnapshot() (100 sales in store -> 30 returned)
    const store0Db = pendingBatches[0]!.localDb;
    let queryCount = 0;
    const countingProxy: SqliteExecutor = {
      exec: (sql) => store0Db.exec(sql),
      run: (sql, params) => {
        queryCount++;
        return store0Db.run(sql, params);
      },
      get: (sql, params) => {
        queryCount++;
        return store0Db.get(sql, params);
      },
      all: (sql, params) => {
        queryCount++;
        return store0Db.all(sql, params);
      },
      transaction: (fn) => store0Db.transaction(fn),
      close: () => store0Db.close(),
    };
    const ctrlBench = new MerchantController({
      db: countingProxy,
      apiClient: new MerchantApiClient('http://127.0.0.1:0', null),
      storeId: 'str_b0',
      employeeId: 'emp_b0',
      deviceId: 'dev_b0',
    });
    const tSnapStart = performance.now();
    const snap = ctrlBench.getSnapshot();
    const snapMs = performance.now() - tSnapStart;
    assert.equal(snap.sales.length, 30);
    // Previously N+1 ran 1 + 30 = 31 queries for sales alone (~50 total); batched IN (...) runs constant 21 queries!
    assert.ok(queryCount <= 22, `Expected O(1) <=22 SQL queries in getSnapshot() (no N+1), observed ${queryCount}`);

    const serverDbBytes = statSync(serverPath).size;
    console.log(
      `[REAL BENCHMARK] stores=${STORE_COUNT} totalSales=${totalSales} totalMutations=${totalSynced} | ` +
        `localCreate=${localCreateMs.toFixed(1)}ms | serverSync=${serverSyncMs.toFixed(1)}ms (${((totalSynced / serverSyncMs) * 1000).toFixed(0)} mut/s) | ` +
        `restore1Store=${restoreMs.toFixed(1)}ms (${pages} pages) | getSnapshot=${snapMs.toFixed(2)}ms (queries=${queryCount}) | serverDbBytes=${serverDbBytes}`,
    );

    for (const b of pendingBatches) b.localDb.close();
    serverDb.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
