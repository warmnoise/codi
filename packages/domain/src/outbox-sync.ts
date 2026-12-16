import type { SqliteExecutor, SqlParam } from './sqlite-types.ts';
import type { OutboxEvent } from './entities.ts';

export interface SyncTransportResult {
  status: 'APPLIED' | 'DUPLICATE_OK' | 'DEVICE_CONFLICT' | 'REJECTED_INVALID' | 'TRANSIENT_ERROR';
  errorMessage?: string;
}

export interface SyncTransport {
  sendMutation(event: OutboxEvent): Promise<SyncTransportResult>;
}

export interface StoreRestoreSnapshot {
  storeId: string;
  snapshotAt: string;
  lastPaymentEventSeq: number;
  cursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  employees: Record<string, unknown>[];
  suppliers: Record<string, unknown>[];
  customers: Record<string, unknown>[];
  products: Record<string, unknown>[];
  cashSessions: Record<string, unknown>[];
  sales: Record<string, unknown>[];
  saleItems: Record<string, unknown>[];
  receivables: Record<string, unknown>[];
  paymentIntents: Record<string, unknown>[];
  paymentLegs: Record<string, unknown>[];
  receivableEntries: Record<string, unknown>[];
  cashMovements: Record<string, unknown>[];
  stockMovements: Record<string, unknown>[];
  purchases: Record<string, unknown>[];
  purchaseItems: Record<string, unknown>[];
}

class SyncPayloadError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SyncPayloadError';
    this.code = code;
  }
}

const RESTORE_TABLES = [
  'employees',
  'suppliers',
  'customers',
  'products',
  'cashSessions',
  'sales',
  'saleItems',
  'receivables',
  'paymentIntents',
  'paymentLegs',
  'receivableEntries',
  'cashMovements',
  'stockMovements',
  'purchases',
  'purchaseItems',
] as const;

type RestoreTableKey = (typeof RESTORE_TABLES)[number];

/**
 * Server-side idempotent sync receiver:
 * - Enforces single primary device lease per store in MVP (returns DEVICE_CONFLICT if rogue device or unknown store)
 * - Strictly atomic: rolls back BOTH domain writes and `server_applied_mutations` on malformed/unknown/conflicting payloads
 * - Replicates ALL 15 canonical domain event types with zero silent drops
 * - Supports deterministic keyset-paginated, resumable store restore snapshots inside a consistent read transaction
 */
export class ServerSyncReceiver {
  private readonly serverDb: SqliteExecutor;

  constructor(serverDb: SqliteExecutor) {
    this.serverDb = serverDb;
  }

  /**
   * Transfers the store's active primary device lease to a replacement device (OWNER-authorized at API layer).
   */
  transferPrimaryDevice(
    storeId: string,
    newDeviceId: string,
  ): { storeId: string; previousDeviceId: string; primaryDeviceId: string } {
    const cleanDevice = newDeviceId.trim();
    if (!cleanDevice) {
      throw new Error('newDeviceId is required');
    }
    return this.serverDb.transaction(() => {
      const store = this.serverDb.get<{ primary_device_id: string }>(
        `SELECT primary_device_id FROM stores WHERE id = ?`,
        [storeId],
      );
      if (!store) {
        throw new Error(`Store not found: ${storeId}`);
      }
      this.serverDb.run(`UPDATE stores SET primary_device_id = ? WHERE id = ?`, [cleanDevice, storeId]);
      return {
        storeId,
        previousDeviceId: store.primary_device_id,
        primaryDeviceId: cleanDevice,
      };
    });
  }

  receiveMutation(event: {
    storeId: string;
    deviceId: string;
    eventType: string;
    idempotencyKey: string;
    payloadJson?: string;
    nowIso?: string;
  }): SyncTransportResult {
    const nowIso = event.nowIso ?? new Date().toISOString();
    try {
      return this.serverDb.transaction(() => {
        const store = this.serverDb.get<{ primary_device_id: string; owner_id: string }>(
          `SELECT primary_device_id, owner_id FROM stores WHERE id = ?`,
          [event.storeId],
        );
        if (!store) {
          return {
            status: 'DEVICE_CONFLICT' as const,
            errorMessage: `Store not found: ${event.storeId}`,
          };
        }
        if (store.primary_device_id !== event.deviceId) {
          return {
            status: 'DEVICE_CONFLICT' as const,
            errorMessage: `Store ${event.storeId} is leased to primary device ${store.primary_device_id}; rejected ${event.deviceId}`,
          };
        }

        const existing = this.serverDb.get<{ idempotency_key: string }>(
          `SELECT idempotency_key FROM server_applied_mutations WHERE idempotency_key = ?`,
          [event.idempotencyKey],
        );
        if (existing) {
          return { status: 'DUPLICATE_OK' as const };
        }

        if (!event.payloadJson || typeof event.payloadJson !== 'string') {
          throw new SyncPayloadError('MISSING_PAYLOAD', `Missing payloadJson for event ${event.eventType}`);
        }
        let payload: unknown;
        try {
          payload = JSON.parse(event.payloadJson);
        } catch {
          throw new SyncPayloadError('MALFORMED_JSON', `Malformed payloadJson for event ${event.eventType}`);
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new SyncPayloadError('INVALID_PAYLOAD_OBJECT', `Payload must be a JSON object for ${event.eventType}`);
        }

        this.replicateDomainPayload(
          event.storeId,
          store.owner_id,
          event.eventType,
          event.idempotencyKey,
          payload as Record<string, unknown>,
          nowIso,
        );

        this.serverDb.run(
          `INSERT INTO server_applied_mutations (idempotency_key, store_id, device_id, event_type, applied_at)
           VALUES (?, ?, ?, ?, ?)`,
          [event.idempotencyKey, event.storeId, event.deviceId, event.eventType, nowIso],
        );

        return { status: 'APPLIED' as const };
      });
    } catch (err) {
      if (err instanceof SyncPayloadError) {
        return {
          status: 'REJECTED_INVALID',
          errorMessage: `${err.code}: ${err.message}`,
        };
      }
      return {
        status: 'TRANSIENT_ERROR',
        errorMessage: err instanceof Error ? err.message : 'Server sync persistence error',
      };
    }
  }

  private ensureEmployee(storeId: string, employeeId: string, nowIso: string): void {
    this.serverDb.run(
      `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at)
       VALUES (?, ?, 'Empleado Sincronizado', 'OWNER', 1, ?)`,
      [employeeId, storeId, nowIso],
    );
  }

  private ensureCustomer(storeId: string, customerId: string, nowIso: string): void {
    this.serverDb.run(
      `INSERT OR IGNORE INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at)
       VALUES (?, ?, 'Cliente Sincronizado', '0000000000', 0, 1, ?)`,
      [customerId, storeId, nowIso],
    );
  }

