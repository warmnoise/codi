import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  StoreEngine,
  nodeCryptoProvider,
  hashOwnerPin,
  hashPasswordArgon2id,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { loadRuntimeConfig } from '../src/config.ts';
import { createApiServer } from '../src/server.ts';
import type { PeyClient } from '../src/pey-client.ts';

const WH_SECRET = `whsec_${Buffer.from('adversarial-audit-secret-32bytes').toString('base64')}`;
const AUTH_SECRET = 'adversarial-audit-auth-secret-32-chars-min!';

test('Adversarial Audit A/B/C/D: Auth, Config, Product SKU Integrity & pey Lost-Response / Out-of-Order / Overpay / Post-Expiry', async () => {
  // === B. Environment config separation (local vs sandbox vs production) ===
  const localCfg = loadRuntimeConfig({
    APP_ENV: 'local',
    PEY_WEBHOOK_SECRET: WH_SECRET,
    AUTH_TOKEN_SECRET: AUTH_SECRET,
  });
  assert.equal(localCfg.host, '127.0.0.1');
  assert.equal(localCfg.peyApiBaseUrl, 'https://api.pey.mx');

  const sandboxCfg = loadRuntimeConfig({
    APP_ENV: 'sandbox',
    HOST: '10.0.0.5',
    PORT: '9000',
    PEY_API_KEY: 'sandbox_key_placeholder',
    PEY_WEBHOOK_SECRET: WH_SECRET,
    AUTH_TOKEN_SECRET: AUTH_SECRET,
  });
  assert.equal(sandboxCfg.host, '10.0.0.5');
  assert.equal(sandboxCfg.port, 9000);

  // Sandbox/production fail closed if HOST or PEY_API_KEY missing or non-HTTPS in prod
  assert.throws(() => loadRuntimeConfig({ APP_ENV: 'production', PEY_WEBHOOK_SECRET: WH_SECRET, AUTH_TOKEN_SECRET: AUTH_SECRET }));
  assert.throws(() =>
    loadRuntimeConfig({
      APP_ENV: 'production',
      HOST: '10.0.0.10',
      PEY_API_KEY: 'k',
      PEY_API_BASE_URL: 'http://insecure.pey.mx',
      PEY_WEBHOOK_SECRET: WH_SECRET,
      AUTH_TOKEN_SECRET: AUTH_SECRET,
    }),
  );

  // === A. Argon2id unique random salt per hash ===
  const h1 = hashPasswordArgon2id('SameStrong#Pass2026!');
  const h2 = hashPasswordArgon2id('SameStrong#Pass2026!');
  assert.notEqual(h1, h2);
  assert.notEqual(h1.split('$')[4], h2.split('$')[4]);

  // Setup DB + Server
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const nowSec = 1765830000;
  const nowIso = new Date(nowSec * 1000).toISOString();
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Owner 1', '55', NULL, ?, ?)`, [hashOwnerPin('1234'), nowIso]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_1', 'own_1', 'Tienda 1', 'MXN', 'dev_1', NULL, NULL, ?)`, [nowIso]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_1', 'str_1', 'Owner 1', 'OWNER', 1, ?)`, [nowIso]);

  let currentSec = nowSec;
  let peyCallCount = 0;
  let dropResponseAfterCreate = false;
  let lastCreatedPeyRef = '';

  const stubPey: PeyClient = {
    async createCodiQr(req) {
      peyCallCount += 1;
      lastCreatedPeyRef = req.reference;
      await new Promise((r) => setTimeout(r, 15));
      if (dropResponseAfterCreate) {
        // pey CREATED the QR upstream, but HTTP response was lost in transit!
        throw new Error('Socket hang up after pey created QR');
      }
      return {
        providerIntentId: `pey_qr_${peyCallCount}`,
        qrPayload: `codi://pay/pey_qr_${peyCallCount}`,
        expiresAt: new Date((currentSec + 600) * 1000).toISOString(),
      };
    },
    async createPaymentLink(req) {
      peyCallCount += 1;
      return {
        providerIntentId: `pey_lnk_${peyCallCount}`,
        paymentUrl: `https://pay.pey.mx/${req.reference}`,
        expiresAt: new Date((currentSec + 600) * 1000).toISOString(),
      };
    },
  };

  const server = createApiServer({
    db,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    allowedOrigins: ['https://app.merchantos.mx'],
    nowSecondsProvider: () => currentSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // === A. Unauthenticated OWNER registration blocked after initial bootstrap + Logout revokes token ===
    const rInit = await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'str_1', email: 'owner@t1.mx', password: 'Owner#StrongPass2026!', role: 'OWNER' }),
    });
    assert.equal(rInit.status, 201);

    const hijackAttempt = await fetch(`${base}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: 'str_1', email: 'attacker@evil.com', password: 'Attacker#Strong2026!', role: 'OWNER' }),
    });
    assert.equal(hijackAttempt.status, 401);

    const loginRes = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@t1.mx', password: 'Owner#StrongPass2026!' }),
    });
    const token1 = ((await loginRes.json()) as { token: string }).token;

    // Logout revokes token1 immediately
    const logoutRes = await fetch(`${base}/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}` },
    });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await fetch(`${base}/v1/stores/str_1/discrepancies`, {
      headers: { Authorization: `Bearer ${token1}` },
    });
    assert.equal(afterLogout.status, 401);

    // Re-login for remaining checks
    const login2 = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@t1.mx', password: 'Owner#StrongPass2026!' }),
    });
    const token = ((await login2.json()) as { token: string }).token;
    const authJson = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // === B. CORS preflight & malformed JSON returns 400 (not 500) ===
    const optRes = await fetch(`${base}/v1/products`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.merchantos.mx' },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), 'https://app.merchantos.mx');

    const badJsonRes = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: authJson,
      body: '{not-valid-json',
    });
    assert.equal(badJsonRes.status, 400);

    // === C. Product integrity: same name + different SKUs allowed; duplicate barcode does NOT mutate original ===
    const sku1 = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', name: 'Pintura Blanca', sku: 'PINT-MATE', priceCents: 18000, costCents: 12000 }),
    });
    const sku2 = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', name: 'Pintura Blanca', sku: 'PINT-BRILLANTE', priceCents: 21000, costCents: 14000 }),
    });
    assert.equal(sku1.status, 201);
    assert.equal(sku2.status, 201);

    const origBc = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', name: 'Producto Original', barcode: '750999888777', priceCents: 5000, costCents: 3000 }),
    });
    assert.equal(origBc.status, 201);
    const dupBc = await fetch(`${base}/v1/products`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', name: 'Intento Sobrescribir', barcode: '750999888777', priceCents: 99999, costCents: 1 }),
    });
    assert.equal(dupBc.status, 409);
    // Original product MUST remain 100% untouched!
    const storedOrig = db.get<{ name: string; price_cents: number; cost_cents: number }>(
      `SELECT name, price_cents, cost_cents FROM products WHERE store_id = 'str_1' AND barcode = '750999888777'`,
    )!;
    assert.equal(storedOrig.name, 'Producto Original');
    assert.equal(storedOrig.price_cents, 5000);
    assert.equal(storedOrig.cost_cents, 3000);

    // === D1. True concurrent requests for the SAME sale -> [201, 409], pey called ONCE ===
    const eng = new StoreEngine(db, nodeCryptoProvider);
    const cs = eng.openCashSession({ storeId: 'str_1', employeeId: 'emp_1', deviceId: 'dev_1', openingFloatCents: 0, idempotencyKey: 'cs_adv' });
    const sale1 = eng.createSale({
      storeId: 'str_1',
      cashSessionId: cs.id,
      employeeId: 'emp_1',
      deviceId: 'dev_1',
      items: [{ productName: 'Item 1', qtyMilli: 1000, unitPriceCents: 25000, manualUnitCostCents: 0 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 25000 }],
      idempotencyKey: 'sale_adv_1',
    });

    const [c1, c2] = await Promise.all([
      fetch(`${base}/v1/payments/codi-qr`, {
        method: 'POST',
        headers: authJson,
        body: JSON.stringify({ storeId: 'str_1', saleId: sale1.id, amountCents: 25000, concept: 'Race 1', idempotencyKey: 'race_k1' }),
      }),
      fetch(`${base}/v1/payments/codi-qr`, {
        method: 'POST',
        headers: authJson,
        body: JSON.stringify({ storeId: 'str_1', saleId: sale1.id, amountCents: 25000, concept: 'Race 2', idempotencyKey: 'race_k2' }),
      }),
    ]);
    assert.deepEqual([c1.status, c2.status].sort(), [201, 409]);
    assert.equal(peyCallCount, 1);

    // Idempotency key replay with altered amount -> 409 IDEMPOTENCY_PARAMETER_MISMATCH
    const mismatchReplay = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', saleId: sale1.id, amountCents: 99900, concept: 'Altered', idempotencyKey: c1.status === 201 ? 'race_k1' : 'race_k2' }),
    });
    assert.equal(mismatchReplay.status, 409);

    // === D2. pey created QR but response LOST -> manual expire blocked -> late webhook matches by `reference` & reconciles! ===
    const sale2 = eng.createSale({
      storeId: 'str_1',
      cashSessionId: cs.id,
      employeeId: 'emp_1',
      deviceId: 'dev_1',
      items: [{ productName: 'Item 2', qtyMilli: 1000, unitPriceCents: 40000, manualUnitCostCents: 0 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 40000 }],
      idempotencyKey: 'sale_adv_2',
    });
    dropResponseAfterCreate = true;
    const lostRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', saleId: sale2.id, amountCents: 40000, concept: 'Lost Resp', idempotencyKey: 'lost_resp_idem' }),
    });
    assert.equal(lostRes.status, 504);
    const lostBody = (await lostRes.json()) as { paymentIntentId: string };
    dropResponseAfterCreate = false;

    // Manual expire of uncertain PROCESSING intent MUST be blocked (409)
    const expProcessing = await fetch(`${base}/v1/payments/${lostBody.paymentIntentId}/expire`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(expProcessing.status, 409);

    // Webhook arrives with BOTH `qrId` (unknown locally!) AND `reference` (our intentId!) -> MUST match & reconcile to CONFIRMED!
    const sendWh = async (id: string, payload: unknown) => {
      const raw = JSON.stringify(payload);
      const sig = signStandardWebhookPayload(id, currentSec, raw, WH_SECRET);
      return fetch(`${base}/v1/webhooks/pey`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(currentSec), 'webhook-signature': sig },
        body: raw,
      });
    };

    const lostWh = await sendWh('wh_lost_recovered', {
      type: 'codi.qr.payment_received',
      data: { qrId: 'pey_upstream_qr_999', reference: lastCreatedPeyRef, currency: 'MXN', amount: '400.00', transactionId: 'tx_lost_ok' },
    });
    assert.equal(lostWh.status, 200);
    assert.equal(((await lostWh.json()) as { newStatus: string }).newStatus, 'CONFIRMED');

    // === D3. Out-of-order late PROCESSING webhook MUST NOT downgrade CONFIRMED ===
    const oooWh = await sendWh('wh_out_of_order', {
      type: 'payment_link.status_updated',
      data: { paymentLinkId: 'pey_upstream_qr_999', status: 'PROCESSING', currency: 'MXN' },
    });
    assert.equal(((await oooWh.json()) as { processingStatus: string }).processingStatus, 'DISCREPANCY_FLAGGED');
    assert.equal(db.get<{ status: string }>(`SELECT status FROM payment_intents WHERE id = ?`, [lostBody.paymentIntentId])!.status, 'CONFIRMED');

    // === D4. Overpayment & Post-expiration webhooks flagged as DISCREPANCY_FLAGGED ===
    const overpayRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authJson,
      body: JSON.stringify({ storeId: 'str_1', amountCents: 10000, concept: 'Overpay', idempotencyKey: 'overpay_idem' }),
    });
    const overpayData = (await overpayRes.json()) as { providerIntentId: string };
    const overWh = await sendWh('wh_overpay', {
      type: 'codi.qr.payment_received',
      data: { qrId: overpayData.providerIntentId, currency: 'MXN', amount: '125.00', transactionId: 'tx_over' },
    });
    const overJson = (await overWh.json()) as { processingStatus: string; discrepancyReason: string };
    assert.equal(overJson.processingStatus, 'DISCREPANCY_FLAGGED');
    assert.match(overJson.discrepancyReason, /Overpayment/);

    // Advance clock past expiresAt (+600s) -> late payment webhook MUST be flagged as post-expiration discrepancy!
    currentSec += 1200;
    const postExpWh = await sendWh('wh_post_exp', {
      type: 'codi.qr.payment_received',
      data: { qrId: overpayData.providerIntentId, currency: 'MXN', amount: '100.00', transactionId: 'tx_late' },
    });
    const postExpJson = (await postExpWh.json()) as { processingStatus: string; discrepancyReason: string };
    assert.equal(postExpJson.processingStatus, 'DISCREPANCY_FLAGGED');
    assert.match(postExpJson.discrepancyReason, /Post-expiration/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
