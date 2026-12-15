import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NodeSqliteExecutor,
  StoreEngine,
  PeyWebhookProcessor,
  signStandardWebhookPayload,
  assertPaymentTransition,
  InvalidPaymentTransitionError,
  mapDocumentedPeyEventToInternalStatus,
  hashOwnerPin,
} from '../src/index.ts';

const TEST_SECRET = `whsec_${Buffer.from('super-secret-pey-signing-key-32b').toString('base64')}`;

function setupWithPendingCodiSale() {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const now = '2026-12-15T10:00:00.000Z';
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Owner', '5511', NULL, ?, ?)`, [hashOwnerPin('1234'), now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_1', 'own_1', 'Clinica', 'MXN', 'dev_1', NULL, NULL, ?)`, [now]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_1', 'str_1', 'Rec', 'CASHIER', 1, ?)`, [now]);

  const engine = new StoreEngine(db);
  const cs = engine.openCashSession({
    storeId: 'str_1',
    employeeId: 'emp_1',
    deviceId: 'dev_1',
    openingFloatCents: 0,
    idempotencyKey: 'open_codi',
  });

  const sale = engine.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_1',
    items: [{ productName: 'Consulta Dental', qtyMilli: 1000, unitPriceCents: 60000, manualUnitCostCents: 0 }],
    payments: [{ method: 'CODI_QR', tenderedCents: 60000, idempotencyKey: 'leg_codi_1' }],
    idempotencyKey: 'sale_codi_1',
  });

  // Sale MUST remain OPEN & PENDING_PAYMENT_CONFIRMATION until authenticated pey webhook arrives!
  assert.equal(sale.status, 'OPEN');
  assert.equal(sale.syncState, 'PENDING_PAYMENT_CONFIRMATION');
  assert.equal(sale.amountDueCents, 60000);

  db.run(
    `INSERT INTO payment_intents (
      id, store_id, sale_id, receivable_id, provider, method, amount_cents,
      confirmed_amount_cents, currency, status, provider_intent_id, provider_reference,
      qr_payload, payment_url, expires_at, idempotency_key, created_at, updated_at
    ) VALUES ('pi_1', 'str_1', ?, NULL, 'PEY', 'CODI_QR', 60000, 0, 'MXN', 'PENDING', 'qr_ulid_001', 'ref_001', 'codi://qr', NULL, '2026-12-15T10:15:00.000Z', 'idem_pi_1', ?, ?)`,
    [sale.id, now, now],
  );
  db.run(`UPDATE payment_legs SET payment_intent_id = 'pi_1' WHERE sale_id = ?`, [sale.id]);

  return { db, sale };
}

test('Explicit 9-state payment FSM blocks illegal transitions and maps ONLY documented pey events', () => {
  assert.equal(assertPaymentTransition('DRAFT', 'PENDING'), 'PENDING');
  assert.equal(assertPaymentTransition('PENDING', 'PROCESSING'), 'PROCESSING');
  assert.equal(assertPaymentTransition('PROCESSING', 'PARTIALLY_PAID'), 'PARTIALLY_PAID');
  assert.equal(assertPaymentTransition('PARTIALLY_PAID', 'CONFIRMED'), 'CONFIRMED');
  assert.equal(assertPaymentTransition('CONFIRMED', 'REFUNDED'), 'REFUNDED');

  assert.throws(() => assertPaymentTransition('EXPIRED', 'CONFIRMED'), InvalidPaymentTransitionError);
  assert.throws(() => assertPaymentTransition('CANCELLED', 'CONFIRMED'), InvalidPaymentTransitionError);
  assert.throws(() => assertPaymentTransition('REFUNDED', 'CONFIRMED'), InvalidPaymentTransitionError);

  assert.deepEqual(mapDocumentedPeyEventToInternalStatus('codi.qr.payment_received').mapped, true);
  assert.equal(mapDocumentedPeyEventToInternalStatus('payment_link.status_updated', 'PARTIAL').mapped, true);
  // Undocumented event MUST NOT invent an equivalence
  assert.equal(mapDocumentedPeyEventToInternalStatus('pey.invented.chargeback').mapped, false);
});

