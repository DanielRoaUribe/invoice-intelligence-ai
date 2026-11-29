"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { listInvoices } from "../../lib/api/invoices";
import { formatDate, formatMoney } from "../../lib/format";
import { useResource } from "../../lib/use-resource";
import {
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "../ui";
import { VendorSelect } from "../vendors/vendor-select";

const PAGE_SIZE = 10;

interface Filters {
  status: string;
  vendorId: string;
  link: string;
}
const NO_FILTERS: Filters = { status: "", vendorId: "", link: "" };

export function InvoicesPage() {
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  const { state, reload } = useResource(
    (client) =>
      listInvoices(client, {
        page,
        pageSize: PAGE_SIZE,
        status: filters.status || undefined,
        vendorId: filters.vendorId || undefined,
        hasPurchaseOrder: filters.link === "" ? undefined : filters.link === "yes",
      }),
    `invoices:${page}:${JSON.stringify(filters)}`,
  );

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setFilters(draft);
  }
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader
        actions={
          <Link className={buttonClass("primary")} href="/documents">
            Cargar factura (PDF/XML)
          </Link>
        }
        description="Facturas confirmadas. Desde el detalle puedes asociarlas a una orden de compra y ejecutar la conciliación."
        eyebrow="Cuentas por pagar"
        title="Facturas"
      />
      <Card>
        <form className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={apply} role="search">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="invoice-status">
              Estado
            </label>
            <select
              className={inputClass}
              id="invoice-status"
              onChange={(event) => setDraft({ ...draft, status: event.target.value })}
              value={draft.status}
            >
              <option value="">Todos</option>
              <option value="RECEIVED">Recibida</option>
              <option value="UNDER_REVIEW">En revisión</option>
              <option value="APPROVED">Aprobada</option>
              <option value="REJECTED">Rechazada</option>
              <option value="PAID">Pagada</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="invoice-vendor">
              Proveedor
            </label>
            <VendorSelect
              emptyLabel="Todos"
              id="invoice-vendor"
              onChange={(vendorId) => setDraft({ ...draft, vendorId })}
              value={draft.vendorId}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="invoice-link">
              Orden de compra
            </label>
            <select
              className={inputClass}
              id="invoice-link"
              onChange={(event) => setDraft({ ...draft, link: event.target.value })}
              value={draft.link}
            >
              <option value="">Todas</option>
              <option value="yes">Con orden asociada</option>
              <option value="no">Sin orden asociada</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button className={buttonClass("secondary")} type="submit">
              Filtrar
            </button>
            {hasFilters && (
              <button
                className={buttonClass("ghost")}
                onClick={() => {
                  setDraft(NO_FILTERS);
                  setFilters(NO_FILTERS);
                  setPage(1);
                }}
                type="button"
              >
                Limpiar
              </button>
            )}
          </div>
        </form>

        <ResourceView onRetry={reload} state={state}>
          {(result) =>
            result.data.length === 0 ? (
              <EmptyState
                action={
                  !hasFilters ? (
                    <Link className={buttonClass("primary")} href="/documents">
                      Cargar una factura
                    </Link>
                  ) : undefined
                }
                description={
                  hasFilters
                    ? "Ninguna factura coincide con los filtros."
                    : "Carga un PDF o XML en Documentos y confírmalo para crear la factura."
                }
                title="Sin facturas"
              />
            ) : (
              <>
                <TableWrap>
                  <caption className="sr-only">Facturas</caption>
                  <thead>
                    <tr>
                      <Th>Factura</Th>
                      <Th>Proveedor</Th>
                      <Th>Fecha</Th>
                      <Th>Estado</Th>
                      <Th align="right">Total</Th>
                      <Th>IVA</Th>
                      <Th>Orden</Th>
                      <Th>Conciliación</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.data.map((invoice) => (
                      <tr className="hover:bg-slate-50" key={invoice.id}>
                        <Td>
                          <Link
                            className="font-semibold text-indigo-700 hover:underline"
                            href={`/invoices/${invoice.id}`}
                          >
                            {invoice.invoiceNumber}
                          </Link>
                        </Td>
                        <Td>{invoice.vendorName ?? "—"}</Td>
                        <Td>{formatDate(invoice.invoiceDate)}</Td>
                        <Td>
                          <StatusBadge kind="invoiceStatus" value={invoice.status} />
                        </Td>
                        <Td align="right">{formatMoney(invoice.totalAmount, invoice.currencyCode)}</Td>
                        <Td>
                          <StatusBadge kind="taxResolution" value={invoice.taxResolution.status} />
                        </Td>
                        <Td>
                          {invoice.purchaseOrder ? (
                            <Link
                              className="font-medium text-indigo-700 hover:underline"
                              href={`/purchase-orders/${invoice.purchaseOrder.id}`}
                            >
                              {invoice.purchaseOrder.orderNumber}
                            </Link>
                          ) : (
                            <span className="text-xs text-slate-500">Sin orden</span>
                          )}
                        </Td>
                        <Td>
                          {invoice.latestReconciliation?.matchStatus ? (
                            <Link href={`/reconciliations/${invoice.latestReconciliation.id}`}>
                              <StatusBadge
                                kind="matchStatus"
                                value={invoice.latestReconciliation.matchStatus}
                              />
                            </Link>
                          ) : (
                            <span className="text-xs text-slate-500">Sin ejecutar</span>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
                <Pagination
                  onPage={setPage}
                  page={result.pagination.page}
                  totalItems={result.pagination.totalItems}
                  totalPages={result.pagination.totalPages}
                />
              </>
            )
          }
        </ResourceView>
      </Card>
    </>
  );
}
