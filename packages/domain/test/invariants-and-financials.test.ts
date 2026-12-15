import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NodeSqliteExecutor,
  StoreEngine,
  hashOwnerPin,
  parseMxnStringToCents,
  formatMxn,
  computeLineCents,
  nodeCryptoProvider,
  DomainInvariantError,
} from '../src/index.ts';

function seedStore(db: NodeSqliteExecutor) {
  const pinHash = hashOwnerPin('1234');
  const now = '2026-12-15T08:00:00.000Z';
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Carlos Dueño', '5511223344', 'carlos@tienda.mx', ?, ?)`, [pinHash, now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_1', 'own_1', 'Ferretería Carlos', 'MXN', 'dev_primary', 'CARC850101ABC', '012180001234567890', ?)`, [now]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_1', 'str_1', 'Luis Cajero', 'CASHIER', 1, ?)`, [now]);
  db.run(`INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at) VALUES ('cus_1', 'str_1', 'Doña Mari', '5599887766', 100000, 1, ?)`, [now]);
  db.run(`INSERT INTO suppliers (id, store_id, name, phone, notes, created_at) VALUES ('sup_1', 'str_1', 'Distribuidora Centro', '5512340000', NULL, ?)`, [now]);
  db.run(`INSERT INTO products (id, store_id, sku, barcode, name, unit, price_cents, cost_cents, stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at) VALUES ('prd_a', 'str_1', 'SKU-A', '750100000001', 'Martillo', 'UNIT', 15000, 9000, 10000, 2000, 0, 1, ?)`, [now]);
  db.run(`INSERT INTO products (id, store_id, sku, barcode, name, unit, price_cents, cost_cents, stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at) VALUES ('prd_b', 'str_1', 'SKU-B', '750100000002', 'Taladro', 'UNIT', 50000, 32000, 5000, 1000, 0, 1, ?)`, [now]);
}

test('Integer centavos money parsing & line math has zero float precision errors', () => {
  assert.equal(parseMxnStringToCents('150.50'), 15050);
  assert.equal(parseMxnStringToCents('0.10') + parseMxnStringToCents('0.20'), 30);
  assert.equal(computeLineCents(1999, 1500), 2999); // $19.99 * 1.5 kg = $29.985 -> $29.99 half-up
  assert.equal(formatMxn(132000), '$1,320.00 MXN');
});

