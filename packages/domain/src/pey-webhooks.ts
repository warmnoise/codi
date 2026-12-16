import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SqliteExecutor } from './sqlite-executor.ts';
import { assertPositiveCents, parseMxnStringToCents, type Cents } from './money.ts';
import type { PaymentEventStatus, PaymentIntentStatus, WebhookProcessingStatus } from './entities.ts';
import {
  assertPaymentTransition,
  mapDocumentedPeyEventToInternalStatus,
} from './payment-state-machine.ts';
import { makeId } from './ids.ts';

export interface StandardWebhookHeaders {
  'webhook-id'?: string;
  'webhook-timestamp'?: string;
  'webhook-signature'?: string;
}

export interface PeyWebhookVerifyResult {
  valid: boolean;
  reason?: string;
}

/**
 * Standard Webhooks HMAC-SHA256 verification over the EXACT raw request body (Addendum B).
 * Spec: https://www.standardwebhooks.com/ (used by `docs.pey.mx`).
 */
export function signStandardWebhookPayload(
  webhookId: string,
  webhookTimestampSeconds: number,
  rawBody: string,
  whsecSecret: string,
): string {
  const keyBytes = decodeWhsecKey(whsecSecret);
  const signedContent = `${webhookId}.${webhookTimestampSeconds}.${rawBody}`;
  const sig = createHmac('sha256', keyBytes).update(signedContent, 'utf8').digest('base64');
  return `v1,${sig}`;
}

function decodeWhsecKey(whsecSecret: string): Buffer {
  const stripped = whsecSecret.startsWith('whsec_') ? whsecSecret.slice(6) : whsecSecret;
  return Buffer.from(stripped, 'base64');
}

export function verifyStandardWebhookSignature(params: {
  rawBody: string;
  headers: StandardWebhookHeaders;
  secret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): PeyWebhookVerifyResult {
  const webhookId = params.headers['webhook-id'];
  const webhookTimestamp = params.headers['webhook-timestamp'];
  const webhookSignature = params.headers['webhook-signature'];

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return { valid: false, reason: 'Missing required Standard Webhooks headers' };
  }

  const tsNum = Number(webhookTimestamp);
  if (!Number.isSafeInteger(tsNum)) {
    return { valid: false, reason: 'Invalid webhook-timestamp header' };
  }

  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(nowSec - tsNum) > tolerance) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window' };
  }

  const expectedSig = signStandardWebhookPayload(webhookId, tsNum, params.rawBody, params.secret);
  const expectedB64 = expectedSig.slice(3);
  const expectedBuf = Buffer.from(expectedB64, 'base64');

  // Header may contain multiple space-delimited signatures (key rotation)
  const candidates = webhookSignature.trim().split(/\s+/);
  for (const candidate of candidates) {
    const [version, sigB64] = candidate.split(',');
    if (version !== 'v1' || !sigB64) continue;
    const actualBuf = Buffer.from(sigB64, 'base64');
    if (actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'HMAC signature mismatch on raw body' };
}

export interface PeyWebhookPayload {
  type?: string;
  event?: string;
  // Official flat root-level `docs.pey.mx/docs/webhooks/codi/qr/` fields (`codi.qr.payment_received`)
  amount?: number | string;
  apiKeyId?: string;
  codiQrId?: string;
  qrId?: string;
  concept?: string;
  datePaid?: number;
  numRef?: string;
  reference?: string;
  currency?: string;
  status?: string;
  transactionId?: string;
  metadata?: Record<string, unknown>;
  // Nested format used by `payment_link.status_updated` and legacy payloads
  data?: {
    paymentLinkId?: string;
    codiQrId?: string;
    qrId?: string;
    numRef?: string;
    reference?: string;
    status?: string;
    currency?: string;
    transactionId?: string;
    amount?: number | string;
    datePaid?: number;
    concept?: string;
    metadata?: Record<string, unknown>;
    transactions?: Array<{
      transactionId: string;
      paymentMethod?: string;
      amount: number | string;
      datePaid?: number;
    }>;
  };
}

