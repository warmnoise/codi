import { ApiError, apiRequest } from "./httpClient";

const PEY_BASE_URL = (import.meta.env.VITE_PEY_BASE_URL ?? "https://api.pey.mx")
  .trim()
  .replace(/\/$/, "");
const PEY_API_KEY = (import.meta.env.VITE_PEY_API_KEY ?? "").trim();

export const IS_DIRECT_PEY_QR_ENABLED =
  import.meta.env.VITE_PEY_DIRECT_QR === "true" && Boolean(PEY_API_KEY);

export type PaymentIntentStatus =
  | "DRAFT"
  | "PENDING"
  | "PROCESSING"
  | "PARTIALLY_PAID"
  | "CONFIRMED"
  | "EXPIRED"
  | "FAILED";

export type PaymentDisplayStatus =
  | "PENDING"
  | "PAID"
  | "EXPIRED"
  | "ERROR"
  | "ADDITIONAL_PAYMENT_REVIEW";

export interface CreateCodiQrPayload {
  storeId: string;
  amountCents: number;
  concept: string;
  idempotencyKey: string;
  numRef?: string;
  expirationSeconds?: number;
  saleId?: string | null;
  receivableId?: string | null;
}

export interface CodiQrIntentResponse {
  paymentIntentId: string;
  status: PaymentIntentStatus;
  providerIntentId: string | null;
  codiQrId: string | null;
  numRef: string | null;
  concept: string;
  qrString: string | null;
  qrPayload: string | null;
  expirationSeconds: number | null;
  expiresAt: string | null;
  idempotentReplay?: boolean;
}

export interface CreatePaymentLinkPayload {
  storeId: string;
  amountCents: number;
  concept: string;
  idempotencyKey: string;
  saleId?: string | null;
  receivableId?: string | null;
}

export interface PaymentLinkIntentResponse {
  paymentIntentId: string;
  status: PaymentIntentStatus;
  providerIntentId: string | null;
  paymentUrl: string | null;
  expiresAt: string | null;
}

export interface PaymentIntentLookupResponse {
  paymentIntentId: string;
  storeId: string;
  saleId: string | null;
  receivableId: string | null;
  method: string;
  amountCents: number;
  confirmedAmountCents: number;
  status: PaymentIntentStatus;
  displayStatus: PaymentDisplayStatus;
  providerIntentId: string | null;
  codiQrId: string | null;
  numRef: string | null;
  concept: string;
  qrString: string | null;
  qrPayload: string | null;
  paymentUrl: string | null;
  expirationSeconds: number | null;
  expiresAt: string | null;
  isExpired: boolean;
  providerTransactionId: string | null;
  additionalPaymentCount: number;
  additionalPaymentTotalCents: number;
  reviewReason: string | null;
}

export function createCodiQrPayment(
  token: string,
  payload: CreateCodiQrPayload,
  signal?: AbortSignal,
) {
  return apiRequest<CodiQrIntentResponse>("/v1/payments/codi-qr", {
    method: "POST",
    token,
    body: payload,
    signal,
  });
}

export function createPaymentLink(
  token: string,
  payload: CreatePaymentLinkPayload,
) {
  return apiRequest<PaymentLinkIntentResponse>("/v1/payments/payment-link", {
    method: "POST",
    token,
    body: payload,
  });
}

export function getPaymentIntentStatus(
  token: string,
  paymentIntentId: string,
  signal?: AbortSignal,
) {
  return apiRequest<PaymentIntentLookupResponse>(
    `/v1/payments/${encodeURIComponent(paymentIntentId)}`,
    {
      token,
      signal,
    },
  );
}

export function expirePaymentIntent(token: string, paymentIntentId: string) {
  return apiRequest<{ paymentIntentId: string; status: PaymentIntentStatus }>(
    `/v1/payments/${encodeURIComponent(paymentIntentId)}/expire`,
    {
      method: "POST",
      token,
    },
  );
}

function sanitizeDirectConcept(concept: string): string {
  const cleaned = concept.replace(/[^\p{L}\p{N}\s.,-]/gu, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Cobro CoDi").slice(0, 40);
}

function randomSevenDigitRef(): string {
  return String(Math.floor(1_000_000 + Math.random() * 9_000_000));
}

export async function createDirectPeyCodiQr(
  payload: { amountCents: number; concept: string; expirationSeconds?: number },
  signal?: AbortSignal,
): Promise<CodiQrIntentResponse> {
  if (!PEY_API_KEY) {
    throw new ApiError({
      status: 503,
      code: "PEY_NOT_CONFIGURED",
      message: "Falta VITE_PEY_API_KEY para generar el QR CoDi.",
    });
  }

  const numRef = randomSevenDigitRef();
  const expiration = payload.expirationSeconds ?? 600;
  const concept = sanitizeDirectConcept(payload.concept);
  const amount = Math.round(payload.amountCents) / 100;

  let response: Response;
  try {
    response = await fetch(`${PEY_BASE_URL}/codi/qr`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${PEY_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ amount, concept, numRef, expiration }),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "No se pudo conectar con api.pey.mx.",
    });
  }

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    throw new ApiError({
      status: response.status,
      code: "PEY_INVALID_RESPONSE",
      message: "Respuesta inválida de api.pey.mx.",
    });
  }

  if (!response.ok) {
    const errMsg =
      typeof parsed.message === "string"
        ? parsed.message
        : `Error de pey.mx (HTTP ${response.status})`;
    throw new ApiError({
      status: response.status,
      code: typeof parsed.code === "string" ? parsed.code : "PEY_ERROR",
      message: errMsg,
    });
  }

  const codiQrId =
    (typeof parsed.codiQrId === "string" && parsed.codiQrId) ||
    (typeof parsed.qrId === "string" && parsed.qrId) ||
    (typeof parsed.id === "string" && parsed.id) ||
    null;
  const providerIntentId =
    (typeof parsed.id === "string" && parsed.id) || codiQrId || `pey_${numRef}`;
  const qrString =
    (typeof parsed.qrString === "string" && parsed.qrString) ||
    (typeof parsed.qrPayload === "string" && parsed.qrPayload) ||
    (typeof parsed.qr === "string" && parsed.qr) ||
    null;

  return {
    paymentIntentId: providerIntentId,
    status: "PENDING",
    providerIntentId,
    codiQrId,
    numRef: typeof parsed.numRef === "string" ? parsed.numRef : numRef,
    concept,
    qrString,
    qrPayload: qrString,
    expirationSeconds:
      typeof parsed.expiration === "number" ? parsed.expiration : expiration,
    expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : null,
  };
}
