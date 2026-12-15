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