function parsePeyAmountToCents(amount: number | string | undefined): Cents | null {
  if (amount === undefined) return null;
  if (typeof amount === 'string') {
    return parseMxnStringToCents(amount);
  }
  if (typeof amount === 'number' && Number.isFinite(amount)) {
    return parseMxnStringToCents(amount.toFixed(2));
  }
  return null;
}

export interface WebhookProcessResult {
  httpStatus: number;
  processingStatus: WebhookProcessingStatus;
  paymentIntentId: string | null;
  newStatus: PaymentEventStatus | null;
  discrepancyReason: string | null;
  additionalPayment?: boolean;
}

/**
 * Atomic, idempotent `pey` webhook processor:
 * - Verifies Standard Webhooks signature on raw body
 * - Rejects replay timestamps & duplicate webhook-id
 * - Validates amount, currency, intent id & reference
 * - Transitions PaymentIntent via explicit 9-state FSM
 * - Updates PaymentLeg + Sale / Receivable atomically
 * - Writes recoverable cursor row in `payment_status_events` for closed mobile apps
 */
export class PeyWebhookProcessor {
  private readonly db: SqliteExecutor;
  private readonly webhookSecret: string;

  constructor(db: SqliteExecutor, webhookSecret: string) {
    this.db = db;
    this.webhookSecret = webhookSecret;
  }

