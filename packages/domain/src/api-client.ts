import type { Cents } from './money.ts';
import type {
  OutboxEvent,
  PaymentEventStatus,
  PaymentIntentStatus,
} from './entities.ts';
import type {
  StoreRestoreSnapshot,
  SyncTransport,
  SyncTransportResult,
} from './outbox-sync.ts';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiAuthLoginResult {
  token: string;
  sessionId: string;
  userId: string;
  email: string;
  storeId: string;
  role: 'OWNER' | 'CASHIER';
  expSec: number;
}

export interface ManagedUserDto {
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

export interface ManagedSessionDto {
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

export interface AdminAuditLogDto {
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

export interface RecoverablePaymentEvent {
  seq: number;
  store_id: string;
  payment_intent_id: string;
  sale_id: string | null;
  receivable_id: string | null;
  new_status: PaymentEventStatus;
  confirmed_amount_cents: Cents;
  provider_transaction_id: string | null;
  created_at: string;
}

export type CodiDisplayStatus =
  | 'PENDING'
  | 'PAID'
  | 'EXPIRED'
  | 'ERROR'
  | 'ADDITIONAL_PAYMENT_REVIEW';

export interface PeyCodiQrCreatedDto {
  paymentIntentId: string;
  providerIntentId: string | null;
  codiQrId: string | null;
  numRef: string | null;
  concept: string;
  status: PaymentIntentStatus;
  qrString: string;
  qrPayload: string;
  expirationSeconds?: number;
  expiresAt: string;
}

export interface PeyPaymentIntentStatusDto {
  paymentIntentId: string;
  storeId: string;
  saleId: string | null;
  receivableId: string | null;
  method: string;
  amountCents: Cents;
  confirmedAmountCents: Cents;
  status: PaymentIntentStatus;
  displayStatus: CodiDisplayStatus;
  providerIntentId: string | null;
  codiQrId: string | null;
  numRef: string | null;
  concept: string;
  qrString: string | null;
  qrPayload: string | null;
  paymentUrl: string | null;
  expirationSeconds: number | null;
  expiresAt: string | null;
  isExpired: boolean;
  providerTransactionId: string | null;
  additionalPaymentCount: number;
  additionalPaymentTotalCents: Cents;
  reviewReason: string | null;
}

export class MerchantApiClient implements SyncTransport {
  private baseUrl: string;
  private bearerToken: string | null;

  constructor(baseUrl: string, bearerToken: string | null = null) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.bearerToken = bearerToken;
  }

