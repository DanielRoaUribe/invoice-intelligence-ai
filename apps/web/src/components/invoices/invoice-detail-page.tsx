"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api/http";
import {
  type Invoice,
  type InvoiceLineLink,
  getInvoice,
  linkInvoicePurchaseOrder,
} from "../../lib/api/invoices";
import { getPurchaseOrder, listPurchaseOrders } from "../../lib/api/purchase-orders";
import { runReconciliation } from "../../lib/api/reconciliations";
import { useAuth } from "../../lib/auth/auth-context";
import { formatDate, formatMoney, formatQuantity } from "../../lib/format";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Card,
  Field,
  LoadingBlock,
  PageHeader,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "../ui";

const LINKABLE = new Set(["RECEIVED", "UNDER_REVIEW"]);
const ORDER_STATES_FOR_INVOICES = new Set(["OPEN", "PARTIALLY_RECEIVED", "CLOSED"]);

function AssociationPanel({
  invoice,
  onLinked,
}: {
  invoice: Invoice;
  onLinked: (invoice: Invoice) => void;
}) {
  const { client } = useAuth();
  const [orderId, setOrderId] = useState(invoice.purchaseOrder?.id ?? "");
  const [selection, setSelection] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (invoice.items ?? []).map((item) => [item.id, item.purchaseOrderItemId ?? ""]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const orders = useResource(
    (c) =>
      listPurchaseOrders(c, { page: 1, pageSize: 100, vendorId: invoice.vendorId }),
    `link-orders:${invoice.vendorId}`,
  );
  const orderDetail = useResource(
    (c) => (orderId ? getPurchaseOrder(c, orderId) : Promise.resolve(null)),
    `link-order:${orderId}`,
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orderId) return;
    setBusy(true);
    setError(null);
    try {
      const sameOrder = invoice.purchaseOrder?.id === orderId;
      const lineLinks: InvoiceLineLink[] = (invoice.items ?? []).flatMap((item): InvoiceLineLink[] => {
        const chosen = selection[item.id] ?? "";
        if (chosen) return [{ invoiceItemId: item.id, purchaseOrderItemId: chosen }];
        if (sameOrder && item.purchaseOrderItemId) {
          return [{ invoiceItemId: item.id, purchaseOrderItemId: null }];
        }
        return [];
      });
      onLinked(await linkInvoicePurchaseOrder(client, invoice.id, { purchaseOrderId: orderId, lineLinks }));
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      description="El proveedor y la moneda deben coincidir con los de la orden. Si no vinculas una línea, el motor la identifica por código de producto o descripción."
      title="Asociar a una orden de compra"
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        <Field htmlFor="link-order" label="Orden de compra del proveedor" required>
          <select
            className={inputClass}
            disabled={orders.state.status !== "ready"}
            id="link-order"
            onChange={(event) => {
              setOrderId(event.target.value);
              setSelection((current) =>
                Object.fromEntries(Object.keys(current).map((key) => [key, ""])),
              );
            }}
            value={orderId}
          >
            <option value="">
              {orders.state.status === "loading" ? "Cargando órdenes…" : "Selecciona una orden"}
            </option>
            {orders.state.status === "ready" &&
              orders.state.value.data
                .filter((order) => ORDER_STATES_FOR_INVOICES.has(order.status) || order.id === orderId)
                .map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.orderNumber} · {order.currencyCode}
                  </option>
                ))}
          </select>
        </Field>
        {orders.state.status === "error" && <Alert>{orders.state.message}</Alert>}
        {orders.state.status === "ready" &&
          orders.state.value.data.filter((o) => ORDER_STATES_FOR_INVOICES.has(o.status)).length === 0 && (
            <Alert tone="info">
              Este proveedor no tiene órdenes emitidas. Crea y emite una orden para poder asociarla.
            </Alert>
          )}

        {orderId && (
          <ResourceView state={orderDetail.state}>
            {(order) =>
              order && (
                <div>
                  <p className="mb-2 text-sm font-medium text-slate-700">
                    Vínculo de líneas (opcional)
                  </p>
                  <TableWrap>
                    <caption className="sr-only">Vínculo de líneas de factura con líneas de la orden</caption>
                    <thead>
                      <tr>
                        <Th>Línea de factura</Th>
                        <Th>Línea de la orden</Th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(invoice.items ?? []).map((item) => (
                        <tr key={item.id}>
                          <Td>
                            {item.lineNumber}. {item.description}
                            {item.productCode && (
                              <span className="ml-2 font-mono text-xs text-slate-500">
                                {item.productCode}
                              </span>
                            )}
                          </Td>
                          <Td>
                            <label className="sr-only" htmlFor={`link-${item.id}`}>
                              Línea de la orden para la línea {item.lineNumber} de la factura
                            </label>
                            <select
                              className={inputClass}
                              id={`link-${item.id}`}
                              onChange={(event) =>
                                setSelection((current) => ({ ...current, [item.id]: event.target.value }))
                              }
                              value={selection[item.id] ?? ""}
                            >
                              <option value="">Automático (código o descripción)</option>
                              {order.lines.map((line) => (
                                <option key={line.id} value={line.id}>
                                  {line.lineNumber}. {line.description}
                                  {line.productCode ? ` (${line.productCode})` : ""}
                                </option>
                              ))}
                            </select>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </TableWrap>
                </div>
              )
            }
          </ResourceView>
        )}

        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end">
          <button className={buttonClass("primary")} disabled={busy || !orderId} type="submit">
            {busy ? "Asociando…" : "Asociar factura"}
          </button>
        </div>
      </form>
    </Card>
  );
}

