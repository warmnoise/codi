import type { SqliteExecutor } from './sqlite-types.ts';
import {
  assertIntCents,
  assertNonNegativeCents,
  assertPositiveCents,
  assertPositiveQtyMilli,
  computeLineCents,
  type Cents,
  type QtyMilli,
} from './money.ts';
import type {
  CashSession,
  FinancialSummary,
  PaymentMethod,
  Sale,
  SyncState,
} from './entities.ts';
import { portableCryptoProvider, type CryptoProvider } from './crypto-provider.ts';

export class DomainInvariantError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainInvariantError';
    this.code = code;
  }
}

export interface CreateSaleItemInput {
  productId?: string | null;
  productName?: string;
  barcode?: string | null;
  qtyMilli: QtyMilli;
  unitPriceCents: Cents;
  /** Only allowed for unknown manual items when user explicitly enters cost or leaves null */
  manualUnitCostCents?: Cents | null;
}

export interface CreateSalePaymentLegInput {
  method: PaymentMethod;
  tenderedCents: Cents;
  /** Optional explicit overpayment acceptance flag (Invariant #1) */
  allowExplicitOverpayment?: boolean;
  paymentIntentId?: string | null;
  providerEvidenceId?: string | null;
  idempotencyKey?: string;
}

export interface CreateSaleInput {
  storeId: string;
  cashSessionId: string;
  employeeId: string;
  deviceId: string;
  customerId?: string | null;
  items: CreateSaleItemInput[];
  discountCents?: Cents;
  ownerPinForHighDiscount?: string;
  payments: CreateSalePaymentLegInput[];
  idempotencyKey: string;
  nowIso?: string;
}

export interface ReturnSaleInput {
  storeId: string;
  cashSessionId: string;
  employeeId: string;
  deviceId: string;
  originalSaleId: string;
  items: Array<{ saleItemId: string; returnQtyMilli: QtyMilli }>;
  refundMethod: 'CASH' | 'FIADO_CREDIT';
  reason: string;
  idempotencyKey: string;
  nowIso?: string;
}

export interface CancelSaleInput {
  storeId: string;
  saleId: string;
  cashSessionId: string;
  employeeId: string;
  deviceId: string;
  ownerPin: string;
  reason: string;
  idempotencyKey: string;
  nowIso?: string;
}

export class StoreEngine {
  private readonly db: SqliteExecutor;
  private readonly crypto: CryptoProvider;

  constructor(db: SqliteExecutor, crypto: CryptoProvider = portableCryptoProvider) {
    this.db = db;
    this.crypto = crypto;
  }

  private makeId(prefix: string): string {
    return this.crypto.makeId(prefix);
  }

  private enqueueOutbox(params: {
    storeId: string;
    deviceId: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    nowIso: string;
  }): void {
    this.db.run(
      `INSERT OR IGNORE INTO outbox_events (
        id, store_id, device_id, aggregate_type, aggregate_id, event_type,
        idempotency_key, payload_json, sync_state, attempts, last_error, created_at, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', 0, NULL, ?, NULL)`,
      [
        this.makeId('out'),
        params.storeId,
        params.deviceId,
        params.aggregateType,
        params.aggregateId,
        params.eventType,
        params.idempotencyKey,
        JSON.stringify(params.payload),
        params.nowIso,
      ],
    );
  }

  private assertOwnerPinValid(storeId: string, ownerPin: string): string {
    const row = this.db.get<{ owner_id: string; pin_hash: string }>(
      `SELECT s.owner_id, o.pin_hash FROM stores s JOIN owners o ON o.id = s.owner_id WHERE s.id = ?`,
      [storeId],
    );
    if (!row) {
      throw new DomainInvariantError('STORE_NOT_FOUND', `Store not found: ${storeId}`);
    }
    if (!this.crypto.verifyPin(ownerPin, row.pin_hash)) {
      throw new DomainInvariantError('INVALID_OWNER_PIN', 'Valid Owner PIN is required for this operation');
    }
    return row.owner_id;
  }

