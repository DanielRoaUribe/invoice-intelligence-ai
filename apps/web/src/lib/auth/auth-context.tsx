"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { type Session, canWrite as roleCanWrite } from "../api/auth";
import { ApiError, type ApiClient, apiRequest } from "../api/http";

interface AuthContextValue {
  session: Session | null;
  /** True for ADMIN and AP_ANALYST. Buttons hide for VIEWER; the API enforces it. */
  canWrite: boolean;
  isAdmin: boolean;
  signIn: (session: Session) => void;
  signOut: () => void;
  /** Authenticated client. A 401 ends the session so the login screen returns. */
  client: ApiClient;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Holds the session in memory for the whole app, so client-side navigation
 * keeps the user signed in. The token is never persisted: a full page reload
 * signs out, exactly like the existing dashboard.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const token = session?.token ?? null;

  const client = useCallback<ApiClient>(
    async (path, options) => {
      if (!token) {
        throw new ApiError(
          401,
          "NO_SESSION",
          "Tu sesión expiró o no es válida. Inicia sesión de nuevo.",
        );
      }
      try {
        return await apiRequest(path, { ...options, token });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setSession(null);
        }
        throw error;
      }
    },
    [token],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      canWrite: roleCanWrite(session?.user.role),
      isAdmin: session?.user.role === "ADMIN",
      signIn: setSession,
      signOut: () => setSession(null),
      client,
    }),
    [session, client],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return value;
}
