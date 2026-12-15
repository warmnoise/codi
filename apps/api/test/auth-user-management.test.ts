import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { NodeSqliteExecutor } from '../../../packages/domain/src/index.ts';
import { createApiServer } from '../src/server.ts';
import { ApiClientError, MerchantApiClient } from '../../mobile/src/services/apiClient.ts';

const WH_SECRET = `whsec_${Buffer.from('auth-user-mgmt-secret-32-bytes!').toString('base64')}`;
const AUTH_SECRET = 'auth-user-management-audit-secret-32-chars!!';

test('Auth & User Management E2E: First OWNER register, login, CASHIER RBAC, lockout, deactivation, password reset, logout & audit logs', async () => {
  const db = new NodeSqliteExecutor(':memory:');
  db.initSchema();
  let nowSec = 1765900000;

  const server = createApiServer({
    db,
    peyWebhookSecret: WH_SECRET,
    authTokenSecret: AUTH_SECRET,
    nowSecondsProvider: () => nowSec,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const ownerClient = new MerchantApiClient(baseUrl, null);
    const cashierClient = new MerchantApiClient(baseUrl, null);

    // 1. Register first OWNER on completely empty backend DB (no pre-seeded store or default credentials!)
    const regOwner = await ownerClient.registerFirstOwner({
      storeId: 'str_demo',
      storeName: 'Tienda Demo Pruebas',
      ownerName: 'Ana Propietaria',
      primaryDeviceId: 'dev_demo_android',
      email: 'ana@demo.mx',
      password: 'OwnerStrong#Pass2026!',
    });
    assert.equal(regOwner.role, 'OWNER');
    assert.equal(regOwner.storeId, 'str_demo');
    assert.equal(regOwner.email, 'ana@demo.mx');

    // Second unauthenticated register on same store MUST fail (401)!
    await assert.rejects(
      () =>
        new MerchantApiClient(baseUrl, null).registerFirstOwner({
          storeId: 'str_demo',
          storeName: 'Hijack',
          email: 'attacker@demo.mx',
          password: 'AttackerStrong#2026!',
        }),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );

    // 2. Wrong password rejected with clear INVALID_CREDENTIALS (401); valid login succeeds + /v1/auth/me validates session
    await assert.rejects(
      () => ownerClient.login('ana@demo.mx', 'WrongPassword#2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 401 && err.code === 'INVALID_CREDENTIALS',
    );
    const ownerLogin = await ownerClient.login('ana@demo.mx', 'OwnerStrong#Pass2026!');
    assert.equal(ownerLogin.role, 'OWNER');
    assert.equal(ownerLogin.email, 'ana@demo.mx');
    assert.ok(ownerLogin.token.includes('.'));

    const meOwner = await ownerClient.getCurrentSession();
    assert.equal(meOwner.user.email, 'ana@demo.mx');
    assert.equal(meOwner.user.role, 'OWNER');
    assert.equal(meOwner.user.active, true);
    assert.equal('password_hash' in (meOwner.user as unknown as Record<string, unknown>), false);

    // 3. OWNER creates a CASHIER account
    const createdCashier = await ownerClient.createStoreUser('str_demo', {
      email: 'carlos@demo.mx',
      password: 'CashierStrong#2026!',
      role: 'CASHIER',
    });
    assert.equal(createdCashier.role, 'CASHIER');
    assert.equal(createdCashier.email, 'carlos@demo.mx');

    // 4. CASHIER logs in -> blocked (403 FORBIDDEN_ROLE) on ALL administrative endpoints!
    const cashierLogin = await cashierClient.login('carlos@demo.mx', 'CashierStrong#2026!');
    assert.equal(cashierLogin.role, 'CASHIER');

    await assert.rejects(
      () => cashierClient.listStoreUsers('str_demo'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.createStoreUser('str_demo', { email: 'x@demo.mx', password: 'StrongX#Pass2026!', role: 'CASHIER' }),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.updateUserRole('str_demo', regOwner.userId, 'CASHIER'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.updateUserStatus('str_demo', regOwner.userId, { active: false }),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.adminResetUserPassword('str_demo', regOwner.userId, 'NewHack#Pass2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.listStoreSessions('str_demo'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );
    await assert.rejects(
      () => cashierClient.listAdminAuditLogs('str_demo'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'FORBIDDEN_ROLE',
    );

    // 5. Brute-force lockout after 5 failed attempts (429 ACCOUNT_LOCKED) + OWNER sees lockout & unlocks!
    const badAttemptClient = new MerchantApiClient(baseUrl, null);
    for (let i = 0; i < 4; i++) {
      await assert.rejects(
        () => badAttemptClient.login('carlos@demo.mx', 'BadAttempt#Pass2026!'),
        (err: unknown) => err instanceof ApiClientError && err.status === 401,
      );
    }
    await assert.rejects(
      () => badAttemptClient.login('carlos@demo.mx', 'BadAttempt#Pass2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 429 && err.code === 'ACCOUNT_LOCKED',
    );
    // Even correct password is blocked while locked!
    await assert.rejects(
      () => badAttemptClient.login('carlos@demo.mx', 'CashierStrong#2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 429 && err.code === 'ACCOUNT_LOCKED',
    );

    const usersBeforeUnlock = await ownerClient.listStoreUsers('str_demo');
    const carlosRow = usersBeforeUnlock.find((u) => u.email === 'carlos@demo.mx')!;
    assert.equal(carlosRow.isLocked, true);
    assert.equal(carlosRow.failedAttempts, 5);

    const unlockedCarlos = await ownerClient.updateUserStatus('str_demo', createdCashier.userId, { unlock: true });
    assert.equal(unlockedCarlos.isLocked, false);
    assert.equal(unlockedCarlos.failedAttempts, 0);

    // 6. Deactivating CASHIER revokes active sessions immediately and blocks login (403 ACCOUNT_DISABLED)!
    await ownerClient.updateUserStatus('str_demo', createdCashier.userId, { active: false });
    await assert.rejects(
      () => cashierClient.getCurrentSession(),
      (err: unknown) => err instanceof ApiClientError && (err.status === 401 || err.status === 403),
    );
    await assert.rejects(
      () => badAttemptClient.login('carlos@demo.mx', 'CashierStrong#2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 403 && err.code === 'ACCOUNT_DISABLED',
    );

    // Cannot deactivate or demote the LAST active OWNER (409 LAST_OWNER_REQUIRED)!
    await assert.rejects(
      () => ownerClient.updateUserStatus('str_demo', regOwner.userId, { active: false }),
      (err: unknown) => err instanceof ApiClientError && err.status === 409 && err.code === 'LAST_OWNER_REQUIRED',
    );
    await assert.rejects(
      () => ownerClient.updateUserRole('str_demo', regOwner.userId, 'CASHIER'),
      (err: unknown) => err instanceof ApiClientError && err.status === 409 && err.code === 'LAST_OWNER_REQUIRED',
    );

    // 7. Reactivate CASHIER, promote role -> verify old session revoked, reset password -> verify old password fails & new works!
    await ownerClient.updateUserStatus('str_demo', createdCashier.userId, { active: true });
    const carlosLogin2 = await cashierClient.login('carlos@demo.mx', 'CashierStrong#2026!');
    assert.ok(carlosLogin2.token);

    await ownerClient.updateUserRole('str_demo', createdCashier.userId, 'OWNER');
    await assert.rejects(
      () => cashierClient.getCurrentSession(),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );
    await ownerClient.updateUserRole('str_demo', createdCashier.userId, 'CASHIER');

    await ownerClient.adminResetUserPassword('str_demo', createdCashier.userId, 'ResetStrong#Pass2026!');
    await assert.rejects(
      () => badAttemptClient.login('carlos@demo.mx', 'CashierStrong#2026!'),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );
    const carlosLogin3 = await cashierClient.login('carlos@demo.mx', 'ResetStrong#Pass2026!');
    assert.equal(carlosLogin3.role, 'CASHIER');

    // 8. Sessions & Logout verification (session persisted across simulated restart via token, revoked on logout)
    const sessions = await ownerClient.listStoreSessions('str_demo');
    assert.ok(sessions.length >= 3);
    assert.equal('token' in (sessions[0] as unknown as Record<string, unknown>), false);

    // Simulated restart: fresh MerchantApiClient with recovered Bearer token succeeds on /v1/auth/me!
    const recoveredClient = new MerchantApiClient(baseUrl, carlosLogin3.token);
    const recoveredMe = await recoveredClient.getCurrentSession();
    assert.equal(recoveredMe.user.email, 'carlos@demo.mx');

    // Logout revokes token immediately
    await recoveredClient.logout();
    const postLogoutCheck = new MerchantApiClient(baseUrl, carlosLogin3.token);
    await assert.rejects(
      () => postLogoutCheck.getCurrentSession(),
      (err: unknown) => err instanceof ApiClientError && err.status === 401 && err.code === 'SESSION_REVOKED',
    );

    // 9. Audit log contains ALL administrative operations without ever leaking passwords or hashes!
    const auditLogs = await ownerClient.listAdminAuditLogs('str_demo');
    const actions = new Set(auditLogs.map((l) => l.action));
    assert.ok(actions.has('INITIAL_OWNER_REGISTERED'));
    assert.ok(actions.has('USER_CREATED_BY_OWNER'));
    assert.ok(actions.has('USER_UNLOCKED'));
    assert.ok(actions.has('USER_DEACTIVATED'));
    assert.ok(actions.has('USER_ACTIVATED'));
    assert.ok(actions.has('ROLE_UPDATED'));
    assert.ok(actions.has('PASSWORD_RESET_BY_OWNER'));
    const serializedAudit = JSON.stringify(auditLogs);
    assert.doesNotMatch(serializedAudit, /ResetStrong#Pass2026|OwnerStrong#Pass2026|\$argon2id\$/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