test('Worked financial example separates sales, collections, receivables, COGS, expenses, withdrawals & profit', () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  seedStore(db);
  const engine = new StoreEngine(db, nodeCryptoProvider);

  // Opening float: $1,000.00
  const cs = engine.openCashSession({
    storeId: 'str_1',
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    openingFloatCents: 100000,
    idempotencyKey: 'open_1',
  });

  // Sale #1: 2x Martillo @ $150 (cost $90) = $300 Cash
  const s1 = engine.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    items: [{ productId: 'prd_a', qtyMilli: 2000, unitPriceCents: 15000 }],
    payments: [{ method: 'CASH', tenderedCents: 50000 }], // Tendered $500 -> $200 change
    idempotencyKey: 'sale_1',
  });
  assert.equal(s1.status, 'FULLY_PAID');
  assert.equal(s1.changeCents, 20000);
  assert.equal(s1.paidCents, 30000);
  assert.equal(s1.amountDueCents, 0);

  // Sale #2: 1x Taladro @ $500 (cost $320) = $200 Cash + $300 Fiado (Invariant #2: NOT FULLY_PAID while Fiado open!)
  const s2 = engine.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    customerId: 'cus_1',
    items: [{ productId: 'prd_b', qtyMilli: 1000, unitPriceCents: 50000 }],
    payments: [
      { method: 'CASH', tenderedCents: 20000 },
      { method: 'FIADO', tenderedCents: 30000 },
    ],
    idempotencyKey: 'sale_2',
  });
  assert.equal(s2.status, 'PARTIALLY_PAID');
  assert.equal(s2.paidCents, 20000);
  assert.equal(s2.amountDueCents, 30000);

  // Apply $100 Cash Fiado Abono twice with same idempotencyKey (Invariant #4: applied strictly once!)
  const rec = db.get<{ id: string }>(`SELECT id FROM receivables WHERE sale_id = ?`, [s2.id])!;
  const abono1 = engine.applyReceivablePayment({
    storeId: 'str_1',
    receivableId: rec.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    cashSessionId: cs.id,
    method: 'CASH',
    amountCents: 10000,
    idempotencyKey: 'abono_1',
  });
  const abonoDup = engine.applyReceivablePayment({
    storeId: 'str_1',
    receivableId: rec.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    cashSessionId: cs.id,
    method: 'CASH',
    amountCents: 10000,
    idempotencyKey: 'abono_1',
  });
  assert.equal(abono1.applied, true);
  assert.equal(abono1.newBalanceCents, 20000);
  assert.equal(abonoDup.applied, false);
  assert.equal(abonoDup.newBalanceCents, 20000);

  // Operating expense: $80.00 Cash
  engine.recordCashExpenseOrWithdrawal({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    type: 'EXPENSE',
    amountCents: 8000,
    reason: 'Artículos de limpieza',
    idempotencyKey: 'exp_1',
  });

  // Owner cash withdrawal: $200.00 Cash (requires PIN; NOT an operating expense)
  assert.throws(
    () =>
      engine.recordCashExpenseOrWithdrawal({
        storeId: 'str_1',
        cashSessionId: cs.id,
        employeeId: 'emp_1',
        deviceId: 'dev_primary',
        type: 'CASH_WITHDRAWAL',
        amountCents: 20000,
        reason: 'Retiro dueño',
        idempotencyKey: 'wdr_fail',
      }),
    DomainInvariantError,
  );
  engine.recordCashExpenseOrWithdrawal({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    type: 'CASH_WITHDRAWAL',
    amountCents: 20000,
    reason: 'Retiro dueño',
    ownerPin: '1234',
    idempotencyKey: 'wdr_1',
  });

  // Mutate future product cost to prove historical snapshot (Invariant #7) is preserved!
  db.run(`UPDATE products SET cost_cents = 99999 WHERE id = 'prd_a'`);

  const summary = engine.getFinancialSummary('str_1', cs.id);
  assert.equal(summary.netSalesCents, 80000);
  assert.equal(summary.collectionsCents, 60000);
  assert.equal(summary.openReceivablesCents, 20000);
  assert.equal(summary.cogsCents, 50000); // Still 2*$90 + $320, unaffected by later cost change!
  assert.equal(summary.estimatedGrossProfitCents, 30000);
  assert.equal(summary.operatingExpensesCents, 8000);
  assert.equal(summary.cashWithdrawalsCents, 20000);
  assert.equal(summary.estimatedNetOperatingProfitCents, 22000);
  assert.equal(summary.expectedCashInDrawerCents, 132000);

  // Close cash session with -$20.00 shortage difference
  const close = engine.closeCashSession({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    countedCashCents: 130000,
    idempotencyKey: 'close_1',
  });
  assert.equal(close.expectedCashCents, 132000);
  assert.equal(close.differenceCents, -2000);

  db.close();
});

