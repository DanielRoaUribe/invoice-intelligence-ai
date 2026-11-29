"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { listPurchaseOrders } from "../../lib/api/purchase-orders";
import { useAuth } from "../../lib/auth/auth-context";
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
  orderNumber: string;
  origin: string;
}

const NO_FILTERS: Filters = { status: "", vendorId: "", orderNumber: "", origin: "" };

export function PurchaseOrdersPage() {
  const { canWrite } = useAuth();
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  const { state, reload } = useResource(
    (client) =>
      listPurchaseOrders(client, {
        page,
        pageSize: PAGE_SIZE,
        status: filters.status || undefined,
        vendorId: filters.vendorId || undefined,
        orderNumber: filters.orderNumber || undefined,
        origin: filters.origin || undefined,
      }),
    `orders:${page}:${JSON.stringify(filters)}`,
  );

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draft, orderNumber: draft.orderNumber.trim() });
  }

  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <>
      <PageHeader
        actions={
          canWrite && (
            <Link className={buttonClass("primary")} href="/purchase-orders/new">
              Nueva orden de compra
            </Link>
          )
        }
        description="Órdenes creadas en la aplicación o importadas por el ETL. Las importadas son de solo lectura, pero aceptan recepciones."
        eyebrow="Compras"
        title="Órdenes de compra"
      />

      <Card>
        <form
          className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end"
          onSubmit={apply}
          role="search"
        >
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="filter-status">
              Estado
            </label>
            <select
              className={inputClass}
              id="filter-status"
              onChange={(event) => setDraft({ ...draft, status: event.target.value })}
              value={draft.status}
            >
              <option value="">Todos</option>
              <option value="DRAFT">Borrador</option>
              <option value="OPEN">Abierta</option>
              <option value="PARTIALLY_RECEIVED">Parcialmente recibida</option>
              <option value="CLOSED">Cerrada</option>
              <option value="CANCELLED">Cancelada</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="filter-vendor">
              Proveedor
            </label>
            <VendorSelect
              emptyLabel="Todos"
              id="filter-vendor"
              onChange={(vendorId) => setDraft({ ...draft, vendorId })}
              value={draft.vendorId}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="filter-number">
              Número (prefijo)
            </label>
            <input
              className={inputClass}
              id="filter-number"
              onChange={(event) => setDraft({ ...draft, orderNumber: event.target.value })}
              value={draft.orderNumber}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="filter-origin">
              Origen
            </label>
            <select
              className={inputClass}
              id="filter-origin"
              onChange={(event) => setDraft({ ...draft, origin: event.target.value })}
              value={draft.origin}
            >
              <option value="">Todos</option>
              <option value="APP_CREATED">Creada en la app</option>
              <option value="ETL_IMPORTED">Importada (ETL)</option>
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
                  canWrite && !hasFilters ? (
                    <Link className={buttonClass("primary")} href="/purchase-orders/new">
                      Crear la primera orden
                    </Link>
                  ) : undefined
                }
                description={
                  hasFilters
                    ? "Ninguna orden coincide con los filtros."
                    : "Todavía no hay órdenes de compra."
                }
                title="Sin órdenes de compra"
              />
            ) : (
              <>
                <TableWrap>
                  <caption className="sr-only">Órdenes de compra</caption>
                  <thead>
                    <tr>
                      <Th>Orden</Th>
                      <Th>Proveedor</Th>
                      <Th>Estado</Th>
                      <Th>Origen</Th>
                      <Th>Fecha</Th>
                      <Th>Esperada</Th>
                      <Th align="right">Total</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.data.map((order) => (
                      <tr className="hover:bg-slate-50" key={order.id}>
                        <Td>
                          <Link
                            className="font-semibold text-indigo-700 hover:underline"
                            href={`/purchase-orders/${order.id}`}
                          >
                            {order.orderNumber}
                          </Link>
                        </Td>
                        <Td>{order.vendor?.name ?? "—"}</Td>
                        <Td>
                          <StatusBadge kind="purchaseOrderStatus" value={order.status} />
                        </Td>
                        <Td>
                          <StatusBadge kind="origin" value={order.origin} />
                        </Td>
                        <Td>{formatDate(order.orderedAt)}</Td>
                        <Td>{formatDate(order.expectedAt)}</Td>
                        <Td align="right">{formatMoney(order.totalAmount, order.currencyCode)}</Td>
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
