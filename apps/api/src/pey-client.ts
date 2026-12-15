import type { Cents } from '../../../packages/domain/src/index.ts';

export interface PeyCodiQrRequest {
  amountCents: Cents;
  concept: string;
  reference: string;
  expirationSeconds?: number;
}

export interface PeyCodiQrResponse {
  providerIntentId: string;
  qrPayload: string;
  expiresAt: string;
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

/**
 * Production HTTP adapter for `docs.pey.mx` (`POST /codi/qr` & `POST /payment-link/create`).
 * Fail-closed: refuses to operate without a configured PEY_API_KEY; never simulates money arrival.
 */
export class HttpPeyClient implements PeyClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: { baseUrl?: string; apiKey: string }) {
    if (!config.apiKey.trim()) {
      throw new Error('PEY_API_KEY is required for live pey API requests');
    }
    this.baseUrl = (config.baseUrl ?? 'https://api.pey.mx').replace(/\/$/, '');
    this.apiKey = config.apiKey;
  }

  private formatAmountMxn(amountCents: Cents): string {
    return (amountCents / 100).toFixed(2);
  }

  async createCodiQr(req: PeyCodiQrRequest): Promise<PeyCodiQrResponse> {
    const res = await fetch(`${this.baseUrl}/codi/qr`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: this.formatAmountMxn(req.amountCents),
        concept: req.concept,
        reference: req.reference,
        expirationSeconds: req.expirationSeconds ?? 900,
      }),
    });
    if (!res.ok) {
      throw new Error(`pey /codi/qr failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      qrId?: string;
      id?: string;
      qrPayload?: string;
      qr?: string;
      expiresAt?: string;
    };
    const providerIntentId = body.qrId ?? body.id;
    const qrPayload = body.qrPayload ?? body.qr;
    if (!providerIntentId || !qrPayload) {
      throw new Error('pey /codi/qr returned incomplete response');
    }
    return {
      providerIntentId,
      qrPayload,
      expiresAt: body.expiresAt ?? new Date(Date.now() + (req.expirationSeconds ?? 900) * 1000).toISOString(),
    };
  }

  async createPaymentLink(req: PeyPaymentLinkRequest): Promise<PeyPaymentLinkResponse> {
    const res = await fetch(`${this.baseUrl}/payment-link/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: this.formatAmountMxn(req.amountCents),
        concept: req.concept,
        reference: req.reference,
        redirectUrl: req.redirectUrl,
      }),
    });
    if (!res.ok) {
      throw new Error(`pey /payment-link/create failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as {
      paymentLinkId?: string;
      id?: string;
      url?: string;
      paymentUrl?: string;
      expiresAt?: string;
    };
    const providerIntentId = body.paymentLinkId ?? body.id;
    const paymentUrl = body.paymentUrl ?? body.url;
    if (!providerIntentId || !paymentUrl) {
      throw new Error('pey /payment-link/create returned incomplete response');
    }
    return {
      providerIntentId,
      paymentUrl,
      expiresAt: body.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
    };
  }
}
