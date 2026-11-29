"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ProcurementSummary,
  WorkspaceMobileLinks,
  WorkspaceSidebarLinks,
} from "../components/dashboard-workspace";
import { useAuth } from "../lib/auth/auth-context";
import InvoiceDocumentsPanel from "./invoice-documents-panel";

interface ApiPage<T> {
  items: T[];
  totalItems: number;
}

interface InvoiceReference {
  id: string;
  invoiceNumber: string;
}

interface Discrepancy {
  id: string;
  type: string;
  severity: string;
  status: string;
  explanation: string;
  createdAt: string;
  invoiceReference: InvoiceReference | null;
  formattedAmounts: {
    absoluteDifference: string | null;
  };
}

interface InvoiceChoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  vendor: { name: string };
  purchaseOrder: { orderNumber: string } | null;
}

interface ReconciliationRecord {
  id: string;
  invoiceId: string;
  status: string;
  summary: string | null;
  reconciledAt: string | null;
  createdAt: string;
  invoice: InvoiceReference;
}

interface EtlRun {
  id: string;
  runId: string | null;
  status: string;
  stage: string | null;
  startedAt: string;
  finishedAt: string | null;
  recordsRead: number;
  recordsWritten: number;
  recordsRejected: number;
}

interface DashboardSummary {
  totalInvoices: number;
  reconciledInvoices: number;
  pendingReviewInvoices: number;
  openDiscrepancies: number;
  latestEtlRuns: EtlRun[];
}

interface AuthenticatedUser {
  email: string;
  role: string;
}

type PanelState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; message: string };

class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isInvoiceReference(value: unknown): value is InvoiceReference {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.invoiceNumber === "string"
  );
}

function isDiscrepancy(value: unknown): value is Discrepancy {
  if (!isRecord(value) || !isRecord(value.formattedAmounts)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    typeof value.type === "string" &&
    typeof value.severity === "string" &&
    typeof value.status === "string" &&
    typeof value.explanation === "string" &&
    typeof value.createdAt === "string" &&
    (value.invoiceReference === null ||
      isInvoiceReference(value.invoiceReference)) &&
    isNullableString(value.formattedAmounts.absoluteDifference)
  );
}

function isInvoiceChoice(value: unknown): value is InvoiceChoice {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.invoiceNumber === "string" &&
    typeof value.invoiceDate === "string" &&
    isRecord(value.vendor) &&
    typeof value.vendor.name === "string" &&
    (value.purchaseOrder === null ||
      (isRecord(value.purchaseOrder) &&
        typeof value.purchaseOrder.orderNumber === "string"))
  );
}

function isReconciliationRecord(value: unknown): value is ReconciliationRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.invoiceId === "string" &&
    typeof value.status === "string" &&
    isNullableString(value.summary) &&
    isNullableString(value.reconciledAt) &&
    typeof value.createdAt === "string" &&
    isInvoiceReference(value.invoice)
  );
}

function isEtlRun(value: unknown): value is EtlRun {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isNullableString(value.runId) &&
    typeof value.status === "string" &&
    isNullableString(value.stage) &&
    typeof value.startedAt === "string" &&
    isNullableString(value.finishedAt) &&
    typeof value.recordsRead === "number" &&
    typeof value.recordsWritten === "number" &&
    typeof value.recordsRejected === "number"
  );
}

function isDashboardSummary(value: unknown): value is DashboardSummary {
  return (
    isRecord(value) &&
    typeof value.totalInvoices === "number" &&
    Number.isSafeInteger(value.totalInvoices) &&
    value.totalInvoices >= 0 &&
    typeof value.reconciledInvoices === "number" &&
    Number.isSafeInteger(value.reconciledInvoices) &&
    value.reconciledInvoices >= 0 &&
    typeof value.pendingReviewInvoices === "number" &&
    Number.isSafeInteger(value.pendingReviewInvoices) &&
    value.pendingReviewInvoices >= 0 &&
    typeof value.openDiscrepancies === "number" &&
    Number.isSafeInteger(value.openDiscrepancies) &&
    value.openDiscrepancies >= 0 &&
    Array.isArray(value.latestEtlRuns) &&
    value.latestEtlRuns.every(isEtlRun)
  );
}

function parsePage<T>(
  value: unknown,
  isItem: (entry: unknown) => entry is T,
): ApiPage<T> {
  if (
    !isRecord(value) ||
    !Array.isArray(value.data) ||
    !isRecord(value.pagination) ||
    typeof value.pagination.totalItems !== "number" ||
    !Number.isSafeInteger(value.pagination.totalItems) ||
    value.pagination.totalItems < 0
  ) {
    throw new Error("La API devolvió una respuesta paginada inválida.");
  }

  const items: T[] = [];
  for (const entry of value.data) {
    if (!isItem(entry)) {
      throw new Error("La API devolvió un registro con formato inválido.");
    }
    items.push(entry);
  }
  return { items, totalItems: value.pagination.totalItems };
}

function apiErrorMessage(value: unknown, status: number): string {
  if (isRecord(value)) {
    if (typeof value.message === "string") {
      return value.message;
    }
    if (
      Array.isArray(value.message) &&
      value.message.every((message) => typeof message === "string")
    ) {
      return value.message.join(" ");
    }
  }
  return status >= 500
    ? "El servicio no pudo completar la solicitud."
    : `La solicitud fue rechazada (HTTP ${status}).`;
}

