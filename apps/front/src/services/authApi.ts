import { apiRequest } from "./httpClient";

export type UserRole = "OWNER" | "CASHIER";

export interface AuthSessionClaims {
  userId: string;
  storeId: string;
  role: UserRole;
  sessionId: string;
  iat?: number;
  exp?: number;
}

export interface AuthUserProfile {
  id?: string;
  userId?: string;
  storeId?: string;
  email: string;
  role: UserRole;
  active: boolean;
  isLocked?: boolean;
  failedAttempts?: number;
}

export interface LoginResponse {
  token: string;
  claims: AuthSessionClaims;
  user: AuthUserProfile;
  role?: UserRole;
  email?: string;
}

export interface SessionMeResponse {
  claims: AuthSessionClaims;
  user: AuthUserProfile;
}

export interface RegisterOwnerPayload {
  storeId: string;
  storeName: string;
  ownerName: string;
  primaryDeviceId: string;
  email: string;
  password: string;
  role: "OWNER";
  bootstrapStore: true;
}

export interface RegisteredUserResponse {
  userId: string;
  storeId: string;
  email: string;
  role: UserRole;
}

export function checkApiHealth(signal?: AbortSignal) {
  return apiRequest<{ ok: boolean; service: string }>("/health", { signal });
}

export function registerFirstOwner(payload: RegisterOwnerPayload) {
  return apiRequest<RegisteredUserResponse>("/v1/auth/register", {
    method: "POST",
    body: payload,
  });
}

export function loginWithPassword(email: string, password: string) {
  return apiRequest<LoginResponse>("/v1/auth/login", {
    method: "POST",
    body: { email, password },
  });
}

export function getCurrentSession(token: string, signal?: AbortSignal) {
  return apiRequest<SessionMeResponse>("/v1/auth/me", {
    token,
    signal,
  });
}

export function logoutSession(token: string) {
  return apiRequest<{ ok: boolean }>("/v1/auth/logout", {
    method: "POST",
    token,
  });
}
