import { LocalAuthService } from './local-auth.ts';
import { OutboxSyncWorker } from './outbox-sync.ts';
import {
  StoreEngine,
  type CreateSaleItemInput,
  type CreateSalePaymentLegInput,
} from './store-engine.ts';
import { portableCryptoProvider } from './crypto-provider.ts';
import type { Cents, QtyMilli } from './money.ts';
import type { FinancialSummary, Sale, SyncState } from './entities.ts';
import type { SqliteExecutor } from './sqlite-types.ts';
import type {
  MerchantApiClient,
  PeyPaymentIntentStatusDto,
} from './api-client.ts';

export interface MobileSnapshot {
  storeId: string;
  storeName: string;
  activeCashSessionId: string | null;
  pendingOutboxCount: number;
  pendingElectronicCount: number;
  conflictMessage: string | null;
  syncState: SyncState;
  summary: FinancialSummary;
  products: Array<{
    id: string;
    sku: string | null;
    name: string;
    barcode: string | null;
    priceCents: Cents | null;
    costCents: Cents | null;
    stockQtyMilli: QtyMilli;
  }>;
  cashMovements: Array<{
    id: string;
    type: string;
    amountCents: Cents;
    reason: string;
    createdAt: string;
  }>;
  customers: Array<{
    id: string;
    fullName: string;
    phone: string;
    creditLimitCents: Cents;
  }>;
  fiados: Array<{
    receivableId: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    balanceCents: Cents;
    status: string;
  }>;
  sales: Array<{
    id: string;
    kind: 'SALE' | 'RETURN';
    status: string;
    syncState: SyncState;
    totalCents: Cents;
    paidCents: Cents;
    amountDueCents: Cents;
    originalSaleId: string | null;
    createdAt: string;
    items: Array<{ id: string; productName: string; qtyMilli: QtyMilli; unitPriceCents: Cents }>;
  }>;
  suppliers: Array<{ id: string; name: string; phone: string | null }>;
  purchases: Array<{
    id: string;
    supplierName: string;
    status: string;
    totalCents: Cents;
    createdAt: string;
  }>;
}

export type MerchantSnapshot = MobileSnapshot;

/**
 * Single source of truth for client apps:
 * Every mutation executes atomically in local SQLite via `StoreEngine`, enqueues into `outbox_events`,
 * syncs idempotently via `OutboxSyncWorker`, and recovers external `pey` confirmations via cursor.
 */
export class MerchantController {
  private readonly db: SqliteExecutor;
  private readonly engine: StoreEngine;
  readonly localAuth: LocalAuthService;
  private readonly apiClient: MerchantApiClient;
  private readonly worker: OutboxSyncWorker;
  private readonly storeId: string;
  private employeeId: string;
  private readonly deviceId: string;
  private checkoutInFlightKeys = new Set<string>();

  constructor(params: {
    db: SqliteExecutor;
    apiClient: MerchantApiClient;
    storeId: string;
    employeeId: string;
    deviceId: string;
  }) {
    this.db = params.db;
    this.engine = new StoreEngine(params.db, portableCryptoProvider);
    this.localAuth = new LocalAuthService(params.db);
    this.apiClient = params.apiClient;
    this.worker = new OutboxSyncWorker(params.db, params.apiClient);
    this.storeId = params.storeId;
    this.employeeId = params.employeeId;
    this.deviceId = params.deviceId;
  }

  setActiveEmployee(employeeId: string): void {
    this.employeeId = employeeId;
  }

  getActiveEmployeeId(): string {
    return this.employeeId;
  }

  ensureLocalAuthMigrated(): boolean {
    return this.localAuth.migrateLegacyOwnerIfNeeded(this.storeId);
  }

  getSyncSettings(): { syncEnabled: boolean; apiBaseUrl: string | null } {
    const row = this.db.get<{ sync_enabled: number; api_base_url: string | null }>(
      `SELECT sync_enabled, api_base_url FROM store_sync_settings WHERE store_id = ?`,
      [this.storeId],
    );
    return {
      syncEnabled: row?.sync_enabled === 1,
      apiBaseUrl: row?.api_base_url ?? null,
    };
  }

  setSyncSettings(input: { syncEnabled: boolean; apiBaseUrl?: string | null }): void {
    const now = new Date().toISOString();
    const cleanUrl = input.apiBaseUrl?.trim() ? input.apiBaseUrl.trim().replace(/\/$/, '') : null;
    this.db.run(
      `INSERT INTO store_sync_settings (store_id, sync_enabled, api_base_url, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(store_id) DO UPDATE SET
         sync_enabled = excluded.sync_enabled,
         api_base_url = COALESCE(excluded.api_base_url, store_sync_settings.api_base_url),
         updated_at = excluded.updated_at`,
      [this.storeId, input.syncEnabled ? 1 : 0, cleanUrl, now],
    );
    if (cleanUrl) {
      this.apiClient.setBaseUrl(cleanUrl);
    }
  }

  configureRemoteSession(input: { apiBaseUrl?: string | null; bearerToken?: string | null }): void {
    if (input.apiBaseUrl) {
      this.apiClient.setBaseUrl(input.apiBaseUrl);
    }
    if (input.bearerToken !== undefined) {
      this.apiClient.setBearerToken(input.bearerToken);
    }
  }

  async loginRemoteBackend(email: string, password: string) {
    return this.apiClient.login(email, password);
  }

  hasRemoteSession(): boolean {
    return this.apiClient.hasBearerToken();
  }

