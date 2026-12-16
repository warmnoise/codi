import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  AuthService,
  hashOwnerPin,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../src/server.ts';
import type { PeyClient } from '../src/pey-client.ts';

const TEST_SECRET = `whsec_${Buffer.from('api-e2e-webhook-secret-key-32byt').toString('base64')}`;
const TEST_AUTH_SECRET = 'test-auth-token-secret-at-least-32-chars-long-001';

function issueOwnerToken(db: NodeSqliteExecutor, storeId: string, email: string, nowSec: number): string {
  const auth = new AuthService({ db, tokenSecret: TEST_AUTH_SECRET });
  auth.registerUser({ storeId, email, password: 'StrongOwner#Password2026!', role: 'OWNER' });
  return auth.login({ email, password: 'StrongOwner#Password2026!', nowSec }).token;
}

test('API E2E: pey CoDi QR creation, raw-body Standard Webhook verification, closed-app recovery & idempotent sync', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const now = '2026-12-15T12:00:00.000Z';
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Carlos', '55', NULL, ?, ?)`, [hashOwnerPin('1234'), now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_1', 'own_1', 'Tienda', 'MXN', 'dev_primary', NULL, NULL, ?)`, [now]);

  const nowSec = 1765800000;
  const token = issueOwnerToken(db, 'str_1', 'owner1@tienda.mx', nowSec);

  const stubPey: PeyClient = {
    async createCodiQr() {
      return {
        providerIntentId: 'pey_qr_001',
        qrPayload: 'codi://pay/pey_qr_001',
        expiresAt: '2026-12-15T12:15:00.000Z',
      };
    },
    async createPaymentLink() {
      return {
        providerIntentId: 'pey_lnk_001',
        paymentUrl: 'https://pay.pey.mx/pey_lnk_001',
        expiresAt: '2026-12-16T12:00:00.000Z',
      };
    },
  };

  const server = createApiServer({
    db,
    peyWebhookSecret: TEST_SECRET,
    authTokenSecret: TEST_AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  try {
    // 1. Create CoDi QR intent (authenticated)
    const createRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_1',
        amountCents: 35000,
        concept: 'Venta #101',
        idempotencyKey: 'api_idem_qr_1',
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(createRes.headers.get('x-frame-options'), 'DENY');
    const created = (await createRes.json()) as { paymentIntentId: string; status: string; qrPayload: string };
    assert.equal(created.status, 'PENDING');
    assert.equal(created.qrPayload, 'codi://pay/pey_qr_001');

    // 2. Deliver authentic Standard Webhook
    const rawWebhook = JSON.stringify({
      type: 'codi.qr.payment_received',
      data: { qrId: 'pey_qr_001', currency: 'MXN', amount: '350.00', transactionId: 'pey_tx_abc' },
    });
    const sig = signStandardWebhookPayload('wh_api_1', nowSec, rawWebhook, TEST_SECRET);
    const whRes = await fetch(`${base}/v1/webhooks/pey`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': 'wh_api_1',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': sig,
      },
      body: rawWebhook,
    });
    assert.equal(whRes.status, 200);
    const whJson = (await whRes.json()) as { processingStatus: string; newStatus: string };
    assert.equal(whJson.processingStatus, 'PROCESSED');
    assert.equal(whJson.newStatus, 'CONFIRMED');

    // 3. Mobile app wakes up from closed state and polls recoverable events cursor
    const pollRes = await fetch(`${base}/v1/stores/str_1/payment-events?sinceSeq=0`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pollRes.status, 200);
    const pollJson = (await pollRes.json()) as { events: Array<{ new_status: string; provider_transaction_id: string }> };
    assert.equal(pollJson.events.length, 1);
    assert.equal(pollJson.events[0]!.new_status, 'CONFIRMED');
    assert.equal(pollJson.events[0]!.provider_transaction_id, 'pey_tx_abc');

    // 4. Outbox sync idempotency + multi-device 409 conflict (with real canonical payloadJson!)
    const sync1 = await fetch(`${base}/v1/sync/mutations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_1',
        deviceId: 'dev_primary',
        eventType: 'SALE_CREATED',
        idempotencyKey: 'sync_1',
        payloadJson: JSON.stringify({
          sale: {
            id: 'sal_api_e2e_1',
            cashSessionId: 'cs_api_e2e_1',
            employeeId: 'emp_owner_1',
            customerId: null,
            kind: 'SALE',
            status: 'FULLY_PAID',
            syncState: 'PENDING_SYNC',
            subtotalCents: 15000,
            discountCents: 0,
            totalCents: 15000,
            paidCents: 15000,
            changeCents: 0,
            overpaymentCents: 0,
            amountDueCents: 0,
          },
          items: [],
          legs: [],
          receivables: [],
        }),
      }),
    });
    assert.equal(sync1.status, 200);

    const syncConflict = await fetch(`${base}/v1/sync/mutations`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_1',
        deviceId: 'dev_rogue',
        eventType: 'SALE_CREATED',
        idempotencyKey: 'sync_2',
      }),
    });
    assert.equal(syncConflict.status, 409);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('API E2E: pey payment_link.status_updated (PROCESSING -> PARTIAL -> PAID), discrepancy review & deterministic expiration', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const now = '2026-12-15T12:00:00.000Z';
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_2', 'Ana', '55', NULL, ?, ?)`, [hashOwnerPin('1234'), now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_2', 'own_2', 'Clinica', 'MXN', 'dev_1', NULL, NULL, ?)`, [now]);

  const nowSec = 1765801000;
  const token = issueOwnerToken(db, 'str_2', 'owner2@clinica.mx', nowSec);

  const stubPey: PeyClient = {
    async createCodiQr() {
      return { providerIntentId: 'qr_exp_1', qrPayload: 'codi://exp', expiresAt: '2026-12-15T12:05:00.000Z' };
    },
    async createPaymentLink() {
      return { providerIntentId: 'lnk_001', paymentUrl: 'https://pay.pey.mx/lnk_001', expiresAt: '2026-12-16T12:00:00.000Z' };
    },
  };

  const server = createApiServer({
    db,
    peyWebhookSecret: TEST_SECRET,
    authTokenSecret: TEST_AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  try {
    const lnkRes = await fetch(`${base}/v1/payments/payment-link`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ storeId: 'str_2', amountCents: 100000, concept: 'Anticipo', idempotencyKey: 'lnk_idem_1' }),
    });
    assert.equal(lnkRes.status, 201);

    const postWh = async (id: string, payload: unknown) => {
      const raw = JSON.stringify(payload);
      const sig = signStandardWebhookPayload(id, nowSec, raw, TEST_SECRET);
      return fetch(`${base}/v1/webhooks/pey`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': id,
          'webhook-timestamp': String(nowSec),
          'webhook-signature': sig,
        },
        body: raw,
      });
    };

    const r1 = await postWh('wh_l1', { type: 'payment_link.status_updated', data: { paymentLinkId: 'lnk_001', status: 'PROCESSING', currency: 'MXN' } });
    assert.equal(((await r1.json()) as { newStatus: string }).newStatus, 'PROCESSING');

    const r2 = await postWh('wh_l2', {
      type: 'payment_link.status_updated',
      data: { paymentLinkId: 'lnk_001', status: 'PARTIAL', currency: 'MXN', transactions: [{ transactionId: 'tx_p1', amount: '400.00' }] },
    });
    assert.equal(((await r2.json()) as { newStatus: string }).newStatus, 'PARTIALLY_PAID');

    const r3 = await postWh('wh_l3', {
      type: 'payment_link.status_updated',
      data: {
        paymentLinkId: 'lnk_001',
        status: 'PAID',
        currency: 'MXN',
        transactions: [
          { transactionId: 'tx_p1', amount: '400.00' },
          { transactionId: 'tx_p2', amount: '600.00' },
        ],
      },
    });
    assert.equal(((await r3.json()) as { newStatus: string }).newStatus, 'CONFIRMED');

    // Out-of-order late PROCESSING webhook on CONFIRMED intent gets logged as tenant-scoped DISCREPANCY_FLAGGED
    const rLate = await postWh('wh_late_disc', { type: 'payment_link.status_updated', data: { paymentLinkId: 'lnk_001', status: 'PROCESSING', currency: 'MXN' } });
    assert.equal(rLate.status, 200);
    // Unmapped webhook without intent MUST NOT leak into tenant discrepancies endpoint (cross-tenant fix!)
    const rUnmapped = await postWh('wh_unmapped', { type: 'pey.unknown.future_event', data: { paymentLinkId: 'lnk_001' } });
    assert.equal(rUnmapped.status, 202);
    const discRes = await fetch(`${base}/v1/stores/str_2/discrepancies`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const discJson = (await discRes.json()) as { discrepancies: Array<{ processing_status: string; webhook_id: string }> };
    assert.equal(discJson.discrepancies.length, 1);
    assert.equal(discJson.discrepancies[0]!.processing_status, 'DISCREPANCY_FLAGGED');
    assert.equal(discJson.discrepancies[0]!.webhook_id, 'wh_late_disc');

    const qrRes = await fetch(`${base}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ storeId: 'str_2', amountCents: 15000, concept: 'Expira', idempotencyKey: 'qr_exp_idem' }),
    });
    const qrData = (await qrRes.json()) as { paymentIntentId: string };
    const expRes = await fetch(`${base}/v1/payments/${qrData.paymentIntentId}/expire`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(expRes.status, 200);
    assert.equal(((await expRes.json()) as { status: string }).status, 'EXPIRED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
