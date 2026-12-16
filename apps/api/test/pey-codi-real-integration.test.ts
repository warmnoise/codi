import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  StoreEngine,
  nodeCryptoProvider,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { loadRuntimeConfig, OFFICIAL_PEY_PRODUCTION_BASE_URL } from '../src/config.ts';
import {
  HttpPeyClient,
  centsToPeyMxnNumber,
  normalizeCodiExpiration,
  normalizeCodiNumRef,
  sanitizeCodiConcept,
  type PeyClient,
} from '../src/pey-client.ts';
import { createApiServer } from '../src/server.ts';
import { MerchantApiClient } from '../../../packages/domain/src/api-client.ts';
import { MerchantController } from '../../../packages/domain/src/merchant-controller.ts';

const TEST_WHSEC = 'whsec_dGVzdF9wZXlfY29kaV9yZWFsX3NlY3JldF8yMDI2';
const TEST_AUTH_SECRET = 'test_auth_token_secret_for_pey_codi_real_integration_suite_64bytes';

async function startServer(server: ReturnType<typeof createApiServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function bootstrapStoreAndOwnerToken(baseUrl: string, storeId: string, email: string): Promise<string> {
  const reg = await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      storeId,
      storeName: 'Comercio CoDi Test',
      ownerName: 'Propietario Test',
      primaryDeviceId: 'dev_test_1',
      email,
      password: 'PasswordSegura#2026!',
      role: 'OWNER',
      bootstrapStore: true,
    }),
  });
  assert.equal(reg.status, 201);
  const login = await fetch(`${baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'PasswordSegura#2026!' }),
  });
  assert.equal(login.status, 200);
  const data = (await login.json()) as { token: string };
  return data.token;
}

test('Official pey CoDi contract: config defaults to LIVE https://api.pey.mx, supports PEY_BASE_URL, and validates helpers', () => {
  const cfg = loadRuntimeConfig({
    APP_ENV: 'local',
    PEY_WEBHOOK_SECRET: TEST_WHSEC,
    AUTH_TOKEN_SECRET: TEST_AUTH_SECRET,
    PEY_API_KEY: 'pey_test_key_placeholder',
  });
  assert.equal(cfg.peyApiBaseUrl, OFFICIAL_PEY_PRODUCTION_BASE_URL);
  assert.equal(cfg.isLivePeyEnvironment, true);

  const customCfg = loadRuntimeConfig({
    APP_ENV: 'local',
    PEY_WEBHOOK_SECRET: TEST_WHSEC,
    AUTH_TOKEN_SECRET: TEST_AUTH_SECRET,
    PEY_BASE_URL: 'https://custom-gateway.example.mx/',
  });
  assert.equal(customCfg.peyApiBaseUrl, 'https://custom-gateway.example.mx');
  assert.equal(customCfg.isLivePeyEnvironment, false);

  assert.equal(centsToPeyMxnNumber(15050), 150.5);
  assert.equal(centsToPeyMxnNumber(1), 0.01);
  assert.equal(centsToPeyMxnNumber(15000), 150);
  assert.equal(sanitizeCodiConcept('A'.repeat(60)).length, 40);
  assert.match(normalizeCodiNumRef(), /^[0-9]{1,7}$/);
  assert.equal(normalizeCodiNumRef('12345'), '12345');
  assert.throws(() => normalizeCodiNumRef('12345678'));
  assert.throws(() => normalizeCodiNumRef('abc123'));
  assert.equal(normalizeCodiExpiration(0), 0);
  assert.equal(normalizeCodiExpiration(600), 600);
  assert.throws(() => normalizeCodiExpiration(120));
});

test('HttpPeyClient sends official POST /codi/qr body (numeric amount, <=40 concept, numRef, expiration, metadata) & maps 400/401/429/500/503', async () => {
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};

  const okClient = new HttpPeyClient({
    baseUrl: 'https://api.pey.mx',
    apiKey: 'secret_unit_key',
    livePaymentsEnabled: true,
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          id: '01HXYZQR1234567890ABCDEFGH',
          codiQrId: '35a13c183a',
          qrString: 'META:01|BANXICO_CODI_OFFICIAL_STRING',
          numRef: '7654321',
          expiration: 600,
          metadata: capturedBody.metadata,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  const qr = await okClient.createCodiQr({
    amountCents: 15050,
    concept: 'Venta con concepto extremadamente largo que supera los cuarenta caracteres',
    numRef: '7654321',
    reference: '7654321',
    expirationSeconds: 600,
    metadata: { storeId: 'str_1', saleId: 'sal_1', paymentIntentId: 'pi_1' },
  });

  assert.equal(capturedUrl, 'https://api.pey.mx/codi/qr');
  assert.equal(capturedAuth, 'Bearer secret_unit_key');
  assert.equal(typeof capturedBody.amount, 'number');
  assert.equal(capturedBody.amount, 150.5);
  assert.equal(String(capturedBody.concept).length, 40);
  assert.equal(capturedBody.numRef, '7654321');
  assert.equal(capturedBody.expiration, 600);
  assert.deepEqual(capturedBody.metadata, { storeId: 'str_1', saleId: 'sal_1', paymentIntentId: 'pi_1' });
  assert.equal(qr.providerIntentId, '01HXYZQR1234567890ABCDEFGH');
  assert.equal(qr.codiQrId, '35a13c183a');
  assert.equal(qr.qrString, 'META:01|BANXICO_CODI_OFFICIAL_STRING');
  assert.equal(qr.qrPayload, 'META:01|BANXICO_CODI_OFFICIAL_STRING');
  assert.ok(qr.rawResponse?.includes('35a13c183a'));

  // Test HTTP error classification: 400, 401, 429, 500, 503
  const expectedCases: Array<{ status: number; code: string; retryable: boolean }> = [
    { status: 400, code: 'PEY_BAD_REQUEST', retryable: false },
    { status: 401, code: 'PEY_AUTH_FAILED', retryable: false },
    { status: 429, code: 'PEY_RATE_LIMITED', retryable: true },
    { status: 500, code: 'PEY_UPSTREAM_UNAVAILABLE', retryable: true },
    { status: 503, code: 'PEY_UPSTREAM_UNAVAILABLE', retryable: true },
  ];
  for (const tc of expectedCases) {
    const errClient = new HttpPeyClient({
      baseUrl: 'https://api.pey.mx',
      apiKey: 'secret_unit_key',
      livePaymentsEnabled: true,
      fetchImpl: (async () => new Response('{"error":"upstream"}', { status: tc.status })) as typeof fetch,
    });
    await assert.rejects(
      () => errClient.createCodiQr({ amountCents: 1000, concept: 'Test', numRef: '12345', reference: '12345' }),
      (err: unknown) => {
        const e = err as { code?: string; retryable?: boolean; httpStatus?: number };
        assert.equal(e.code, tc.code);
        assert.equal(e.retryable, tc.retryable);
        assert.equal(e.httpStatus, tc.status);
        return true;
      },
    );
  }
});

test('E2E Official pey CoDi API & Webhooks: QR creation, 400/401/429/500/503, flat webhook, bad sig, txId dedup, amount mismatch, expiry, multi-payment review, concurrency & cashbox integrity', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();

  let nowSec = 1_790_724_800;
  let peyCallCount = 0;
  let nextSimulatedHttpError: number | null = null;

  const stubPeyClient: PeyClient = new HttpPeyClient({
    baseUrl: 'https://api.pey.mx',
    apiKey: 'unit_test_only_key',
    livePaymentsEnabled: true,
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      peyCallCount++;
      if (nextSimulatedHttpError !== null) {
        const status = nextSimulatedHttpError;
        nextSimulatedHttpError = null;
        return new Response(JSON.stringify({ message: `Simulated ${status}` }), { status });
      }
      const reqBody = JSON.parse(String(init?.body ?? '{}')) as {
        numRef: string;
        expiration: number;
        metadata?: Record<string, string>;
      };
      const idx = peyCallCount;
      return new Response(
        JSON.stringify({
          id: `01HXYZQR00000000000000000${idx}`,
          codiQrId: `codi_qr_${idx}`,
          qrString: `META:01|PEY_QR_${idx}|REF_${reqBody.numRef}`,
          numRef: reqBody.numRef,
          expiration: reqBody.expiration,
          expiresAt: new Date((nowSec + reqBody.expiration) * 1000).toISOString(),
          metadata: reqBody.metadata,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  const server = createApiServer({
    db,
    peyWebhookSecret: TEST_WHSEC,
    authTokenSecret: TEST_AUTH_SECRET,
    peyClient: stubPeyClient,
    peyLivePaymentsEnabled: true,
    nowSecondsProvider: () => nowSec,
  });
  const baseUrl = await startServer(server);

  try {
    const storeId = 'str_codi_real';
    const token = await bootstrapStoreAndOwnerToken(baseUrl, storeId, 'owner@codi.mx');
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Auth guard: unauthenticated request rejected with 401
    const unauthRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId, amountCents: 15000, concept: 'No auth', idempotencyKey: 'k_unauth' }),
    });
    assert.equal(unauthRes.status, 401);

    // 2. Upstream pey error mapping: 400 -> 400 FAILED, 401 -> 502 FAILED, 429 -> 429 PROCESSING, 500 -> 502 PROCESSING, 503 -> 503 PROCESSING
    const errorMatrix: Array<{ upstream: number; expectedHttp: number; expectedIntentStatus: string }> = [
      { upstream: 400, expectedHttp: 400, expectedIntentStatus: 'FAILED' },
      { upstream: 401, expectedHttp: 502, expectedIntentStatus: 'FAILED' },
      { upstream: 429, expectedHttp: 429, expectedIntentStatus: 'PROCESSING' },
      { upstream: 500, expectedHttp: 502, expectedIntentStatus: 'PROCESSING' },
      { upstream: 503, expectedHttp: 503, expectedIntentStatus: 'PROCESSING' },
    ];
    for (const tc of errorMatrix) {
      nextSimulatedHttpError = tc.upstream;
      const errRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          storeId,
          amountCents: 5000,
          concept: `Err ${tc.upstream}`,
          idempotencyKey: `k_err_${tc.upstream}`,
        }),
      });
      assert.equal(errRes.status, tc.expectedHttp, `Upstream ${tc.upstream} should map to HTTP ${tc.expectedHttp}`);
      const errJson = (await errRes.json()) as { status: string; paymentIntentId: string };
      assert.equal(errJson.status, tc.expectedIntentStatus);
    }

    // 3. Create real local mobile controller + sale & test full official QR -> webhook -> multi-payment -> reconciliation
    const mobileDb = new NodeSqliteExecutor(':memory:');
    mobileDb.initSchema();
    const apiClient = new MerchantApiClient(baseUrl, token);
    const mobileCtrl = new MerchantController({
      db: mobileDb,
      apiClient,
      storeId,
      employeeId: 'emp_owner_1',
      deviceId: 'dev_test_1',
    });
    mobileCtrl.bootstrapIfEmpty({
      ownerName: 'Propietario Test',
      ownerPhone: '5511223344',
      ownerPin: '2580',
      ownerUsername: 'dueno',
      storeName: 'Comercio CoDi Test',
      openingFloatCents: 10000, // $100.00 cash float
    });
    const prod = mobileCtrl.registerManualProduct({
      name: 'Café Molido 500g',
      sku: 'CAF-500',
      priceCents: 15050, // $150.50 MXN
      costCents: 9000,
    });
    mobileCtrl.recordManualStockAdjustment(prod.id, 10000, 'Inicial', '2580');

    // Also test offline pending CoDi capture (Section 7): NEVER marked PAID!
    const offlinePending = await mobileCtrl.checkoutSale({
      items: [{ productId: prod.id, productName: 'Café Molido 500g', qtyMilli: 1000, unitPriceCents: 15050 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 15050 }],
      saveCodiPendingOffline: true,
    });
    assert.equal(offlinePending.savedPendingOffline, true);
    assert.equal(offlinePending.sale.status, 'OPEN');
    assert.equal(offlinePending.sale.paidCents, 0);
    assert.equal(offlinePending.sale.amountDueCents, 15050);

    // 4. Online CoDi QR checkout via MerchantController -> backend -> pey
    const countBefore = peyCallCount;
    const checkout = await mobileCtrl.checkoutSale({
      items: [{ productId: prod.id, productName: 'Café Molido 500g', qtyMilli: 1000, unitPriceCents: 15050 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 15050 }],
      checkoutIdempotencyKey: 'sale_codi_e2e_1',
    });
    assert.equal(peyCallCount, countBefore + 1);
    assert.ok(checkout.paymentIntentId);
    assert.ok(checkout.codiQrId);
    assert.match(checkout.numRef ?? '', /^[0-9]{1,7}$/);
    assert.ok(checkout.qrString?.startsWith('META:01|'));
    // HTTP 201 QR creation MUST NEVER mark sale as paid!
    assert.equal(checkout.sale.status, 'OPEN');
    assert.equal(checkout.sale.paidCents, 0);

    // Flush outbox so sale exists on server too
    await mobileCtrl.syncAndRecoverPayments();

    // Verify GET /v1/payments/:id shows PENDING before any webhook arrives
    const pendingDto = await apiClient.getPaymentIntentStatus(checkout.paymentIntentId!);
    assert.equal(pendingDto.displayStatus, 'PENDING');
    assert.equal(pendingDto.status, 'PENDING');
    assert.equal(pendingDto.numRef, checkout.numRef);

    // 5. Idempotent replay + Concurrency test on a second sale (Promise.all must call pey ONLY ONCE!)
    const callsBeforeRace = peyCallCount;
    const [race1, race2] = await Promise.all([
      fetch(`${baseUrl}/v1/payments/codi-qr`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          storeId,
          saleId: offlinePending.sale.id,
          amountCents: 15050,
          concept: 'Carrera Concurrente',
          idempotencyKey: 'race_k_1',
        }),
      }),
      fetch(`${baseUrl}/v1/payments/codi-qr`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          storeId,
          saleId: offlinePending.sale.id,
          amountCents: 15050,
          concept: 'Carrera Concurrente',
          idempotencyKey: 'race_k_2',
        }),
      }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort();
    assert.deepEqual(raceStatuses, [201, 409]);
    assert.equal(peyCallCount, callsBeforeRace + 1);

    // Exact idempotencyKey replay returns 200 without calling pey again
    const replayRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId,
        amountCents: 15050,
        concept: 'Venta Café Molido 500g',
        idempotencyKey: 'sale_codi_e2e_1:intent',
      }),
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as { idempotentReplay?: boolean; qrString?: string };
    assert.equal(replayJson.idempotentReplay, true);
    assert.equal(replayJson.qrString, checkout.qrString);
    assert.equal(peyCallCount, callsBeforeRace + 1);

    // Helper to send signed official FLAT `codi.qr.payment_received` webhook
    const sendOfficialWebhook = async (webhookId: string, bodyObj: Record<string, unknown>, badSig = false) => {
      const rawBody = JSON.stringify(bodyObj);
      const sig = badSig
        ? 'v1,aW52YWxpZF9zaWduYXR1cmVfYnl0ZXM='
        : signStandardWebhookPayload(webhookId, nowSec, rawBody, TEST_WHSEC);
      return fetch(`${baseUrl}/v1/webhooks/pey`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': webhookId,
          'webhook-timestamp': String(nowSec),
          'webhook-signature': sig,
        },
        body: rawBody,
      });
    };

    // 6. Invalid signature rejected (401)
    const badSigRes = await sendOfficialWebhook(
      'msg_bad_sig',
      {
        type: 'codi.qr.payment_received',
        amount: 150.5,
        codiQrId: checkout.codiQrId,
        numRef: checkout.numRef,
        transactionId: 'tx_bad_sig',
        datePaid: nowSec,
      },
      true,
    );
    assert.equal(badSigRes.status, 401);

    // 7. Mismatched amount rejected as DISCREPANCY_FLAGGED (sale stays OPEN)
    const wrongAmtRes = await sendOfficialWebhook('msg_wrong_amt', {
      type: 'codi.qr.payment_received',
      amount: 100.0,
      codiQrId: checkout.codiQrId,
      numRef: checkout.numRef,
      transactionId: 'tx_wrong_amt',
      datePaid: nowSec,
    });
    assert.equal(wrongAmtRes.status, 200);
    const wrongAmtJson = (await wrongAmtRes.json()) as { processingStatus: string };
    assert.equal(wrongAmtJson.processingStatus, 'DISCREPANCY_FLAGGED');

    // 8. Official flat `codi.qr.payment_received` confirms payment!
    const paidRes = await sendOfficialWebhook('msg_paid_1', {
      type: 'codi.qr.payment_received',
      amount: 150.5,
      apiKeyId: '01M3QMMR6X9CBVDY1SF3G8QBJW',
      codiQrId: checkout.codiQrId,
      concept: checkout.concept,
      datePaid: nowSec,
      numRef: checkout.numRef,
      transactionId: '01HXYZTXN_FIRST_REAL_PAY',
    });
    assert.equal(paidRes.status, 200);
    const paidJson = (await paidRes.json()) as { processingStatus: string; newStatus: string };
    assert.equal(paidJson.processingStatus, 'PROCESSED');
    assert.equal(paidJson.newStatus, 'CONFIRMED');

    // Verify GET /v1/payments/:id -> PAID with transactionId
    const paidDto = await apiClient.getPaymentIntentStatus(checkout.paymentIntentId!);
    assert.equal(paidDto.displayStatus, 'PAID');
    assert.equal(paidDto.providerTransactionId, '01HXYZTXN_FIRST_REAL_PAY');

    // 9. Duplicate webhook-id ignored
    const dupWhRes = await sendOfficialWebhook('msg_paid_1', {
      type: 'codi.qr.payment_received',
      amount: 150.5,
      codiQrId: checkout.codiQrId,
      numRef: checkout.numRef,
      transactionId: '01HXYZTXN_FIRST_REAL_PAY',
    });
    assert.equal(((await dupWhRes.json()) as { processingStatus: string }).processingStatus, 'DUPLICATE_IGNORED');

    // 10. Different webhook-id with SAME transactionId deduplicated!
    const dupTxRes = await sendOfficialWebhook('msg_paid_1_retry_new_whid', {
      type: 'codi.qr.payment_received',
      amount: 150.5,
      codiQrId: checkout.codiQrId,
      numRef: checkout.numRef,
      transactionId: '01HXYZTXN_FIRST_REAL_PAY',
    });
    assert.equal(((await dupTxRes.json()) as { processingStatus: string }).processingStatus, 'DUPLICATE_IGNORED');

    // Sync mobile and verify sale FULLY_PAID & cash drawer untouched ($100 float, $150.50 digital collection!)
    await mobileCtrl.syncAndRecoverPayments();
    const snapAfterPaid = mobileCtrl.getSnapshot();
    const settledSale = snapAfterPaid.sales.find((s) => s.id === checkout.sale.id);
    assert.equal(settledSale?.status, 'FULLY_PAID');
    assert.equal(settledSale?.paidCents, 15050);
    assert.equal(snapAfterPaid.summary.expectedCashInDrawerCents, 10000); // Digital CoDi must NOT inflate cash drawer!
    assert.equal(snapAfterPaid.summary.collectionsCents, 15050);

    // 11. MULTIPLE REAL PAYMENTS ON SAME ACTIVE QR (new webhook-id AND new transactionId!)
    const extraPayRes = await sendOfficialWebhook('msg_second_real_pay', {
      type: 'codi.qr.payment_received',
      amount: 150.5,
      apiKeyId: '01M3QMMR6X9CBVDY1SF3G8QBJW',
      codiQrId: checkout.codiQrId,
      concept: checkout.concept,
      datePaid: nowSec + 10,
      numRef: checkout.numRef,
      transactionId: '01HXYZTXN_SECOND_EXTRA_PAY',
    });
    assert.equal(extraPayRes.status, 200);
    const extraPayJson = (await extraPayRes.json()) as {
      processingStatus: string;
      newStatus: string;
      additionalPayment?: boolean;
    };
    assert.equal(extraPayJson.processingStatus, 'DISCREPANCY_FLAGGED');
    assert.equal(extraPayJson.newStatus, 'ADDITIONAL_PAYMENT_REVIEW');
    assert.equal(extraPayJson.additionalPayment, true);

    // Backend status endpoint MUST show ADDITIONAL_PAYMENT_REVIEW with exact extra amount
    const reviewDto = await mobileCtrl.fetchCodiIntentStatus(checkout.paymentIntentId!);
    assert.equal(reviewDto.displayStatus, 'ADDITIONAL_PAYMENT_REVIEW');
    assert.equal(reviewDto.additionalPaymentCount, 1);
    assert.equal(reviewDto.additionalPaymentTotalCents, 15050);
    assert.match(reviewDto.reviewReason ?? '', /ADDITIONAL_PAYMENT_RECEIVED/);

    // Sale MUST NOT be double-counted on mobile after receiving ADDITIONAL_PAYMENT_REVIEW!
    const snapAfterExtra = mobileCtrl.getSnapshot();
    const saleAfterExtra = snapAfterExtra.sales.find((s) => s.id === checkout.sale.id);
    assert.equal(saleAfterExtra?.paidCents, 15050);
    assert.equal(snapAfterExtra.summary.expectedCashInDrawerCents, 10000);

    // 12. Expired QR rejects late payment & reports EXPIRED
    const expCreate = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId,
        amountCents: 2500,
        concept: 'QR por expirar',
        expirationSeconds: 360,
        idempotencyKey: 'k_exp_1',
      }),
    });
    assert.equal(expCreate.status, 201);
    const expData = (await expCreate.json()) as { paymentIntentId: string; codiQrId: string; numRef: string };

    // Advance clock past 360s expiration
    nowSec += 400;
    const expStatus = await apiClient.getPaymentIntentStatus(expData.paymentIntentId);
    assert.equal(expStatus.displayStatus, 'EXPIRED');
    assert.equal(expStatus.isExpired, true);

    const latePayRes = await sendOfficialWebhook('msg_late_after_exp', {
      type: 'codi.qr.payment_received',
      amount: 25.0,
      codiQrId: expData.codiQrId,
      numRef: expData.numRef,
      transactionId: '01HXYZTXN_LATE_EXPIRED',
      datePaid: nowSec,
    });
    assert.equal(((await latePayRes.json()) as { processingStatus: string }).processingStatus, 'DISCREPANCY_FLAGGED');

    mobileDb.close();
  } finally {
    server.close();
    db.close();
  }
});
