import crypto, { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SqliteExecutor } from './sqlite-types.ts';
import { makeId } from './ids.ts';

export class AuthSecurityError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.name = 'AuthSecurityError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const COMMON_WEAK_PASSWORDS = new Set([
  'password1234!',
  'admin1234567!',
  'qwerty123456!',
  '123456789012',
  'contraseña123!',
]);

/**
 * Enforces strong password policy (min 12 chars, upper, lower, digit, symbol).
 * Rejects short PIN-only or common passwords (Security Addendum #3).
 */
export function validatePasswordPolicy(password: string): void {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new AuthSecurityError(
      'WEAK_PASSWORD',
      'La contraseña debe tener entre 12 y 128 caracteres (no usar solo PIN de 4 dígitos).',
      400,
    );
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new AuthSecurityError(
      'WEAK_PASSWORD',
      'La contraseña debe incluir mayúsculas, minúsculas, números y símbolos.',
      400,
    );
  }
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw new AuthSecurityError('WEAK_PASSWORD', 'Contraseña demasiado común.', 400);
  }
}

interface Argon2SyncFn {
  (
    algorithm: 'argon2id',
    parameters: {
      message: Buffer | string;
      nonce: Buffer;
      passes: number;
      memory: number;
      parallelism: number;
      tagLength: number;
    },
  ): Buffer;
}

const argon2Sync = (crypto as unknown as { argon2Sync: Argon2SyncFn }).argon2Sync;

const ARGON2_MEMORY_KIB = 65536; // 64 MiB (OWASP recommended minimum)
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LEN = 32;

/**
 * Hashes a password with RFC 9106 Argon2id and an individual 16-byte random salt.
 */
