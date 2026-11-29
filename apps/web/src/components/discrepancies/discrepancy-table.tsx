"use client";

import Link from "next/link";
import { useState } from "react";
import { describeError } from "../../lib/api/http";
import {
  type Discrepancy,
  type ReviewableStatus,
  reviewDiscrepancy,
} from "../../lib/api/reconciliations";
import { useAuth } from "../../lib/auth/auth-context";
import { formatMoney } from "../../lib/format";
import { labelFor } from "../../lib/labels";
import { Alert, StatusBadge, TableWrap, Td, Th, buttonClass } from "../ui";

const ACTIONS: Record<string, Array<{ status: ReviewableStatus; label: string }>> = {
  OPEN: [
    { status: "ACKNOWLEDGED", label: "Reconocer" },
    { status: "RESOLVED", label: "Resolver" },
    { status: "FALSE_POSITIVE", label: "Falso positivo" },
  ],
  ACKNOWLEDGED: [
    { status: "RESOLVED", label: "Resolver" },
    { status: "FALSE_POSITIVE", label: "Falso positivo" },
  ],
};

/**
 * Discrepancies with the review actions the role allows. The status
 * transitions themselves are decided by the API; the buttons only offer the
 * ones it accepts from the current status.
 */
export function DiscrepancyTable({
  discrepancies,
  showContext,
  onReviewed,
}: {
  discrepancies: Discrepancy[];
  showContext: boolean;
  onReviewed: () => void;
}) {
  const { canWrite, client } = useAuth();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(discrepancy: Discrepancy, status: ReviewableStatus) {
    setPending(discrepancy.id);
    setError(null);
    try {
      await reviewDiscrepancy(client, discrepancy.id, status);
      onReviewed();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <TableWrap>
        <caption className="sr-only">Discrepancias</caption>
        <thead>
          <tr>
            <Th>Hallazgo</Th>
            <Th>Severidad</Th>
            <Th>Estado</Th>
            <Th>Esperado / Real</Th>
            <Th align="right">Diferencia</Th>
            {showContext && <Th>Factura y orden</Th>}
            {canWrite && <Th>Acciones</Th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {discrepancies.map((item) => (
            <tr key={item.id}>
              <Td className="max-w-md">
                <p className="font-medium text-slate-900">{labelFor("discrepancyType", item.type).label}</p>
                <p className="mt-0.5 text-xs text-slate-600">{item.description}</p>
                {item.code && <p className="mt-1 font-mono text-[11px] text-slate-400">{item.code}</p>}
              </Td>
              <Td>
                <StatusBadge kind="severity" value={item.severity} />
              </Td>
              <Td>
                <StatusBadge kind="discrepancyStatus" value={item.status} />
              </Td>
              <Td className="text-xs">
                <p>Esperado: {item.expectedValue}</p>
                <p>Real: {item.actualValue}</p>
              </Td>
              <Td align="right">
                {item.absoluteDifference && item.currencyCode
                  ? formatMoney(item.absoluteDifference, item.currencyCode)
                  : "—"}
              </Td>
              {showContext && (
                <Td className="text-xs">
                  {item.reconciliationId && (
                    <Link
                      className="font-medium text-indigo-700 hover:underline"
                      href={`/reconciliations/${item.reconciliationId}`}
                    >
                      Ver conciliación
                    </Link>
                  )}
                  {item.invoice && <p>Factura {item.invoice.invoiceNumber}</p>}
                  {item.purchaseOrder && <p>Orden {item.purchaseOrder.orderNumber}</p>}
                </Td>
              )}
              {canWrite && (
                <Td>
                  <div className="flex flex-wrap gap-1.5">
                    {(ACTIONS[item.status] ?? []).map((action) => (
                      <button
                        className={buttonClass("secondary")}
                        disabled={pending === item.id}
                        key={action.status}
                        onClick={() => void review(item, action.status)}
                        type="button"
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </>
  );
}
