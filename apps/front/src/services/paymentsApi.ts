import { apiRequest } from "./httpClient";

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
