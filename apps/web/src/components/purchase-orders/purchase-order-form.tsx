"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api/http";
import {
  type PurchaseOrderDetail,
  createPurchaseOrder,
  issuePurchaseOrder,
  replacePurchaseOrderLines,
  updatePurchaseOrder,
} from "../../lib/api/purchase-orders";
import { useAuth } from "../../lib/auth/auth-context";
import { todayInputValue } from "../../lib/format";
import {
  type HeaderDraft,
  type LineDraft,
  type PurchaseOrderFormErrors,
  emptyLine,
  toLineInputs,
  validatePurchaseOrderForm,
} from "../../lib/purchase-order-form";
import { Alert, Card, Field, buttonClass, inputClass } from "../ui";
import { VendorSelect } from "../vendors/vendor-select";

function dateValue(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

function draftsFrom(order: PurchaseOrderDetail): {
  header: HeaderDraft;
  lines: LineDraft[];
} {
  return {
    header: {
      vendorId: order.vendor.id,
      orderNumber: order.orderNumber,
      currencyCode: order.currencyCode,
      orderedAt: dateValue(order.orderedAt),
      expectedAt: dateValue(order.expectedAt),
      notes: order.notes ?? "",
    },
    lines: order.lines.map((line) => ({
      ...emptyLine(),
      productCode: line.productCode ?? "",
      description: line.description,
      unitOfMeasure: line.unitOfMeasure,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate ?? "0",
    })),
  };
}

const NO_ERRORS: PurchaseOrderFormErrors = {
  header: {},
  lines: [],
  lineList: null,
  hasErrors: false,
};

/**
 * Creates a purchase order, or edits a DRAFT one. The form never computes
 * amounts: after saving, the server returns the totals and the detail page
 * shows them.
 */
export function PurchaseOrderForm({ order }: { order?: PurchaseOrderDetail }) {
  const router = useRouter();
  const { client } = useAuth();
  const [initial] = useState(() => (order ? draftsFrom(order) : null));
  const [header, setHeader] = useState<HeaderDraft>(
    () =>
      initial?.header ?? {
        vendorId: "",
        orderNumber: "",
        currencyCode: "COP",
        orderedAt: todayInputValue(),
        expectedAt: "",
        notes: "",
      },
  );
  const [lines, setLines] = useState<LineDraft[]>(() => initial?.lines ?? [emptyLine(), emptyLine()]);
  const [errors, setErrors] = useState<PurchaseOrderFormErrors>(NO_ERRORS);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(order?.version ?? 0);
  const [createdId, setCreatedId] = useState<string | null>(null);

  const setField = (field: keyof HeaderDraft, value: string) =>
    setHeader((current) => ({ ...current, [field]: value }));
  const setLine = (key: string, field: keyof LineDraft, value: string) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, [field]: value } : line)),
    );

  async function save(emit: boolean) {
    const found = validatePurchaseOrderForm(header, lines, { requireVendor: !order });
    setErrors(found);
    setFormError(null);
    if (found.hasErrors) {
      return;
    }
    setBusy(true);
    try {
      if (order) {
        let currentVersion = version;
        const changes = {
          ...(header.orderNumber.trim() !== order.orderNumber
            ? { orderNumber: header.orderNumber.trim() }
            : {}),
          ...(header.currencyCode !== order.currencyCode
            ? { currencyCode: header.currencyCode }
            : {}),
          ...(header.orderedAt && header.orderedAt !== dateValue(order.orderedAt)
            ? { orderedAt: header.orderedAt }
            : {}),
          ...(header.expectedAt !== dateValue(order.expectedAt)
            ? { expectedAt: header.expectedAt || null }
            : {}),
          ...(header.notes.trim() !== (order.notes ?? "")
            ? { notes: header.notes.trim() || null }
            : {}),
        };
        if (Object.keys(changes).length > 0) {
          const updated = await updatePurchaseOrder(client, order.id, currentVersion, changes);
          currentVersion = updated.version;
          setVersion(updated.version);
        }
        await replacePurchaseOrderLines(client, order.id, currentVersion, toLineInputs(lines));
        router.push(`/purchase-orders/${order.id}`);
        return;
      }

      const created = await createPurchaseOrder(client, {
        vendorId: header.vendorId,
        orderNumber: header.orderNumber.trim(),
        currencyCode: header.currencyCode,
        ...(header.orderedAt ? { orderedAt: header.orderedAt } : {}),
        ...(header.expectedAt ? { expectedAt: header.expectedAt } : {}),
        ...(header.notes.trim() ? { notes: header.notes.trim() } : {}),
        lines: toLineInputs(lines),
      });
      if (emit) {
        setCreatedId(created.id);
        await issuePurchaseOrder(client, created.id, created.version);
      }
      router.push(`/purchase-orders/${created.id}`);
    } catch (error) {
      setFormError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(false);
  }

  const headerError = (field: keyof HeaderDraft) => errors.header[field] ?? null;

  return (
    <form className="space-y-6" noValidate onSubmit={handleSubmit}>
      <Card title="Datos generales">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field error={headerError("vendorId")} htmlFor="po-vendor" label="Proveedor" required>
            {order ? (
              <input className={inputClass} disabled id="po-vendor" value={order.vendor.name} readOnly />
            ) : (
              <VendorSelect
                id="po-vendor"
                invalid={Boolean(headerError("vendorId"))}
                onChange={(vendorId) => setField("vendorId", vendorId)}
                value={header.vendorId}
              />
            )}
          </Field>
          <Field error={headerError("orderNumber")} htmlFor="po-number" label="Número de orden" required>
            <input
              aria-describedby={headerError("orderNumber") ? "po-number-error" : undefined}
              aria-invalid={Boolean(headerError("orderNumber"))}
              className={inputClass}
              id="po-number"
              maxLength={100}
              onChange={(event) => setField("orderNumber", event.target.value)}
              placeholder="OC-2026-001"
              value={header.orderNumber}
            />
          </Field>
          <Field error={headerError("currencyCode")} htmlFor="po-currency" label="Moneda" required>
            <input
              aria-invalid={Boolean(headerError("currencyCode"))}
              className={inputClass}
              id="po-currency"
              maxLength={3}
              onChange={(event) => setField("currencyCode", event.target.value.toUpperCase())}
              value={header.currencyCode}
            />
          </Field>
          <Field htmlFor="po-ordered" label="Fecha de emisión">
            <input
              className={inputClass}
              id="po-ordered"
              onChange={(event) => setField("orderedAt", event.target.value)}
              type="date"
              value={header.orderedAt}
            />
          </Field>
          <Field error={headerError("expectedAt")} htmlFor="po-expected" label="Fecha esperada">
            <input
              aria-invalid={Boolean(headerError("expectedAt"))}
              className={inputClass}
              id="po-expected"
              onChange={(event) => setField("expectedAt", event.target.value)}
              type="date"
              value={header.expectedAt}
            />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field htmlFor="po-notes" label="Notas">
              <textarea
                className={inputClass}
                id="po-notes"
                maxLength={2000}
                onChange={(event) => setField("notes", event.target.value)}
                rows={2}
                value={header.notes}
              />
            </Field>
          </div>
        </div>
      </Card>

      <Card
        actions={
          <button
            className={buttonClass("secondary")}
            onClick={() => setLines((current) => [...current, emptyLine()])}
            type="button"
          >
            Agregar línea
          </button>
        }
        description="Los importes, impuestos y totales los calcula el servidor al guardar."
        title="Líneas"
      >
        {errors.lineList && <Alert>{errors.lineList}</Alert>}
        <div className="space-y-4">
          {lines.map((line, index) => {
            const lineErrors = errors.lines[index] ?? {};
            const id = (field: string) => `po-line-${line.key}-${field}`;
            return (
              <fieldset
                className="rounded-xl border border-slate-200 p-4"
                key={line.key}
              >
                <legend className="px-2 text-sm font-semibold text-slate-700">
                  Línea {index + 1}
                </legend>
                <div className="grid gap-3 sm:grid-cols-6">
                  <div className="sm:col-span-3">
                    <Field error={lineErrors.description} htmlFor={id("description")} label="Descripción" required>
                      <input
                        aria-describedby={lineErrors.description ? `${id("description")}-error` : undefined}
                        aria-invalid={Boolean(lineErrors.description)}
                        className={inputClass}
                        id={id("description")}
                        maxLength={500}
                        onChange={(event) => setLine(line.key, "description", event.target.value)}
                        value={line.description}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field
                      error={lineErrors.productCode}
                      hint="Opcional. Ayuda a identificar la línea en la factura."
                      htmlFor={id("productCode")}
                      label="Código de producto"
                    >
                      <input
                        aria-invalid={Boolean(lineErrors.productCode)}
                        className={inputClass}
                        id={id("productCode")}
                        maxLength={64}
                        onChange={(event) => setLine(line.key, "productCode", event.target.value)}
                        value={line.productCode}
                      />
                    </Field>
                  </div>
                  <Field error={lineErrors.unitOfMeasure} htmlFor={id("unit")} label="Unidad">
                    <input
                      aria-invalid={Boolean(lineErrors.unitOfMeasure)}
                      className={inputClass}
                      id={id("unit")}
                      maxLength={20}
                      onChange={(event) => setLine(line.key, "unitOfMeasure", event.target.value)}
                      value={line.unitOfMeasure}
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field error={lineErrors.quantity} htmlFor={id("quantity")} label="Cantidad" required>
                      <input
                        aria-invalid={Boolean(lineErrors.quantity)}
                        className={inputClass}
                        id={id("quantity")}
                        inputMode="decimal"
                        onChange={(event) => setLine(line.key, "quantity", event.target.value)}
                        placeholder="0.0000"
                        value={line.quantity}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field error={lineErrors.unitPrice} htmlFor={id("price")} label="Precio unitario" required>
                      <input
                        aria-invalid={Boolean(lineErrors.unitPrice)}
                        className={inputClass}
                        id={id("price")}
                        inputMode="decimal"
                        onChange={(event) => setLine(line.key, "unitPrice", event.target.value)}
                        placeholder="0.0000"
                        value={line.unitPrice}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field error={lineErrors.taxRate} htmlFor={id("tax")} label="Impuesto (%)">
                      <input
                        aria-invalid={Boolean(lineErrors.taxRate)}
                        className={inputClass}
                        id={id("tax")}
                        inputMode="decimal"
                        onChange={(event) => setLine(line.key, "taxRate", event.target.value)}
                        placeholder="19"
                        value={line.taxRate}
                      />
                    </Field>
                  </div>
                </div>
                {lines.length > 1 && (
                  <div className="mt-3 flex justify-end">
                    <button
                      className={buttonClass("ghost")}
                      onClick={() =>
                        setLines((current) => current.filter((entry) => entry.key !== line.key))
                      }
                      type="button"
                    >
                      Quitar línea {index + 1}
                    </button>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
      </Card>

      {formError && (
        <Alert
          action={
            createdId ? (
              <Link className={buttonClass("secondary")} href={`/purchase-orders/${createdId}`}>
                Ver la orden creada
              </Link>
            ) : undefined
          }
        >
          {createdId
            ? `La orden se guardó como borrador, pero no se pudo emitir: ${formError}`
            : formError}
        </Alert>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Link
          className={buttonClass("ghost")}
          href={order ? `/purchase-orders/${order.id}` : "/purchase-orders"}
        >
          Cancelar
        </Link>
        <button className={buttonClass(order ? "primary" : "secondary")} disabled={busy} type="submit">
          {busy ? "Guardando…" : order ? "Guardar cambios" : "Guardar borrador"}
        </button>
        {!order && (
          <button
            className={buttonClass("primary")}
            disabled={busy}
            onClick={() => void save(true)}
            type="button"
          >
            {busy ? "Guardando…" : "Guardar y emitir"}
          </button>
        )}
      </div>
    </form>
  );
}
