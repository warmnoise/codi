import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import {
  assertPositiveCents,
  assertPaymentTransition,
  makeId,
  AuthSecurityError,
  AuthService,
  DomainInvariantError,
  PeyWebhookProcessor,
  ServerSyncReceiver,
  StoreEngine,
  nodeCryptoProvider,
  type AuthSessionClaims,
  type SqliteExecutor,
} from '../../../packages/domain/src/index.ts';
import {
  PeyApiError,
  normalizeCodiExpiration,
  normalizeCodiNumRef,
  sanitizeCodiConcept,
  type PeyClient,
} from './pey-client.ts';

const MAX_BODY_BYTES = 1_048_576; // 1 MiB

function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new AuthSecurityError('PAYLOAD_TOO_LARGE', 'Request body exceeds 1 MiB limit', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseJsonBody<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new AuthSecurityError('INVALID_JSON', 'Cuerpo JSON malformado', 400);
  }
}

function applySecurityHeaders(
  res: ServerResponse,
  origin: string | undefined,
  allowedOrigins: readonly string[],
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}

function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  allowedOrigins: readonly string[],
): void {
  applySecurityHeaders(res, req.headers.origin, allowedOrigins);
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

export interface ApiServerConfig {
  db: SqliteExecutor;
  peyWebhookSecret: string;
  authTokenSecret: string;
  peyClient?: PeyClient;
  /** Fail-closed LIVE payments gate (`PEY_LIVE_PAYMENTS_ENABLED`). Defaults strictly to `false`. */
  peyLivePaymentsEnabled?: boolean;
  allowedOrigins?: string[];
  rateLimitPerMinute?: number;
  trustProxy?: boolean;
  nowSecondsProvider?: () => number;
  /** Out-of-band delivery hook for recovery tokens (email/SMS). Never leaked in HTTP JSON! */
  onRecoveryToken?: (email: string, recoveryToken: string) => void;
}

export function createApiServer(config: ApiServerConfig): Server {
  const webhookProcessor = new PeyWebhookProcessor(config.db, config.peyWebhookSecret);
  const syncReceiver = new ServerSyncReceiver(config.db);
  const authService = new AuthService({ db: config.db, tokenSecret: config.authTokenSecret });
  const storeEngine = new StoreEngine(config.db, nodeCryptoProvider);
  const allowedOrigins = config.allowedOrigins ?? [];
  const peyLivePaymentsEnabled = config.peyLivePaymentsEnabled === true;
  const rateLimitPerMinute = config.rateLimitPerMinute ?? 120;
  const rateWindows = new Map<string, { windowStart: number; count: number }>();

  const getClientIp = (req: IncomingMessage): string => {
    if (config.trustProxy && typeof req.headers['x-forwarded-for'] === 'string') {
      return req.headers['x-forwarded-for'].split(',')[0]!.trim();
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  const checkRateLimit = (req: IncomingMessage, bucketPrefix: string): boolean => {
    const key = `${bucketPrefix}:${getClientIp(req)}`;
    const nowSec = config.nowSecondsProvider?.() ?? Math.floor(Date.now() / 1000);
    // Prune stale windows opportunistically to keep Map bounded
    if (rateWindows.size > 1000) {
      for (const [k, v] of rateWindows) {
        if (nowSec - v.windowStart >= 60) rateWindows.delete(k);
      }
    }
    const cur = rateWindows.get(key);
    if (!cur || nowSec - cur.windowStart >= 60) {
      rateWindows.set(key, { windowStart: nowSec, count: 1 });
      return true;
    }
    cur.count += 1;
    return cur.count <= rateLimitPerMinute;
  };

  const requireAuth = (
    req: IncomingMessage,
    expectedStoreId?: string,
    requiredRole?: 'OWNER' | 'CASHIER',
  ): AuthSessionClaims => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AuthSecurityError('UNAUTHORIZED', 'Se requiere token Bearer válido', 401);
    }
    const token = header.slice(7).trim();
    const claims = authService.verifyBearerToken(token, config.nowSecondsProvider?.());
    if (expectedStoreId && claims.storeId !== expectedStoreId) {
      throw new AuthSecurityError(
        'CROSS_TENANT_FORBIDDEN',
        `Acceso denegado a la tienda ${expectedStoreId}`,
        403,
      );
    }
    if (requiredRole === 'OWNER' && claims.role !== 'OWNER') {
      throw new AuthSecurityError('FORBIDDEN_ROLE', 'Esta operación requiere rol OWNER', 403);
    }
    return claims;
  };

  return createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => sendJson(req, res, status, body, allowedOrigins);

    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = req.method ?? 'GET';

      // CORS preflight handling
      if (method === 'OPTIONS') {
        applySecurityHeaders(res, req.headers.origin, allowedOrigins);
        res.writeHead(204);
        res.end();
        return;
      }

      // Separate webhook rate-limit bucket so reverse-proxy client traffic never throttles pey webhooks
      const isWebhookPath = url.pathname === '/v1/webhooks/pey';
      if (!checkRateLimit(req, isWebhookPath ? 'wh' : 'api')) {
        return reply(429, { error: 'RATE_LIMIT_EXCEEDED' });
      }

      // === PUBLIC ENDPOINTS ===
      if (method === 'GET' && url.pathname === '/health') {
        return reply(200, { ok: true, service: 'merchant-os-api' });
      }

      // Initial store bootstrap allows first OWNER; once a store has ANY user, adding users requires OWNER auth!
      if (method === 'POST' && url.pathname === '/v1/auth/register') {
        const body = parseJsonBody<{
          storeId: string;
          email: string;
          password: string;
          role: 'OWNER' | 'CASHIER';
          storeName?: string;
          ownerName?: string;
          primaryDeviceId?: string;
          bootstrapStore?: boolean;
        }>(await readRawBody(req));

        let actorUserId: string | undefined;
        let allowStoreBootstrap = false;
        if (authService.storeHasUsers(body.storeId)) {
          const actor = requireAuth(req, body.storeId, 'OWNER');
          actorUserId = actor.userId;
        } else if (body.role !== 'OWNER') {
          throw new AuthSecurityError('INITIAL_USER_MUST_BE_OWNER', 'El primer usuario de una tienda debe ser OWNER', 400);
        } else {
          allowStoreBootstrap = Boolean(body.bootstrapStore || body.storeName);
        }
        const registered = authService.registerUser({
          ...body,
          allowStoreBootstrap,
          actorUserId,
        });
        return reply(201, registered);
      }

      if (method === 'POST' && url.pathname === '/v1/auth/login') {
        const body = parseJsonBody<{ email: string; password: string }>(await readRawBody(req));
        const result = authService.login({
          email: body.email,
          password: body.password,
          nowSec: config.nowSecondsProvider?.(),
        });
        const user = authService.getUserProfile(result.claims.userId, config.nowSecondsProvider?.());
        return reply(200, { ...result, user });
      }

      if (method === 'GET' && url.pathname === '/v1/auth/me') {
        const claims = requireAuth(req);
        const user = authService.getUserProfile(claims.userId, config.nowSecondsProvider?.());
        return reply(200, { claims, user });
      }

      if (method === 'POST' && url.pathname === '/v1/auth/logout') {
        const claims = requireAuth(req);
        authService.logout(claims.sessionId, claims.userId);
        return reply(200, { ok: true });
      }

      if (method === 'POST' && url.pathname === '/v1/auth/change-password') {
        const claims = requireAuth(req);
        const body = parseJsonBody<{ currentPassword: string; newPassword: string }>(await readRawBody(req));
        authService.changePassword({
          userId: claims.userId,
          storeId: claims.storeId,
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
        });
        return reply(200, { ok: true, sessionsRevoked: true });
      }

      // Never leaks recoveryToken in HTTP response and never enumerates unregistered emails!
      if (method === 'POST' && url.pathname === '/v1/auth/recover/request') {
        const body = parseJsonBody<{ email: string }>(await readRawBody(req));
        const rec = authService.requestAccountRecovery(body.email, config.nowSecondsProvider?.());
        if (rec.recoveryToken && config.onRecoveryToken) {
          config.onRecoveryToken(body.email.trim().toLowerCase(), rec.recoveryToken);
        }
        return reply(200, { ok: true });
      }

      if (method === 'POST' && url.pathname === '/v1/auth/recover/confirm') {
        const body = parseJsonBody<{ recoveryToken: string; newPassword: string }>(await readRawBody(req));
        authService.confirmAccountRecovery({
          recoveryToken: body.recoveryToken,
          newPassword: body.newPassword,
          nowSec: config.nowSecondsProvider?.(),
        });
        return reply(200, { ok: true });
      }

      // === WEBHOOK ENDPOINT (Standard Webhooks HMAC-SHA256 on exact raw body) ===
      if (method === 'POST' && isWebhookPath) {
        const rawBody = await readRawBody(req);
        const nowSec = config.nowSecondsProvider?.();
        const result = webhookProcessor.processRawWebhook({
          rawBody,
          headers: {
            'webhook-id': req.headers['webhook-id'] as string | undefined,
            'webhook-timestamp': req.headers['webhook-timestamp'] as string | undefined,
            'webhook-signature': req.headers['webhook-signature'] as string | undefined,
          },
          nowSeconds: nowSec,
          nowIso: nowSec !== undefined ? new Date(nowSec * 1000).toISOString() : undefined,
        });
        return reply(result.httpStatus, result);
      }

      // === AUTHENTICATED STORE ENDPOINTS ===
      const eventsMatch = /^\/v1\/stores\/([^/]+)\/payment-events$/.exec(url.pathname);
      if (method === 'GET' && eventsMatch) {
        const storeId = decodeURIComponent(eventsMatch[1]!);
        requireAuth(req, storeId);
        const sinceSeq = Number(url.searchParams.get('sinceSeq') ?? '0');
        const events = webhookProcessor.getRecoverableEvents(
          storeId,
          Number.isSafeInteger(sinceSeq) && sinceSeq >= 0 ? sinceSeq : 0,
        );
        return reply(200, { events });
      }

      // Admin / OWNER-only Discrepancy Review (strictly tenant-scoped — NEVER leaks unmatched cross-tenant webhooks!)
      const discMatch = /^\/v1\/stores\/([^/]+)\/discrepancies$/.exec(url.pathname);
      if (method === 'GET' && discMatch) {
        const storeId = decodeURIComponent(discMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const rows = config.db.all(
          `SELECT pwe.* FROM payment_webhook_events pwe
           INNER JOIN payment_intents pi ON pi.id = pwe.payment_intent_id
           WHERE pwe.processing_status IN ('DISCREPANCY_FLAGGED', 'UNMAPPED_EVENT', 'REJECTED_SIGNATURE')
             AND pi.store_id = ?
           ORDER BY pwe.received_at DESC`,
          [storeId],
        );
        return reply(200, { discrepancies: rows });
      }

      // === OWNER-ONLY USER ADMINISTRATION & AUDIT ENDPOINTS ===
      const usersSessionsMatch = /^\/v1\/stores\/([^/]+)\/users\/sessions$/.exec(url.pathname);
      if (method === 'GET' && usersSessionsMatch) {
        const storeId = decodeURIComponent(usersSessionsMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const sessions = authService.listStoreSessions(storeId, config.nowSecondsProvider?.());
        return reply(200, { sessions });
      }

      const revokeSessionMatch = /^\/v1\/stores\/([^/]+)\/users\/sessions\/([^/]+)\/revoke$/.exec(url.pathname);
      if (method === 'POST' && revokeSessionMatch) {
        const storeId = decodeURIComponent(revokeSessionMatch[1]!);
        const sessionId = decodeURIComponent(revokeSessionMatch[2]!);
        const claims = requireAuth(req, storeId, 'OWNER');
        authService.revokeStoreSession({ storeId, actorUserId: claims.userId, sessionId });
        return reply(200, { ok: true });
      }

      const usersAuditMatch = /^\/v1\/stores\/([^/]+)\/users\/audit-logs$/.exec(url.pathname);
      if (method === 'GET' && usersAuditMatch) {
        const storeId = decodeURIComponent(usersAuditMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const limit = Number(url.searchParams.get('limit') ?? '50');
        const logs = authService.listAdminAuditLogs(storeId, Number.isFinite(limit) ? limit : 50);
        return reply(200, { logs });
      }

      const userRoleMatch = /^\/v1\/stores\/([^/]+)\/users\/([^/]+)\/role$/.exec(url.pathname);
      if (method === 'PATCH' && userRoleMatch) {
        const storeId = decodeURIComponent(userRoleMatch[1]!);
        const targetUserId = decodeURIComponent(userRoleMatch[2]!);
        const claims = requireAuth(req, storeId, 'OWNER');
        const body = parseJsonBody<{ role: 'OWNER' | 'CASHIER' }>(await readRawBody(req));
        const user = authService.updateUserRole({
          storeId,
          actorUserId: claims.userId,
          targetUserId,
          newRole: body.role,
        });
        return reply(200, { user });
      }

      const userStatusMatch = /^\/v1\/stores\/([^/]+)\/users\/([^/]+)\/status$/.exec(url.pathname);
      if (method === 'PATCH' && userStatusMatch) {
        const storeId = decodeURIComponent(userStatusMatch[1]!);
        const targetUserId = decodeURIComponent(userStatusMatch[2]!);
        const claims = requireAuth(req, storeId, 'OWNER');
        const body = parseJsonBody<{ active?: boolean; unlock?: boolean }>(await readRawBody(req));
        const user = authService.updateUserStatus({
          storeId,
          actorUserId: claims.userId,
          targetUserId,
          active: body.active,
          unlock: body.unlock,
        });
        return reply(200, { user });
      }

      const userResetMatch = /^\/v1\/stores\/([^/]+)\/users\/([^/]+)\/reset-password$/.exec(url.pathname);
      if (method === 'POST' && userResetMatch) {
        const storeId = decodeURIComponent(userResetMatch[1]!);
        const targetUserId = decodeURIComponent(userResetMatch[2]!);
        const claims = requireAuth(req, storeId, 'OWNER');
        const body = parseJsonBody<{ newPassword: string }>(await readRawBody(req));
        authService.adminResetPassword({
          storeId,
          actorUserId: claims.userId,
          targetUserId,
          newPassword: body.newPassword,
        });
        return reply(200, { ok: true });
      }

      const usersMatch = /^\/v1\/stores\/([^/]+)\/users$/.exec(url.pathname);
      if (method === 'GET' && usersMatch) {
        const storeId = decodeURIComponent(usersMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const users = authService.listStoreUsers(storeId, config.nowSecondsProvider?.());
        return reply(200, { users });
      }
      if (method === 'POST' && usersMatch) {
        const storeId = decodeURIComponent(usersMatch[1]!);
        const claims = requireAuth(req, storeId, 'OWNER');
        const body = parseJsonBody<{ email: string; password: string; role: 'OWNER' | 'CASHIER' }>(
          await readRawBody(req),
        );
        const created = authService.registerUser({
          storeId,
          email: body.email,
          password: body.password,
          role: body.role,
          actorUserId: claims.userId,
        });
        return reply(201, created);
      }

      // Authenticated OWNER-Only Store Restore Snapshot (Paginated, Resumable Disaster Recovery)
      const restoreMatch = /^\/v1\/stores\/([^/]+)\/restore$/.exec(url.pathname);
      if (method === 'GET' && restoreMatch) {
        const storeId = decodeURIComponent(restoreMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const cursor = url.searchParams.get('cursor');
        const limitRaw = url.searchParams.get('limit');
        const limitNum = limitRaw ? Number(limitRaw) : undefined;
        const limit =
          limitNum !== undefined && Number.isFinite(limitNum) && limitNum > 0
            ? Math.min(5000, Math.floor(limitNum))
            : undefined;
        const snapshot = syncReceiver.exportStoreRestoreSnapshot(storeId, { cursor, limit });
        return reply(200, snapshot);
      }

      // Authenticated OWNER-Only Primary Device Lease Transfer (Replacement Phone Activation)
      const transferMatch = /^\/v1\/stores\/([^/]+)\/transfer-device$/.exec(url.pathname);
      if (method === 'POST' && transferMatch) {
        const storeId = decodeURIComponent(transferMatch[1]!);
        requireAuth(req, storeId, 'OWNER');
        const body = parseJsonBody<{ newDeviceId: string }>(await readRawBody(req));
        if (!body.newDeviceId || !body.newDeviceId.trim()) {
          return reply(400, { error: 'NEW_DEVICE_ID_REQUIRED', message: 'Se requiere newDeviceId válido' });
        }
        const transferred = syncReceiver.transferPrimaryDevice(storeId, body.newDeviceId);
        return reply(200, transferred);
      }

      // Authenticated Product Creation (Duplicate prevention per store via SQLite UNIQUE indexes)
      if (method === 'POST' && url.pathname === '/v1/products') {
        const body = parseJsonBody<{
          storeId: string;
          name: string;
          sku?: string | null;
          barcode?: string | null;
          unit?: 'UNIT' | 'KG' | 'LITER';
          priceCents?: number | null;
          costCents?: number | null;
        }>(await readRawBody(req));
        requireAuth(req, body.storeId);
        const created = storeEngine.registerManualProduct(body);
        return reply(201, created);
      }

      // Authenticated `pey` Payment Intent Creation (Idempotent + Duplicate-Charge & Timeout Safe + Fail-Closed LIVE Lock)
      if (method === 'POST' && (url.pathname === '/v1/payments/codi-qr' || url.pathname === '/v1/payments/payment-link')) {
        const body = parseJsonBody<{
          storeId: string;
          saleId?: string | null;
          receivableId?: string | null;
          amountCents: number;
          concept: string;
          numRef?: string;
          expirationSeconds?: number;
          idempotencyKey: string;
        }>(await readRawBody(req));
        requireAuth(req, body.storeId);
        if (!peyLivePaymentsEnabled) {
          return reply(503, {
            error: 'PAYMENTS_DISABLED',
            message: 'Los cobros LIVE con pey están deshabilitados (PEY_LIVE_PAYMENTS_ENABLED=false).',
          });
        }
        if (!config.peyClient) {
          return reply(503, { error: 'PEY_CLIENT_NOT_CONFIGURED', message: 'PEY_API_KEY no está configurada en el servidor.' });
        }
        assertPositiveCents(body.amountCents, 'amountCents');
        if (!body.idempotencyKey || !body.idempotencyKey.trim()) {
          return reply(400, { error: 'IDEMPOTENCY_KEY_REQUIRED' });
        }

        const isQr = url.pathname.endsWith('/codi-qr');
        const paymentMethod = isQr ? 'CODI_QR' : 'PAYMENT_LINK';
        const safeConcept = sanitizeCodiConcept(body.concept ?? '');
        let safeNumRef: string | undefined;
        let safeExpiration: number | undefined;
        if (isQr) {
          try {
            safeNumRef = normalizeCodiNumRef(body.numRef);
            safeExpiration = normalizeCodiExpiration(body.expirationSeconds);
          } catch (valErr) {
            return reply(400, {
              error: 'INVALID_CODI_PARAMETERS',
              message: valErr instanceof Error ? valErr.message : 'Parámetros CoDi inválidos',
            });
          }
        }

        // 1. Exact idempotencyKey reuse with strict parameter-consistency validation!
        const existingByKey = config.db.get<{
          id: string;
          store_id: string;
          sale_id: string | null;
          receivable_id: string | null;
          method: string;
          amount_cents: number;
          status: string;
          provider_intent_id: string | null;
          provider_reference: string | null;
          qr_payload: string | null;
          payment_url: string | null;
          expires_at: string | null;
        }>(`SELECT * FROM payment_intents WHERE idempotency_key = ?`, [body.idempotencyKey]);
        if (existingByKey) {
          if (existingByKey.store_id !== body.storeId) {
            return reply(403, { error: 'CROSS_TENANT_IDEMPOTENCY_CONFLICT' });
          }
          if (
            existingByKey.amount_cents !== body.amountCents ||
            existingByKey.method !== paymentMethod ||
            (body.saleId !== undefined && (existingByKey.sale_id ?? null) !== (body.saleId ?? null)) ||
            (body.receivableId !== undefined && (existingByKey.receivable_id ?? null) !== (body.receivableId ?? null))
          ) {
            return reply(409, {
              error: 'IDEMPOTENCY_PARAMETER_MISMATCH',
              message: 'La llave de idempotencia ya fue usada con parámetros distintos.',
            });
          }
          if (existingByKey.status === 'PROCESSING' && !existingByKey.provider_intent_id) {
            return reply(409, {
              error: 'PAYMENT_INTENT_IN_FLIGHT_OR_UNCERTAIN',
              paymentIntentId: existingByKey.id,
              status: existingByKey.status,
              message: 'Intento previo sin respuesta confirmada de pey; conciliar antes de crear otro QR.',
            });
          }
          const recon = config.db.get<{
            codi_qr_id: string | null;
            num_ref: string | null;
            concept: string;
            expiration_seconds: number | null;
          }>(`SELECT codi_qr_id, num_ref, concept, expiration_seconds FROM payment_intent_reconciliation WHERE payment_intent_id = ?`, [
            existingByKey.id,
          ]);
          return reply(200, {
            paymentIntentId: existingByKey.id,
            status: existingByKey.status,
            providerIntentId: existingByKey.provider_intent_id,
            codiQrId: recon?.codi_qr_id ?? existingByKey.provider_intent_id,
            numRef: recon?.num_ref ?? existingByKey.provider_reference,
            concept: recon?.concept ?? safeConcept,
            qrString: existingByKey.qr_payload,
            qrPayload: existingByKey.qr_payload,
            paymentUrl: existingByKey.payment_url,
            expirationSeconds: recon?.expiration_seconds ?? null,
            expiresAt: existingByKey.expires_at,
            idempotentReplay: true,
          });
        }

        // Validate store, sale status & due amount for new payment intents when saleId exists on server
        if (body.saleId) {
          const saleRow = config.db.get<{
            id: string;
            store_id: string;
            status: string;
            amount_due_cents: number;
            total_cents: number;
          }>(`SELECT id, store_id, status, amount_due_cents, total_cents FROM sales WHERE id = ?`, [body.saleId]);
          if (saleRow) {
            if (saleRow.store_id !== body.storeId) {
              return reply(403, { error: 'CROSS_TENANT_SALE', message: 'La venta no pertenece a este comercio.' });
            }
            if (saleRow.status === 'CANCELLED' || saleRow.status === 'FULLY_PAID') {
              return reply(409, {
                error: 'SALE_NOT_PAYABLE',
                message: `La venta ${saleRow.id} no admite nuevos cobros (estado: ${saleRow.status}).`,
              });
            }
            if (body.amountCents > saleRow.amount_due_cents) {
              return reply(400, {
                error: 'AMOUNT_EXCEEDS_SALE_DUE',
                message: `El importe (${body.amountCents} centavos) supera el saldo pendiente de la venta (${saleRow.amount_due_cents} centavos).`,
              });
            }
          }
        }

        // 2. Active sale-level or receivable-level duplicate guard across ALL pey methods!
        if (body.saleId) {
          const activeForSale = config.db.get<{
            id: string;
            status: string;
            qr_payload: string | null;
            payment_url: string | null;
            expires_at: string | null;
            provider_reference: string | null;
          }>(
            `SELECT id, status, qr_payload, payment_url, expires_at, provider_reference FROM payment_intents
             WHERE store_id = ? AND sale_id = ? AND provider = 'PEY'
               AND status IN ('DRAFT', 'PENDING', 'PROCESSING', 'PARTIALLY_PAID', 'CONFIRMED')`,
            [body.storeId, body.saleId],
          );
          if (activeForSale) {
            return reply(409, {
              error: 'DUPLICATE_ACTIVE_PAYMENT',
              paymentIntentId: activeForSale.id,
              status: activeForSale.status,
              numRef: activeForSale.provider_reference,
              qrString: activeForSale.qr_payload,
              qrPayload: activeForSale.qr_payload,
              paymentUrl: activeForSale.payment_url,
              expiresAt: activeForSale.expires_at,
            });
          }
        }
        if (body.receivableId) {
          const activeForRec = config.db.get<{ id: string; status: string }>(
            `SELECT id, status FROM payment_intents
             WHERE store_id = ? AND receivable_id = ? AND provider = 'PEY'
               AND status IN ('DRAFT', 'PENDING', 'PROCESSING', 'PARTIALLY_PAID', 'CONFIRMED')`,
            [body.storeId, body.receivableId],
          );
          if (activeForRec) {
            return reply(409, {
              error: 'DUPLICATE_ACTIVE_PAYMENT',
              paymentIntentId: activeForRec.id,
              status: activeForRec.status,
            });
          }
        }

        const intentId = makeId('pi');
        const nowIso = new Date().toISOString();
        const providerRef = isQr ? safeNumRef! : intentId;

        // Atomic INSERT enforces UNIQUE constraints even under true concurrent Promise.all race!
        try {
          config.db.transaction(() => {
            config.db.run(
              `INSERT INTO payment_intents (
                id, store_id, sale_id, receivable_id, provider, method, amount_cents,
                confirmed_amount_cents, currency, status, provider_intent_id, provider_reference,
                qr_payload, payment_url, expires_at, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'PEY', ?, ?, 0, 'MXN', 'DRAFT', NULL, ?, NULL, NULL, NULL, ?, ?, ?)`,
              [
                intentId,
                body.storeId,
                body.saleId ?? null,
                body.receivableId ?? null,
                paymentMethod,
                body.amountCents,
                providerRef,
                body.idempotencyKey,
                nowIso,
                nowIso,
              ],
            );
            if (isQr) {
              config.db.run(
                `INSERT INTO payment_intent_reconciliation (
                  payment_intent_id, store_id, codi_qr_id, num_ref, concept, expiration_seconds,
                  provider_raw_response, additional_payment_count, additional_payment_total_cents,
                  review_reason, created_at, updated_at
                ) VALUES (?, ?, NULL, ?, ?, ?, NULL, 0, 0, NULL, ?, ?)`,
                [intentId, body.storeId, providerRef, safeConcept, safeExpiration ?? null, nowIso, nowIso],
              );
            }
          });
        } catch {
          return reply(409, { error: 'DUPLICATE_ACTIVE_PAYMENT' });
        }

        try {
          if (isQr) {
            const metadata: Record<string, string> = {
              storeId: body.storeId,
              paymentIntentId: intentId,
            };
            if (body.saleId) metadata.saleId = body.saleId;
            if (body.receivableId) metadata.receivableId = body.receivableId;

            const peyRes = await config.peyClient.createCodiQr({
              amountCents: body.amountCents,
              concept: safeConcept,
              numRef: providerRef,
              reference: providerRef,
              expirationSeconds: safeExpiration,
              metadata,
            });
            const nextStatus = assertPaymentTransition('DRAFT', 'PENDING');
            const qrString = peyRes.qrString ?? peyRes.qrPayload;
            const codiQrId = peyRes.codiQrId ?? peyRes.providerIntentId;
            const finalNumRef = peyRes.numRef ?? providerRef;
            const updatedIso = new Date().toISOString();

            config.db.transaction(() => {
              config.db.run(
                `UPDATE payment_intents
                 SET status = ?, provider_intent_id = ?, provider_reference = ?, qr_payload = ?, expires_at = ?, updated_at = ?
                 WHERE id = ?`,
                [nextStatus, peyRes.providerIntentId, finalNumRef, qrString, peyRes.expiresAt, updatedIso, intentId],
              );
              config.db.run(
                `UPDATE payment_intent_reconciliation
                 SET codi_qr_id = ?, num_ref = ?, expiration_seconds = ?, provider_raw_response = ?, updated_at = ?
                 WHERE payment_intent_id = ?`,
                [
                  codiQrId,
                  finalNumRef,
                  peyRes.expirationSeconds ?? safeExpiration ?? null,
                  peyRes.rawResponse ?? null,
                  updatedIso,
                  intentId,
                ],
              );
            });

            return reply(201, {
              paymentIntentId: intentId,
              status: nextStatus,
              providerIntentId: peyRes.providerIntentId,
              codiQrId,
              numRef: finalNumRef,
              concept: safeConcept,
              qrString,
              qrPayload: qrString,
              expirationSeconds: peyRes.expirationSeconds ?? safeExpiration,
              expiresAt: peyRes.expiresAt,
            });
          } else {
            const peyRes = await config.peyClient.createPaymentLink({
              amountCents: body.amountCents,
              concept: safeConcept,
              reference: intentId,
            });
            const nextStatus = assertPaymentTransition('DRAFT', 'PENDING');
            config.db.run(
              `UPDATE payment_intents SET status = ?, provider_intent_id = ?, payment_url = ?, expires_at = ?, updated_at = ? WHERE id = ?`,
              [nextStatus, peyRes.providerIntentId, peyRes.paymentUrl, peyRes.expiresAt, new Date().toISOString(), intentId],
            );
            return reply(201, {
              paymentIntentId: intentId,
              status: nextStatus,
              providerIntentId: peyRes.providerIntentId,
              paymentUrl: peyRes.paymentUrl,
              expiresAt: peyRes.expiresAt,
            });
          }
        } catch (err) {
          if (err instanceof PeyApiError && !err.retryable) {
            // Definitive 400 / 401 / 403 rejection: pey did NOT create a QR; mark FAILED so cashier can fix/retry cleanly
            const failIso = new Date().toISOString();
            config.db.run(`UPDATE payment_intents SET status = 'FAILED', updated_at = ? WHERE id = ?`, [
              failIso,
              intentId,
            ]);
            if (err.providerBody) {
              config.db.run(
                `UPDATE payment_intent_reconciliation SET review_reason = ?, updated_at = ? WHERE payment_intent_id = ?`,
                [err.providerBody, failIso, intentId],
              );
            }
            console.warn(`[pey-api] status=${err.httpStatus} code=${err.code} detail=${err.providerBody ?? 'none'}`);
            const outStatus = err.httpStatus === 400 || err.httpStatus === 422 ? 400 : 502;
            return reply(outStatus, {
              error: err.code,
              paymentIntentId: intentId,
              status: 'FAILED',
              message: err.providerBody ? `${err.message} (${err.providerBody})` : err.message,
            });
          }
          // Uncertain upstream outcome (429 / 500 / 503 / timeout): keep in PROCESSING so retries NEVER spawn a 2nd QR!
          config.db.run(`UPDATE payment_intents SET status = 'PROCESSING', updated_at = ? WHERE id = ?`, [
            new Date().toISOString(),
            intentId,
          ]);
          const outStatus =
            err instanceof PeyApiError
              ? err.httpStatus === 429
                ? 429
                : err.httpStatus === 503
                  ? 503
                  : err.httpStatus >= 500
                    ? 502
                    : 504
              : 504;
          return reply(outStatus, {
            error: err instanceof PeyApiError ? err.code : 'PEY_UPSTREAM_TIMEOUT_OR_ERROR',
            paymentIntentId: intentId,
            status: 'PROCESSING',
            message: err instanceof Error ? err.message : 'Upstream pey timeout',
          });
        }
      }

      // Authenticated Payment Intent Status & Reconciliation Lookup (derived strictly from persisted server state)
      const intentGetMatch = /^\/v1\/payments\/([^/]+)$/.exec(url.pathname);
      if (method === 'GET' && intentGetMatch) {
        const claims = requireAuth(req);
        const intentId = decodeURIComponent(intentGetMatch[1]!);
        const intent = config.db.get<{
          id: string;
          store_id: string;
          sale_id: string | null;
          receivable_id: string | null;
          method: string;
          amount_cents: number;
          confirmed_amount_cents: number;
          status: string;
          provider_intent_id: string | null;
          provider_reference: string | null;
          qr_payload: string | null;
          payment_url: string | null;
          expires_at: string | null;
          created_at: string;
          updated_at: string;
        }>(`SELECT * FROM payment_intents WHERE id = ? AND store_id = ?`, [intentId, claims.storeId]);
        if (!intent) {
          return reply(404, { error: 'INTENT_NOT_FOUND' });
        }
        const recon = config.db.get<{
          codi_qr_id: string | null;
          num_ref: string | null;
          concept: string;
          expiration_seconds: number | null;
          additional_payment_count: number;
          additional_payment_total_cents: number;
          review_reason: string | null;
        }>(`SELECT * FROM payment_intent_reconciliation WHERE payment_intent_id = ?`, [intent.id]);
        const lastConfirmedEv = config.db.get<{ provider_transaction_id: string | null }>(
          `SELECT provider_transaction_id FROM payment_webhook_events
           WHERE payment_intent_id = ? AND processing_status = 'PROCESSED' AND signature_verified = 1
           ORDER BY received_at DESC LIMIT 1`,
          [intent.id],
        );
        const nowMs = (config.nowSecondsProvider?.() ?? Math.floor(Date.now() / 1000)) * 1000;
        const isExpired = Boolean(intent.expires_at && nowMs > Date.parse(intent.expires_at));
        const additionalCount = recon?.additional_payment_count ?? 0;
        const displayStatus =
          intent.status === 'CONFIRMED' && additionalCount > 0
            ? 'ADDITIONAL_PAYMENT_REVIEW'
            : intent.status === 'CONFIRMED'
              ? 'PAID'
              : intent.status === 'EXPIRED' || (intent.status === 'PENDING' && isExpired)
                ? 'EXPIRED'
                : intent.status === 'FAILED'
                  ? 'ERROR'
                  : 'PENDING';

        return reply(200, {
          paymentIntentId: intent.id,
          storeId: intent.store_id,
          saleId: intent.sale_id,
          receivableId: intent.receivable_id,
          method: intent.method,
          amountCents: intent.amount_cents,
          confirmedAmountCents: intent.confirmed_amount_cents,
          status: intent.status,
          displayStatus,
          providerIntentId: intent.provider_intent_id,
          codiQrId: recon?.codi_qr_id ?? intent.provider_intent_id,
          numRef: recon?.num_ref ?? intent.provider_reference,
          concept: recon?.concept ?? 'Cobro Merchant OS',
          qrString: intent.qr_payload,
          qrPayload: intent.qr_payload,
          paymentUrl: intent.payment_url,
          expirationSeconds: recon?.expiration_seconds ?? null,
          expiresAt: intent.expires_at,
          isExpired,
          providerTransactionId: lastConfirmedEv?.provider_transaction_id ?? null,
          additionalPaymentCount: additionalCount,
          additionalPaymentTotalCents: recon?.additional_payment_total_cents ?? 0,
          reviewReason: recon?.review_reason ?? null,
        });
      }

      // Authenticated Deterministic Expiration (Auth FIRST to prevent ID enumeration; blocks expiring uncertain PROCESSING!)
      const expMatch = /^\/v1\/payments\/([^/]+)\/expire$/.exec(url.pathname);
      if (method === 'POST' && expMatch) {
        const claims = requireAuth(req);
        const intentId = decodeURIComponent(expMatch[1]!);
        const intent = config.db.get<{
          id: string;
          store_id: string;
          status: 'PENDING' | 'PROCESSING' | 'PARTIALLY_PAID' | 'CONFIRMED' | 'EXPIRED';
        }>(`SELECT id, store_id, status FROM payment_intents WHERE id = ? AND store_id = ?`, [
          intentId,
          claims.storeId,
        ]);
        if (!intent) return reply(404, { error: 'INTENT_NOT_FOUND' });
        if (intent.status === 'PROCESSING') {
          return reply(409, {
            error: 'CANNOT_EXPIRE_UNCERTAIN_PROCESSING_INTENT',
            message: 'Una intención en PROCESSING debe conciliarse con pey antes de expirarse.',
          });
        }
        const nextStatus = assertPaymentTransition(intent.status, 'EXPIRED');
        config.db.run(`UPDATE payment_intents SET status = ?, updated_at = ? WHERE id = ?`, [
          nextStatus,
          new Date().toISOString(),
          intent.id,
        ]);
        return reply(200, { paymentIntentId: intent.id, status: nextStatus });
      }

      // Authenticated Idempotent Outbox Sync Receiver (replicates full domain payload!)
      if (method === 'POST' && url.pathname === '/v1/sync/mutations') {
        const body = parseJsonBody<{
          storeId: string;
          deviceId: string;
          eventType: string;
          idempotencyKey: string;
          payloadJson?: string;
        }>(await readRawBody(req));
        requireAuth(req, body.storeId);
        const syncRes = syncReceiver.receiveMutation(body);
        const status =
          syncRes.status === 'DEVICE_CONFLICT'
            ? 409
            : syncRes.status === 'REJECTED_INVALID'
              ? 422
              : syncRes.status === 'TRANSIENT_ERROR'
                ? 503
                : 200;
        return reply(status, syncRes);
      }

      return reply(404, { error: 'NOT_FOUND' });
    } catch (err) {
      if (err instanceof AuthSecurityError) {
        return reply(err.httpStatus, { error: err.code, message: err.message });
      }
      if (err instanceof DomainInvariantError) {
        const status = err.code === 'DUPLICATE_PRODUCT' ? 409 : 400;
        return reply(status, { error: err.code, message: err.message });
      }
      return reply(500, { error: 'INTERNAL_ERROR' });
    }
  });
}