  private ensureSupplier(storeId: string, supplierId: string, nowIso: string): void {
    this.serverDb.run(
      `INSERT OR IGNORE INTO suppliers (id, store_id, name, phone, notes, created_at)
       VALUES (?, ?, 'Proveedor Sincronizado', NULL, NULL, ?)`,
      [supplierId, storeId, nowIso],
    );
  }

  private replicateDomainPayload(
    storeId: string,
    storeOwnerId: string,
    eventType: string,
    idempotencyKey: string,
    payload: Record<string, unknown>,
    nowIso: string,
  ): void {
    switch (eventType) {
      case 'SUPPLIER_REGISTERED': {
        const s = payload.supplier as { id?: string; name?: string; phone?: string | null; notes?: string | null; createdAt?: string } | undefined;
        if (!s?.id || !s.name) {
          throw new SyncPayloadError('INVALID_SUPPLIER', 'SUPPLIER_REGISTERED requires supplier.id and supplier.name');
        }
        this.serverDb.run(
          `INSERT INTO suppliers (id, store_id, name, phone, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone, notes = excluded.notes`,
          [s.id, storeId, s.name, s.phone ?? null, s.notes ?? null, s.createdAt ?? nowIso],
        );
        return;
      }

      case 'CUSTOMER_REGISTERED': {
        const c = payload.customer as {
          id?: string;
          fullName?: string;
          phone?: string;
          creditLimitCents?: number;
          createdAt?: string;
        } | undefined;
        if (!c?.id || !c.fullName || c.phone === undefined) {
          throw new SyncPayloadError('INVALID_CUSTOMER', 'CUSTOMER_REGISTERED missing required fields');
        }
        this.serverDb.run(
          `INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, phone = excluded.phone, credit_limit_cents = excluded.credit_limit_cents`,
          [c.id, storeId, c.fullName, c.phone, c.creditLimitCents ?? 0, c.createdAt ?? nowIso],
        );
        return;
      }

      case 'PRODUCT_REGISTERED': {
        const p = payload.product as {
          id?: string;
          sku?: string | null;
          barcode?: string | null;
          name?: string;
          unit?: string;
          priceCents?: number | null;
          costCents?: number | null;
          isUnknownManual?: number;
          createdAt?: string;
        } | undefined;
        if (!p?.id || !p.name || !p.unit) {
          throw new SyncPayloadError('INVALID_PRODUCT', 'PRODUCT_REGISTERED missing required fields');
        }
        this.serverDb.run(
          `INSERT OR IGNORE INTO products (
            id, store_id, sku, barcode, name, unit, price_cents, cost_cents,
            stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, ?)`,
          [
            p.id,
            storeId,
            p.sku ?? null,
            p.barcode ?? null,
            p.name,
            p.unit,
            p.priceCents ?? null,
            p.costCents ?? null,
            p.isUnknownManual ?? 0,
            p.createdAt ?? nowIso,
          ],
        );
        return;
      }

      case 'PRODUCT_UPDATED': {
        const p = payload.product as {
          id?: string;
          sku?: string | null;
          barcode?: string | null;
          name?: string;
          priceCents?: number | null;
          costCents?: number | null;
          isUnknownManual?: number;
        } | undefined;
        if (!p?.id || !p.name) {
          throw new SyncPayloadError('INVALID_PRODUCT_UPDATE', 'PRODUCT_UPDATED missing required fields');
        }
        this.serverDb.run(
          `UPDATE products
           SET sku = ?, barcode = ?, name = ?, price_cents = ?, cost_cents = ?, is_unknown_manual = ?
           WHERE id = ? AND store_id = ?`,
          [
            p.sku ?? null,
            p.barcode ?? null,
            p.name,
            p.priceCents ?? null,
            p.costCents ?? null,
            p.isUnknownManual ?? 0,
            p.id,
            storeId,
          ],
        );
        return;
      }

      case 'CASH_SESSION_OPENED': {
        const cs = payload.cashSession as {
          id?: string;
          openedByEmployeeId?: string;
          openingFloatCents?: number;
          openedAt?: string;
        } | undefined;
        if (!cs?.id || !cs.openedByEmployeeId || typeof cs.openingFloatCents !== 'number') {
          throw new SyncPayloadError('INVALID_CASH_SESSION', 'CASH_SESSION_OPENED missing required fields');
        }
        const openedAt = cs.openedAt ?? nowIso;
        const openingMovementRowId = (payload.openingMovementRowId as string | undefined) ?? `cm_${cs.id}`;
        const openingMovementKey = (payload.openingMovementId as string | undefined) ?? `${idempotencyKey}:open`;
        this.ensureEmployee(storeId, cs.openedByEmployeeId, openedAt);
        this.serverDb.run(
          `INSERT OR IGNORE INTO cash_sessions (
            id, store_id, opened_by_employee_id, status, opening_float_cents, expected_cash_cents, opened_at
          ) VALUES (?, ?, ?, 'OPEN', ?, ?, ?)`,
          [cs.id, storeId, cs.openedByEmployeeId, cs.openingFloatCents, cs.openingFloatCents, openedAt],
        );
        this.serverDb.run(
          `INSERT OR IGNORE INTO cash_movements (
            id, cash_session_id, store_id, employee_id, type, amount_cents, reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, 'OPENING_FLOAT', ?, 'Apertura de caja', ?, ?, 'SYNCED', ?)`,
          [openingMovementRowId, cs.id, storeId, cs.openedByEmployeeId, cs.openingFloatCents, cs.id, openingMovementKey, openedAt],
        );
        return;
      }

      case 'CASH_SESSION_CLOSED': {
        const csId = payload.cashSessionId as string | undefined;
        if (!csId) {
          throw new SyncPayloadError('INVALID_CASH_CLOSE', 'CASH_SESSION_CLOSED requires cashSessionId');
        }
        const existingCs = this.serverDb.get<{ id: string; opened_by_employee_id: string }>(
          `SELECT id, opened_by_employee_id FROM cash_sessions WHERE id = ? AND store_id = ?`,
          [csId, storeId],
        );
        if (!existingCs) {
          throw new SyncPayloadError('CASH_SESSION_NOT_FOUND', `Cash session not found: ${csId}`);
        }
        const closedBy = (payload.closedByEmployeeId as string | undefined) ?? existingCs.opened_by_employee_id;
        const closedAt = (payload.closedAt as string | undefined) ?? nowIso;
        const countedCashCents = (payload.countedCashCents as number) ?? 0;
        const differenceCents = (payload.differenceCents as number) ?? 0;
        this.ensureEmployee(storeId, closedBy, closedAt);
        this.serverDb.run(
          `UPDATE cash_sessions
           SET status = 'CLOSED', closed_by_employee_id = ?, counted_cash_cents = ?, difference_cents = ?, closed_at = ?
           WHERE id = ? AND store_id = ?`,
          [closedBy, countedCashCents, differenceCents, closedAt, csId, storeId],
        );
        if (differenceCents !== 0) {
          const dm = payload.differenceMovement as { id?: string; idempotencyKey?: string } | null | undefined;
          const diffId = dm?.id ?? `cm_diff_${csId}`;
          const diffKey = dm?.idempotencyKey ?? `${idempotencyKey}:diff`;
          this.serverDb.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CASH_DIFFERENCE_ADJUSTMENT', ?, 'Diferencia en cierre de caja', ?, ?, 'SYNCED', ?)`,
            [diffId, csId, storeId, closedBy, differenceCents, csId, diffKey, closedAt],
          );
        }
        return;
      }

      case 'SALE_CREATED': {
        const s = payload.sale as {
          id?: string;
          cashSessionId?: string;
          employeeId?: string;
          customerId?: string | null;
          kind?: string;
          status?: string;
          syncState?: string;
          subtotalCents?: number;
          discountCents?: number;
          totalCents?: number;
          paidCents?: number;
          changeCents?: number;
          overpaymentCents?: number;
          amountDueCents?: number;
          createdAt?: string;
        } | undefined;
        if (!s?.id || !s.cashSessionId || !s.employeeId || typeof s.totalCents !== 'number') {
          throw new SyncPayloadError('INVALID_SALE', 'SALE_CREATED missing required sale fields');
        }
        const createdAt = s.createdAt ?? nowIso;
        this.ensureEmployee(storeId, s.employeeId, createdAt);
        if (s.customerId) this.ensureCustomer(storeId, s.customerId, createdAt);
        this.serverDb.run(
          `INSERT OR IGNORE INTO cash_sessions (
            id, store_id, opened_by_employee_id, status, opening_float_cents, expected_cash_cents, opened_at
          ) VALUES (?, ?, ?, 'OPEN', 0, 0, ?)`,
          [s.cashSessionId, storeId, s.employeeId, createdAt],
        );

        this.serverDb.run(
          `INSERT OR IGNORE INTO sales (
            id, store_id, cash_session_id, employee_id, customer_id, original_sale_id,
            kind, status, sync_state, subtotal_cents, discount_cents, total_cents,
            paid_cents, change_cents, overpayment_cents, amount_due_cents, voided_by_owner_id, created_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          [
            s.id,
            storeId,
            s.cashSessionId,
            s.employeeId,
            s.customerId ?? null,
            s.kind ?? 'SALE',
            s.status ?? 'OPEN',
            s.syncState === 'PENDING_PAYMENT_CONFIRMATION' ? 'PENDING_PAYMENT_CONFIRMATION' : 'SYNCED',
            s.subtotalCents ?? s.totalCents,
            s.discountCents ?? 0,
            s.totalCents,
            s.paidCents ?? 0,
            s.changeCents ?? 0,
            s.overpaymentCents ?? 0,
            s.amountDueCents ?? 0,
            createdAt,
          ],
        );

        const stockMovementByItem = new Map<string, { id: string; idempotencyKey: string }>();
        const payloadSm = (payload.stockMovements as Array<{ id: string; saleItemId: string; idempotencyKey: string }>) ?? [];
        for (const sm of payloadSm) {
          stockMovementByItem.set(sm.saleItemId, { id: sm.id, idempotencyKey: sm.idempotencyKey });
        }

        const items = (payload.items as Array<{
          id: string;
          productId: string | null;
          name: string;
          barcode: string | null;
          qtyMilli: number;
          unitPriceCents: number;
          unitCostCentsSnapshot: number | null;
          lineTotalCents: number;
        }>) ?? [];
        for (const it of items) {
          if (it.productId) {
            this.serverDb.run(
              `INSERT OR IGNORE INTO products (
                id, store_id, sku, barcode, name, unit, price_cents, cost_cents,
                stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at
              ) VALUES (?, ?, NULL, ?, ?, 'UNIT', ?, ?, 0, 0, 0, 1, ?)`,
              [it.productId, storeId, it.barcode, it.name, it.unitPriceCents, it.unitCostCentsSnapshot, createdAt],
            );
            this.serverDb.run(`UPDATE products SET stock_qty_milli = stock_qty_milli - ? WHERE id = ?`, [
              it.qtyMilli,
              it.productId,
            ]);
            const smMeta = stockMovementByItem.get(it.id);
            this.serverDb.run(
              `INSERT OR IGNORE INTO stock_movements (
                id, store_id, product_id, employee_id, type, qty_delta_milli,
                unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
              ) VALUES (?, ?, ?, ?, 'SALE', ?, ?, 'Venta en mostrador', ?, ?, 'SYNCED', ?)`,
              [
                smMeta?.id ?? `sm_${it.id}`,
                storeId,
                it.productId,
                s.employeeId,
                -it.qtyMilli,
                it.unitCostCentsSnapshot,
                s.id,
                smMeta?.idempotencyKey ?? `${idempotencyKey}:stock:${it.id}`,
                createdAt,
              ],
            );
          }
          this.serverDb.run(
            `INSERT OR IGNORE INTO sale_items (
              id, sale_id, product_id, product_name_snapshot, barcode_snapshot,
              qty_milli, unit_price_cents, unit_cost_cents_snapshot, line_total_cents
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [it.id, s.id, it.productId, it.name, it.barcode, it.qtyMilli, it.unitPriceCents, it.unitCostCentsSnapshot, it.lineTotalCents],
          );
        }

        const cashMovementByLeg = new Map<string, { id: string; idempotencyKey: string }>();
        const payloadCm = (payload.cashMovements as Array<{ id: string; legId: string; idempotencyKey: string }>) ?? [];
        for (const cm of payloadCm) {
          cashMovementByLeg.set(cm.legId, { id: cm.id, idempotencyKey: cm.idempotencyKey });
        }

        const legs = (payload.legs as Array<{
          id: string;
          method: string;
          tenderedCents: number;
          appliedCents: number;
          changeCents: number;
          overpaymentCents: number;
          status: string;
          paymentIntentId: string | null;
          providerEvidenceId: string | null;
          syncState: string;
          idempotencyKey: string;
        }>) ?? [];
        for (const leg of legs) {
          const intentExists = leg.paymentIntentId
            ? this.serverDb.get<{ id: string }>(`SELECT id FROM payment_intents WHERE id = ?`, [leg.paymentIntentId])
            : undefined;
          this.serverDb.run(
            `INSERT OR IGNORE INTO payment_legs (
              id, sale_id, payment_intent_id, cash_session_id, method,
              tendered_cents, applied_cents, change_cents, overpayment_cents,
              status, provider_evidence_id, sync_state, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              leg.id,
              s.id,
              intentExists ? leg.paymentIntentId : null,
              leg.method === 'CASH' ? s.cashSessionId : null,
              leg.method,
              leg.tenderedCents,
              leg.appliedCents,
              leg.changeCents,
              leg.overpaymentCents,
              leg.status,
              leg.providerEvidenceId,
              leg.syncState === 'PENDING_PAYMENT_CONFIRMATION' ? 'PENDING_PAYMENT_CONFIRMATION' : 'SYNCED',
              leg.idempotencyKey,
              createdAt,
            ],
          );
          if (intentExists && leg.paymentIntentId) {
            this.serverDb.run(
              `UPDATE payment_intents SET sale_id = COALESCE(sale_id, ?) WHERE id = ?`,
              [s.id, leg.paymentIntentId],
            );
          }
          if (leg.method === 'CASH' && leg.appliedCents > 0) {
            const cmMeta = cashMovementByLeg.get(leg.id);
            this.serverDb.run(
              `INSERT OR IGNORE INTO cash_movements (
                id, cash_session_id, store_id, employee_id, type, amount_cents,
                reason, reference_id, idempotency_key, sync_state, created_at
              ) VALUES (?, ?, ?, ?, 'CASH_SALE', ?, 'Cobro venta en efectivo', ?, ?, 'SYNCED', ?)`,
              [
                cmMeta?.id ?? `cm_${leg.id}`,
                s.cashSessionId,
                storeId,
                s.employeeId,
                leg.appliedCents,
                s.id,
                cmMeta?.idempotencyKey ?? `${leg.idempotencyKey}:cash`,
                createdAt,
              ],
            );
            this.serverDb.run(`UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`, [
              leg.appliedCents,
              s.cashSessionId,
            ]);
          }
        }

        const recs = (payload.receivables as Array<{
          id: string;
          customerId: string;
          principalCents: number;
          legId: string;
          entryId: string;
          entryIdempotencyKey: string;
        }>) ?? [];
        for (const r of recs) {
          this.ensureCustomer(storeId, r.customerId, createdAt);
          this.serverDb.run(
            `INSERT OR IGNORE INTO receivables (
              id, store_id, customer_id, sale_id, principal_cents, balance_cents, status, due_date, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?)`,
            [r.id, storeId, r.customerId, s.id, r.principalCents, r.principalCents, createdAt],
          );
          this.serverDb.run(
            `INSERT OR IGNORE INTO receivable_entries (
              id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
            ) VALUES (?, ?, NULL, ?, 'CHARGE', ?, ?, ?, ?)`,
            [r.entryId, r.id, r.legId, r.principalCents, r.entryIdempotencyKey, s.id, createdAt],
          );
        }
        return;
      }

      case 'SALE_CANCELLED': {
        const saleId = payload.saleId as string | undefined;
        const employeeId = payload.employeeId as string | undefined;
        const cashSessionId = payload.cashSessionId as string | undefined;
        const reason = (payload.reason as string | undefined) ?? 'Cancelación';
        const cancelledAt = (payload.cancelledAt as string | undefined) ?? nowIso;
        if (!saleId || !employeeId || !cashSessionId) {
          throw new SyncPayloadError('INVALID_SALE_CANCEL', 'SALE_CANCELLED missing saleId/employeeId/cashSessionId');
        }
        const sale = this.serverDb.get<{ id: string; status: string }>(
          `SELECT id, status FROM sales WHERE id = ? AND store_id = ?`,
          [saleId, storeId],
        );
        if (!sale) {
          throw new SyncPayloadError('SALE_NOT_FOUND', `Cannot cancel non-existent sale ${saleId}`);
        }
        if (sale.status === 'CANCELLED') return;

        this.ensureEmployee(storeId, employeeId, cancelledAt);
        this.serverDb.run(
          `UPDATE sales SET status = 'CANCELLED', voided_by_owner_id = ? WHERE id = ?`,
          [storeOwnerId, sale.id],
        );

        const stockMovements = (payload.stockMovements as Array<{
          id: string;
          productId: string;
          qtyDeltaMilli: number;
          unitCostCentsSnapshot: number | null;
          reason: string;
          idempotencyKey: string;
        }>) ?? [];
        for (const sm of stockMovements) {
          this.serverDb.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
            sm.qtyDeltaMilli,
            sm.productId,
          ]);
          this.serverDb.run(
            `INSERT OR IGNORE INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CANCELLATION_REVERSAL', ?, ?, ?, ?, ?, 'SYNCED', ?)`,
            [
              sm.id,
              storeId,
              sm.productId,
              employeeId,
              sm.qtyDeltaMilli,
              sm.unitCostCentsSnapshot,
              sm.reason || `Cancelación: ${reason}`,
              sale.id,
              sm.idempotencyKey,
              cancelledAt,
            ],
          );
        }

        const cashMovements = (payload.cashMovements as Array<{
          id: string;
          legId: string;
          amountCents: number;
          reason: string;
          idempotencyKey: string;
        }>) ?? [];
        for (const cm of cashMovements) {
          this.serverDb.run(`UPDATE payment_legs SET status = 'CANCELLED' WHERE id = ?`, [cm.legId]);
          this.serverDb.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CANCELLATION_REVERSAL', ?, ?, ?, ?, 'SYNCED', ?)`,
            [
              cm.id,
              cashSessionId,
              storeId,
              employeeId,
              cm.amountCents,
              cm.reason || `Reverso cancelación: ${reason}`,
              sale.id,
              cm.idempotencyKey,
              cancelledAt,
            ],
          );
          this.serverDb.run(`UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`, [
            cm.amountCents,
            cashSessionId,
          ]);
        }

        const receivableReversals = (payload.receivableReversals as Array<{
          entryId: string;
          receivableId: string;
          amountCents: number;
          idempotencyKey: string;
        }>) ?? [];
        for (const rr of receivableReversals) {
          this.serverDb.run(`UPDATE receivables SET balance_cents = 0, status = 'CANCELLED' WHERE id = ?`, [
            rr.receivableId,
          ]);
          this.serverDb.run(
            `INSERT OR IGNORE INTO receivable_entries (
              id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
            ) VALUES (?, ?, NULL, NULL, 'COMPENSATING_REVERSAL', ?, ?, ?, ?)`,
            [rr.entryId, rr.receivableId, rr.amountCents, rr.idempotencyKey, sale.id, cancelledAt],
          );
        }
        return;
      }

