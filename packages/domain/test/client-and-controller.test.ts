import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeSqliteExecutor } from '../src/sqlite-executor.ts';
import * as clientEntry from '../src/client.ts';
import * as mobileCompatEntry from '../src/mobile.ts';
import {
  ApiClientError,
  MerchantApiClient,
  type RecoverablePaymentEvent,
} from '../src/api-client.ts';
import {
  MerchantController,
  type MerchantSnapshot,
} from '../src/merchant-controller.ts';
import type { OutboxEvent, SyncTransportResult } from '../src/index.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(__dirname, '../src');

function collectRelativeImports(entryFile: string, visited = new Set<string>()): {
  files: Set<string>;
  nodeBuiltins: Array<{ file: string; specifier: string }>;
} {
  const nodeBuiltins: Array<{ file: string; specifier: string }> = [];

  const visit = (filePath: string) => {
    if (visited.has(filePath)) return;
    visited.add(filePath);
    const content = readFileSync(filePath, 'utf8');
    const specifierRegex = /(?:from|import)\s+['"]([^'"]+)['"]/g;
    for (const match of content.matchAll(specifierRegex)) {
      const specifier = match[1]!;
      if (specifier.startsWith('node:')) {
        nodeBuiltins.push({ file: filePath, specifier });
      } else if (specifier.startsWith('.')) {
        visit(resolve(dirname(filePath), specifier));
      }
    }
  };

  visit(entryFile);
  return { files: visited, nodeBuiltins };
}

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Client entrypoint (src/client.ts) has zero node:* imports and exposes Vite/browser-safe APIs', () => {
  const { files, nodeBuiltins } = collectRelativeImports(resolve(SRC_DIR, 'client.ts'));

  assert.ok(files.size >= 10, 'Expected client entrypoint to transitively include domain modules');
  assert.deepEqual(
    nodeBuiltins,
    [],
    `Client entrypoint must not depend on node:* builtins, found: ${JSON.stringify(nodeBuiltins)}`,
  );

  assert.equal(typeof clientEntry.MerchantApiClient, 'function');
  assert.equal(typeof clientEntry.ApiClientError, 'function');
  assert.equal(typeof clientEntry.MerchantController, 'function');
  assert.equal(typeof clientEntry.StoreEngine, 'function');
  assert.equal(typeof clientEntry.LocalAuthService, 'function');
  assert.equal(typeof clientEntry.OutboxSyncWorker, 'function');
  assert.equal(typeof clientEntry.portableCryptoProvider.hashPin, 'function');

  // Backward-compatible mobile.ts re-export stays aligned with client.ts
  assert.equal(mobileCompatEntry.MerchantApiClient, clientEntry.MerchantApiClient);
  assert.equal(mobileCompatEntry.MerchantController, clientEntry.MerchantController);
});

