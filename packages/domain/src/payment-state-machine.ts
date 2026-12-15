import type { PaymentIntentStatus } from './entities.ts';

export class InvalidPaymentTransitionError extends Error {
  readonly from: PaymentIntentStatus;
  readonly to: PaymentIntentStatus;
  constructor(from: PaymentIntentStatus, to: PaymentIntentStatus) {
    super(`Invalid payment intent transition: ${from} -> ${to}`);
    this.name = 'InvalidPaymentTransitionError';
    this.from = from;
    this.to = to;
  }
}

/**
 * Explicit validated 9-state payment transition table (Addendum B).
 */
export const ALLOWED_PAYMENT_TRANSITIONS: Readonly<
  Record<PaymentIntentStatus, readonly PaymentIntentStatus[]>
> = {
  DRAFT: ['PENDING', 'CANCELLED'],
  PENDING: ['PROCESSING', 'PARTIALLY_PAID', 'CONFIRMED', 'EXPIRED', 'FAILED', 'CANCELLED'],
  PROCESSING: ['PARTIALLY_PAID', 'CONFIRMED', 'FAILED', 'EXPIRED'],
  PARTIALLY_PAID: ['CONFIRMED', 'EXPIRED', 'CANCELLED', 'REFUNDED'],
  CONFIRMED: ['REFUNDED'],
  EXPIRED: [],
  FAILED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransitionPayment(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
): boolean {
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

export function assertPaymentTransition(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
): PaymentIntentStatus {
  if (!canTransitionPayment(from, to)) {
    throw new InvalidPaymentTransitionError(from, to);
  }
  return to;
}

/**
 * Strict mapping ONLY for officially documented `pey` (`docs.pey.mx`) webhook events & statuses.
 * Never invent undocumented provider equivalences!
 */
export type DocumentedPeyPaymentLinkStatus = 'PROCESSING' | 'PARTIAL' | 'PAID';

export type PeyMappingResult =
  | { mapped: true; targetStatus: PaymentIntentStatus; sourceRule: string }
  | { mapped: false; reason: string };

export function mapDocumentedPeyEventToInternalStatus(
  eventType: string,
  payloadStatus?: string | null,
): PeyMappingResult {
  if (eventType === 'codi.qr.payment_received') {
    return {
      mapped: true,
      targetStatus: 'CONFIRMED',
      sourceRule: 'docs.pey.mx:codi.qr.payment_received',
    };
  }

  if (eventType === 'payment_link.status_updated') {
    if (payloadStatus === 'PROCESSING') {
      return {
        mapped: true,
        targetStatus: 'PROCESSING',
        sourceRule: 'docs.pey.mx:payment_link.status_updated:PROCESSING',
      };
    }
    if (payloadStatus === 'PARTIAL') {
      return {
        mapped: true,
        targetStatus: 'PARTIALLY_PAID',
        sourceRule: 'docs.pey.mx:payment_link.status_updated:PARTIAL',
      };
    }
    if (payloadStatus === 'PAID') {
      return {
        mapped: true,
        targetStatus: 'CONFIRMED',
        sourceRule: 'docs.pey.mx:payment_link.status_updated:PAID',
      };
    }
    return {
      mapped: false,
      reason: `Undocumented pey payment_link status: ${String(payloadStatus)}`,
    };
  }

  return {
    mapped: false,
    reason: `Undocumented pey event type: ${eventType}`,
  };
}
