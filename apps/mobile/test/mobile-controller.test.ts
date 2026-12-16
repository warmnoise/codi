import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  AuthService,
  hashOwnerPin,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../../api/src/server.ts';
import type { PeyClient } from '../../api/src/pey-client.ts';
import { MerchantApiClient } from '../src/services/apiClient.ts';
import { MerchantController } from '../src/controller/merchantController.ts';
import { buildAccountantSummaryCsv } from '../src/services/csvExport.ts';

const TEST_SECRET = `whsec_${Buffer.from('mobile-ctrl-e2e-secret-key-32byt').toString('base64')}`;
const TEST_AUTH_SECRET = 'mobile-ctrl-auth-token-secret-32-chars-ok!';

test('Mobile MerchantController E2E: real SQLite offline POS + Split Cash/Fiado + pey CoDi QR + closed-app recovery + CSV', async () => {
  // 1. Start real backend API server
  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();
  const now = '2026-12-15T14:00:00.000Z';
  serverDb.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Carlos', '5511', NULL, ?, ?)`, [hashOwnerPin('1234'), now]);
  serverDb.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_mob', 'own_1', 'Ferretería', 'MXN', 'dev_android_1', NULL, NULL, ?)`, [now]);

  const stubPey: PeyClient = {
    async createCodiQr() {
      return {
        providerIntentId: 'pey_qr_mob_1',
        qrPayload: 'codi://pay/pey_qr_mob_1',
        expiresAt: '2026-12-15T14:15:00.000Z',
      };
    },
    async createPaymentLink() {
      return {
        providerIntentId: 'pey_lnk_mob_1',
        paymentUrl: 'https://pay.pey.mx/pey_lnk_mob_1',
        expiresAt: '2026-12-16T14:00:00.000Z',
      };
    },
  };

  const nowSec = 1765810000;
  const auth = new AuthService({ db: serverDb, tokenSecret: TEST_AUTH_SECRET });
  auth.registerUser({ storeId: 'str_mob', email: 'carlos@ferre.mx', password: 'StrongMob#Password2026!', role: 'OWNER' });
  const token = auth.login({ email: 'carlos@ferre.mx', password: 'StrongMob#Password2026!', nowSec }).token;

  const server = createApiServer({
    db: serverDb,
    peyWebhookSecret: TEST_SECRET,
    authTokenSecret: TEST_AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // 2. Initialize real local SQLite mobile controller
  const mobileDb = new NodeSqliteExecutor(':memory:');
  mobileDb.initSchema();
  const apiClient = new MerchantApiClient(baseUrl, token);
  const ctrl = new MerchantController({
    db: mobileDb,
    apiClient,
    storeId: 'str_mob',
    employeeId: 'emp_owner',
    deviceId: 'dev_android_1',
  });

  try {
    ctrl.bootstrapIfEmpty({
      ownerName: 'Carlos',
      ownerPhone: '5511223344',
      ownerPin: '1234',
      storeName: 'Ferretería',
      openingFloatCents: 100000,
    });

    // Register product + pending purchase -> goods receipt
    const prod = ctrl.registerManualProduct({
      name: 'Pinzas',
      barcode: '750111222333',
      priceCents: 20000,
      costCents: 12000,
    });
    const pur = ctrl.createPendingPurchase('sup_default', prod.id, 10000, 12000);
    ctrl.receivePurchase(pur.purchaseId, 0);
    assert.equal(ctrl.getSnapshot().products[0]!.stockQtyMilli, 10000);

    // Split payment: $200 Cash + $200 Fiado (works offline!)
    const splitRes = await ctrl.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 2000, unitPriceCents: 20000 }],
      payments: [
        { method: 'CASH', tenderedCents: 20000 },
        { method: 'FIADO', tenderedCents: 20000 },
      ],
      customerId: 'cus_default',
    });
    assert.equal(splitRes.sale.status, 'PARTIALLY_PAID');
    assert.equal(ctrl.getSnapshot().fiados.length, 1);
    assert.equal(ctrl.getSnapshot().fiados[0]!.balanceCents, 20000);

    // Apply cash abono on fiado
    ctrl.applyCashFiadoAbono(ctrl.getSnapshot().fiados[0]!.receivableId, 20000);
    assert.equal(ctrl.getSnapshot().fiados.length, 0);

    // CoDi QR Sale -> PENDING_PAYMENT_CONFIRMATION (never confirmed locally!)
    const codiRes = await ctrl.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 20000 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 20000 }],
    });
    assert.equal(codiRes.qrPayload, 'codi://pay/pey_qr_mob_1');
    assert.equal(ctrl.getSnapshot().pendingElectronicCount, 1);

    // Simulate authentic `pey` webhook arriving at server while mobile app is closed!
    const rawWh = JSON.stringify({
      type: 'codi.qr.payment_received',
      data: { qrId: 'pey_qr_mob_1', currency: 'MXN', amount: '200.00', transactionId: 'tx_mob_777' },
    });
    const sig = signStandardWebhookPayload('wh_mob_1', nowSec, rawWh, TEST_SECRET);
    const whResp = await fetch(`${baseUrl}/v1/webhooks/pey`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': 'wh_mob_1',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': sig,
      },
      body: rawWh,
    });
    assert.equal(whResp.status, 200);

    // Mobile wakes up -> flushes outbox + recovers confirmed payment!
    const syncOutcome = await ctrl.syncAndRecoverPayments();
    assert.ok(syncOutcome.synced >= 4);
    assert.equal(syncOutcome.recoveredPayments, 1);

    const snap = ctrl.getSnapshot();
    assert.equal(snap.pendingElectronicCount, 0);
    assert.equal(snap.pendingOutboxCount, 0);
    assert.equal(snap.summary.netSalesCents, 60000);
    assert.equal(snap.summary.collectionsCents, 60000);

    // Verify 1-tap CSV accounting export
    const csv = buildAccountantSummaryCsv({
      storeName: snap.storeName,
      periodLabel: '2026-12',
      summary: snap.summary,
    });
    assert.match(csv, /Ventas Netas/);
    assert.match(csv, /60000/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    mobileDb.close();
    serverDb.close();
  }
});