export function hashPasswordArgon2id(password: string, customSalt?: Buffer): string {
  validatePasswordPolicy(password);
  const salt = customSalt ?? randomBytes(16);
  const tag = argon2Sync('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: salt,
    passes: ARGON2_PASSES,
    memory: ARGON2_MEMORY_KIB,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LEN,
  });
  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${salt.toString('base64')}$${tag.toString('base64')}`;
}

export function verifyPasswordArgon2id(password: string, encodedHash: string): boolean {
  const parts = encodedHash.split('$');
  // Expected: ['', 'argon2id', 'v=19', 'm=65536,t=3,p=1', '<saltB64>', '<tagB64>']
  if (parts.length !== 6 || parts[1] !== 'argon2id') return false;
  const paramStr = parts[3]!;
  const saltB64 = parts[4]!;
  const tagB64 = parts[5]!;

  const mMatch = /m=(\d+)/.exec(paramStr);
  const tMatch = /t=(\d+)/.exec(paramStr);
  const pMatch = /p=(\d+)/.exec(paramStr);
  if (!mMatch || !tMatch || !pMatch) return false;

  const memory = Number(mMatch[1]);
  const passes = Number(tMatch[1]);
  const parallelism = Number(pMatch[1]);
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(tagB64, 'base64');

  const actual = argon2Sync('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: salt,
    passes,
    memory,
    parallelism,
    tagLength: expected.length,
  });

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface AuthSessionClaims {
  sessionId: string;
  userId: string;
  storeId: string;
  role: 'OWNER' | 'CASHIER';
  expSec: number;
}

export interface AuthUserSummary {
  id: string;
  storeId: string;
  email: string;
  role: 'OWNER' | 'CASHIER';
  active: boolean;
  failedAttempts: number;
  lockedUntilSec: number | null;
  isLocked: boolean;
  activeSessionCount: number;
  createdAt: string;
}

export interface AuthSessionSummary {
  id: string;
  userId: string;
  email: string;
  storeId: string;
  role: 'OWNER' | 'CASHIER';
  expiresAtSec: number;
  revoked: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface AuthAdminAuditEntry {
  id: string;
  storeId: string;
  actorUserId: string;
  actorEmail: string | null;
  targetUserId: string | null;
  targetEmail: string | null;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export class AuthService {
  private readonly db: SqliteExecutor;
  private readonly tokenSecret: string;
  private readonly maxFailedAttempts: number;
  private readonly lockoutSeconds: number;

  constructor(params: {
    db: SqliteExecutor;
    tokenSecret: string;
    maxFailedAttempts?: number;
    lockoutSeconds?: number;
  }) {
    if (!params.tokenSecret || params.tokenSecret.length < 32) {
      throw new Error('AUTH_TOKEN_SECRET must be at least 32 characters');
    }
    this.db = params.db;
    this.tokenSecret = params.tokenSecret;
    this.maxFailedAttempts = params.maxFailedAttempts ?? 5;
    this.lockoutSeconds = params.lockoutSeconds ?? 900; // 15 min
    this.ensureSchemaUpToDate();
  }

  private ensureSchemaUpToDate(): void {
    try {
      const cols = this.db.all<{ name: string }>(`PRAGMA table_info(auth_users)`);
      if (cols.length > 0 && !cols.some((c) => c.name === 'active')) {
        this.db.run(`ALTER TABLE auth_users ADD COLUMN active INTEGER NOT NULL DEFAULT 1`);
      }
    } catch {
      // Table may not be initialized yet in tests that call initSchema later
    }
  }

  private recordAudit(params: {
    storeId: string;
    actorUserId: string;
    targetUserId?: string | null;
    action: string;
    details: Record<string, unknown>;
    nowIso: string;
  }): void {
    this.db.run(
      `INSERT INTO auth_admin_audit_logs (id, store_id, actor_user_id, target_user_id, action, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        makeId('aud'),
        params.storeId,
        params.actorUserId,
        params.targetUserId ?? null,
        params.action,
        JSON.stringify(params.details),
        params.nowIso,
      ],
    );
  }

  registerUser(input: {
    storeId: string;
    email: string;
    password: string;
    role: 'OWNER' | 'CASHIER';
    storeName?: string;
    ownerName?: string;
    primaryDeviceId?: string;
    allowStoreBootstrap?: boolean;
    actorUserId?: string;
    nowIso?: string;
  }): { userId: string; storeId: string; email: string; role: 'OWNER' | 'CASHIER' } {
    const storeId = input.storeId.trim();
    if (!storeId) {
      throw new AuthSecurityError('INVALID_STORE_ID', 'storeId es requerido', 400);
    }
    const emailNorm = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNorm)) {
      throw new AuthSecurityError('INVALID_EMAIL', 'Correo electrónico inválido', 400);
    }
    const passwordHash = hashPasswordArgon2id(input.password);
    const userId = makeId('usr');
    const nowIso = input.nowIso ?? new Date().toISOString();

    try {
      this.db.transaction(() => {
        const existingStore = this.db.get<{ id: string }>(`SELECT id FROM stores WHERE id = ?`, [storeId]);
        if (!existingStore && input.allowStoreBootstrap && input.role === 'OWNER') {
          const ownerId = makeId('own');
          const ownerName = input.ownerName?.trim() || emailNorm.split('@')[0] || 'Propietario';
          const storeName = input.storeName?.trim() || `Comercio ${storeId}`;
          const deviceId = input.primaryDeviceId?.trim() || 'dev_primary_android';
          // Non-usable placeholder hash: forces explicit local PIN setup and NEVER creates a default PIN
          this.db.run(
            `INSERT INTO owners (id, full_name, phone, email, pin_hash, created_at)
             VALUES (?, ?, '', ?, 'unconfigured_pin_reset_required', ?)`,
            [ownerId, ownerName, emailNorm, nowIso],
          );
          this.db.run(
            `INSERT INTO stores (id, owner_id, name, currency, primary_device_id, rfc, payout_clabe, created_at)
             VALUES (?, ?, ?, 'MXN', ?, NULL, NULL, ?)`,
            [storeId, ownerId, storeName, deviceId, nowIso],
          );
          this.db.run(
            `INSERT INTO employees (id, store_id, full_name, role, active, created_at)
             VALUES (?, ?, ?, 'OWNER', 1, ?)`,
            [makeId('emp'), storeId, ownerName, nowIso],
          );
        }

        this.db.run(
          `INSERT INTO auth_users (
            id, store_id, email, password_hash, role, active, failed_attempts, locked_until_sec, created_at
          ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, ?)`,
          [userId, storeId, emailNorm, passwordHash, input.role, nowIso],
        );

        const auditActor = input.actorUserId ?? userId;
        this.recordAudit({
          storeId,
          actorUserId: auditActor,
          targetUserId: userId,
          action: input.actorUserId ? 'USER_CREATED_BY_OWNER' : 'INITIAL_OWNER_REGISTERED',
          details: { email: emailNorm, role: input.role },
          nowIso,
        });
      });
    } catch (err) {
      if (err instanceof AuthSecurityError) throw err;
      const msg = err instanceof Error ? err.message : '';
      if (/UNIQUE constraint failed/i.test(msg)) {
        throw new AuthSecurityError('EMAIL_EXISTS', 'El correo ya está registrado', 409);
      }
      if (/FOREIGN KEY constraint failed/i.test(msg)) {
        throw new AuthSecurityError('STORE_NOT_FOUND', 'La tienda especificada no existe', 404);
      }
      throw err;
    }
    return { userId, storeId, email: emailNorm, role: input.role };
  }

  storeHasUsers(storeId: string): boolean {
    const row = this.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM auth_users WHERE store_id = ?`, [storeId]);
    return (row?.cnt ?? 0) > 0;
  }

  logout(sessionId: string, userId: string): void {
    this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE id = ? AND user_id = ?`, [sessionId, userId]);
  }

  login(input: {
    email: string;
    password: string;
    nowSec?: number;
    sessionTtlSec?: number;
  }): { token: string; claims: AuthSessionClaims } {
    const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
    const emailNorm = input.email.trim().toLowerCase();
    const user = this.db.get<{
      id: string;
      store_id: string;
      email: string;
      password_hash: string;
      role: 'OWNER' | 'CASHIER';
      active: number;
      failed_attempts: number;
      locked_until_sec: number | null;
    }>(`SELECT * FROM auth_users WHERE email = ?`, [emailNorm]);

    if (!user) {
      // Constant-time mitigation against timing-based email enumeration
      argon2Sync('argon2id', {
        message: Buffer.from(input.password || 'dummy', 'utf8'),
        nonce: Buffer.alloc(16, 1),
        passes: ARGON2_PASSES,
        memory: ARGON2_MEMORY_KIB,
        parallelism: ARGON2_PARALLELISM,
        tagLength: ARGON2_TAG_LEN,
      });
      throw new AuthSecurityError('INVALID_CREDENTIALS', 'Credenciales inválidas', 401);
    }

    if (user.active === 0) {
      throw new AuthSecurityError(
        'ACCOUNT_DISABLED',
        'Esta cuenta se encuentra desactivada. Contacta al propietario (OWNER) del comercio.',
        403,
      );
    }

    let priorFails = user.failed_attempts;
    if (user.locked_until_sec !== null) {
      if (nowSec < user.locked_until_sec) {
        throw new AuthSecurityError(
          'ACCOUNT_LOCKED',
          `Cuenta bloqueada temporalmente por intentos fallidos. Reintenta en ${user.locked_until_sec - nowSec}s.`,
          429,
        );
      }
      // Lockout expired -> reset failed attempt counter cleanly
      priorFails = 0;
      this.db.run(`UPDATE auth_users SET failed_attempts = 0, locked_until_sec = NULL WHERE id = ?`, [user.id]);
    }

    const ok = verifyPasswordArgon2id(input.password, user.password_hash);
    if (!ok) {
      const nextFails = priorFails + 1;
      const lockedUntil = nextFails >= this.maxFailedAttempts ? nowSec + this.lockoutSeconds : null;
      this.db.run(
        `UPDATE auth_users SET failed_attempts = ?, locked_until_sec = ? WHERE id = ?`,
        [nextFails, lockedUntil, user.id],
      );
      if (lockedUntil !== null) {
        throw new AuthSecurityError('ACCOUNT_LOCKED', 'Demasiados intentos fallidos. Cuenta bloqueada.', 429);
      }
      throw new AuthSecurityError('INVALID_CREDENTIALS', 'Credenciales inválidas', 401);
    }

    // Reset failed counter on valid login
    this.db.run(`UPDATE auth_users SET failed_attempts = 0, locked_until_sec = NULL WHERE id = ?`, [user.id]);

    const sessionId = makeId('ses');
    const expSec = nowSec + (input.sessionTtlSec ?? 3600 * 12);
    this.db.run(
      `INSERT INTO auth_sessions (id, user_id, store_id, role, expires_at_sec, revoked, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      [sessionId, user.id, user.store_id, user.role, expSec, new Date(nowSec * 1000).toISOString()],
    );

    const claims: AuthSessionClaims = {
      sessionId,
      userId: user.id,
      storeId: user.store_id,
      role: user.role,
      expSec,
    };
    const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.tokenSecret).update(payloadB64).digest('base64url');
    return { token: `${payloadB64}.${sig}`, claims };
  }

  verifyBearerToken(token: string, nowSec?: number): AuthSessionClaims {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new AuthSecurityError('INVALID_TOKEN', 'Token malformado', 401);
    }
    const [payloadB64, sigB64] = parts;
    const expected = createHmac('sha256', this.tokenSecret).update(payloadB64!).digest();
    const actual = Buffer.from(sigB64!, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new AuthSecurityError('INVALID_TOKEN', 'Firma de token inválida', 401);
    }
    const claims = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8')) as AuthSessionClaims;
    if (now >= claims.expSec) {
      throw new AuthSecurityError('TOKEN_EXPIRED', 'Sesión expirada', 401);
    }
    const session = this.db.get<{ revoked: number; expires_at_sec: number }>(
      `SELECT revoked, expires_at_sec FROM auth_sessions WHERE id = ? AND user_id = ?`,
      [claims.sessionId, claims.userId],
    );
    if (!session || session.revoked === 1 || now >= session.expires_at_sec) {
      throw new AuthSecurityError('SESSION_REVOKED', 'Sesión revocada o expirada', 401);
    }
    const userRow = this.db.get<{ active: number; role: 'OWNER' | 'CASHIER' }>(
      `SELECT active, role FROM auth_users WHERE id = ?`,
      [claims.userId],
    );
    if (!userRow || userRow.active === 0) {
      throw new AuthSecurityError('ACCOUNT_DISABLED', 'Cuenta desactivada', 403);
    }
    if (userRow.role !== claims.role) {
      throw new AuthSecurityError('SESSION_REVOKED', 'El rol de la cuenta cambió; inicia sesión nuevamente', 401);
    }
    return claims;
  }

  getUserProfile(userId: string, nowSec?: number): AuthUserSummary {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const row = this.db.get<{
      id: string;
      store_id: string;
      email: string;
      role: 'OWNER' | 'CASHIER';
      active: number;
      failed_attempts: number;
      locked_until_sec: number | null;
      created_at: string;
    }>(
      `SELECT id, store_id, email, role, active, failed_attempts, locked_until_sec, created_at
       FROM auth_users WHERE id = ?`,
      [userId],
    );
    if (!row) {
      throw new AuthSecurityError('USER_NOT_FOUND', 'Usuario no encontrado', 404);
    }
    const activeSessions = this.db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM auth_sessions WHERE user_id = ? AND revoked = 0 AND expires_at_sec > ?`,
      [row.id, now],
    );
    return {
      id: row.id,
      storeId: row.store_id,
      email: row.email,
      role: row.role,
      active: row.active === 1,
      failedAttempts: row.failed_attempts,
      lockedUntilSec: row.locked_until_sec,
      isLocked: row.locked_until_sec !== null && now < row.locked_until_sec,
      activeSessionCount: activeSessions?.cnt ?? 0,
      createdAt: row.created_at,
    };
  }

  listStoreUsers(storeId: string, nowSec?: number): AuthUserSummary[] {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const rows = this.db.all<{
      id: string;
      store_id: string;
      email: string;
      role: 'OWNER' | 'CASHIER';
      active: number;
      failed_attempts: number;
      locked_until_sec: number | null;
      created_at: string;
      active_sessions: number;
    }>(
      `SELECT u.id, u.store_id, u.email, u.role, u.active, u.failed_attempts, u.locked_until_sec, u.created_at,
              (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked = 0 AND s.expires_at_sec > ?) AS active_sessions
       FROM auth_users u
       WHERE u.store_id = ?
       ORDER BY u.created_at ASC`,
      [now, storeId],
    );
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      email: r.email,
      role: r.role,
      active: r.active === 1,
      failedAttempts: r.failed_attempts,
      lockedUntilSec: r.locked_until_sec,
      isLocked: r.locked_until_sec !== null && now < r.locked_until_sec,
      activeSessionCount: r.active_sessions ?? 0,
      createdAt: r.created_at,
    }));
  }

  updateUserRole(input: {
    storeId: string;
    actorUserId: string;
    targetUserId: string;
    newRole: 'OWNER' | 'CASHIER';
    nowIso?: string;
  }): AuthUserSummary {
    if (input.newRole !== 'OWNER' && input.newRole !== 'CASHIER') {
      throw new AuthSecurityError('INVALID_ROLE', 'Rol inválido; usa OWNER o CASHIER', 400);
    }
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db.transaction(() => {
      const target = this.db.get<{ id: string; email: string; role: 'OWNER' | 'CASHIER'; active: number }>(
        `SELECT id, email, role, active FROM auth_users WHERE id = ? AND store_id = ?`,
        [input.targetUserId, input.storeId],
      );
      if (!target) {
        throw new AuthSecurityError('USER_NOT_FOUND', 'Usuario no encontrado en esta tienda', 404);
      }
      if (target.role === 'OWNER' && input.newRole !== 'OWNER' && target.active === 1) {
        const ownersCnt = this.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM auth_users WHERE store_id = ? AND role = 'OWNER' AND active = 1`,
          [input.storeId],
        );
        if ((ownersCnt?.cnt ?? 0) <= 1) {
          throw new AuthSecurityError(
            'LAST_OWNER_REQUIRED',
            'Debe permanecer al menos una cuenta OWNER activa en la tienda.',
            409,
          );
        }
      }
      this.db.run(`UPDATE auth_users SET role = ? WHERE id = ? AND store_id = ?`, [
        input.newRole,
        target.id,
        input.storeId,
      ]);
      // Revoke active sessions of target user so new role takes effect immediately
      this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?`, [target.id]);
      this.recordAudit({
        storeId: input.storeId,
        actorUserId: input.actorUserId,
        targetUserId: target.id,
        action: 'ROLE_UPDATED',
        details: { email: target.email, previousRole: target.role, newRole: input.newRole },
        nowIso,
      });
    });
    return this.getUserProfile(input.targetUserId);
  }

  updateUserStatus(input: {
    storeId: string;
    actorUserId: string;
    targetUserId: string;
    active?: boolean;
    unlock?: boolean;
    nowIso?: string;
  }): AuthUserSummary {
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db.transaction(() => {
      const target = this.db.get<{
        id: string;
        email: string;
        role: 'OWNER' | 'CASHIER';
        active: number;
        failed_attempts: number;
        locked_until_sec: number | null;
      }>(
        `SELECT id, email, role, active, failed_attempts, locked_until_sec FROM auth_users WHERE id = ? AND store_id = ?`,
        [input.targetUserId, input.storeId],
      );
      if (!target) {
        throw new AuthSecurityError('USER_NOT_FOUND', 'Usuario no encontrado en esta tienda', 404);
      }

      if (input.active === false && target.role === 'OWNER' && target.active === 1) {
        const ownersCnt = this.db.get<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM auth_users WHERE store_id = ? AND role = 'OWNER' AND active = 1`,
          [input.storeId],
        );
        if ((ownersCnt?.cnt ?? 0) <= 1) {
          throw new AuthSecurityError(
            'LAST_OWNER_REQUIRED',
            'No puedes desactivar la única cuenta OWNER activa de la tienda.',
            409,
          );
        }
      }

      if (typeof input.active === 'boolean') {
        this.db.run(`UPDATE auth_users SET active = ? WHERE id = ? AND store_id = ?`, [
          input.active ? 1 : 0,
          target.id,
          input.storeId,
        ]);
        if (!input.active) {
          this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?`, [target.id]);
        }
        this.recordAudit({
          storeId: input.storeId,
          actorUserId: input.actorUserId,
          targetUserId: target.id,
          action: input.active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
          details: { email: target.email, previousActive: target.active === 1, active: input.active },
          nowIso,
        });
      }

      if (input.unlock) {
        this.db.run(`UPDATE auth_users SET failed_attempts = 0, locked_until_sec = NULL WHERE id = ? AND store_id = ?`, [
          target.id,
          input.storeId,
        ]);
        this.recordAudit({
          storeId: input.storeId,
          actorUserId: input.actorUserId,
          targetUserId: target.id,
          action: 'USER_UNLOCKED',
          details: { email: target.email, previousFailedAttempts: target.failed_attempts },
          nowIso,
        });
      }
    });
    return this.getUserProfile(input.targetUserId);
  }

  adminResetPassword(input: {
    storeId: string;
    actorUserId: string;
    targetUserId: string;
    newPassword: string;
    nowIso?: string;
  }): void {
    const newHash = hashPasswordArgon2id(input.newPassword);
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db.transaction(() => {
      const target = this.db.get<{ id: string; email: string }>(
        `SELECT id, email FROM auth_users WHERE id = ? AND store_id = ?`,
        [input.targetUserId, input.storeId],
      );
      if (!target) {
        throw new AuthSecurityError('USER_NOT_FOUND', 'Usuario no encontrado en esta tienda', 404);
      }
      this.db.run(
        `UPDATE auth_users SET password_hash = ?, failed_attempts = 0, locked_until_sec = NULL WHERE id = ? AND store_id = ?`,
        [newHash, target.id, input.storeId],
      );
      this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?`, [target.id]);
      this.db.run(`UPDATE auth_recovery_tokens SET used = 1 WHERE user_id = ?`, [target.id]);
      this.recordAudit({
        storeId: input.storeId,
        actorUserId: input.actorUserId,
        targetUserId: target.id,
        action: 'PASSWORD_RESET_BY_OWNER',
        details: { email: target.email, sessionsRevoked: true },
        nowIso,
      });
    });
  }

  /**
   * Authenticated self-service password rotation:
   * - Verifies currentPassword against the authenticated user's Argon2id hash
   * - Enforces strong password policy (12–128 chars, upper, lower, digit, symbol)
   * - Updates ONLY password_hash for claims.userId + claims.storeId (never email/userId/role/storeId)
   * - Revokes all existing sessions and recovery tokens
   */
  changePassword(input: {
    userId: string;
    storeId: string;
    currentPassword: string;
    newPassword: string;
    nowIso?: string;
  }): void {
    if (typeof input.currentPassword !== 'string' || !input.currentPassword) {
      throw new AuthSecurityError('CURRENT_PASSWORD_REQUIRED', 'Debes proporcionar la contraseña actual.', 400);
    }
    if (typeof input.newPassword !== 'string') {
      throw new AuthSecurityError('WEAK_PASSWORD', 'La nueva contraseña debe ser texto válido.', 400);
    }

    const user = this.db.get<{ id: string; email: string; password_hash: string; active: number }>(
      `SELECT id, email, password_hash, active FROM auth_users WHERE id = ? AND store_id = ?`,
      [input.userId, input.storeId],
    );
    if (!user || user.active !== 1) {
      throw new AuthSecurityError('USER_NOT_FOUND', 'Usuario autenticado no encontrado o desactivado', 404);
    }

    const currentValid = verifyPasswordArgon2id(input.currentPassword, user.password_hash);
    if (!currentValid) {
      throw new AuthSecurityError('INVALID_CURRENT_PASSWORD', 'La contraseña actual es incorrecta.', 401);
    }
    if (input.currentPassword === input.newPassword) {
      throw new AuthSecurityError(
        'PASSWORD_REUSE_NOT_ALLOWED',
        'La nueva contraseña debe ser distinta a la contraseña actual.',
        400,
      );
    }

    const newHash = hashPasswordArgon2id(input.newPassword);
    const nowIso = input.nowIso ?? new Date().toISOString();

    this.db.transaction(() => {
      this.db.run(
        `UPDATE auth_users SET password_hash = ?, failed_attempts = 0, locked_until_sec = NULL WHERE id = ? AND store_id = ?`,
        [newHash, user.id, input.storeId],
      );
      this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?`, [user.id]);
      this.db.run(`UPDATE auth_recovery_tokens SET used = 1 WHERE user_id = ?`, [user.id]);
      this.recordAudit({
        storeId: input.storeId,
        actorUserId: user.id,
        targetUserId: user.id,
        action: 'PASSWORD_CHANGED_BY_USER',
        details: { email: user.email, sessionsRevoked: true },
        nowIso,
      });
    });
  }

  listStoreSessions(storeId: string, nowSec?: number): AuthSessionSummary[] {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const rows = this.db.all<{
      id: string;
      user_id: string;
      email: string;
      store_id: string;
      role: 'OWNER' | 'CASHIER';
      expires_at_sec: number;
      revoked: number;
      created_at: string;
    }>(
      `SELECT s.id, s.user_id, u.email, s.store_id, s.role, s.expires_at_sec, s.revoked, s.created_at
       FROM auth_sessions s
       JOIN auth_users u ON u.id = s.user_id
       WHERE s.store_id = ?
       ORDER BY s.created_at DESC
       LIMIT 100`,
      [storeId],
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      storeId: r.store_id,
      role: r.role,
      expiresAtSec: r.expires_at_sec,
      revoked: r.revoked === 1,
      isActive: r.revoked === 0 && now < r.expires_at_sec,
      createdAt: r.created_at,
    }));
  }

  revokeStoreSession(input: {
    storeId: string;
    actorUserId: string;
    sessionId: string;
    nowIso?: string;
  }): void {
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.db.transaction(() => {
      const ses = this.db.get<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM auth_sessions WHERE id = ? AND store_id = ?`,
        [input.sessionId, input.storeId],
      );
      if (!ses) {
        throw new AuthSecurityError('SESSION_NOT_FOUND', 'Sesión no encontrada en esta tienda', 404);
      }
      this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE id = ? AND store_id = ?`, [ses.id, input.storeId]);
      this.recordAudit({
        storeId: input.storeId,
        actorUserId: input.actorUserId,
        targetUserId: ses.user_id,
        action: 'SESSION_REVOKED_BY_OWNER',
        details: { sessionId: ses.id },
        nowIso,
      });
    });
  }

  listAdminAuditLogs(storeId: string, limit = 50): AuthAdminAuditEntry[] {
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db.all<{
      id: string;
      store_id: string;
      actor_user_id: string;
      actor_email: string | null;
      target_user_id: string | null;
      target_email: string | null;
      action: string;
      details_json: string;
      created_at: string;
    }>(
      `SELECT l.id, l.store_id, l.actor_user_id, a.email AS actor_email,
              l.target_user_id, t.email AS target_email, l.action, l.details_json, l.created_at
       FROM auth_admin_audit_logs l
       LEFT JOIN auth_users a ON a.id = l.actor_user_id
       LEFT JOIN auth_users t ON t.id = l.target_user_id
       WHERE l.store_id = ?
       ORDER BY l.created_at DESC, l.rowid DESC
       LIMIT ?`,
      [storeId, clampedLimit],
    );
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      actorUserId: r.actor_user_id,
      actorEmail: r.actor_email,
      targetUserId: r.target_user_id,
      targetEmail: r.target_email,
      action: r.action,
      details: JSON.parse(r.details_json) as Record<string, unknown>,
      createdAt: r.created_at,
    }));
  }

  /**
   * Generates a single-use cryptographic recovery token (only SHA-256 hash persisted in DB).
   */
  requestAccountRecovery(email: string, nowSec?: number): { recoveryToken: string | null } {
    const now = nowSec ?? Math.floor(Date.now() / 1000);
    const user = this.db.get<{ id: string }>(`SELECT id FROM auth_users WHERE email = ?`, [
      email.trim().toLowerCase(),
    ]);
    if (!user) {
      // Do NOT throw 404 to prevent email enumeration
      return { recoveryToken: null };
    }
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    this.db.run(
      `INSERT INTO auth_recovery_tokens (id, user_id, token_hash, expires_at_sec, used, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`,
      [makeId('rec_tok'), user.id, tokenHash, now + 900, new Date(now * 1000).toISOString()],
    );
    return { recoveryToken: rawToken };
  }

  confirmAccountRecovery(input: { recoveryToken: string; newPassword: string; nowSec?: number }): void {
    const now = input.nowSec ?? Math.floor(Date.now() / 1000);
    const newHash = hashPasswordArgon2id(input.newPassword);
    const tokenHash = createHash('sha256').update(input.recoveryToken).digest('hex');

    this.db.transaction(() => {
      const row = this.db.get<{ id: string; user_id: string; expires_at_sec: number; used: number }>(
        `SELECT id, user_id, expires_at_sec, used FROM auth_recovery_tokens WHERE token_hash = ?`,
        [tokenHash],
      );
      if (!row || row.used === 1 || now >= row.expires_at_sec) {
        throw new AuthSecurityError('INVALID_RECOVERY_TOKEN', 'Token de recuperación inválido o expirado', 400);
      }
      this.db.run(
        `UPDATE auth_users SET password_hash = ?, failed_attempts = 0, locked_until_sec = NULL WHERE id = ?`,
        [newHash, row.user_id],
      );
      // Invalidate ALL unused recovery tokens and ALL active sessions for this user
      this.db.run(`UPDATE auth_recovery_tokens SET used = 1 WHERE user_id = ?`, [row.user_id]);
      this.db.run(`UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?`, [row.user_id]);
    });
  }
}