  hasExistingStore(): boolean {
    const row = this.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM stores`);
    return (row?.cnt ?? 0) > 0;
  }

  /**
   * Ensures initial local store bootstrap exists (Owner PIN hashed via portable PBKDF2-SHA256).
   * Never overwrites or double-bootstraps an already-populated database.
   */
  bootstrapIfEmpty(config: {
    ownerName: string;
    ownerPhone: string;
    ownerPin: string;
    ownerUsername?: string;
    storeName: string;
    openingFloatCents: Cents;
  }): void {
    if (this.hasExistingStore()) return;

    const now = new Date().toISOString();
    const ownerId = `own_${this.storeId}`;
    const pinHash = portableCryptoProvider.hashPin(config.ownerPin);

    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES (?, ?, ?, NULL, ?, ?)`,
        [ownerId, config.ownerName, config.ownerPhone, pinHash, now],
      );
      this.db.run(
        `INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at)
         VALUES (?, ?, ?, 'MXN', ?, NULL, NULL, ?)`,
        [this.storeId, ownerId, config.storeName, this.deviceId, now],
      );
      this.db.run(
        `INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, ?, 'OWNER', 1, ?)`,
        [this.employeeId, this.storeId, config.ownerName, now],
      );
      this.db.run(
        `INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at)
         VALUES ('cus_default', ?, 'Cliente Mostrador Fiado', '5511223344', 500000, 1, ?)`,
        [this.storeId, now],
      );
      this.db.run(
        `INSERT INTO suppliers (id, store_id, name, phone, notes, created_at)
         VALUES ('sup_default', ?, 'Proveedor Regional', '5500000000', NULL, ?)`,
        [this.storeId, now],
      );
      this.db.run(
        `INSERT OR IGNORE INTO store_sync_settings (store_id, sync_enabled, api_base_url, updated_at)
         VALUES (?, 0, NULL, ?)`,
        [this.storeId, now],
      );
    });

    this.localAuth.provisionInitialOwnerCredential({
      storeId: this.storeId,
      employeeId: this.employeeId,
      username: config.ownerUsername ?? 'dueno',
      pin: config.ownerPin,
      nowIso: now,
    });

    this.engine.openCashSession({
      storeId: this.storeId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      openingFloatCents: config.openingFloatCents,
      idempotencyKey: portableCryptoProvider.makeId('open'),
      nowIso: now,
    });
  }

  private requireOpenCashSessionId(): string {
    const row = this.db.get<{ id: string }>(
      `SELECT id FROM cash_sessions WHERE store_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1`,
      [this.storeId],
    );
    if (!row) {
      throw new Error('Debes abrir caja antes de operar.');
    }
    return row.id;
  }

  openCashSession(openingFloatCents: Cents) {
    return this.engine.openCashSession({
      storeId: this.storeId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      openingFloatCents,
      idempotencyKey: portableCryptoProvider.makeId('open'),
    });
  }

  private getLastPaymentEventSeq(): number {
    const row = this.db.get<{ last_payment_event_seq: number }>(
      `SELECT last_payment_event_seq FROM sync_checkpoints WHERE store_id = ?`,
      [this.storeId],
    );
    return row?.last_payment_event_seq ?? 0;
  }

  private setLastPaymentEventSeq(seq: number): void {
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO sync_checkpoints (store_id, last_payment_event_seq, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(store_id) DO UPDATE SET last_payment_event_seq = MAX(last_payment_event_seq, excluded.last_payment_event_seq), updated_at = excluded.updated_at`,
      [this.storeId, seq, now],
    );
  }

  registerManualProduct(input: {
    name: string;
    sku?: string;
    barcode?: string;
    priceCents: Cents | null;
    costCents: Cents | null;
  }) {
    return this.engine.registerManualProduct({
      storeId: this.storeId,
      name: input.name,
      sku: input.sku ?? null,
      barcode: input.barcode ?? null,
      priceCents: input.priceCents,
      costCents: input.costCents,
      deviceId: this.deviceId,
      idempotencyKey: portableCryptoProvider.makeId('prd_reg'),
    });
  }

  updateProduct(input: {
    productId: string;
    name: string;
    sku?: string | null;
    barcode?: string | null;
    priceCents: Cents | null;
    costCents: Cents | null;
  }): void {
    this.engine.updateProduct({
      storeId: this.storeId,
      productId: input.productId,
      name: input.name,
      sku: input.sku ?? null,
      barcode: input.barcode ?? null,
      priceCents: input.priceCents,
      costCents: input.costCents,
      deviceId: this.deviceId,
      idempotencyKey: portableCryptoProvider.makeId('prd_upd'),
    });
  }

  addCustomer(input: { fullName: string; phone: string; creditLimitCents: Cents }): string {
    const id = portableCryptoProvider.makeId('cus');
    const now = new Date().toISOString();
    const idem = portableCryptoProvider.makeId('cus_reg');
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`,
        [id, this.storeId, input.fullName.trim(), input.phone.trim(), input.creditLimitCents, now],
      );
      this.db.run(
        `INSERT OR IGNORE INTO outbox_events (
          id, store_id, device_id, aggregate_type, aggregate_id, event_type,
          idempotency_key, payload_json, sync_state, attempts, last_error, created_at, synced_at
        ) VALUES (?, ?, ?, 'Customer', ?, 'CUSTOMER_REGISTERED', ?, ?, 'PENDING_SYNC', 0, NULL, ?, NULL)`,
        [
          portableCryptoProvider.makeId('out'),
          this.storeId,
          this.deviceId,
          id,
          idem,
          JSON.stringify({
            customer: {
              id,
              fullName: input.fullName.trim(),
              phone: input.phone.trim(),
              creditLimitCents: input.creditLimitCents,
              createdAt: now,
            },
          }),
          now,
        ],
      );
    });
    return id;
  }

  addSupplier(input: { name: string; phone?: string }): string {
    const id = portableCryptoProvider.makeId('sup');
    const now = new Date().toISOString();
    const idem = portableCryptoProvider.makeId('sup_reg');
    const cleanName = input.name.trim();
    const cleanPhone = input.phone?.trim() ?? null;
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO suppliers (id, store_id, name, phone, notes, created_at) VALUES (?, ?, ?, ?, NULL, ?)`,
        [id, this.storeId, cleanName, cleanPhone, now],
      );
      this.db.run(
        `INSERT OR IGNORE INTO outbox_events (
          id, store_id, device_id, aggregate_type, aggregate_id, event_type,
          idempotency_key, payload_json, sync_state, attempts, last_error, created_at, synced_at
        ) VALUES (?, ?, ?, 'Supplier', ?, 'SUPPLIER_REGISTERED', ?, ?, 'PENDING_SYNC', 0, NULL, ?, NULL)`,
        [
          portableCryptoProvider.makeId('out'),
          this.storeId,
          this.deviceId,
          id,
          idem,
          JSON.stringify({
            supplier: {
              id,
              name: cleanName,
              phone: cleanPhone,
              notes: null,
              createdAt: now,
            },
          }),
          now,
        ],
      );
    });
    return id;
  }

  /**
   * Executes an atomic split or single-method sale locally (Cash & Fiado work 100% offline).
   * If any leg is CODI_QR or PAYMENT_LINK, creates the server-side `pey` intent and leaves the leg
   * strictly in PENDING_PAYMENT_CONFIRMATION until an authenticated webhook confirms it!
   */
  async checkoutSale(input: {
    items: CreateSaleItemInput[];
    payments: CreateSalePaymentLegInput[];
    customerId?: string | null;
    discountCents?: Cents;
    ownerPinForHighDiscount?: string;
    checkoutIdempotencyKey?: string;
    concept?: string;
    saveCodiPendingOffline?: boolean;
  }): Promise<{
    sale: Sale;
    qrPayload?: string;
    qrString?: string;
    paymentUrl?: string;
    paymentIntentId?: string;
    codiQrId?: string | null;
    numRef?: string | null;
    concept?: string;
    expiresAt?: string;
    savedPendingOffline?: boolean;
  }> {
    const cashSessionId = this.requireOpenCashSessionId();
    const saleKey = input.checkoutIdempotencyKey ?? portableCryptoProvider.makeId('sale');

    // Double-tap / concurrent submit guard (Security Addendum #5)
    if (this.checkoutInFlightKeys.has(saleKey)) {
      throw new Error('COBRO_EN_PROGRESO: ya existe un intento activo para esta venta.');
    }
    this.checkoutInFlightKeys.add(saleKey);

    try {
      return await this.executeCheckoutLocked(input, cashSessionId, saleKey);
    } finally {
      this.checkoutInFlightKeys.delete(saleKey);
    }
  }

  private buildCodiConcept(items: CreateSaleItemInput[], explicitConcept?: string): string {
    const base =
      explicitConcept?.trim() ||
      (items.length === 1 ? `Venta ${items[0]!.productName}` : `Venta ${items.length} arts`);
    return base.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Cobro Merchant OS';
  }

  private async executeCheckoutLocked(
    input: {
      items: CreateSaleItemInput[];
      payments: CreateSalePaymentLegInput[];
      customerId?: string | null;
      discountCents?: Cents;
      ownerPinForHighDiscount?: string;
      checkoutIdempotencyKey?: string;
      concept?: string;
      saveCodiPendingOffline?: boolean;
    },
    cashSessionId: string,
    saleKey: string,
  ): Promise<{
    sale: Sale;
    qrPayload?: string;
    qrString?: string;
    paymentUrl?: string;
    paymentIntentId?: string;
    codiQrId?: string | null;
    numRef?: string | null;
    concept?: string;
    expiresAt?: string;
    savedPendingOffline?: boolean;
  }> {
    const electronicLegs = input.payments.filter(
      (p) => p.method === 'CODI_QR' || p.method === 'PAYMENT_LINK',
    );
    if (electronicLegs.length > 1) {
      throw new Error('MULTIPLE_ELECTRONIC_LEGS_NOT_SUPPORTED: solo se admite un cobro electrónico por venta.');
    }
    const electronicLeg = electronicLegs[0];
    const concept = this.buildCodiConcept(input.items, input.concept);

    // For electronic legs, create external `pey` PaymentIntent BEFORE recording the pending leg.
    // Reuses deterministic idempotencyKey derived from saleKey so retries NEVER create a 2nd QR!
    let qrPayload: string | undefined;
    let paymentUrl: string | undefined;
    let paymentIntentId: string | undefined;
    let providerIntentId: string | null | undefined;
    let codiQrId: string | null | undefined;
    let numRef: string | null | undefined;
    let expiresAt: string | undefined;
    let savedPendingOffline = false;

    if (electronicLeg) {
      const idemIntent = `${saleKey}:intent`;
      if (electronicLeg.method === 'CODI_QR' && input.saveCodiPendingOffline) {
        // Explicit offline-pending capture (Section 7): saves DRAFT intent locally, NEVER marks PAID!
        paymentIntentId = portableCryptoProvider.makeId('pi_off');
        savedPendingOffline = true;
      } else if (electronicLeg.method === 'CODI_QR') {
        const res = await this.apiClient.createPeyCodiQr({
          storeId: this.storeId,
          amountCents: electronicLeg.tenderedCents,
          concept,
          expirationSeconds: 600,
          idempotencyKey: idemIntent,
        });
        paymentIntentId = res.paymentIntentId;
        providerIntentId = res.providerIntentId;
        codiQrId = res.codiQrId;
        numRef = res.numRef;
        qrPayload = res.qrString || res.qrPayload;
        expiresAt = res.expiresAt;
      } else {
        const res = await this.apiClient.createPeyPaymentLink({
          storeId: this.storeId,
          amountCents: electronicLeg.tenderedCents,
          concept,
          idempotencyKey: idemIntent,
        });
        paymentIntentId = res.paymentIntentId;
        providerIntentId = res.providerIntentId;
        paymentUrl = res.paymentUrl;
        expiresAt = res.expiresAt;
      }
    }

    const nowIso = new Date().toISOString();
    const sale = this.db.transaction(() => {
      if (electronicLeg && paymentIntentId) {
        this.db.run(
          `INSERT OR IGNORE INTO payment_intents (
            id, store_id, sale_id, receivable_id, provider, method, amount_cents,
            confirmed_amount_cents, currency, status, provider_intent_id, provider_reference,
            qr_payload, payment_url, expires_at, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, NULL, NULL, 'PEY', ?, ?, 0, 'MXN', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            paymentIntentId,
            this.storeId,
            electronicLeg.method,
            electronicLeg.tenderedCents,
            savedPendingOffline ? 'DRAFT' : 'PENDING',
            providerIntentId ?? null,
            numRef ?? paymentIntentId,
            qrPayload ?? null,
            paymentUrl ?? null,
            expiresAt ?? null,
            `local_${paymentIntentId}`,
            nowIso,
            nowIso,
          ],
        );
        if (electronicLeg.method === 'CODI_QR') {
          this.db.run(
            `INSERT OR IGNORE INTO payment_intent_reconciliation (
              payment_intent_id, store_id, codi_qr_id, num_ref, concept, expiration_seconds,
              provider_raw_response, additional_payment_count, additional_payment_total_cents,
              review_reason, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 600, NULL, 0, 0, NULL, ?, ?)`,
            [paymentIntentId, this.storeId, codiQrId ?? null, numRef ?? null, concept, nowIso, nowIso],
          );
        }
      }

      const paymentsWithIntent = input.payments.map((p) =>
        p === electronicLeg && paymentIntentId ? { ...p, paymentIntentId } : p,
      );

      const created = this.engine.createSale({
        storeId: this.storeId,
        cashSessionId,
        employeeId: this.employeeId,
        deviceId: this.deviceId,
        customerId: input.customerId ?? null,
        items: input.items,
        discountCents: input.discountCents ?? 0,
        ownerPinForHighDiscount: input.ownerPinForHighDiscount,
        payments: paymentsWithIntent,
        idempotencyKey: saleKey,
        nowIso,
      });

      if (paymentIntentId) {
        this.db.run(`UPDATE payment_intents SET sale_id = ? WHERE id = ?`, [created.id, paymentIntentId]);
      }

      return created;
    });

    return {
      sale,
      qrPayload,
      qrString: qrPayload,
      paymentUrl,
      paymentIntentId,
      codiQrId: codiQrId ?? null,
      numRef: numRef ?? null,
      concept,
      expiresAt,
      savedPendingOffline,
    };
  }

  /**
   * Queries authoritative persisted backend status for a CoDi PaymentIntent and applies
   * any newly arrived verified webhook events locally. Never fabricates payment confirmation.
   */
  async fetchCodiIntentStatus(paymentIntentId: string): Promise<PeyPaymentIntentStatusDto> {
    try {
      await this.syncAndRecoverPayments();
    } catch {
      // Proceed to direct status lookup so caller gets exact backend error if offline
    }
    return this.apiClient.getPaymentIntentStatus(paymentIntentId);
  }

  applyCashFiadoAbono(receivableId: string, amountCents: Cents) {
    const cashSessionId = this.requireOpenCashSessionId();
    return this.engine.applyReceivablePayment({
      storeId: this.storeId,
      receivableId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      cashSessionId,
      method: 'CASH',
      amountCents,
      idempotencyKey: portableCryptoProvider.makeId('abono'),
    });
  }

  cancelSale(saleId: string, ownerPin: string, reason: string) {
    const cashSessionId = this.requireOpenCashSessionId();
    return this.engine.cancelSale({
      storeId: this.storeId,
      saleId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      ownerPin,
      reason,
      idempotencyKey: portableCryptoProvider.makeId('cancel'),
    });
  }

  returnSaleItem(originalSaleId: string, saleItemId: string, returnQtyMilli: QtyMilli, reason: string) {
    const cashSessionId = this.requireOpenCashSessionId();
    return this.engine.createReturn({
      storeId: this.storeId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      originalSaleId,
      items: [{ saleItemId, returnQtyMilli }],
      refundMethod: 'CASH',
      reason,
      idempotencyKey: portableCryptoProvider.makeId('ret'),
    });
  }

  recordMerma(productId: string, qtyDeltaMilli: QtyMilli, reason: string) {
    this.engine.recordStockAdjustmentOrMerma({
      storeId: this.storeId,
      productId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      type: 'SHRINKAGE_MERMA',
      qtyDeltaMilli,
      reason,
      idempotencyKey: portableCryptoProvider.makeId('merma'),
    });
  }

  recordManualStockAdjustment(productId: string, qtyDeltaMilli: QtyMilli, reason: string, ownerPin: string) {
    this.engine.recordStockAdjustmentOrMerma({
      storeId: this.storeId,
      productId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      type: 'MANUAL_ADJUSTMENT',
      qtyDeltaMilli,
      reason,
      ownerPin,
      idempotencyKey: portableCryptoProvider.makeId('adj'),
    });
  }

  createPendingPurchase(supplierId: string, productId: string, qtyMilli: QtyMilli, unitCostCents: Cents) {
    return this.engine.createPendingPurchase({
      storeId: this.storeId,
      supplierId,
      items: [{ productId, qtyMilli, unitCostCents }],
      deviceId: this.deviceId,
      idempotencyKey: portableCryptoProvider.makeId('pur'),
    });
  }

  receivePurchase(purchaseId: string, paidFromCashCents: Cents) {
    const cashSessionId = paidFromCashCents > 0 ? this.requireOpenCashSessionId() : null;
    this.engine.receivePurchase({
      storeId: this.storeId,
      purchaseId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      cashSessionId,
      paidFromCashCents,
      idempotencyKey: portableCryptoProvider.makeId('gr'),
    });
  }

  recordCashEntry(amountCents: Cents, reason: string) {
    const cashSessionId = this.requireOpenCashSessionId();
    this.engine.recordCashEntry({
      storeId: this.storeId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      amountCents,
      reason,
      idempotencyKey: portableCryptoProvider.makeId('cin'),
    });
  }

  recordExpense(amountCents: Cents, reason: string) {
    const cashSessionId = this.requireOpenCashSessionId();
    this.engine.recordCashExpenseOrWithdrawal({
      storeId: this.storeId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      type: 'EXPENSE',
      amountCents,
      reason,
      idempotencyKey: portableCryptoProvider.makeId('exp'),
    });
  }

  recordWithdrawal(amountCents: Cents, reason: string, ownerPin: string) {
    const cashSessionId = this.requireOpenCashSessionId();
    this.engine.recordCashExpenseOrWithdrawal({
      storeId: this.storeId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      type: 'CASH_WITHDRAWAL',
      amountCents,
      reason,
      ownerPin,
      idempotencyKey: portableCryptoProvider.makeId('wdr'),
    });
  }

  closeCashSession(countedCashCents: Cents) {
    const cashSessionId = this.requireOpenCashSessionId();
    return this.engine.closeCashSession({
      storeId: this.storeId,
      cashSessionId,
      employeeId: this.employeeId,
      deviceId: this.deviceId,
      countedCashCents,
      idempotencyKey: portableCryptoProvider.makeId('close'),
    });
  }

  /**
   * Syncs outbox first so server holds the receivable, then creates a linked `pey` payment link
   * that automatically liquidates the Fiado on both server and mobile upon webhook confirmation!
   */
  async createFiadoPaymentLink(receivableId: string, amountCents: Cents): Promise<{ paymentUrl: string; paymentIntentId: string }> {
    await this.worker.flushOnce();
    const idem = `fiado_lnk_${receivableId}_${amountCents}`;
    const res = await this.apiClient.createPeyPaymentLink({
      storeId: this.storeId,
      receivableId,
      amountCents,
      concept: `Liquidación Fiado ${receivableId}`,
      idempotencyKey: idem,
    });
    const nowIso = new Date().toISOString();
    this.db.run(
      `INSERT OR IGNORE INTO payment_intents (
        id, store_id, sale_id, receivable_id, provider, method, amount_cents,
        confirmed_amount_cents, currency, status, provider_intent_id, provider_reference,
        qr_payload, payment_url, expires_at, idempotency_key, created_at, updated_at
      ) VALUES (?, ?, NULL, ?, 'PEY', 'PAYMENT_LINK', ?, 0, 'MXN', 'PENDING', ?, ?, NULL, ?, ?, ?, ?, ?)`,
      [
        res.paymentIntentId,
        this.storeId,
        receivableId,
        amountCents,
        res.providerIntentId,
        res.paymentIntentId,
        res.paymentUrl,
        res.expiresAt,
        `local_${res.paymentIntentId}`,
        nowIso,
        nowIso,
      ],
    );
    return { paymentUrl: res.paymentUrl, paymentIntentId: res.paymentIntentId };
  }

  async transferDeviceLeaseToSelf(): Promise<{ storeId: string; previousDeviceId: string; primaryDeviceId: string }> {
    return this.apiClient.transferPrimaryDevice(this.storeId, this.deviceId);
  }

  /**
   * Restores ALL 15 replicated store tables from server onto a fresh/replacement device using
   * deterministic cursor pagination. Interrupted restores can safely resume from `resumeCursor`
   * without duplicating records or losing financial ledger fidelity.
   */
  async restoreFromServer(options?: {
    pageSize?: number;
    resumeCursor?: string | null;
    maxPages?: number;
  }): Promise<{
    restoredSales: number;
    restoredReceivables: number;
    restoredProducts: number;
    pagesFetched: number;
    nextCursor: string | null;
    hasMore: boolean;
    lastPaymentEventSeq: number;
  }> {
    let cursor: string | null = options?.resumeCursor ?? null;
    let hasMore = true;
    let pagesFetched = 0;
    let restoredSales = 0;
    let restoredReceivables = 0;
    let restoredProducts = 0;
    let lastPaymentEventSeq = 0;
    const maxPages = options?.maxPages ?? 10_000;
    const localOwner = this.db.get<{ owner_id: string }>(`SELECT owner_id FROM stores WHERE id = ?`, [this.storeId]);

    while (hasMore && pagesFetched < maxPages) {
      const snap = await this.apiClient.fetchRestoreSnapshot(this.storeId, {
        cursor,
        limit: options?.pageSize,
      });
      pagesFetched++;
      const now = snap.snapshotAt ?? new Date().toISOString();
      lastPaymentEventSeq = Math.max(lastPaymentEventSeq, snap.lastPaymentEventSeq ?? 0);

      this.db.transaction(() => {
        // 1. Employees (preserve original employee IDs for audit integrity)
        for (const e of snap.employees ?? []) {
          this.db.run(
            `INSERT INTO employees (id, store_id, full_name, role, active, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = excluded.active`,
            [e.id as string, this.storeId, e.full_name as string, e.role as string, (e.active as number) ?? 1, (e.created_at as string) ?? now],
          );
        }

        // 2. Suppliers
        for (const sup of snap.suppliers ?? []) {
          this.db.run(
            `INSERT INTO suppliers (id, store_id, name, phone, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone, notes = excluded.notes`,
            [sup.id as string, this.storeId, sup.name as string, (sup.phone as string | null) ?? null, (sup.notes as string | null) ?? null, (sup.created_at as string) ?? now],
          );
        }

        // 3. Customers
        for (const c of snap.customers ?? []) {
          this.db.run(
            `INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, phone = excluded.phone, credit_limit_cents = excluded.credit_limit_cents, active = excluded.active`,
            [c.id as string, this.storeId, c.full_name as string, c.phone as string, c.credit_limit_cents as number, (c.active as number) ?? 1, (c.created_at as string) ?? now],
          );
        }

        // 4. Products (update stock/cost/price on resume instead of ignoring stale rows!)
        for (const p of snap.products ?? []) {
          this.db.run(
            `INSERT INTO products (
              id, store_id, sku, barcode, name, unit, price_cents, cost_cents,
              stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              sku = excluded.sku, barcode = excluded.barcode, name = excluded.name,
              price_cents = excluded.price_cents, cost_cents = excluded.cost_cents,
              stock_qty_milli = excluded.stock_qty_milli, min_stock_milli = excluded.min_stock_milli,
              is_unknown_manual = excluded.is_unknown_manual, active = excluded.active`,
            [
              p.id as string,
              this.storeId,
              (p.sku as string | null) ?? null,
              (p.barcode as string | null) ?? null,
              p.name as string,
              p.unit as string,
              (p.price_cents as number | null) ?? null,
              (p.cost_cents as number | null) ?? null,
              (p.stock_qty_milli as number) ?? 0,
              (p.min_stock_milli as number) ?? 0,
              (p.is_unknown_manual as number) ?? 0,
              (p.active as number) ?? 1,
              (p.created_at as string) ?? now,
            ],
          );
        }

        // 5. Cash Sessions: prune any untouched zero-float local bootstrap session before applying server sessions
        if ((snap.cashSessions ?? []).length > 0) {
          const serverCsIds = new Set((snap.cashSessions ?? []).map((cs) => cs.id as string));
          const localOpenSessions = this.db.all<{ id: string; opening_float_cents: number }>(
            `SELECT id, opening_float_cents FROM cash_sessions WHERE store_id = ? AND status = 'OPEN'`,
            [this.storeId],
          );
          for (const localCs of localOpenSessions) {
            if (!serverCsIds.has(localCs.id) && localCs.opening_float_cents === 0) {
              const salesCnt = this.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM sales WHERE cash_session_id = ?`, [localCs.id])?.cnt ?? 0;
              const nonOpenMovCnt = this.db.get<{ cnt: number }>(
                `SELECT COUNT(*) AS cnt FROM cash_movements WHERE cash_session_id = ? AND type != 'OPENING_FLOAT'`,
                [localCs.id],
              )?.cnt ?? 0;
              if (salesCnt === 0 && nonOpenMovCnt === 0) {
                this.db.run(`DELETE FROM cash_movements WHERE cash_session_id = ?`, [localCs.id]);
                this.db.run(`DELETE FROM outbox_events WHERE aggregate_type = 'CashSession' AND aggregate_id = ? AND sync_state = 'PENDING_SYNC'`, [localCs.id]);
                this.db.run(`DELETE FROM cash_sessions WHERE id = ?`, [localCs.id]);
              }
            }
          }
        }
        for (const cs of snap.cashSessions ?? []) {
          const openedBy = (cs.opened_by_employee_id as string | null) ?? this.employeeId;
          const closedBy = (cs.closed_by_employee_id as string | null) ?? null;
          this.db.run(
            `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Empleado Restaurado', 'OWNER', 1, ?)`,
            [openedBy, this.storeId, now],
          );
          if (closedBy) {
            this.db.run(
              `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Empleado Restaurado', 'OWNER', 1, ?)`,
              [closedBy, this.storeId, now],
            );
          }
          this.db.run(
            `INSERT INTO cash_sessions (
              id, store_id, opened_by_employee_id, closed_by_employee_id, status,
              opening_float_cents, expected_cash_cents, counted_cash_cents, difference_cents, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              closed_by_employee_id = excluded.closed_by_employee_id,
              status = excluded.status,
              expected_cash_cents = excluded.expected_cash_cents,
              counted_cash_cents = excluded.counted_cash_cents,
              difference_cents = excluded.difference_cents,
              closed_at = excluded.closed_at`,
            [
              cs.id as string,
              this.storeId,
              openedBy,
              closedBy,
              cs.status as string,
              cs.opening_float_cents as number,
              cs.expected_cash_cents as number,
              (cs.counted_cash_cents as number | null) ?? null,
              (cs.difference_cents as number | null) ?? null,
              (cs.opened_at as string) ?? now,
              (cs.closed_at as string | null) ?? null,
            ],
          );
        }

        // 6. Sales (preserves employee_id, original_sale_id, status, paid_cents, amount_due_cents)
        for (const s of snap.sales ?? []) {
          const empId = (s.employee_id as string | null) ?? this.employeeId;
          this.db.run(
            `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Empleado Restaurado', 'OWNER', 1, ?)`,
            [empId, this.storeId, now],
          );
          const voidedOwnerId = s.voided_by_owner_id ? (localOwner?.owner_id ?? null) : null;
          this.db.run(
            `INSERT INTO sales (
              id, store_id, cash_session_id, employee_id, customer_id, original_sale_id,
              kind, status, sync_state, subtotal_cents, discount_cents, total_cents,
              paid_cents, change_cents, overpayment_cents, amount_due_cents, voided_by_owner_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              status = excluded.status,
              sync_state = excluded.sync_state,
              paid_cents = excluded.paid_cents,
              amount_due_cents = excluded.amount_due_cents,
              voided_by_owner_id = excluded.voided_by_owner_id`,
            [
              s.id as string,
              this.storeId,
              s.cash_session_id as string,
              empId,
              (s.customer_id as string | null) ?? null,
              (s.original_sale_id as string | null) ?? null,
              s.kind as string,
              s.status as string,
              (s.sync_state as string) ?? 'SYNCED',
              s.subtotal_cents as number,
              s.discount_cents as number,
              s.total_cents as number,
              s.paid_cents as number,
              s.change_cents as number,
              s.overpayment_cents as number,
              s.amount_due_cents as number,
              voidedOwnerId,
              (s.created_at as string) ?? now,
            ],
          );
        }

        // 7. Sale Items (preserves unit_cost_cents_snapshot for accurate COGS & profit!)
        for (const si of snap.saleItems ?? []) {
          this.db.run(
            `INSERT OR IGNORE INTO sale_items (
              id, sale_id, product_id, product_name_snapshot, barcode_snapshot,
              qty_milli, unit_price_cents, unit_cost_cents_snapshot, line_total_cents
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              si.id as string,
              si.sale_id as string,
              (si.product_id as string | null) ?? null,
              si.product_name_snapshot as string,
              (si.barcode_snapshot as string | null) ?? null,
              si.qty_milli as number,
              si.unit_price_cents as number,
              (si.unit_cost_cents_snapshot as number | null) ?? null,
              si.line_total_cents as number,
            ],
          );
        }

        // 8. Receivables
        for (const r of snap.receivables ?? []) {
          this.db.run(
            `INSERT INTO receivables (
              id, store_id, customer_id, sale_id, principal_cents, balance_cents, status, due_date, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET balance_cents = excluded.balance_cents, status = excluded.status`,
            [
              r.id as string,
              this.storeId,
              r.customer_id as string,
              (r.sale_id as string | null) ?? null,
              r.principal_cents as number,
              r.balance_cents as number,
              r.status as string,
              (r.due_date as string | null) ?? null,
              (r.created_at as string) ?? now,
            ],
          );
        }

        // 9. Payment Intents
        for (const pi of snap.paymentIntents ?? []) {
          this.db.run(
            `INSERT INTO payment_intents (
              id, store_id, sale_id, receivable_id, provider, method, amount_cents,
              confirmed_amount_cents, currency, status, provider_intent_id, provider_reference,
              qr_payload, payment_url, expires_at, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              status = excluded.status,
              confirmed_amount_cents = excluded.confirmed_amount_cents,
              updated_at = excluded.updated_at`,
            [
              pi.id as string,
              this.storeId,
              (pi.sale_id as string | null) ?? null,
              (pi.receivable_id as string | null) ?? null,
              pi.provider as string,
              pi.method as string,
              pi.amount_cents as number,
              (pi.confirmed_amount_cents as number) ?? 0,
              (pi.currency as string) ?? 'MXN',
              pi.status as string,
              (pi.provider_intent_id as string | null) ?? null,
              (pi.provider_reference as string | null) ?? null,
              (pi.qr_payload as string | null) ?? null,
              (pi.payment_url as string | null) ?? null,
              (pi.expires_at as string | null) ?? null,
              pi.idempotency_key as string,
              (pi.created_at as string) ?? now,
              (pi.updated_at as string) ?? now,
            ],
          );
        }

        // 10. Payment Legs
        for (const pl of snap.paymentLegs ?? []) {
          this.db.run(
            `INSERT INTO payment_legs (
              id, sale_id, payment_intent_id, cash_session_id, method,
              tendered_cents, applied_cents, change_cents, overpayment_cents,
              status, provider_evidence_id, sync_state, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              status = excluded.status,
              provider_evidence_id = excluded.provider_evidence_id,
              sync_state = excluded.sync_state`,
            [
              pl.id as string,
              pl.sale_id as string,
              (pl.payment_intent_id as string | null) ?? null,
              (pl.cash_session_id as string | null) ?? null,
              pl.method as string,
              pl.tendered_cents as number,
              pl.applied_cents as number,
              (pl.change_cents as number) ?? 0,
              (pl.overpayment_cents as number) ?? 0,
              pl.status as string,
              (pl.provider_evidence_id as string | null) ?? null,
              (pl.sync_state as string) ?? 'SYNCED',
              pl.idempotency_key as string,
              (pl.created_at as string) ?? now,
            ],
          );
        }

        // 11. Receivable Entries
        for (const re of snap.receivableEntries ?? []) {
          this.db.run(
            `INSERT OR IGNORE INTO receivable_entries (
              id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              re.id as string,
              re.receivable_id as string,
              (re.payment_intent_id as string | null) ?? null,
              (re.payment_leg_id as string | null) ?? null,
              re.type as string,
              re.amount_cents as number,
              re.idempotency_key as string,
              re.reference_id as string,
              (re.created_at as string) ?? now,
            ],
          );
        }

        // 12. Cash Movements
        for (const cm of snap.cashMovements ?? []) {
          const empId = (cm.employee_id as string | null) ?? this.employeeId;
          this.db.run(
            `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Empleado Restaurado', 'OWNER', 1, ?)`,
            [empId, this.storeId, now],
          );
          this.db.run(
            `INSERT OR IGNORE INTO cash_movements (
              id, cash_session_id, store_id, employee_id, type, amount_cents,
              reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)`,
            [
              cm.id as string,
              cm.cash_session_id as string,
              this.storeId,
              empId,
              cm.type as string,
              cm.amount_cents as number,
              cm.reason as string,
              cm.reference_id as string,
              cm.idempotency_key as string,
              (cm.created_at as string) ?? now,
            ],
          );
        }

        // 13. Stock Movements
        for (const sm of snap.stockMovements ?? []) {
          const empId = (sm.employee_id as string | null) ?? this.employeeId;
          this.db.run(
            `INSERT OR IGNORE INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, 'Empleado Restaurado', 'OWNER', 1, ?)`,
            [empId, this.storeId, now],
          );
          this.db.run(
            `INSERT OR IGNORE INTO stock_movements (
              id, store_id, product_id, employee_id, type, qty_delta_milli,
              unit_cost_cents_snapshot, reason, reference_id, idempotency_key, sync_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)`,
            [
              sm.id as string,
              this.storeId,
              sm.product_id as string,
              empId,
              sm.type as string,
              sm.qty_delta_milli as number,
              (sm.unit_cost_cents_snapshot as number | null) ?? null,
              sm.reason as string,
              sm.reference_id as string,
              sm.idempotency_key as string,
              (sm.created_at as string) ?? now,
            ],
          );
        }

        // 14. Purchases
        for (const pur of snap.purchases ?? []) {
          this.db.run(
            `INSERT INTO purchases (id, store_id, supplier_id, status, total_cents, paid_cents, received_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET status = excluded.status, paid_cents = excluded.paid_cents, received_at = excluded.received_at`,
            [
              pur.id as string,
              this.storeId,
              pur.supplier_id as string,
              pur.status as string,
              pur.total_cents as number,
              (pur.paid_cents as number) ?? 0,
              (pur.received_at as string | null) ?? null,
              (pur.created_at as string) ?? now,
            ],
          );
        }

        // 15. Purchase Items
        for (const pi of snap.purchaseItems ?? []) {
          this.db.run(
            `INSERT OR IGNORE INTO purchase_items (id, purchase_id, product_id, qty_milli, unit_cost_cents, line_total_cents)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              pi.id as string,
              pi.purchase_id as string,
              pi.product_id as string,
              pi.qty_milli as number,
              pi.unit_cost_cents as number,
              pi.line_total_cents as number,
            ],
          );
        }

        if (snap.lastPaymentEventSeq > 0) {
          this.setLastPaymentEventSeq(snap.lastPaymentEventSeq);
        }
      });

      restoredSales += (snap.sales ?? []).length;
      restoredReceivables += (snap.receivables ?? []).length;
      restoredProducts += (snap.products ?? []).length;
      cursor = snap.nextCursor;
      hasMore = Boolean(snap.hasMore && snap.nextCursor);
    }

    return {
      restoredSales,
      restoredReceivables,
      restoredProducts,
      pagesFetched,
      nextCursor: cursor,
      hasMore,
      lastPaymentEventSeq,
    };
  }

  /**
   * Flushes local transactional outbox AND recovers external `pey` confirmations using a
   * SQLite-persisted cursor (`sync_checkpoints`) — strictly idempotent across app restarts
   * and settles BOTH Sales AND Fiado Receivables!
   */
  async syncAndRecoverPayments(): Promise<{ synced: number; recoveredPayments: number; conflicts: number }> {
    const outboxRes = await this.worker.flushOnce();
    let recoveredPayments = 0;

    try {
      const sinceSeq = this.getLastPaymentEventSeq();
      const events = await this.apiClient.fetchRecoverablePaymentEvents(this.storeId, sinceSeq);
      for (const ev of events) {
        this.db.transaction(() => {
          const localIntent = this.db.get<{
            id: string;
            sale_id: string | null;
            receivable_id: string | null;
            amount_cents: number;
            status: string;
          }>(`SELECT id, sale_id, receivable_id, amount_cents, status FROM payment_intents WHERE id = ?`, [
            ev.payment_intent_id,
          ]);

          const alreadyConfirmed = localIntent?.status === 'CONFIRMED';

          // Additional real payment on an already-confirmed QR: record reconciliation alert, NEVER double-count sale!
          if (ev.new_status === 'ADDITIONAL_PAYMENT_REVIEW') {
            const reviewReason = `Pago adicional recibido (tx=${ev.provider_transaction_id ?? 'N/A'}) por ${ev.confirmed_amount_cents} centavos; requiere conciliación.`;
            this.db.run(
              `INSERT INTO payment_intent_reconciliation (
                payment_intent_id, store_id, codi_qr_id, num_ref, concept,
                additional_payment_count, additional_payment_total_cents, review_reason, created_at, updated_at
              ) VALUES (?, ?, NULL, NULL, 'Cobro CoDi', 1, ?, ?, ?, ?)
              ON CONFLICT(payment_intent_id) DO UPDATE SET
                additional_payment_count = payment_intent_reconciliation.additional_payment_count + 1,
                additional_payment_total_cents = payment_intent_reconciliation.additional_payment_total_cents + excluded.additional_payment_total_cents,
                review_reason = excluded.review_reason,
                updated_at = excluded.updated_at`,
              [ev.payment_intent_id, this.storeId, ev.confirmed_amount_cents, reviewReason, ev.created_at, ev.created_at],
            );
            this.setLastPaymentEventSeq(ev.seq);
            recoveredPayments += 1;
            return;
          }

          this.db.run(
            `UPDATE payment_intents SET status = ?, confirmed_amount_cents = ?, updated_at = ? WHERE id = ?`,
            [ev.new_status, ev.confirmed_amount_cents, ev.created_at, ev.payment_intent_id],
          );

          if (ev.new_status === 'CONFIRMED' && !alreadyConfirmed) {
            this.db.run(
              `UPDATE payment_legs
               SET status = 'CONFIRMED', provider_evidence_id = ?, sync_state = 'CONFIRMED'
               WHERE payment_intent_id = ?`,
              [ev.provider_transaction_id, ev.payment_intent_id],
            );

            // Settle linked Sale (never resurrect CANCELLED sales, recompute paid_cents idempotently!)
            const targetSaleId = ev.sale_id ?? localIntent?.sale_id ?? null;
            if (targetSaleId) {
              const sale = this.db.get<{ total_cents: number; status: string }>(
                `SELECT total_cents, status FROM sales WHERE id = ?`,
                [targetSaleId],
              );
              if (sale && sale.status !== 'CANCELLED') {
                const legSum = this.db.get<{ total: number }>(
                  `SELECT COALESCE(SUM(applied_cents), 0) AS total FROM payment_legs
                   WHERE sale_id = ? AND method != 'FIADO' AND status = 'CONFIRMED'`,
                  [targetSaleId],
                );
                const fiadoPaid = this.db.get<{ total: number }>(
                  `SELECT COALESCE(SUM(ABS(re.amount_cents)), 0) AS total
                   FROM receivable_entries re JOIN receivables r ON r.id = re.receivable_id
                   WHERE r.sale_id = ? AND re.type = 'PAYMENT'`,
                  [targetSaleId],
                );
                const recomputedPaid = Math.min(sale.total_cents, (legSum?.total ?? 0) + (fiadoPaid?.total ?? 0));
                const nextDue = sale.total_cents - recomputedPaid;
                this.db.run(
                  `UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ?, sync_state = 'CONFIRMED' WHERE id = ?`,
                  [recomputedPaid, nextDue, nextDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID', targetSaleId],
                );
              }
            }

            // Settle linked Fiado Receivable idempotently!
            const targetRecId = ev.receivable_id ?? localIntent?.receivable_id ?? null;
            if (targetRecId) {
              const rec = this.db.get<{ id: string; sale_id: string | null; balance_cents: number; status: string }>(
                `SELECT id, sale_id, balance_cents, status FROM receivables WHERE id = ?`,
                [targetRecId],
              );
              const entryKey = `pey_rec_evt:${ev.seq}:${ev.payment_intent_id}`;
              const dupEntry = this.db.get<{ id: string }>(
                `SELECT id FROM receivable_entries WHERE idempotency_key = ?`,
                [entryKey],
              );
              if (rec && rec.balance_cents > 0 && rec.status !== 'CANCELLED' && !dupEntry) {
                const applied = Math.min(rec.balance_cents, ev.confirmed_amount_cents);
                const newBal = rec.balance_cents - applied;
                this.db.run(`UPDATE receivables SET balance_cents = ?, status = ? WHERE id = ?`, [
                  newBal,
                  newBal === 0 ? 'PAID' : 'PARTIALLY_PAID',
                  rec.id,
                ]);
                this.db.run(
                  `INSERT INTO receivable_entries (
                    id, receivable_id, payment_intent_id, payment_leg_id, type, amount_cents, idempotency_key, reference_id, created_at
                  ) VALUES (?, ?, ?, NULL, 'PAYMENT', ?, ?, ?, ?)`,
                  [
                    portableCryptoProvider.makeId('re'),
                    rec.id,
                    ev.payment_intent_id,
                    -applied,
                    entryKey,
                    ev.provider_transaction_id ?? ev.payment_intent_id,
                    ev.created_at,
                  ],
                );
                if (rec.sale_id) {
                  const sale = this.db.get<{ total_cents: number; paid_cents: number; status: string }>(
                    `SELECT total_cents, paid_cents, status FROM sales WHERE id = ?`,
                    [rec.sale_id],
                  );
                  if (sale && sale.status !== 'CANCELLED') {
                    const nextPaid = Math.min(sale.total_cents, sale.paid_cents + applied);
                    const nextDue = sale.total_cents - nextPaid;
                    this.db.run(`UPDATE sales SET paid_cents = ?, amount_due_cents = ?, status = ? WHERE id = ?`, [
                      nextPaid,
                      nextDue,
                      nextDue === 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID',
                      rec.sale_id,
                    ]);
                  }
                }
              }
            }

            recoveredPayments++;
          }

          this.setLastPaymentEventSeq(ev.seq);
        });
      }
    } catch {
      // Remain offline safely — never fake confirmation
    }

    return { synced: outboxRes.synced, recoveredPayments, conflicts: outboxRes.conflicts };
  }

  getSnapshot(): MobileSnapshot {
    const store = this.db.get<{ name: string }>(`SELECT name FROM stores WHERE id = ?`, [this.storeId]);
    const openCs = this.db.get<{ id: string }>(
      `SELECT id FROM cash_sessions WHERE store_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1`,
      [this.storeId],
    );
    const pendingOutbox = this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM outbox_events WHERE store_id = ? AND sync_state = 'PENDING_SYNC'`,
      [this.storeId],
    );
    const conflict = this.db.get<{ last_error: string }>(
      `SELECT last_error FROM outbox_events WHERE store_id = ? AND sync_state = 'FAILED_CONFLICT' ORDER BY created_at DESC LIMIT 1`,
      [this.storeId],
    );
    const pendingElec = this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM payment_legs pl JOIN sales s ON s.id = pl.sale_id
       WHERE s.store_id = ? AND pl.status = 'PENDING_PAYMENT_CONFIRMATION'`,
      [this.storeId],
    );

    const products = this.db
      .all<{
        id: string;
        sku: string | null;
        name: string;
        barcode: string | null;
        price_cents: number | null;
        cost_cents: number | null;
        stock_qty_milli: number;
      }>(`SELECT id, sku, name, barcode, price_cents, cost_cents, stock_qty_milli FROM products WHERE store_id = ? AND active = 1 ORDER BY created_at DESC`, [this.storeId])
      .map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        barcode: p.barcode,
        priceCents: p.price_cents,
        costCents: p.cost_cents,
        stockQtyMilli: p.stock_qty_milli,
      }));

    const cashMovements = this.db
      .all<{
        id: string;
        type: string;
        amount_cents: number;
        reason: string;
        created_at: string;
      }>(
        `SELECT id, type, amount_cents, reason, created_at
         FROM cash_movements
         WHERE store_id = ?
         ORDER BY created_at DESC LIMIT 20`,
        [this.storeId],
      )
      .map((cm) => ({
        id: cm.id,
        type: cm.type,
        amountCents: cm.amount_cents,
        reason: cm.reason,
        createdAt: cm.created_at,
      }));

    const customers = this.db
      .all<{ id: string; full_name: string; phone: string; credit_limit_cents: number }>(
        `SELECT id, full_name, phone, credit_limit_cents FROM customers WHERE store_id = ? AND active = 1`,
        [this.storeId],
      )
      .map((c) => ({
        id: c.id,
        fullName: c.full_name,
        phone: c.phone,
        creditLimitCents: c.credit_limit_cents,
      }));

    const fiados = this.db
      .all<{
        id: string;
        customer_id: string;
        full_name: string;
        phone: string;
        balance_cents: number;
        status: string;
      }>(
        `SELECT r.id, r.customer_id, c.full_name, c.phone, r.balance_cents, r.status
         FROM receivables r JOIN customers c ON c.id = r.customer_id
         WHERE r.store_id = ? AND r.status IN ('OPEN', 'PARTIALLY_PAID')
         ORDER BY r.created_at DESC`,
        [this.storeId],
      )
      .map((r) => ({
        receivableId: r.id,
        customerId: r.customer_id,
        customerName: r.full_name,
        customerPhone: r.phone,
        balanceCents: r.balance_cents,
        status: r.status,
      }));

    const saleRows = this.db.all<{
      id: string;
      kind: 'SALE' | 'RETURN';
      status: string;
      sync_state: SyncState;
      total_cents: number;
      paid_cents: number;
      amount_due_cents: number;
      original_sale_id: string | null;
      created_at: string;
    }>(`SELECT * FROM sales WHERE store_id = ? ORDER BY created_at DESC LIMIT 30`, [this.storeId]);

    // Single batched query eliminates N+1 per-sale SQL queries!
    const itemsBySaleId = new Map<
      string,
      Array<{ id: string; productName: string; qtyMilli: QtyMilli; unitPriceCents: Cents }>
    >();
    if (saleRows.length > 0) {
      const placeholders = saleRows.map(() => '?').join(', ');
      const allSaleItems = this.db.all<{
        id: string;
        sale_id: string;
        product_name_snapshot: string;
        qty_milli: number;
        unit_price_cents: number;
      }>(
        `SELECT id, sale_id, product_name_snapshot, qty_milli, unit_price_cents
         FROM sale_items WHERE sale_id IN (${placeholders})`,
        saleRows.map((s) => s.id),
      );
      for (const item of allSaleItems) {
        const list = itemsBySaleId.get(item.sale_id) ?? [];
        list.push({
          id: item.id,
          productName: item.product_name_snapshot,
          qtyMilli: item.qty_milli,
          unitPriceCents: item.unit_price_cents,
        });
        itemsBySaleId.set(item.sale_id, list);
      }
    }

    const sales = saleRows.map((s) => ({
      id: s.id,
      kind: s.kind,
      status: s.status,
      syncState: s.sync_state,
      totalCents: s.total_cents,
      paidCents: s.paid_cents,
      amountDueCents: s.amount_due_cents,
      originalSaleId: s.original_sale_id,
      createdAt: s.created_at,
      items: itemsBySaleId.get(s.id) ?? [],
    }));

    const suppliers = this.db
      .all<{ id: string; name: string; phone: string | null }>(`SELECT id, name, phone FROM suppliers WHERE store_id = ?`, [this.storeId]);

    const purchases = this.db
      .all<{ id: string; supplier_name: string; status: string; total_cents: number; created_at: string }>(
        `SELECT p.id, s.name AS supplier_name, p.status, p.total_cents, p.created_at
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.store_id = ? ORDER BY p.created_at DESC`,
        [this.storeId],
      )
      .map((p) => ({
        id: p.id,
        supplierName: p.supplier_name,
        status: p.status,
        totalCents: p.total_cents,
        createdAt: p.created_at,
      }));

    const pendingOutboxCount = pendingOutbox?.cnt ?? 0;
    const pendingElectronicCount = pendingElec?.cnt ?? 0;
    const syncState: SyncState =
      pendingElectronicCount > 0
        ? 'PENDING_PAYMENT_CONFIRMATION'
        : pendingOutboxCount > 0
          ? 'PENDING_SYNC'
          : 'SYNCED';

    return {
      storeId: this.storeId,
      storeName: store?.name ?? 'Mi Comercio',
      activeCashSessionId: openCs?.id ?? null,
      pendingOutboxCount,
      pendingElectronicCount,
      conflictMessage: conflict?.last_error ?? null,
      syncState,
      summary: this.engine.getFinancialSummary(this.storeId, openCs?.id),
      products,
      cashMovements,
      customers,
      fiados,
      sales,
      suppliers,
      purchases,
    };
  }
}
