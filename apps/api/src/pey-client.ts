import { randomInt } from 'node:crypto';
import type { Cents } from '../../../packages/domain/src/index.ts';

export const PEY_CODI_CONCEPT_MAX_LEN = 40;
export const PEY_CODI_MIN_EXPIRATION_SECONDS = 360;
export const PEY_CODI_DEFAULT_EXPIRATION_SECONDS = 600;
export const PEY_CODI_NUM_REF_REGEX = /^[0-9]{1,7}$/;

export type PeyApiErrorCode =
  | 'PAYMENTS_DISABLED'
  | 'PEY_BAD_REQUEST'
  | 'PEY_AUTH_FAILED'
  | 'PEY_RATE_LIMITED'
  | 'PEY_UPSTREAM_UNAVAILABLE'
  | 'PEY_INVALID_RESPONSE';

export class PeyApiError extends Error {
  readonly httpStatus: number;
  readonly code: PeyApiErrorCode;
  readonly retryable: boolean;
  readonly providerBody?: string;

  constructor(params: {
    httpStatus: number;
    code: PeyApiErrorCode;
    message: string;
    retryable: boolean;
    providerBody?: string;
  }) {
    super(params.message);
    this.name = 'PeyApiError';
    this.httpStatus = params.httpStatus;
    this.code = params.code;
    this.retryable = params.retryable;
    this.providerBody = params.providerBody;
  }
}

/**
 * Exact conversion from integer centavos to MXN pesos number (`docs.pey.mx` expects JSON `number`).
 */
export function centsToPeyMxnNumber(amountCents: Cents): number {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error('amountCents must be a positive integer in centavos');
  }
  return Number((amountCents / 100).toFixed(2));
}

/**
 * Enforces official `docs.pey.mx` 40-character limit on CoDi `concept`.
 */
export function sanitizeCodiConcept(concept: string): string {
  const cleaned = concept.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const base = cleaned || 'Cobro Merchant OS';
  return base.slice(0, PEY_CODI_CONCEPT_MAX_LEN);
}

/**
 * Validates or generates a 1-to-7 digit numeric reference (`^[0-9]{1,7}$`) required by Banxico CoDi / `pey`.
 */
export function normalizeCodiNumRef(numRef?: string): string {
  if (numRef !== undefined && numRef.trim().length > 0) {
    const clean = numRef.trim();
    if (!PEY_CODI_NUM_REF_REGEX.test(clean)) {
      throw new Error('numRef must be 1 to 7 numeric digits (^[0-9]{1,7}$)');
    }
    return clean;
  }
  return String(randomInt(1_000_000, 9_999_999));
}

/**
 * Validates `expiration` in seconds per `docs.pey.mx`: `0` (no expiry) or integer `>= 360`.
 */
export function normalizeCodiExpiration(expirationSeconds?: number): number {
  const value = expirationSeconds ?? PEY_CODI_DEFAULT_EXPIRATION_SECONDS;
  if (!Number.isSafeInteger(value) || (value !== 0 && value < PEY_CODI_MIN_EXPIRATION_SECONDS)) {
    throw new Error(`expiration must be 0 or an integer >= ${PEY_CODI_MIN_EXPIRATION_SECONDS} seconds`);
  }
  return value;
}

export interface PeyCodiQrRequest {
  amountCents: Cents;
  concept: string;
  /** 1-7 digit numeric reference (`numRef` in `docs.pey.mx`) */
  numRef?: string;
  /** Legacy alias kept for compatibility (equals numRef on CoDi QR) */
  reference: string;
  expirationSeconds?: number;
  metadata?: Record<string, string>;
}

export interface PeyCodiQrResponse {
  providerIntentId: string;
  codiQrId?: string;
  qrString?: string;
  qrPayload: string;
  numRef?: string;
  expirationSeconds?: number;
  expiresAt: string;
  rawResponse?: string;
}

export interface PeyPaymentLinkRequest {
  amountCents: Cents;
  concept: string;
  reference: string;
  redirectUrl?: string;
}

export interface PeyPaymentLinkResponse {
  providerIntentId: string;
  paymentUrl: string;
  expiresAt: string;
}

export interface PeyClient {
  createCodiQr(req: PeyCodiQrRequest): Promise<PeyCodiQrResponse>;
  createPaymentLink(req: PeyPaymentLinkRequest): Promise<PeyPaymentLinkResponse>;
}

function classifyPeyHttpError(status: number, endpoint: string, bodyText: string): PeyApiError {
  const safeSnippet = bodyText.slice(0, 240);
  if (status === 400 || status === 422) {
    return new PeyApiError({
      httpStatus: status,
      code: 'PEY_BAD_REQUEST',
      message: `pey ${endpoint} rechazó los parámetros de la solicitud (HTTP ${status}).`,
      retryable: false,
      providerBody: safeSnippet,
    });
  }
  if (status === 401 || status === 403) {
    return new PeyApiError({
      httpStatus: status,
      code: 'PEY_AUTH_FAILED',
      message: `Error de autenticación con pey en ${endpoint} (HTTP ${status}). Verifica PEY_API_KEY en el servidor.`,
      retryable: false,
      providerBody: safeSnippet,
    });
  }
  if (status === 429) {
    return new PeyApiError({
      httpStatus: status,
      code: 'PEY_RATE_LIMITED',
      message: `Límite de peticiones excedido en pey ${endpoint} (HTTP 429). Reintenta con respaldo.`,
      retryable: true,
      providerBody: safeSnippet,
    });
  }
  return new PeyApiError({
    httpStatus: status,
    code: 'PEY_UPSTREAM_UNAVAILABLE',
    message: `Error temporal del proveedor pey en ${endpoint} (HTTP ${status}).`,
    retryable: true,
    providerBody: safeSnippet,
  });
}