test('MerchantApiClient normalizes URL/auth headers, authenticates login, and maps structured ApiClientError codes', async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  try {
    const client = new MerchantApiClient('http://localhost:8787/');
    assert.equal(client.getBaseUrl(), 'http://localhost:8787');
    assert.equal(client.hasBearerToken(), false);

    client.setBaseUrl('  https://api.tienda.mx/  ');
    assert.equal(client.getBaseUrl(), 'https://api.tienda.mx');
    client.setBaseUrl('   ');
    assert.equal(client.getBaseUrl(), 'https://api.tienda.mx');

    // 1. Successful login stores bearer token & lowercases email
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return makeJsonResponse(200, {
        token: 'tok_owner_123',
        claims: {
          sessionId: 'ses_1',
          userId: 'usr_1',
          storeId: 'str_1',
          role: 'OWNER',
          expSec: 1800000000,
        },
        user: { email: 'dueno@tienda.mx' },
      });
    }) as typeof fetch;

    const loginRes = await client.login('  Dueno@Tienda.MX ', 'Secret#2026!');
    assert.equal(loginRes.token, 'tok_owner_123');
    assert.equal(loginRes.email, 'dueno@tienda.mx');
    assert.equal(client.hasBearerToken(), true);
    assert.equal(calls[0]!.url, 'https://api.tienda.mx/v1/auth/login');
    assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), {
      email: 'dueno@tienda.mx',
      password: 'Secret#2026!',
    });

    // 2. Bearer header is attached on authenticated calls & error codes are mapped cleanly
    const errorCases: Array<{
      status: number;
      body: unknown;
      expectedCode: string;
      rawText?: string;
    }> = [
      { status: 401, body: { error: 'INVALID_CREDENTIALS' }, expectedCode: 'INVALID_CREDENTIALS' },
      { status: 403, body: { error: 'FORBIDDEN_ROLE' }, expectedCode: 'FORBIDDEN_ROLE' },
      { status: 429, body: { error: 'RATE_LIMITED' }, expectedCode: 'ACCOUNT_LOCKED' },
      { status: 403, body: { error: 'ACCOUNT_DISABLED' }, expectedCode: 'ACCOUNT_DISABLED' },
      { status: 500, body: null, rawText: '<html>bad gateway</html>', expectedCode: 'HTTP_500' },
    ];

    for (const tc of errorCases) {
      let seenAuthHeader: string | undefined;
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenAuthHeader = headers.Authorization;
        if (tc.rawText !== undefined) {
          return new Response(tc.rawText, { status: tc.status });
        }
        return makeJsonResponse(tc.status, tc.body);
      }) as typeof fetch;

      await assert.rejects(
        () => client.getCurrentSession(),
        (err: unknown) =>
          err instanceof ApiClientError &&
          err.status === tc.status &&
          err.code === tc.expectedCode,
      );
      assert.equal(seenAuthHeader, 'Bearer tok_owner_123');
    }

    client.setBearerToken(null);
    assert.equal(client.hasBearerToken(), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('MerchantApiClient maps outbox transport statuses, CoDi QR fallback fields, and query URLs', async () => {
  const originalFetch = globalThis.fetch;

  try {
    const client = new MerchantApiClient('http://127.0.0.1:8787', 'tok_sync');
    const sampleEvent: OutboxEvent = {
      id: 'evt_1',
      storeId: 'str_1',
      deviceId: 'dev_web_1',
      aggregateType: 'Sale',
      aggregateId: 'sal_1',
      eventType: 'SALE_CREATED',
      idempotencyKey: 'idem_1',
      payloadJson: '{"sale":{"id":"sal_1"}}',
      syncState: 'PENDING_SYNC',
      attempts: 0,
      lastError: null,
      createdAt: '2026-12-15T12:00:00.000Z',
      syncedAt: null,
    };

    // 409 -> DEVICE_CONFLICT
    globalThis.fetch = (async () =>
      makeJsonResponse(409, { errorMessage: 'Otro dispositivo es primario' })) as typeof fetch;
    assert.deepEqual(await client.sendMutation(sampleEvent), {
      status: 'DEVICE_CONFLICT',
      errorMessage: 'Otro dispositivo es primario',
    });

    // 422 -> REJECTED_INVALID
    globalThis.fetch = (async () =>
      makeJsonResponse(422, { errorMessage: 'Payload inválido' })) as typeof fetch;
    assert.deepEqual(await client.sendMutation(sampleEvent), {
      status: 'REJECTED_INVALID',
      errorMessage: 'Payload inválido',
    });

    // 503 -> TRANSIENT_ERROR
    globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;
    assert.deepEqual(await client.sendMutation(sampleEvent), {
      status: 'TRANSIENT_ERROR',
      errorMessage: 'HTTP 503',
    });

    // 200 -> APPLIED
    globalThis.fetch = (async () =>
      makeJsonResponse(200, { status: 'APPLIED' } satisfies SyncTransportResult)) as typeof fetch;
    assert.deepEqual(await client.sendMutation(sampleEvent), { status: 'APPLIED' });

    // createPeyCodiQr falls back qrString <- qrPayload and codiQrId <- providerIntentId
    globalThis.fetch = (async () =>
      makeJsonResponse(201, {
        paymentIntentId: 'pi_1',
        providerIntentId: 'pey_qr_99',
        status: 'PENDING',
        qrPayload: 'codi://pay/pey_qr_99',
        expiresAt: '2026-12-15T12:15:00.000Z',
      })) as typeof fetch;

    const qr = await client.createPeyCodiQr({
      storeId: 'str_1',
      saleId: 'sal_1',
      amountCents: 15000,
      concept: 'Venta Cafe',
      idempotencyKey: 'idem_qr_1',
    });
    assert.equal(qr.qrString, 'codi://pay/pey_qr_99');
    assert.equal(qr.qrPayload, 'codi://pay/pey_qr_99');
    assert.equal(qr.codiQrId, 'pey_qr_99');
    assert.equal(qr.concept, 'Venta Cafe');

    // URL encoding and query params on payment-events & restore endpoints
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrls.push(String(input));
      if (String(input).includes('/payment-events')) {
        return makeJsonResponse(200, { events: [] });
      }
      return makeJsonResponse(200, {
        snapshotAt: '2026-12-15T12:00:00.000Z',
        lastPaymentEventSeq: 0,
        nextCursor: null,
        hasMore: false,
      });
    }) as typeof fetch;

    await client.fetchRecoverablePaymentEvents('str/special 1', 42);
    await client.fetchRestoreSnapshot('str/special 1', { cursor: 'cur_abc', limit: 50 });

    assert.equal(
      requestedUrls[0],
      'http://127.0.0.1:8787/v1/stores/str%2Fspecial%201/payment-events?sinceSeq=42',
    );
    assert.equal(
      requestedUrls[1],
      'http://127.0.0.1:8787/v1/stores/str%2Fspecial%201/restore?cursor=cur_abc&limit=50',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('MerchantController offline POS lifecycle, sync settings persistence, and outbox flush', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();

  const sentEvents: OutboxEvent[] = [];
  const apiClient = new MerchantApiClient('http://127.0.0.1:8787', 'tok_local');
  apiClient.sendMutation = async (event: OutboxEvent): Promise<SyncTransportResult> => {
    sentEvents.push(event);
    return { status: 'APPLIED' };
  };
  apiClient.fetchRecoverablePaymentEvents = async () => [];

  const controller = new MerchantController({
    db,
    apiClient,
    storeId: 'str_web_unit',
    employeeId: 'emp_owner',
    deviceId: 'dev_web_1',
  });

  try {
    controller.bootstrapIfEmpty({
      ownerName: 'Sofía',
      ownerPhone: '5512345678',
      ownerPin: '2580',
      storeName: 'Cafetería Centro',
      openingFloatCents: 50000,
    });
    // Calling bootstrapIfEmpty again must be a no-op
    controller.bootstrapIfEmpty({
      ownerName: 'Otro',
      ownerPhone: '0000000000',
      ownerPin: '9999',
      storeName: 'No Debe Sobrescribir',
      openingFloatCents: 999999,
    });

    assert.equal(controller.getActiveEmployeeId(), 'emp_owner');
    controller.setActiveEmployee('emp_cashier_1');
    assert.equal(controller.getActiveEmployeeId(), 'emp_cashier_1');
    controller.setActiveEmployee('emp_owner');

    controller.setSyncSettings({ syncEnabled: true, apiBaseUrl: 'http://127.0.0.1:9999/' });
    assert.deepEqual(controller.getSyncSettings(), {
      syncEnabled: true,
      apiBaseUrl: 'http://127.0.0.1:9999',
    });
    assert.equal(apiClient.getBaseUrl(), 'http://127.0.0.1:9999');

    const product = controller.registerManualProduct({
      name: 'Café Americano',
      sku: 'CAF-001',
      priceCents: 4500,
      costCents: 1500,
    });
    controller.recordManualStockAdjustment(product.id, 10_000, 'Carga inicial', '2580');

    const checkout = await controller.checkoutSale({
      items: [
        {
          productId: product.id,
          productName: 'Café Americano',
          qtyMilli: 2_000,
          unitPriceCents: 4500,
        },
      ],
      payments: [{ method: 'CASH', tenderedCents: 9000 }],
      checkoutIdempotencyKey: 'sale_cash_001',
    });

    assert.equal(checkout.sale.totalCents, 9000);
    assert.equal(checkout.sale.status, 'FULLY_PAID');

    const beforeSync: MerchantSnapshot = controller.getSnapshot();
    assert.equal(beforeSync.storeName, 'Cafetería Centro');
    assert.equal(beforeSync.syncState, 'PENDING_SYNC');
    assert.ok(beforeSync.pendingOutboxCount > 0);
    assert.equal(beforeSync.products[0]?.stockQtyMilli, 8_000);
    assert.equal(beforeSync.summary.netSalesCents, 9000);
    assert.equal(beforeSync.summary.expectedCashInDrawerCents, 59000);

    const syncRes = await controller.syncAndRecoverPayments();
    assert.ok(syncRes.synced >= 4);
    assert.equal(syncRes.conflicts, 0);
    assert.equal(sentEvents.length, syncRes.synced);

    const afterSync = controller.getSnapshot();
    assert.equal(afterSync.pendingOutboxCount, 0);
    assert.equal(afterSync.syncState, 'SYNCED');
  } finally {
    db.close();
  }
});

test('MerchantController enforces CoDi double-submit lock, pending confirmation state, and idempotent cursor recovery', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();

  let releaseQrRequest!: () => void;
  const qrGate = new Promise<void>((resolveGate) => {
    releaseQrRequest = resolveGate;
  });

  const pendingEvents: RecoverablePaymentEvent[] = [];
  const apiClient = new MerchantApiClient('http://127.0.0.1:8787', 'tok_codi');
  apiClient.sendMutation = async () => ({ status: 'APPLIED' });
  apiClient.createPeyCodiQr = async (input) => {
    await qrGate;
    return {
      paymentIntentId: 'pi_codi_unit_1',
      providerIntentId: 'pey_qr_unit_1',
      codiQrId: 'pey_qr_unit_1',
      numRef: '1234567',
      concept: input.concept,
      status: 'PENDING',
      qrString: 'codi://pay/pey_qr_unit_1',
      qrPayload: 'codi://pay/pey_qr_unit_1',
      expiresAt: '2026-12-15T12:30:00.000Z',
    };
  };
  apiClient.fetchRecoverablePaymentEvents = async (_storeId, sinceSeq) =>
    pendingEvents.filter((e) => e.seq > sinceSeq);

  const controller = new MerchantController({
    db,
    apiClient,
    storeId: 'str_codi_unit',
    employeeId: 'emp_owner',
    deviceId: 'dev_web_codi',
  });

  try {
    controller.bootstrapIfEmpty({
      ownerName: 'Luis',
      ownerPhone: '5599887766',
      ownerPin: '1234',
      storeName: 'Papelería',
      openingFloatCents: 10000,
    });

    const prod = controller.registerManualProduct({
      name: 'Cuaderno',
      priceCents: 12000,
      costCents: 6000,
    });
    controller.recordManualStockAdjustment(prod.id, 5_000, 'Inicial', '1234');

    // Reject multiple electronic legs in one sale
    await assert.rejects(
      () =>
        controller.checkoutSale({
          items: [{ productId: prod.id, productName: 'Cuaderno', qtyMilli: 1_000, unitPriceCents: 12000 }],
          payments: [
            { method: 'CODI_QR', tenderedCents: 6000 },
            { method: 'PAYMENT_LINK', tenderedCents: 6000 },
          ],
          checkoutIdempotencyKey: 'sale_multi_elec',
        }),
      /MULTIPLE_ELECTRONIC_LEGS_NOT_SUPPORTED/,
    );

    // Concurrent double-submit with same checkoutIdempotencyKey must be rejected
    const firstAttempt = controller.checkoutSale({
      items: [{ productId: prod.id, productName: 'Cuaderno', qtyMilli: 1_000, unitPriceCents: 12000 }],
      payments: [{ method: 'CODI_QR', tenderedCents: 12000 }],
      checkoutIdempotencyKey: 'sale_codi_001',
    });

    await assert.rejects(
      () =>
        controller.checkoutSale({
          items: [{ productId: prod.id, productName: 'Cuaderno', qtyMilli: 1_000, unitPriceCents: 12000 }],
          payments: [{ method: 'CODI_QR', tenderedCents: 12000 }],
          checkoutIdempotencyKey: 'sale_codi_001',
        }),
      /COBRO_EN_PROGRESO/,
    );

    releaseQrRequest();
    const codiCheckout = await firstAttempt;
    assert.equal(codiCheckout.paymentIntentId, 'pi_codi_unit_1');
    assert.equal(codiCheckout.qrString, 'codi://pay/pey_qr_unit_1');
    assert.equal(codiCheckout.sale.status, 'OPEN');
    assert.equal(codiCheckout.sale.syncState, 'PENDING_PAYMENT_CONFIRMATION');
    assert.equal(codiCheckout.sale.paidCents, 0);

    const beforeConfirm = controller.getSnapshot();
    assert.equal(beforeConfirm.pendingElectronicCount, 1);
    assert.equal(beforeConfirm.syncState, 'PENDING_PAYMENT_CONFIRMATION');
    assert.equal(beforeConfirm.summary.digitalCollectionsCents, 0);

    // Simulate server webhook confirmation returned on monotonic cursor
    pendingEvents.push({
      seq: 7,
      store_id: 'str_codi_unit',
      payment_intent_id: 'pi_codi_unit_1',
      sale_id: codiCheckout.sale.id,
      receivable_id: null,
      new_status: 'CONFIRMED',
      confirmed_amount_cents: 12000,
      provider_transaction_id: 'tx_pey_777',
      created_at: '2026-12-15T12:20:00.000Z',
    });

    const firstSync = await controller.syncAndRecoverPayments();
    assert.equal(firstSync.recoveredPayments, 1);

    const afterConfirm = controller.getSnapshot();
    assert.equal(afterConfirm.pendingElectronicCount, 0);
    assert.equal(afterConfirm.syncState, 'SYNCED');
    assert.equal(afterConfirm.sales[0]?.status, 'FULLY_PAID');
    assert.equal(afterConfirm.summary.digitalCollectionsCents, 12000);
    assert.equal(afterConfirm.summary.expectedCashInDrawerCents, 10000);

    // Re-running sync must be strictly idempotent (cursor already at seq=7)
    const secondSync = await controller.syncAndRecoverPayments();
    assert.equal(secondSync.recoveredPayments, 0);
  } finally {
    db.close();
  }
});
