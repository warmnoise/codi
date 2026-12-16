/**
 * Canonical SQLite DDL for all 18 required entities + transactional Outbox + recoverable
 * payment status cursor. Compatible with both Node 24 `node:sqlite` and React Native SQLCipher (`op-sqlite`).
 * All monetary columns are INTEGER (centavos). All quantities are INTEGER (thousandths).
 */
export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owners (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  pin_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  name TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency = 'MXN'),
  primary_device_id TEXT NOT NULL,
  rfc TEXT,
  payout_clabe TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  sku TEXT,
  barcode TEXT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('UNIT', 'KG', 'LITER')),
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
  stock_qty_milli INTEGER NOT NULL DEFAULT 0,
  min_stock_milli INTEGER NOT NULL DEFAULT 0,
  is_unknown_manual INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_store_barcode ON products(store_id, barcode);
-- Duplicate product prevention per store (different stores may share barcodes/names - Addendum #4)
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_barcode
  ON products(store_id, barcode)
  WHERE barcode IS NOT NULL AND trim(barcode) != '' AND active = 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_sku
  ON products(store_id, sku)
  WHERE sku IS NOT NULL AND trim(sku) != '' AND active = 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_name_nobarcode
  ON products(store_id, lower(trim(name)), unit)
  WHERE (barcode IS NULL OR trim(barcode) = '') AND (sku IS NULL OR trim(sku) = '') AND active = 1;

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  credit_limit_cents INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_cents >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  opened_by_employee_id TEXT NOT NULL REFERENCES employees(id),
  closed_by_employee_id TEXT REFERENCES employees(id),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  opening_float_cents INTEGER NOT NULL CHECK (opening_float_cents >= 0),
  expected_cash_cents INTEGER NOT NULL,
  counted_cash_cents INTEGER,
  difference_cents INTEGER,
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  cash_session_id TEXT NOT NULL REFERENCES cash_sessions(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  customer_id TEXT REFERENCES customers(id),
  original_sale_id TEXT REFERENCES sales(id),
  kind TEXT NOT NULL CHECK (kind IN ('SALE', 'RETURN')),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIALLY_PAID', 'FULLY_PAID', 'CANCELLED')),
  sync_state TEXT NOT NULL CHECK (sync_state IN ('LOCAL_ONLY', 'PENDING_SYNC', 'SYNCED', 'PENDING_PAYMENT_CONFIRMATION', 'CONFIRMED')),
  subtotal_cents INTEGER NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents INTEGER NOT NULL CHECK (discount_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  paid_cents INTEGER NOT NULL CHECK (paid_cents >= 0),
  change_cents INTEGER NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  overpayment_cents INTEGER NOT NULL DEFAULT 0 CHECK (overpayment_cents >= 0),
  amount_due_cents INTEGER NOT NULL CHECK (amount_due_cents >= 0),
  voided_by_owner_id TEXT REFERENCES owners(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  product_id TEXT REFERENCES products(id),
  product_name_snapshot TEXT NOT NULL,
  barcode_snapshot TEXT,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents_snapshot INTEGER CHECK (unit_cost_cents_snapshot IS NULL OR unit_cost_cents_snapshot >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0)
);

CREATE TABLE IF NOT EXISTS receivables (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  sale_id TEXT REFERENCES sales(id),
  principal_cents INTEGER NOT NULL CHECK (principal_cents > 0),
  balance_cents INTEGER NOT NULL CHECK (balance_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED')),
  due_date TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  sale_id TEXT REFERENCES sales(id),
  receivable_id TEXT REFERENCES receivables(id),
  provider TEXT NOT NULL CHECK (provider IN ('PEY', 'LOCAL')),
  method TEXT NOT NULL CHECK (method IN ('CASH', 'CODI_QR', 'PAYMENT_LINK', 'FIADO', 'CARD_EXTERNAL')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  confirmed_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_amount_cents >= 0),
  currency TEXT NOT NULL CHECK (currency = 'MXN'),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PENDING', 'PROCESSING', 'CONFIRMED', 'PARTIALLY_PAID', 'EXPIRED', 'FAILED', 'CANCELLED', 'REFUNDED')),
  provider_intent_id TEXT,
  provider_reference TEXT,
  qr_payload TEXT,
  payment_url TEXT,
  expires_at TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payment_intents_provider_id ON payment_intents(provider, provider_intent_id);
-- Duplicate charge prevention: at most 1 active/confirmed electronic intent per (store, sale) or (store, receivable)
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_active_sale
  ON payment_intents(store_id, sale_id)
  WHERE sale_id IS NOT NULL AND provider = 'PEY' AND status IN ('DRAFT', 'PENDING', 'PROCESSING', 'PARTIALLY_PAID', 'CONFIRMED');
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_active_receivable
  ON payment_intents(store_id, receivable_id)
  WHERE receivable_id IS NOT NULL AND provider = 'PEY' AND status IN ('DRAFT', 'PENDING', 'PROCESSING', 'PARTIALLY_PAID', 'CONFIRMED');

CREATE TABLE IF NOT EXISTS payment_legs (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  payment_intent_id TEXT REFERENCES payment_intents(id),
  cash_session_id TEXT REFERENCES cash_sessions(id),
  method TEXT NOT NULL CHECK (method IN ('CASH', 'CODI_QR', 'PAYMENT_LINK', 'FIADO', 'CARD_EXTERNAL')),
  tendered_cents INTEGER NOT NULL CHECK (tendered_cents >= 0),
  applied_cents INTEGER NOT NULL CHECK (applied_cents >= 0),
  change_cents INTEGER NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  overpayment_cents INTEGER NOT NULL DEFAULT 0 CHECK (overpayment_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT_CONFIRMATION', 'CONFIRMED', 'CANCELLED', 'REFUNDED')),
  provider_evidence_id TEXT,
  sync_state TEXT NOT NULL CHECK (sync_state IN ('LOCAL_ONLY', 'PENDING_SYNC', 'SYNCED', 'PENDING_PAYMENT_CONFIRMATION', 'CONFIRMED')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receivable_entries (
  id TEXT PRIMARY KEY,
  receivable_id TEXT NOT NULL REFERENCES receivables(id),
  payment_intent_id TEXT REFERENCES payment_intents(id),
  payment_leg_id TEXT REFERENCES payment_legs(id),
  type TEXT NOT NULL CHECK (type IN ('CHARGE', 'PAYMENT', 'COMPENSATING_REVERSAL')),
  amount_cents INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  reference_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_movements (
  id TEXT PRIMARY KEY,
  cash_session_id TEXT NOT NULL REFERENCES cash_sessions(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  type TEXT NOT NULL CHECK (type IN (
    'OPENING_FLOAT', 'CASH_ENTRY', 'CASH_SALE', 'FIADO_CASH_COLLECTION', 'EXPENSE',
    'CASH_WITHDRAWAL', 'REFUND_CASH', 'CANCELLATION_REVERSAL', 'CASH_DIFFERENCE_ADJUSTMENT'
  )),
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  reference_id TEXT NOT NULL CHECK (length(trim(reference_id)) > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  sync_state TEXT NOT NULL CHECK (sync_state IN ('LOCAL_ONLY', 'PENDING_SYNC', 'SYNCED', 'PENDING_PAYMENT_CONFIRMATION', 'CONFIRMED')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  type TEXT NOT NULL CHECK (type IN (
    'SALE', 'RETURN', 'CANCELLATION_REVERSAL', 'SHRINKAGE_MERMA',
    'MANUAL_ADJUSTMENT', 'GOODS_RECEIPT'
  )),
  qty_delta_milli INTEGER NOT NULL,
  unit_cost_cents_snapshot INTEGER CHECK (unit_cost_cents_snapshot IS NULL OR unit_cost_cents_snapshot >= 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  reference_id TEXT NOT NULL CHECK (length(trim(reference_id)) > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  sync_state TEXT NOT NULL CHECK (sync_state IN ('LOCAL_ONLY', 'PENDING_SYNC', 'SYNCED', 'PENDING_PAYMENT_CONFIRMATION', 'CONFIRMED')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  name TEXT NOT NULL,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'RECEIVED', 'CANCELLED')),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  received_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0)
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id TEXT PRIMARY KEY,
  payment_intent_id TEXT REFERENCES payment_intents(id),
  provider TEXT NOT NULL CHECK (provider = 'PEY'),
  webhook_id TEXT NOT NULL UNIQUE,
  provider_event_type TEXT NOT NULL,
  provider_transaction_id TEXT,
  signature_verified INTEGER NOT NULL CHECK (signature_verified IN (0, 1)),
  raw_payload TEXT NOT NULL,
  processing_status TEXT NOT NULL CHECK (processing_status IN (
    'PROCESSED', 'DUPLICATE_IGNORED', 'DISCREPANCY_FLAGGED', 'REJECTED_SIGNATURE', 'UNMAPPED_EVENT'
  )),
  discrepancy_reason TEXT,
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_tx_id
  ON payment_webhook_events(provider, provider_transaction_id)
  WHERE provider_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_intent_reconciliation (
  payment_intent_id TEXT PRIMARY KEY REFERENCES payment_intents(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  codi_qr_id TEXT,
  num_ref TEXT,
  concept TEXT NOT NULL,
  expiration_seconds INTEGER,
  provider_raw_response TEXT,
  additional_payment_count INTEGER NOT NULL DEFAULT 0 CHECK (additional_payment_count >= 0),
  additional_payment_total_cents INTEGER NOT NULL DEFAULT 0 CHECK (additional_payment_total_cents >= 0),
  review_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payment_intent_recon_codi_qr
  ON payment_intent_reconciliation(codi_qr_id)
  WHERE codi_qr_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_intent_recon_num_ref
  ON payment_intent_reconciliation(store_id, num_ref)
  WHERE num_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS outbox_events (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  device_id TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  sync_state TEXT NOT NULL CHECK (sync_state IN ('PENDING_SYNC', 'SYNCED', 'FAILED_CONFLICT')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT
);

CREATE TABLE IF NOT EXISTS server_applied_mutations (
  idempotency_key TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_status_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id TEXT NOT NULL,
  payment_intent_id TEXT NOT NULL,
  sale_id TEXT,
  receivable_id TEXT,
  new_status TEXT NOT NULL,
  confirmed_amount_cents INTEGER NOT NULL,
  provider_transaction_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_users (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER')),
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until_sec INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER')),
  expires_at_sec INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_recovery_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES auth_users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at_sec INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_admin_audit_logs (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  actor_user_id TEXT NOT NULL REFERENCES auth_users(id),
  target_user_id TEXT REFERENCES auth_users(id),
  action TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_audit_store_created ON auth_admin_audit_logs(store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_checkpoints (
  store_id TEXT PRIMARY KEY,
  last_payment_event_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_auth_credentials (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  username TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until_ms INTEGER,
  pin_updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_local_auth_store_username
  ON local_auth_credentials(store_id, lower(trim(username)));

CREATE TABLE IF NOT EXISTS local_auth_sessions (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'CASHIER')),
  created_at_ms INTEGER NOT NULL,
  last_activity_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS local_auth_audit_logs (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  actor_employee_id TEXT,
  target_employee_id TEXT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_local_auth_audit_store_created
  ON local_auth_audit_logs(store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS store_sync_settings (
  store_id TEXT PRIMARY KEY REFERENCES stores(id),
  sync_enabled INTEGER NOT NULL DEFAULT 0,
  api_base_url TEXT,
  updated_at TEXT NOT NULL
);

-- Performance & multi-store query indexes (eliminates full-table scans on scale)
CREATE INDEX IF NOT EXISTS idx_sales_store_created ON sales(store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_payment_legs_sale ON payment_legs(sale_id);
CREATE INDEX IF NOT EXISTS idx_receivables_store_status ON receivables(store_id, status);
CREATE INDEX IF NOT EXISTS idx_cash_movements_store_session ON cash_movements(store_id, cash_session_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_store_prod ON stock_movements(store_id, product_id);
CREATE INDEX IF NOT EXISTS idx_outbox_store_state ON outbox_events(store_id, sync_state);
`;

/**
 * Splits a multi-statement SQL script into executable statements while properly
 * ignoring semicolons inside `--` line comments, block comments, and quoted strings.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += '\n';
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inSingle) {
      current += ch;
      if (ch === "'") {
        if (next === "'") {
          current += next;
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }

    if (inDouble) {
      current += ch;
      if (ch === '"') {
        if (next === '"') {
          current += next;
          i++;
        } else {
          inDouble = false;
        }
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      current += ch;
      continue;
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) {
    statements.push(tail);
  }
  return statements;
}
