import { createContext, useContext } from "react";
import type {
  AuthSessionClaims,
  AuthUserProfile,
  RegisterOwnerPayload,
} from "../services/authApi";

export interface AuthContextValue {
  token: string | null;
  claims: AuthSessionClaims | null;
  user: AuthUserProfile | null;
  storeId: string | null;
  isAuthenticated: boolean;
  isRestoringSession: boolean;
  login: (email: string, password: string) => Promise<void>;
  registerFirstOwner: (
    input: Omit<RegisterOwnerPayload, "role" | "bootstrapStore" | "primaryDeviceId">,
  ) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth debe usarse dentro de AuthProvider.");
  }

  return context;
}