  setBaseUrl(baseUrl: string): void {
    const clean = baseUrl.trim().replace(/\/$/, '');
    if (clean) {
      this.baseUrl = clean;
    }
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBearerToken(token: string | null): void {
    this.bearerToken = token;
  }

  hasBearerToken(): boolean {
    return Boolean(this.bearerToken);
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return this.bearerToken ? { ...extra, Authorization: `Bearer ${this.bearerToken}` } : extra;
  }

  private async parseError(res: Response, fallbackMsg: string): Promise<ApiClientError> {
    const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    const code = err.error ?? `HTTP_${res.status}`;
    if (res.status === 429 || code === 'ACCOUNT_LOCKED') {
      return new ApiClientError(
        res.status,
        'ACCOUNT_LOCKED',
        err.message ?? 'Cuenta bloqueada temporalmente por demasiados intentos fallidos.',
      );
    }
    if (code === 'ACCOUNT_DISABLED') {
      return new ApiClientError(
        res.status,
        'ACCOUNT_DISABLED',
        err.message ?? 'Esta cuenta se encuentra desactivada. Contacta al OWNER.',
      );
    }
    if (res.status === 401 && code === 'INVALID_CREDENTIALS') {
      return new ApiClientError(res.status, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.');
    }
    if (res.status === 403 && code === 'FORBIDDEN_ROLE') {
      return new ApiClientError(res.status, 'FORBIDDEN_ROLE', 'Esta operación requiere autorización de OWNER.');
    }
    return new ApiClientError(res.status, code, err.message ?? `${fallbackMsg} (HTTP ${res.status})`);
  }

  async registerFirstOwner(input: {
    storeId: string;
    storeName: string;
    ownerName?: string;
    primaryDeviceId?: string;
    email: string;
    password: string;
  }): Promise<{ userId: string; storeId: string; email: string; role: 'OWNER' }> {
    const res = await fetch(`${this.baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        storeId: input.storeId,
        storeName: input.storeName,
        ownerName: input.ownerName,
        primaryDeviceId: input.primaryDeviceId,
        email: input.email.trim().toLowerCase(),
        password: input.password,
        role: 'OWNER',
        bootstrapStore: true,
      }),
    });
    if (!res.ok) {
      throw await this.parseError(res, 'No se pudo registrar la cuenta OWNER');
    }
    return (await res.json()) as { userId: string; storeId: string; email: string; role: 'OWNER' };
  }

  async login(email: string, password: string): Promise<ApiAuthLoginResult> {
    const res = await fetch(`${this.baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
    });
    if (!res.ok) {
      throw await this.parseError(res, 'Error de autenticación');
    }
    const json = (await res.json()) as {
      token: string;
      claims: {
        sessionId: string;
        userId: string;
        storeId: string;
        role: 'OWNER' | 'CASHIER';
        expSec: number;
      };
      user?: { email?: string };
    };
    this.bearerToken = json.token;
    return {
      token: json.token,
      sessionId: json.claims.sessionId,
      userId: json.claims.userId,
      email: json.user?.email ?? email.trim().toLowerCase(),
      storeId: json.claims.storeId,
      role: json.claims.role,
      expSec: json.claims.expSec,
    };
  }

  async getCurrentSession(): Promise<{
    claims: { sessionId: string; userId: string; storeId: string; role: 'OWNER' | 'CASHIER'; expSec: number };
    user: ManagedUserDto;
  }> {
    const res = await fetch(`${this.baseUrl}/v1/auth/me`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw await this.parseError(res, 'Sesión inválida o expirada');
    }
    return (await res.json()) as {
      claims: { sessionId: string; userId: string; storeId: string; role: 'OWNER' | 'CASHIER'; expSec: number };
      user: ManagedUserDto;
    };
  }

  async logout(): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/v1/auth/logout`, {
        method: 'POST',
        headers: this.authHeaders(),
      });
    } finally {
      this.bearerToken = null;
    }
  }

  async listStoreUsers(storeId: string): Promise<ManagedUserDto[]> {
    const res = await fetch(`${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw await this.parseError(res, 'No se pudo obtener la lista de usuarios');
    const json = (await res.json()) as { users: ManagedUserDto[] };
    return json.users;
  }

  async createStoreUser(
    storeId: string,
    input: { email: string; password: string; role: 'OWNER' | 'CASHIER' },
  ): Promise<{ userId: string; email: string; role: 'OWNER' | 'CASHIER' }> {
    const res = await fetch(`${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        role: input.role,
      }),
    });
    if (!res.ok) throw await this.parseError(res, 'No se pudo crear el usuario');
    return (await res.json()) as { userId: string; email: string; role: 'OWNER' | 'CASHIER' };
  }

  async updateUserRole(storeId: string, userId: string, role: 'OWNER' | 'CASHIER'): Promise<ManagedUserDto> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/${encodeURIComponent(userId)}/role`,
      {
        method: 'PATCH',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ role }),
      },
    );
    if (!res.ok) throw await this.parseError(res, 'No se pudo actualizar el rol');
    const json = (await res.json()) as { user: ManagedUserDto };
    return json.user;
  }

