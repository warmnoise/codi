import type { AuthUserProfile, UserRole } from "./authApi";
import { apiRequest } from "./httpClient";

export interface StoreUserRecord extends AuthUserProfile {
  id: string;
  userId?: string;
  createdAt?: string;
}

export function listStoreUsers(
  token: string,
  storeId: string,
  signal?: AbortSignal,
) {
  return apiRequest<{ users: StoreUserRecord[] }>(
    `/v1/stores/${encodeURIComponent(storeId)}/users`,
    { token, signal },
  );
}

export function createStoreUser(
  token: string,
  storeId: string,
  payload: { email: string; password: string; role: UserRole },
) {
  return apiRequest<{ userId: string; storeId: string; email: string; role: UserRole }>(
    `/v1/stores/${encodeURIComponent(storeId)}/users`,
    {
      method: "POST",
      token,
      body: payload,
    },
  );
}

export function updateStoreUserRole(
  token: string,
  storeId: string,
  userId: string,
  role: UserRole,
) {
  return apiRequest<{ user: StoreUserRecord }>(
    `/v1/stores/${encodeURIComponent(storeId)}/users/${encodeURIComponent(userId)}/role`,
    {
      method: "PATCH",
      token,
      body: { role },
    },
  );
}

export function updateStoreUserStatus(
  token: string,
  storeId: string,
  userId: string,
  status: { active?: boolean; unlock?: boolean },
) {
  return apiRequest<{ user: StoreUserRecord }>(
    `/v1/stores/${encodeURIComponent(storeId)}/users/${encodeURIComponent(userId)}/status`,
    {
      method: "PATCH",
      token,
      body: status,
    },
  );
}
