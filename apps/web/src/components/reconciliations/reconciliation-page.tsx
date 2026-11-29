"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { describeError } from "../../lib/api/http";
import {
  type Discrepancy,
  type EvidenceLine,
  getReconciliationEvidence,
  runReconciliation,
} from "../../lib/api/reconciliations";
import { useAuth } from "../../lib/auth/auth-context";
import { formatDate, formatMoney, formatQuantity } from "../../lib/format";
import { labelFor } from "../../lib/labels";
import { useResource } from "../../lib/use-resource";
import { DiscrepancyTable } from "../discrepancies/discrepancy-table";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
} from "../ui";

const ACTIVE = new Set(["OPEN", "ACKNOWLEDGED"]);

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <div className="mt-2 text-lg font-semibold text-slate-950">{children}</div>
    </div>
  );
}

/**
 * Order / Received / Invoice comparison of one line. Every value is the text
 * the API sent; nothing is calculated here.
 */
function LineEvidenceCard({
  line,
  findings,
}: {
  line: EvidenceLine;
  findings: Discrepancy[];
}) {
  const { evidence } = line;
  const currency = evidence.amounts.currencyCode;
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Línea {line.lineNumber} · {evidence.description}
          </h3>
          {evidence.productCode && (
            <p className="mt-0.5 font-mono text-xs text-slate-500">{evidence.productCode}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge kind="identification" value={line.identificationMethod} />
          <StatusBadge kind="lineStatus" value={line.lineStatus} />
        </div>
      </header>

      {line.purchaseOrderItemId === null ? (
        <div className="mt-4">
          <Alert tone="warning">
            La línea no pudo identificarse de forma inequívoca en la orden. Vincúlala manualmente
            desde el detalle de la factura.
          </Alert>
        </div>
      ) : (
        <div className="mt-4">
          <TableWrap>
            <caption className="sr-only">Comparación de la línea {line.lineNumber}</caption>
            <thead>
              <tr>
                <Th>Concepto</Th>
                <Th align="right">Orden</Th>
                <Th align="right">Recibido</Th>
                <Th align="right">Factura</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <Td className="font-medium">Cantidad</Td>
                <Td align="right">{formatQuantity(evidence.quantity.ordered)}</Td>
                <Td align="right">
                  {formatQuantity(evidence.quantity.received)}
                  {evidence.quantity.rejected !== null && evidence.quantity.rejected !== "0.0000" && (
                    <p className="text-[11px] text-slate-500">
                      Rechazado: {formatQuantity(evidence.quantity.rejected)}
                    </p>
                  )}
                </Td>
                <Td align="right">{formatQuantity(evidence.quantity.invoiced)}</Td>
              </tr>
              <tr>
                <Td className="font-medium">Facturado acumulado</Td>
                <Td align="right">—</Td>
                <Td align="right">—</Td>
                <Td align="right">
                  {formatQuantity(evidence.quantity.cumulativeInvoiced)}
                  <p className="text-[11px] text-slate-500">
                    Anteriores: {formatQuantity(evidence.quantity.previouslyInvoiced)}
                  </p>
                </Td>
              </tr>
              <tr>
                <Td className="font-medium">Pendiente por facturar</Td>
                <Td align="right">—</Td>
                <Td align="right">—</Td>
                <Td align="right">{formatQuantity(evidence.quantity.outstandingToInvoice)}</Td>
              </tr>
              <tr>
                <Td className="font-medium">Precio unitario</Td>
                <Td align="right">{formatMoney(evidence.unitPrice.purchaseOrder, currency)}</Td>
                <Td align="right">—</Td>
                <Td align="right">
                  {formatMoney(evidence.unitPrice.invoice, currency)}
                  <p className="text-[11px] text-slate-500">
                    Diferencia: {formatMoney(evidence.unitPrice.difference, currency)}
                  </p>
                </Td>
              </tr>
              <tr>
                <Td className="font-medium">Impuesto</Td>
                <Td align="right">
                  {formatMoney(evidence.tax.expected, currency)}
                  {evidence.tax.purchaseOrderRate !== null && (
                    <p className="text-[11px] text-slate-500">
                      Tasa de la orden: {evidence.tax.purchaseOrderRate}%
                    </p>
                  )}
                  {evidence.tax.purchaseOrderRate === null && (
                    <p className="text-[11px] text-slate-500">La orden no indica tasa</p>
                  )}
                </Td>
                <Td align="right">—</Td>
                <Td align="right">{formatMoney(evidence.tax.invoiced, currency)}</Td>
              </tr>
              <tr>
                <Td className="font-medium">Importe neto</Td>
                <Td align="right">{formatMoney(evidence.amounts.expectedNet, currency)}</Td>
                <Td align="right">—</Td>
                <Td align="right">
                  {formatMoney(evidence.amounts.invoicedNet, currency)}
                  <p className="text-[11px] text-slate-500">
                    Total de línea: {formatMoney(evidence.amounts.lineTotal, currency)}
                  </p>
                </Td>
              </tr>
            </tbody>
          </TableWrap>
        </div>
      )}

      {evidence.goodsReceipts.length > 0 && (
        <p className="mt-3 text-xs text-slate-600">
          Recepciones consideradas:{" "}
          {evidence.goodsReceipts
            .map(
              (receipt) =>
                `${receipt.receiptNumber ?? receipt.id} (${formatQuantity(receipt.quantityReceived)})`,
            )
            .join(", ")}
        </p>
      )}

      {findings.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {findings.map((finding) => (
            <li className="flex flex-wrap items-center gap-2" key={finding.id}>
              <StatusBadge kind="severity" value={finding.severity} />
              <span className="text-slate-700">{finding.description}</span>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

export function ReconciliationPage() {
  const { id } = useParams<{ id: string }>();
  const { canWrite, client } = useAuth();
  const evidence = useResource((c) => getReconciliationEvidence(c, id), `reconciliation:${id}`);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  async function rerun(invoiceId: string) {
    setRunning(true);
    setRunError(null);
    try {
      await runReconciliation(client, invoiceId);
      evidence.reload();
    } catch (failure) {
      setRunError(describeError(failure));
    } finally {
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
      <ResourceView onRetry={evidence.reload} state={evidence.state}>
        {(value) => {
          const active = value.discrepancies.filter((item) => ACTIVE.has(item.status));
          const byKey = new Map(
            value.discrepancies.flatMap((item) => (item.findingKey ? [[item.findingKey, item] as const] : [])),
          );
          return (
            <>
              <PageHeader
                actions={
                  canWrite && (
                    <button
                      className={buttonClass("primary")}
                      disabled={running}
                      onClick={() => void rerun(value.invoice.id)}
                      type="button"
                    >
                      {running ? "Ejecutando…" : "Volver a ejecutar"}
                    </button>
                  )
                }
                description={
                  value.reconciledAt ? `Ejecutada el ${formatDate(value.reconciledAt)}` : undefined
                }
                eyebrow="Three-Way Matching"
                title={`Conciliación de la factura ${value.invoice.invoiceNumber}`}
              />
              {runError && (
                <div className="mb-4">
                  <Alert>{runError}</Alert>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Metric label="Resultado">
                  {value.matchStatus ? (
                    <StatusBadge kind="matchStatus" value={value.matchStatus} />
                  ) : (
                    <StatusBadge kind="reconciliationStatus" value={value.status} />
                  )}
                </Metric>
                <Metric label="Discrepancias activas">{active.length}</Metric>
                <Metric label="Líneas con discrepancia">
                  {value.lines.filter((line) => line.lineStatus === "DISCREPANCY").length} de{" "}
                  {value.lines.length}
                </Metric>
                <Metric label="Recepciones consideradas">{value.goodsReceipts.length}</Metric>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
                <span>
                  Factura:{" "}
                  <Link className="font-medium text-indigo-700 hover:underline" href={`/invoices/${value.invoice.id}`}>
                    {value.invoice.invoiceNumber}
                  </Link>
                </span>
                <span>
                  Orden:{" "}
                  {value.purchaseOrder ? (
                    <Link
                      className="font-medium text-indigo-700 hover:underline"
                      href={`/purchase-orders/${value.purchaseOrder.id}`}
                    >
                      {value.purchaseOrder.orderNumber}
                    </Link>
                  ) : (
                    "sin orden"
                  )}
                </span>
                {value.tolerancePolicy && (
                  <span>
                    Política de tolerancia: {value.tolerancePolicy.name} v{value.tolerancePolicy.version}
                  </span>
                )}
                {value.engineVersion && <span>Motor {value.engineVersion}</span>}
                {value.invoice.taxResolutionStatus === "NEEDS_REVIEW" && (
                  <Badge tone="warning">IVA por revisar</Badge>
                )}
              </div>

              <div className="mt-6 space-y-6">
                <Card
                  description="Estado de cada hallazgo y acciones de revisión según tu rol."
                  title="Discrepancias"
                >
                  {value.discrepancies.length === 0 ? (
                    <EmptyState
                      description="El motor no encontró diferencias entre la orden, las recepciones y la factura."
                      title="Sin discrepancias"
                    />
                  ) : (
                    <DiscrepancyTable
                      discrepancies={value.discrepancies}
                      onReviewed={evidence.reload}
                      showContext={false}
                    />
                  )}
                </Card>

                <section aria-labelledby="evidence-title">
                  <h2 className="mb-3 text-base font-semibold text-slate-900" id="evidence-title">
                    Evidencia por línea
                  </h2>
                  {!value.evidenceAvailable ? (
                    <Alert tone="info">
                      Esta conciliación se ejecutó con una versión anterior del motor y no guardó
                      evidencia por línea. Vuelve a ejecutarla para generarla.
                    </Alert>
                  ) : (
                    <div className="space-y-4">
                      {value.lines.map((line) => (
                        <LineEvidenceCard
                          findings={line.evidence.findingKeys.flatMap((key) => {
                            const found = byKey.get(key);
                            return found ? [found] : [];
                          })}
                          key={line.lineNumber}
                          line={line}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {value.goodsReceipts.length > 0 && (
                  <Card title="Recepciones usadas en la conciliación">
                    <ul className="space-y-1 text-sm text-slate-700">
                      {value.goodsReceipts.map((receipt) => (
                        <li key={receipt.id}>
                          <span className="font-mono">{receipt.receiptNumber}</span> ·{" "}
                          {formatDate(receipt.receivedAt)} ·{" "}
                          {labelFor("receiptStatus", receipt.status).label}
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
              </div>
            </>
          );
        }}
      </ResourceView>
    </>
  );
}
