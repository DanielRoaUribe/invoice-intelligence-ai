export type Tone = "neutral" | "info" | "success" | "warning" | "danger" | "accent";

export type LabelKind =
  | "purchaseOrderStatus"
  | "origin"
  | "receiptStatus"
  | "receiptProgress"
  | "matchStatus"
  | "reconciliationStatus"
  | "discrepancyStatus"
  | "severity"
  | "discrepancyType"
  | "invoiceStatus"
  | "taxResolution"
  | "identification"
  | "lineStatus";

interface Label {
  label: string;
  tone: Tone;
}

const LABELS: Record<LabelKind, Record<string, Label>> = {
  purchaseOrderStatus: {
    DRAFT: { label: "Borrador", tone: "neutral" },
    OPEN: { label: "Abierta", tone: "info" },
    PARTIALLY_RECEIVED: { label: "Parcialmente recibida", tone: "warning" },
    CLOSED: { label: "Cerrada", tone: "success" },
    CANCELLED: { label: "Cancelada", tone: "danger" },
  },
  origin: {
    ETL_IMPORTED: { label: "Importada (ETL)", tone: "neutral" },
    APP_CREATED: { label: "Creada en la app", tone: "accent" },
  },
  receiptStatus: {
    DRAFT: { label: "Borrador", tone: "neutral" },
    RECEIVED: { label: "Recibida", tone: "success" },
    REJECTED: { label: "Rechazada", tone: "danger" },
    REVERSED: { label: "Revertida", tone: "warning" },
  },
  receiptProgress: {
    NOT_RECEIVED: { label: "Sin recibir", tone: "neutral" },
    PARTIALLY_RECEIVED: { label: "Recepción parcial", tone: "warning" },
    FULLY_RECEIVED: { label: "Recepción completa", tone: "success" },
    OVER_RECEIVED: { label: "Recibido de más", tone: "danger" },
  },
  matchStatus: {
    MATCHED: { label: "Conciliada", tone: "success" },
    PARTIALLY_MATCHED: { label: "Parcialmente conciliada", tone: "info" },
    DISCREPANCY: { label: "Con discrepancias", tone: "danger" },
    NEEDS_REVIEW: { label: "Requiere revisión", tone: "warning" },
  },
  reconciliationStatus: {
    PENDING: { label: "Pendiente", tone: "neutral" },
    MATCHED: { label: "Conciliada", tone: "success" },
    DISCREPANCY: { label: "Con discrepancias", tone: "danger" },
    REVIEW_REQUIRED: { label: "Requiere revisión", tone: "warning" },
  },
  discrepancyStatus: {
    OPEN: { label: "Abierta", tone: "danger" },
    ACKNOWLEDGED: { label: "Reconocida", tone: "warning" },
    RESOLVED: { label: "Resuelta", tone: "success" },
    FALSE_POSITIVE: { label: "Falso positivo", tone: "neutral" },
  },
  severity: {
    LOW: { label: "Baja", tone: "neutral" },
    MEDIUM: { label: "Media", tone: "warning" },
    HIGH: { label: "Alta", tone: "danger" },
    CRITICAL: { label: "Crítica", tone: "danger" },
  },
  discrepancyType: {
    PRICE_MISMATCH: { label: "Diferencia de precio", tone: "neutral" },
    QUANTITY_MISMATCH: { label: "Diferencia de cantidad", tone: "neutral" },
    DUPLICATE_INVOICE: { label: "Factura duplicada", tone: "neutral" },
    TAX_MISMATCH: { label: "Diferencia de impuestos", tone: "neutral" },
    MISSING_PURCHASE_ORDER: { label: "Sin orden de compra", tone: "neutral" },
    MISSING_GOODS_RECEIPT: { label: "Sin recepción", tone: "neutral" },
    OTHER: { label: "Otra", tone: "neutral" },
  },
  invoiceStatus: {
    RECEIVED: { label: "Recibida", tone: "info" },
    UNDER_REVIEW: { label: "En revisión", tone: "warning" },
    APPROVED: { label: "Aprobada", tone: "success" },
    REJECTED: { label: "Rechazada", tone: "danger" },
    PAID: { label: "Pagada", tone: "success" },
  },
  taxResolution: {
    CONSISTENT: { label: "IVA consistente", tone: "success" },
    NEEDS_REVIEW: { label: "IVA por revisar", tone: "warning" },
  },
  identification: {
    EXPLICIT: { label: "Vínculo explícito", tone: "accent" },
    PRODUCT_CODE: { label: "Código de producto", tone: "info" },
    DESCRIPTION: { label: "Descripción", tone: "neutral" },
    UNIDENTIFIED: { label: "Sin identificar", tone: "warning" },
  },
  lineStatus: {
    MATCHED: { label: "Conciliada", tone: "success" },
    DISCREPANCY: { label: "Con discrepancia", tone: "danger" },
    NEEDS_REVIEW: { label: "Por revisar", tone: "warning" },
    UNIDENTIFIED: { label: "Sin identificar", tone: "warning" },
  },
};

/** Label and tone for a backend enum value; unknown values are shown verbatim. */
export function labelFor(kind: LabelKind, value: string): Label {
  return LABELS[kind][value] ?? { label: value, tone: "neutral" };
}
