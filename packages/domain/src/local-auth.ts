import type { SqliteExecutor } from './sqlite-types.ts';
import {
  deriveKeyPbkdf2Sha256,
  generateSaltHex,
  portableCryptoProvider,
} from './crypto-provider.ts';

export const LOCAL_PIN_PBKDF2_ITERATIONS = 100_000;
export const DEFAULT_MAX_FAILED_ATTEMPTS = 5;
export const DEFAULT_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutes
export const DEFAULT_INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export type LocalAuthErrorCode =
  | 'INVALID_USERNAME'
  | 'INVALID_PIN_FORMAT'
  | 'USERNAME_EXISTS'
  | 'EMPLOYEE_NOT_FOUND'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_DISABLED'
  | 'ACCOUNT_LOCKED'
  | 'FORBIDDEN_OWNER_ONLY'
  | 'LAST_OWNER_REQUIRED'
  | 'SESSION_INVALID'
  | 'SESSION_INACTIVITY_EXPIRED';

export class LocalAuthError extends Error {
  readonly code: LocalAuthErrorCode;
  constructor(code: LocalAuthErrorCode, message: string) {
    super(message);
    this.name = 'LocalAuthError';
    this.code = code;
  }
}

export interface LocalEmployeePermissions {
  canRecordExpense: boolean;
  canRecordMerma: boolean;
  canViewCashboxMetrics: boolean;
  canCreatePurchase: boolean;
}

export const OWNER_PERMISSIONS: Readonly<LocalEmployeePermissions> = {
  canRecordExpense: true,
  canRecordMerma: true,
  canViewCashboxMetrics: true,
  canCreatePurchase: true,
};

export const DEFAULT_CASHIER_PERMISSIONS: Readonly<LocalEmployeePermissions> = {
  canRecordExpense: false,
  canRecordMerma: true,
  canViewCashboxMetrics: false,
  canCreatePurchase: false,
};

export interface LocalEmployeeAccount {
  employeeId: string;
  storeId: string;
  fullName: string;
  username: string;
  role: 'OWNER' | 'CASHIER';
  active: boolean;
  permissions: LocalEmployeePermissions;
  failedAttempts: number;
  lockedUntilMs: number | null;
  isLocked: boolean;
  createdAt: string;
}

export interface LocalSession {
  sessionId: string;
  storeId: string;
  employeeId: string;
  fullName: string;
  username: string;
  role: 'OWNER' | 'CASHIER';
  permissions: LocalEmployeePermissions;
  createdAtMs: number;
  lastActivityAtMs: number;
  expiresAtMs: number;
}

export interface LocalAuthAuditEntry {
  id: string;
  storeId: string;
  actorEmployeeId: string | null;
  actorName: string | null;
  targetEmployeeId: string | null;
  targetName: string | null;
  eventType: string;
  details: Record<string, unknown>;
  createdAt: string;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Hashes a 4-to-6-digit local PIN with RFC 2898 PBKDF2-HMAC-SHA256 (100,000 iterations) and CSPRNG salt.
 */
export function hashLocalPinStrong(pin: string, saltHex?: string): string {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new LocalAuthError('INVALID_PIN_FORMAT', 'El PIN local debe tener entre 4 y 6 dígitos numéricos.');
  }
  const salt = saltHex ?? generateSaltHex(16);
  const derived = deriveKeyPbkdf2Sha256({
    passphrase: pin,
    saltHex: salt,
    iterations: LOCAL_PIN_PBKDF2_ITERATIONS,
    keyLengthBytes: 32,
  });
  return `pbkdf2_sha256:${LOCAL_PIN_PBKDF2_ITERATIONS}:${salt}:${derived}`;
}

/**
 * Verifies a local PIN against a stored PBKDF2-HMAC-SHA256 hash (supports migrated >=10,000 and new 100,000 hashes).
 */
