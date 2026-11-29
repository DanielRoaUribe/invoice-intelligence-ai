"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError, describeError } from "../../lib/api/http";
import { reverseGoodsReceipt } from "../../lib/api/goods-receipts";
import {
  type PurchaseOrderDetail,
  cancelPurchaseOrder,
  closePurchaseOrder,
  getPurchaseOrder,
  issuePurchaseOrder,
  listOrderInvoices,
  listOrderReceipts,
  updatePurchaseOrder,
} from "../../lib/api/purchase-orders";
import { useAuth } from "../../lib/auth/auth-context";
import { formatDate, formatMoney, formatQuantity } from "../../lib/format";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Badge,
  Card,
  Dialog,
  EmptyState,
  Field,
  PageHeader,
  ReasonDialog,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "../ui";

type DialogName = "cancel" | "close" | "edit" | null;

function Summary({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-lg font-semibold tabular-nums text-slate-950">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function EditExpectedForm({
  order,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  order: PurchaseOrderDetail;
  busy: boolean;
  error: string | null;
  onSubmit: (changes: { expectedAt: string | null; notes: string | null }) => void;
  onClose: () => void;
}) {
  const [expectedAt, setExpectedAt] = useState(order.expectedAt?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(order.notes ?? "");
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit({ expectedAt: expectedAt || null, notes: notes.trim() || null });
  }
  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <Field htmlFor="edit-expected" label="Fecha esperada">
        <input
          className={inputClass}
          id="edit-expected"
          onChange={(event) => setExpectedAt(event.target.value)}
          type="date"
          value={expectedAt}
        />
      </Field>
      <Field htmlFor="edit-notes" label="Notas">
        <textarea
          className={inputClass}
          id="edit-notes"
          maxLength={2000}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          value={notes}
        />
      </Field>
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <button className={buttonClass("secondary")} onClick={onClose} type="button">
          Cancelar
        </button>
        <button className={buttonClass("primary")} disabled={busy} type="submit">
          {busy ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

export function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { canWrite, isAdmin, client } = useAuth();
  const order = useResource((c) => getPurchaseOrder(c, id), `po:${id}`);
  const receipts = useResource((c) => listOrderReceipts(c, id), `po-receipts:${id}`);
  const invoices = useResource((c) => listOrderInvoices(c, id), `po-invoices:${id}`);

  const [dialog, setDialog] = useState<DialogName>(null);
  const [reverseTarget, setReverseTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<{ message: string; conflict: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function reloadAll() {
    setActionError(null);
    order.reload();
    receipts.reload();
    invoices.reload();
  }

  /** Runs one mutation with the version that was last read, keeping the page consistent. */
  async function perform(
    successMessage: string,
    action: () => Promise<PurchaseOrderDetail | null>,
  ) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await action();
      if (updated) order.replace(updated);
      setNotice(successMessage);
      setDialog(null);
      setReverseTarget(null);
      receipts.reload();
      invoices.reload();
    } catch (error) {
      setActionError({
        message: describeError(error),
        conflict: error instanceof ApiError && error.isVersionConflict,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mb-3 text-sm">
        <Link className="font-medium text-indigo-700 hover:underline" href="/purchase-orders">
          ← Órdenes de compra
        </Link>
      </p>

      <ResourceView onRetry={order.reload} state={order.state}>
        {(po) => {
          const has = (action: string) => canWrite && po.allowedActions.includes(action);
          return (
            <>
              <PageHeader
                actions={
                  <>
                    {has("RECORD_RECEIPT") && (
                      <Link
                        className={buttonClass("primary")}
                        href={`/purchase-orders/${po.id}/receipts/new`}
                      >
                        Registrar recepción
                      </Link>
                    )}
                    {has("ISSUE") && (
                      <button
                        className={buttonClass("primary")}
                        disabled={busy}
                        onClick={() =>
                          void perform("Orden emitida. Ya puedes registrar recepciones.", () =>
                            issuePurchaseOrder(client, po.id, po.version),
                          )
                        }
                        type="button"
                      >
                        Emitir orden
                      </button>
                    )}
                    {has("EDIT") && (
                      <Link className={buttonClass("secondary")} href={`/purchase-orders/${po.id}/edit`}>
                        Editar
                      </Link>
                    )}
                    {has("EDIT_EXPECTED_DATE") && (
                      <button
                        className={buttonClass("secondary")}
                        onClick={() => setDialog("edit")}
                        type="button"
                      >
                        Editar fecha y notas
                      </button>
                    )}
                    {has("CLOSE") && (
                      <button
                        className={buttonClass("secondary")}
                        onClick={() => setDialog("close")}
                        type="button"
                      >
                        Cerrar orden
                      </button>
                    )}
                    {has("CANCEL") && (
                      <button
                        className={buttonClass("secondary")}
                        onClick={() => setDialog("cancel")}
                        type="button"
                      >
                        Cancelar orden
                      </button>
                    )}
                  </>
                }
                description={`${po.vendor.name}${po.vendor.taxIdentifier ? ` · NIT ${po.vendor.taxIdentifier}` : ""}`}
                eyebrow="Orden de compra"
                title={po.orderNumber}
              />

              <div className="mb-4 flex flex-wrap items-center gap-2">
                <StatusBadge kind="purchaseOrderStatus" value={po.status} />
                <StatusBadge kind="origin" value={po.origin} />
                <StatusBadge kind="receiptProgress" value={po.receiptProgress} />
                {po.hasOverReceipt && <Badge tone="danger">Recibido de más</Badge>}
                <span className="text-xs text-slate-500">Versión {po.version}</span>
              </div>

              {po.origin === "ETL_IMPORTED" && (
                <div className="mb-4">
                  <Alert tone="info">
                    Orden importada por el ETL: sus datos son de solo lectura, pero admite recepciones y
                    facturas.
                  </Alert>
                </div>
              )}
              {notice && (
                <div className="mb-4">
                  <Alert tone="success">{notice}</Alert>
                </div>
              )}
              {actionError && (
                <div className="mb-4">
                  <Alert
                    action={
                      actionError.conflict ? (
                        <button className={buttonClass("secondary")} onClick={reloadAll} type="button">
                          Recargar datos
                        </button>
                      ) : undefined
                    }
                  >
                    {actionError.message}
                  </Alert>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Summary label="Subtotal" value={formatMoney(po.subtotal, po.currencyCode)} />
                <Summary label="Impuestos" value={formatMoney(po.taxAmount, po.currencyCode)} />
                <Summary label="Total" value={formatMoney(po.totalAmount, po.currencyCode)} hint="Calculado por el servidor" />
                <Summary
                  label="Fechas"
                  value={formatDate(po.orderedAt)}
                  hint={`Esperada: ${formatDate(po.expectedAt)}`}
                />
              </div>

              <div className="mt-6 space-y-6">
                <Card title="Líneas de la orden">
                  <TableWrap>
                    <caption className="sr-only">Líneas de la orden con cantidades y estado de recepción</caption>
                    <thead>
                      <tr>
                        <Th>#</Th>
                        <Th>Artículo</Th>
                        <Th align="right">Ordenado</Th>
                        <Th align="right">Recibido</Th>
                        <Th align="right">Rechazado</Th>
                        <Th align="right">Facturado</Th>
                        <Th align="right">Pendiente</Th>
                        <Th align="right">Precio</Th>
                        <Th align="right">IVA %</Th>
                        <Th align="right">Total línea</Th>
                        <Th>Recepción</Th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {po.lines.map((line) => (
                        <tr key={line.id}>
                          <Td>{line.lineNumber}</Td>
                          <Td>
                            <p className="font-medium text-slate-900">{line.description}</p>
                            {line.productCode && (
                              <p className="font-mono text-xs text-slate-500">{line.productCode}</p>
                            )}
                          </Td>
                          <Td align="right">
                            {formatQuantity(line.quantity)} {line.unitOfMeasure}
                          </Td>
                          <Td align="right">{formatQuantity(line.quantityReceived)}</Td>
                          <Td align="right">{formatQuantity(line.quantityRejected)}</Td>
                          <Td align="right">{formatQuantity(line.quantityInvoiced)}</Td>
                          <Td align="right">{formatQuantity(line.quantityPending)}</Td>
                          <Td align="right">{formatMoney(line.unitPrice, po.currencyCode)}</Td>
                          <Td align="right">{line.taxRate === null ? "—" : formatQuantity(line.taxRate)}</Td>
                          <Td align="right">{formatMoney(line.lineTotal, po.currencyCode)}</Td>
                          <Td>
                            <StatusBadge kind="receiptProgress" value={line.receiptProgress} />
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </TableWrap>
                </Card>

                <Card
                  actions={
                    has("RECORD_RECEIPT") ? (
                      <Link
                        className={buttonClass("secondary")}
                        href={`/purchase-orders/${po.id}/receipts/new`}
                      >
                        Nueva recepción
                      </Link>
                    ) : undefined
                  }
                  title="Recepciones de mercancía"
                >
                  <ResourceView onRetry={receipts.reload} state={receipts.state}>
                    {(result) =>
                      result.data.length === 0 ? (
                        <EmptyState title="Todavía no hay recepciones para esta orden" />
                      ) : (
                        <TableWrap>
                          <caption className="sr-only">Recepciones de la orden</caption>
                          <thead>
                            <tr>
                              <Th>Número</Th>
                              <Th>Fecha</Th>
                              <Th>Estado</Th>
                              <Th>Origen</Th>
                              <Th>Cantidades</Th>
                              {isAdmin && <Th>Acciones</Th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {result.data.map((receipt) => (
                              <tr key={receipt.id}>
                                <Td mono>{receipt.receiptNumber}</Td>
                                <Td>{formatDate(receipt.receivedAt)}</Td>
                                <Td>
                                  <StatusBadge kind="receiptStatus" value={receipt.status} />
                                  {receipt.reversalReason && (
                                    <p className="mt-1 text-xs text-slate-500">{receipt.reversalReason}</p>
                                  )}
                                </Td>
                                <Td>
                                  <StatusBadge kind="origin" value={receipt.origin} />
                                </Td>
                                <Td>
                                  <ul className="space-y-0.5 text-xs">
                                    {receipt.items.map((item) => (
                                      <li key={item.id}>
                                        Línea {item.lineNumber}: {formatQuantity(item.quantityReceived)} recibidas
                                        {item.quantityRejected !== "0.0000" &&
                                          `, ${formatQuantity(item.quantityRejected)} rechazadas`}
                                      </li>
                                    ))}
                                  </ul>
                                </Td>
                                {isAdmin && (
                                  <Td>
                                    {receipt.status === "RECEIVED" && receipt.origin === "APP_CREATED" && (
                                      <button
                                        className={buttonClass("secondary")}
                                        onClick={() => setReverseTarget(receipt.id)}
                                        type="button"
                                      >
                                        Revertir
                                      </button>
                                    )}
                                  </Td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </TableWrap>
                      )
                    }
                  </ResourceView>
                </Card>

                <Card title="Facturas asociadas">
                  <ResourceView onRetry={invoices.reload} state={invoices.state}>
                    {(result) =>
                      result.data.length === 0 ? (
                        <EmptyState
                          description="Las facturas se cargan en Documentos y se asocian a la orden al confirmarlas o desde su detalle."
                          title="Todavía no hay facturas asociadas"
                        />
                      ) : (
                        <TableWrap>
                          <caption className="sr-only">Facturas asociadas a la orden</caption>
                          <thead>
                            <tr>
                              <Th>Factura</Th>
                              <Th>Fecha</Th>
                              <Th>Estado</Th>
                              <Th align="right">Total</Th>
                              <Th>Conciliación</Th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {result.data.map((invoice) => (
                              <tr key={invoice.id}>
                                <Td>
                                  <Link
                                    className="font-semibold text-indigo-700 hover:underline"
                                    href={`/invoices/${invoice.id}`}
                                  >
                                    {invoice.invoiceNumber}
                                  </Link>
                                </Td>
                                <Td>{formatDate(invoice.invoiceDate)}</Td>
                                <Td>
                                  <StatusBadge kind="invoiceStatus" value={invoice.status} />
                                </Td>
                                <Td align="right">{formatMoney(invoice.totalAmount, invoice.currencyCode)}</Td>
                                <Td>
                                  {invoice.latestReconciliation?.matchStatus ? (
                                    <Link
                                      href={`/reconciliations/${invoice.latestReconciliation.id}`}
                                    >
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
                      )
                    }
                  </ResourceView>
                </Card>

                <Card title="Línea de tiempo">
                  <ol className="space-y-2 text-sm text-slate-700">
                    <li>
                      <span className="font-medium">Creada</span> · {formatDate(po.createdAt)}
                    </li>
                    {po.issuedAt && (
                      <li>
                        <span className="font-medium">Emitida</span> · {formatDate(po.issuedAt)}
                      </li>
                    )}
                    {po.closedAt && (
                      <li>
                        <span className="font-medium">Cerrada</span> · {formatDate(po.closedAt)}
                        {po.closeReason && ` — ${po.closeReason}`}
                      </li>
                    )}
                    {po.cancelledAt && (
                      <li>
                        <span className="font-medium">Cancelada</span> · {formatDate(po.cancelledAt)}
                        {po.cancellationReason && ` — ${po.cancellationReason}`}
                      </li>
                    )}
                  </ol>
                  {po.notes && <p className="mt-4 text-sm text-slate-600">Notas: {po.notes}</p>}
                  <p className="mt-4 text-xs text-slate-500">
                    La API todavía no expone un historial de auditoría por orden; se muestran las fechas
                    del ciclo de vida.
                  </p>
                </Card>
              </div>

              <ReasonDialog
                busy={busy}
                confirmLabel="Cancelar orden"
                description="La orden quedará cancelada. No se puede cancelar si ya tiene recepciones o facturas."
                error={dialog === "cancel" ? (actionError?.message ?? null) : null}
                onClose={() => setDialog(null)}
                onConfirm={(reason) =>
                  void perform("Orden cancelada.", () =>
                    cancelPurchaseOrder(client, po.id, po.version, reason),
                  )
                }
                open={dialog === "cancel"}
                title="Cancelar orden de compra"
              />
              <ReasonDialog
                busy={busy}
                confirmLabel="Cerrar orden"
                description="Se cerrará la orden y no admitirá más recepciones."
                error={dialog === "close" ? (actionError?.message ?? null) : null}
                onClose={() => setDialog(null)}
                onConfirm={(reason) =>
                  void perform("Orden cerrada.", () =>
                    closePurchaseOrder(client, po.id, po.version, reason),
                  )
                }
                open={dialog === "close"}
                title="Cerrar orden de compra"
              />
              <ReasonDialog
                busy={busy}
                confirmLabel="Revertir recepción"
                description="Se restarán las cantidades de esta recepción. La acción queda auditada."
                error={reverseTarget ? (actionError?.message ?? null) : null}
                onClose={() => setReverseTarget(null)}
                onConfirm={(reason) =>
                  void perform("Recepción revertida.", async () => {
                    await reverseGoodsReceipt(client, reverseTarget!, reason);
                    return getPurchaseOrder(client, po.id);
                  })
                }
                open={reverseTarget !== null}
                title="Revertir recepción"
              />
              <Dialog
                onClose={() => setDialog(null)}
                open={dialog === "edit"}
                title="Editar fecha esperada y notas"
              >
                <EditExpectedForm
                  busy={busy}
                  error={dialog === "edit" ? (actionError?.message ?? null) : null}
                  onClose={() => setDialog(null)}
                  onSubmit={(changes) =>
                    void perform("Cambios guardados.", () =>
                      updatePurchaseOrder(client, po.id, po.version, changes),
                    )
                  }
                  order={po}
                />
              </Dialog>
            </>
          );
        }}
      </ResourceView>
    </>
  );
}
