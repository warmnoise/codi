import type { Cents, QtyMilli } from './money.ts';

export type CurrencyCode = 'MXN';

/**
 * Strictly separated offline sync and payment confirmation states (Addendum C).
 */
export type SyncState =
  | 'LOCAL_ONLY'
  | 'PENDING_SYNC'
  | 'SYNCED'
  | 'PENDING_PAYMENT_CONFIRMATION'
  | 'CONFIRMED';

/**
 * Explicit 9-state payment machine (Addendum B).
 */
export type PaymentIntentStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'PROCESSING'
  | 'CONFIRMED'
  | 'PARTIALLY_PAID'
  | 'EXPIRED'
  | 'FAILED'
  | 'CANCELLED'
  | 'REFUNDED';

export type PaymentProvider = 'PEY' | 'LOCAL';

export type PaymentMethod =
  | 'CASH'
  | 'CODI_QR'
  | 'PAYMENT_LINK'
  | 'FIADO'
  | 'CARD_EXTERNAL';

export type PaymentLegStatus =
  | 'PENDING_PAYMENT_CONFIRMATION'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'REFUNDED';

export type SaleKind = 'SALE' | 'RETURN';

export type SaleStatus =
  | 'OPEN'
  | 'PARTIALLY_PAID'
  | 'FULLY_PAID'
  | 'CANCELLED';

export type ReceivableStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
export type ReceivableEntryType = 'CHARGE' | 'PAYMENT' | 'COMPENSATING_REVERSAL';

export type CashSessionStatus = 'OPEN' | 'CLOSED';
export type CashMovementType =
  | 'OPENING_FLOAT'
  | 'CASH_ENTRY'
  | 'CASH_SALE'
  | 'FIADO_CASH_COLLECTION'
  | 'EXPENSE'
  | 'CASH_WITHDRAWAL'
  | 'REFUND_CASH'
  | 'CANCELLATION_REVERSAL'
  | 'CASH_DIFFERENCE_ADJUSTMENT';

export type StockMovementType =
  | 'SALE'
  | 'RETURN'
  | 'CANCELLATION_REVERSAL'
  | 'SHRINKAGE_MERMA'
  | 'MANUAL_ADJUSTMENT'
  | 'GOODS_RECEIPT';

export type PurchaseStatus = 'PENDING' | 'RECEIVED' | 'CANCELLED';

export type WebhookProcessingStatus =
  | 'PROCESSED'
  | 'DUPLICATE_IGNORED'
  | 'DISCREPANCY_FLAGGED'
  | 'REJECTED_SIGNATURE'
  | 'UNMAPPED_EVENT';

export type PaymentEventStatus = PaymentIntentStatus | 'ADDITIONAL_PAYMENT_REVIEW';

// === 18 REQUIRED DOMAIN ENTITIES (Addendum A) ===

export interface Owner {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  pinHash: string;
  createdAt: string;
}

export interface Store {
  id: string;
  ownerId: string;
  name: string;
  currency: CurrencyCode;
  primaryDeviceId: string;
  rfc: string | null;
  payoutClabe: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  storeId: string;
  fullName: string;
  role: 'OWNER' | 'CASHIER';
  active: boolean;
  createdAt: string;
}

export interface Product {
  id: string;
  storeId: string;
  sku: string | null;
  barcode: string | null;
  name: string;
  unit: 'UNIT' | 'KG' | 'LITER';
  priceCents: Cents | null;
  costCents: Cents | null;
  stockQtyMilli: QtyMilli;
  minStockMilli: QtyMilli;
  isUnknownManual: boolean;
  active: boolean;
  createdAt: string;
}

export interface Sale {
  id: string;
  storeId: string;
  cashSessionId: string;
  employeeId: string;
  customerId: string | null;
  originalSaleId: string | null;
  kind: SaleKind;
  status: SaleStatus;
  syncState: SyncState;
  subtotalCents: Cents;
  discountCents: Cents;
  totalCents: Cents;
  paidCents: Cents;
  changeCents: Cents;
  overpaymentCents: Cents;
  amountDueCents: Cents;
  voidedByOwnerId: string | null;
  createdAt: string;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string | null;
  productNameSnapshot: string;
  barcodeSnapshot: string | null;
  qtyMilli: QtyMilli;
  unitPriceCents: Cents;
  unitCostCentsSnapshot: Cents | null;
  lineTotalCents: Cents;
}