export function verifyLocalPinHash(pin: string, storedHash: string): boolean {
  if (!/^\d{4,6}$/.test(pin)) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expected = parts[3];
  if (!Number.isSafeInteger(iterations) || iterations < 10_000 || !salt || !expected) return false;
  const actual = deriveKeyPbkdf2Sha256({
    passphrase: pin,
    saltHex: salt,
    iterations,
    keyLengthBytes: 32,
  });
  return constantTimeEqualHex(actual, expected);
}

function normalizeUsername(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(clean)) {
    throw new LocalAuthError(
      'INVALID_USERNAME',
      'El usuario local debe tener entre 2 y 32 caracteres (letras, números, punto, guion o guion bajo).',
    );
  }
  return clean;
}

function parsePermissions(role: 'OWNER' | 'CASHIER', jsonStr: string | null): LocalEmployeePermissions {
  if (role === 'OWNER') {
    return { ...OWNER_PERMISSIONS };
  }
  if (!jsonStr) {
    return { ...DEFAULT_CASHIER_PERMISSIONS };
  }
  try {
    const raw = JSON.parse(jsonStr) as Partial<LocalEmployeePermissions>;
    return {
      canRecordExpense: Boolean(raw.canRecordExpense),
      canRecordMerma: raw.canRecordMerma !== undefined ? Boolean(raw.canRecordMerma) : true,
      canViewCashboxMetrics: Boolean(raw.canViewCashboxMetrics),
      canCreatePurchase: Boolean(raw.canCreatePurchase),
    };
  } catch {
    return { ...DEFAULT_CASHIER_PERMISSIONS };
  }
}

/**
 * 100% Local-First / Offline-First authentication & RBAC engine backed directly by SQLCipher.
 * Requires ZERO network calls, ZERO external backend, and ZERO default credentials.
 */
export class LocalAuthService {
  private readonly db: SqliteExecutor;
  private readonly maxFailedAttempts: number;
  private readonly lockoutMs: number;
  private readonly inactivityTimeoutMs: number;
  private readonly sessionTtlMs: number;

  constructor(
    db: SqliteExecutor,
    options?: {
      maxFailedAttempts?: number;
      lockoutMs?: number;
      inactivityTimeoutMs?: number;
      sessionTtlMs?: number;
    },
  ) {
    this.db = db;
    this.maxFailedAttempts = options?.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS;
    this.lockoutMs = options?.lockoutMs ?? DEFAULT_LOCKOUT_MS;
    this.inactivityTimeoutMs = options?.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
    this.sessionTtlMs = options?.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  }