/**
 * Production HTTP adapter for official `docs.pey.mx` (`POST /codi/qr` & `POST /payment-link/create`).
 * Fail-closed: refuses to operate without a configured PEY_API_KEY; never simulates money arrival.
 */
export class HttpPeyClient implements PeyClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly livePaymentsEnabled: boolean;

  constructor(config: {
    baseUrl?: string;
    apiKey: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    /** Fail-closed guard: defaults to `false`; must be explicitly `true` before issuing outbound pey HTTP calls. */
    livePaymentsEnabled?: boolean;
  }) {
    if (!config.apiKey.trim()) {
      throw new Error('PEY_API_KEY is required for live pey API requests');
    }
    this.baseUrl = (config.baseUrl ?? 'https://api.pey.mx').replace(/\/$/, '');
    this.apiKey = config.apiKey;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.livePaymentsEnabled = config.livePaymentsEnabled === true;
  }

  private assertLivePaymentsEnabled(): void {
    if (!this.livePaymentsEnabled) {
      throw new PeyApiError({
        httpStatus: 503,
        code: 'PAYMENTS_DISABLED',
        message: 'Los cobros LIVE con pey están deshabilitados (PEY_LIVE_PAYMENTS_ENABLED=false).',
        retryable: false,
      });
    }
  }

  async createCodiQr(req: PeyCodiQrRequest): Promise<PeyCodiQrResponse> {
    this.assertLivePaymentsEnabled();
    const amountMxn = centsToPeyMxnNumber(req.amountCents);
    const concept = sanitizeCodiConcept(req.concept);
    const numRef = normalizeCodiNumRef(
      req.numRef ?? (req.reference && PEY_CODI_NUM_REF_REGEX.test(req.reference) ? req.reference : undefined),
    );
    const expiration = normalizeCodiExpiration(req.expirationSeconds);

    const payload: Record<string, unknown> = {
      amount: amountMxn,
      concept,
      numRef,
      expiration,
    };
    if (req.metadata && Object.keys(req.metadata).length > 0) {
      payload.metadata = req.metadata;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/codi/qr`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const rawText = await res.text();
    if (!res.ok) {
      throw classifyPeyHttpError(res.status, '/codi/qr', rawText);
    }

    let body: {
      id?: string;
      codiQrId?: string;
      qrId?: string;
      qrString?: string;
      qrPayload?: string;
      qr?: string;
      numRef?: string;
      expiration?: number;
      expiresAt?: string;
    };
    try {
      body = JSON.parse(rawText) as typeof body;
    } catch {
      throw new PeyApiError({
        httpStatus: 502,
        code: 'PEY_INVALID_RESPONSE',
        message: 'pey /codi/qr devolvió una respuesta no JSON.',
        retryable: true,
      });
    }

    const codiQrId = body.codiQrId ?? body.qrId ?? body.id;
    const providerIntentId = body.id ?? body.codiQrId ?? body.qrId;
    const qrString = body.qrString ?? body.qrPayload ?? body.qr;
    if (!providerIntentId || !qrString) {
      throw new PeyApiError({
        httpStatus: 502,
        code: 'PEY_INVALID_RESPONSE',
        message: 'pey /codi/qr devolvió una respuesta incompleta (falta id/codiQrId o qrString).',
        retryable: true,
      });
    }

    const effectiveExpiration = typeof body.expiration === 'number' ? body.expiration : expiration;
    const expiresAt =
      body.expiresAt ??
      (effectiveExpiration > 0
        ? new Date(Date.now() + effectiveExpiration * 1000).toISOString()
        : new Date(Date.now() + 365 * 86_400_000).toISOString());

    return {
      providerIntentId,
      codiQrId,
      qrString,
      qrPayload: qrString,
      numRef: body.numRef ?? numRef,
      expirationSeconds: effectiveExpiration,
      expiresAt,
      rawResponse: rawText,
    };
  }

  async createPaymentLink(req: PeyPaymentLinkRequest): Promise<PeyPaymentLinkResponse> {
    this.assertLivePaymentsEnabled();
    const res = await this.fetchImpl(`${this.baseUrl}/payment-link/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: centsToPeyMxnNumber(req.amountCents),
        concept: sanitizeCodiConcept(req.concept),
        reference: req.reference,
        redirectUrl: req.redirectUrl,
      }),
    });
    const rawText = await res.text();
    if (!res.ok) {
      throw classifyPeyHttpError(res.status, '/payment-link/create', rawText);
    }
    const body = JSON.parse(rawText) as {
      paymentLinkId?: string;
      id?: string;
      url?: string;
      paymentUrl?: string;
      expiresAt?: string;
    };
    const providerIntentId = body.paymentLinkId ?? body.id;
    const paymentUrl = body.paymentUrl ?? body.url;
    if (!providerIntentId || !paymentUrl) {
      throw new PeyApiError({
        httpStatus: 502,
        code: 'PEY_INVALID_RESPONSE',
        message: 'pey /payment-link/create devolvió una respuesta incompleta.',
        retryable: true,
      });
    }
    return {
      providerIntentId,
      paymentUrl,
      expiresAt: body.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
    };
  }
}
