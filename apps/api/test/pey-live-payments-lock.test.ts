import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  NodeSqliteExecutor,
  signStandardWebhookPayload,
} from '../../../packages/domain/src/index.ts';
import { isPeyLivePaymentsEnabled, loadRuntimeConfig } from '../src/config.ts';
import { HttpPeyClient, PeyApiError, type PeyClient } from '../src/pey-client.ts';
import { createApiServer } from '../src/server.ts';

const TEST_WHSEC = 'whsec_bGl2ZV9sb2NrX3Rlc3Rfc2VjcmV0XzMyX2J5dGVz';
const TEST_AUTH_SECRET = 'live-lock-test-auth-token-secret-at-least-32-chars!!';

async function startServer(server: ReturnType<typeof createApiServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

async function registerAndLoginOwner(baseUrl: string, storeId: string, email: string): Promise<string> {
  const reg = await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      storeId,
      storeName: 'Tienda Lock Test',
      ownerName: 'Propietario Lock',
      primaryDeviceId: 'dev_lock_1',
      email,
      password: 'LockPassword#2026!',
      role: 'OWNER',
      bootstrapStore: true,
    }),
  });
  assert.equal(reg.status, 201);
  const login = await fetch(`${baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'LockPassword#2026!' }),
  });
  assert.equal(login.status, 200);
  const data = (await login.json()) as { token: string };
  return data.token;
}

test('PEY_LIVE_PAYMENTS_ENABLED fails closed to false by default (unset, empty, false, 0, 1, yes, TRUE)', () => {
  const baseEnv = {
    APP_ENV: 'local',
    PEY_WEBHOOK_SECRET: TEST_WHSEC,
    AUTH_TOKEN_SECRET: TEST_AUTH_SECRET,
    PEY_API_KEY: 'mock_only_key',
  };

  // Missing env var -> false
  assert.equal(isPeyLivePaymentsEnabled({}), false);
  assert.equal(loadRuntimeConfig(baseEnv).peyLivePaymentsEnabled, false);

  // Non-'true' values -> false
  for (const val of ['', 'false', 'FALSE', '0', '1', 'yes', 'TRUE', 'on']) {
    assert.equal(isPeyLivePaymentsEnabled({ PEY_LIVE_PAYMENTS_ENABLED: val }), false, `Expected false for "${val}"`);
    assert.equal(
      loadRuntimeConfig({ ...baseEnv, PEY_LIVE_PAYMENTS_ENABLED: val }).peyLivePaymentsEnabled,
      false,
      `Expected loadRuntimeConfig=false for "${val}"`,
    );
  }

  // Exact 'true' -> true
  assert.equal(isPeyLivePaymentsEnabled({ PEY_LIVE_PAYMENTS_ENABLED: 'true' }), true);
  assert.equal(
    loadRuntimeConfig({ ...baseEnv, PEY_LIVE_PAYMENTS_ENABLED: 'true' }).peyLivePaymentsEnabled,
    true,
  );
});

test('Server blocks POST /v1/payments/codi-qr and /v1/payments/payment-link with HTTP 503 PAYMENTS_DISABLED and 0 calls to pey client or fetch (while auth, health, and HMAC webhooks stay intact)', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  const nowSec = 1_790_800_000;

  let fetchInvocations = 0;
  let createCodiQrInvocations = 0;
  let createPaymentLinkInvocations = 0;

  const mockFetch = (async () => {
    fetchInvocations += 1;
    throw new Error('FAIL: fetchImpl MUST NEVER be called while PEY_LIVE_PAYMENTS_ENABLED=false');
  }) as typeof fetch;

  const innerHttpClient = new HttpPeyClient({
    baseUrl: 'https://api.pey.mx',
    apiKey: 'mock_only_api_key',
    fetchImpl: mockFetch,
    livePaymentsEnabled: false,
  });

  const spyPeyClient: PeyClient = {
    async createCodiQr(req) {
      createCodiQrInvocations += 1;
      return innerHttpClient.createCodiQr(req);
    },
    async createPaymentLink(req) {
      createPaymentLinkInvocations += 1;
      return innerHttpClient.createPaymentLink(req);
    },
  };

  // Deliberately omit peyLivePaymentsEnabled to also prove server default is fail-closed (false)
  const server = createApiServer({
    db,
    peyWebhookSecret: TEST_WHSEC,
    authTokenSecret: TEST_AUTH_SECRET,
    peyClient: spyPeyClient,
    nowSecondsProvider: () => nowSec,
  });
  const baseUrl = await startServer(server);

  try {
    // 1. Existing /health unaffected
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);

    // 2. Existing auth unaffected: unauthenticated request still returns 401
    const unauthRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeId: 'str_lock_1',
        amountCents: 100,
        concept: 'Unauth test',
        idempotencyKey: 'idem_unauth_1',
      }),
    });
    assert.equal(unauthRes.status, 401);

    // Register & login OWNER (auth still intact)
    const token = await registerAndLoginOwner(baseUrl, 'str_lock_1', 'owner@lock.mx');
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 3. Cross-tenant check still returns 403
    const crossTenantRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_other_tenant',
        amountCents: 100,
        concept: 'Cross tenant',
        idempotencyKey: 'idem_cross_1',
      }),
    });
    assert.equal(crossTenantRes.status, 403);

    // 4. Authenticated POST /v1/payments/codi-qr -> HTTP 503 PAYMENTS_DISABLED, 0 calls to pey, 0 DB intents created
    const codiRes = await fetch(`${baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_lock_1',
        amountCents: 100,
        concept: 'Prueba bloqueo CoDi',
        idempotencyKey: 'idem_lock_codi_1',
      }),
    });
    assert.equal(codiRes.status, 503);
    const codiBody = (await codiRes.json()) as { error: string; message: string };
    assert.equal(codiBody.error, 'PAYMENTS_DISABLED');

    // 5. Authenticated POST /v1/payments/payment-link -> HTTP 503 PAYMENTS_DISABLED (zero bypass route!)
    const linkRes = await fetch(`${baseUrl}/v1/payments/payment-link`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        storeId: 'str_lock_1',
        amountCents: 100,
        concept: 'Prueba bloqueo Link',
        idempotencyKey: 'idem_lock_link_1',
      }),
    });
    assert.equal(linkRes.status, 503);
    const linkBody = (await linkRes.json()) as { error: string };
    assert.equal(linkBody.error, 'PAYMENTS_DISABLED');

    // Proof: ZERO outbound client calls, ZERO fetch invocations, ZERO payment_intents rows persisted
    assert.equal(createCodiQrInvocations, 0, 'peyClient.createCodiQr must NEVER be called when lock is active');
    assert.equal(createPaymentLinkInvocations, 0, 'peyClient.createPaymentLink must NEVER be called when lock is active');
    assert.equal(fetchInvocations, 0, 'HTTP fetch must NEVER be called when lock is active');
    const intentCount = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM payment_intents`);
    assert.equal(intentCount?.cnt, 0, 'No payment_intents row should be written when PAYMENTS_DISABLED');

    // 6. Existing HMAC webhook validation remains 100% intact while LIVE creation is locked
    const rawWebhook = JSON.stringify({
      type: 'codi.qr.payment_received',
      codiQrId: 'qr_nonexistent_check',
      amount: 1.0,
      numRef: '1234567',
      transactionId: 'tx_lock_hmac_check',
    });
    const badWh = await fetch(`${baseUrl}/v1/webhooks/pey`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': 'msg_lock_bad_1',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': 'v1,invalidSignature==',
      },
      body: rawWebhook,
    });
    assert.equal(badWh.status, 401);

    const validSig = signStandardWebhookPayload('msg_lock_ok_1', nowSec, rawWebhook, TEST_WHSEC);
    const okWh = await fetch(`${baseUrl}/v1/webhooks/pey`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': 'msg_lock_ok_1',
        'webhook-timestamp': String(nowSec),
        'webhook-signature': validSig,
      },
      body: rawWebhook,
    });
    // Signature verified by backend HMAC (200 DISCREPANCY_FLAGGED for unknown QR, NOT 401 and NOT 503)
    assert.equal(okWh.status, 200);
    const okWhBody = (await okWh.json()) as { processingStatus: string };
    assert.equal(okWhBody.processingStatus, 'DISCREPANCY_FLAGGED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Defense-in-depth: HttpPeyClient itself fails closed with 503 PAYMENTS_DISABLED and 0 fetch calls when livePaymentsEnabled is omitted or false', async () => {
  let fetchCalls = 0;
  const mockFetch = (async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 201 });
  }) as typeof fetch;

  // Omitted livePaymentsEnabled -> fail closed
  const defaultLockedClient = new HttpPeyClient({
    baseUrl: 'https://api.pey.mx',
    apiKey: 'mock_only_api_key',
    fetchImpl: mockFetch,
  });

  await assert.rejects(
    () =>
      defaultLockedClient.createCodiQr({
        amountCents: 100,
        concept: 'Direct client guard',
        numRef: '1234567',
        reference: '1234567',
      }),
    (err: unknown) => {
      assert.ok(err instanceof PeyApiError);
      assert.equal(err.httpStatus, 503);
      assert.equal(err.code, 'PAYMENTS_DISABLED');
      assert.equal(err.retryable, false);
      return true;
    },
  );

  await assert.rejects(
    () =>
      defaultLockedClient.createPaymentLink({
        amountCents: 100,
        concept: 'Direct link guard',
        reference: 'ref_1',
      }),
    (err: unknown) => {
      assert.ok(err instanceof PeyApiError);
      assert.equal(err.httpStatus, 503);
      assert.equal(err.code, 'PAYMENTS_DISABLED');
      return true;
    },
  );

  assert.equal(fetchCalls, 0, 'HttpPeyClient must NEVER invoke fetchImpl while livePaymentsEnabled is false/omitted');
});
