"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useAuth } from "../lib/auth/auth-context";
import { LoginScreen } from "./login-screen";
import { buttonClass } from "./ui";

export const NAVIGATION = [
  { href: "/", label: "Resumen" },
  { href: "/vendors", label: "Proveedores" },
  { href: "/purchase-orders", label: "Órdenes de compra" },
  { href: "/documents", label: "Documentos" },
  { href: "/invoices", label: "Facturas" },
  { href: "/discrepancies", label: "Discrepancias" },
] as const;

const ROLE_LABELS = {
  ADMIN: "Administrador",
  AP_ANALYST: "Analista de cuentas por pagar",
  VIEWER: "Solo lectura",
} as const;

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/**
 * Layout of every workspace page: sidebar, header and the shared sign-in
 * screen. Pages never handle authentication themselves.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const pathname = usePathname();

  if (!session) {
    return <LoginScreen />;
  }

  return (
    <div className="min-h-screen bg-[#f4f6f9] text-slate-900">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[#142543] px-4 py-6 text-white lg:flex">
        <div className="flex items-center gap-3 px-2">
          <span className="flex size-10 items-center justify-center rounded-xl bg-white/10 text-xs font-bold tracking-wide ring-1 ring-white/15">
            II
          </span>
          <div>
            <p className="text-sm font-semibold tracking-tight">Invoice Intelligence</p>
            <p className="mt-0.5 text-[11px] text-slate-300">Cuentas por pagar</p>
          </div>
        </div>
        <p className="mb-2 mt-10 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
          Workspace
        </p>
        <nav aria-label="Navegación principal" className="space-y-1">
          {NAVIGATION.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={`flex items-center rounded-xl px-3 py-2.5 text-sm transition focus:outline-none focus:ring-2 focus:ring-white/40 ${
                  active
                    ? "bg-white/12 font-semibold text-white ring-1 ring-white/10"
                    : "font-medium text-slate-300 hover:bg-white/[0.07] hover:text-white"
                }`}
                href={item.href}
                key={item.href}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-white/10 px-2 pt-5">
          <p className="truncate text-xs font-medium text-white">{session.user.email}</p>
          <p className="mt-1 text-[11px] text-slate-300">{ROLE_LABELS[session.user.role]}</p>
        </div>
      </aside>

      <div className="lg:pl-64">
        <div className="mx-auto max-w-[1400px] px-4 py-5 sm:px-6 lg:px-10 lg:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm shadow-slate-900/[0.02] sm:px-5">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-xl bg-[#142543] text-[10px] font-bold tracking-wide text-white lg:hidden">
                II
              </span>
              <p className="text-sm font-semibold text-slate-900">Operaciones · Compras y facturas</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block lg:hidden">
                <p className="max-w-48 truncate text-xs font-medium text-slate-800">
                  {session.user.email}
                </p>
                <p className="text-[11px] text-slate-500">{ROLE_LABELS[session.user.role]}</p>
              </div>
              <button className={buttonClass("ghost")} onClick={signOut} type="button">
                Salir
              </button>
            </div>
          </div>

          <nav
            aria-label="Navegación móvil"
            className="mt-3 flex gap-1 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-1.5 lg:hidden"
          >
            {NAVIGATION.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  aria-current={active ? "page" : undefined}
                  className={`shrink-0 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    active
                      ? "bg-[#142543] text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                  href={item.href}
                  key={item.href}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <main className="pt-7">{children}</main>
        </div>
      </div>
    </div>
  );
}