  private recordAudit(params: {
    storeId: string;
    actorEmployeeId?: string | null;
    targetEmployeeId?: string | null;
    eventType: string;
    details: Record<string, unknown>;
    nowIso: string;
  }): void {
    this.db.run(
      `INSERT INTO local_auth_audit_logs (
        id, store_id, actor_employee_id, target_employee_id, event_type, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        portableCryptoProvider.makeId('laud'),
        params.storeId,
        params.actorEmployeeId ?? null,
        params.targetEmployeeId ?? null,
        params.eventType,
        JSON.stringify(params.details),
        params.nowIso,
      ],
    );
  }

  private assertActiveOwner(storeId: string, actorEmployeeId: string): void {
    const actor = this.db.get<{ id: string; role: string; active: number }>(
      `SELECT id, role, active FROM employees WHERE id = ? AND store_id = ?`,
      [actorEmployeeId, storeId],
    );
    if (!actor || actor.active !== 1 || actor.role !== 'OWNER') {
      throw new LocalAuthError(
        'FORBIDDEN_OWNER_ONLY',
        'Esta operación administrativa requiere un usuario OWNER activo.',
      );
    }
  }

  /**
   * Non-destructive upgrade for an already-provisioned local DB (e.g. existing `merchant_os_demo.db`):
   * Migrates the existing `owners.pin_hash` into `local_auth_credentials` without inventing any PIN.
   */
  migrateLegacyOwnerIfNeeded(storeId: string, nowIso?: string): boolean {
    const existingCreds = this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM local_auth_credentials WHERE store_id = ?`,
      [storeId],
    );
    if ((existingCreds?.cnt ?? 0) > 0) return false;

    const ownerRow = this.db.get<{ owner_id: string; full_name: string; pin_hash: string; created_at: string }>(
      `SELECT o.id AS owner_id, o.full_name, o.pin_hash, o.created_at
       FROM stores s JOIN owners o ON o.id = s.owner_id
       WHERE s.id = ?`,
      [storeId],
    );
    if (!ownerRow) return false;

    const ts = nowIso ?? new Date().toISOString();
    let ownerEmp = this.db.get<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM employees WHERE store_id = ? AND role = 'OWNER' ORDER BY created_at ASC LIMIT 1`,
      [storeId],
    );

    this.db.transaction(() => {
      if (!ownerEmp) {
        const empId = portableCryptoProvider.makeId('emp');
        this.db.run(
          `INSERT INTO employees (id, store_id, full_name, role, active, created_at) VALUES (?, ?, ?, 'OWNER', 1, ?)`,
          [empId, storeId, ownerRow.full_name, ts],
        );
        ownerEmp = { id: empId, full_name: ownerRow.full_name };
      }

      this.db.run(
        `INSERT OR IGNORE INTO local_auth_credentials (
          employee_id, store_id, username, pin_hash, permissions_json,
          failed_attempts, locked_until_ms, pin_updated_at, created_at
        ) VALUES (?, ?, 'dueno', ?, ?, 0, NULL, ?, ?)`,
        [
          ownerEmp.id,
          storeId,
          ownerRow.pin_hash,
          JSON.stringify(OWNER_PERMISSIONS),
          ts,
          ownerRow.created_at,
        ],
      );
      this.recordAudit({
        storeId,
        actorEmployeeId: ownerEmp.id,
        targetEmployeeId: ownerEmp.id,
        eventType: 'LEGACY_OWNER_MIGRATED_LOCAL',
        details: { username: 'dueno' },
        nowIso: ts,
      });
    });

    return true;
  }

  /**
   * Registers the initial OWNER local credential during clean first store provisioning.
   */
  provisionInitialOwnerCredential(input: {
    storeId: string;
    employeeId: string;
    username: string;
    pin: string;
    nowIso?: string;
  }): void {
    const username = normalizeUsername(input.username);
    const pinHash = hashLocalPinStrong(input.pin);
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db.transaction(() => {
      // Keep owners.pin_hash aligned so StoreEngine Owner PIN checks validate the same strong hash!
      this.db.run(
        `UPDATE owners SET pin_hash = ? WHERE id = (SELECT owner_id FROM stores WHERE id = ?)`,
        [pinHash, input.storeId],
      );
      this.db.run(
        `INSERT OR IGNORE INTO local_auth_credentials (
          employee_id, store_id, username, pin_hash, permissions_json,
          failed_attempts, locked_until_ms, pin_updated_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
        [
          input.employeeId,
          input.storeId,
          username,
          pinHash,
          JSON.stringify(OWNER_PERMISSIONS),
          nowIso,
          nowIso,
        ],
      );
      this.recordAudit({
        storeId: input.storeId,
        actorEmployeeId: input.employeeId,
        targetEmployeeId: input.employeeId,
        eventType: 'LOCAL_OWNER_PROVISIONED',
        details: { username },
        nowIso,
      });
    });
  }

  listAccounts(storeId: string, nowMs = Date.now()): LocalEmployeeAccount[] {
    const rows = this.db.all<{
      employee_id: string;
      store_id: string;
      full_name: string;
      username: string;
      role: 'OWNER' | 'CASHIER';
      active: number;
      permissions_json: string;
      failed_attempts: number;
      locked_until_ms: number | null;
      created_at: string;
    }>(
      `SELECT c.employee_id, c.store_id, e.full_name, c.username, e.role, e.active,
              c.permissions_json, c.failed_attempts, c.locked_until_ms, c.created_at
       FROM local_auth_credentials c
       JOIN employees e ON e.id = c.employee_id
       WHERE c.store_id = ?
       ORDER BY (CASE WHEN e.role = 'OWNER' THEN 0 ELSE 1 END) ASC, c.created_at ASC`,
      [storeId],
    );

    return rows.map((r) => ({
      employeeId: r.employee_id,
      storeId: r.store_id,
      fullName: r.full_name,
      username: r.username,
      role: r.role,
      active: r.active === 1,
      permissions: parsePermissions(r.role, r.permissions_json),
      failedAttempts: r.failed_attempts,
      lockedUntilMs: r.locked_until_ms,
      isLocked: r.locked_until_ms !== null && nowMs < r.locked_until_ms,
      createdAt: r.created_at,
    }));
  }

  /**
   * Local offline login via username + PIN against SQLCipher (zero HTTP).
   * Enforces brute-force lockout, active account check, and full attempt audit logging.
   */
  loginLocal(input: {
    storeId: string;
    username: string;
    pin: string;
    nowMs?: number;
  }): LocalSession {
    const nowMs = input.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanUser = input.username.trim().toLowerCase();

    const row = this.db.get<{
      employee_id: string;
      full_name: string;
      username: string;
      role: 'OWNER' | 'CASHIER';
      active: number;
      pin_hash: string;
      permissions_json: string;
      failed_attempts: number;
      locked_until_ms: number | null;
    }>(
      `SELECT c.employee_id, e.full_name, c.username, e.role, e.active, c.pin_hash,
              c.permissions_json, c.failed_attempts, c.locked_until_ms
       FROM local_auth_credentials c
       JOIN employees e ON e.id = c.employee_id
       WHERE c.store_id = ? AND lower(trim(c.username)) = ?`,
      [input.storeId, cleanUser],
    );

    if (!row) {
      this.recordAudit({
        storeId: input.storeId,
        eventType: 'LOGIN_FAILED_UNKNOWN_USER',
        details: { username: cleanUser },
        nowIso,
      });
      throw new LocalAuthError('INVALID_CREDENTIALS', 'Usuario o PIN incorrecto.');
    }

    if (row.active !== 1) {
      this.recordAudit({
        storeId: input.storeId,
        targetEmployeeId: row.employee_id,
        eventType: 'LOGIN_BLOCKED_DISABLED',
        details: { username: row.username },
        nowIso,
      });
      throw new LocalAuthError(
        'ACCOUNT_DISABLED',
        'Esta cuenta local está desactivada. Solicita activación al propietario (OWNER).',
      );
    }

    let priorFails = row.failed_attempts;
    if (row.locked_until_ms !== null) {
      if (nowMs < row.locked_until_ms) {
        const remainingSec = Math.max(1, Math.ceil((row.locked_until_ms - nowMs) / 1000));
        this.recordAudit({
          storeId: input.storeId,
          targetEmployeeId: row.employee_id,
          eventType: 'LOGIN_BLOCKED_LOCKOUT',
          details: { username: row.username, remainingSec },
          nowIso,
        });
        throw new LocalAuthError(
          'ACCOUNT_LOCKED',
          `Cuenta bloqueada temporalmente por intentos fallidos. Reintenta en ${remainingSec}s o solicita desbloqueo al OWNER.`,
        );
      }
      priorFails = 0;
      this.db.run(
        `UPDATE local_auth_credentials SET failed_attempts = 0, locked_until_ms = NULL WHERE employee_id = ?`,
        [row.employee_id],
      );
    }

    const ok = verifyLocalPinHash(input.pin, row.pin_hash);
    if (!ok) {
      const nextFails = priorFails + 1;
      const lockedUntil = nextFails >= this.maxFailedAttempts ? nowMs + this.lockoutMs : null;
      this.db.run(
        `UPDATE local_auth_credentials SET failed_attempts = ?, locked_until_ms = ? WHERE employee_id = ?`,
        [nextFails, lockedUntil, row.employee_id],
      );
      this.recordAudit({
        storeId: input.storeId,
        targetEmployeeId: row.employee_id,
        eventType: lockedUntil ? 'ACCOUNT_LOCKED_BRUTE_FORCE' : 'LOGIN_FAILED_BAD_PIN',
        details: { username: row.username, failedAttempts: nextFails },
        nowIso,
      });
      if (lockedUntil !== null) {
        throw new LocalAuthError(
          'ACCOUNT_LOCKED',
          `Demasiados intentos fallidos (${nextFails}). Cuenta bloqueada temporalmente.`,
        );
      }
      throw new LocalAuthError(
        'INVALID_CREDENTIALS',
        `PIN incorrecto (intento ${nextFails} de ${this.maxFailedAttempts}).`,
      );
    }

    const sessionId = portableCryptoProvider.makeId('lses');
    const expiresAtMs = nowMs + this.sessionTtlMs;
    const permissions = parsePermissions(row.role, row.permissions_json);

    this.db.transaction(() => {
      this.db.run(
        `UPDATE local_auth_credentials SET failed_attempts = 0, locked_until_ms = NULL WHERE employee_id = ?`,
        [row.employee_id],
      );
      // Single active local session on POS device: revoke previous local sessions cleanly
      this.db.run(`UPDATE local_auth_sessions SET revoked = 1 WHERE store_id = ? AND revoked = 0`, [input.storeId]);
      this.db.run(
        `INSERT INTO local_auth_sessions (
          id, store_id, employee_id, role, created_at_ms, last_activity_at_ms, expires_at_ms, revoked
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        [sessionId, input.storeId, row.employee_id, row.role, nowMs, nowMs, expiresAtMs],
      );
      this.recordAudit({
        storeId: input.storeId,
        actorEmployeeId: row.employee_id,
        targetEmployeeId: row.employee_id,
        eventType: 'LOCAL_LOGIN_SUCCESS',
        details: { username: row.username, role: row.role },
        nowIso,
      });
    });

    return {
      sessionId,
      storeId: input.storeId,
      employeeId: row.employee_id,
      fullName: row.full_name,
      username: row.username,
      role: row.role,
      permissions,
      createdAtMs: nowMs,
      lastActivityAtMs: nowMs,
      expiresAtMs,
    };
  }

  /**
   * Validates & refreshes an active local session; automatically revokes and locks if inactive > timeout.
   */
  validateAndTouchSession(sessionId: string, nowMs = Date.now()): LocalSession {
    const row = this.db.get<{
      id: string;
      store_id: string;
      employee_id: string;
      role: 'OWNER' | 'CASHIER';
      created_at_ms: number;
      last_activity_at_ms: number;
      expires_at_ms: number;
      revoked: number;
      full_name: string;
      username: string;
      active: number;
      permissions_json: string;
    }>(
      `SELECT s.*, e.full_name, e.active, c.username, c.permissions_json
       FROM local_auth_sessions s
       JOIN employees e ON e.id = s.employee_id
       JOIN local_auth_credentials c ON c.employee_id = s.employee_id
       WHERE s.id = ?`,
      [sessionId],
    );
    if (!row || row.revoked === 1 || row.active !== 1 || nowMs >= row.expires_at_ms) {
      throw new LocalAuthError('SESSION_INVALID', 'Sesión local expirada o revocada.');
    }
    if (nowMs - row.last_activity_at_ms > this.inactivityTimeoutMs) {
      this.db.run(`UPDATE local_auth_sessions SET revoked = 1 WHERE id = ?`, [row.id]);
      this.recordAudit({
        storeId: row.store_id,
        actorEmployeeId: row.employee_id,
        targetEmployeeId: row.employee_id,
        eventType: 'SESSION_INACTIVITY_LOCKED',
        details: { username: row.username },
        nowIso: new Date(nowMs).toISOString(),
      });
      throw new LocalAuthError('SESSION_INACTIVITY_EXPIRED', 'Sesión bloqueada por inactividad. Ingresa tu PIN.');
    }
    this.db.run(`UPDATE local_auth_sessions SET last_activity_at_ms = ? WHERE id = ?`, [nowMs, row.id]);
    return {
      sessionId: row.id,
      storeId: row.store_id,
      employeeId: row.employee_id,
      fullName: row.full_name,
      username: row.username,
      role: row.role,
      permissions: parsePermissions(row.role, row.permissions_json),
      createdAtMs: row.created_at_ms,
      lastActivityAtMs: nowMs,
      expiresAtMs: row.expires_at_ms,
    };
  }

  getActiveSession(storeId: string, nowMs = Date.now()): LocalSession | null {
    const row = this.db.get<{ id: string }>(
      `SELECT id FROM local_auth_sessions
       WHERE store_id = ? AND revoked = 0 AND expires_at_ms > ?
       ORDER BY created_at_ms DESC LIMIT 1`,
      [storeId, nowMs],
    );
    if (!row) return null;
    try {
      return this.validateAndTouchSession(row.id, nowMs);
    } catch {
      return null;
    }
  }

  logoutSession(sessionId: string, nowMs = Date.now()): void {
    const row = this.db.get<{ store_id: string; employee_id: string }>(
      `SELECT store_id, employee_id FROM local_auth_sessions WHERE id = ?`,
      [sessionId],
    );
    if (!row) return;
    this.db.transaction(() => {
      this.db.run(`UPDATE local_auth_sessions SET revoked = 1 WHERE id = ?`, [sessionId]);
      this.recordAudit({
        storeId: row.store_id,
        actorEmployeeId: row.employee_id,
        targetEmployeeId: row.employee_id,
        eventType: 'LOCAL_LOGOUT',
        details: { sessionId },
        nowIso: new Date(nowMs).toISOString(),
      });
    });
  }

  // === OWNER-ONLY LOCAL USER ADMINISTRATION ===

  createCashier(input: {
    storeId: string;
    actorEmployeeId: string;
    fullName: string;
    username: string;
    pin: string;
    permissions?: Partial<LocalEmployeePermissions>;
    nowIso?: string;
  }): LocalEmployeeAccount {
    this.assertActiveOwner(input.storeId, input.actorEmployeeId);
    const cleanName = input.fullName.trim();
    if (!cleanName) {
      throw new LocalAuthError('INVALID_USERNAME', 'El nombre del empleado es obligatorio.');
    }
    const username = normalizeUsername(input.username);
    const pinHash = hashLocalPinStrong(input.pin);
    const nowIso = input.nowIso ?? new Date().toISOString();
    const empId = portableCryptoProvider.makeId('emp');
    const perms: LocalEmployeePermissions = {
      ...DEFAULT_CASHIER_PERMISSIONS,
      ...(input.permissions ?? {}),
    };

    try {
      this.db.transaction(() => {
        this.db.run(
          `INSERT INTO employees (id, store_id, full_name, role, active, created_at)
           VALUES (?, ?, ?, 'CASHIER', 1, ?)`,
          [empId, input.storeId, cleanName, nowIso],
        );
        this.db.run(
          `INSERT INTO local_auth_credentials (
            employee_id, store_id, username, pin_hash, permissions_json,
            failed_attempts, locked_until_ms, pin_updated_at, created_at
          ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
          [empId, input.storeId, username, pinHash, JSON.stringify(perms), nowIso, nowIso],
        );
        this.recordAudit({
          storeId: input.storeId,
          actorEmployeeId: input.actorEmployeeId,
          targetEmployeeId: empId,
          eventType: 'CASHIER_CREATED',
          details: { username, fullName: cleanName, permissions: perms },
          nowIso,
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/UNIQUE constraint failed/i.test(msg)) {
        throw new LocalAuthError('USERNAME_EXISTS', `El usuario "${username}" ya existe en este comercio.`);
      }
      throw err;
    }

    return {
      employeeId: empId,
      storeId: input.storeId,
      fullName: cleanName,
      username,
      role: 'CASHIER',
      active: true,
      permissions: perms,
      failedAttempts: 0,
      lockedUntilMs: null,
      isLocked: false,
      createdAt: nowIso,
    };
  }

  updateCashierPermissions(input: {
    storeId: string;
    actorEmployeeId: string;
    targetEmployeeId: string;
    permissions: Partial<LocalEmployeePermissions>;
    nowIso?: string;
  }): LocalEmployeeAccount {
    this.assertActiveOwner(input.storeId, input.actorEmployeeId);
    const nowIso = input.nowIso ?? new Date().toISOString();
    const target = this.db.get<{ role: 'OWNER' | 'CASHIER'; permissions_json: string; username: string }>(
      `SELECT e.role, c.permissions_json, c.username
       FROM employees e JOIN local_auth_credentials c ON c.employee_id = e.id
       WHERE e.id = ? AND e.store_id = ?`,
      [input.targetEmployeeId, input.storeId],
    );
    if (!target) {
      throw new LocalAuthError('EMPLOYEE_NOT_FOUND', 'Empleado no encontrado.');
    }
    if (target.role === 'OWNER') {
      throw new LocalAuthError('FORBIDDEN_OWNER_ONLY', 'Los permisos del OWNER siempre son completos.');
    }
    const nextPerms: LocalEmployeePermissions = {
      ...parsePermissions('CASHIER', target.permissions_json),
      ...input.permissions,
    };
    this.db.transaction(() => {
      this.db.run(`UPDATE local_auth_credentials SET permissions_json = ? WHERE employee_id = ?`, [
        JSON.stringify(nextPerms),
        input.targetEmployeeId,
      ]);
      this.recordAudit({
        storeId: input.storeId,
        actorEmployeeId: input.actorEmployeeId,
        targetEmployeeId: input.targetEmployeeId,
        eventType: 'PERMISSIONS_UPDATED',
        details: { username: target.username, permissions: nextPerms },
        nowIso,
      });
    });
    return this.listAccounts(input.storeId).find((a) => a.employeeId === input.targetEmployeeId)!;
  }

  setEmployeeActiveOrUnlock(input: {
    storeId: string;
    actorEmployeeId: string;
    targetEmployeeId: string;
    active?: boolean;
    unlock?: boolean;
    nowIso?: string;
  }): LocalEmployeeAccount {
    this.assertActiveOwner(input.storeId, input.actorEmployeeId);
    const nowIso = input.nowIso ?? new Date().toISOString();
    const target = this.db.get<{ id: string; role: 'OWNER' | 'CASHIER'; active: number; username: string }>(
      `SELECT e.id, e.role, e.active, c.username
       FROM employees e JOIN local_auth_credentials c ON c.employee_id = e.id
       WHERE e.id = ? AND e.store_id = ?`,
      [input.targetEmployeeId, input.storeId],
    );
    if (!target) {
      throw new LocalAuthError('EMPLOYEE_NOT_FOUND', 'Empleado no encontrado.');
    }
    if (input.active === false && target.role === 'OWNER' && target.active === 1) {
      const ownersCnt = this.db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM employees WHERE store_id = ? AND role = 'OWNER' AND active = 1`,
        [input.storeId],
      );
      if ((ownersCnt?.cnt ?? 0) <= 1) {
        throw new LocalAuthError(
          'LAST_OWNER_REQUIRED',
          'No puedes desactivar la única cuenta OWNER activa del comercio.',
        );
      }
    }

    this.db.transaction(() => {
      if (typeof input.active === 'boolean') {
        this.db.run(`UPDATE employees SET active = ? WHERE id = ? AND store_id = ?`, [
          input.active ? 1 : 0,
          target.id,
          input.storeId,
        ]);
        if (!input.active) {
          this.db.run(`UPDATE local_auth_sessions SET revoked = 1 WHERE employee_id = ?`, [target.id]);
        }
        this.recordAudit({
          storeId: input.storeId,
          actorEmployeeId: input.actorEmployeeId,
          targetEmployeeId: target.id,
          eventType: input.active ? 'EMPLOYEE_ACTIVATED' : 'EMPLOYEE_DEACTIVATED',
          details: { username: target.username },
          nowIso,
        });
      }
      if (input.unlock) {
        this.db.run(
          `UPDATE local_auth_credentials SET failed_attempts = 0, locked_until_ms = NULL WHERE employee_id = ?`,
          [target.id],
        );
        this.recordAudit({
          storeId: input.storeId,
          actorEmployeeId: input.actorEmployeeId,
          targetEmployeeId: target.id,
          eventType: 'EMPLOYEE_UNLOCKED',
          details: { username: target.username },
          nowIso,
        });
      }
    });

    return this.listAccounts(input.storeId).find((a) => a.employeeId === target.id)!;
  }

  resetEmployeePin(input: {
    storeId: string;
    actorEmployeeId: string;
    targetEmployeeId: string;
    newPin: string;
    nowIso?: string;
  }): void {
    this.assertActiveOwner(input.storeId, input.actorEmployeeId);
    const newHash = hashLocalPinStrong(input.newPin);
    const nowIso = input.nowIso ?? new Date().toISOString();
    const target = this.db.get<{ id: string; role: 'OWNER' | 'CASHIER'; username: string }>(
      `SELECT e.id, e.role, c.username
       FROM employees e JOIN local_auth_credentials c ON c.employee_id = e.id
       WHERE e.id = ? AND e.store_id = ?`,
      [input.targetEmployeeId, input.storeId],
    );
    if (!target) {
      throw new LocalAuthError('EMPLOYEE_NOT_FOUND', 'Empleado no encontrado.');
    }

    this.db.transaction(() => {
      this.db.run(
        `UPDATE local_auth_credentials
         SET pin_hash = ?, failed_attempts = 0, locked_until_ms = NULL, pin_updated_at = ?
         WHERE employee_id = ?`,
        [newHash, nowIso, target.id],
      );
      if (target.role === 'OWNER') {
        this.db.run(
          `UPDATE owners SET pin_hash = ? WHERE id = (SELECT owner_id FROM stores WHERE id = ?)`,
          [newHash, input.storeId],
        );
      }
      // Revoke sessions of target employee (except keep actor's session if OWNER reset their own PIN? Revoking target's other sessions is safest)
      if (target.id !== input.actorEmployeeId) {
        this.db.run(`UPDATE local_auth_sessions SET revoked = 1 WHERE employee_id = ?`, [target.id]);
      }
      this.recordAudit({
        storeId: input.storeId,
        actorEmployeeId: input.actorEmployeeId,
        targetEmployeeId: target.id,
        eventType: 'EMPLOYEE_PIN_RESET',
        details: { username: target.username },
        nowIso,
      });
    });
  }

  listAuditLogs(storeId: string, limit = 60): LocalAuthAuditEntry[] {
    const clamped = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db.all<{
      id: string;
      store_id: string;
      actor_employee_id: string | null;
      actor_name: string | null;
      target_employee_id: string | null;
      target_name: string | null;
      event_type: string;
      details_json: string;
      created_at: string;
    }>(
      `SELECT l.id, l.store_id, l.actor_employee_id, a.full_name AS actor_name,
              l.target_employee_id, t.full_name AS target_name,
              l.event_type, l.details_json, l.created_at
       FROM local_auth_audit_logs l
       LEFT JOIN employees a ON a.id = l.actor_employee_id
       LEFT JOIN employees t ON t.id = l.target_employee_id
       WHERE l.store_id = ?
       ORDER BY l.created_at DESC, l.rowid DESC
       LIMIT ?`,
      [storeId, clamped],
    );
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      actorEmployeeId: r.actor_employee_id,
      actorName: r.actor_name,
      targetEmployeeId: r.target_employee_id,
      targetName: r.target_name,
      eventType: r.event_type,
      details: JSON.parse(r.details_json) as Record<string, unknown>,
      createdAt: r.created_at,
    }));
  }
}
