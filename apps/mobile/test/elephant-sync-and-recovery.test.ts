import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const WH_SECRET = `whsec_${Buffer.from('elephant-regression-secret-32byt').toString('base64')}`;
const AUTH_SECRET = 'elephant-regression-auth-secret-32-chars!!';

test('Elephant Regression: real server replication, stolen-phone restore, Fiado pey liquidation, persistent cursor & Day-2 cashbox', async () => {
  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();
  const nowSec = 1765840000;
  const nowIso = new Date(nowSec * 1000).toISOString();
  serverDb.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_el', 'Carlos', '55', NULL, ?, ?)`, [hashOwnerPin('1234'), nowIso]);
  serverDb.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_el', 'own_el', 'Ferretería El', 'MXN', 'dev_phone1', NULL, NULL, ?)`, [nowIso]);

  const auth = new AuthService({ db: serverDb, tokenSecret: AUTH_SECRET });
  auth.registerUser({ storeId: 'str_el', email: 'el@ferre.mx', password: 'StrongElephant#Pass2026!', role: 'OWNER' });
  const token = auth.login({ email: 'el@ferre.mx', password: 'StrongElephant#Pass2026!', nowSec }).token;

  const stubPey: PeyClient = {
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

  const server = createApiServer({
    db: serverDb,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    peyClient: stubPey,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-elephant-'));
  const phone1Path = join(dir, 'phone1.db');

  try {
    // 1. Phone #1 operates offline: registers customer, product, split Cash+Fiado sale
    let phone1Db = new NodeSqliteExecutor(phone1Path);
    phone1Db.initSchema();
    const apiClient = new MerchantApiClient(baseUrl, token);
    let ctrl1 = new MerchantController({
      db: phone1Db,
      apiClient,
      storeId: 'str_el',
      employeeId: 'emp_owner',
      deviceId: 'dev_phone1',
    });
    ctrl1.bootstrapIfEmpty({
      ownerName: 'Carlos',
      ownerPhone: '5511',
      ownerPin: '1234',
      storeName: 'Ferretería El',
      openingFloatCents: 50000,
    });

    const cusId = ctrl1.addCustomer({ fullName: 'Doña Lupita', phone: '5599001122', creditLimitCents: 100000 });
    const prod = ctrl1.registerManualProduct({ name: 'Llave Stilson', barcode: '750555666', priceCents: 40000, costCents: 25000 });

    // Reject 2 electronic legs in single checkout (Fix #5)
    await assert.rejects(
      () =>
        ctrl1.checkoutSale({
          items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 40000 }],
          payments: [
            { method: 'CODI_QR', tenderedCents: 20000 },
            { method: 'PAYMENT_LINK', tenderedCents: 20000 },
          ],
        }),
      /MULTIPLE_ELECTRONIC_LEGS_NOT_SUPPORTED/,
    );

    const split = await ctrl1.checkoutSale({
      items: [{ productId: prod.id, qtyMilli: 1000, unitPriceCents: 40000 }],
      payments: [
        { method: 'CASH', tenderedCents: 15000 },
        { method: 'FIADO', tenderedCents: 25000 },
      ],
      customerId: cusId,
    });
    assert.equal(split.sale.status, 'PARTIALLY_PAID');
    const fiadoId = ctrl1.getSnapshot().fiados[0]!.receivableId;

    // 2. Phone #1 generates pey Payment Link for the Fiado (auto-flushes outbox -> server replicates ALL entities!)
    const lnk = await ctrl1.createFiadoPaymentLink(fiadoId, 25000);
    assert.match(lnk.paymentUrl, /^https:\/\/pay\.pey\.mx\//);

    // PROVE Elephant #1 is DEAD: server DB actually holds replicated product, customer, sale & receivable!
    assert.equal(serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM sales WHERE store_id = 'str_el'`)!.cnt, 1);
    assert.equal(serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM receivables WHERE id = ?`, [fiadoId])!.cnt, 1);
    assert.equal(serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM products WHERE id = ?`, [prod.id])!.cnt, 1);

    // 3. Stolen-Phone Disaster Recovery: Phone #2 starts EMPTY and restores 100% of store data from server!
    const phone2Db = new NodeSqliteExecutor(':memory:');
    phone2Db.initSchema();
    const ctrl2 = new MerchantController({
      db: phone2Db,
      apiClient,
      storeId: 'str_el',
      employeeId: 'emp_owner',
      deviceId: 'dev_phone2',
    });
    ctrl2.bootstrapIfEmpty({ ownerName: 'Carlos', ownerPhone: '5511', ownerPin: '1234', storeName: 'Ferretería El', openingFloatCents: 0 });
    const restored = await ctrl2.restoreFromServer();
    assert.equal(restored.restoredSales, 1);
    assert.equal(restored.restoredReceivables, 1);
    assert.equal(restored.restoredProducts, 1);
    assert.equal(ctrl2.getSnapshot().fiados[0]!.balanceCents, 25000);
    phone2Db.close();

    // 4. Authentic pey webhook pays the Fiado Payment Link -> settles BOTH server AND mobile!
    const srvIntent = serverDb.get<{ provider_intent_id: string }>(`SELECT provider_intent_id FROM payment_intents WHERE id = ?`, [lnk.paymentIntentId])!;
    const whRaw = JSON.stringify({
      type: 'payment_link.status_updated',
      data: {
        paymentLinkId: srvIntent.provider_intent_id,
        status: 'PAID',
        currency: 'MXN',
        transactions: [{ transactionId: 'tx_fiado_paid_1', amount: '250.00' }],
      },
    });
    const whSig = signStandardWebhookPayload('wh_fiado_el_1', nowSec, whRaw, WH_SECRET);
    const whRes = await fetch(`${baseUrl}/v1/webhooks/pey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'webhook-id': 'wh_fiado_el_1', 'webhook-timestamp': String(nowSec), 'webhook-signature': whSig },
      body: whRaw,
    });
    assert.equal(whRes.status, 200);

    const rec1 = await ctrl1.syncAndRecoverPayments();
    assert.equal(rec1.recoveredPayments, 1);
    assert.equal(ctrl1.getSnapshot().fiados.length, 0);
    assert.equal(ctrl1.getSnapshot().sales[0]!.status, 'FULLY_PAID');
    assert.equal(ctrl1.getSnapshot().sales[0]!.paidCents, 40000);

    // 5. Restart Phone #1 (reopen disk SQLite) -> persisted sync_checkpoints cursor prevents re-applying event!
    phone1Db.close();
    phone1Db = new NodeSqliteExecutor(phone1Path);
    ctrl1 = new MerchantController({ db: phone1Db, apiClient, storeId: 'str_el', employeeId: 'emp_owner', deviceId: 'dev_phone1' });
    const recAfterRestart = await ctrl1.syncAndRecoverPayments();
    assert.equal(recAfterRestart.recoveredPayments, 0);
    assert.equal(ctrl1.getSnapshot().sales[0]!.paidCents, 40000);

    // 6. Day-1 Close -> Day-2 Re-Open Cashbox works seamlessly (no Day-2 lockout!)
    ctrl1.closeCashSession(65000);
    assert.equal(ctrl1.getSnapshot().activeCashSessionId, null);
    ctrl1.openCashSession(30000);
    assert.ok(ctrl1.getSnapshot().activeCashSessionId);

    phone1Db.close();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    serverDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