test('Invariants #1, #3, #6, #8: overpayment rejected, electronic unverified rejected, cancellation compensates, return links to original, unknown cost never invented', () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  seedStore(db);
  const engine = new StoreEngine(db, nodeCryptoProvider);
  const cs = engine.openCashSession({
    storeId: 'str_1',
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    openingFloatCents: 50000,
    idempotencyKey: 'open_inv',
  });

  // Invariant #1: non-cash payment exceeding total without explicit overpayment flag fails
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_1',
        cashSessionId: cs.id,
        employeeId: 'emp_1',
        deviceId: 'dev_primary',
        items: [{ productId: 'prd_a', qtyMilli: 1000, unitPriceCents: 15000 }],
        payments: [{ method: 'CODI_QR', tenderedCents: 20000 }],
        idempotencyKey: 'overpay_fail',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'PAYMENT_EXCEEDS_TOTAL',
  );

  // Invariant #3: electronic payment claiming providerEvidenceId not in verified webhook table fails
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_1',
        cashSessionId: cs.id,
        employeeId: 'emp_1',
        deviceId: 'dev_primary',
        items: [{ productId: 'prd_a', qtyMilli: 1000, unitPriceCents: 15000 }],
        payments: [{ method: 'CODI_QR', tenderedCents: 15000, providerEvidenceId: 'fake_tx_123' }],
        idempotencyKey: 'fake_elec',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'UNVERIFIED_ELECTRONIC_PAYMENT',
  );

  // Unknown manual product: cost is NULL, never invented!
  const manual = engine.registerManualProduct({
    storeId: 'str_1',
    name: 'Tornillo suelto sin costo',
    priceCents: 2500,
    costCents: null,
  });
  assert.equal(manual.isUnknownManual, true);

  const saleUnknown = engine.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    items: [{ productId: manual.id, qtyMilli: 1000, unitPriceCents: 2500 }],
    payments: [{ method: 'CASH', tenderedCents: 2500 }],
    idempotencyKey: 'sale_unknown',
  });
  const sumUnknown = engine.getFinancialSummary('str_1', cs.id);
  assert.equal(sumUnknown.unknownCostRevenueCents, 2500);
  assert.equal(sumUnknown.cogsCents, 0);

  // Cancellation generates compensating movements without deleting history (Invariant #6)
  const saleCancel = engine.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    items: [{ productId: 'prd_a', qtyMilli: 2000, unitPriceCents: 15000 }],
    payments: [{ method: 'CASH', tenderedCents: 30000 }],
    idempotencyKey: 'sale_to_cancel',
  });
  const stockAfterSale = db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_a'`)!;
  assert.equal(stockAfterSale.stock_qty_milli, 8000);

  engine.cancelSale({
    storeId: 'str_1',
    saleId: saleCancel.id,
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    ownerPin: '1234',
    reason: 'Error de captura',
    idempotencyKey: 'cancel_1',
  });
  const stockAfterCancel = db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_a'`)!;
  assert.equal(stockAfterCancel.stock_qty_milli, 10000); // Restored via compensating StockMovement
  const stillExists = db.get<{ status: string }>(`SELECT status FROM sales WHERE id = ?`, [saleCancel.id])!;
  assert.equal(stillExists.status, 'CANCELLED');

  // Pending purchase does NOT increase stock until Goods Receipt
  const pur = engine.createPendingPurchase({
    storeId: 'str_1',
    supplierId: 'sup_1',
    items: [{ productId: 'prd_a', qtyMilli: 5000, unitCostCents: 8500 }],
  });
  assert.equal(db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_a'`)!.stock_qty_milli, 10000);
  engine.receivePurchase({
    storeId: 'str_1',
    purchaseId: pur.purchaseId,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    cashSessionId: cs.id,
    paidFromCashCents: 42500,
    idempotencyKey: 'gr_1',
  });
  assert.equal(db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_a'`)!.stock_qty_milli, 15000);

  // Return linked to original sale restores stock & refunds cash
  const origItem = db.get<{ id: string }>(`SELECT id FROM sale_items WHERE sale_id = ?`, [saleUnknown.id])!;
  const ret = engine.createReturn({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    originalSaleId: saleUnknown.id,
    items: [{ saleItemId: origItem.id, returnQtyMilli: 1000 }],
    refundMethod: 'CASH',
    reason: 'Cliente devolvió pieza',
    idempotencyKey: 'ret_1',
  });
  assert.equal(ret.totalRefundCents, 2500);
  const retRow = db.get<{ original_sale_id: string }>(`SELECT original_sale_id FROM sales WHERE id = ?`, [ret.returnSaleId])!;
  assert.equal(retRow.original_sale_id, saleUnknown.id);

  // Invariant #8: Atomicity check — credit limit failure rolls back stock & sale completely
  const stockBeforeFail = db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_b'`)!.stock_qty_milli;
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_1',
        cashSessionId: cs.id,
        employeeId: 'emp_1',
        deviceId: 'dev_primary',
        customerId: 'cus_1',
        items: [{ productId: 'prd_b', qtyMilli: 3000, unitPriceCents: 50000 }], // $1,500 > $1,000 limit
        payments: [{ method: 'FIADO', tenderedCents: 150000 }],
        idempotencyKey: 'atomic_rollback_1',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'CREDIT_LIMIT_EXCEEDED',
  );
  const stockAfterFail = db.get<{ stock_qty_milli: number }>(`SELECT stock_qty_milli FROM products WHERE id = 'prd_b'`)!.stock_qty_milli;
  assert.equal(stockAfterFail, stockBeforeFail);

  db.close();
});