  async updateUserStatus(
    storeId: string,
    userId: string,
    input: { active?: boolean; unlock?: boolean },
  ): Promise<ManagedUserDto> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/${encodeURIComponent(userId)}/status`,
      {
        method: 'PATCH',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
    );
    if (!res.ok) throw await this.parseError(res, 'No se pudo actualizar el estado del usuario');
    const json = (await res.json()) as { user: ManagedUserDto };
    return json.user;
  }

  async adminResetUserPassword(storeId: string, userId: string, newPassword: string): Promise<void> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/${encodeURIComponent(userId)}/reset-password`,
      {
        method: 'POST',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ newPassword }),
      },
    );
    if (!res.ok) throw await this.parseError(res, 'No se pudo restablecer la contraseña');
  }

  async listStoreSessions(storeId: string): Promise<ManagedSessionDto[]> {
    const res = await fetch(`${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/sessions`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw await this.parseError(res, 'No se pudieron consultar las sesiones');
    const json = (await res.json()) as { sessions: ManagedSessionDto[] };
    return json.sessions;
  }

  async revokeStoreSession(storeId: string, sessionId: string): Promise<void> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/sessions/${encodeURIComponent(sessionId)}/revoke`,
      {
        method: 'POST',
        headers: this.authHeaders(),
      },
    );
    if (!res.ok) throw await this.parseError(res, 'No se pudo revocar la sesión');
  }

  async listAdminAuditLogs(storeId: string): Promise<AdminAuditLogDto[]> {
    const res = await fetch(`${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/users/audit-logs`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw await this.parseError(res, 'No se pudo consultar la auditoría');
    const json = (await res.json()) as { logs: AdminAuditLogDto[] };
    return json.logs;
  }

  async sendMutation(event: OutboxEvent): Promise<SyncTransportResult> {
    const res = await fetch(`${this.baseUrl}/v1/sync/mutations`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        storeId: event.storeId,
        deviceId: event.deviceId,
        eventType: event.eventType,
        idempotencyKey: event.idempotencyKey,
        payloadJson: event.payloadJson,
      }),
    });
    if (res.status === 409) {
      const data = (await res.json().catch(() => ({}))) as { errorMessage?: string };
      return { status: 'DEVICE_CONFLICT', errorMessage: data.errorMessage };
    }
    if (res.status === 422) {
      const data = (await res.json().catch(() => ({}))) as { errorMessage?: string };
      return { status: 'REJECTED_INVALID', errorMessage: data.errorMessage };
    }
    if (!res.ok) {
      return { status: 'TRANSIENT_ERROR', errorMessage: `HTTP ${res.status}` };
    }
    return (await res.json()) as SyncTransportResult;
  }

  async createPeyCodiQr(input: {
    storeId: string;
    saleId?: string;
    receivableId?: string;
    amountCents: Cents;
    concept: string;
    numRef?: string;
    expirationSeconds?: number;
    idempotencyKey: string;
  }): Promise<PeyCodiQrCreatedDto> {
    const res = await fetch(`${this.baseUrl}/v1/payments/codi-qr`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      throw await this.parseError(res, 'No se pudo generar QR CoDi con pey');
    }
    const json = (await res.json()) as Partial<PeyCodiQrCreatedDto> & {
      paymentIntentId: string;
      status: PaymentIntentStatus;
      expiresAt: string;
    };
    const qrString = json.qrString ?? json.qrPayload ?? '';
    return {
      paymentIntentId: json.paymentIntentId,
      providerIntentId: json.providerIntentId ?? null,
      codiQrId: json.codiQrId ?? json.providerIntentId ?? null,
      numRef: json.numRef ?? null,
      concept: json.concept ?? input.concept,
      status: json.status,
      qrString,
      qrPayload: qrString,
      expirationSeconds: json.expirationSeconds,
      expiresAt: json.expiresAt,
    };
  }

  async getPaymentIntentStatus(paymentIntentId: string): Promise<PeyPaymentIntentStatusDto> {
    const res = await fetch(`${this.baseUrl}/v1/payments/${encodeURIComponent(paymentIntentId)}`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw await this.parseError(res, 'No se pudo consultar el estado del cobro CoDi');
    }
    return (await res.json()) as PeyPaymentIntentStatusDto;
  }

  async createPeyPaymentLink(input: {
    storeId: string;
    saleId?: string;
    receivableId?: string;
    amountCents: Cents;
    concept: string;
    idempotencyKey: string;
  }): Promise<{
    paymentIntentId: string;
    providerIntentId: string | null;
    status: PaymentIntentStatus;
    paymentUrl: string;
    expiresAt: string;
  }> {
    const res = await fetch(`${this.baseUrl}/v1/payments/payment-link`, {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      throw new Error(`No se pudo generar enlace de pago (HTTP ${res.status}).`);
    }
    return (await res.json()) as {
      paymentIntentId: string;
      providerIntentId: string | null;
      status: PaymentIntentStatus;
      paymentUrl: string;
      expiresAt: string;
    };
  }

  async fetchRecoverablePaymentEvents(storeId: string, sinceSeq: number): Promise<RecoverablePaymentEvent[]> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/payment-events?sinceSeq=${sinceSeq}`,
      { headers: this.authHeaders() },
    );
    if (!res.ok) {
      throw new Error(`Error al recuperar eventos de pago (HTTP ${res.status})`);
    }
    const json = (await res.json()) as { events: RecoverablePaymentEvent[] };
    return json.events;
  }

  async fetchRestoreSnapshot(
    storeId: string,
    options?: { cursor?: string | null; limit?: number },
  ): Promise<StoreRestoreSnapshot> {
    const params = new URLSearchParams();
    if (options?.cursor) params.set('cursor', options.cursor);
    if (options?.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/restore${qs ? `?${qs}` : ''}`,
      { headers: this.authHeaders() },
    );
    if (!res.ok) {
      throw new Error(`Error al restaurar respaldo de tienda (HTTP ${res.status})`);
    }
    return (await res.json()) as StoreRestoreSnapshot;
  }

  async transferPrimaryDevice(
    storeId: string,
    newDeviceId: string,
  ): Promise<{ storeId: string; previousDeviceId: string; primaryDeviceId: string }> {
    const res = await fetch(
      `${this.baseUrl}/v1/stores/${encodeURIComponent(storeId)}/transfer-device`,
      {
        method: 'POST',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ newDeviceId }),
      },
    );
    if (!res.ok) {
      throw new Error(`Error al transferir dispositivo principal (HTTP ${res.status})`);
    }
    return (await res.json()) as { storeId: string; previousDeviceId: string; primaryDeviceId: string };
  }
}
