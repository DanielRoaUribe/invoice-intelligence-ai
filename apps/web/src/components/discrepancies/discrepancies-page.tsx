"use client";

import { useState } from "react";
import { type Discrepancy, listDiscrepancies } from "../../lib/api/reconciliations";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  ResourceView,
  inputClass,
} from "../ui";
import { DiscrepancyTable } from "./discrepancy-table";

const PAGE_SIZE = 20;

function applyFilters(items: Discrepancy[], status: string, severity: string): Discrepancy[] {
  return items.filter(
    (item) => (!status || item.status === status) && (!severity || item.severity === severity),
  );
}

export function DiscrepanciesPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [severity, setSeverity] = useState("");
  const { state, reload } = useResource(
    (client) => listDiscrepancies(client, { page, pageSize: PAGE_SIZE }),
    `discrepancies:${page}`,
  );

  return (
    <>
      <PageHeader
        description="Hallazgos del Three-Way Matching. Reconoce, resuelve o descarta cada uno; el motor reabre solo los que él mismo cerró."
        eyebrow="Conciliación"
        title="Discrepancias"
      />
      <Card>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="disc-status">
              Estado
            </label>
            <select
              className={inputClass}
              id="disc-status"
              onChange={(event) => setStatus(event.target.value)}
              value={status}
            >
              <option value="">Todos</option>
              <option value="OPEN">Abierta</option>
              <option value="ACKNOWLEDGED">Reconocida</option>
              <option value="RESOLVED">Resuelta</option>
              <option value="FALSE_POSITIVE">Falso positivo</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="disc-severity">
              Severidad
            </label>
            <select
              className={inputClass}
              id="disc-severity"
              onChange={(event) => setSeverity(event.target.value)}
              value={severity}
            >
              <option value="">Todas</option>
              <option value="LOW">Baja</option>
              <option value="MEDIUM">Media</option>
              <option value="HIGH">Alta</option>
              <option value="CRITICAL">Crítica</option>
            </select>
          </div>
        </div>
        {(status || severity) && (
          <div className="mb-4">
            <Alert tone="info">
              La API pagina sin filtros: los filtros de estado y severidad se aplican a los registros de
              esta página.
            </Alert>
          </div>
        )}
        <ResourceView onRetry={reload} state={state}>
          {(result) => {
            const visible = applyFilters(result.data, status, severity);
            return visible.length === 0 ? (
              <EmptyState
                description={
                  result.data.length === 0
                    ? "Ejecuta una conciliación desde el detalle de una factura."
                    : "Ninguna discrepancia de esta página coincide con los filtros."
                }
                title="Sin discrepancias"
              />
            ) : (
              <>
                <DiscrepancyTable discrepancies={visible} onReviewed={reload} showContext />
                <Pagination
                  onPage={setPage}
                  page={result.pagination.page}
                  totalItems={result.pagination.totalItems}
                  totalPages={result.pagination.totalPages}
                />
              </>
            );
          }}
        </ResourceView>
      </Card>
    </>
  );
}