  openCashSession(input: {
    storeId: string;
    employeeId: string;
    deviceId: string;
    openingFloatCents: Cents;
    idempotencyKey: string;
    nowIso?: string;
  }): CashSession {
    assertNonNegativeCents(input.openingFloatCents, 'openingFloatCents');
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      const existingOpen = this.db.get<{ id: string }>(
        `SELECT id FROM cash_sessions WHERE store_id = ? AND status = 'OPEN'`,
        [input.storeId],
      );
      if (existingOpen) {
        throw new DomainInvariantError(
          'CASH_SESSION_ALREADY_OPEN',
          `Store ${input.storeId} already has open cash session ${existingOpen.id}`,
        );
      }

      const id = this.makeId('cs');
      this.db.run(
        `INSERT INTO cash_sessions (
          id, store_id, opened_by_employee_id, status, opening_float_cents, expected_cash_cents, opened_at
        ) VALUES (?, ?, ?, 'OPEN', ?, ?, ?)`,
        [id, input.storeId, input.employeeId, input.openingFloatCents, input.openingFloatCents, nowIso],
      );

      const openingMovementId = this.makeId('cm');
      const openingMovementKey = `${input.idempotencyKey}:open`;
      this.db.run(
        `INSERT INTO cash_movements (
          id, cash_session_id, store_id, employee_id, type, amount_cents, reason, reference_id, idempotency_key, sync_state, created_at
        ) VALUES (?, ?, ?, ?, 'OPENING_FLOAT', ?, 'Apertura de caja', ?, ?, 'PENDING_SYNC', ?)`,
        [
          openingMovementId,
          id,
          input.storeId,
          input.employeeId,
          input.openingFloatCents,
          id,
          openingMovementKey,
          nowIso,
        ],
      );

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'CashSession',
        aggregateId: id,
        eventType: 'CASH_SESSION_OPENED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          cashSession: {
            id,
            storeId: input.storeId,
            openedByEmployeeId: input.employeeId,
            openingFloatCents: input.openingFloatCents,
            openedAt: nowIso,
          },
          openingMovementId: openingMovementKey,
          openingMovementRowId: openingMovementId,
        },
        nowIso,
      });

      return {
        id,
        storeId: input.storeId,
        openedByEmployeeId: input.employeeId,
        closedByEmployeeId: null,
        status: 'OPEN',
        openingFloatCents: input.openingFloatCents,
        expectedCashCents: input.openingFloatCents,
        countedCashCents: null,
        differenceCents: null,
        openedAt: nowIso,
        closedAt: null,
      };
    });
  }

  /**
   * Registers an unknown manual product without inventing its identity, cost, or price (Addendum D).
   */
  registerManualProduct(input: {
    storeId: string;
    name: string;
    sku?: string | null;
    barcode?: string | null;
    unit?: 'UNIT' | 'KG' | 'LITER';
    priceCents?: Cents | null;
    costCents?: Cents | null;
    deviceId?: string;
    idempotencyKey?: string;
    nowIso?: string;
  }): { id: string; isUnknownManual: boolean } {
    const cleanName = input.name.trim();
    if (!cleanName) {
      throw new DomainInvariantError('PRODUCT_NAME_REQUIRED', 'Product name cannot be empty');
    }
    const cleanBarcode = input.barcode?.trim() || null;
    const cleanSku = input.sku?.trim() || null;
    const unit = input.unit ?? 'UNIT';
    if (input.priceCents !== undefined && input.priceCents !== null) {
      assertNonNegativeCents(input.priceCents, 'priceCents');
    }
    if (input.costCents !== undefined && input.costCents !== null) {
      assertNonNegativeCents(input.costCents, 'costCents');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();
    const id = this.makeId('prd');
    const isUnknown = input.costCents == null || input.priceCents == null;

    try {
      this.db.run(
        `INSERT INTO products (
          id, store_id, sku, barcode, name, unit, price_cents, cost_cents,
          stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, ?)`,
        [
          id,
          input.storeId,
          cleanSku,
          cleanBarcode,
          cleanName,
          unit,
          input.priceCents ?? null,
          input.costCents ?? null,
          isUnknown ? 1 : 0,
          nowIso,
        ],
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/UNIQUE constraint failed/i.test(msg)) {
        throw new DomainInvariantError(
          'DUPLICATE_PRODUCT',
          `Producto duplicado en tienda ${input.storeId} (código de barras, SKU o nombre/unidad ya registrado)`,
        );
      }
      throw err;
    }

    if (input.deviceId && input.idempotencyKey) {
      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Product',
        aggregateId: id,
        eventType: 'PRODUCT_REGISTERED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          product: {
            id,
            storeId: input.storeId,
            sku: cleanSku,
            barcode: cleanBarcode,
            name: cleanName,
            unit,
            priceCents: input.priceCents ?? null,
            costCents: input.costCents ?? null,
            isUnknownManual: isUnknown ? 1 : 0,
            createdAt: nowIso,
          },
        },
        nowIso,
      });
    }

    return { id, isUnknownManual: isUnknown };
  }

  /**
   * Edits an existing product locally (offline-first) while enforcing store-scoped UNIQUE constraints
   * and emitting a `PRODUCT_UPDATED` outbox event for optional deferred sync.
   */
  updateProduct(input: {
    storeId: string;
    productId: string;
    name: string;
    sku?: string | null;
    barcode?: string | null;
    priceCents?: Cents | null;
    costCents?: Cents | null;
    deviceId?: string;
    idempotencyKey?: string;
    nowIso?: string;
  }): void {
    const cleanName = input.name.trim();
    if (!cleanName) {
      throw new DomainInvariantError('PRODUCT_NAME_REQUIRED', 'Product name cannot be empty');
    }
    const cleanBarcode = input.barcode?.trim() || null;
    const cleanSku = input.sku?.trim() || null;
    if (input.priceCents !== undefined && input.priceCents !== null) {
      assertNonNegativeCents(input.priceCents, 'priceCents');
    }
    if (input.costCents !== undefined && input.costCents !== null) {
      assertNonNegativeCents(input.costCents, 'costCents');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();
    const isUnknown = input.costCents == null || input.priceCents == null;

    this.db.transaction(() => {
      const existing = this.db.get<{ id: string }>(
        `SELECT id FROM products WHERE id = ? AND store_id = ?`,
        [input.productId, input.storeId],
      );
      if (!existing) {
        throw new DomainInvariantError('PRODUCT_NOT_FOUND', `Product not found: ${input.productId}`);
      }
      try {
        this.db.run(
          `UPDATE products
           SET name = ?, sku = ?, barcode = ?, price_cents = ?, cost_cents = ?, is_unknown_manual = ?
           WHERE id = ? AND store_id = ?`,
          [
            cleanName,
            cleanSku,
            cleanBarcode,
            input.priceCents ?? null,
            input.costCents ?? null,
            isUnknown ? 1 : 0,
            input.productId,
            input.storeId,
          ],
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/UNIQUE constraint failed/i.test(msg)) {
          throw new DomainInvariantError(
            'DUPLICATE_PRODUCT',
            `Conflicto de código de barras, SKU o nombre duplicado en tienda ${input.storeId}`,
          );
        }
        throw err;
      }

      if (input.deviceId && input.idempotencyKey) {
        this.enqueueOutbox({
          storeId: input.storeId,
          deviceId: input.deviceId,
          aggregateType: 'Product',
          aggregateId: input.productId,
          eventType: 'PRODUCT_UPDATED',
          idempotencyKey: input.idempotencyKey,
          payload: {
            product: {
              id: input.productId,
              sku: cleanSku,
              barcode: cleanBarcode,
              name: cleanName,
              priceCents: input.priceCents ?? null,
              costCents: input.costCents ?? null,
              isUnknownManual: isUnknown ? 1 : 0,
            },
          },
          nowIso,
        });
      }
    });
  }

  /**
   * Atomic POS Sale creation supporting Cash, Split Payments, Fiado, and Pending Electronic Legs.
   * Enforces Invariants #1, #2, #3, #4, #5, #7, #8.
   */
  createSale(input: CreateSaleInput): Sale {
    if (input.items.length === 0) {
      throw new DomainInvariantError('EMPTY_SALE', 'Sale must contain at least one item');
    }
    const discountCents = assertNonNegativeCents(input.discountCents ?? 0, 'discountCents');
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      const session = this.db.get<{ id: string; status: string }>(
        `SELECT id, status FROM cash_sessions WHERE id = ? AND store_id = ?`,
        [input.cashSessionId, input.storeId],
      );
      if (!session || session.status !== 'OPEN') {
        throw new DomainInvariantError('CASH_SESSION_NOT_OPEN', 'An open cash session is required');
      }

      // Compute subtotal and snapshot historical unit costs (Invariant #7)
      let subtotalCents = 0;
      const resolvedItems: Array<{
        id: string;
        productId: string | null;
        name: string;
        barcode: string | null;
        qtyMilli: QtyMilli;
        unitPriceCents: Cents;
        unitCostCentsSnapshot: Cents | null;
        lineTotalCents: Cents;
      }> = [];

      for (const item of input.items) {
        assertPositiveQtyMilli(item.qtyMilli, 'item.qtyMilli');
        assertNonNegativeCents(item.unitPriceCents, 'item.unitPriceCents');

        let productName = item.productName?.trim() ?? '';
        let barcode = item.barcode ?? null;
        let costSnapshot: Cents | null = null;

        if (item.productId) {
          const prod = this.db.get<{
            id: string;
            name: string;
            barcode: string | null;
            cost_cents: number | null;
          }>(`SELECT id, name, barcode, cost_cents FROM products WHERE id = ? AND store_id = ?`, [
            item.productId,
            input.storeId,
          ]);
          if (!prod) {
            throw new DomainInvariantError('PRODUCT_NOT_FOUND', `Product not found: ${item.productId}`);
          }
          productName = productName || prod.name;
          barcode = barcode ?? prod.barcode;
          costSnapshot = prod.cost_cents; // Preserved as null if unknown — NEVER invented!
        } else {
          if (!productName) {
            throw new DomainInvariantError(
              'UNKNOWN_ITEM_NAME_REQUIRED',
              'Manual/unknown item must provide an explicit productName',
            );
          }
          costSnapshot =
            item.manualUnitCostCents !== undefined && item.manualUnitCostCents !== null
              ? assertNonNegativeCents(item.manualUnitCostCents, 'manualUnitCostCents')
              : null;
        }

        const lineTotalCents = computeLineCents(item.unitPriceCents, item.qtyMilli);
        subtotalCents += lineTotalCents;

        resolvedItems.push({
          id: this.makeId('si'),
          productId: item.productId ?? null,
          name: productName,
          barcode,
          qtyMilli: item.qtyMilli,
          unitPriceCents: item.unitPriceCents,
          unitCostCentsSnapshot: costSnapshot,
          lineTotalCents,
        });
      }

      if (discountCents > subtotalCents) {
        throw new DomainInvariantError('DISCOUNT_EXCEEDS_SUBTOTAL', 'Discount cannot exceed subtotal');
      }

      // MVP theft guard: >10% discount requires Owner PIN
      if (subtotalCents > 0 && discountCents * 10 > subtotalCents) {
        if (!input.ownerPinForHighDiscount) {
          throw new DomainInvariantError(
            'OWNER_PIN_REQUIRED',
            'Discounts over 10% require Owner PIN authorization',
          );
        }
        this.assertOwnerPinValid(input.storeId, input.ownerPinForHighDiscount);
      }

      const totalCents = subtotalCents - discountCents;
      const saleId = this.makeId('sal');

      // Validate payment legs & enforce Invariants #1, #2, #3
      let assignedTotalCents = 0;
      let confirmedPaidCents = 0;
      let totalChangeCents = 0;
      let totalOverpaymentCents = 0;
      let hasPendingElectronic = false;

      const preparedLegs: Array<{
        id: string;
        method: PaymentMethod;
        tenderedCents: Cents;
        appliedCents: Cents;
        changeCents: Cents;
        overpaymentCents: Cents;
        status: 'PENDING_PAYMENT_CONFIRMATION' | 'CONFIRMED';
        paymentIntentId: string | null;
        providerEvidenceId: string | null;
        syncState: SyncState;
        idempotencyKey: string;
      }> = [];

      for (let i = 0; i < input.payments.length; i++) {
        const leg = input.payments[i]!;
        assertPositiveCents(leg.tenderedCents, `payments[${i}].tenderedCents`);

        // Invariant #3: electronic payment CANNOT be marked confirmed without authenticated provider evidence
        const isElectronic = leg.method === 'CODI_QR' || leg.method === 'PAYMENT_LINK';
        if (isElectronic && leg.providerEvidenceId) {
          const ev = this.db.get<{ signature_verified: number }>(
            `SELECT signature_verified FROM payment_webhook_events WHERE provider_transaction_id = ? AND signature_verified = 1`,
            [leg.providerEvidenceId],
          );
          if (!ev) {
            throw new DomainInvariantError(
              'UNVERIFIED_ELECTRONIC_PAYMENT',
              'Electronic payment cannot be confirmed without authenticated provider webhook evidence',
            );
          }
        }

        const remainingBeforeLeg = totalCents - assignedTotalCents;
        let appliedCents = leg.tenderedCents;
        let changeCents = 0;
        let overpaymentCents = 0;

        if (leg.tenderedCents > remainingBeforeLeg) {
          const excess = leg.tenderedCents - remainingBeforeLeg;
          if (leg.method === 'CASH') {
            appliedCents = remainingBeforeLeg;
            changeCents = excess;
          } else if (leg.allowExplicitOverpayment) {
            appliedCents = remainingBeforeLeg;
            overpaymentCents = excess;
          } else {
            throw new DomainInvariantError(
              'PAYMENT_EXCEEDS_TOTAL',
              `Assigned payment (${leg.tenderedCents}) exceeds remaining sale total (${remainingBeforeLeg}) without explicit overpayment`,
            );
          }
        }

        assignedTotalCents += appliedCents;
        totalChangeCents += changeCents;
        totalOverpaymentCents += overpaymentCents;

        const legStatus: 'PENDING_PAYMENT_CONFIRMATION' | 'CONFIRMED' = isElectronic
          ? leg.providerEvidenceId
            ? 'CONFIRMED'
            : 'PENDING_PAYMENT_CONFIRMATION'
          : 'CONFIRMED';

        if (legStatus === 'PENDING_PAYMENT_CONFIRMATION') {
          hasPendingElectronic = true;
        }
        // Only CASH / CARD_EXTERNAL / CONFIRMED electronic count as collected paidCents (FIADO is an open receivable!)
        if (leg.method !== 'FIADO' && legStatus === 'CONFIRMED') {
          confirmedPaidCents += appliedCents;
        }

        preparedLegs.push({
          id: this.makeId('leg'),
          method: leg.method,
          tenderedCents: leg.tenderedCents,
          appliedCents,
          changeCents,
          overpaymentCents,
          status: legStatus,
          paymentIntentId: leg.paymentIntentId ?? null,
          providerEvidenceId: leg.providerEvidenceId ?? null,
          syncState: isElectronic
            ? legStatus === 'CONFIRMED'
              ? 'CONFIRMED'
              : 'PENDING_PAYMENT_CONFIRMATION'
            : 'PENDING_SYNC',
          idempotencyKey: leg.idempotencyKey ?? `${input.idempotencyKey}:leg:${i}`,
        });
      }

      // Invariant #2: Sale is FULLY_PAID ONLY if amountDueCents === 0!
      const amountDueCents = totalCents - confirmedPaidCents;
      const saleStatus: Sale['status'] =
        amountDueCents === 0
          ? 'FULLY_PAID'
          : confirmedPaidCents > 0
            ? 'PARTIALLY_PAID'
            : 'OPEN';
      const saleSyncState: SyncState = hasPendingElectronic
        ? 'PENDING_PAYMENT_CONFIRMATION'
        : 'PENDING_SYNC';

      this.db.run(
        `INSERT INTO sales (
          id, store_id, cash_session_id, employee_id, customer_id, original_sale_id,
          kind, status, sync_state, subtotal_cents, discount_cents, total_cents,
          paid_cents, change_cents, overpayment_cents, amount_due_cents, voided_by_owner_id, created_at
        ) VALUES (?, ?, ?, ?, ?, NULL, 'SALE', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        [
          saleId,
          input.storeId,
          input.cashSessionId,
          input.employeeId,
          input.customerId ?? null,
          saleStatus,
          saleSyncState,
          subtotalCents,
          discountCents,
          totalCents,
          confirmedPaidCents,
          totalChangeCents,
          totalOverpaymentCents,
          amountDueCents,
          nowIso,
        ],
      );

      const createdStockMovements: Array<{ id: string; saleItemId: string; productId: string; qtyDeltaMilli: number; unitCostCentsSnapshot: number | null; idempotencyKey: string }> = [];
      for (const item of resolvedItems) {
        this.db.run(
          `INSERT INTO sale_items (
            id, sale_id, product_id, product_name_snapshot, barcode_snapshot,
            qty_milli, unit_price_cents, unit_cost_cents_snapshot, line_total_cents
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            saleId,
            item.productId,
            item.name,
            item.barcode,
            item.qtyMilli,
            item.unitPriceCents,
            item.unitCostCentsSnapshot,
            item.lineTotalCents,
          ],
        );

        // Invariant #5: Every stock movement has explicit reason + referenceId
        if (item.productId) {
          const smId = this.makeId('sm');
          const smKey = `${input.idempotencyKey}:stock:${item.id}`;
          this.db.run(
            `UPDATE products SET stock_qty_milli = stock_qty_milli - ? WHERE id = ?`,
            [item.qtyMilli, item.productId],
          );
          this.db.run(
            `INSERT INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'SALE', ?, ?, 'Venta en mostrador', ?, ?, 'PENDING_SYNC', ?)`,
            [
              smId,
              input.storeId,
              item.productId,
              input.employeeId,
              -item.qtyMilli,
              item.unitCostCentsSnapshot,
              saleId,
              smKey,
              nowIso,
            ],
          );
          createdStockMovements.push({
            id: smId,
            saleItemId: item.id,
            productId: item.productId,
            qtyDeltaMilli: -item.qtyMilli,
            unitCostCentsSnapshot: item.unitCostCentsSnapshot,
            idempotencyKey: smKey,
          });
        }
      }

      const createdCashMovements: Array<{ id: string; legId: string; amountCents: Cents; idempotencyKey: string }> = [];
      const createdReceivables: Array<{
        id: string;
        customerId: string;
        principalCents: Cents;
        legId: string;
        entryId: string;
        entryIdempotencyKey: string;
      }> = [];

      for (const leg of preparedLegs) {
        this.db.run(
          `INSERT INTO payment_legs (
            id, sale_id, payment_intent_id, cash_session_id, method,
            tendered_cents, applied_cents, change_cents, overpayment_cents,
            status, provider_evidence_id, sync_state, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            leg.id,
            saleId,
            leg.paymentIntentId,
            leg.method === 'CASH' ? input.cashSessionId : null,
            leg.method,
            leg.tenderedCents,
            leg.appliedCents,
            leg.changeCents,
            leg.overpaymentCents,
            leg.status,
            leg.providerEvidenceId,
            leg.syncState,
            leg.idempotencyKey,
            nowIso,
          ],
        );

        if (leg.method === 'CASH' && leg.appliedCents > 0) {
          const cmId = this.makeId('cm');
          const cmKey = `${leg.idempotencyKey}:cash`;
          this.db.run(
            `INSERT INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CASH_SALE', ?, 'Cobro venta en efectivo', ?, ?, 'PENDING_SYNC', ?)`,
            [
              cmId,
              input.cashSessionId,
              input.storeId,
              input.employeeId,
              leg.appliedCents,
              saleId,
              cmKey,
              nowIso,
            ],
          );
          this.db.run(
            `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`,
            [leg.appliedCents, input.cashSessionId],
          );
          createdCashMovements.push({
            id: cmId,
            legId: leg.id,
            amountCents: leg.appliedCents,
            idempotencyKey: cmKey,
          });
        }

        if (leg.method === 'FIADO' && leg.appliedCents > 0) {
          if (!input.customerId) {
            throw new DomainInvariantError(
              'FIADO_REQUIRES_CUSTOMER',
              'Fiado payment requires a registered Customer',
            );
          }
          const cust = this.db.get<{ credit_limit_cents: number }>(
            `SELECT credit_limit_cents FROM customers WHERE id = ? AND store_id = ?`,
            [input.customerId, input.storeId],
          );
          if (!cust) {
            throw new DomainInvariantError('CUSTOMER_NOT_FOUND', `Customer not found: ${input.customerId}`);
          }
          const openBal = this.db.get<{ total_bal: number }>(
            `SELECT COALESCE(SUM(balance_cents), 0) AS total_bal FROM receivables WHERE customer_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID')`,
            [input.customerId],
          );
          if (cust.credit_limit_cents > 0 && (openBal?.total_bal ?? 0) + leg.appliedCents > cust.credit_limit_cents) {
            throw new DomainInvariantError(
              'CREDIT_LIMIT_EXCEEDED',
              `Customer credit limit (${cust.credit_limit_cents}) exceeded`,
            );
          }

          const recId = this.makeId('rec');
          const entryId = this.makeId('re');
          const entryKey = `${leg.idempotencyKey}:fiado_charge`;
          this.db.run(
            `INSERT INTO receivables (
              id, store_id, customer_id, sale_id, principal_cents, balance_cents, status, due_date, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?)`,
            [recId, input.storeId, input.customerId, saleId, leg.appliedCents, leg.appliedCents, nowIso],
          );
          this.db.run(
            `INSERT INTO receivable_entries (
              id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
            ) VALUES (?, ?, NULL, ?, 'CHARGE', ?, ?, ?, ?)`,
            [entryId, recId, leg.id, leg.appliedCents, entryKey, saleId, nowIso],
          );
          createdReceivables.push({
            id: recId,
            customerId: input.customerId,
            principalCents: leg.appliedCents,
            legId: leg.id,
            entryId,
            entryIdempotencyKey: entryKey,
          });
        }
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Sale',
        aggregateId: saleId,
        eventType: 'SALE_CREATED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          sale: {
            id: saleId,
            storeId: input.storeId,
            cashSessionId: input.cashSessionId,
            employeeId: input.employeeId,
            customerId: input.customerId ?? null,
            kind: 'SALE',
            status: saleStatus,
            syncState: saleSyncState,
            subtotalCents,
            discountCents,
            totalCents,
            paidCents: confirmedPaidCents,
            changeCents: totalChangeCents,
            overpaymentCents: totalOverpaymentCents,
            amountDueCents,
            createdAt: nowIso,
          },
          items: resolvedItems,
          legs: preparedLegs,
          receivables: createdReceivables,
          stockMovements: createdStockMovements,
          cashMovements: createdCashMovements,
        },
        nowIso,
      });

      return {
        id: saleId,
        storeId: input.storeId,
        cashSessionId: input.cashSessionId,
        employeeId: input.employeeId,
        customerId: input.customerId ?? null,
        originalSaleId: null,
        kind: 'SALE',
        status: saleStatus,
        syncState: saleSyncState,
        subtotalCents,
        discountCents,
        totalCents,
        paidCents: confirmedPaidCents,
        changeCents: totalChangeCents,
        overpaymentCents: totalOverpaymentCents,
        amountDueCents,
        voidedByOwnerId: null,
        createdAt: nowIso,
      };
    });
  }

  /**
   * Apply a Fiado Abono (Cash or Authenticated Electronic). Enforces Invariant #4 (single application).
   */
  applyReceivablePayment(input: {
    storeId: string;
    receivableId: string;
    employeeId: string;
    deviceId: string;
    cashSessionId?: string | null;
    method: 'CASH' | 'CODI_QR' | 'PAYMENT_LINK';
    amountCents: Cents;
    paymentIntentId?: string | null;
    providerEvidenceId?: string | null;
    idempotencyKey: string;
    nowIso?: string;
  }): { applied: boolean; newBalanceCents: Cents; status: string } {
    assertPositiveCents(input.amountCents, 'amountCents');
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      // Idempotency check (Invariant #4): each abono applies strictly once
      const existingEntry = this.db.get<{ id: string }>(
        `SELECT id FROM receivable_entries WHERE idempotency_key = ?`,
        [input.idempotencyKey],
      );
      const rec = this.db.get<{
        id: string;
        sale_id: string | null;
        balance_cents: number;
        status: string;
      }>(`SELECT id, sale_id, balance_cents, status FROM receivables WHERE id = ? AND store_id = ?`, [
        input.receivableId,
        input.storeId,
      ]);
      if (!rec) {
        throw new DomainInvariantError('RECEIVABLE_NOT_FOUND', `Receivable not found: ${input.receivableId}`);
      }
      if (existingEntry) {
        return { applied: false, newBalanceCents: rec.balance_cents, status: rec.status };
      }

      if (rec.status === 'PAID' || rec.status === 'CANCELLED') {
        throw new DomainInvariantError('RECEIVABLE_CLOSED', `Receivable ${rec.id} is already ${rec.status}`);
      }
      if (input.amountCents > rec.balance_cents) {
        throw new DomainInvariantError(
          'ABONO_EXCEEDS_BALANCE',
          `Abono (${input.amountCents}) exceeds remaining receivable balance (${rec.balance_cents})`,
        );
      }

      if (input.method !== 'CASH') {
        if (!input.providerEvidenceId) {
          throw new DomainInvariantError(
            'UNVERIFIED_ELECTRONIC_PAYMENT',
            'Electronic fiado payment requires authenticated provider webhook evidence',
          );
        }
        const ev = this.db.get<{ signature_verified: number }>(
          `SELECT signature_verified FROM payment_webhook_events WHERE provider_transaction_id = ? AND signature_verified = 1`,
          [input.providerEvidenceId],
        );
        if (!ev) {
          throw new DomainInvariantError(
            'UNVERIFIED_ELECTRONIC_PAYMENT',
            'Provider evidence not verified in payment_webhook_events',
          );
        }
      }

      const newBalanceCents = rec.balance_cents - input.amountCents;
      const newStatus = newBalanceCents === 0 ? 'PAID' : 'PARTIALLY_PAID';

      const entryId = this.makeId('re');
      this.db.run(`UPDATE receivables SET balance_cents = ?, status = ? WHERE id = ?`, [
        newBalanceCents,
        newStatus,
        rec.id,
      ]);
      this.db.run(
        `INSERT INTO receivable_entries (
          id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
        ) VALUES (?, ?, ?, NULL, 'PAYMENT', ?, ?, ?, ?)`,
        [
          entryId,
          rec.id,
          input.paymentIntentId ?? null,
          -input.amountCents,
          input.idempotencyKey,
          input.providerEvidenceId ?? rec.id,
          nowIso,
        ],
      );

      // Update original sale paid_cents & amount_due_cents if linked
      if (rec.sale_id) {
        const sale = this.db.get<{ total_cents: number; paid_cents: number }>(
          `SELECT total_cents, paid_cents FROM sales WHERE id = ?`,
          [rec.sale_id],
        );
        if (sale) {
          const nextPaid = Math.min(sale.total_cents, sale.paid_cents + input.amountCents);
          const nextDue = sale.total_cents - nextPaid;
          const nextSaleStatus = nextDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID';
          this.db.run(
            `UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ? WHERE id = ?`,
            [nextPaid, nextDue, nextSaleStatus, rec.sale_id],
          );
        }
      }

      let cashMovementId: string | null = null;
      if (input.method === 'CASH') {
        if (!input.cashSessionId) {
          throw new DomainInvariantError('CASH_SESSION_REQUIRED', 'Cash fiado collection requires open cashSessionId');
        }
        cashMovementId = this.makeId('cm');
        this.db.run(
          `INSERT INTO cash_movements (
            id, cash_session_id, store_id, employee_id, type, amount_cents,
            reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'FIADO_CASH_COLLECTION', ?, 'Abono fiado en efectivo', ?, ?, 'PENDING_SYNC', ?)`,
          [
            cashMovementId,
            input.cashSessionId,
            input.storeId,
            input.employeeId,
            input.amountCents,
            rec.id,
            `${input.idempotencyKey}:cash`,
            nowIso,
          ],
        );
        this.db.run(
          `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`,
          [input.amountCents, input.cashSessionId],
        );
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Receivable',
        aggregateId: rec.id,
        eventType: 'RECEIVABLE_PAYMENT_APPLIED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          entryId,
          cashMovementId,
          receivableId: rec.id,
          saleId: rec.sale_id,
          employeeId: input.employeeId,
          cashSessionId: input.cashSessionId ?? null,
          amountCents: input.amountCents,
          method: input.method,
          paymentIntentId: input.paymentIntentId ?? null,
          providerEvidenceId: input.providerEvidenceId ?? null,
          createdAt: nowIso,
        },
        nowIso,
      });

      return { applied: true, newBalanceCents, status: newStatus };
    });
  }

  /**
   * Cancellation with Owner PIN: NEVER deletes history; creates compensating stock, cash & fiado movements (Invariant #6).
   */
  cancelSale(input: CancelSaleInput): { cancelledSaleId: string } {
    if (!input.reason.trim()) {
      throw new DomainInvariantError('REASON_REQUIRED', 'Cancellation reason is mandatory');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      const ownerId = this.assertOwnerPinValid(input.storeId, input.ownerPin);
      const sale = this.db.get<{ id: string; status: string; kind: string }>(
        `SELECT id, status, kind FROM sales WHERE id = ? AND store_id = ?`,
        [input.saleId, input.storeId],
      );
      if (!sale) {
        throw new DomainInvariantError('SALE_NOT_FOUND', `Sale not found: ${input.saleId}`);
      }
      if (sale.status === 'CANCELLED') {
        throw new DomainInvariantError('ALREADY_CANCELLED', `Sale ${sale.id} is already cancelled`);
      }

      this.db.run(
        `UPDATE sales SET status = 'CANCELLED', voided_by_owner_id = ? WHERE id = ?`,
        [ownerId, sale.id],
      );

      // Compensating stock movements
      const items = this.db.all<{
        id: string;
        product_id: string | null;
        qty_milli: number;
        unit_cost_cents_snapshot: number | null;
      }>(`SELECT id, product_id, qty_milli, unit_cost_cents_snapshot FROM sale_items WHERE sale_id = ?`, [sale.id]);

      const stockReversals: Array<{
        id: string;
        productId: string;
        qtyDeltaMilli: number;
        unitCostCentsSnapshot: number | null;
        reason: string;
        idempotencyKey: string;
      }> = [];
      for (const item of items) {
        if (item.product_id) {
          const smId = this.makeId('sm');
          const smKey = `${input.idempotencyKey}:stock:${item.id}`;
          const smReason = `Cancelación: ${input.reason}`;
          this.db.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
            item.qty_milli,
            item.product_id,
          ]);
          this.db.run(
            `INSERT INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CANCELLATION_REVERSAL', ?, ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
            [
              smId,
              input.storeId,
              item.product_id,
              input.employeeId,
              item.qty_milli,
              item.unit_cost_cents_snapshot,
              smReason,
              sale.id,
              smKey,
              nowIso,
            ],
          );
          stockReversals.push({
            id: smId,
            productId: item.product_id,
            qtyDeltaMilli: item.qty_milli,
            unitCostCentsSnapshot: item.unit_cost_cents_snapshot,
            reason: smReason,
            idempotencyKey: smKey,
          });
        }
      }

      // Compensating cash movements
      const cashLegs = this.db.all<{ id: string; applied_cents: number }>(
        `SELECT id, applied_cents FROM payment_legs WHERE sale_id = ? AND method = 'CASH' AND status = 'CONFIRMED'`,
        [sale.id],
      );
      const cashReversals: Array<{
        id: string;
        legId: string;
        amountCents: number;
        reason: string;
        idempotencyKey: string;
      }> = [];
      for (const leg of cashLegs) {
        this.db.run(`UPDATE payment_legs SET status = 'CANCELLED' WHERE id = ?`, [leg.id]);
        if (leg.applied_cents > 0) {
          const cmId = this.makeId('cm');
          const cmKey = `${input.idempotencyKey}:cash:${leg.id}`;
          const cmReason = `Reverso cancelación: ${input.reason}`;
          this.db.run(
            `INSERT INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CANCELLATION_REVERSAL', ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
            [
              cmId,
              input.cashSessionId,
              input.storeId,
              input.employeeId,
              -leg.applied_cents,
              cmReason,
              sale.id,
              cmKey,
              nowIso,
            ],
          );
          this.db.run(
            `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents - ? WHERE id = ?`,
            [leg.applied_cents, input.cashSessionId],
          );
          cashReversals.push({
            id: cmId,
            legId: leg.id,
            amountCents: -leg.applied_cents,
            reason: cmReason,
            idempotencyKey: cmKey,
          });
        }
      }

      // Compensating receivable reversal
      const recs = this.db.all<{ id: string; balance_cents: number }>(
        `SELECT id, balance_cents FROM receivables WHERE sale_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID')`,
        [sale.id],
      );
      const receivableReversals: Array<{
        entryId: string;
        receivableId: string;
        amountCents: number;
        idempotencyKey: string;
      }> = [];
      for (const rec of recs) {
        const entryId = this.makeId('re');
        const entryKey = `${input.idempotencyKey}:rec:${rec.id}`;
        this.db.run(`UPDATE receivables SET balance_cents = 0, status = 'CANCELLED' WHERE id = ?`, [rec.id]);
        this.db.run(
          `INSERT INTO receivable_entries (
            id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
          ) VALUES (?, ?, NULL, NULL, 'COMPENSATING_REVERSAL', ?, ?, ?, ?)`,
          [
            entryId,
            rec.id,
            -rec.balance_cents,
            entryKey,
            sale.id,
            nowIso,
          ],
        );
        receivableReversals.push({
          entryId,
          receivableId: rec.id,
          amountCents: -rec.balance_cents,
          idempotencyKey: entryKey,
        });
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Sale',
        aggregateId: sale.id,
        eventType: 'SALE_CANCELLED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          saleId: sale.id,
          ownerId,
          employeeId: input.employeeId,
          cashSessionId: input.cashSessionId,
          reason: input.reason,
          cancelledAt: nowIso,
          stockMovements: stockReversals,
          cashMovements: cashReversals,
          receivableReversals,
        },
        nowIso,
      });

      return { cancelledSaleId: sale.id };
    });
  }

  /**
   * Return linked explicitly to `originalSaleId` (Addendum D).
   */
  createReturn(input: ReturnSaleInput): { returnSaleId: string; totalRefundCents: Cents } {
    if (!input.reason.trim()) {
      throw new DomainInvariantError('REASON_REQUIRED', 'Return reason is mandatory');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      const orig = this.db.get<{ id: string; status: string; customer_id: string | null }>(
        `SELECT id, status, customer_id FROM sales WHERE id = ? AND store_id = ? AND kind = 'SALE'`,
        [input.originalSaleId, input.storeId],
      );
      if (!orig || orig.status === 'CANCELLED') {
        throw new DomainInvariantError('INVALID_ORIGINAL_SALE', 'Original sale not found or already cancelled');
      }

      const returnId = this.makeId('ret');
      let totalRefundCents = 0;

      const returnLines: Array<{
        id: string;
        productId: string | null;
        name: string;
        barcode: string | null;
        qtyMilli: QtyMilli;
        unitPriceCents: Cents;
        unitCostCentsSnapshot: Cents | null;
        lineTotalCents: Cents;
      }> = [];

      for (const reqItem of input.items) {
        assertPositiveQtyMilli(reqItem.returnQtyMilli, 'returnQtyMilli');
        const origItem = this.db.get<{
          id: string;
          product_id: string | null;
          product_name_snapshot: string;
          barcode_snapshot: string | null;
          qty_milli: number;
          unit_price_cents: number;
          unit_cost_cents_snapshot: number | null;
        }>(`SELECT * FROM sale_items WHERE id = ? AND sale_id = ?`, [reqItem.saleItemId, orig.id]);
        if (!origItem) {
          throw new DomainInvariantError('SALE_ITEM_NOT_FOUND', `Original sale item not found: ${reqItem.saleItemId}`);
        }
        if (reqItem.returnQtyMilli > origItem.qty_milli) {
          throw new DomainInvariantError('RETURN_QTY_EXCEEDS_SOLD', 'Return qty exceeds originally sold qty');
        }
        const lineTotal = computeLineCents(origItem.unit_price_cents, reqItem.returnQtyMilli);
        totalRefundCents += lineTotal;
        returnLines.push({
          id: this.makeId('si'),
          productId: origItem.product_id,
          name: origItem.product_name_snapshot,
          barcode: origItem.barcode_snapshot,
          qtyMilli: reqItem.returnQtyMilli,
          unitPriceCents: origItem.unit_price_cents,
          unitCostCentsSnapshot: origItem.unit_cost_cents_snapshot,
          lineTotalCents: lineTotal,
        });
      }

      this.db.run(
        `INSERT INTO sales (
          id, store_id, cash_session_id, employee_id, customer_id, original_sale_id,
          kind, status, sync_state, subtotal_cents, discount_cents, total_cents,
          paid_cents, change_cents, overpayment_cents, amount_due_cents, voided_by_owner_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'RETURN', 'FULLY_PAID', 'PENDING_SYNC', ?, 0, ?, ?, 0, 0, 0, NULL, ?)`,
        [
          returnId,
          input.storeId,
          input.cashSessionId,
          input.employeeId,
          orig.customer_id,
          orig.id,
          totalRefundCents,
          totalRefundCents,
          totalRefundCents,
          nowIso,
        ],
      );

      const returnStockMovements: Array<{
        id: string;
        productId: string;
        qtyDeltaMilli: number;
        unitCostCentsSnapshot: number | null;
        reason: string;
        idempotencyKey: string;
      }> = [];
      for (const line of returnLines) {
        this.db.run(
          `INSERT INTO sale_items (
            id, sale_id, product_id, product_name_snapshot, barcode_snapshot,
            qty_milli, unit_price_cents, unit_cost_cents_snapshot, line_total_cents
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            line.id,
            returnId,
            line.productId,
            line.name,
            line.barcode,
            line.qtyMilli,
            line.unitPriceCents,
            line.unitCostCentsSnapshot,
            line.lineTotalCents,
          ],
        );

        if (line.productId) {
          const smId = this.makeId('sm');
          const smKey = `${input.idempotencyKey}:ret_stock:${line.id}`;
          const smReason = `Devolución: ${input.reason}`;
          this.db.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
            line.qtyMilli,
            line.productId,
          ]);
          this.db.run(
            `INSERT INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
            [
              smId,
              input.storeId,
              line.productId,
              input.employeeId,
              line.qtyMilli,
              line.unitCostCentsSnapshot,
              smReason,
              returnId,
              smKey,
              nowIso,
            ],
          );
          returnStockMovements.push({
            id: smId,
            productId: line.productId,
            qtyDeltaMilli: line.qtyMilli,
            unitCostCentsSnapshot: line.unitCostCentsSnapshot,
            reason: smReason,
            idempotencyKey: smKey,
          });
        }
      }

      let returnCashMovement: {
        id: string;
        cashSessionId: string;
        amountCents: number;
        reason: string;
        idempotencyKey: string;
      } | null = null;
      if (input.refundMethod === 'CASH') {
        const cmId = this.makeId('cm');
        const cmKey = `${input.idempotencyKey}:ret_cash`;
        const cmReason = `Devolución en efectivo: ${input.reason}`;
        this.db.run(
          `INSERT INTO cash_movements (
            id, cash_session_id, store_id, employee_id, type, amount_cents,
            reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'REFUND_CASH', ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
          [
            cmId,
            input.cashSessionId,
            input.storeId,
            input.employeeId,
            -totalRefundCents,
            cmReason,
            returnId,
            cmKey,
            nowIso,
          ],
        );
        this.db.run(
          `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents - ? WHERE id = ?`,
          [totalRefundCents, input.cashSessionId],
        );
        returnCashMovement = {
          id: cmId,
          cashSessionId: input.cashSessionId,
          amountCents: -totalRefundCents,
          reason: cmReason,
          idempotencyKey: cmKey,
        };
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Sale',
        aggregateId: returnId,
        eventType: 'SALE_RETURNED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          returnSale: {
            id: returnId,
            storeId: input.storeId,
            cashSessionId: input.cashSessionId,
            employeeId: input.employeeId,
            customerId: orig.customer_id,
            originalSaleId: orig.id,
            totalRefundCents,
            createdAt: nowIso,
          },
          items: returnLines,
          refundMethod: input.refundMethod,
          reason: input.reason,
          stockMovements: returnStockMovements,
          cashMovement: returnCashMovement,
        },
        nowIso,
      });

      return { returnSaleId: returnId, totalRefundCents };
    });
  }

  recordStockAdjustmentOrMerma(input: {
    storeId: string;
    productId: string;
    employeeId: string;
    deviceId: string;
    type: 'SHRINKAGE_MERMA' | 'MANUAL_ADJUSTMENT';
    qtyDeltaMilli: QtyMilli;
    reason: string;
    ownerPin?: string;
    idempotencyKey: string;
    nowIso?: string;
  }): void {
    if (!input.reason.trim()) {
      throw new DomainInvariantError('REASON_REQUIRED', 'Stock movement reason is mandatory');
    }
    if (!Number.isSafeInteger(input.qtyDeltaMilli) || input.qtyDeltaMilli === 0) {
      throw new DomainInvariantError('INVALID_QTY_DELTA', 'qtyDeltaMilli must be a non-zero integer');
    }
    if (input.type === 'SHRINKAGE_MERMA' && input.qtyDeltaMilli > 0) {
      throw new DomainInvariantError('MERMA_MUST_BE_NEGATIVE', 'Merma delta must be negative');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db.transaction(() => {
      if (input.type === 'MANUAL_ADJUSTMENT') {
        if (!input.ownerPin) {
          throw new DomainInvariantError('OWNER_PIN_REQUIRED', 'Manual stock adjustment requires Owner PIN');
        }
        this.assertOwnerPinValid(input.storeId, input.ownerPin);
      }
      const prod = this.db.get<{ id: string; cost_cents: number | null }>(
        `SELECT id, cost_cents FROM products WHERE id = ? AND store_id = ?`,
        [input.productId, input.storeId],
      );
      if (!prod) {
        throw new DomainInvariantError('PRODUCT_NOT_FOUND', `Product not found: ${input.productId}`);
      }
      const smId = this.makeId('sm');
      this.db.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
        input.qtyDeltaMilli,
        prod.id,
      ]);
      this.db.run(
        `INSERT INTO stock_movements (
          id, store_id, product_id, employee_id, type, qty_delta_milli,
          unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
        [
          smId,
          input.storeId,
          prod.id,
          input.employeeId,
          input.type,
          input.qtyDeltaMilli,
          prod.cost_cents,
          input.reason.trim(),
          smId,
          input.idempotencyKey,
          nowIso,
        ],
      );
      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'StockMovement',
        aggregateId: smId,
        eventType: input.type,
        idempotencyKey: input.idempotencyKey,
        payload: {
          stockMovement: {
            id: smId,
            storeId: input.storeId,
            productId: prod.id,
            employeeId: input.employeeId,
            type: input.type,
            qtyDeltaMilli: input.qtyDeltaMilli,
            unitCostCentsSnapshot: prod.cost_cents,
            reason: input.reason.trim(),
            referenceId: smId,
            idempotencyKey: input.idempotencyKey,
            createdAt: nowIso,
          },
        },
        nowIso,
      });
    });
  }

  /**
   * Pending Purchase (does NOT mutate stock until Goods Receipt!).
   */
  createPendingPurchase(input: {
    storeId: string;
    supplierId: string;
    items: Array<{ productId: string; qtyMilli: QtyMilli; unitCostCents: Cents }>;
    deviceId?: string;
    idempotencyKey?: string;
    nowIso?: string;
  }): { purchaseId: string; totalCents: Cents } {
    const nowIso = input.nowIso ?? new Date().toISOString();
    return this.db.transaction(() => {
      const purchaseId = this.makeId('pur');
      let totalCents = 0;
      const lines = input.items.map((it) => {
        assertPositiveQtyMilli(it.qtyMilli, 'purchaseItem.qtyMilli');
        assertNonNegativeCents(it.unitCostCents, 'purchaseItem.unitCostCents');
        const lineTotalCents = computeLineCents(it.unitCostCents, it.qtyMilli);
        totalCents += lineTotalCents;
        return { id: this.makeId('pi'), ...it, lineTotalCents };
      });

      this.db.run(
        `INSERT INTO purchases (id, store_id, supplier_id, status, total_cents, paid_cents, received_at, created_at)
         VALUES (?, ?, ?, 'PENDING', ?, 0, NULL, ?)`,
        [purchaseId, input.storeId, input.supplierId, totalCents, nowIso],
      );
      for (const l of lines) {
        this.db.run(
          `INSERT INTO purchase_items (id, purchase_id, product_id, qty_milli, unit_cost_cents, line_total_cents)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [l.id, purchaseId, l.productId, l.qtyMilli, l.unitCostCents, l.lineTotalCents],
        );
      }
      if (input.deviceId && input.idempotencyKey) {
        this.enqueueOutbox({
          storeId: input.storeId,
          deviceId: input.deviceId,
          aggregateType: 'Purchase',
          aggregateId: purchaseId,
          eventType: 'PURCHASE_CREATED',
          idempotencyKey: input.idempotencyKey,
          payload: {
            purchase: {
              id: purchaseId,
              storeId: input.storeId,
              supplierId: input.supplierId,
              status: 'PENDING',
              totalCents,
              paidCents: 0,
              createdAt: nowIso,
            },
            items: lines,
          },
          nowIso,
        });
      }
      return { purchaseId, totalCents };
    });
  }

  /**
   * Goods Receipt: receives a pending purchase into stock, updates unit cost, and optionally records cash payout.
   */
  receivePurchase(input: {
    storeId: string;
    purchaseId: string;
    employeeId: string;
    deviceId: string;
    cashSessionId?: string | null;
    paidFromCashCents?: Cents;
    idempotencyKey: string;
    nowIso?: string;
  }): void {
    const paidFromCash = assertNonNegativeCents(input.paidFromCashCents ?? 0, 'paidFromCashCents');
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db.transaction(() => {
      const pur = this.db.get<{ id: string; status: string; total_cents: number }>(
        `SELECT id, status, total_cents FROM purchases WHERE id = ? AND store_id = ?`,
        [input.purchaseId, input.storeId],
      );
      if (!pur || pur.status !== 'PENDING') {
        throw new DomainInvariantError('PURCHASE_NOT_PENDING', 'Only PENDING purchases can be received');
      }

      const items = this.db.all<{
        id: string;
        product_id: string;
        qty_milli: number;
        unit_cost_cents: number;
      }>(`SELECT id, product_id, qty_milli, unit_cost_cents FROM purchase_items WHERE purchase_id = ?`, [pur.id]);

      const receiptStockMovements: Array<{
        id: string;
        productId: string;
        qtyDeltaMilli: number;
        unitCostCentsSnapshot: number;
        idempotencyKey: string;
      }> = [];
      for (const item of items) {
        const smId = this.makeId('sm');
        const smKey = `${input.idempotencyKey}:gr:${item.id}`;
        this.db.run(
          `UPDATE products SET stock_qty_milli = stock_qty_milli + ?, cost_cents = ?, is_unknown_manual = 0 WHERE id = ?`,
          [item.qty_milli, item.unit_cost_cents, item.product_id],
        );
        this.db.run(
          `INSERT INTO stock_movements (
            id, store_id, product_id, employee_id, type, qty_delta_milli,
            unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'GOODS_RECEIPT', ?, ?, 'Recepción de mercancía', ?, ?, 'PENDING_SYNC', ?)`,
          [
            smId,
            input.storeId,
            item.product_id,
            input.employeeId,
            item.qty_milli,
            item.unit_cost_cents,
            pur.id,
            smKey,
            nowIso,
          ],
        );
        receiptStockMovements.push({
          id: smId,
          productId: item.product_id,
          qtyDeltaMilli: item.qty_milli,
          unitCostCentsSnapshot: item.unit_cost_cents,
          idempotencyKey: smKey,
        });
      }

      this.db.run(`UPDATE purchases SET status = 'RECEIVED', paid_cents = ?, received_at = ? WHERE id = ?`, [
        paidFromCash,
        nowIso,
        pur.id,
      ]);

      let receiptCashMovement: {
        id: string;
        cashSessionId: string;
        amountCents: number;
        idempotencyKey: string;
      } | null = null;
      if (paidFromCash > 0) {
        if (!input.cashSessionId) {
          throw new DomainInvariantError('CASH_SESSION_REQUIRED', 'Cash payment for purchase requires cashSessionId');
        }
        const cmId = this.makeId('cm');
        const cmKey = `${input.idempotencyKey}:cash`;
        this.db.run(
          `INSERT INTO cash_movements (
            id, cash_session_id, store_id, employee_id, type, amount_cents,
            reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'CASH_WITHDRAWAL', ?, 'Pago a proveedor por compra de inventario', ?, ?, 'PENDING_SYNC', ?)`,
          [
            cmId,
            input.cashSessionId,
            input.storeId,
            input.employeeId,
            -paidFromCash,
            pur.id,
            cmKey,
            nowIso,
          ],
        );
        this.db.run(
          `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents - ? WHERE id = ?`,
          [paidFromCash, input.cashSessionId],
        );
        receiptCashMovement = {
          id: cmId,
          cashSessionId: input.cashSessionId,
          amountCents: -paidFromCash,
          idempotencyKey: cmKey,
        };
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'Purchase',
        aggregateId: pur.id,
        eventType: 'PURCHASE_RECEIVED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          purchaseId: pur.id,
          employeeId: input.employeeId,
          cashSessionId: input.cashSessionId ?? null,
          paidFromCashCents: paidFromCash,
          receivedAt: nowIso,
          stockMovements: receiptStockMovements,
          cashMovement: receiptCashMovement,
        },
        nowIso,
      });
    });
  }

  recordCashEntry(input: {
    storeId: string;
    cashSessionId: string;
    employeeId: string;
    deviceId: string;
    amountCents: Cents;
    reason: string;
    idempotencyKey: string;
    nowIso?: string;
  }): void {
    assertPositiveCents(input.amountCents, 'amountCents');
    if (!input.reason.trim()) {
      throw new DomainInvariantError('REASON_REQUIRED', 'Cash entry reason is required');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db.transaction(() => {
      const cs = this.db.get<{ id: string; status: string }>(
        `SELECT id, status FROM cash_sessions WHERE id = ? AND store_id = ?`,
        [input.cashSessionId, input.storeId],
      );
      if (!cs || cs.status !== 'OPEN') {
        throw new DomainInvariantError('CASH_SESSION_NOT_OPEN', 'Cash session must be OPEN for cash entry');
      }
      const cmId = this.makeId('cm');
      this.db.run(
        `INSERT INTO cash_movements (
          id, cash_session_id, store_id, employee_id, type, amount_cents,
          reason, reference_id, idempotency_key, sync_state, created_at
        ) VALUES (?, ?, ?, ?, 'CASH_ENTRY', ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
        [
          cmId,
          input.cashSessionId,
          input.storeId,
          input.employeeId,
          input.amountCents,
          input.reason.trim(),
          cmId,
          input.idempotencyKey,
          nowIso,
        ],
      );
      this.db.run(
        `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`,
        [input.amountCents, input.cashSessionId],
      );
      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'CashMovement',
        aggregateId: cmId,
        eventType: 'CASH_ENTRY',
        idempotencyKey: input.idempotencyKey,
        payload: {
          cashMovement: {
            id: cmId,
            cashSessionId: input.cashSessionId,
            storeId: input.storeId,
            employeeId: input.employeeId,
            type: 'CASH_ENTRY',
            amountCents: input.amountCents,
            reason: input.reason.trim(),
            referenceId: cmId,
            idempotencyKey: input.idempotencyKey,
            createdAt: nowIso,
          },
        },
        nowIso,
      });
    });
  }

  recordCashExpenseOrWithdrawal(input: {
    storeId: string;
    cashSessionId: string;
    employeeId: string;
    deviceId: string;
    type: 'EXPENSE' | 'CASH_WITHDRAWAL';
    amountCents: Cents;
    reason: string;
    ownerPin?: string;
    idempotencyKey: string;
    nowIso?: string;
  }): void {
    assertPositiveCents(input.amountCents, 'amountCents');
    if (!input.reason.trim()) {
      throw new DomainInvariantError('REASON_REQUIRED', 'Cash movement reason is required');
    }
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db.transaction(() => {
      if (input.type === 'CASH_WITHDRAWAL') {
        if (!input.ownerPin) {
          throw new DomainInvariantError('OWNER_PIN_REQUIRED', 'Cash withdrawal requires Owner PIN');
        }
        this.assertOwnerPinValid(input.storeId, input.ownerPin);
      }
      const cmId = this.makeId('cm');
      this.db.run(
        `INSERT INTO cash_movements (
          id, cash_session_id, store_id, employee_id, type, amount_cents,
          reason, reference_id, idempotency_key, sync_state, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_SYNC', ?)`,
        [
          cmId,
          input.cashSessionId,
          input.storeId,
          input.employeeId,
          input.type,
          -input.amountCents,
          input.reason.trim(),
          cmId,
          input.idempotencyKey,
          nowIso,
        ],
      );
      this.db.run(
        `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents - ? WHERE id = ?`,
        [input.amountCents, input.cashSessionId],
      );
      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'CashMovement',
        aggregateId: cmId,
        eventType: input.type,
        idempotencyKey: input.idempotencyKey,
        payload: {
          cashMovement: {
            id: cmId,
            cashSessionId: input.cashSessionId,
            storeId: input.storeId,
            employeeId: input.employeeId,
            type: input.type,
            amountCents: -input.amountCents,
            reason: input.reason.trim(),
            referenceId: cmId,
            idempotencyKey: input.idempotencyKey,
            createdAt: nowIso,
          },
        },
        nowIso,
      });
    });
  }

  closeCashSession(input: {
    storeId: string;
    cashSessionId: string;
    employeeId: string;
    deviceId: string;
    countedCashCents: Cents;
    idempotencyKey: string;
    allowCloseWithPendingElectronic?: boolean;
    nowIso?: string;
  }): { expectedCashCents: Cents; countedCashCents: Cents; differenceCents: Cents } {
    assertNonNegativeCents(input.countedCashCents, 'countedCashCents');
    const nowIso = input.nowIso ?? new Date().toISOString();

    return this.db.transaction(() => {
      const cs = this.db.get<{ id: string; status: string; expected_cash_cents: number }>(
        `SELECT id, status, expected_cash_cents FROM cash_sessions WHERE id = ? AND store_id = ?`,
        [input.cashSessionId, input.storeId],
      );
      if (!cs || cs.status !== 'OPEN') {
        throw new DomainInvariantError('CASH_SESSION_NOT_OPEN', 'Cash session is not open');
      }
      if (!input.allowCloseWithPendingElectronic) {
        const pendingElec = this.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM payment_legs pl
           JOIN sales s ON s.id = pl.sale_id
           WHERE s.store_id = ? AND s.cash_session_id = ? AND s.status != 'CANCELLED'
             AND pl.status = 'PENDING_PAYMENT_CONFIRMATION'`,
          [input.storeId, cs.id],
        );
        if ((pendingElec?.cnt ?? 0) > 0) {
          throw new DomainInvariantError(
            'PENDING_ELECTRONIC_PAYMENTS_EXIST',
            `Existen ${pendingElec!.cnt} pagos electrónicos pendientes de confirmación en esta sesión de caja`,
          );
        }
      }
      const differenceCents = input.countedCashCents - cs.expected_cash_cents;
      this.db.run(
        `UPDATE cash_sessions
         SET status = 'CLOSED', closed_by_employee_id = ?, counted_cash_cents = ?, difference_cents = ?, closed_at = ?
         WHERE id = ?`,
        [input.employeeId, input.countedCashCents, differenceCents, nowIso, cs.id],
      );

      let diffMovement: { id: string; idempotencyKey: string } | null = null;
      if (differenceCents !== 0) {
        const diffId = this.makeId('cm');
        const diffKey = `${input.idempotencyKey}:diff`;
        this.db.run(
          `INSERT INTO cash_movements (
            id, cash_session_id, store_id, employee_id, type, amount_cents,
            reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'CASH_DIFFERENCE_ADJUSTMENT', ?, 'Diferencia en cierre de caja', ?, ?, 'PENDING_SYNC', ?)`,
          [
            diffId,
            cs.id,
            input.storeId,
            input.employeeId,
            differenceCents,
            cs.id,
            diffKey,
            nowIso,
          ],
        );
        diffMovement = { id: diffId, idempotencyKey: diffKey };
      }

      this.enqueueOutbox({
        storeId: input.storeId,
        deviceId: input.deviceId,
        aggregateType: 'CashSession',
        aggregateId: cs.id,
        eventType: 'CASH_SESSION_CLOSED',
        idempotencyKey: input.idempotencyKey,
        payload: {
          cashSessionId: cs.id,
          closedByEmployeeId: input.employeeId,
          expectedCashCents: cs.expected_cash_cents,
          countedCashCents: input.countedCashCents,
          differenceCents,
          closedAt: nowIso,
          differenceMovement: diffMovement,
        },
        nowIso,
      });

      return {
        expectedCashCents: cs.expected_cash_cents,
        countedCashCents: input.countedCashCents,
        differenceCents,
      };
    });
  }

  /**
   * Computes strictly separated financial accounting metrics for a store/cash session (Addendum D).
   */
  getFinancialSummary(storeId: string, cashSessionId?: string): FinancialSummary {
    const sessionFilter = cashSessionId ? ` AND cash_session_id = ?` : '';
    const params = cashSessionId ? [storeId, cashSessionId] : [storeId];

    const salesAgg = this.db.get<{ gross: number; returns: number }>(
      `SELECT
        COALESCE(SUM(CASE WHEN kind = 'SALE' AND status != 'CANCELLED' THEN total_cents ELSE 0 END), 0) AS gross,
        COALESCE(SUM(CASE WHEN kind = 'RETURN' AND status != 'CANCELLED' THEN total_cents ELSE 0 END), 0) AS returns
       FROM sales WHERE store_id = ?${sessionFilter}`,
      params,
    );

    const grossSalesCents = salesAgg?.gross ?? 0;
    const returnsCents = salesAgg?.returns ?? 0;
    const netSalesCents = grossSalesCents - returnsCents;

    // Collections = confirmed non-fiado sale legs + fiado payments received
    const saleCollections = this.db.get<{ cash_col: number; dig_col: number }>(
      `SELECT
        COALESCE(SUM(CASE WHEN pl.method = 'CASH' THEN pl.applied_cents ELSE 0 END), 0) AS cash_col,
        COALESCE(SUM(CASE WHEN pl.method IN ('CODI_QR', 'PAYMENT_LINK', 'CARD_EXTERNAL') THEN pl.applied_cents ELSE 0 END), 0) AS dig_col
       FROM payment_legs pl
       JOIN sales s ON s.id = pl.sale_id
       WHERE s.store_id = ? AND s.kind = 'SALE' AND s.status != 'CANCELLED' AND pl.status = 'CONFIRMED'${
         cashSessionId ? ' AND s.cash_session_id = ?' : ''
       }`,
      params,
    );

    const fiadoCashCols = this.db.get<{ total: number }>(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM cash_movements
       WHERE store_id = ? AND type = 'FIADO_CASH_COLLECTION'${sessionFilter}`,
      params,
    );

    const fiadoDigitalCols = this.db.get<{ total: number }>(
      `SELECT COALESCE(SUM(ABS(re.amount_cents)), 0) AS total
       FROM receivable_entries re
       JOIN receivables r ON r.id = re.receivable_id
       WHERE r.store_id = ? AND re.type = 'PAYMENT' AND re.payment_intent_id IS NOT NULL`,
      [storeId],
    );

    const cashCollectionsCents = (saleCollections?.cash_col ?? 0) + (fiadoCashCols?.total ?? 0);
    const digitalCollectionsCents = (saleCollections?.dig_col ?? 0) + (fiadoDigitalCols?.total ?? 0);
    const collectionsCents = cashCollectionsCents + digitalCollectionsCents;

    const openRec = this.db.get<{ total: number }>(
      `SELECT COALESCE(SUM(balance_cents), 0) AS total FROM receivables
       WHERE store_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID')`,
      [storeId],
    );

    const cashExp = this.db.get<{ expenses: number; withdrawals: number }>(
      `SELECT
        COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN ABS(amount_cents) ELSE 0 END), 0) AS expenses,
        COALESCE(SUM(CASE WHEN type = 'CASH_WITHDRAWAL' THEN ABS(amount_cents) ELSE 0 END), 0) AS withdrawals
       FROM cash_movements WHERE store_id = ?${sessionFilter}`,
      params,
    );

    // COGS & unknown-cost revenue computed using exact frozen snapshots (Invariant #7)
    const itemRows = this.db.all<{
      kind: string;
      qty_milli: number;
      line_total_cents: number;
      unit_cost_cents_snapshot: number | null;
    }>(
      `SELECT s.kind, si.qty_milli, si.line_total_cents, si.unit_cost_cents_snapshot
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       WHERE s.store_id = ? AND s.status != 'CANCELLED'${cashSessionId ? ' AND s.cash_session_id = ?' : ''}`,
      params,
    );

    let cogsCents = 0;
    let unknownCostRevenueCents = 0;
    let knownCostRevenueCents = 0;
    for (const row of itemRows) {
      const sign = row.kind === 'RETURN' ? -1 : 1;
      if (row.unit_cost_cents_snapshot === null) {
        unknownCostRevenueCents += sign * row.line_total_cents;
      } else {
        knownCostRevenueCents += sign * row.line_total_cents;
        cogsCents += sign * computeLineCents(row.unit_cost_cents_snapshot, row.qty_milli);
      }
    }

    // Subtract proportional discounts on known-cost items simply via netSales - unknownCostRevenue
    const effectiveKnownNetSales = netSalesCents - unknownCostRevenueCents;
    const estimatedGrossProfitCents = effectiveKnownNetSales - cogsCents;

    // Shrinkage cost
    const mermaRows = this.db.all<{ qty_delta_milli: number; unit_cost_cents_snapshot: number | null }>(
      `SELECT qty_delta_milli, unit_cost_cents_snapshot FROM stock_movements
       WHERE store_id = ? AND type = 'SHRINKAGE_MERMA'`,
      [storeId],
    );
    let shrinkageCostCents = 0;
    for (const m of mermaRows) {
      if (m.unit_cost_cents_snapshot !== null) {
        shrinkageCostCents += computeLineCents(m.unit_cost_cents_snapshot, Math.abs(m.qty_delta_milli));
      }
    }

    const operatingExpensesCents = cashExp?.expenses ?? 0;
    const estimatedNetOperatingProfitCents =
      estimatedGrossProfitCents - operatingExpensesCents - shrinkageCostCents;

    const csRow = cashSessionId
      ? this.db.get<{ expected_cash_cents: number }>(
          `SELECT expected_cash_cents FROM cash_sessions WHERE id = ?`,
          [cashSessionId],
        )
      : this.db.get<{ expected_cash_cents: number }>(
          `SELECT expected_cash_cents FROM cash_sessions WHERE store_id = ? ORDER BY opened_at DESC LIMIT 1`,
          [storeId],
        );

    return {
      grossSalesCents: assertIntCents(grossSalesCents, 'grossSalesCents'),
      returnsCents,
      netSalesCents,
      collectionsCents,
      cashCollectionsCents,
      digitalCollectionsCents,
      openReceivablesCents: openRec?.total ?? 0,
      operatingExpensesCents,
      cashWithdrawalsCents: cashExp?.withdrawals ?? 0,
      cogsCents,
      unknownCostRevenueCents,
      shrinkageCostCents,
      estimatedGrossProfitCents,
      estimatedNetOperatingProfitCents,
      expectedCashInDrawerCents: csRow?.expected_cash_cents ?? 0,
    };
  }
}