  processRawWebhook(params: {
    rawBody: string;
    headers: StandardWebhookHeaders;
    nowSeconds?: number;
    nowIso?: string;
  }): WebhookProcessResult {
    const nowIso =
      params.nowIso ??
      (params.nowSeconds !== undefined ? new Date(params.nowSeconds * 1000).toISOString() : new Date().toISOString());
    const webhookId = params.headers['webhook-id'] ?? `missing_${makeId('wh')}`;

    const verification = verifyStandardWebhookSignature({
      rawBody: params.rawBody,
      headers: params.headers,
      secret: this.webhookSecret,
      nowSeconds: params.nowSeconds,
    });

    if (!verification.valid) {
      this.db.run(
        `INSERT OR IGNORE INTO payment_webhook_events (
          id, payment_intent_id, provider, webhook_id, provider_event_type,
          provider_transaction_id, signature_verified, raw_payload, processing_status,
          discrepancy_reason, received_at
        ) VALUES (?, NULL, 'PEY', ?, 'UNKNOWN', NULL, 0, ?, 'REJECTED_SIGNATURE', ?, ?)`,
        [makeId('whe'), `${webhookId}:rejected:${makeId('r')}`, params.rawBody, verification.reason ?? 'Invalid', nowIso],
      );
      return {
        httpStatus: 401,
        processingStatus: 'REJECTED_SIGNATURE',
        paymentIntentId: null,
        newStatus: null,
        discrepancyReason: verification.reason ?? 'Invalid signature',
      };
    }

    return this.db.transaction(() => {
      // Idempotency / Replay protection by unique webhook-id
      const dup = this.db.get<{ payment_intent_id: string | null }>(
        `SELECT payment_intent_id FROM payment_webhook_events WHERE webhook_id = ?`,
        [webhookId],
      );
      if (dup) {
        return {
          httpStatus: 200,
          processingStatus: 'DUPLICATE_IGNORED',
          paymentIntentId: dup.payment_intent_id,
          newStatus: null,
          discrepancyReason: null,
        };
      }

      let parsed: PeyWebhookPayload;
      try {
        parsed = JSON.parse(params.rawBody) as PeyWebhookPayload;
      } catch {
        this.recordEvent(null, webhookId, 'INVALID_JSON', null, params.rawBody, 'DISCREPANCY_FLAGGED', 'Malformed JSON', nowIso);
        return {
          httpStatus: 400,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: null,
          newStatus: null,
          discrepancyReason: 'Malformed JSON',
        };
      }

      const eventType = parsed.type ?? parsed.event ?? 'UNKNOWN';
      const nested = parsed.data ?? {};
      // Unify flat official `docs.pey.mx` root payload + nested `data` payload
      const rawStatus = nested.status ?? parsed.status;
      const rawCurrency = nested.currency ?? parsed.currency;
      const rawMetadata = (nested.metadata ?? parsed.metadata ?? {}) as Record<string, unknown>;
      const rawTxId =
        nested.transactionId ??
        parsed.transactionId ??
        (Array.isArray(nested.transactions) && nested.transactions.length > 0
          ? nested.transactions[nested.transactions.length - 1]!.transactionId
          : undefined);
      const cleanTxId = typeof rawTxId === 'string' && rawTxId.trim().length > 0 ? rawTxId.trim() : null;

      // Secondary idempotency guard: deduplicate by provider transactionId even if webhook-id differs!
      if (cleanTxId) {
        const dupTx = this.db.get<{ payment_intent_id: string | null }>(
          `SELECT payment_intent_id FROM payment_webhook_events
           WHERE provider = 'PEY'
             AND provider_transaction_id = ?
             AND signature_verified = 1
             AND processing_status IN ('PROCESSED', 'DISCREPANCY_FLAGGED')`,
          [cleanTxId],
        );
        if (dupTx) {
          this.recordEvent(
            dupTx.payment_intent_id,
            webhookId,
            eventType,
            cleanTxId,
            params.rawBody,
            'DUPLICATE_IGNORED',
            `Duplicate transactionId ${cleanTxId}`,
            nowIso,
          );
          return {
            httpStatus: 200,
            processingStatus: 'DUPLICATE_IGNORED',
            paymentIntentId: dupTx.payment_intent_id,
            newStatus: null,
            discrepancyReason: null,
          };
        }
      }

      const mapping = mapDocumentedPeyEventToInternalStatus(eventType, rawStatus);

      if (!mapping.mapped) {
        this.recordEvent(null, webhookId, eventType, cleanTxId, params.rawBody, 'UNMAPPED_EVENT', mapping.reason, nowIso);
        return {
          httpStatus: 202,
          processingStatus: 'UNMAPPED_EVENT',
          paymentIntentId: null,
          newStatus: null,
          discrepancyReason: mapping.reason,
        };
      }

      // Match across ALL official pey identifiers: codiQrId, paymentLinkId, qrId, metadata.paymentIntentId, numRef/reference
      const candidateCodiQrIds = [parsed.codiQrId, nested.codiQrId, parsed.qrId, nested.qrId].filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      );
      const candidateProviderIds = [nested.paymentLinkId, ...candidateCodiQrIds].filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      );
      const candidateNumRefRaw = parsed.numRef ?? nested.numRef ?? parsed.reference ?? nested.reference;
      const candidateNumRef =
        typeof candidateNumRefRaw === 'string' && candidateNumRefRaw.trim().length > 0
          ? candidateNumRefRaw.trim()
          : null;
      const metaIntentId =
        typeof rawMetadata.paymentIntentId === 'string' && rawMetadata.paymentIntentId.trim().length > 0
          ? rawMetadata.paymentIntentId.trim()
          : null;
      const metaStoreId =
        typeof rawMetadata.storeId === 'string' && rawMetadata.storeId.trim().length > 0
          ? rawMetadata.storeId.trim()
          : null;
      const metaSaleId =
        typeof rawMetadata.saleId === 'string' && rawMetadata.saleId.trim().length > 0
          ? rawMetadata.saleId.trim()
          : null;

      if (candidateProviderIds.length === 0 && !candidateNumRef && !metaIntentId) {
        this.recordEvent(null, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', 'Missing provider intent reference', nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: null,
          newStatus: null,
          discrepancyReason: 'Missing provider intent reference',
        };
      }

      type IntentRow = {
        id: string;
        store_id: string;
        sale_id: string | null;
        receivable_id: string | null;
        amount_cents: number;
        confirmed_amount_cents: number;
        currency: string;
        status: PaymentIntentStatus;
        provider_intent_id: string | null;
        provider_reference: string | null;
        expires_at: string | null;
      };

      let intent: IntentRow | undefined;

      // Priority 1: Match by provider_intent_id or reconciliation.codi_qr_id (globally unique ULID / Banxico IDC)
      for (const pid of candidateProviderIds) {
        intent = this.db.get<IntentRow>(
          `SELECT * FROM payment_intents WHERE provider = 'PEY' AND provider_intent_id = ? ORDER BY created_at DESC LIMIT 1`,
          [pid],
        );
        if (intent) break;
        const reconMatch = this.db.get<{ payment_intent_id: string }>(
          `SELECT payment_intent_id FROM payment_intent_reconciliation WHERE codi_qr_id = ? ORDER BY created_at DESC LIMIT 1`,
          [pid],
        );
        if (reconMatch) {
          intent = this.db.get<IntentRow>(`SELECT * FROM payment_intents WHERE id = ?`, [reconMatch.payment_intent_id]);
          if (intent) break;
        }
      }

      // Priority 2: Match by explicit metadata.paymentIntentId
      if (!intent && metaIntentId) {
        intent = this.db.get<IntentRow>(`SELECT * FROM payment_intents WHERE id = ? AND provider = 'PEY'`, [metaIntentId]);
      }

      // Priority 3: Fallback match by numRef / provider_reference (recovers lost-response timeout!)
      if (!intent && candidateNumRef) {
        intent = metaStoreId
          ? this.db.get<IntentRow>(
              `SELECT * FROM payment_intents
               WHERE provider = 'PEY' AND store_id = ? AND provider_reference = ?
               ORDER BY created_at DESC LIMIT 1`,
              [metaStoreId, candidateNumRef],
            )
          : this.db.get<IntentRow>(
              `SELECT * FROM payment_intents
               WHERE provider = 'PEY' AND provider_reference = ?
               ORDER BY created_at DESC LIMIT 1`,
              [candidateNumRef],
            );
      }

      if (!intent) {
        const label = [...candidateProviderIds, ...(metaIntentId ? [metaIntentId] : []), ...(candidateNumRef ? [candidateNumRef] : [])].join(',');
        this.recordEvent(null, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', `Unknown paymentIntent for ${label}`, nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: null,
          newStatus: null,
          discrepancyReason: `Unknown paymentIntent for ${label}`,
        };
      }

      // Validate metadata storeId / saleId & reconciliation numRef correspondence when provided
      if (metaStoreId && metaStoreId !== intent.store_id) {
        const reason = `Store mismatch: intent belongs to ${intent.store_id}, webhook metadata has ${metaStoreId}`;
        this.recordEvent(intent.id, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: intent.id,
          newStatus: intent.status,
          discrepancyReason: reason,
        };
      }
      if (metaSaleId && intent.sale_id && metaSaleId !== intent.sale_id) {
        const reason = `Sale mismatch: intent belongs to ${intent.sale_id}, webhook metadata has ${metaSaleId}`;
        this.recordEvent(intent.id, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: intent.id,
          newStatus: intent.status,
          discrepancyReason: reason,
        };
      }
      if (candidateNumRef && intent.provider_reference && /^\d{1,7}$/.test(intent.provider_reference) && candidateNumRef !== intent.provider_reference) {
        const reason = `Numeric reference mismatch: expected ${intent.provider_reference}, got ${candidateNumRef}`;
        this.recordEvent(intent.id, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: intent.id,
          newStatus: intent.status,
          discrepancyReason: reason,
        };
      }

      // Backfill provider_intent_id & codi_qr_id if original creation response was lost on timeout and webhook matched by reference
      if (!intent.provider_intent_id && candidateProviderIds[0]) {
        this.db.run(`UPDATE payment_intents SET provider_intent_id = ? WHERE id = ?`, [
          candidateProviderIds[0],
          intent.id,
        ]);
      }
      if (candidateCodiQrIds[0]) {
        this.db.run(
          `UPDATE payment_intent_reconciliation SET codi_qr_id = COALESCE(codi_qr_id, ?), updated_at = ? WHERE payment_intent_id = ?`,
          [candidateCodiQrIds[0], nowIso, intent.id],
        );
      }

      // Currency check
      const incomingCurrency = (rawCurrency ?? 'MXN').toUpperCase();
      if (incomingCurrency !== intent.currency) {
        const reason = `Currency mismatch: expected ${intent.currency}, got ${incomingCurrency}`;
        this.recordEvent(intent.id, webhookId, eventType, cleanTxId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: intent.id,
          newStatus: intent.status,
          discrepancyReason: reason,
        };
      }

      // Compute verified transaction amount & transactionId
      let txAmountCents = 0;
      const txId = cleanTxId;
      if (Array.isArray(nested.transactions) && nested.transactions.length > 0) {
        for (const t of nested.transactions) {
          const parsedAmt = parsePeyAmountToCents(t.amount);
          if (parsedAmt !== null) txAmountCents += parsedAmt;
        }
      } else {
        const parsedAmt = parsePeyAmountToCents(nested.amount ?? parsed.amount);
        if (parsedAmt !== null) txAmountCents = parsedAmt;
      }

      // MULTIPLE REAL PAYMENTS ON SAME ACTIVE QR (docs.pey.mx):
      // A single active QR can receive >1 payment with distinct transactionIds.
      // NEVER double-count the sale AND NEVER silently discard real money received!
      if (intent.status === 'CONFIRMED' && mapping.targetStatus === 'CONFIRMED') {
        const reason = `ADDITIONAL_PAYMENT_RECEIVED: pago adicional de ${txAmountCents} centavos (tx=${String(txId)}) sobre QR ya confirmado`;
        this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
        this.db.run(
          `INSERT INTO payment_intent_reconciliation (
            payment_intent_id, store_id, codi_qr_id, num_ref, concept,
            additional_payment_count, additional_payment_total_cents, review_reason, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(payment_intent_id) DO UPDATE SET
            additional_payment_count = payment_intent_reconciliation.additional_payment_count + 1,
            additional_payment_total_cents = payment_intent_reconciliation.additional_payment_total_cents + excluded.additional_payment_total_cents,
            review_reason = excluded.review_reason,
            updated_at = excluded.updated_at`,
          [
            intent.id,
            intent.store_id,
            candidateCodiQrIds[0] ?? intent.provider_intent_id,
            candidateNumRef ?? intent.provider_reference,
            parsed.concept ?? nested.concept ?? 'Cobro CoDi',
            Math.max(0, txAmountCents),
            reason,
            nowIso,
            nowIso,
          ],
        );
        this.db.run(
          `INSERT INTO payment_status_events (
            store_id, payment_intent_id, sale_id, receivable_id, new_status,
            confirmed_amount_cents, provider_transaction_id, created_at
          ) VALUES (?, ?, ?, ?, 'ADDITIONAL_PAYMENT_REVIEW', ?, ?, ?)`,
          [intent.store_id, intent.id, intent.sale_id, intent.receivable_id, txAmountCents, txId, nowIso],
        );
        return {
          httpStatus: 200,
          processingStatus: 'DISCREPANCY_FLAGGED',
          paymentIntentId: intent.id,
          newStatus: 'ADDITIONAL_PAYMENT_REVIEW',
          discrepancyReason: reason,
          additionalPayment: true,
        };
      }

      // Validate partial payment amounts & txId
      if (mapping.targetStatus === 'PARTIALLY_PAID') {
        if (!txId || txAmountCents <= 0 || txAmountCents >= intent.amount_cents) {
          const reason = `Invalid PARTIAL payment payload: txId=${String(txId)}, amount=${txAmountCents}, expected<${intent.amount_cents}`;
          this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
          return {
            httpStatus: 200,
            processingStatus: 'DISCREPANCY_FLAGGED',
            paymentIntentId: intent.id,
            newStatus: intent.status,
            discrepancyReason: reason,
          };
        }
      }

      // Validate amount, post-expiration, cancelled-sale & zero-balance guards for CONFIRMED
      if (mapping.targetStatus === 'CONFIRMED') {
        if (!txId) {
          const reason = 'Missing provider transactionId for CONFIRMED event';
          this.recordEvent(intent.id, webhookId, eventType, null, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
          return {
            httpStatus: 200,
            processingStatus: 'DISCREPANCY_FLAGGED',
            paymentIntentId: intent.id,
            newStatus: intent.status,
            discrepancyReason: reason,
          };
        }
        if (intent.expires_at && nowIso > intent.expires_at) {
          const reason = `Post-expiration payment received at ${nowIso} after expires_at ${intent.expires_at}`;
          this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
          return {
            httpStatus: 200,
            processingStatus: 'DISCREPANCY_FLAGGED',
            paymentIntentId: intent.id,
            newStatus: intent.status,
            discrepancyReason: reason,
          };
        }
        if (txAmountCents !== intent.amount_cents) {
          const label = txAmountCents > intent.amount_cents ? 'Overpayment' : 'Underpayment';
          const reason = `${label} mismatch: expected ${intent.amount_cents} cents, received ${txAmountCents} cents`;
          this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
          return {
            httpStatus: 200,
            processingStatus: 'DISCREPANCY_FLAGGED',
            paymentIntentId: intent.id,
            newStatus: intent.status,
            discrepancyReason: reason,
          };
        }
        if (intent.sale_id) {
          const saleCheck = this.db.get<{ status: string }>(`SELECT status FROM sales WHERE id = ?`, [intent.sale_id]);
          if (saleCheck?.status === 'CANCELLED') {
            const reason = `Payment received for CANCELLED sale ${intent.sale_id}`;
            this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
            return {
              httpStatus: 200,
              processingStatus: 'DISCREPANCY_FLAGGED',
              paymentIntentId: intent.id,
              newStatus: intent.status,
              discrepancyReason: reason,
            };
          }
        }
        if (intent.receivable_id) {
          const recCheck = this.db.get<{ balance_cents: number; status: string }>(
            `SELECT balance_cents, status FROM receivables WHERE id = ?`,
            [intent.receivable_id],
          );
          if (!recCheck || recCheck.balance_cents <= 0 || recCheck.status === 'CANCELLED') {
            const reason = `Payment received for already-settled or cancelled receivable ${intent.receivable_id}`;
            this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
            return {
              httpStatus: 200,
              processingStatus: 'DISCREPANCY_FLAGGED',
              paymentIntentId: intent.id,
              newStatus: intent.status,
              discrepancyReason: reason,
            };
          }
        }
      }

      // Validate FSM transition (allow idempotent same-state delivery cleanly)
      let nextStatus = intent.status;
      if (intent.status !== mapping.targetStatus) {
        try {
          nextStatus = assertPaymentTransition(intent.status, mapping.targetStatus);
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Invalid state transition';
          this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'DISCREPANCY_FLAGGED', reason, nowIso);
          return {
            httpStatus: 200,
            processingStatus: 'DISCREPANCY_FLAGGED',
            paymentIntentId: intent.id,
            newStatus: intent.status,
            discrepancyReason: reason,
          };
        }
      }

      // Persist verified webhook event first
      this.recordEvent(intent.id, webhookId, eventType, txId, params.rawBody, 'PROCESSED', null, nowIso);

      const newConfirmedCents =
        nextStatus === 'CONFIRMED'
          ? intent.amount_cents
          : nextStatus === 'PARTIALLY_PAID'
            ? Math.max(intent.confirmed_amount_cents, txAmountCents)
            : intent.confirmed_amount_cents;

      this.db.run(
        `UPDATE payment_intents SET status = ?, confirmed_amount_cents = ?, updated_at = ? WHERE id = ?`,
        [nextStatus, newConfirmedCents, nowIso, intent.id],
      );

      // On CONFIRMED: update PaymentLeg + Sale OR Receivable atomically
      if (nextStatus === 'CONFIRMED' && intent.status !== 'CONFIRMED') {
        if (intent.sale_id) {
          this.db.run(
            `UPDATE payment_legs
             SET status = 'CONFIRMED', provider_evidence_id = ?, sync_state = 'CONFIRMED'
             WHERE payment_intent_id = ? AND status = 'PENDING_PAYMENT_CONFIRMATION'`,
            [txId, intent.id],
          );

          const sale = this.db.get<{ total_cents: number; paid_cents: number }>(
            `SELECT total_cents, paid_cents FROM sales WHERE id = ?`,
            [intent.sale_id],
          );
          if (sale) {
            const updatedPaid = Math.min(sale.total_cents, sale.paid_cents + intent.amount_cents);
            const updatedDue = sale.total_cents - updatedPaid;
            const nextSaleStatus = updatedDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID';
            this.db.run(
              `UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ?, sync_state = 'CONFIRMED' WHERE id = ?`,
              [updatedPaid, updatedDue, nextSaleStatus, intent.sale_id],
            );
          }
        }

        if (intent.receivable_id) {
          const rec = this.db.get<{ id: string; sale_id: string | null; balance_cents: number }>(
            `SELECT id, sale_id, balance_cents FROM receivables WHERE id = ?`,
            [intent.receivable_id],
          );
          if (rec) {
            const applied = Math.min(rec.balance_cents, intent.amount_cents);
            assertPositiveCents(applied, 'receivableAppliedCents');
            const newBal = rec.balance_cents - applied;
            const recStatus = newBal === 0 ? 'PAID' : 'PARTIALLY_PAID';
            this.db.run(`UPDATE receivables SET balance_cents = ?, status = ? WHERE id = ?`, [
              newBal,
              recStatus,
              rec.id,
            ]);
            this.db.run(
              `INSERT OR IGNORE INTO receivable_entries (
                id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
              ) VALUES (?, ?, ?, NULL, 'PAYMENT', ?, ?, ?, ?)`,
              [makeId('re'), rec.id, intent.id, -applied, `webhook:${webhookId}`, txId!, nowIso],
            );
            if (rec.sale_id) {
              const sale = this.db.get<{ total_cents: number; paid_cents: number }>(
                `SELECT total_cents, paid_cents FROM sales WHERE id = ?`,
                [rec.sale_id],
              );
              if (sale) {
                const updatedPaid = Math.min(sale.total_cents, sale.paid_cents + applied);
                const updatedDue = sale.total_cents - updatedPaid;
                this.db.run(
                  `UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ? WHERE id = ?`,
                  [updatedPaid, updatedDue, updatedDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID', rec.sale_id],
                );
              }
            }
          }
        }
      }

      // Append recoverable event so mobile app catches up even if closed during payment
      this.db.run(
        `INSERT INTO payment_status_events (
          store_id, payment_intent_id, sale_id, receivable_id, new_status,
          confirmed_amount_cents, provider_transaction_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          intent.store_id,
          intent.id,
          intent.sale_id,
          intent.receivable_id,
          nextStatus,
          newConfirmedCents,
          txId,
          nowIso,
        ],
      );

      return {
        httpStatus: 200,
        processingStatus: 'PROCESSED',
        paymentIntentId: intent.id,
        newStatus: nextStatus,
        discrepancyReason: null,
      };
    });
  }

  getRecoverableEvents(storeId: string, sinceSeq: number) {
    return this.db.all<{
      seq: number;
      store_id: string;
      payment_intent_id: string;
      sale_id: string | null;
      receivable_id: string | null;
      new_status: PaymentEventStatus;
      confirmed_amount_cents: number;
      provider_transaction_id: string | null;
      created_at: string;
    }>(
      `SELECT * FROM payment_status_events WHERE store_id = ? AND seq > ? ORDER BY seq ASC`,
      [storeId, sinceSeq],
    );
  }

  private recordEvent(
    paymentIntentId: string | null,
    webhookId: string,
    eventType: string,
    txId: string | null,
    rawPayload: string,
    status: WebhookProcessingStatus,
    discrepancyReason: string | null,
    nowIso: string,
  ): void {
    this.db.run(
      `INSERT INTO payment_webhook_events (
        id, payment_intent_id, provider, webhook_id, provider_event_type,
        provider_transaction_id, signature_verified, raw_payload, processing_status,
        discrepancy_reason, received_at
      ) VALUES (?, ?, 'PEY', ?, ?, ?, 1, ?, ?, ?, ?)`,
      [
        makeId('whe'),
        paymentIntentId,
        webhookId,
        eventType,
        txId,
        rawPayload,
        status,
        discrepancyReason,
        nowIso,
      ],
    );
  }
}
