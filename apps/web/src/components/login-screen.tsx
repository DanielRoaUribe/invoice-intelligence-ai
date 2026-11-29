"use client";

import { useState, type FormEvent } from "react";
import { login } from "../lib/api/auth";
import { ApiError, describeError } from "../lib/api/http";
import { useAuth } from "../lib/auth/auth-context";
import { Alert, Field, buttonClass, inputClass } from "./ui";

export function LoginScreen() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      signIn(await login(email, password));
      setPassword("");
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 401
          ? "Correo o contraseña incorrectos."
          : describeError(failure),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-xl shadow-slate-200/60 sm:p-9">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-indigo-700 text-sm font-bold tracking-wide text-white">
            II
          </span>
          <div>
            <p className="text-sm font-semibold text-slate-900">Invoice Intelligence</p>
            <p className="text-xs text-slate-500">Accounts payable</p>
          </div>
        </div>
        <h1 className="mt-9 text-2xl font-semibold tracking-tight text-slate-950">
          Inicia sesión
        </h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Usa tu cuenta de la API para gestionar proveedores, órdenes de compra,
          recepciones y conciliaciones.
        </p>
        <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
          <Field htmlFor="login-email" label="Correo electrónico" required>
            <input
              autoComplete="username"
              className={inputClass}
              id="login-email"
              name="email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </Field>
          <Field htmlFor="login-password" label="Contraseña" required>
            <input
              autoComplete="current-password"
              className={inputClass}
              id="login-password"
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </Field>
          {error && <Alert>{error}</Alert>}
          <button className={`${buttonClass("primary")} w-full`} disabled={busy} type="submit">
            {busy ? "Conectando…" : "Entrar"}
          </button>
        </form>
        <p className="mt-5 text-center text-xs leading-5 text-slate-500">
          La sesión se mantiene en memoria y se elimina al cerrar o recargar esta
          página.
        </p>
      </section>
    </main>
  );
}
