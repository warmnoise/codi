import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { getOrCreateDeviceId } from "../services/apiConfig";
import {
  getCurrentSession,
  loginWithPassword,
  logoutSession,
  registerFirstOwner as registerFirstOwnerApi,
  type AuthSessionClaims,
  type AuthUserProfile,
  type RegisterOwnerPayload,
} from "../services/authApi";
import { ApiError } from "../services/httpClient";
import { AuthContext } from "./authContext";

const AUTH_TOKEN_STORAGE_KEY = "pinocchio_auth_token";

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Sin acceso a almacenamiento local
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [claims, setClaims] = useState<AuthSessionClaims | null>(null);
  const [user, setUser] = useState<AuthUserProfile | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(() =>
    Boolean(readStoredToken()),
  );

  useEffect(() => {
    if (!token) {
      return;
    }

    const controller = new AbortController();

    getCurrentSession(token, controller.signal)
      .then((session) => {
        setClaims(session.claims);
        setUser(session.user);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          writeStoredToken(null);
          setToken(null);
          setClaims(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRestoringSession(false);
        }
      });

    return () => controller.abort();
  }, [token]);

  async function login(email: string, password: string): Promise<void> {
    const response = await loginWithPassword(email.trim(), password);
    writeStoredToken(response.token);
    setToken(response.token);
    setClaims(response.claims);
    setUser(response.user);
    setIsRestoringSession(false);
  }

  async function registerFirstOwner(
    input: Omit<RegisterOwnerPayload, "role" | "bootstrapStore" | "primaryDeviceId">,
  ): Promise<void> {
    await registerFirstOwnerApi({
      ...input,
      email: input.email.trim(),
      storeId: input.storeId.trim(),
      storeName: input.storeName.trim(),
      ownerName: input.ownerName.trim(),
      primaryDeviceId: getOrCreateDeviceId(),
      role: "OWNER",
      bootstrapStore: true,
    });

    await login(input.email, input.password);
  }

  async function logout(): Promise<void> {
    const currentToken = token;
    writeStoredToken(null);
    setToken(null);
    setClaims(null);
    setUser(null);
    setIsRestoringSession(false);

    if (currentToken) {
      try {
        await logoutSession(currentToken);
      } catch {
        // Sesión limpiada localmente aunque falle la red
      }
    }
  }

  return (
    <AuthContext.Provider
      value={{
        token,
        claims,
        user,
        storeId: claims?.storeId ?? user?.storeId ?? null,
        isAuthenticated: Boolean(token && claims),
        isRestoringSession,
        login,
        registerFirstOwner,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
