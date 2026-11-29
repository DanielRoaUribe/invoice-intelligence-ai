"use client";

import Link from "next/link";
import { loadProcurementCounts } from "../lib/api/dashboard";
import { useResource } from "../lib/use-resource";

const WORKSPACE_LINKS = [
  { href: "/vendors", label: "Proveedores" },
  { href: "/purchase-orders", label: "Órdenes de compra" },
  { href: "/documents", label: "Documentos" },
  { href: "/invoices", label: "Facturas (flujo)" },
  { href: "/discrepancies", label: "Discrepancias (flujo)" },
] as const;

/** Sidebar entries for the purchasing workflow, styled like the dashboard's own. */
export function WorkspaceSidebarLinks() {
  return (
    <>
      <p className="mb-2 mt-8 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
        Compras y facturas
      </p>
      <nav aria-label="Flujo de compras" className="space-y-1">
        {WORKSPACE_LINKS.map((item) => (
          <Link
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/[0.07] hover:text-white"
            href={item.href}
            key={item.href}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

export function WorkspaceMobileLinks() {
  return (
    <nav
      aria-label="Flujo de compras"
      className="mt-2 flex gap-1 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-1.5 lg:hidden"
    >
      {WORKSPACE_LINKS.map((item) => (
        <Link
          className="shrink-0 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          href={item.href}
          key={item.href}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Purchasing counters for the dashboard. Each number is a total reported by the
 * list endpoints; the dashboard summary endpoint does not provide them, and no
 * metric is estimated.
 */
export function ProcurementSummary() {
  const { state, reload } = useResource(
    (client) => loadProcurementCounts(client),
    "dashboard-procurement",
  );

  const cards =
    state.status === "ready"
      ? [
          {
            label: "Órdenes de compra abiertas",
            value: state.value.openPurchaseOrders,
            href: "/purchase-orders?status=OPEN",
            detail: "Emitidas y listas para recibir mercancía.",
          },
          {
            label: "Órdenes en borrador",
            value: state.value.draftPurchaseOrders,
            href: "/purchase-orders",
            detail: "Creadas pero todavía sin emitir.",
          },
          {
            label: "Recepciones en borrador",
            value: state.value.draftReceipts,
            href: "/purchase-orders",
            detail: "Guardadas y pendientes de confirmar; aún no cuentan en la orden.",
          },
        ]
      : [];

  return (
    <section aria-labelledby="procurement-summary-title" className="mt-6">
      <h2 className="mb-3 text-sm font-semibold text-slate-700" id="procurement-summary-title">
        Compras y recepciones
      </h2>
      {state.status === "loading" && (
        <p className="text-sm text-slate-500" role="status">
          Cargando indicadores de compras…
        </p>
      )}
      {state.status === "error" && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3"
          role="alert"
        >
          <p className="text-sm text-rose-800">
            No se pudieron cargar los indicadores de compras: {state.message}
          </p>
          <button
            className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-medium text-rose-800 hover:bg-rose-100"
            onClick={reload}
            type="button"
          >
            Reintentar
          </button>
        </div>
      )}
      {cards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-3">
          {cards.map((card) => (
            <Link
              className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:border-indigo-300 focus:outline-none focus:ring-4 focus:ring-indigo-100"
              href={card.href}
              key={card.label}
            >
              <p className="text-sm font-medium text-slate-600">{card.label}</p>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
                {card.value}
              </p>
              <p className="mt-2 text-xs leading-5 text-slate-500">{card.detail}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
