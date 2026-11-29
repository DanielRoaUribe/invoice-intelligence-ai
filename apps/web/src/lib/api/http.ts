/**
 * Single HTTP entry point of the web app. It sends the bearer token, the
 * optimistic-concurrency `If-Match` header and a correlation `X-Request-Id`,
 * and turns every failure into an `ApiError` with a message for people.
 *
 * Money and quantities are never parsed here: the API sends them as decimal
 * strings and the UI keeps them as strings.
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions {
  token?: string;
  method?: HttpMethod;
  body?: unknown;
  /** Resource version from the last read; sent as `If-Match`. */
  ifMatchVersion?: number;
  signal?: AbortSignal;
}

/** The function every endpoint wrapper receives; it already carries the token. */
export type ApiClient = (
  path: string,
  options?: Omit<RequestOptions, "token">,
) => Promise<unknown>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: string[];

  constructor(
    status: number,
    code: string | null,
    message: string,
    details: string[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isVersionConflict(): boolean {
    return this.status === 409 && this.code === "VERSION_CONFLICT";
  }
}

/** Spanish messages for the stable error codes the API documents. */
const CODE_MESSAGES: Record<string, string> = {
  LOGIN_RATE_LIMITED:
    "Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.",
  VERSION_CONFLICT:
    "Otra persona modificó este registro. Recarga los datos y vuelve a intentarlo.",
  VENDOR_TAX_ID_EXISTS: "Ya existe un proveedor con ese NIT.",
  VENDOR_TAX_ID_LOCKED:
    "El NIT no puede cambiar porque el proveedor ya tiene órdenes, recepciones o facturas.",
  VENDOR_READ_ONLY_ETL:
    "Este proveedor fue importado por el ETL y es de solo lectura.",
  VENDOR_NOT_FOUND: "El proveedor seleccionado no existe.",
  PURCHASE_ORDER_NUMBER_EXISTS:
    "Este proveedor ya tiene una orden con ese número.",
  PURCHASE_ORDER_NOT_EDITABLE:
    "La orden ya no se puede editar en su estado actual.",
  PURCHASE_ORDER_READ_ONLY_ETL:
    "Las órdenes importadas por el ETL son de solo lectura. Sí admiten recepciones.",
  PURCHASE_ORDER_HAS_RECEIPTS:
    "No se puede cancelar una orden que ya tiene recepciones.",
  PURCHASE_ORDER_HAS_INVOICES:
    "No se puede cancelar una orden que ya tiene facturas asociadas.",
  PURCHASE_ORDER_INVALID_TRANSITION:
    "La orden no puede pasar a ese estado desde el actual.",
  PURCHASE_ORDER_WITHOUT_LINES: "Una orden necesita al menos una línea.",
  PURCHASE_ORDER_NOT_RECEIVABLE:
    "La orden no está en un estado que permita recibir mercancía.",
  PURCHASE_ORDER_NOT_INVOICEABLE:
    "La orden no está en un estado que permita asociar facturas.",
  CLOSE_REQUIRES_ADMIN:
    "Solo un administrador puede cerrar una orden que no está completamente recibida.",
  OVER_RECEIPT_NOT_ALLOWED:
    "La cantidad recibida supera la cantidad ordenada de la línea.",
  RECEIPT_NUMBER_EXISTS:
    "Ya existe una recepción con ese número y contenido distinto para esta orden.",
  RECEIPT_NOT_RECEIVABLE: "Esta recepción ya no está en borrador.",
  RECEIPT_NOT_REVERSIBLE: "Solo se puede revertir una recepción recibida.",
  RECEIPT_READ_ONLY_ETL:
    "Las recepciones importadas por el ETL no se pueden revertir desde la aplicación.",
  RECEIPT_USED_BY_APPROVED_INVOICE:
    "La orden tiene facturas aprobadas o pagadas que dependen de estas cantidades.",
  LINE_NOT_IN_PURCHASE_ORDER:
    "Una de las líneas no pertenece a la orden de compra.",
  VENDOR_MISMATCH: "El proveedor de la factura y el de la orden no coinciden.",
  CURRENCY_MISMATCH: "La moneda de la factura y la de la orden no coinciden.",
  INVOICE_NOT_LINKABLE:
    "La factura ya no admite cambiar su orden de compra en su estado actual.",
  INVOICE_LINE_NOT_FOUND: "Una línea indicada no pertenece a la factura.",
  INVALID_IF_MATCH: "No se pudo leer la versión del registro.",
};

function statusMessage(status: number): string {
  switch (status) {
    case 401:
      return "Tu sesión expiró o no es válida. Inicia sesión de nuevo.";
    case 403:
      return "Tu rol no permite realizar esta acción.";
    case 404:
      return "No se encontró el registro solicitado.";
    case 409:
      return "La operación entra en conflicto con el estado actual del registro.";
    case 422:
      return "Los datos no cumplen las reglas de negocio.";
    default:
      return status >= 500
        ? "El servicio no pudo completar la solicitud. Inténtalo de nuevo."
        : `La solicitud fue rechazada (HTTP ${status}).`;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Builds an ApiError from the shared backend error body. */
export function toApiError(status: number, body: unknown): ApiError {
  const code =
    isRecord(body) && typeof body.code === "string" ? body.code : null;
  const details =
    isRecord(body) && Array.isArray(body.details)
      ? body.details.filter((item): item is string => typeof item === "string")
      : [];
  const serverMessage =
    isRecord(body) && typeof body.message === "string" ? body.message : null;
  const fromCode = code ? CODE_MESSAGES[code] : undefined;
  // Validation failures carry their field messages; unknown codes keep the
  // server's own text because it is more precise than a generic one.
  const message =
    fromCode ??
    (status === 400 && details.length > 0
      ? `Datos inválidos: ${details.join(" ")}`
      : status === 401 || status === 403 || status >= 500
        ? statusMessage(status)
        : (serverMessage ?? statusMessage(status)));
  return new ApiError(status, code, message, details);
}

function newRequestId(): string | null {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : null;
}

export async function apiRequest(
  path: string,
  options: RequestOptions = {},
): Promise<unknown> {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const requestId = newRequestId();
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Accept: "application/json",
        ...(options.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(options.ifMatchVersion === undefined
          ? {}
          : { "If-Match": String(options.ifMatchVersion) }),
        ...(requestId ? { "X-Request-Id": requestId } : {}),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
      cache: "no-store",
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "No fue posible conectar con la API. Revisa tu conexión e inténtalo de nuevo.",
    );
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw toApiError(response.status, body);
  }
  return body;
}

/** Message to show for any thrown value. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Ocurrió un error inesperado.";
}

/** Query string from defined, non-empty values only. */
export function queryString(
  values: Record<string, string | number | boolean | undefined | null>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}