export interface PaymentIntent {
  id: string;
  storeId: string;
  saleId: string | null;
  receivableId: string | null;
  provider: PaymentProvider;
  method: PaymentMethod;
  amountCents: Cents;
  confirmedAmountCents: Cents;
  currency: CurrencyCode;
  status: PaymentIntentStatus;
  providerIntentId: string | null;
  providerReference: string | null;
  qrPayload: string | null;
  paymentUrl: string | null;
  expiresAt: string | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentLeg {
  id: string;
  saleId: string;
  paymentIntentId: string | null;
  cashSessionId: string | null;
  method: PaymentMethod;
  tenderedCents: Cents;
  appliedCents: Cents;
  changeCents: Cents;
  overpaymentCents: Cents;
  status: PaymentLegStatus;
  providerEvidenceId: string | null;
  syncState: SyncState;
  idempotencyKey: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  storeId: string;
  fullName: string;
  phone: string;
  creditLimitCents: Cents;
  active: boolean;
  createdAt: string;
}

export interface Receivable {
  id: string;
  storeId: string;
  customerId: string;
  saleId: string | null;
  principalCents: Cents;
  balanceCents: Cents;
  status: ReceivableStatus;
  dueDate: string | null;
  createdAt: string;
}

export interface ReceivableEntry {
  id: string;
  receivableId: string;
  paymentIntentId: string | null;
  paymentLegId: string | null;
  type: ReceivableEntryType;
  amountCents: Cents;
  idempotencyKey: string;
  referenceId: string;
  createdAt: string;
}

export interface CashSession {
  id: string;
  storeId: string;
  openedByEmployeeId: string;
  closedByEmployeeId: string | null;
  status: CashSessionStatus;
  openingFloatCents: Cents;
  expectedCashCents: Cents;
  countedCashCents: Cents | null;
  differenceCents: Cents | null;
  openedAt: string;
  closedAt: string | null;
}

export interface CashMovement {
  id: string;
  cashSessionId: string;
  storeId: string;
  employeeId: string;
  type: CashMovementType;
  amountCents: Cents;
  reason: string;
  referenceId: string;
  idempotencyKey: string;
  syncState: SyncState;
  createdAt: string;
}

export interface StockMovement {
  id: string;
  storeId: string;
  productId: string;
  employeeId: string;
  type: StockMovementType;
  qtyDeltaMilli: QtyMilli;
  unitCostCentsSnapshot: Cents | null;
  reason: string;
  referenceId: string;
  idempotencyKey: string;
  syncState: SyncState;
  createdAt: string;
}

export interface Supplier {
  id: string;
  storeId: string;
  name: string;
  phone: string | null;
  notes: string | null;
  createdAt: string;
}

export interface Purchase {
  id: string;
  storeId: string;
  supplierId: string;
  status: PurchaseStatus;
  totalCents: Cents;
  paidCents: Cents;
  receivedAt: string | null;
  createdAt: string;
}

export interface PurchaseItem {
  id: string;
  purchaseId: string;
  productId: string;
  qtyMilli: QtyMilli;
  unitCostCents: Cents;
  lineTotalCents: Cents;
}

export interface PaymentWebhookEvent {
  id: string;
  paymentIntentId: string | null;
  provider: 'PEY';
  webhookId: string;
  providerEventType: string;
  providerTransactionId: string | null;
  signatureVerified: boolean;
  rawPayload: string;
  processingStatus: WebhookProcessingStatus;
  discrepancyReason: string | null;
  receivedAt: string;
}

export interface OutboxEvent {
  id: string;
  storeId: string;
  deviceId: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  idempotencyKey: string;
  payloadJson: string;
  syncState: 'PENDING_SYNC' | 'SYNCED' | 'FAILED_CONFLICT';
  attempts: number;
  lastError: string | null;
  createdAt: string;
  syncedAt: string | null;
}

export interface FinancialSummary {
  grossSalesCents: Cents;
  returnsCents: Cents;
  netSalesCents: Cents;
  collectionsCents: Cents;
  cashCollectionsCents: Cents;
  digitalCollectionsCents: Cents;
  openReceivablesCents: Cents;
  operatingExpensesCents: Cents;
  cashWithdrawalsCents: Cents;
  cogsCents: Cents;
  unknownCostRevenueCents: Cents;
  shrinkageCostCents: Cents;
  estimatedGrossProfitCents: Cents;
  estimatedNetOperatingProfitCents: Cents;
  expectedCashInDrawerCents: Cents;
}
