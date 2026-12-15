import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NodeSqliteExecutor,
  StoreEngine,
  hashOwnerPin,
  nodeCryptoProvider,
  DomainInvariantError,
} from '../src/index.ts';

function seedTwoIsolatedStores(db: NodeSqliteExecutor) {
  const now = '2026-12-15T15:00:00.000Z';
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_a', 'Dueño A', '5501', NULL, ?, ?)`, [hashOwnerPin('1111'), now]);
  db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_b', 'Dueño B', '5502', NULL, ?, ?)`, [hashOwnerPin('2222'), now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_a', 'own_a', 'Tienda A', 'MXN', 'dev_a', NULL, NULL, ?)`, [now]);
  db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_b', 'own_b', 'Tienda B', 'MXN', 'dev_b', NULL, NULL, ?)`, [now]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_a', 'str_a', 'Cajero A', 'CASHIER', 1, ?)`, [now]);
  db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_b', 'str_b', 'Cajero B', 'CASHIER', 1, ?)`, [now]);
  db.run(`INSERT INTO customers (id, store_id, full_name, phone, credit_limit_cents, active, created_at) VALUES ('cus_a', 'str_a', 'Cliente A', '5511', 200000, 1, ?)`, [now]);
  db.run(`INSERT INTO products (id, store_id, sku, barcode, name, unit, price_cents, cost_cents, stock_qty_milli, min_stock_milli, is_unknown_manual, active, created_at) VALUES ('prd_a', 'str_a', 'A1', '7500001', 'Prod A', 'UNIT', 10000, 6000, 10000, 1000, 0, 1, ?)`, [now]);
}

test('Validation #9: Multi-store isolation and Owner-PIN role authorization cannot be bypassed across tenants', () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  seedTwoIsolatedStores(db);
  const engine = new StoreEngine(db, nodeCryptoProvider);

  const csA = engine.openCashSession({
    storeId: 'str_a',
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    openingFloatCents: 10000,
    idempotencyKey: 'open_a',
  });
  const csB = engine.openCashSession({
    storeId: 'str_b',
    employeeId: 'emp_b',
    deviceId: 'dev_b',
    openingFloatCents: 10000,
    idempotencyKey: 'open_b',
  });

  // 1. Cashier in Store A CANNOT grant >10% discount without Store A's Owner PIN
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_a',
        cashSessionId: csA.id,
        employeeId: 'emp_a',
        deviceId: 'dev_a',
        items: [{ productId: 'prd_a', qtyMilli: 1000, unitPriceCents: 10000 }],
        discountCents: 1500, // 15% > 10%
        payments: [{ method: 'CASH', tenderedCents: 8500 }],
        idempotencyKey: 'disc_no_pin',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'OWNER_PIN_REQUIRED',
  );

  // 2. Store B's Owner PIN ('2222') CANNOT authorize Store A's >10% discount!
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_a',
        cashSessionId: csA.id,
        employeeId: 'emp_a',
        deviceId: 'dev_a',
        items: [{ productId: 'prd_a', qtyMilli: 1000, unitPriceCents: 10000 }],
        discountCents: 1500,
        ownerPinForHighDiscount: '2222',
        payments: [{ method: 'CASH', tenderedCents: 8500 }],
        idempotencyKey: 'disc_wrong_store_pin',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'INVALID_OWNER_PIN',
  );

  // 3. Store B CANNOT sell Store A's product or use Store A's cash session
  assert.throws(
    () =>
      engine.createSale({
        storeId: 'str_b',
        cashSessionId: csB.id,
        employeeId: 'emp_b',
        deviceId: 'dev_b',
        items: [{ productId: 'prd_a', qtyMilli: 1000, unitPriceCents: 10000 }],
        payments: [{ method: 'CASH', tenderedCents: 10000 }],
        idempotencyKey: 'cross_tenant_prod',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'PRODUCT_NOT_FOUND',
  );

  // 4. Create valid sale in Store A, then prove Store B CANNOT cancel or return it
  const saleA = engine.createSale({
    storeId: 'str_a',
    cashSessionId: csA.id,
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    customerId: 'cus_a',
    items: [{ productId: 'prd_a', qtyMilli: 2000, unitPriceCents: 10000 }],
    payments: [{ method: 'FIADO', tenderedCents: 20000 }],
    idempotencyKey: 'sale_a_fiado',
  });

  assert.throws(
    () =>
      engine.cancelSale({
        storeId: 'str_b',
        saleId: saleA.id,
        cashSessionId: csB.id,
        employeeId: 'emp_b',
        deviceId: 'dev_b',
        ownerPin: '2222',
        reason: 'Intento cross-tenant',
        idempotencyKey: 'cancel_cross',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'SALE_NOT_FOUND',
  );

  // 5. Store B CANNOT apply abono to Store A's receivable
  const recA = db.get<{ id: string }>(`SELECT id FROM receivables WHERE sale_id = ?`, [saleA.id])!;
  assert.throws(
    () =>
      engine.applyReceivablePayment({
        storeId: 'str_b',
        receivableId: recA.id,
        employeeId: 'emp_b',
        deviceId: 'dev_b',
        cashSessionId: csB.id,
        method: 'CASH',
        amountCents: 10000,
        idempotencyKey: 'abono_cross',
      }),
    (err: unknown) => err instanceof DomainInvariantError && err.code === 'RECEIVABLE_NOT_FOUND',
  );

  // 6. Store B financial summary remains 0 despite Store A activity
  assert.equal(engine.getFinancialSummary('str_b', csB.id).netSalesCents, 0);
  assert.equal(engine.getFinancialSummary('str_b', csB.id).openReceivablesCents, 0);

  // 7. Complete Fiado -> Partial Abono -> Full Liquidation flow in Store A (Validation #8)
  const ab1 = engine.applyReceivablePayment({
    storeId: 'str_a',
    receivableId: recA.id,
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    cashSessionId: csA.id,
    method: 'CASH',
    amountCents: 12000,
    idempotencyKey: 'ab_1',
  });
  assert.equal(ab1.status, 'PARTIALLY_PAID');
  assert.equal(ab1.newBalanceCents, 8000);

  const ab2 = engine.applyReceivablePayment({
    storeId: 'str_a',
    receivableId: recA.id,
    employeeId: 'emp_a',
    deviceId: 'dev_a',
    cashSessionId: csA.id,
    method: 'CASH',
    amountCents: 8000,
    idempotencyKey: 'ab_2',
  });
  assert.equal(ab2.status, 'PAID');
  assert.equal(ab2.newBalanceCents, 0);

  const settledSale = db.get<{ status: string; paid_cents: number; amount_due_cents: number }>(
    `SELECT status, paid_cents, amount_due_cents FROM sales WHERE id = ?`,
    [saleA.id],
  )!;
  assert.equal(settledSale.status, 'FULLY_PAID');
  assert.equal(settledSale.paid_cents, 20000);
  assert.equal(settledSale.amount_due_cents, 0);

  db.close();
});
