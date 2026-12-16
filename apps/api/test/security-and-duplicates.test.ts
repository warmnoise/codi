import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  AuthService,
  StoreEngine,
  nodeCryptoProvider,
  hashOwnerPin,
  hashPasswordArgon2id,
  verifyPasswordArgon2id,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../src/server.ts';
import type { PeyClient } from '../src/pey-client.ts';
import { MerchantApiClient } from '../../../packages/domain/src/api-client.ts';
import { MerchantController } from '../../../packages/domain/src/merchant-controller.ts';

const WH_SECRET = `whsec_${Buffer.from('sec-audit-webhook-secret-32bytes').toString('base64')}`;
const AUTH_SECRET = 'sec-audit-auth-token-secret-min-32-bytes-ok!';

test('Mandatory Security & Duplicate-Prevention Suite (All 10 Scenarios from Addendum #6)', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const now = '2026-12-15T16:00:00.000Z';
  const nowSec = 1765820000;

  // Seed 2 isolated stores
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_a', 'Dueño A', '5501', NULL, ?, ?)`, [hashOwnerPin('1111'), now]);
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_b', 'Dueño B', '5502', NULL, ?, ?)`, [hashOwnerPin('2222'), now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_a', 'own_a', 'Tienda A', 'MXN', 'dev_a', NULL, NULL, ?)`, [now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_b', 'own_b', 'Tienda B', 'MXN', 'dev_b', NULL, NULL, ?)`, [now]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_a', 'str_a', 'Dueño A', 'OWNER', 1, ?)`, [now]);

  // Seed one active sale on server for duplicate-charge tests
  const engine = new StoreEngine(db, nodeCryptoProvider);
  const cs = engine.openCashSession({
    storeId: 'str_a',
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    openingFloatCents: 0,
    idempotencyKey: 'open_sec',
  });
  const sale = engine.createSale({
    storeId: 'str_a',
    cashSessionId: cs.id,
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    items: [{ productName: 'Servicio', qtyMilli: 1000, unitPriceCents: 45000, manualUnitCostCents: 0 }],
    payments: [{ method: 'CODI_QR', tenderedCents: 45000 }],
    idempotencyKey: 'sale_sec_1',
  });

  let peyCreateQrCalls = 0;
  let simulateTimeout = false;
  let simulateDisconnect = false;

  const stubPey: PeyClient = {
    async createCodiQr(req) {
      peyCreateQrCalls += 1;
      if (simulateTimeout) {
        await new Promise((r) => setTimeout(r, 15));
        throw new Error('Upstream pey timeout after request dispatched');
      }
      if (simulateDisconnect) {
        throw new Error('ECONNRESET network lost');
      }
      await new Promise((r) => setTimeout(r, 20));
      return {
        providerIntentId: `pey_qr_${req.reference}`,
        qrPayload: `codi://pay/${req.reference}`,
        expiresAt: '2026-12-15T16:15:00.000Z',
      };
    },
    async createPaymentLink(req) {
      return {
        providerIntentId: `pey_lnk_${req.reference}`,
        paymentUrl: `https://pay.pey.mx/${req.reference}`,
        expiresAt: '2026-12-16T16:00:00.000Z',
      };
    },
  };

  const deliveredRecoveryTokens = new Map<string, string>();

  const server = createApiServer({
    db,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
    onRecoveryToken: (email, token) => {
      deliveredRecoveryTokens.set(email, token);
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // === TEST 9: Argon2id password policy, wrong password, brute-force lockout & account recovery ===
    const argonHash = hashPasswordArgon2id('ValidStore#Pass2026!');
    assert.match(argonHash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    assert.equal(verifyPasswordArgon2id('ValidStore#Pass2026!', argonHash), true);
    assert.equal(verifyPasswordArgon2id('WrongStore#Pass2026!', argonHash), false);

    // Weak 4-digit PIN rejected as account password
    const weakReg = await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'str_a', email: 'owner_a@mx.com', password: '1234', role: 'OWNER' }),
    });
    assert.equal(weakReg.status, 400);

    // Register OWNER A (initial store owner), then login to authorize CASHIER A registration, plus OWNER B on store B
    const regA = await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'str_a', email: 'owner_a@mx.com', password: 'ValidStore#Pass2026!', role: 'OWNER' }),
    });
    assert.equal(regA.status, 201);
    const bootstrapLoginA = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner_a@mx.com', password: 'ValidStore#Pass2026!' }),
    });
    const bootstrapTokenA = ((await bootstrapLoginA.json()) as { token: string }).token;

    const regCashierA = await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bootstrapTokenA}` },
      body: JSON.stringify({ storeId: 'str_a', email: 'cashier_a@mx.com', password: 'ValidCashier#Pass2026!', role: 'CASHIER' }),
    });
    assert.equal(regCashierA.status, 201);
    await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'str_b', email: 'owner_b@mx.com', password: 'ValidStoreB#Pass2026!', role: 'OWNER' }),
    });

    // Brute-force lockout after 5 wrong passwords
    for (let i = 0; i < 4; i++) {
      const bad = await fetch(`${base}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner_a@mx.com', password: 'WrongPassword#2026!' }),
      });
      assert.equal(bad.status, 401);
    }
    const locked = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner_a@mx.com', password: 'WrongPassword#2026!' }),
    });
    assert.equal(locked.status, 429);

    // Account recovery delivers token ONLY out-of-band (never in HTTP JSON!), resets password & revokes prior sessions
    const recReq = await fetch(`${base}/v1/auth/recover/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner_a@mx.com' }),
    });
    const recBody = (await recReq.json()) as Record<string, unknown>;
    assert.equal(recBody.recoveryToken, undefined);
    const recoveryToken = deliveredRecoveryTokens.get('owner_a@mx.com')!;
    assert.ok(recoveryToken);
    const recConf = await fetch(`${base}/v1/auth/recover/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recoveryToken, newPassword: 'RecoveredStore#Pass2026!' }),
    });
    assert.equal(recConf.status, 200);
    // Prior session token from before password reset MUST now be revoked (401)!
    const revokedCheck = await fetch(`${base}/v1/stores/str_a/payment-events?sinceSeq=0`, {
      headers: { Authorization: `Bearer ${bootstrapTokenA}` },
    });
    assert.equal(revokedCheck.status, 401);

    const loginA = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner_a@mx.com', password: 'RecoveredStore#Pass2026!' }),
    });
    assert.equal(loginA.status, 200);
    const tokenA = ((await loginA.json()) as { token: string }).token;

    const loginCashierA = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'cashier_a@mx.com', password: 'ValidCashier#Pass2026!' }),
    });
    const tokenCashierA = ((await loginCashierA.json()) as { token: string }).token;

    const loginB = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner_b@mx.com', password: 'ValidStoreB#Pass2026!' }),
    });
    const tokenB = ((await loginB.json()) as { token: string }).token;

    // === TEST 8: Cross-tenant access attempt & Role enforcement ===
    const crossTenant = await fetch(`${base}/v1/stores/str_a/payment-events?sinceSeq=0`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(crossTenant.status, 403);

    const cashierAdminAttempt = await fetch(`${base}/v1/stores/str_a/discrepancies`, {
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    assert.equal(cashierAdminAttempt.status, 403);

    // === TEST 7: Two concurrent requests registering the same product in same store (1 succeeds, 1 returns 409) ===
    const [p1, p2] = await Promise.all([
      fetch(`${base}/v1/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ storeId: 'str_a', name: 'Coca 600ml', barcode: '7501055300075', priceCents: 2000, costCents: 1400 }),
      }),
      fetch(`${base}/v1/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ storeId: 'str_a', name: 'Coca 600ml', barcode: '7501055300075', priceCents: 2000, costCents: 1400 }),
      }),
    ]);
    assert.deepEqual([p1.status, p2.status].sort(), [201, 409]);

    // Same barcode in DIFFERENT store B MUST succeed!
    const pStoreB = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ storeId: 'str_b', name: 'Coca 600ml', barcode: '7501055300075', priceCents: 2100, costCents: 1400 }),
    });
    assert.equal(pStoreB.status, 201);

    // Product WITHOUT barcode: duplicate normalized name+unit in same store blocked
    const nb1 = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ storeId: 'str_a', name: '  Tornillo 1/4  ', unit: 'UNIT', priceCents: 500 }),
    });
    const nb2 = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ storeId: 'str_a', name: 'tornillo 1/4', unit: 'UNIT', priceCents: 500 }),
    });
    assert.equal(nb1.status, 201);
    assert.equal(nb2.status, 409);

    // === TEST 2 & TEST 6: Re-sending identical HTTP payment request & Two devices charging the same sale ===
    const qrReq1 = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        saleId: sale.id,
        amountCents: 45000,
        concept: 'Servicio',
        idempotencyKey: 'pay_sale_a_idem',
      }),
    });
    assert.equal(qrReq1.status, 201);
    const qrData1 = (await qrReq1.json()) as { paymentIntentId: string; providerIntentId: string };

    // Re-send EXACT same HTTP request -> 200 idempotent replay, pey NOT called again!
    const qrReplay = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        saleId: sale.id,
        amountCents: 45000,
        concept: 'Servicio',
        idempotencyKey: 'pay_sale_a_idem',
      }),
    });
    assert.equal(qrReplay.status, 200);
    assert.equal(peyCreateQrCalls, 1);

    // Second device tries to charge the SAME sale with a NEW idempotencyKey -> 409 DUPLICATE_ACTIVE_PAYMENT!
    const dev2Charge = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        saleId: sale.id,
        amountCents: 45000,
        concept: 'Servicio',
        idempotencyKey: 'dev2_new_key_same_sale',
      }),
    });
    assert.equal(dev2Charge.status, 409);
    assert.equal(peyCreateQrCalls, 1);

    // === TEST 3: Timeout after sending request to pey -> NEVER generates a 2nd QR on retry! ===
    simulateTimeout = true;
    const toRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        amountCents: 20000,
        concept: 'Timeout Test',
        idempotencyKey: 'timeout_idem_1',
      }),
    });
    assert.equal(toRes.status, 504);
    assert.equal(peyCreateQrCalls, 2);

    // Retry with same idempotencyKey -> 409 PAYMENT_INTENT_IN_FLIGHT_OR_UNCERTAIN (pey NOT called again!)
    simulateTimeout = false;
    const toRetry = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        amountCents: 20000,
        concept: 'Timeout Test',
        idempotencyKey: 'timeout_idem_1',
      }),
    });
    assert.equal(toRetry.status, 409);
    assert.equal(peyCreateQrCalls, 2);

    // === TEST 4: Connection loss during checkout -> clean error, no fake confirmation ===
    simulateDisconnect = true;
    const dcRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        storeId: 'str_a',
        amountCents: 15000,
        concept: 'Disconnect Test',
        idempotencyKey: 'disconnect_idem_1',
      }),
    });
    assert.equal(dcRes.status, 504);
    simulateDisconnect = false;

    // === TEST 5: Webhook received multiple times -> processed strictly once ===
    const rawWh = JSON.stringify({
      type: 'codi.qr.payment_received',
      data: { qrId: qrData1.providerIntentId, currency: 'MXN', amount: '450.00', transactionId: 'tx_multi_1' },
    });
    const whSig = signStandardWebhookPayload('wh_dup_check_1', nowSec, rawWh, WH_SECRET);
    const wh1 = await fetch(`${base}/v1/webhooks/pey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': 'wh_dup_check_1', 'webhook-timestamp': String(nowSec), 'webhook-signature': whSig },
      body: rawWh,
    });
    const wh2 = await fetch(`${base}/v1/webhooks/pey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': 'wh_dup_check_1', 'webhook-timestamp': String(nowSec), 'webhook-signature': whSig },
      body: rawWh,
    });
    assert.equal(((await wh1.json()) as { processingStatus: string }).processingStatus, 'PROCESSED');
    assert.equal(((await wh2.json()) as { processingStatus: string }).processingStatus, 'DUPLICATE_IGNORED');

    // === TEST 1 & TEST 10: Mobile double-tap on "Cobrar" + App restart while payment is pending ===
    const dir = mkdtempSync(join(tmpdir(), 'merchant-os-sec-restart-'));
    const mobileFile = join(dir, 'mobile.db');
    let mobDb = new NodeSqliteExecutor(mobileFile);
    mobDb.initSchema();
    const apiClient = new MerchantApiClient(base, tokenA);
    let ctrl = new MerchantController({ db: mobDb, apiClient, storeId: 'str_a', employeeId: 'emp_a', deviceId: 'dev_a' });
    ctrl.bootstrapIfEmpty({ ownerName: 'Dueño A', ownerPhone: '5501', ownerPin: '1111', storeName: 'Tienda A', openingFloatCents: 0 });

    const callsBeforeDoubleTap = peyCreateQrCalls;
    // Simulate rapid double-tap on "Cobrar" with the same cart checkoutIdempotencyKey
    const tap1 = ctrl.checkoutSale({
      items: [{ productName: 'Batería', qtyMilli: 1000, unitPriceCents: 30000, manualUnitCostCents: 0 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 30000 }],
      checkoutIdempotencyKey: 'double_tap_cart_1',
    });
    const tap2 = ctrl.checkoutSale({
      items: [{ productName: 'Batería', qtyMilli: 1000, unitPriceCents: 30000, manualUnitCostCents: 0 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 30000 }],
      checkoutIdempotencyKey: 'double_tap_cart_1',
    });
    const [resTap1, resTap2] = await Promise.allSettled([tap1, tap2]);
    assert.equal(resTap1.status, 'fulfilled');
    assert.equal(resTap2.status, 'rejected'); // Second tap blocked cleanly by in-flight lock!
    assert.equal(peyCreateQrCalls, callsBeforeDoubleTap + 1); // Strictly 1 charge sent to pey!

    // Simulate app restart while payment is PENDING_PAYMENT_CONFIRMATION
    const pendingIntentId = resTap1.status === 'fulfilled' ? resTap1.value.paymentIntentId! : '';
    assert.equal(ctrl.getSnapshot().pendingElectronicCount, 1);
    mobDb.close();

    // Server receives pey webhook while mobile app is DEAD/restarting
    const srvIntent = db.get<{ provider_intent_id: string }>(`SELECT provider_intent_id FROM payment_intents WHERE id = ?`, [pendingIntentId])!;
    const restartWhRaw = JSON.stringify({
      type: 'codi.qr.payment_received',
      data: { qrId: srvIntent.provider_intent_id, currency: 'MXN', amount: '300.00', transactionId: 'tx_restart_ok' },
    });
    const restartSig = signStandardWebhookPayload('wh_restart_1', nowSec, restartWhRaw, WH_SECRET);
    const restartWhRes = await fetch(`${base}/v1/webhooks/pey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': 'wh_restart_1', 'webhook-timestamp': String(nowSec), 'webhook-signature': restartSig },
      body: restartWhRaw,
    });
    assert.equal(restartWhRes.status, 200);

    // Reopen mobile SQLite after restart -> pending payment still persisted -> recovers CONFIRMED from server!
    mobDb = new NodeSqliteExecutor(mobileFile);
    ctrl = new MerchantController({ db: mobDb, apiClient, storeId: 'str_a', employeeId: 'emp_a', deviceId: 'dev_a' });
    assert.equal(ctrl.getSnapshot().pendingElectronicCount, 1);
    const recov = await ctrl.syncAndRecoverPayments();
    assert.ok(recov.recoveredPayments >= 1);
    assert.equal(ctrl.getSnapshot().pendingElectronicCount, 0);

    mobDb.close();
    rmSync(dir, { recursive: true, force: true });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
