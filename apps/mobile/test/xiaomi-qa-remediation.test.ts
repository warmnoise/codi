import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  NodeSqliteExecutor,
  SCHEMA_SQL,
  deriveKeyPbkdf2Sha256,
  deriveKeyPbkdf2Sha256PureJs,
  setNativePbkdf2Sha256Impl,
  splitSqlStatements,
} from '../../../packages/domain/src/index.ts';
import { MerchantController } from '../src/controller/merchantController.ts';
import { MerchantApiClient } from '../src/services/apiClient.ts';

test('BUG-01 Regression: splitSqlStatements handles comments/strings with semicolons and executes full SCHEMA_SQL statement-by-statement', () => {
  const trickySql = `
    -- Comment with ; multiple ; semicolons
    PRAGMA foreign_keys = ON;
    /* Block comment ; inside */
    CREATE TABLE t1 (id TEXT PRIMARY KEY, note TEXT DEFAULT 'hello;world');
  `;
  const trickyStmts = splitSqlStatements(trickySql);
  assert.equal(trickyStmts.length, 2);
  assert.match(trickyStmts[0]!, /^PRAGMA foreign_keys = ON$/i);
  assert.match(trickyStmts[1]!, /DEFAULT 'hello;world'/);

  // Simulate Android OpSqliteExecutor.initSchema() executing each statement individually
  const db = new NodeSqliteExecutor(':memory:');
  try {
    const stmts = splitSqlStatements(SCHEMA_SQL);
    assert.ok(stmts.length >= 40, `Expected >=40 SQL statements, got ${stmts.length}`);
    for (const stmt of stmts) {
      db.exec(`${stmt};`);
    }
    const tables = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`);
    const tableNames = new Set(tables.map((t) => t.name));
    for (const expected of [
      'owners',
      'stores',
      'employees',
      'products',
      'sales',
      'receivables',
      'cash_sessions',
      'cash_movements',
      'local_auth_credentials',
      'local_auth_sessions',
      'local_auth_audit_logs',
      'store_sync_settings',
    ]) {
      assert.ok(tableNames.has(expected), `Missing table after statement-by-statement init: ${expected}`);
    }
    const indexes = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'index'`);
    const indexNames = new Set(indexes.map((i) => i.name));
    assert.ok(indexNames.has('uq_products_store_barcode'));
    assert.ok(indexNames.has('uq_products_store_sku'));
    assert.ok(indexNames.has('uq_local_auth_store_username'));
  } finally {
    db.close();
  }
});

test('BUG-02 Regression: PBKDF2-HMAC-SHA256 native hook matches pure-JS and OpenSSL RFC 2898 vectors byte-for-byte', () => {
  const passphrase = 'QaVaultTest2026Secure';
  const saltHex = '00112233445566778899aabbccddeeff';
  const iterations = 10_000;
  const keyLen = 32;

  const openSslHex = crypto
    .pbkdf2Sync(Buffer.from(passphrase, 'utf8'), Buffer.from(saltHex, 'hex'), iterations, keyLen, 'sha256')
    .toString('hex');
  const pureJsHex = deriveKeyPbkdf2Sha256PureJs({
    passphrase,
    saltHex,
    iterations,
    keyLengthBytes: keyLen,
  });
  assert.equal(pureJsHex, openSslHex);

  let nativeCalls = 0;
  setNativePbkdf2Sha256Impl((pwd, salt, iter, len) => {
    nativeCalls++;
    return crypto
      .pbkdf2Sync(Buffer.from(pwd, 'utf8'), Buffer.from(salt, 'hex'), iter, len, 'sha256')
      .toString('hex');
  });
  try {
    const delegatedHex = deriveKeyPbkdf2Sha256({
      passphrase,
      saltHex,
      iterations,
      keyLengthBytes: keyLen,
    });
    assert.equal(nativeCalls, 1);
    assert.equal(delegatedHex, openSslHex);
  } finally {
    setNativePbkdf2Sha256Impl(null);
  }
});

test('BUG-06 & BUG-07 Regression: SKU create/edit in snapshot and manual CASH_ENTRY movement update expected drawer balance', () => {
  const db = new NodeSqliteExecutor(':memory:');
  try {
    db.initSchema();
    const ctrl = new MerchantController({
      db,
      apiClient: new MerchantApiClient('http://127.0.0.1:1', null),
      storeId: 'str_qa_reg',
      employeeId: 'emp_qa_owner',
      deviceId: 'dev_qa',
    });
    ctrl.bootstrapIfEmpty({
      ownerName: 'Ana QA',
      ownerPhone: '5500000000',
      ownerPin: '2580',
      ownerUsername: 'dueno',
      storeName: 'Abarrotes QA',
      openingFloatCents: 10000, // $100.00
    });

    // BUG-06: SKU create & update
    const prod = ctrl.registerManualProduct({
      name: 'Refresco Cola 600ml',
      sku: 'REF-600',
      barcode: '7501112223334',
      priceCents: 2200,
      costCents: 1400,
    });
    let snap = ctrl.getSnapshot();
    assert.equal(snap.products[0]?.sku, 'REF-600');
    assert.equal(snap.products[0]?.barcode, '7501112223334');

    ctrl.updateProduct({
      productId: prod.id,
      name: 'Refresco Cola 600ml Retornable',
      sku: 'REF-600R',
      barcode: '7501112223334',
      priceCents: 2300,
      costCents: 1450,
    });
    snap = ctrl.getSnapshot();
    assert.equal(snap.products[0]?.sku, 'REF-600R');

    // BUG-07: Manual CASH_ENTRY + EXPENSE + cashMovements visibility
    ctrl.recordCashEntry(5000, 'Fondo adicional para cambio'); // +$50.00 -> $150.00
    ctrl.recordExpense(2000, 'Hielo para enfriador'); // -$20.00 -> $130.00
    snap = ctrl.getSnapshot();
    assert.equal(snap.summary.expectedCashInDrawerCents, 13000);
    assert.ok(snap.cashMovements.some((m) => m.type === 'CASH_ENTRY' && m.amountCents === 5000));
    assert.ok(snap.cashMovements.some((m) => m.type === 'EXPENSE' && m.amountCents === -2000));
  } finally {
    db.close();
  }
});
