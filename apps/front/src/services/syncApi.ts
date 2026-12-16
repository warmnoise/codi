import { ApiError, apiRequest } from "./httpClient";

export interface SyncMutationPayload {
  storeId: string;
  deviceId: string;
  eventType: string;
  idempotencyKey: string;
  payloadJson: string;
}

export interface SyncMutationResponse {
  status: "APPLIED" | "DUPLICATE_OK" | "DEVICE_CONFLICT" | "REJECTED_INVALID" | "TRANSIENT_ERROR";
  errorMessage?: string;
  message?: string;
}

export interface TransferDeviceResponse {
  storeId: string;
  previousDeviceId: string;
  primaryDeviceId: string;
}

export interface StoreRestoreSnapshotResponse {
  storeId: string;
  snapshotAt: string;
  lastPaymentEventSeq: number;
  cursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  employees: Record<string, unknown>[];
  suppliers: Record<string, unknown>[];
  customers: Record<string, unknown>[];
  products: Record<string, unknown>[];
  cashSessions: Record<string, unknown>[];
  sales: Record<string, unknown>[];
  saleItems: Record<string, unknown>[];
  receivables: Record<string, unknown>[];
  paymentIntents: Record<string, unknown>[];
  paymentLegs: Record<string, unknown>[];
  receivableEntries: Record<string, unknown>[];
  cashMovements: Record<string, unknown>[];
  stockMovements: Record<string, unknown>[];
  purchases: Record<string, unknown>[];
  purchaseItems: Record<string, unknown>[];
}

export function sendSyncMutation(token: string, payload: SyncMutationPayload) {
  return apiRequest<SyncMutationResponse>("/v1/sync/mutations", {
    method: "POST",
    token,
    body: payload,
  });
}

export function transferPrimaryDevice(
  token: string,
  storeId: string,
  newDeviceId: string,
) {
  return apiRequest<TransferDeviceResponse>(
    `/v1/stores/${encodeURIComponent(storeId)}/transfer-device`,
    {
      method: "POST",
      token,
      body: { newDeviceId },
    },
  );
}

/**
 * Envía una mutación a `/v1/sync/mutations`.
 * Si responde 409 DEVICE_CONFLICT y el usuario es OWNER, transfiere automáticamente
 * el lease del dispositivo principal a este navegador y reintenta con la misma idempotencyKey.
 */
export async function sendSyncMutationWithRecovery(
  token: string,
  payload: SyncMutationPayload,
  options: { isOwner: boolean },
): Promise<SyncMutationResponse> {
  try {
    return await sendSyncMutation(token, payload);
  } catch (error) {
    const isDeviceConflict =
      error instanceof ApiError && error.status === 409;

    if (!isDeviceConflict) {
      throw error;
    }

    if (!options.isOwner) {
      throw new ApiError({
        status: 409,
        code: "DEVICE_CONFLICT",
        message:
          "Este dispositivo no es el principal de la tienda. Pide al OWNER transferirlo desde Equipo.",
      });
    }

    await transferPrimaryDevice(token, payload.storeId, payload.deviceId);
    return sendSyncMutation(token, payload);
  }
}

export function fetchStoreRestoreSnapshot(
  token: string,
  storeId: string,
  options?: { cursor?: string | null; limit?: number; signal?: AbortSignal },
) {
  const params = new URLSearchParams();
  if (options?.cursor) params.set("cursor", options.cursor);
  if (options?.limit) params.set("limit", String(options.limit));

  const query = params.toString();
  const suffix = query ? `?${query}` : "";

  return apiRequest<StoreRestoreSnapshotResponse>(
    `/v1/stores/${encodeURIComponent(storeId)}/restore${suffix}`,
    {
      token,
      signal: options?.signal,
    },
  );
}