async function requestJson(
  path: string,
  token?: string,
  body?: unknown,
  method?: "GET" | "POST",
): Promise<unknown> {
  const response = await fetch(path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });

  let responseBody: unknown = null;
  try {
    responseBody = await response.json();
  } catch {
    responseBody = null;
  }
  if (!response.ok) {
    throw new ApiRequestError(
      response.status,
      apiErrorMessage(responseBody, response.status),
    );
  }
  return responseBody;
}

async function requestPage<T>(
  path: string,
  token: string,
  isItem: (entry: unknown) => entry is T,
): Promise<ApiPage<T>> {
  return parsePage(await requestJson(path, token), isItem);
}

async function requestDashboardSummary(
  token: string,
): Promise<DashboardSummary> {
  const response = await requestJson("/api/dashboard/summary", token);
  if (!isDashboardSummary(response)) {
    throw new Error("La API devolvió un resumen de dashboard inválido.");
  }
  return response;
}

function parseReconciliationResult(value: unknown): {
  outcome: string;
  findingCount: number;
} {
  const outcomes = new Set([
    "MATCHED",
    "MISMATCH",
    "PENDING_REVIEW",
    "DUPLICATE",
  ]);
  if (
    !isRecord(value) ||
    typeof value.outcome !== "string" ||
    !outcomes.has(value.outcome) ||
    !isRecord(value.result) ||
    !Array.isArray(value.result.findings)
  ) {
    throw new Error("La API devolvió un resultado de conciliación inválido.");
  }
  return {
    outcome: value.outcome,
    findingCount: value.result.findings.length,
  };
}

function reconciliationFeedbackMessage(
  outcome: string,
  findingCount: number,
  invoiceNumber: string,
): string {
  if (outcome === "MATCHED") {
    return `La factura ${invoiceNumber} quedó conciliada sin discrepancias.`;
  }
  const findingLabel = findingCount === 1 ? "hallazgo" : "hallazgos";
  if (outcome === "PENDING_REVIEW") {
    return `La factura ${invoiceNumber} requiere revisión manual (${findingCount} ${findingLabel}).`;
  }
  if (outcome === "DUPLICATE") {
    return `La factura ${invoiceNumber} presenta un posible duplicado (${findingCount} ${findingLabel}).`;
  }
  return `La conciliación de ${invoiceNumber} detectó ${findingCount} ${findingLabel}.`;
}