      case 'SALE_RETURNED': {
        const rs = payload.returnSale as {
          id?: string;
          cashSessionId?: string;
          employeeId?: string;
          customerId?: string | null;
          originalSaleId?: string;
          totalRefundCents?: number;
          createdAt?: string;
        } | undefined;
        if (!rs?.id || !rs.cashSessionId || !rs.employeeId || !rs.originalSaleId || typeof rs.totalRefundCents !== 'number') {
          throw new SyncPayloadError('INVALID_SALE_RETURN', 'SALE_RETURNED missing required returnSale fields');
        }
        const orig = this.serverDb.get<{ id: string }>(
          `SELECT id FROM sales WHERE id = ? AND store_id = ?`,
          [rs.originalSaleId, storeId],
        );
        if (!orig) {
          throw new SyncPayloadError('ORIGINAL_SALE_NOT_FOUND', `Original sale not found for return: ${rs.originalSaleId}`);
        }
        const createdAt = rs.createdAt ?? nowIso;
        this.ensureEmployee(storeId, rs.employeeId, createdAt);
        if (rs.customerId) this.ensureCustomer(storeId, rs.customerId, createdAt);

        this.serverDb.run(
          `INSERT OR IGNORE INTO sales (
            id, store_id, cash_session_id, employee_id, customer_id, original_sale_id,
            kind, status, sync_state, subtotal_cents, discount_cents, total_cents,
            paid_cents, change_cents, overpayment_cents, amount_due_cents, voided_by_owner_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'RETURN', 'FULLY_PAID', 'SYNCED', ?, 0, ?, ?, 0, 0, 0, NULL, ?)`,
          [
            rs.id,
            storeId,
            rs.cashSessionId,
            rs.employeeId,
            rs.customerId ?? null,
            rs.originalSaleId,
            rs.totalRefundCents,
            rs.totalRefundCents,
            rs.totalRefundCents,
            createdAt,
          ],
        );

        const items = (payload.items as Array<{
          id: string;
          productId: string | null;
          name: string;
          barcode: string | null;
          qtyMilli: number;
          unitPriceCents: number;
          unitCostCentsSnapshot: number | null;
          lineTotalCents: number;
        }>) ?? [];
        for (const line of items) {
          this.serverDb.run(
            `INSERT OR IGNORE INTO sale_items (
              id, sale_id, product_id, product_name_snapshot, barcode_snapshot,
              qty_milli, unit_price_cents, unit_cost_cents_snapshot, line_total_cents
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [line.id, rs.id, line.productId, line.name, line.barcode, line.qtyMilli, line.unitPriceCents, line.unitCostCentsSnapshot, line.lineTotalCents],
          );
        }

        const stockMovements = (payload.stockMovements as Array<{
          id: string;
          productId: string;
          qtyDeltaMilli: number;
          unitCostCentsSnapshot: number | null;
          reason: string;
          idempotencyKey: string;
        }>) ?? [];
        for (const sm of stockMovements) {
          this.serverDb.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
            sm.qtyDeltaMilli,
            sm.productId,
          ]);
          this.serverDb.run(
            `INSERT OR IGNORE INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, 'SYNCED', ?)`,
            [sm.id, storeId, sm.productId, rs.employeeId, sm.qtyDeltaMilli, sm.unitCostCentsSnapshot, sm.reason, rs.id, sm.idempotencyKey, createdAt],
          );
        }

        const cm = payload.cashMovement as {
          id: string;
          cashSessionId: string;
          amountCents: number;
          reason: string;
          idempotencyKey: string;
        } | null | undefined;
        if (cm) {
          this.serverDb.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'REFUND_CASH', ?, ?, ?, ?, 'SYNCED', ?)`,
            [cm.id, cm.cashSessionId, storeId, rs.employeeId, cm.amountCents, cm.reason, rs.id, cm.idempotencyKey, createdAt],
          );
          this.serverDb.run(`UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`, [
            cm.amountCents,
            cm.cashSessionId,
          ]);
        }
        return;
      }

      case 'RECEIVABLE_PAYMENT_APPLIED': {
        const recId = payload.receivableId as string | undefined;
        const amt = payload.amountCents as number | undefined;
        const method = (payload.method as string | undefined) ?? 'CASH';
        const employeeId = (payload.employeeId as string | undefined) ?? 'emp_owner';
        const cashSessionId = (payload.cashSessionId as string | null | undefined) ?? null;
        const createdAt = (payload.createdAt as string | undefined) ?? nowIso;
        if (!recId || typeof amt !== 'number' || amt <= 0) {
          throw new SyncPayloadError('INVALID_RECEIVABLE_PAYMENT', 'RECEIVABLE_PAYMENT_APPLIED missing receivableId or positive amountCents');
        }
        const rec = this.serverDb.get<{ id: string; sale_id: string | null; balance_cents: number; status: string }>(
          `SELECT id, sale_id, balance_cents, status FROM receivables WHERE id = ? AND store_id = ?`,
          [recId, storeId],
        );
        if (!rec) {
          throw new SyncPayloadError('RECEIVABLE_NOT_FOUND', `Receivable not found: ${recId}`);
        }
        if (rec.status === 'CANCELLED' || rec.status === 'PAID' || amt > rec.balance_cents) {
          throw new SyncPayloadError(
            'OVER_ABONO_CONFLICT',
            `Abono (${amt}) exceeds remaining balance (${rec.balance_cents}) or receivable ${recId} is ${rec.status}`,
          );
        }

        const nextBal = rec.balance_cents - amt;
        const entryId = (payload.entryId as string | undefined) ?? `re_${idempotencyKey}`;
        const rawIntentId = (payload.paymentIntentId as string | null | undefined) ?? null;
        const intentExists = rawIntentId
          ? this.serverDb.get<{ id: string }>(`SELECT id FROM payment_intents WHERE id = ?`, [rawIntentId])
          : undefined;

        this.serverDb.run(`UPDATE receivables SET balance_cents = ?, status = ? WHERE id = ?`, [
          nextBal,
          nextBal === 0 ? 'PAID' : 'PARTIALLY_PAID',
          rec.id,
        ]);
        this.serverDb.run(
          `INSERT OR IGNORE INTO receivable_entries (
            id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
          ) VALUES (?, ?, ?, NULL, 'PAYMENT', ?, ?, ?, ?)`,
          [entryId, rec.id, intentExists ? rawIntentId : null, -amt, idempotencyKey, (payload.providerEvidenceId as string | null) ?? rec.id, createdAt],
        );

        if (rec.sale_id) {
          const sale = this.serverDb.get<{ total_cents: number; paid_cents: number; status: string }>(
            `SELECT total_cents, paid_cents, status FROM sales WHERE id = ?`,
            [rec.sale_id],
          );
          if (sale && sale.status !== 'CANCELLED') {
            const nextPaid = Math.min(sale.total_cents, sale.paid_cents + amt);
            const nextDue = sale.total_cents - nextPaid;
            this.serverDb.run(`UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ? WHERE id = ?`, [
              nextPaid,
              nextDue,
              nextDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID',
              rec.sale_id,
            ]);
          }
        }

        if (method === 'CASH' && cashSessionId) {
          this.ensureEmployee(storeId, employeeId, createdAt);
          const cmId = (payload.cashMovementId as string | undefined) ?? `cm_fiado_${idempotencyKey}`;
          this.serverDb.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'FIADO_CASH_COLLECTION', ?, 'Abono fiado en efectivo', ?, ?, 'SYNCED', ?)`,
            [cmId, cashSessionId, storeId, employeeId, amt, rec.id, `${idempotencyKey}:cash`, createdAt],
          );
          this.serverDb.run(`UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`, [
            amt,
            cashSessionId,
          ]);
        }
        return;
      }

      case 'SHRINKAGE_MERMA':
      case 'MANUAL_ADJUSTMENT': {
        const sm = payload.stockMovement as {
          id?: string;
          productId?: string;
          employeeId?: string;
          type?: string;
          qtyDeltaMilli?: number;
          unitCostCentsSnapshot?: number | null;
          reason?: string;
          referenceId?: string;
          idempotencyKey?: string;
          createdAt?: string;
        } | undefined;
        if (!sm?.id || !sm.productId || !sm.employeeId || typeof sm.qtyDeltaMilli !== 'number' || !sm.reason) {
          throw new SyncPayloadError('INVALID_STOCK_MOVEMENT', `${eventType} missing required stockMovement fields`);
        }
        const prod = this.serverDb.get<{ id: string }>(
          `SELECT id FROM products WHERE id = ? AND store_id = ?`,
          [sm.productId, storeId],
        );
        if (!prod) {
          throw new SyncPayloadError('PRODUCT_NOT_FOUND', `Product not found for ${eventType}: ${sm.productId}`);
        }
        const createdAt = sm.createdAt ?? nowIso;
        this.ensureEmployee(storeId, sm.employeeId, createdAt);
        this.serverDb.run(`UPDATE products SET stock_qty_milli = stock_qty_milli + ? WHERE id = ?`, [
          sm.qtyDeltaMilli,
          prod.id,
        ]);
        this.serverDb.run(
          `INSERT OR IGNORE INTO stock_movements (
            id, store_id, product_id, employee_id, type, qty_delta_milli,
            unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)`,
          [
            sm.id,
            storeId,
            prod.id,
            sm.employeeId,
            eventType,
            sm.qtyDeltaMilli,
            sm.unitCostCentsSnapshot ?? null,
            sm.reason,
            sm.referenceId ?? sm.id,
            sm.idempotencyKey ?? idempotencyKey,
            createdAt,
          ],
        );
        return;
      }

      case 'PURCHASE_CREATED': {
        const pur = payload.purchase as {
          id?: string;
          supplierId?: string;
          status?: string;
          totalCents?: number;
          paidCents?: number;
          createdAt?: string;
        } | undefined;
        if (!pur?.id || !pur.supplierId || typeof pur.totalCents !== 'number') {
          throw new SyncPayloadError('INVALID_PURCHASE', 'PURCHASE_CREATED missing required purchase fields');
        }
        const createdAt = pur.createdAt ?? nowIso;
        this.ensureSupplier(storeId, pur.supplierId, createdAt);
        this.serverDb.run(
          `INSERT OR IGNORE INTO purchases (id, store_id, supplier_id, status, total_cents, paid_cents, received_at, created_at)
           VALUES (?, ?, ?, 'PENDING', ?, ?, NULL, ?)`,
          [pur.id, storeId, pur.supplierId, pur.totalCents, pur.paidCents ?? 0, createdAt],
        );
        const items = (payload.items as Array<{
          id: string;
          productId: string;
          qtyMilli: number;
          unitCostCents: number;
          lineTotalCents: number;
        }>) ?? [];
        for (const it of items) {
          this.serverDb.run(
            `INSERT OR IGNORE INTO purchase_items (id, purchase_id, product_id, qty_milli, unit_cost_cents, line_total_cents)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [it.id, pur.id, it.productId, it.qtyMilli, it.unitCostCents, it.lineTotalCents],
          );
        }
        return;
      }

      case 'PURCHASE_RECEIVED': {
        const purchaseId = payload.purchaseId as string | undefined;
        const employeeId = payload.employeeId as string | undefined;
        const paidFromCashCents = (payload.paidFromCashCents as number | undefined) ?? 0;
        const receivedAt = (payload.receivedAt as string | undefined) ?? nowIso;
        if (!purchaseId || !employeeId) {
          throw new SyncPayloadError('INVALID_PURCHASE_RECEIPT', 'PURCHASE_RECEIVED missing purchaseId/employeeId');
        }
        const pur = this.serverDb.get<{ id: string; status: string }>(
          `SELECT id, status FROM purchases WHERE id = ? AND store_id = ?`,
          [purchaseId, storeId],
        );
        if (!pur) {
          throw new SyncPayloadError('PURCHASE_NOT_FOUND', `Purchase not found: ${purchaseId}`);
        }
        this.ensureEmployee(storeId, employeeId, receivedAt);
        const stockMovements = (payload.stockMovements as Array<{
          id: string;
          productId: string;
          qtyDeltaMilli: number;
          unitCostCentsSnapshot: number;
          idempotencyKey: string;
        }>) ?? [];
        for (const sm of stockMovements) {
          this.serverDb.run(
            `UPDATE products SET stock_qty_milli = stock_qty_milli + ?, cost_cents = ?, is_unknown_manual = 0 WHERE id = ?`,
            [sm.qtyDeltaMilli, sm.unitCostCentsSnapshot, sm.productId],
          );
          this.serverDb.run(
            `INSERT OR IGNORE INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'GOODS_RECEIPT', ?, ?, 'Recepción de mercancía', ?, ?, 'SYNCED', ?)`,
            [sm.id, storeId, sm.productId, employeeId, sm.qtyDeltaMilli, sm.unitCostCentsSnapshot, pur.id, sm.idempotencyKey, receivedAt],
          );
        }
        this.serverDb.run(`UPDATE purchases SET status = 'RECEIVED', paid_cents = ?, received_at = ? WHERE id = ?`, [
          paidFromCashCents,
          receivedAt,
          pur.id,
        ]);
        const cm = payload.cashMovement as {
          id: string;
          cashSessionId: string;
          amountCents: number;
          idempotencyKey: string;
        } | null | undefined;
        if (cm) {
          this.serverDb.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, 'CASH_WITHDRAWAL', ?, 'Pago a proveedor por compra de inventario', ?, ?, 'SYNCED', ?)`,
            [cm.id, cm.cashSessionId, storeId, employeeId, cm.amountCents, pur.id, cm.idempotencyKey, receivedAt],
          );
          this.serverDb.run(`UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`, [
            cm.amountCents,
            cm.cashSessionId,
          ]);
        }
        return;
      }

      case 'CASH_ENTRY':
      case 'EXPENSE':
      case 'CASH_WITHDRAWAL': {
        const cm = payload.cashMovement as {
          id?: string;
          cashSessionId?: string;
          storeId?: string;
          employeeId?: string;
          type?: string;
          amountCents?: number;
          currency?: string;
          reason?: string;
          referenceId?: string;
          idempotencyKey?: string;
          createdAt?: string;
        } | undefined;
        if (
          !cm?.id ||
          !cm.cashSessionId ||
          !cm.employeeId ||
          typeof cm.amountCents !== 'number' ||
          !Number.isSafeInteger(cm.amountCents) ||
          !cm.reason ||
          !cm.reason.trim()
        ) {
          throw new SyncPayloadError('INVALID_CASH_MOVEMENT', `${eventType} missing required cashMovement fields`);
        }
        if (cm.storeId && cm.storeId !== storeId) {
          throw new SyncPayloadError(
            'INVALID_CASH_MOVEMENT_STORE',
            `${eventType} storeId mismatch (${cm.storeId} !== ${storeId})`,
          );
        }
        if (cm.currency && cm.currency !== 'MXN') {
          throw new SyncPayloadError('INVALID_CASH_MOVEMENT_CURRENCY', `${eventType} unsupported currency: ${cm.currency}`);
        }
        if (eventType === 'CASH_ENTRY' && cm.amountCents <= 0) {
          throw new SyncPayloadError('INVALID_CASH_ENTRY_AMOUNT', 'CASH_ENTRY requires positive integer amountCents');
        }
        if ((eventType === 'EXPENSE' || eventType === 'CASH_WITHDRAWAL') && cm.amountCents >= 0) {
          throw new SyncPayloadError('INVALID_CASH_OUTFLOW_AMOUNT', `${eventType} requires negative integer amountCents`);
        }
        const cashSession = this.serverDb.get<{ id: string }>(
          `SELECT id FROM cash_sessions WHERE id = ? AND store_id = ?`,
          [cm.cashSessionId, storeId],
        );
        if (!cashSession) {
          throw new SyncPayloadError('CASH_SESSION_NOT_FOUND', `Cash session not found for ${eventType}: ${cm.cashSessionId}`);
        }
        const createdAt = cm.createdAt ?? nowIso;
        const movementIdemKey = cm.idempotencyKey ?? idempotencyKey;
        const cleanReason = cm.reason.trim();
        const referenceId = (cm.referenceId ?? cm.id).trim() || cm.id;
        this.ensureEmployee(storeId, cm.employeeId, createdAt);
        const existingMovement = this.serverDb.get<{ id: string }>(
          `SELECT id FROM cash_movements WHERE id = ? OR idempotency_key = ?`,
          [cm.id, movementIdemKey],
        );
        if (!existingMovement) {
          this.serverDb.run(
            `INSERT INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)`,
            [
              cm.id,
              cm.cashSessionId,
              storeId,
              cm.employeeId,
              eventType,
              cm.amountCents,
              cleanReason,
              referenceId,
              movementIdemKey,
              createdAt,
            ],
          );
          this.serverDb.run(
            `UPDATE cash_sessions SET expected_cash_cents = expected_cash_cents + ? WHERE id = ? AND store_id = ?`,
            [cm.amountCents, cm.cashSessionId, storeId],
          );
        }
        return;
      }

      default:
        throw new SyncPayloadError('UNKNOWN_EVENT_TYPE', `Unhandled sync eventType: ${eventType}`);
    }
  }

  private queryRestoreTablePage(
    table: RestoreTableKey,
    storeId: string,
    afterId: string,
    limit: number,
  ): Record<string, unknown>[] {
    const fetchLimit = limit;
    switch (table) {
      case 'employees':
        return this.serverDb.all(
          `SELECT * FROM employees WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'suppliers':
        return this.serverDb.all(
          `SELECT * FROM suppliers WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'customers':
        return this.serverDb.all(
          `SELECT * FROM customers WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'products':
        return this.serverDb.all(
          `SELECT * FROM products WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'cashSessions':
        return this.serverDb.all(
          `SELECT * FROM cash_sessions WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'sales': {
        // Guarantee parent SALE rows ALWAYS precede child RETURN rows across page boundaries!
        const [rankStr, lastId] = afterId ? afterId.split('|') : ['0', ''];
        const minRank = Number(rankStr) || 0;
        const params: SqlParam[] = [storeId, minRank, minRank, lastId ?? '', fetchLimit];
        return this.serverDb.all(
          `SELECT * FROM sales
           WHERE store_id = ?
             AND (
               (CASE WHEN kind = 'SALE' THEN 0 ELSE 1 END) > ?
               OR ((CASE WHEN kind = 'SALE' THEN 0 ELSE 1 END) = ? AND id > ?)
             )
           ORDER BY (CASE WHEN kind = 'SALE' THEN 0 ELSE 1 END) ASC, id ASC
           LIMIT ?`,
          params,
        );
      }
      case 'saleItems':
        return this.serverDb.all(
          `SELECT si.* FROM sale_items si JOIN sales s ON s.id = si.sale_id
           WHERE s.store_id = ? AND si.id > ? ORDER BY si.id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'receivables':
        return this.serverDb.all(
          `SELECT * FROM receivables WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'paymentIntents':
        return this.serverDb.all(
          `SELECT * FROM payment_intents WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'paymentLegs':
        return this.serverDb.all(
          `SELECT pl.* FROM payment_legs pl JOIN sales s ON s.id = pl.sale_id
           WHERE s.store_id = ? AND pl.id > ? ORDER BY pl.id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'receivableEntries':
        return this.serverDb.all(
          `SELECT re.* FROM receivable_entries re JOIN receivables r ON r.id = re.receivable_id
           WHERE r.store_id = ? AND re.id > ? ORDER BY re.id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'cashMovements':
        return this.serverDb.all(
          `SELECT * FROM cash_movements WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'stockMovements':
        return this.serverDb.all(
          `SELECT * FROM stock_movements WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'purchases':
        return this.serverDb.all(
          `SELECT * FROM purchases WHERE store_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
      case 'purchaseItems':
        return this.serverDb.all(
          `SELECT pi.* FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
           WHERE p.store_id = ? AND pi.id > ? ORDER BY pi.id ASC LIMIT ?`,
          [storeId, afterId, fetchLimit],
        );
    }
  }

  /**
   * Exports a deterministic, keyset-paginated, FK-ordered snapshot of ALL 15 store tables
   * inside a single consistent SQLite transaction. Supports resumable restore across disconnects.
   */
  exportStoreRestoreSnapshot(
    storeId: string,
    options?: { cursor?: string | null; limit?: number },
  ): StoreRestoreSnapshot {
    const rawLimit = options?.limit ?? 1000;
    const pageBudget = Math.max(1, Math.min(5000, Math.floor(rawLimit)));
    const requestedCursor = options?.cursor?.trim() || null;

    let startTableIdx = 0;
    let afterId = '';
    if (requestedCursor) {
      const colonIdx = requestedCursor.indexOf(':');
      if (colonIdx > 0) {
        const parsedIdx = Number(requestedCursor.slice(0, colonIdx));
        if (Number.isInteger(parsedIdx) && parsedIdx >= 0 && parsedIdx < RESTORE_TABLES.length) {
          startTableIdx = parsedIdx;
          afterId = requestedCursor.slice(colonIdx + 1);
        }
      }
    }

    return this.serverDb.transaction(() => {
      const snapshotAt = new Date().toISOString();
      const seqRow = this.serverDb.get<{ max_seq: number | null }>(
        `SELECT MAX(seq) AS max_seq FROM payment_status_events WHERE store_id = ?`,
        [storeId],
      );
      const lastPaymentEventSeq = seqRow?.max_seq ?? 0;

      const buckets: Record<RestoreTableKey, Record<string, unknown>[]> = {
        employees: [],
        suppliers: [],
        customers: [],
        products: [],
        cashSessions: [],
        sales: [],
        saleItems: [],
        receivables: [],
        paymentIntents: [],
        paymentLegs: [],
        receivableEntries: [],
        cashMovements: [],
        stockMovements: [],
        purchases: [],
        purchaseItems: [],
      };

      let remaining = pageBudget;
      let nextCursor: string | null = null;
      let hasMore = false;

      for (let tIdx = startTableIdx; tIdx < RESTORE_TABLES.length; tIdx++) {
        const tableKey = RESTORE_TABLES[tIdx]!;
        const curAfter = tIdx === startTableIdx ? afterId : '';
        // Fetch remaining + 1 to detect accurately whether more rows exist!
        const rows = this.queryRestoreTablePage(tableKey, storeId, curAfter, remaining + 1);
        if (rows.length > remaining) {
          const pageRows = rows.slice(0, remaining);
          buckets[tableKey] = pageRows;
          const lastRow = pageRows[pageRows.length - 1]!;
          const cursorToken =
            tableKey === 'sales'
              ? `${lastRow.kind === 'SALE' ? 0 : 1}|${String(lastRow.id)}`
              : String(lastRow.id);
          nextCursor = `${tIdx}:${cursorToken}`;
          hasMore = true;
          remaining = 0;
          break;
        }
        buckets[tableKey] = rows;
        remaining -= rows.length;
        if (remaining === 0) {
          // Check if any subsequent table has at least 1 row
          for (let probeIdx = tIdx + 1; probeIdx < RESTORE_TABLES.length; probeIdx++) {
            const probeRows = this.queryRestoreTablePage(RESTORE_TABLES[probeIdx]!, storeId, '', 1);
            if (probeRows.length > 0) {
              nextCursor = `${probeIdx}:`;
              hasMore = true;
              break;
            }
          }
          break;
        }
      }

      return {
        storeId,
        snapshotAt,
        lastPaymentEventSeq,
        cursor: requestedCursor,
        nextCursor,
        hasMore,
        ...buckets,
      };
    });
  }
}

/**
 * Mobile-side transactional outbox flusher with strict FIFO causal ordering (`ORDER BY rowid ASC`),
 * head-of-line stopping on transient errors/conflicts, and atomic `SYNCED` state promotion across tables.
 */
export class OutboxSyncWorker {
  private readonly localDb: SqliteExecutor;
  private readonly transport: SyncTransport;

  constructor(localDb: SqliteExecutor, transport: SyncTransport) {
    this.localDb = localDb;
    this.transport = transport;
  }

  getPendingEvents(): OutboxEvent[] {
    const rows = this.localDb.all<{
      id: string;
      store_id: string;
      device_id: string;
      aggregate_type: string;
      aggregate_id: string;
      event_type: string;
      idempotency_key: string;
      payload_json: string;
      sync_state: 'PENDING_SYNC' | 'SYNCED' | 'FAILED_CONFLICT';
      attempts: number;
      last_error: string | null;
      created_at: string;
      synced_at: string | null;
    }>(
      `SELECT * FROM outbox_events
       WHERE sync_state = 'PENDING_SYNC'
          OR (sync_state = 'FAILED_CONFLICT' AND last_error LIKE 'UNKNOWN_EVENT_TYPE:%')
       ORDER BY rowid ASC`,
    );

    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      deviceId: r.device_id,
      aggregateType: r.aggregate_type,
      aggregateId: r.aggregate_id,
      eventType: r.event_type,
      idempotencyKey: r.idempotency_key,
      payloadJson: r.payload_json,
      syncState: r.sync_state,
      attempts: r.attempts,
      lastError: r.last_error,
      createdAt: r.created_at,
      syncedAt: r.synced_at,
    }));
  }

  async flushOnce(nowIso?: string): Promise<{ synced: number; retried: number; conflicts: number }> {
    const pending = this.getPendingEvents();
    let synced = 0;
    let retried = 0;
    let conflicts = 0;
    const ts = nowIso ?? new Date().toISOString();

    for (const ev of pending) {
      let res: SyncTransportResult;
      try {
        res = await this.transport.sendMutation(ev);
      } catch (err) {
        res = {
          status: 'TRANSIENT_ERROR',
          errorMessage: err instanceof Error ? err.message : 'Network error',
        };
      }

      if (res.status === 'APPLIED' || res.status === 'DUPLICATE_OK') {
        this.localDb.transaction(() => {
          this.localDb.run(
            `UPDATE outbox_events SET sync_state = 'SYNCED', attempts = attempts + 1, last_error = NULL, synced_at = ? WHERE id = ?`,
            [ts, ev.id],
          );
          if (ev.aggregateType === 'Sale') {
            this.localDb.run(
              `UPDATE sales SET sync_state = 'SYNCED' WHERE id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
            this.localDb.run(
              `UPDATE payment_legs SET sync_state = 'SYNCED' WHERE sale_id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
            this.localDb.run(
              `UPDATE cash_movements SET sync_state = 'SYNCED' WHERE reference_id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
            this.localDb.run(
              `UPDATE stock_movements SET sync_state = 'SYNCED' WHERE reference_id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
          } else if (ev.aggregateType === 'CashSession' || ev.aggregateType === 'CashMovement') {
            this.localDb.run(
              `UPDATE cash_movements SET sync_state = 'SYNCED' WHERE (id = ? OR reference_id = ?) AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId, ev.aggregateId],
            );
          } else if (ev.aggregateType === 'StockMovement') {
            this.localDb.run(
              `UPDATE stock_movements SET sync_state = 'SYNCED' WHERE id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
          } else if (ev.aggregateType === 'Purchase') {
            this.localDb.run(
              `UPDATE stock_movements SET sync_state = 'SYNCED' WHERE reference_id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
            this.localDb.run(
              `UPDATE cash_movements SET sync_state = 'SYNCED' WHERE reference_id = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId],
            );
          } else if (ev.aggregateType === 'Receivable') {
            this.localDb.run(
              `UPDATE cash_movements SET sync_state = 'SYNCED' WHERE reference_id = ? AND idempotency_key = ? AND sync_state = 'PENDING_SYNC'`,
              [ev.aggregateId, `${ev.idempotencyKey}:cash`],
            );
          }
        });
        synced++;
      } else if (res.status === 'DEVICE_CONFLICT' || res.status === 'REJECTED_INVALID') {
        this.localDb.run(
          `UPDATE outbox_events SET sync_state = 'FAILED_CONFLICT', attempts = attempts + 1, last_error = ? WHERE id = ?`,
          [res.errorMessage ?? res.status, ev.id],
        );
        conflicts++;
        // Stop head-of-line so dependent mutations never overtake a conflicted mutation
        break;
      } else {
        this.localDb.run(
          `UPDATE outbox_events SET attempts = attempts + 1, last_error = ? WHERE id = ?`,
          [res.errorMessage ?? 'TRANSIENT_ERROR', ev.id],
        );
        retried++;
        // Preserve strict FIFO causal ordering across network interruptions
        break;
      }
    }

    return { synced, retried, conflicts };
  }
}
