import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NodeSqliteExecutor,
  StoreEngine,
  OutboxSyncWorker,
  ServerSyncReceiver,
  hashOwnerPin,
} from '../src/index.ts';

function seedPair(localDb: NodeSqliteExecutor, serverDb: NodeSqliteExecutor) {
  const now = '2026-12-15T09:00:00.000Z';
  const pin = hashOwnerPin('4321');
  for (const db of [localDb, serverDb]) {
    db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_1', 'Ana', '55', NULL, ?, ?)`, [pin, now]);
    db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_1', 'own_1', 'Estética Ana', 'MXN', 'dev_primary', NULL, NULL, ?)`, [now]);
    db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_1', 'str_1', 'Ana', 'OWNER', 1, ?)`, [now]);
  }
}

test('Offline crash, device restart, connection loss, retries, duplicate sync & multi-device conflict', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'merchant-os-offline-'));
  const localFile = join(dir, 'device.db');

  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();
  const receiver = new ServerSyncReceiver(serverDb);

  // Boot 1: Create offline cash session + offline cash sale, then simulate sudden process close/restart!
  let localDb = new NodeSqliteExecutor(localFile);
  localDb.initSchema();
  seedPair(localDb, serverDb);

  const engine1 = new StoreEngine(localDb);
  const cs = engine1.openCashSession({
    storeId: 'str_1',
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    openingFloatCents: 50000,
    idempotencyKey: 'mut_open_1',
  });
  const sale = engine1.createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_primary',
    items: [{ productName: 'Corte de cabello', qtyMilli: 1000, unitPriceCents: 25000, manualUnitCostCents: 0 }],
    payments: [{ method: 'CASH', tenderedCents: 25000 }],
    idempotencyKey: 'mut_sale_1',
  });
  assert.equal(sale.syncState, 'PENDING_SYNC');

  // Simulate unexpected app kill / device reboot by closing SQLite handle before sync
  localDb.close();

  // Boot 2: Reopen persisted SQLite file after restart — outbox MUST still hold both pending mutations
  localDb = new NodeSqliteExecutor(localFile);
  let isOnline = false;
  const worker = new OutboxSyncWorker(localDb, {
    async sendMutation(ev) {
      if (!isOnline) {
        return { status: 'TRANSIENT_ERROR', errorMessage: 'No internet connection' };
      }
      return receiver.receiveMutation({
        storeId: ev.storeId,
        deviceId: ev.deviceId,
        eventType: ev.eventType,
        idempotencyKey: ev.idempotencyKey,
        payloadJson: ev.payloadJson,
      });
    },
  });

  // Connection loss -> head-of-line stops immediately on 1st transient error to preserve FIFO causal order!
  assert.equal(worker.getPendingEvents().length, 2);
  const offlineFlush = await worker.flushOnce();
  assert.equal(offlineFlush.synced, 0);
  assert.equal(offlineFlush.retried, 1);
  assert.equal(worker.getPendingEvents().length, 2);

  // Connection recovers -> flushes cleanly to SYNCED
  isOnline = true;
  const recoveredFlush = await worker.flushOnce();
  assert.equal(recoveredFlush.synced, 2);
  assert.equal(worker.getPendingEvents().length, 0);
  assert.equal(localDb.get<{ sync_state: string }>(`SELECT sync_state FROM sales WHERE id = ?`, [sale.id])!.sync_state, 'SYNCED');

  // Duplicate delivery to server is idempotent (DUPLICATE_OK, never double-applied)
  const dupServerRes = receiver.receiveMutation({
    storeId: 'str_1',
    deviceId: 'dev_primary',
    eventType: 'SALE_CREATED',
    idempotencyKey: 'mut_sale_1',
  });
  assert.equal(dupServerRes.status, 'DUPLICATE_OK');
  assert.equal(
    serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM server_applied_mutations WHERE idempotency_key = 'mut_sale_1'`)!.cnt,
    1,
  );

  // Multi-device conflict: secondary rogue device attempting mutation gets DEVICE_CONFLICT
  const rogueSale = new StoreEngine(localDb).createSale({
    storeId: 'str_1',
    cashSessionId: cs.id,
    employeeId: 'emp_1',
    deviceId: 'dev_secondary_rogue',
    items: [{ productName: 'Tinte', qtyMilli: 1000, unitPriceCents: 40000, manualUnitCostCents: 5000 }],
    payments: [{ method: 'CASH', tenderedCents: 40000 }],
    idempotencyKey: 'mut_rogue_1',
  });
  assert.ok(rogueSale.id);
  const conflictFlush = await worker.flushOnce();
  assert.equal(conflictFlush.conflicts, 1);
  const conflictRow = localDb.get<{ sync_state: string; last_error: string }>(
    `SELECT sync_state, last_error FROM outbox_events WHERE idempotency_key = 'mut_rogue_1'`,
  )!;
  assert.equal(conflictRow.sync_state, 'FAILED_CONFLICT');
  assert.match(conflictRow.last_error, /dev_primary/);

  localDb.close();
  serverDb.close();
  rmSync(dir, { recursive: true, force: true });
});

test('CASH_ENTRY replicates idempotently with original metadata, recovers prior UNKNOWN_EVENT_TYPE conflict in FIFO order, and keeps truly unknown events blocked', async () => {
  const localDb = new NodeSqliteExecutor(':memory:');
  localDb.initSchema();
  const serverDb = new NodeSqliteExecutor(':memory:');
  serverDb.initSchema();

  const now = '2026-12-16T01:00:00.000Z';
  const pinHash = hashOwnerPin('2580');
  for (const db of [localDb, serverDb]) {
    db.run(`INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at) VALUES ('own_ce', 'Ana', '5511112222', NULL, ?, ?)`, [pinHash, now]);
    db.run(`INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at) VALUES ('str_ce', 'own_ce', 'Tienda CE', 'MXN', 'dev_ce_1', NULL, NULL, ?)`, [now]);
    db.run(`INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES ('emp_ce', 'str_ce', 'Ana', 'OWNER', 1, ?)`, [now]);
  }

  const engine = new StoreEngine(localDb);
  const receiver = new ServerSyncReceiver(serverDb);
  const worker = new OutboxSyncWorker(localDb, {
    sendMutation: async (ev) => receiver.receiveMutation(ev),
  });

  const cs = engine.openCashSession({
    storeId: 'str_ce',
    employeeId: 'emp_ce',
    deviceId: 'dev_ce_1',
    openingFloatCents: 10000,
    idempotencyKey: 'open_ce_1',
    nowIso: now,
  });

  // Flush opening session first
  const f1 = await worker.flushOnce();
  assert.equal(f1.synced, 1);

  // Record CASH_ENTRY (+200.00 MXN) and an EXPENSE (-20.00 MXN) behind it
  engine.recordCashEntry({
    storeId: 'str_ce',
    cashSessionId: cs.id,
    employeeId: 'emp_ce',
    deviceId: 'dev_ce_1',
    amountCents: 20000,
    reason: 'Fondo cambio QA',
    idempotencyKey: 'ce_idem_1',
    nowIso: '2026-12-16T01:05:00.000Z',
  });
  engine.recordCashExpenseOrWithdrawal({
    storeId: 'str_ce',
    cashSessionId: cs.id,
    employeeId: 'emp_ce',
    deviceId: 'dev_ce_1',
    type: 'EXPENSE',
    amountCents: 2000,
    reason: 'Hielo QA',
    idempotencyKey: 'exp_idem_1',
    nowIso: '2026-12-16T01:06:00.000Z',
  });

  // Simulate prior state on Xiaomi where CASH_ENTRY had been marked FAILED_CONFLICT with UNKNOWN_EVENT_TYPE
  localDb.run(
    `UPDATE outbox_events SET sync_state = 'FAILED_CONFLICT', attempts = 1, last_error = 'UNKNOWN_EVENT_TYPE: Unhandled sync eventType: CASH_ENTRY'
     WHERE idempotency_key = 'ce_idem_1'`,
  );

  // Next flush recovers CASH_ENTRY in strict FIFO order and drains EXPENSE right after it!
  const f2 = await worker.flushOnce();
  assert.equal(f2.synced, 2);
  assert.equal(f2.conflicts, 0);
  assert.equal(worker.getPendingEvents().length, 0);

  // Verify server cash_movements & expected_cash_cents (10000 + 20000 - 2000 = 28000)
  const serverCs = serverDb.get<{ expected_cash_cents: number }>(`SELECT expected_cash_cents FROM cash_sessions WHERE id = ?`, [cs.id])!;
  assert.equal(serverCs.expected_cash_cents, 28000);
  const serverCe = serverDb.get<{ type: string; amount_cents: number; reason: string; created_at: string }>(
    `SELECT type, amount_cents, reason, created_at FROM cash_movements WHERE idempotency_key = 'ce_idem_1'`,
  )!;
  assert.equal(serverCe.type, 'CASH_ENTRY');
  assert.equal(serverCe.amount_cents, 20000);
  assert.equal(serverCe.reason, 'Fondo cambio QA');
  assert.equal(serverCe.created_at, '2026-12-16T01:05:00.000Z');

  // Re-sending exact same CASH_ENTRY mutation is strictly idempotent (DUPLICATE_OK, no double credit!)
  const ceOutbox = localDb.get<{ payload_json: string }>(`SELECT payload_json FROM outbox_events WHERE idempotency_key = 'ce_idem_1'`)!;
  const retryRes = receiver.receiveMutation({
    storeId: 'str_ce',
    deviceId: 'dev_ce_1',
    eventType: 'CASH_ENTRY',
    idempotencyKey: 'ce_idem_1',
    payloadJson: ceOutbox.payload_json,
  });
  assert.equal(retryRes.status, 'DUPLICATE_OK');
  assert.equal(
    serverDb.get<{ expected_cash_cents: number }>(`SELECT expected_cash_cents FROM cash_sessions WHERE id = ?`, [cs.id])!.expected_cash_cents,
    28000,
  );
  assert.equal(
    serverDb.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM cash_movements WHERE idempotency_key = 'ce_idem_1'`)!.cnt,
    1,
  );

  // Truly unknown event types are NEVER silently discarded: stay FAILED_CONFLICT and halt FIFO queue
  localDb.run(
    `INSERT INTO outbox_events (
      id, store_id, device_id, aggregate_type, aggregate_id, event_type,
      idempotency_key, payload_json, sync_state, attempts, last_error, created_at, synced_at
    ) VALUES ('out_unk_1', 'str_ce', 'dev_ce_1', 'Custom', 'agg_1', 'FUTURE_UNKNOWN_EVENT',
      'unk_idem_1', '{}', 'PENDING_SYNC', 0, NULL, ?, NULL)`,
    [now],
  );
  const f3 = await worker.flushOnce();
  assert.equal(f3.conflicts, 1);
  assert.equal(f3.synced, 0);
  const unkRow = localDb.get<{ sync_state: string; last_error: string }>(
    `SELECT sync_state, last_error FROM outbox_events WHERE id = 'out_unk_1'`,
  )!;
  assert.equal(unkRow.sync_state, 'FAILED_CONFLICT');
  assert.match(unkRow.last_error, /UNKNOWN_EVENT_TYPE/);

  localDb.close();
  serverDb.close();
});