function panelFromResult<T>(result: PromiseSettledResult<T>): PanelState<T> {
  if (result.status === "fulfilled") {
    return { status: "ready", value: result.value };
  }
  return {
    status: "error",
    message:
      result.reason instanceof Error
        ? result.reason.message
        : "No se pudieron cargar los datos.",
  };
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatCount(value: number): string {
  return new Intl.NumberFormat("es-CO").format(value);
}

function labelFor(value: string): string {
  const labels: Record<string, string> = {
    ACKNOWLEDGED: "En revisión",
    CRITICAL: "Crítica",
    DISCREPANCY: "Discrepancia",
    DUPLICATE_INVOICE: "Posible duplicado",
    FAILED: "Fallida",
    HIGH: "Alta",
    IMPORTING: "Importando",
    MATCHED: "Conciliada",
    MEDIUM: "Media",
    MISSING_GOODS_RECEIPT: "Recepción de mercancía faltante",
    MISSING_PURCHASE_ORDER: "Orden de compra faltante",
    MISMATCH: "Diferencia",
    OPEN: "Abierta",
    OTHER: "Otro hallazgo",
    PRICE_MISMATCH: "Diferencia de precio",
    PENDING_REVIEW: "Pendiente de revisión",
    QUANTITY_MISMATCH: "Diferencia de cantidad",
    RECEIVED_VALIDATED: "Validada",
    RESOLVED: "Resuelta",
    REVIEW_REQUIRED: "Requiere revisión",
    SUCCEEDED: "Completada",
    TAX_MISMATCH: "Diferencia de impuestos",
    VALIDATED: "Validada",
    VALIDATING: "Validando",
  };
  const normalizedValue = value.trim().toUpperCase();
  return labels[normalizedValue] ?? normalizedValue.replaceAll("_", " ");
}

function statusStyle(value: string): string {
  if (["SUCCEEDED", "MATCHED", "RESOLVED"].includes(value)) {
    return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  }
  if (
    ["FAILED", "CRITICAL", "HIGH", "DISCREPANCY", "MISMATCH"].includes(value)
  ) {
    return "bg-rose-50 text-rose-700 ring-rose-200";
  }
  if (
    [
      "IMPORTING",
      "VALIDATED",
      "OPEN",
      "REVIEW_REQUIRED",
      "PENDING_REVIEW",
    ].includes(value)
  ) {
    return "bg-amber-50 text-amber-800 ring-amber-200";
  }
  return "bg-slate-100 text-slate-700 ring-slate-200";
}

function MetricCard({
  label,
  detail,
  value,
  status,
  tone,
}: {
  label: string;
  detail: string;
  value?: string;
  status: PanelState<DashboardSummary>["status"];
  tone: "neutral" | "positive" | "attention" | "critical";
}) {
  const toneStyles = {
    neutral: {
      card: "border-slate-200 bg-white",
      value: "text-slate-900",
      badge: "bg-slate-100 text-slate-600",
    },
    positive: {
      card: "border-emerald-200 bg-gradient-to-br from-white to-emerald-50/70",
      value: "text-emerald-800",
      badge: "bg-emerald-100 text-emerald-800",
    },
    attention: {
      card: "border-amber-300 bg-gradient-to-br from-white to-amber-50",
      value: "text-amber-800",
      badge: "bg-amber-100 text-amber-800",
    },
    critical: {
      card: "border-rose-200 bg-gradient-to-br from-white to-rose-50/70",
      value: "text-rose-800",
      badge: "bg-rose-100 text-rose-800",
    },
  }[tone];
  const badgeLabel =
    status === "ready"
      ? "Actual"
      : status === "loading" || status === "idle"
        ? "Cargando"
        : "Error";

  return (
    <article
      className={`rounded-2xl border p-5 shadow-sm transition-shadow hover:shadow-md ${toneStyles.card}`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-slate-700">{label}</p>
        <span
          className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${toneStyles.badge}`}
        >
          {badgeLabel}
        </span>
      </div>
      <p
        className={`mt-4 text-3xl font-semibold tracking-tight ${value === undefined ? "text-slate-400" : toneStyles.value}`}
      >
        {value ?? (status === "loading" || status === "idle" ? "…" : "—")}
      </p>
      <p className="mt-2 text-xs leading-5 text-slate-500">{detail}</p>
    </article>
  );
}

function PanelMessage({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-36 flex-col items-center justify-center px-5 py-8 text-center">
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      <p className="mt-1 max-w-md text-sm text-slate-500">{message}</p>
      {action}
    </div>
  );
}

export default function DashboardClient() {
  // The session is shared with the purchasing workflow pages: signing in or
  // out here is reflected there, and arriving with a session skips the login.
  const auth = useAuth();
  const [initialToken] = useState<string | null>(() => auth.session?.token ?? null);
  const [accessToken, setAccessToken] = useState<string | null>(
    () => auth.session?.token ?? null,
  );
  const [user, setUser] = useState<AuthenticatedUser | null>(() =>
    auth.session
      ? { email: auth.session.user.email, role: auth.session.user.role }
      : null,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const dashboardRequestId = useRef(0);
  const reconciliationInFlight = useRef(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const [isReconciling, setIsReconciling] = useState(false);
  const [activeSection, setActiveSection] = useState("overview");
  const [reconciliationFeedback, setReconciliationFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [invoiceChoices, setInvoiceChoices] = useState<
    PanelState<ApiPage<InvoiceChoice>>
  >({ status: "idle" });
  const [summary, setSummary] = useState<PanelState<DashboardSummary>>({
    status: "idle",
  });
  const [discrepancies, setDiscrepancies] = useState<
    PanelState<ApiPage<Discrepancy>>
  >({ status: "idle" });
  const [reconciliations, setReconciliations] = useState<
    PanelState<ApiPage<ReconciliationRecord>>
  >({
    status: "idle",
  });
  const canRunReconciliation =
    user?.role === "ADMIN" || user?.role === "AP_ANALYST";

  async function loadDashboard(token: string) {
    const requestId = ++dashboardRequestId.current;
    setSummary({ status: "loading" });
    setInvoiceChoices({ status: "loading" });
    setDiscrepancies({ status: "loading" });
    setReconciliations({ status: "loading" });

    const results = await Promise.allSettled([
      requestDashboardSummary(token),
      requestPage("/api/discrepancies?page=1&pageSize=8", token, isDiscrepancy),
      requestPage(
        "/api/reconciliations?page=1&pageSize=6",
        token,
        isReconciliationRecord,
      ),
      requestPage(
        "/api/reconciliations/invoices?page=1&pageSize=100",
        token,
        isInvoiceChoice,
      ),
    ]);

    if (requestId !== dashboardRequestId.current) {
      return;
    }

    const [
      summaryResult,
      discrepancyResult,
      reconciliationResult,
      invoiceResult,
    ] = results;
    const sessionExpired = results.some(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof ApiRequestError &&
        result.reason.status === 401,
    );
    if (sessionExpired) {
      setAccessToken(null);
      setUser(null);
      setLoginError("La sesión expiró. Inicia sesión nuevamente.");
      return;
    }

    setSummary(panelFromResult(summaryResult));
    setInvoiceChoices(panelFromResult(invoiceResult));
    setDiscrepancies(panelFromResult(discrepancyResult));
    setReconciliations(panelFromResult(reconciliationResult));
    if (invoiceResult.status === "fulfilled") {
      setSelectedInvoiceId((current) =>
        invoiceResult.value.items.some((invoice) => invoice.id === current)
          ? current
          : (invoiceResult.value.items[0]?.id ?? ""),
      );
    }
  }

  const loadInitial = useEffectEvent((token: string) => {
    void loadDashboard(token);
  });
  useEffect(() => {
    // Runs once on mount, for a session that already existed. The load starts
    // in a microtask so its state updates are not made inside the effect body.
    let active = true;
    const token = initialToken;
    if (token) {
      void Promise.resolve().then(() => {
        if (active) {
          loadInitial(token);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [initialToken]);

  function refreshDashboard() {
    if (accessToken) {
      void loadDashboard(accessToken);
    }
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSigningIn(true);
    setLoginError(null);
    try {
      const response: unknown = await requestJson(
        "/api/auth/login",
        undefined,
        {
          email,
          password,
        },
      );
      if (
        !isRecord(response) ||
        typeof response.accessToken !== "string" ||
        !isRecord(response.user) ||
        typeof response.user.email !== "string" ||
        typeof response.user.role !== "string"
      ) {
        throw new Error(
          "La respuesta de autenticación tiene un formato inválido.",
        );
      }
      setPassword("");
      setUser({
        email: response.user.email,
        role: response.user.role,
      });
      setAccessToken(response.accessToken);
      if (
        response.user.role === "ADMIN" ||
        response.user.role === "AP_ANALYST" ||
        response.user.role === "VIEWER"
      ) {
        auth.signIn({
          token: response.accessToken,
          user: { email: response.user.email, role: response.user.role },
        });
      }
      void loadDashboard(response.accessToken);
    } catch (error) {
      setLoginError(
        error instanceof Error
          ? error.message
          : "No fue posible iniciar sesión con la API.",
      );
    } finally {
      setIsSigningIn(false);
    }
  }

  async function executeReconciliation() {
    if (
      !accessToken ||
      !canRunReconciliation ||
      !selectedInvoiceId ||
      reconciliationInFlight.current
    ) {
      return;
    }

    const invoice =
      invoiceChoices.status === "ready"
        ? invoiceChoices.value.items.find(
            (candidate) => candidate.id === selectedInvoiceId,
          )
        : undefined;
    if (!invoice) {
      setReconciliationFeedback({
        kind: "error",
        message: "Selecciona una factura disponible para conciliar.",
      });
      return;
    }

    reconciliationInFlight.current = true;
    setIsReconciling(true);
    setReconciliationFeedback(null);
    try {
      const response = await requestJson(
        `/api/reconciliations/${encodeURIComponent(invoice.id)}/run`,
        accessToken,
        undefined,
        "POST",
      );
      const result = parseReconciliationResult(response);
      setReconciliationFeedback({
        kind: "success",
        message: reconciliationFeedbackMessage(
          result.outcome,
          result.findingCount,
          invoice.invoiceNumber,
        ),
      });
      await loadDashboard(accessToken);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        setAccessToken(null);
        setUser(null);
        setLoginError("La sesión expiró. Inicia sesión nuevamente.");
      } else {
        setReconciliationFeedback({
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "No se pudo ejecutar la conciliación.",
        });
      }
    } finally {
      reconciliationInFlight.current = false;
      setIsReconciling(false);
    }
  }

  function signOut() {
    if (reconciliationInFlight.current) {
      return;
    }
    dashboardRequestId.current += 1;
    auth.signOut();
    setAccessToken(null);
    setUser(null);
    setPassword("");
    setLoginError(null);
    setSelectedInvoiceId("");
    setReconciliationFeedback(null);
    setSummary({ status: "idle" });
    setInvoiceChoices({ status: "idle" });
    setDiscrepancies({ status: "idle" });
    setReconciliations({ status: "idle" });
  }

  if (!accessToken || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-xl shadow-slate-200/60 sm:p-9">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-xl bg-indigo-700 text-sm font-bold tracking-wide text-white">
              II
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Invoice Intelligence
              </p>
              <p className="text-xs text-slate-500">Accounts payable</p>
            </div>
          </div>
          <h1 className="mt-9 text-2xl font-semibold tracking-tight text-slate-950">
            Inicia sesión
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Usa tu cuenta de la API para consultar conciliaciones, discrepancias
            y ejecuciones ETL.
          </p>
          <form className="mt-7 space-y-5" onSubmit={handleSignIn}>
            <div>
              <label
                className="mb-1.5 block text-sm font-medium text-slate-700"
                htmlFor="email"
              >
                Correo electrónico
              </label>
              <input
                autoComplete="username"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                id="email"
                name="email"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </div>
            <div>
              <label
                className="mb-1.5 block text-sm font-medium text-slate-700"
                htmlFor="password"
              >
                Contraseña
              </label>
              <input
                autoComplete="current-password"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                id="password"
                name="password"
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </div>
            {loginError && (
              <p
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700"
                role="alert"
              >
                {loginError}
              </p>
            )}
            <button
              className="flex w-full items-center justify-center rounded-xl bg-indigo-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-800 focus:outline-none focus:ring-4 focus:ring-indigo-200 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={isSigningIn}
              type="submit"
            >
              {isSigningIn ? "Conectando..." : "Entrar al dashboard"}
            </button>
          </form>
          <p className="mt-5 text-center text-xs leading-5 text-slate-500">
            La sesión se mantiene en memoria y se elimina al cerrar o recargar
            esta página.
          </p>
        </section>
      </main>
    );
  }

  const metricCards = [
    {
      label: "Facturas totales",
      detail: "Total de facturas persistidas en el backend.",
      value:
        summary.status === "ready"
          ? formatCount(summary.value.totalInvoices)
          : undefined,
      tone: "neutral" as const,
    },
    {
      label: "Facturas conciliadas",
      detail:
        "Facturas cuyo resultado de conciliación más reciente fue MATCHED.",
      value:
        summary.status === "ready"
          ? formatCount(summary.value.reconciledInvoices)
          : undefined,
      tone: "positive" as const,
    },
    {
      label: "Facturas pendientes de revisión",
      detail: "Último resultado marcado para revisión manual.",
      value:
        summary.status === "ready"
          ? formatCount(summary.value.pendingReviewInvoices)
          : undefined,
      tone:
        summary.status === "ready" && summary.value.pendingReviewInvoices > 0
          ? ("attention" as const)
          : ("neutral" as const),
    },
    {
      label: "Discrepancias abiertas",
      detail:
        "Hallazgos con estado OPEN; se cuentan registros, no facturas únicas.",
      value:
        summary.status === "ready"
          ? formatCount(summary.value.openDiscrepancies)
          : undefined,
      tone:
        summary.status === "ready" && summary.value.openDiscrepancies > 0
          ? ("critical" as const)
          : ("neutral" as const),
    },
  ];

  return (
    <main className="min-h-screen bg-[#f4f6f9] text-slate-900">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[#142543] px-4 py-6 text-white lg:flex">
        <div className="flex items-center gap-3 px-2">
          <span className="flex size-10 items-center justify-center rounded-xl bg-white/10 text-xs font-bold tracking-wide text-white ring-1 ring-white/15">
            II
          </span>
          <div>
            <p className="text-sm font-semibold tracking-tight">
              Invoice Intelligence
            </p>
            <p className="mt-0.5 text-[11px] text-slate-300">
              Cuentas por pagar
            </p>
          </div>
        </div>
        <p className="mb-2 mt-10 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">
          Workspace
        </p>
        <nav aria-label="Navegación principal" className="space-y-1">
          <SidebarLink
            active={activeSection === "overview"}
            href="#overview"
            icon="overview"
            label="Resumen"
            onClick={() => setActiveSection("overview")}
          />
          <SidebarLink
            active={activeSection === "invoices"}
            href="#invoices"
            icon="invoice"
            label="Facturas"
            onClick={() => setActiveSection("invoices")}
          />
          <SidebarLink
            active={activeSection === "reconciliation-run"}
            href="#reconciliation-run"
            icon="reconciliation"
            label="Conciliación"
            onClick={() => setActiveSection("reconciliation-run")}
          />
          <SidebarLink
            active={activeSection === "discrepancies"}
            href="#discrepancies"
            icon="discrepancy"
            label="Discrepancias"
            onClick={() => setActiveSection("discrepancies")}
          />
          <SidebarLink
            active={activeSection === "etl-runs"}
            href="#etl-runs"
            icon="etl"
            label="Ejecuciones ETL"
            onClick={() => setActiveSection("etl-runs")}
          />
        </nav>
        <WorkspaceSidebarLinks />
        <div className="mt-auto border-t border-white/10 px-2 pt-5">
          <p className="truncate text-xs font-medium text-white">
            {user.email}
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            {labelFor(user.role)}
          </p>
        </div>
      </aside>

      <div className="lg:pl-64">
        <div className="mx-auto max-w-[1560px] px-4 py-5 sm:px-6 lg:px-10 lg:py-8">
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-sm shadow-slate-900/[0.02] sm:px-5">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-xl bg-[#142543] text-[10px] font-bold tracking-wide text-white lg:hidden">
                II
              </span>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-slate-500">
                  Operaciones · Finanzas
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">
                  Centro de control
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="hidden text-right sm:block lg:hidden">
                <p className="max-w-48 truncate text-xs font-medium text-slate-800">
                  {user.email}
                </p>
                <p className="text-[11px] text-slate-500">
                  {labelFor(user.role)}
                </p>
              </div>
              <button
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-sky-100 sm:text-sm"
                onClick={refreshDashboard}
                type="button"
              >
                Actualizar
              </button>
              <button
                className="rounded-xl px-2 py-2 text-xs font-semibold text-slate-500 transition hover:text-rose-700 sm:px-3 sm:text-sm"
                disabled={isReconciling}
                onClick={signOut}
                type="button"
              >
                Salir
              </button>
            </div>
          </header>

          <nav
            aria-label="Navegación principal"
            className="mt-3 flex gap-1 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-1.5 lg:hidden"
          >
            <MobileNavLink
              active={activeSection === "overview"}
              href="#overview"
              label="Resumen"
              onClick={() => setActiveSection("overview")}
            />
            <MobileNavLink
              active={activeSection === "invoices"}
              href="#invoices"
              label="Facturas"
              onClick={() => setActiveSection("invoices")}
            />
            <MobileNavLink
              active={activeSection === "reconciliation-run"}
              href="#reconciliation-run"
              label="Conciliación"
              onClick={() => setActiveSection("reconciliation-run")}
            />
            <MobileNavLink
              active={activeSection === "discrepancies"}
              href="#discrepancies"
              label="Discrepancias"
              onClick={() => setActiveSection("discrepancies")}
            />
            <MobileNavLink
              active={activeSection === "etl-runs"}
              href="#etl-runs"
              label="ETL"
              onClick={() => setActiveSection("etl-runs")}
            />
          </nav>
          <WorkspaceMobileLinks />

          <section id="overview" className="scroll-mt-24 pt-7">
            <div className="mb-6">
              <p className="text-sm font-semibold text-indigo-700">
                Panel ejecutivo
              </p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
                Estado de operaciones
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
                Indicadores calculados desde registros persistidos y consultados
                mediante la API autenticada.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {metricCards.map((metric) => (
                <MetricCard
                  detail={metric.detail}
                  key={metric.label}
                  label={metric.label}
                  status={summary.status}
                  tone={metric.tone}
                  value={metric.value}
                />
              ))}
            </div>

            <ProcurementSummary />

            {summary.status === "error" && (
              <div
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3"
                role="alert"
              >
                <p className="text-sm text-rose-800">
                  No se pudieron cargar los indicadores: {summary.message}
                </p>
                <button
                  className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-medium text-rose-800 hover:bg-rose-100"
                  onClick={refreshDashboard}
                  type="button"
                >
                  Reintentar
                </button>
              </div>
            )}
            {summary.status === "ready" &&
              summary.value.totalInvoices === 0 && (
                <p className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                  Aún no hay facturas registradas. Los indicadores se
                  actualizarán cuando se importen datos.
                </p>
              )}

            <section
              aria-labelledby="available-counts-title"
              className="mt-5 rounded-2xl border border-indigo-100 bg-indigo-50/70 px-5 py-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2
                    className="text-sm font-semibold text-slate-900"
                    id="available-counts-title"
                  >
                    Totales disponibles en la API
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Son registros, no un conteo de facturas únicas ni solo casos
                    abiertos.
                  </p>
                </div>
                <div className="flex gap-8">
                  <CountSummary
                    label="Conciliaciones registradas"
                    state={reconciliations}
                  />
                  <CountSummary
                    label="Discrepancias registradas"
                    state={discrepancies}
                  />
                </div>
              </div>
            </section>
          </section>

          <div className="mt-7">
            <InvoiceDocumentsPanel
              accessToken={accessToken}
              canManage={canRunReconciliation}
              onInvoiceConfirmed={refreshDashboard}
            />
          </div>

          <section
            aria-labelledby="reconciliation-run-title"
            className="mt-7 scroll-mt-24 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.03] sm:p-7"
            id="reconciliation-run"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-indigo-700">
                  Motor de conciliación
                </p>
                <h2
                  className="mt-1 text-lg font-semibold text-slate-950"
                  id="reconciliation-run-title"
                >
                  Ejecutar conciliación
                </h2>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                  Selecciona una factura cargada. El backend obtiene sus órdenes
                  y recepciones asociadas para ejecutar el análisis.
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-80 sm:flex-row">
                <label className="sr-only" htmlFor="invoice-to-reconcile">
                  Factura para conciliar
                </label>
                <select
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-100"
                  disabled={
                    !canRunReconciliation ||
                    isReconciling ||
                    invoiceChoices.status !== "ready" ||
                    invoiceChoices.value.items.length === 0
                  }
                  id="invoice-to-reconcile"
                  onChange={(event) => {
                    setSelectedInvoiceId(event.target.value);
                    setReconciliationFeedback(null);
                  }}
                  value={selectedInvoiceId}
                >
                  {invoiceChoices.status === "ready" &&
                  invoiceChoices.value.items.length > 0 ? (
                    invoiceChoices.value.items.map((invoice) => (
                      <option key={invoice.id} value={invoice.id}>
                        {invoice.invoiceNumber} — {invoice.vendor.name}
                      </option>
                    ))
                  ) : (
                    <option value="">
                      {invoiceChoices.status === "loading"
                        ? "Cargando facturas..."
                        : invoiceChoices.status === "error"
                          ? "No se pudieron cargar"
                          : "No hay facturas disponibles"}
                    </option>
                  )}
                </select>
                <button
                  className="inline-flex shrink-0 items-center justify-center rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-800 focus:outline-none focus:ring-4 focus:ring-indigo-200 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={
                    !canRunReconciliation ||
                    isReconciling ||
                    !selectedInvoiceId ||
                    invoiceChoices.status !== "ready"
                  }
                  onClick={() => void executeReconciliation()}
                  type="button"
                >
                  {isReconciling ? "Procesando..." : "Ejecutar conciliación"}
                </button>
              </div>
            </div>

            {invoiceChoices.status === "loading" && (
              <p className="mt-4 text-sm text-slate-500" role="status">
                Cargando facturas disponibles...
              </p>
            )}
            {invoiceChoices.status === "error" && (
              <p className="mt-4 text-sm text-rose-700" role="alert">
                No fue posible cargar las facturas: {invoiceChoices.message}
              </p>
            )}
            {invoiceChoices.status === "ready" &&
              invoiceChoices.value.items.length === 0 && (
                <p className="mt-4 text-sm text-slate-500">
                  No hay facturas cargadas para conciliar.
                </p>
              )}
            {!canRunReconciliation && (
              <p className="mt-3 text-xs text-slate-500">
                Tu rol puede consultar los resultados, pero no ejecutar
                conciliaciones.
              </p>
            )}
            {invoiceChoices.status === "ready" &&
              invoiceChoices.value.totalItems >
                invoiceChoices.value.items.length && (
                <p className="mt-3 text-xs text-amber-700">
                  Se muestran las primeras {invoiceChoices.value.items.length}{" "}
                  de {invoiceChoices.value.totalItems} facturas. La API limita
                  esta lista a 100 registros.
                </p>
              )}
            {reconciliationFeedback && (
              <p
                className={`mt-4 rounded-xl px-3.5 py-3 text-sm ${
                  reconciliationFeedback.kind === "success"
                    ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border border-rose-200 bg-rose-50 text-rose-700"
                }`}
                role={
                  reconciliationFeedback.kind === "success" ? "status" : "alert"
                }
              >
                {reconciliationFeedback.message}
              </p>
            )}
          </section>

          <div className="mt-8 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
            <section
              aria-labelledby="discrepancies-title"
              className="scroll-mt-24 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.03]"
              id="discrepancies"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                  <h2
                    className="font-semibold text-slate-950"
                    id="discrepancies-title"
                  >
                    Discrepancias recientes
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Últimos registros devueltos por la API.
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                  {discrepancies.status === "ready"
                    ? `${formatCount(discrepancies.value.totalItems)} registros`
                    : "Actual"}
                </span>
              </div>
              {discrepancies.status === "loading" ||
              discrepancies.status === "idle" ? (
                <PanelMessage
                  message="Consultando discrepancias…"
                  title="Cargando datos"
                />
              ) : discrepancies.status === "error" ? (
                <PanelMessage
                  message={discrepancies.message}
                  title="No se pudieron cargar las discrepancias"
                  action={
                    <button
                      className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={refreshDashboard}
                      type="button"
                    >
                      Reintentar
                    </button>
                  }
                />
              ) : discrepancies.value.items.length === 0 ? (
                <PanelMessage
                  message="La API no ha devuelto discrepancias para mostrar."
                  title="Sin discrepancias registradas"
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Factura</th>
                        <th className="px-5 py-3 font-semibold">Hallazgo</th>
                        <th className="px-5 py-3 font-semibold">Severidad</th>
                        <th className="px-5 py-3 font-semibold">Estado</th>
                        <th className="px-5 py-3 font-semibold">Fecha</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {discrepancies.value.items.map((discrepancy) => {
                        const finding = labelFor(discrepancy.type) || "—";
                        const severity = labelFor(discrepancy.severity) || "—";
                        const status = labelFor(discrepancy.status) || "—";
                        const date = formatDate(discrepancy.createdAt);

                        return (
                          <tr
                            key={discrepancy.id}
                            className="hover:bg-slate-50/70"
                          >
                            <td className="whitespace-nowrap px-5 py-4 font-medium text-slate-900">
                              {discrepancy.invoiceReference?.invoiceNumber ??
                                "—"}
                            </td>
                            <td className="max-w-sm px-5 py-4">
                              <p className="font-medium text-slate-800">
                                {finding}
                              </p>
                              <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                                {discrepancy.explanation}
                              </p>
                              {discrepancy.formattedAmounts
                                .absoluteDifference && (
                                <p className="mt-1 text-xs font-medium text-slate-600">
                                  Diferencia:{" "}
                                  {
                                    discrepancy.formattedAmounts
                                      .absoluteDifference
                                  }
                                </p>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-5 py-4">
                              <StatusPill
                                label={severity}
                                value={discrepancy.severity}
                              />
                            </td>
                            <td className="whitespace-nowrap px-5 py-4">
                              <StatusPill
                                label={status}
                                value={discrepancy.status}
                              />
                            </td>
                            <td className="whitespace-nowrap px-5 py-4 text-xs text-slate-500">
                              {date}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section
              aria-labelledby="reconciliations-title"
              className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.03]"
              id="reconciliations"
            >
              <div className="border-b border-slate-100 px-5 py-4">
                <h2
                  className="font-semibold text-slate-950"
                  id="reconciliations-title"
                >
                  Conciliaciones recientes
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Resultados registrados por el motor.
                </p>
              </div>
              {reconciliations.status === "loading" ||
              reconciliations.status === "idle" ? (
                <PanelMessage
                  message="Consultando conciliaciones…"
                  title="Cargando datos"
                />
              ) : reconciliations.status === "error" ? (
                <PanelMessage
                  message={reconciliations.message}
                  title="No se pudieron cargar las conciliaciones"
                  action={
                    <button
                      className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={refreshDashboard}
                      type="button"
                    >
                      Reintentar
                    </button>
                  }
                />
              ) : reconciliations.value.items.length === 0 ? (
                <PanelMessage
                  message="Ejecuta el motor para ver aquí sus resultados."
                  title="Sin conciliaciones registradas"
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {reconciliations.value.items.map((reconciliation) => (
                    <li className="px-5 py-4" key={reconciliation.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {reconciliation.invoice.invoiceNumber}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {formatDate(
                              reconciliation.reconciledAt ??
                                reconciliation.createdAt,
                            )}
                          </p>
                        </div>
                        <StatusPill value={reconciliation.status} />
                      </div>
                      {reconciliation.summary && (
                        <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-600">
                          {reconciliation.summary}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section
              aria-labelledby="etl-runs-title"
              className="scroll-mt-24 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.03]"
              id="etl-runs"
            >
              <div className="border-b border-slate-100 px-5 py-4">
                <h2
                  className="font-semibold text-slate-950"
                  id="etl-runs-title"
                >
                  Ejecuciones ETL recientes
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Estado y conteos informados por el backend.
                </p>
              </div>
              {summary.status === "loading" || summary.status === "idle" ? (
                <PanelMessage
                  message="Consultando ejecuciones…"
                  title="Cargando datos"
                />
              ) : summary.status === "error" ? (
                <PanelMessage
                  message={summary.message}
                  title="No se pudieron cargar las ejecuciones ETL"
                  action={
                    <button
                      className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={refreshDashboard}
                      type="button"
                    >
                      Reintentar
                    </button>
                  }
                />
              ) : summary.value.latestEtlRuns.length === 0 ? (
                <PanelMessage
                  message="Cuando el receptor registre ejecuciones, aparecerán aquí."
                  title="Sin ejecuciones ETL"
                />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {summary.value.latestEtlRuns.map((run) => (
                    <li className="px-5 py-4" key={run.id}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p
                            className="truncate font-mono text-xs font-medium text-slate-700"
                            title={run.runId ?? run.id}
                          >
                            {run.runId ?? run.id}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {formatDate(run.startedAt)}
                          </p>
                        </div>
                        <StatusPill value={run.status} />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                        <span>Leídos: {formatCount(run.recordsRead)}</span>
                        <span>Escritos: {formatCount(run.recordsWritten)}</span>
                        <span>
                          Rechazados: {formatCount(run.recordsRejected)}
                        </span>
                      </div>
                      {run.stage && (
                        <p className="mt-2 text-xs text-slate-400">
                          Etapa: {labelFor(run.stage)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <footer className="py-8 text-center text-xs text-slate-400">
            Información consultada en la API al iniciar sesión y al actualizar
            el dashboard.
          </footer>
        </div>
      </div>
    </main>
  );
}

function CountSummary<T>({
  label,
  state,
}: {
  label: string;
  state: PanelState<ApiPage<T>>;
}) {
  const value =
    state.status === "ready"
      ? formatCount(state.value.totalItems)
      : state.status === "loading"
        ? "…"
        : "—";
  return (
    <div>
      <p className="text-xs text-slate-600">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-indigo-800">
        {value}
      </p>
    </div>
  );
}

function StatusPill({ value, label }: { value: string; label?: string }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${statusStyle(value)}`}
    >
      {label ?? labelFor(value)}
    </span>
  );
}

type NavigationIconName =
  "overview" | "invoice" | "reconciliation" | "discrepancy" | "etl";

function NavigationIcon({ name }: { name: NavigationIconName }) {
  const drawings: Record<NavigationIconName, ReactNode> = {
    overview: (
      <>
        <rect height="6" rx="1.2" width="6" x="3" y="3" />
        <rect height="6" rx="1.2" width="6" x="15" y="3" />
        <rect height="6" rx="1.2" width="6" x="3" y="15" />
        <rect height="6" rx="1.2" width="6" x="15" y="15" />
      </>
    ),
    invoice: (
      <>
        <path d="M6 3.75h8.5L19 8.3v11.95H6z" />
        <path d="M14 4v5h5M9 13h7M9 16.5h7" />
      </>
    ),
    reconciliation: (
      <>
        <path d="M7 7h10l-2.5-2.5M17 17H7l2.5 2.5" />
        <path d="M17 7a6 6 0 0 1 1.1 8M7 17a6 6 0 0 1-1.1-8" />
      </>
    ),
    discrepancy: (
      <>
        <path d="M12 3.5 21 20H3z" />
        <path d="M12 9v4.5M12 17h.01" />
      </>
    ),
    etl: (
      <>
        <path d="M5 5h14M5 12h14M5 19h14" />
        <circle cx="8" cy="5" r="1.4" />
        <circle cx="15" cy="12" r="1.4" />
        <circle cx="10" cy="19" r="1.4" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      className="size-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
    >
      {drawings[name]}
    </svg>
  );
}

function SidebarLink({
  href,
  icon,
  label,
  active,
  onClick,
}: {
  href: string;
  icon: NavigationIconName;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <a
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
        active
          ? "bg-white/12 font-semibold text-white ring-1 ring-white/10"
          : "font-medium text-slate-300 hover:bg-white/[0.07] hover:text-white"
      }`}
      href={href}
      onClick={onClick}
    >
      <NavigationIcon name={icon} />
      {label}
    </a>
  );
}

function MobileNavLink({
  href,
  label,
  active,
  onClick,
}: {
  href: string;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <a
      aria-current={active ? "page" : undefined}
      className={`shrink-0 rounded-xl px-3 py-2 text-xs font-semibold transition ${
        active
          ? "bg-[#142543] text-white"
          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      }`}
      href={href}
      onClick={onClick}
    >
      {label}
    </a>
  );
}
