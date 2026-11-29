import { apiRequest } from "./http";
import { Reader } from "./reader";

export type Role = "ADMIN" | "AP_ANALYST" | "VIEWER";

export interface Session {
  /** Kept in memory only; never written to localStorage or cookies. */
  token: string;
  user: { email: string; role: Role };
}

function parseRole(value: string): Role {
  if (value === "ADMIN" || value === "AP_ANALYST" || value === "VIEWER") {
    return value;
  }
  throw new Error("La API devolvió un rol desconocido.");
}

export async function login(
  email: string,
  password: string,
): Promise<Session> {
  const response = Reader.of(
    await apiRequest("/api/auth/login", {
      method: "POST",
      body: { email, password },
    }),
  );
  const user = response.obj("user");
  return {
    token: response.str("accessToken"),
    user: { email: user.str("email"), role: parseRole(user.str("role")) },
  };
}

/** ADMIN and AP_ANALYST write; VIEWER only reads. The backend enforces it too. */
export function canWrite(role: Role | undefined): boolean {
  return role === "ADMIN" || role === "AP_ANALYST";
}
