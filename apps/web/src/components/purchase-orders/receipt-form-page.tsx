"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  type GoodsReceipt,
  createGoodsReceipt,
  receiveGoodsReceipt,
} from "../../lib/api/goods-receipts";
import { describeError } from "../../lib/api/http";
import { type PurchaseOrderDetail, getPurchaseOrder } from "../../lib/api/purchase-orders";
import { useAuth } from "../../lib/auth/auth-context";
import { formatDate, formatQuantity, inputToIso, nowInputValue } from "../../lib/format";
import {
  type ReceiptFormErrors,
  type ReceiptLineDraft,
  toReceiptLines,
  validateReceiptForm,
} from "../../lib/receipt-form";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Card,
  EmptyState,
  Field,
  PageHeader,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "../ui";

const NO_ERRORS: ReceiptFormErrors = {
  receiptNumber: null,
  lines: {},
  nothingToReceive: false,
  hasErrors: false,
};

function ReceiptForm({ order }: { order: PurchaseOrderDetail }) {
  const { client } = useAuth();
  const [receiptNumber, setReceiptNumber] = useState("");
  const [receivedAt, setReceivedAt] = useState(() => nowInputValue());
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<ReceiptLineDraft[]>(() =>
    order.lines.map((line) => ({
      purchaseOrderItemId: line.id,
      received: "",
      rejected: "",
      notes: "",
    })),
  );
  const [errors, setErrors] = useState<ReceiptFormErrors>(NO_ERRORS);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GoodsReceipt | null>(null);

  const setLine = (id: string, field: keyof ReceiptLineDraft, value: string) =>
    setLines((current) =>
      current.map((line) => (line.purchaseOrderItemId === id ? { ...line, [field]: value } : line)),
    );

  async function submit(receiveImmediately: boolean) {
    const found = validateReceiptForm(receiptNumber, lines);
    setErrors(found);
    setFormError(null);
    if (found.hasErrors) return;
    setBusy(true);
    try {
      setResult(
        await createGoodsReceipt(client, {
          purchaseOrderId: order.id,
          receiptNumber: receiptNumber.trim(),
          receiveImmediately,
          ...(inputToIso(receivedAt) ? { receivedAt: inputToIso(receivedAt) } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          lines: toReceiptLines(lines),
        }),
      );
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDraft(receipt: GoodsReceipt) {
    setBusy(true);
    setFormError(null);
    try {
      setResult(await receiveGoodsReceipt(client, receipt.id));
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Card title={`Recepción ${result.receiptNumber}`}>
        <div className="space-y-4">
          <Alert tone="success">
            {result.status === "RECEIVED"
              ? "Recepción registrada. Las cantidades de la orden ya se actualizaron."
              : "Recepción guardada como borrador. No cuenta en la orden hasta que la confirmes."}
          </Alert>
          {formError && <Alert>{formError}</Alert>}
          <p className="text-sm text-slate-600">
            <StatusBadge kind="receiptStatus" value={result.status} /> · {formatDate(result.receivedAt)}
          </p>
          <TableWrap>
            <caption className="sr-only">Líneas de la recepción</caption>
            <thead>
              <tr>
                <Th>Línea</Th>
                <Th>Artículo</Th>
                <Th align="right">Recibido</Th>
                <Th align="right">Rechazado</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.items.map((item) => (
                <tr key={item.id}>
                  <Td>{item.lineNumber}</Td>
                  <Td>{item.description}</Td>
                  <Td align="right">{formatQuantity(item.quantityReceived)}</Td>
                  <Td align="right">{formatQuantity(item.quantityRejected)}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <div className="flex flex-wrap justify-end gap-2">
            {result.status === "DRAFT" && (
              <button
                className={buttonClass("primary")}
                disabled={busy}
                onClick={() => void confirmDraft(result)}
                type="button"
              >
                {busy ? "Confirmando…" : "Confirmar recepción"}
              </button>
            )}
            <Link className={buttonClass("secondary")} href={`/purchase-orders/${order.id}`}>
              Volver a la orden
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(true);
  }

  return (
    <form className="space-y-6" noValidate onSubmit={handleSubmit}>
      <Card title="Datos de la recepción">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field error={errors.receiptNumber} htmlFor="receipt-number" label="Número de recepción" required>
            <input
              aria-describedby={errors.receiptNumber ? "receipt-number-error" : undefined}
              aria-invalid={Boolean(errors.receiptNumber)}
              className={inputClass}
              id="receipt-number"
              maxLength={100}
              onChange={(event) => setReceiptNumber(event.target.value)}
              placeholder="REC-0001"
              value={receiptNumber}
            />
          </Field>
          <Field htmlFor="receipt-date" label="Fecha y hora de recepción">
            <input
              className={inputClass}
              id="receipt-date"
              onChange={(event) => setReceivedAt(event.target.value)}
              type="datetime-local"
              value={receivedAt}
            />
          </Field>
          <Field htmlFor="receipt-notes" label="Observaciones">
            <input
              className={inputClass}
              id="receipt-notes"
              maxLength={2000}
              onChange={(event) => setNotes(event.target.value)}
              value={notes}
            />
          </Field>
        </div>
      </Card>

      <Card
        description="Deja en blanco las líneas que no llegaron. El servidor valida que no se reciba más de lo ordenado."
        title="Cantidades por línea"
      >
        {errors.nothingToReceive && (
          <div className="mb-4">
            <Alert>Indica una cantidad recibida o rechazada en al menos una línea.</Alert>
          </div>
        )}
        <TableWrap>
          <caption className="sr-only">Cantidades a recibir por línea de la orden</caption>
          <thead>
            <tr>
              <Th>#</Th>
              <Th>Artículo</Th>
              <Th align="right">Ordenado</Th>
              <Th align="right">Ya recibido</Th>
              <Th align="right">Pendiente</Th>
              <Th>Recibido ahora</Th>
              <Th>Rechazado</Th>
              <Th>Motivo del rechazo</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {order.lines.map((line, index) => {
              const draft = lines[index];
              const lineErrors = errors.lines[line.id] ?? {};
              const field = (name: string) => `receipt-${line.id}-${name}`;
              return (
                <tr key={line.id}>
                  <Td>{line.lineNumber}</Td>
                  <Td>
                    <p className="font-medium text-slate-900">{line.description}</p>
                    {line.productCode && (
                      <p className="font-mono text-xs text-slate-500">{line.productCode}</p>
                    )}
                  </Td>
                  <Td align="right">{formatQuantity(line.quantity)}</Td>
                  <Td align="right">{formatQuantity(line.quantityReceived)}</Td>
                  <Td align="right">{formatQuantity(line.quantityPending)}</Td>
                  <Td>
                    <label className="sr-only" htmlFor={field("received")}>
                      Cantidad recibida de la línea {line.lineNumber}
                    </label>
                    <input
                      aria-describedby={lineErrors.received ? `${field("received")}-error` : undefined}
                      aria-invalid={Boolean(lineErrors.received)}
                      className={`${inputClass} min-w-28`}
                      id={field("received")}
                      inputMode="decimal"
                      onChange={(event) => setLine(line.id, "received", event.target.value)}
                      placeholder="0"
                      value={draft.received}
                    />
                    {lineErrors.received && (
                      <p className="mt-1 text-xs font-medium text-rose-700" id={`${field("received")}-error`} role="alert">
                        {lineErrors.received}
                      </p>
                    )}
                  </Td>
                  <Td>
                    <label className="sr-only" htmlFor={field("rejected")}>
                      Cantidad rechazada de la línea {line.lineNumber}
                    </label>
                    <input
                      aria-invalid={Boolean(lineErrors.rejected)}
                      className={`${inputClass} min-w-28`}
                      id={field("rejected")}
                      inputMode="decimal"
                      onChange={(event) => setLine(line.id, "rejected", event.target.value)}
                      placeholder="0"
                      value={draft.rejected}
                    />
                    {lineErrors.rejected && (
                      <p className="mt-1 text-xs font-medium text-rose-700" role="alert">
                        {lineErrors.rejected}
                      </p>
                    )}
                  </Td>
                  <Td>
                    <label className="sr-only" htmlFor={field("notes")}>
                      Motivo del rechazo de la línea {line.lineNumber}
                    </label>
                    <input
                      aria-invalid={Boolean(lineErrors.notes)}
                      className={`${inputClass} min-w-40`}
                      id={field("notes")}
                      maxLength={500}
                      onChange={(event) => setLine(line.id, "notes", event.target.value)}
                      value={draft.notes}
                    />
                    {lineErrors.notes && (
                      <p className="mt-1 text-xs font-medium text-rose-700" role="alert">
                        {lineErrors.notes}
                      </p>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      </Card>

      {formError && <Alert>{formError}</Alert>}

      <div className="flex flex-wrap justify-end gap-2">
        <Link className={buttonClass("ghost")} href={`/purchase-orders/${order.id}`}>
          Cancelar
        </Link>
        <button
          className={buttonClass("secondary")}
          disabled={busy}
          onClick={() => void submit(false)}
          type="button"
        >
          Guardar borrador
        </button>
        <button className={buttonClass("primary")} disabled={busy} type="submit">
          {busy ? "Registrando…" : "Registrar recepción"}
        </button>
      </div>
    </form>
  );
}

export function ReceiptFormPage() {
  const { id } = useParams<{ id: string }>();
  const order = useResource((client) => getPurchaseOrder(client, id), `po:${id}`);

  return (
    <>
      <p className="mb-3 text-sm">
        <Link className="font-medium text-indigo-700 hover:underline" href={`/purchase-orders/${id}`}>
          ← Volver a la orden
        </Link>
      </p>
      <ResourceView onRetry={order.reload} state={order.state}>
        {(po) => (
          <>
            <PageHeader
              description={`${po.vendor.name} · ${po.orderNumber}`}
              eyebrow="Recepción de mercancía"
              title="Registrar recepción"
            />
            {po.allowedActions.includes("RECORD_RECEIPT") ? (
              <ReceiptForm order={po} />
            ) : (
              <EmptyState
                action={
                  <Link className={buttonClass("secondary")} href={`/purchase-orders/${po.id}`}>
                    Volver a la orden
                  </Link>
                }
                description="Solo se puede recibir mercancía en órdenes abiertas. Emite la orden primero si está en borrador."
                title="Esta orden no admite recepciones en su estado actual"
              />
            )}
          </>
        )}
      </ResourceView>
    </>
  );
}