export function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { canWrite, client } = useAuth();
  const invoice = useResource((c) => getInvoice(c, id), `invoice:${id}`);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);

  async function runMatching() {
    setRunning(true);
    setRunError(null);
    try {
      const result = await runReconciliation(client, id);
      router.push(`/reconciliations/${result.id}`);
    } catch (failure) {
      setRunError(describeError(failure));
      setRunning(false);
    }
  }

  return (
    <>
      <p className="mb-3 text-sm">
        <Link className="font-medium text-indigo-700 hover:underline" href="/invoices">
          ← Facturas
        </Link>
      </p>
      <ResourceView onRetry={invoice.reload} state={invoice.state}>
        {(value) => (
          <>
            <PageHeader
              actions={
                canWrite && (
                  <button
                    className={buttonClass("primary")}
                    disabled={running}
                    onClick={() => void runMatching()}
                    type="button"
                  >
                    {running ? "Ejecutando…" : "Ejecutar Three-Way Matching"}
                  </button>
                )
              }
              description={value.vendorName ?? undefined}
              eyebrow="Factura"
              title={value.invoiceNumber}
            />
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <StatusBadge kind="invoiceStatus" value={value.status} />
              <StatusBadge kind="taxResolution" value={value.taxResolution.status} />
              {value.latestReconciliation?.matchStatus && (
                <Link href={`/reconciliations/${value.latestReconciliation.id}`}>
                  <StatusBadge kind="matchStatus" value={value.latestReconciliation.matchStatus} />
                </Link>
              )}
            </div>
            {runError && (
              <div className="mb-4">
                <Alert>{runError}</Alert>
              </div>
            )}
            {linked && (
              <div className="mb-4">
                <Alert tone="success">
                  Factura asociada a la orden. Ya puedes ejecutar el Three-Way Matching.
                </Alert>
              </div>
            )}
            {!value.purchaseOrder && (
              <div className="mb-4">
                <Alert tone="warning">
                  Esta factura no tiene orden de compra. Asóciala abajo para una conciliación completa; sin
                  orden el resultado será «Requiere revisión».
                </Alert>
              </div>
            )}
            {value.taxResolution.status === "NEEDS_REVIEW" && (
              <div className="mb-4">
                <Alert tone="warning">
                  El IVA de cabecera no pudo repartirse por línea con certeza. Las comparaciones de impuestos
                  quedan en espera hasta que se revise.
                </Alert>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Subtotal", formatMoney(value.subtotal, value.currencyCode)],
                ["Impuestos", formatMoney(value.taxAmount, value.currencyCode)],
                ["Total", formatMoney(value.totalAmount, value.currencyCode)],
                ["Fecha", formatDate(value.invoiceDate)],
              ].map(([label, text]) => (
                <div className="rounded-xl border border-slate-200 bg-white p-4" key={label}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                  <p className="mt-2 text-lg font-semibold tabular-nums text-slate-950">{text}</p>
                </div>
              ))}
            </div>

            <div className="mt-6 space-y-6">
              <Card
                title="Datos de la factura"
              >
                <dl className="grid gap-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Proveedor</dt>
                    <dd className="mt-1">
                      <Link className="font-medium text-indigo-700 hover:underline" href={`/vendors/${value.vendorId}`}>
                        {value.vendorName ?? value.vendorId}
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Orden de compra</dt>
                    <dd className="mt-1">
                      {value.purchaseOrder ? (
                        <Link
                          className="font-medium text-indigo-700 hover:underline"
                          href={`/purchase-orders/${value.purchaseOrder.id}`}
                        >
                          {value.purchaseOrder.orderNumber}
                        </Link>
                      ) : (
                        "Sin orden"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vencimiento</dt>
                    <dd className="mt-1">{formatDate(value.dueDate)}</dd>
                  </div>
                </dl>
              </Card>

              <Card title="Líneas">
                {value.items === null ? (
                  <LoadingBlock />
                ) : (
                  <TableWrap>
                    <caption className="sr-only">Líneas de la factura con su impuesto asignado</caption>
                    <thead>
                      <tr>
                        <Th>#</Th>
                        <Th>Artículo</Th>
                        <Th align="right">Cantidad</Th>
                        <Th align="right">Precio</Th>
                        <Th align="right">Neto</Th>
                        <Th align="right">IVA asignado</Th>
                        <Th align="right">IVA original</Th>
                        <Th align="right">Total línea</Th>
                        <Th>Vínculo</Th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {value.items.map((item) => (
                        <tr key={item.id}>
                          <Td>{item.lineNumber}</Td>
                          <Td>
                            <p className="font-medium text-slate-900">{item.description}</p>
                            {item.productCode && (
                              <p className="font-mono text-xs text-slate-500">{item.productCode}</p>
                            )}
                          </Td>
                          <Td align="right">
                            {formatQuantity(item.quantity)} {item.unitOfMeasure}
                          </Td>
                          <Td align="right">{formatMoney(item.unitPrice, value.currencyCode)}</Td>
                          <Td align="right">{formatMoney(item.netAmount, value.currencyCode)}</Td>
                          <Td align="right">
                            {formatMoney(item.taxAmount, value.currencyCode)}
                            {item.taxSource && (
                              <p className="text-[11px] text-slate-500">{item.taxSource}</p>
                            )}
                          </Td>
                          <Td align="right">{formatMoney(item.originalTaxAmount, value.currencyCode)}</Td>
                          <Td align="right">{formatMoney(item.lineTotal, value.currencyCode)}</Td>
                          <Td>
                            {item.purchaseOrderItemId ? "Explícito" : <span className="text-slate-500">Automático</span>}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </TableWrap>
                )}
              </Card>

              {canWrite && LINKABLE.has(value.status) && value.items && (
                <AssociationPanel
                  invoice={value}
                  key={`${value.purchaseOrder?.id ?? "none"}-${value.items.map((i) => i.purchaseOrderItemId ?? "-").join(",")}`}
                  onLinked={(updated) => {
                    invoice.replace(updated);
                    setLinked(true);
                  }}
                />
              )}
              {canWrite && !LINKABLE.has(value.status) && (
                <Alert tone="info">
                  La factura está en estado «{value.status}», así que ya no admite cambiar su orden.
                </Alert>
              )}
            </div>
          </>
        )}
      </ResourceView>
    </>
  );
}
