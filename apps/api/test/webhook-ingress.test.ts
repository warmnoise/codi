import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../src/server.ts';
import {
  ALLOWED_WEBHOOK_PATH,
  DEFAULT_UPSTREAM_HOST,
  DEFAULT_UPSTREAM_PORT,
  WEBHOOK_INGRESS_HOST,
  WEBHOOK_INGRESS_PORT,
  createWebhookIngressServer,
} from '../src/webhook-ingress.ts';

function listenLoopback(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('webhook-only ingress defaults lock to 127.0.0.1:8788 -> 127.0.0.1:8787/v1/webhooks/pey', () => {
  assert.equal(WEBHOOK_INGRESS_HOST, '127.0.0.1');
  assert.equal(WEBHOOK_INGRESS_PORT, 8788);
  assert.equal(DEFAULT_UPSTREAM_HOST, '127.0.0.1');
  assert.equal(DEFAULT_UPSTREAM_PORT, 8787);
  assert.equal(ALLOWED_WEBHOOK_PATH, '/v1/webhooks/pey');
});

test('webhook-only ingress rejects all non-allowed routes and methods without contacting upstream', async () => {
  let upstreamHits = 0;
  const upstream = createServer((_req, res) => {
    upstreamHits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  const logs: string[] = [];
  const upstreamPort = await listenLoopback(upstream);
  const ingress = createWebhookIngressServer({
    upstreamHost: '127.0.0.1',
    upstreamPort,
    logger: (line) => logs.push(line),
  });
  const ingressPort = await listenLoopback(ingress);

  try {
    const base = `http://127.0.0.1:${ingressPort}`;

    // Forbidden paths -> 404
    const forbiddenPaths = [
      '/',
      '/health',
      '/v1/auth/login',
      '/v1/auth/register',
      '/v1/payments/codi-qr',
      '/v1/stores/str_1/restore',
      '/v1/webhooks/pey/',
      '/v1/webhooks/pey/extra',
      '/v1/webhooks/pey?foo=bar',
      '/v1/webhooks/other',
    ];
    for (const path of forbiddenPaths) {
      const res = await fetch(`${base}${path}`, { method: 'POST', body: '{}' });
      assert.equal(res.status, 404, `Expected 404 for POST ${path}, got ${res.status}`);
    }

    // Forbidden methods on exact webhook path -> 405 with Allow: POST
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) {
      const res = await fetch(`${base}/v1/webhooks/pey`, { method });
      assert.equal(res.status, 405, `Expected 405 for ${method} /v1/webhooks/pey, got ${res.status}`);
      assert.equal(res.headers.get('allow'), 'POST');
    }

    assert.equal(upstreamHits, 0, 'Rejected requests must NEVER reach upstream backend');
  } finally {
    await closeServer(ingress);
    await closeServer(upstream);
  }
});

test('webhook-only ingress preserves exact raw body bytes & Standard Webhooks headers so backend HMAC stays authoritative, and never logs secrets or payloads', async () => {
  const webhookSecret = 'whsec_dGVzdF9pbmdyZXNzX3NlY3JldF8zMl9ieXRlcw==';
  const authSecret = 'test-auth-token-secret-ingress-32chars!!';
  const nowSec = 1765800000;

  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();

  // Seed store, cash session, sale, and pending CoDi intent on backend DB (no external pey call)
  const storeId = 'str_ing_1';
  const saleId = 'sal_ing_1';
  const nowIso = new Date(nowSec * 1000).toISOString();
  const expiresIso = new Date((nowSec + 600) * 1000).toISOString();

  db.run(
    `INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at)
     VALUES ('own_ing_1', 'Dueño Ingress', '5511223344', 'ing@tienda.mx', 'hash', ?)`,
    [nowIso],
  );
  db.run(
    `INSERT INTO stores (id, owner_id, name, currency, primary_device_id, created_at)
     VALUES (?, 'own_ing_1', 'Tienda Ingress', 'MXN', 'dev_ing_1', ?)`,
    [storeId, nowIso],
  );
  db.run(
    `INSERT INTO employees (id, store_id, full_name, role, active, created_at)
     VALUES ('emp_ing_1', ?, 'Dueño Ingress', 'OWNER', 1, ?)`,
    [storeId, nowIso],
  );
  db.run(
    `INSERT INTO cash_sessions (id, store_id, opened_by_employee_id, status, opening_float_cents, expected_cash_cents, opened_at)
     VALUES ('cs_ing_1', ?, 'emp_ing_1', 'OPEN', 10000, 10000, ?)`,
    [storeId, nowIso],
  );
  db.run(
    `INSERT INTO sales (
       id, store_id, cash_session_id, employee_id, kind, status, sync_state,
       subtotal_cents, discount_cents, total_cents, paid_cents, amount_due_cents, created_at
     ) VALUES (?, ?, 'cs_ing_1', 'emp_ing_1', 'SALE', 'OPEN', 'PENDING_PAYMENT_CONFIRMATION',
       2550, 0, 2550, 0, 2550, ?)`,
    [saleId, storeId, nowIso],
  );

  db.run(
    `INSERT INTO payment_intents (
       id, store_id, sale_id, provider, method, amount_cents, currency, status,
       provider_intent_id, provider_reference, idempotency_key, expires_at, created_at, updated_at
     ) VALUES (?, ?, ?, 'PEY', 'CODI_QR', 2550, 'MXN', 'PENDING',
       'qr_ing_001', '7712345', 'idem_ing_1', ?, ?, ?)`,
    ['pi_ing_1', storeId, saleId, expiresIso, nowIso, nowIso],
  );
  db.run(
    `INSERT INTO payment_intent_reconciliation (
       payment_intent_id, store_id, codi_qr_id, num_ref, concept, expiration_seconds, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['pi_ing_1', storeId, 'qr_ing_001', '7712345', 'Café Molido Especial', 600, nowIso, nowIso],
  );

  const backend = createApiServer({
    db,
    peyWebhookSecret: webhookSecret,
    authTokenSecret: authSecret,
    trustProxy: true,
    nowSecondsProvider: () => nowSec,
  });
  const backendPort = await listenLoopback(backend);

  const logs: string[] = [];
  const ingress = createWebhookIngressServer({
    upstreamHost: '127.0.0.1',
    upstreamPort: backendPort,
    logger: (line) => logs.push(line),
  });
  const ingressPort = await listenLoopback(ingress);

  try {
    const webhookUrl = `http://127.0.0.1:${ingressPort}/v1/webhooks/pey`;

    // Deliberately non-canonical formatting + UTF-8 accents to prove byte-for-byte forwarding!
    const exactRawBody =
      '{\n  "type":   "codi.qr.payment_received",\n' +
      '  "amount": 25.5,\n' +
      '  "codiQrId": "qr_ing_001",\n' +
      '  "concept": "Café Molido Especial",\n' +
      `  "datePaid": "${nowIso}",\n` +
      '  "numRef": "7712345",\n' +
      '  "transactionId": "tx_secret_real_999001",\n' +
      `  "metadata": { "storeId": "${storeId}", "saleId": "${saleId}", "paymentIntentId": "pi_ing_1" }\n}`;

    const webhookId = 'msg_ing_valid_001';
    const webhookTimestamp = String(nowSec);
    const validSig = signStandardWebhookPayload(webhookId, nowSec, exactRawBody, webhookSecret);

    // 1. Invalid signature must be forwarded to backend and rejected with 401 by backend HMAC
    const badRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_ing_bad_001',
        'webhook-timestamp': webhookTimestamp,
        'webhook-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      },
      body: exactRawBody,
    });
    assert.equal(badRes.status, 401);
    const badJson = (await badRes.json()) as { processingStatus: string };
    assert.equal(badJson.processingStatus, 'REJECTED_SIGNATURE');

    // 2. Valid Standard Webhooks signature succeeds (no auth required on ingress, exact raw bytes intact)
    const okRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': webhookId,
        'webhook-timestamp': webhookTimestamp,
        'webhook-signature': validSig,
      },
      body: exactRawBody,
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { processingStatus: string; newStatus?: string };
    assert.equal(okJson.processingStatus, 'PROCESSED');
    assert.equal(okJson.newStatus, 'CONFIRMED');

    // Verify backend DB updated sale & intent atomically
    const sale = db.get<{ status: string; paid_cents: number }>(`SELECT status, paid_cents FROM sales WHERE id = ?`, [
      saleId,
    ]);
    assert.equal(sale?.status, 'FULLY_PAID');
    assert.equal(sale?.paid_cents, 2550);

    // 3. Verify strict log sanitization (no secrets, no signature values, no payment body fields)
    const allLogs = logs.join('\n');
    assert.ok(allLogs.includes('FORWARDED POST /v1/webhooks/pey'), 'Expected sanitized forward log');
    assert.ok(!allLogs.includes(validSig), 'Signature must NEVER appear in logs');
    assert.ok(!allLogs.includes('whsec_'), 'Webhook secret must NEVER appear in logs');
    assert.ok(!allLogs.includes('tx_secret_real_999001'), 'Transaction ID / payload must NEVER appear in logs');
    assert.ok(!allLogs.includes('Café Molido Especial'), 'Payment concept / payload must NEVER appear in logs');
    assert.ok(!allLogs.includes('qr_ing_001'), 'QR ID / payload must NEVER appear in logs');
  } finally {
    await closeServer(ingress);
    await closeServer(backend);
  }
});

test('webhook-only ingress enforces 413 payload limit and returns 502 when upstream is unavailable', async () => {
  // Find an unused port by listening and closing immediately
  const probe = createServer();
  const closedPort = await listenLoopback(probe);
  await closeServer(probe);

  const ingress = createWebhookIngressServer({
    upstreamHost: '127.0.0.1',
    upstreamPort: closedPort,
    maxBodyBytes: 64,
    logger: () => {},
  });
  const ingressPort = await listenLoopback(ingress);

  try {
    const url = `http://127.0.0.1:${ingressPort}/v1/webhooks/pey`;

    // Oversized body -> 413
    const tooBig = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(128),
    });
    assert.equal(tooBig.status, 413);

    // Upstream down -> 502
    const downRes = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"ping":true}',
    });
    assert.equal(downRes.status, 502);
    const downJson = (await downRes.json()) as { error: string };
    assert.equal(downJson.error, 'UPSTREAM_UNAVAILABLE');
  } finally {
    await closeServer(ingress);
  }
});