test('pey Standard Webhooks verifies raw body HMAC, blocks replay/tampering, enforces idempotency & supports closed-app recovery', () => {
  const { db, sale } = setupWithPendingCodiSale();
  const processor = new PeyWebhookProcessor(db, TEST_SECRET);
  const nowSec = 1765793000;

  const rawBody = JSON.stringify({
    type: 'codi.qr.payment_received',
    data: {
      qrId: 'qr_ulid_001',
      currency: 'MXN',
      amount: '600.00',
      transactionId: 'tx_ulid_999',
    },
  });

  // 1. Tampered raw body (even extra space!) MUST fail signature check
  const validSig = signStandardWebhookPayload('wh_evt_1', nowSec, rawBody, TEST_SECRET);
  const tamperedRes = processor.processRawWebhook({
    rawBody: `${rawBody} `,
    headers: {
      'webhook-id': 'wh_evt_1',
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig,
    },
    nowSeconds: nowSec,
  });
  assert.equal(tamperedRes.httpStatus, 401);
  assert.equal(tamperedRes.processingStatus, 'REJECTED_SIGNATURE');

  // 2. Stale timestamp (>300s) replay attack MUST fail
  const staleRes = processor.processRawWebhook({
    rawBody,
    headers: {
      'webhook-id': 'wh_evt_1',
      'webhook-timestamp': String(nowSec - 600),
      'webhook-signature': signStandardWebhookPayload('wh_evt_1', nowSec - 600, rawBody, TEST_SECRET),
    },
    nowSeconds: nowSec,
  });
  assert.equal(staleRes.httpStatus, 401);

  // 3. Amount mismatch MUST flag discrepancy and NOT confirm sale
  const wrongAmtBody = JSON.stringify({
    type: 'codi.qr.payment_received',
    data: { qrId: 'qr_ulid_001', currency: 'MXN', amount: '550.00', transactionId: 'tx_wrong_amt' },
  });
  const wrongAmtRes = processor.processRawWebhook({
    rawBody: wrongAmtBody,
    headers: {
      'webhook-id': 'wh_evt_wrong_amt',
      'webhook-timestamp': String(nowSec),
      'webhook-signature': signStandardWebhookPayload('wh_evt_wrong_amt', nowSec, wrongAmtBody, TEST_SECRET),
    },
    nowSeconds: nowSec,
  });
  assert.equal(wrongAmtRes.processingStatus, 'DISCREPANCY_FLAGGED');
  assert.equal(db.get<{ status: string }>(`SELECT status FROM sales WHERE id = ?`, [sale.id])!.status, 'OPEN');

  // 4. Valid authentic webhook confirms PaymentIntent + PaymentLeg + Sale atomically
  const okRes = processor.processRawWebhook({
    rawBody,
    headers: {
      'webhook-id': 'wh_evt_1',
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig,
    },
    nowSeconds: nowSec,
  });
  assert.equal(okRes.httpStatus, 200);
  assert.equal(okRes.processingStatus, 'PROCESSED');
  assert.equal(okRes.newStatus, 'CONFIRMED');

  const updatedSale = db.get<{ status: string; paid_cents: number; amount_due_cents: number; sync_state: string }>(
    `SELECT status, paid_cents, amount_due_cents, sync_state FROM sales WHERE id = ?`,
    [sale.id],
  )!;
  assert.equal(updatedSale.status, 'FULLY_PAID');
  assert.equal(updatedSale.paid_cents, 60000);
  assert.equal(updatedSale.amount_due_cents, 0);
  assert.equal(updatedSale.sync_state, 'CONFIRMED');

  // 5. Duplicate delivery of same webhook-id is safely ignored (idempotency)
  const dupRes = processor.processRawWebhook({
    rawBody,
    headers: {
      'webhook-id': 'wh_evt_1',
      'webhook-timestamp': String(nowSec),
      'webhook-signature': validSig,
    },
    nowSeconds: nowSec,
  });
  assert.equal(dupRes.httpStatus, 200);
  assert.equal(dupRes.processingStatus, 'DUPLICATE_IGNORED');

  // 6. Closed mobile app recovers confirmed payment via monotonic cursor
  const events = processor.getRecoverableEvents('str_1', 0);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.new_status, 'CONFIRMED');
  assert.equal(events[0]!.provider_transaction_id, 'tx_ulid_999');

  db.close();
});
