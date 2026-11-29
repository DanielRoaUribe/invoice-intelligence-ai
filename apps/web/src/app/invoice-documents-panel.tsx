"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";

interface DocumentRecord {
  id: string;
  originalFileName: string;
  format: "PDF" | "XML";
  mimeType: string;
  sizeBytes: number;
  status: string;
  failureCode: string | null;
  invoiceId: string | null;
  createdAt: string;
}

interface ExtractedItem {
  productIdentifier: string | null;
  description: string | null;
  quantity: string | null;
  unitOfMeasure: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
}

interface ExtractedInvoiceData {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currencyCode: string | null;
  vendor: { taxIdentifier: string | null; name: string | null };
  buyer: { taxIdentifier: string | null; name: string | null };
  subtotal: string | null;
  taxAmount: string | null;
  totalAmount: string | null;
  items: ExtractedItem[];
  textPreview: string | null;
}

interface DocumentDetail extends DocumentRecord {
  extractedData: ExtractedInvoiceData | null;
  warnings: string[];
  invoice: { id: string; invoiceNumber: string; status: string } | null;
}

interface ReviewItem {
  productIdentifier: string;
  description: string;
  quantity: string;
  unitOfMeasure: string;
  unitPrice: string;
  lineTotal: string;
}

interface ReviewForm {
  invoiceNumber: string;
  invoiceDate: string;
  currencyCode: string;
  vendorName: string;
  vendorTaxIdentifier: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  /** Optional purchase order the confirmed invoice is associated with. */
  purchaseOrderId: string;
  items: ReviewItem[];
}

interface OrderOption {
  id: string;
  label: string;
}

/** Orders an invoice can be associated with; the API validates vendor and currency. */
function parseOrderOptions(value: unknown): OrderOption[] {
  if (!isRecord(value) || !Array.isArray(value.data)) {
    return [];
  }
  return value.data.flatMap((entry): OrderOption[] => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.orderNumber !== "string" ||
      typeof entry.currencyCode !== "string" ||
      !["OPEN", "PARTIALLY_RECEIVED", "CLOSED"].includes(String(entry.status))
    ) {
      return [];
    }
    const vendor =
      isRecord(entry.vendor) && typeof entry.vendor.name === "string"
        ? ` · ${entry.vendor.name}`
        : "";
    return [
      {
        id: entry.id,
        label: `${entry.orderNumber}${vendor} · ${entry.currencyCode.trim()}`,
      },
    ];
  });
}

interface UploadResult {
  originalFileName: string;
  status: "READY" | "NEEDS_REVIEW" | "FAILED" | "DUPLICATE" | "REJECTED";
  documentId?: string;
  existingDocumentId?: string;
  failureCode?: string | null;
  errorCode?: string;
  warnings?: string[];
}

interface PendingUpload {
  name: string;
  size: number;
  status: string;
  message?: string;
}

interface PanelPage {
  items: DocumentRecord[];
  totalItems: number;
}

class DocumentApiError extends Error {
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

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseExtractedItem(value: unknown): ExtractedItem | null {
  if (!isRecord(value)) {
    return null;
  }
  return {
    productIdentifier: nullableString(value.productIdentifier),
    description: nullableString(value.description),
    quantity: nullableString(value.quantity),
    unitOfMeasure: nullableString(value.unitOfMeasure),
    unitPrice: nullableString(value.unitPrice),
    lineTotal: nullableString(value.lineTotal),
  };
}

function parseExtractedData(value: unknown): ExtractedInvoiceData | null {
  if (
    !isRecord(value) ||
    !isRecord(value.vendor) ||
    !isRecord(value.buyer) ||
    !Array.isArray(value.items)
  ) {
    return null;
  }
  const items = value.items.map(parseExtractedItem);
  if (items.some((item) => item === null)) {
    return null;
  }
  return {
    invoiceNumber: nullableString(value.invoiceNumber),
    invoiceDate: nullableString(value.invoiceDate),
    currencyCode: nullableString(value.currencyCode),
    vendor: {
      taxIdentifier: nullableString(value.vendor.taxIdentifier),
      name: nullableString(value.vendor.name),
    },
    buyer: {
      taxIdentifier: nullableString(value.buyer.taxIdentifier),
      name: nullableString(value.buyer.name),
    },
    subtotal: nullableString(value.subtotal),
    taxAmount: nullableString(value.taxAmount),
    totalAmount: nullableString(value.totalAmount),
    items: items.filter((item): item is ExtractedItem => item !== null),
    textPreview: nullableString(value.textPreview),
  };
}

function parseDocument(value: unknown): DocumentRecord | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.originalFileName !== "string" ||
    (value.format !== "PDF" && value.format !== "XML") ||
    typeof value.mimeType !== "string" ||
    typeof value.sizeBytes !== "number" ||
    typeof value.status !== "string" ||
    !(value.failureCode === null || typeof value.failureCode === "string") ||
    !(value.invoiceId === null || typeof value.invoiceId === "string") ||
    typeof value.createdAt !== "string"
  ) {
    return null;
  }
  return {
    id: value.id,
    originalFileName: value.originalFileName,
    format: value.format,
    mimeType: value.mimeType,
    sizeBytes: value.sizeBytes,
    status: value.status,
    failureCode: value.failureCode,
    invoiceId: value.invoiceId,
    createdAt: value.createdAt,
  };
}

function parseDocumentPage(value: unknown): PanelPage {
  if (
    !isRecord(value) ||
    !Array.isArray(value.data) ||
    !isRecord(value.pagination) ||
    typeof value.pagination.totalItems !== "number"
  ) {
    throw new Error("La API devolvió una lista de documentos inválida.");
  }
  const items = value.data.map(parseDocument);
  if (items.some((item) => item === null)) {
    throw new Error("La API devolvió un documento con formato inválido.");
  }
  return {
    items: items.filter((item): item is DocumentRecord => item !== null),
    totalItems: value.pagination.totalItems,
  };
}

function parseDocumentDetail(value: unknown): DocumentDetail {
  const document = parseDocument(value);
  if (
    !document ||
    !isRecord(value) ||
    !(value.extractedData === null || isRecord(value.extractedData)) ||
    !(value.warnings === null || Array.isArray(value.warnings)) ||
    !(
      value.invoice === null ||
      (isRecord(value.invoice) &&
        typeof value.invoice.id === "string" &&
        typeof value.invoice.invoiceNumber === "string" &&
        typeof value.invoice.status === "string")
    )
  ) {
    throw new Error("La API devolvió el detalle del documento inválido.");
  }
  const extractedData =
    value.extractedData === null
      ? null
      : parseExtractedData(value.extractedData);
  if (value.extractedData !== null && extractedData === null) {
    throw new Error("La API devolvió datos de extracción inválidos.");
  }
  const warnings = Array.isArray(value.warnings)
    ? value.warnings.filter(
        (warning): warning is string => typeof warning === "string",
      )
    : [];
  return {
    ...document,
    extractedData,
    warnings,
    invoice:
      isRecord(value.invoice) &&
      typeof value.invoice.id === "string" &&
      typeof value.invoice.invoiceNumber === "string" &&
      typeof value.invoice.status === "string"
        ? {
            id: value.invoice.id,
            invoiceNumber: value.invoice.invoiceNumber,
            status: value.invoice.status,
          }
        : null,
  };
}

async function responseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function errorMessage(value: unknown, status: number): string {
  if (isRecord(value)) {
    if (typeof value.message === "string") {
      return value.message;
    }
    if (
      Array.isArray(value.message) &&
      value.message.every((entry) => typeof entry === "string")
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
  token: string,
  method = "GET",
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });
  const payload = await responseJson(response);
  if (!response.ok) {
    throw new DocumentApiError(
      response.status,
      errorMessage(payload, response.status),
    );
  }
  return payload;
}

function uploadFiles(
  files: File[],
  token: string,
  onProgress: (progress: number) => void,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file);
    }
    const request = new XMLHttpRequest();
    request.open("POST", "/api/documents/upload");
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onerror = () =>
      reject(new Error("No se pudo conectar con la API."));
    request.onabort = () => reject(new Error("La carga fue cancelada."));
    request.onload = () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(request.responseText) as unknown;
      } catch {
        payload = null;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(
          new DocumentApiError(
            request.status,
            errorMessage(payload, request.status),
          ),
        );
        return;
      }
      resolve(payload);
    };
    request.send(formData);
  });
}

function parseUploadResults(value: unknown): UploadResult[] {
  if (!isRecord(value) || !Array.isArray(value.results)) {
    throw new Error("La API devolvió un resultado de carga inválido.");
  }
  return value.results.map((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.originalFileName !== "string" ||
      typeof entry.status !== "string"
    ) {
      throw new Error("La API devolvió un resultado por archivo inválido.");
    }
    if (!isUploadStatus(entry.status)) {
      throw new Error("La API devolvió un estado de carga desconocido.");
    }
    return {
      originalFileName: entry.originalFileName,
      status: entry.status,
      ...(typeof entry.documentId === "string"
        ? { documentId: entry.documentId }
        : {}),
      ...(typeof entry.existingDocumentId === "string"
        ? { existingDocumentId: entry.existingDocumentId }
        : {}),
      ...(entry.failureCode === null || typeof entry.failureCode === "string"
        ? { failureCode: entry.failureCode }
        : {}),
      ...(typeof entry.errorCode === "string"
        ? { errorCode: entry.errorCode }
        : {}),
      ...(Array.isArray(entry.warnings)
        ? {
            warnings: entry.warnings.filter(
              (warning): warning is string => typeof warning === "string",
            ),
          }
        : {}),
    };
  });
}

function isUploadStatus(value: string): value is UploadResult["status"] {
  return (
    value === "READY" ||
    value === "NEEDS_REVIEW" ||
    value === "FAILED" ||
    value === "DUPLICATE" ||
    value === "REJECTED"
  );
}

function formFromDetail(document: DocumentDetail): ReviewForm {
  const data = document.extractedData;
  return {
    invoiceNumber: data?.invoiceNumber ?? "",
    invoiceDate: data?.invoiceDate ?? "",
    currencyCode: data?.currencyCode ?? "COP",
    vendorName: data?.vendor.name ?? "",
    vendorTaxIdentifier: data?.vendor.taxIdentifier ?? "",
    subtotal: data?.subtotal ?? "",
    taxAmount: data?.taxAmount ?? "",
    totalAmount: data?.totalAmount ?? "",
    purchaseOrderId: "",
    items:
      data?.items.map((item) => ({
        productIdentifier: item.productIdentifier ?? "",
        description: item.description ?? "",
        quantity: item.quantity ?? "",
        unitOfMeasure: item.unitOfMeasure ?? "EA",
        unitPrice: item.unitPrice ?? "",
        lineTotal: item.lineTotal ?? "",
      })) ?? [],
  };
}

function formatBytes(bytes: number): string {
  return (
    new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(
      bytes / 1_000_000,
    ) + " MB"
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("es-CO", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date)
    : "—";
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    CONFIRMED: "Confirmada",
    DUPLICATE: "Duplicado",
    FAILED: "Fallido",
    NEEDS_REVIEW: "Requiere revisión",
    PROCESSING: "Procesando",
    READY: "Lista para revisar",
    REJECTED: "Rechazado",
    UPLOADED: "Recibido",
  };
  return labels[status] ?? status.replaceAll("_", " ");
}

function statusClasses(status: string): string {
  if (status === "READY" || status === "CONFIRMED") {
    return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  }
  if (status === "FAILED" || status === "REJECTED") {
    return "bg-rose-50 text-rose-700 ring-rose-200";
  }
  if (status === "NEEDS_REVIEW" || status === "DUPLICATE") {
    return "bg-amber-50 text-amber-800 ring-amber-200";
  }
  return "bg-slate-100 text-slate-700 ring-slate-200";
}

function warningLabel(code: string): string {
  const labels: Record<string, string> = {
    BUYER_TAX_ID_MISSING: "No se identificó el NIT del comprador.",
    CURRENCY_MISSING_OR_INVALID: "No se identificó una moneda válida.",
    INVOICE_DATE_MISSING_OR_INVALID:
      "La fecha de emisión falta o no es válida.",
    INVOICE_ITEM_FIELDS_MISSING: "Hay líneas con campos pendientes.",
    INVOICE_NUMBER_MISSING: "No se identificó el número de factura.",
    ITEMS_NOT_DETECTED: "No se detectaron líneas de factura.",
    PDF_NO_EXTRACTABLE_TEXT:
      "El PDF no contiene texto extraíble; no se aplicó OCR.",
    SUBTOTAL_MISSING_OR_INVALID: "Falta el subtotal o su formato no es válido.",
    TAX_AMOUNT_MISSING_OR_INVALID:
      "Faltan los impuestos o su formato no es válido.",
    TOTAL_AMOUNT_MISSING_OR_INVALID:
      "Falta el total o su formato no es válido.",
    VENDOR_NAME_MISSING: "No se identificó la razón social del proveedor.",
    VENDOR_TAX_ID_MISSING: "No se identificó el NIT del proveedor.",
  };
  return labels[code] ?? code.replaceAll("_", " ");
}

function isPositiveDecimal(value: string): boolean {
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);
}

export default function InvoiceDocumentsPanel({
  accessToken,
  canManage,
  onInvoiceConfirmed,
}: {
  accessToken: string;
  canManage: boolean;
  onInvoiceConfirmed: () => void;
}) {
  const [documents, setDocuments] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; page: PanelPage }
  >({ status: "loading" });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedDocument, setSelectedDocument] =
    useState<DocumentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewForm | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [orderOptions, setOrderOptions] = useState<OrderOption[]>([]);
  const [orderSearch, setOrderSearch] = useState("");

  useEffect(() => {
    let active = true;
    const prefix = orderSearch.trim();
    void requestJson(
      `/api/purchase-orders?page=1&pageSize=100${
        prefix ? `&orderNumber=${encodeURIComponent(prefix)}` : ""
      }`,
      accessToken,
    )
      .then((page) => {
        if (active) {
          setOrderOptions(parseOrderOptions(page));
        }
      })
      .catch(() => {
        // The order picker is optional: confirming without an order keeps working.
        if (active) {
          setOrderOptions([]);
        }
      });
    return () => {
      active = false;
    };
  }, [accessToken, refreshVersion, orderSearch]);

  useEffect(() => {
    let active = true;
    void requestJson("/api/documents?page=1&pageSize=100", accessToken)
      .then(parseDocumentPage)
      .then((page) => {
        if (active) {
          setDocuments({ status: "ready", page });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setDocuments({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "No se pudieron cargar los documentos.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [accessToken, refreshVersion]);

  const visibleDocuments = useMemo(() => {
    if (documents.status !== "ready") {
      return [];
    }
    const normalizedSearch = search.trim().toLocaleLowerCase("es-CO");
    return documents.page.items.filter((document) => {
      const matchesStatus =
        statusFilter === "ALL" || document.status === statusFilter;
      const matchesSearch =
        normalizedSearch.length === 0 ||
        document.originalFileName
          .toLocaleLowerCase("es-CO")
          .includes(normalizedSearch);
      return matchesStatus && matchesSearch;
    });
  }, [documents, search, statusFilter]);

  function addFiles(fileList: FileList | File[]) {
    setUploadError(null);
    const candidates = Array.from(fileList);
    if (candidates.length > 10) {
      setUploadError("Selecciona como máximo 10 archivos por carga.");
      return;
    }
    const invalidFile = candidates.find((file) => {
      const extension = file.name.split(".").pop()?.toLowerCase();
      return (
        file.size <= 0 ||
        file.size > 10_000_000 ||
        (extension !== "pdf" && extension !== "xml")
      );
    });
    if (invalidFile) {
      setUploadError(
        `${invalidFile.name}: usa un PDF o XML no vacío de máximo 10 MB.`,
      );
      return;
    }
    setSelectedFiles(candidates);
    setPendingUploads(
      candidates.map((file) => ({
        name: file.name,
        size: file.size,
        status: "LISTO",
      })),
    );
  }

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      addFiles(event.target.files);
    }
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    addFiles(event.dataTransfer.files);
  }

  async function submitUploads() {
    if (!canManage || isUploading || selectedFiles.length === 0) {
      return;
    }
    setIsUploading(true);
    setUploadError(null);
    setUploadProgress(0);
    setPendingUploads((current) =>
      current.map((upload) => ({ ...upload, status: "CARGANDO" })),
    );
    try {
      const result = await uploadFiles(
        selectedFiles,
        accessToken,
        setUploadProgress,
      );
      const results = parseUploadResults(result);
      setPendingUploads((current) =>
        current.map((upload, index) => {
          const outcome = results[index];
          if (!outcome) {
            return {
              ...upload,
              status: "ERROR",
              message: "La API no informó el resultado de este archivo.",
            };
          }
          const message =
            outcome.status === "REJECTED"
              ? warningLabel(outcome.errorCode ?? "UPLOAD_REJECTED")
              : outcome.status === "FAILED"
                ? warningLabel(outcome.failureCode ?? "EXTRACTION_FAILED")
                : outcome.status === "DUPLICATE"
                  ? "Ya existe un documento con el mismo contenido."
                  : outcome.warnings?.map(warningLabel).join(" ") || undefined;
          return {
            ...upload,
            name: outcome.originalFileName,
            status: statusLabel(outcome.status),
            message,
          };
        }),
      );
      setSelectedFiles([]);
      setDocuments({ status: "loading" });
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "La carga no pudo completarse.";
      setUploadError(message);
      setPendingUploads((current) =>
        current.map((upload) => ({
          ...upload,
          status: "ERROR",
          message,
        })),
      );
    } finally {
      setIsUploading(false);
    }
  }

  async function openDocument(documentId: string) {
    setSelectedDocument(null);
    setReview(null);
    setDetailLoading(true);
    setDetailError(null);
    setReviewMessage(null);
    setReviewError(null);
    try {
      const detail = parseDocumentDetail(
        await requestJson(
          `/api/documents/${encodeURIComponent(documentId)}`,
          accessToken,
        ),
      );
      setSelectedDocument(detail);
      setReview(formFromDetail(detail));
    } catch (error) {
      setDetailError(
        error instanceof Error
          ? error.message
          : "No se pudo abrir el documento.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  function updateReview<K extends keyof ReviewForm>(
    key: K,
    value: ReviewForm[K],
  ) {
    setReview((current) => (current ? { ...current, [key]: value } : current));
  }

  function updateReviewItem(
    index: number,
    key: keyof ReviewItem,
    value: string,
  ) {
    setReview((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        items: current.items.map((item, itemIndex) =>
          itemIndex === index ? { ...item, [key]: value } : item,
        ),
      };
    });
  }

  function addReviewItem() {
    setReview((current) =>
      current
        ? {
            ...current,
            items: [
              ...current.items,
              {
                productIdentifier: "",
                description: "",
                quantity: "",
                unitOfMeasure: "EA",
                unitPrice: "",
                lineTotal: "",
              },
            ],
          }
        : current,
    );
  }

  function removeReviewItem(index: number) {
    setReview((current) =>
      current
        ? {
            ...current,
            items: current.items.filter(
              (_item, itemIndex) => itemIndex !== index,
            ),
          }
        : current,
    );
  }

  async function confirmInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDocument || !review || !canManage || confirming) {
      return;
    }
    if (
      review.items.length === 0 ||
      review.items.some(
        (item) =>
          !item.description.trim() ||
          !isPositiveDecimal(item.quantity.trim()) ||
          !/^\d{1,15}(?:\.\d{1,4})?$/.test(item.unitPrice.trim()) ||
          !/^\d{1,15}(?:\.\d{1,4})?$/.test(item.lineTotal.trim()),
      )
    ) {
      setReviewError(
        "Completa al menos una línea y verifica cantidades positivas y valores decimales válidos.",
      );
      return;
    }

    setConfirming(true);
    setReviewError(null);
    setReviewMessage(null);
    try {
      const result = await requestJson(
        `/api/documents/${encodeURIComponent(selectedDocument.id)}/confirm`,
        accessToken,
        "POST",
        {
          invoiceNumber: review.invoiceNumber,
          invoiceDate: review.invoiceDate,
          currencyCode: review.currencyCode,
          vendorName: review.vendorName,
          vendorTaxIdentifier: review.vendorTaxIdentifier,
          subtotal: review.subtotal,
          taxAmount: review.taxAmount,
          totalAmount: review.totalAmount,
          ...(review.purchaseOrderId
            ? { purchaseOrderId: review.purchaseOrderId }
            : {}),
          items: review.items.map((item) => ({
            productIdentifier: item.productIdentifier || null,
            description: item.description,
            quantity: item.quantity,
            unitOfMeasure: item.unitOfMeasure || undefined,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
          })),
        },
      );
      if (
        !isRecord(result) ||
        result.status !== "CONFIRMED" ||
        !isRecord(result.invoice) ||
        typeof result.invoice.id !== "string" ||
        typeof result.invoice.invoiceNumber !== "string"
      ) {
        throw new Error("La API no confirmó la persistencia de la factura.");
      }
      const confirmedInvoiceId = result.invoice.id;
      const confirmedInvoiceNumber = result.invoice.invoiceNumber;
      setReviewMessage(
        `Factura ${confirmedInvoiceNumber} guardada correctamente. Ya está disponible para conciliación.`,
      );
      setDocuments({ status: "loading" });
      setRefreshVersion((version) => version + 1);
      onInvoiceConfirmed();
      setSelectedDocument((current) =>
        current
          ? {
              ...current,
              status: "CONFIRMED",
              invoiceId: confirmedInvoiceId,
              invoice: {
                id: confirmedInvoiceId,
                invoiceNumber: confirmedInvoiceNumber,
                status: "RECEIVED",
              },
            }
          : current,
      );
    } catch (error) {
      setReviewError(
        error instanceof Error
          ? error.message
          : "No se pudo confirmar la factura.",
      );
    } finally {
      setConfirming(false);
    }
  }

  async function reprocessDocument() {
    if (!selectedDocument || !canManage || reprocessing) {
      return;
    }
    setReprocessing(true);
    setReviewError(null);
    setReviewMessage(null);
    try {
      await requestJson(
        `/api/documents/${encodeURIComponent(selectedDocument.id)}/reprocess`,
        accessToken,
        "POST",
      );
      setDocuments({ status: "loading" });
      setRefreshVersion((version) => version + 1);
      await openDocument(selectedDocument.id);
      setReviewMessage("La extracción se ejecutó nuevamente.");
    } catch (error) {
      setReviewError(
        error instanceof Error
          ? error.message
          : "No se pudo reprocesar el documento.",
      );
    } finally {
      setReprocessing(false);
    }
  }

  async function downloadOriginal() {
    if (!selectedDocument || downloading) {
      return;
    }
    setDownloading(true);
    setReviewError(null);
    try {
      const response = await fetch(
        `/api/documents/${encodeURIComponent(selectedDocument.id)}/file`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        },
      );
      if (!response.ok) {
        throw new DocumentApiError(
          response.status,
          errorMessage(await responseJson(response), response.status),
        );
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = selectedDocument.originalFileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setReviewError(
        error instanceof Error
          ? error.message
          : "No se pudo descargar el documento original.",
      );
    } finally {
      setDownloading(false);
    }
  }

  const reviewIsEditable =
    canManage &&
    selectedDocument !== null &&
    (selectedDocument.status === "READY" ||
      selectedDocument.status === "NEEDS_REVIEW");

  return (
    <>
      <section
        aria-labelledby="invoice-documents-title"
        className="scroll-mt-24 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-900/[0.03]"
        id="invoices"
      >
        <div className="border-b border-slate-100 px-5 py-5 sm:px-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-800">
                Recepción documental
              </p>
              <h2
                className="mt-1 text-xl font-semibold tracking-tight text-slate-950"
                id="invoice-documents-title"
              >
                Facturas
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                Carga PDF o UBL XML, verifica la extracción y confirma los datos
                antes de crear la factura.
              </p>
            </div>
            {documents.status === "ready" && (
              <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-600">
                {documents.page.totalItems.toLocaleString("es-CO")} documentos
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-6 p-5 sm:p-7 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          <div>
            <div
              className={`rounded-2xl border-2 border-dashed px-5 py-8 text-center transition ${
                isDragging
                  ? "border-sky-500 bg-sky-50"
                  : "border-slate-300 bg-slate-50/70 hover:border-slate-400"
              }`}
              onDragEnter={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(event) => {
                event.preventDefault();
                setIsDragging(false);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
            >
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-white text-sky-800 shadow-sm ring-1 ring-slate-200">
                <svg
                  aria-hidden="true"
                  className="size-6"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <path
                    d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15.5v3A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-3"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.7"
                  />
                </svg>
              </div>
              <p className="mt-4 text-sm font-semibold text-slate-900">
                Arrastra tus facturas aquí
              </p>
              <p className="mt-1 text-xs text-slate-500">
                o selecciónalas desde tu equipo
              </p>
              <button
                className="mt-4 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-sky-300 hover:text-sky-900 focus:outline-none focus:ring-4 focus:ring-sky-100 disabled:opacity-50"
                disabled={!canManage || isUploading}
                onClick={() => inputRef.current?.click()}
                type="button"
              >
                Seleccionar archivos
              </button>
              <input
                accept=".pdf,.xml,application/pdf,application/xml,text/xml"
                className="sr-only"
                disabled={!canManage || isUploading}
                multiple
                onChange={handleFileSelection}
                ref={inputRef}
                type="file"
              />
              <p className="mt-4 text-[11px] text-slate-500">
                PDF y XML · máximo 10 MB por archivo · hasta 10 por carga
              </p>
              {!canManage && (
                <p className="mt-2 text-xs text-slate-500">
                  Tu rol permite consultar documentos, pero no cargarlos.
                </p>
              )}
            </div>

            {pendingUploads.length > 0 && (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-white">
                <ul className="divide-y divide-slate-100">
                  {pendingUploads.map((upload, index) => (
                    <li
                      className="flex items-start justify-between gap-3 px-4 py-3"
                      key={`${upload.name}-${index}`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800">
                          {upload.name}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatBytes(upload.size)}
                          {upload.message ? ` · ${upload.message}` : ""}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                        {upload.status}
                      </span>
                    </li>
                  ))}
                </ul>
                {isUploading && (
                  <div className="border-t border-slate-100 px-4 py-3">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>Enviando y procesando documentos</span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-sky-700 transition-[width]"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {uploadError && (
              <p
                className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
                role="alert"
              >
                {uploadError}
              </p>
            )}
            {canManage && selectedFiles.length > 0 && !isUploading && (
              <button
                className="mt-4 w-full rounded-xl bg-[#142543] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#203a62] focus:outline-none focus:ring-4 focus:ring-sky-100"
                onClick={() => void submitUploads()}
                type="button"
              >
                Cargar {selectedFiles.length}{" "}
                {selectedFiles.length === 1 ? "documento" : "documentos"}
              </button>
            )}
          </div>

          <div>
            <div className="mb-3 flex flex-wrap gap-2">
              <label className="sr-only" htmlFor="document-search">
                Buscar documentos
              </label>
              <input
                className="min-w-[180px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:bg-white focus:ring-4 focus:ring-sky-50"
                id="document-search"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar por nombre"
                type="search"
                value={search}
              />
              <label className="sr-only" htmlFor="document-status-filter">
                Filtrar por estado
              </label>
              <select
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-50"
                id="document-status-filter"
                onChange={(event) => setStatusFilter(event.target.value)}
                value={statusFilter}
              >
                <option value="ALL">Todos los estados</option>
                <option value="NEEDS_REVIEW">Requiere revisión</option>
                <option value="READY">Lista para revisar</option>
                <option value="CONFIRMED">Confirmada</option>
                <option value="FAILED">Fallida</option>
                <option value="PROCESSING">Procesando</option>
              </select>
            </div>

            {documents.status === "loading" ? (
              <div
                className="flex min-h-56 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-sm text-slate-500"
                role="status"
              >
                Cargando documentos…
              </div>
            ) : documents.status === "error" ? (
              <div
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-5 text-sm text-rose-800"
                role="alert"
              >
                <p>No se pudo cargar el historial: {documents.message}</p>
                <button
                  className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-semibold"
                  onClick={() => setRefreshVersion((version) => version + 1)}
                  type="button"
                >
                  Reintentar
                </button>
              </div>
            ) : visibleDocuments.length === 0 ? (
              <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  {documents.page.totalItems === 0
                    ? "Aún no hay documentos"
                    : "No hay resultados para este filtro"}
                </p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
                  {documents.page.totalItems === 0
                    ? "Los documentos recibidos aparecerán aquí para su revisión."
                    : "Prueba con otro nombre o estado."}
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-slate-200">
                <ul className="divide-y divide-slate-100">
                  {visibleDocuments.map((document) => (
                    <li
                      className="flex items-center gap-3 px-3.5 py-3 sm:px-4"
                      key={document.id}
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[10px] font-bold tracking-wide text-slate-600">
                        {document.format}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {document.originalFileName}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatDate(document.createdAt)} ·{" "}
                          {formatBytes(document.sizeBytes)}
                        </p>
                      </div>
                      <span
                        className={`hidden shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset sm:inline-flex ${statusClasses(document.status)}`}
                      >
                        {statusLabel(document.status)}
                      </span>
                      <button
                        aria-label={`Abrir ${document.originalFileName}`}
                        className="shrink-0 rounded-lg px-2.5 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-50 focus:outline-none focus:ring-4 focus:ring-sky-100"
                        onClick={() => void openDocument(document.id)}
                        type="button"
                      >
                        Revisar
                      </button>
                    </li>
                  ))}
                </ul>
                {documents.page.totalItems > documents.page.items.length && (
                  <p className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
                    Se muestran los 100 documentos más recientes.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {detailLoading && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 p-4">
          <p
            className="rounded-2xl bg-white px-6 py-4 text-sm font-medium text-slate-700 shadow-xl"
            role="status"
          >
            Cargando detalle del documento…
          </p>
        </div>
      )}
      {detailError && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md rounded-xl border border-rose-200 bg-white p-4 text-sm text-rose-800 shadow-xl">
          <p role="alert">{detailError}</p>
          <button
            className="mt-2 text-xs font-semibold underline"
            onClick={() => setDetailError(null)}
            type="button"
          >
            Cerrar
          </button>
        </div>
      )}
      {selectedDocument && review && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55"
          onClick={(event) => {
            if (event.target === event.currentTarget && !confirming) {
              setSelectedDocument(null);
            }
          }}
        >
          <section
            aria-labelledby="document-review-title"
            aria-modal="true"
            className="absolute inset-y-0 right-0 flex w-full max-w-5xl flex-col overflow-hidden bg-[#f5f7fa] shadow-2xl"
            role="dialog"
          >
            <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 sm:px-7">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.15em] text-sky-800">
                  Revisión de factura
                </p>
                <h2
                  className="mt-1 truncate text-lg font-semibold text-slate-950"
                  id="document-review-title"
                >
                  {selectedDocument.originalFileName}
                </h2>
              </div>
              <button
                aria-label="Cerrar revisión"
                className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                onClick={() => setSelectedDocument(null)}
                type="button"
              >
                <svg
                  aria-hidden="true"
                  className="size-5"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <path
                    d="m6 6 12 12M18 6 6 18"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="1.8"
                  />
                </svg>
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4 sm:p-7">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${statusClasses(selectedDocument.status)}`}
                  >
                    {statusLabel(selectedDocument.status)}
                  </span>
                  <span className="text-xs text-slate-500">
                    {selectedDocument.format} ·{" "}
                    {formatBytes(selectedDocument.sizeBytes)}
                  </span>
                  {selectedDocument.invoice && (
                    <span className="text-xs font-medium text-emerald-700">
                      Guardada como factura{" "}
                      {selectedDocument.invoice.invoiceNumber}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  {canManage && selectedDocument.status !== "CONFIRMED" && (
                    <button
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      disabled={reprocessing || confirming}
                      onClick={() => void reprocessDocument()}
                      type="button"
                    >
                      {reprocessing ? "Procesando…" : "Reprocesar"}
                    </button>
                  )}
                  <button
                    className="rounded-lg bg-[#142543] px-3 py-2 text-xs font-semibold text-white hover:bg-[#203a62] disabled:opacity-50"
                    disabled={downloading}
                    onClick={() => void downloadOriginal()}
                    type="button"
                  >
                    {downloading ? "Preparando…" : "Descargar original"}
                  </button>
                </div>
              </div>

              {selectedDocument.warnings.length > 0 && (
                <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4">
                  <h3 className="text-sm font-semibold text-amber-950">
                    Revisa los campos pendientes
                  </h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-5 text-amber-900">
                    {selectedDocument.warnings.map((warning) => (
                      <li key={warning}>{warningLabel(warning)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {selectedDocument.failureCode && (
                <p className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  No se pudo extraer el documento (
                  {warningLabel(selectedDocument.failureCode)}). Puedes
                  completar los campos manualmente o volver a procesarlo.
                </p>
              )}
              {reviewMessage && (
                <p
                  className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
                  role="status"
                >
                  {reviewMessage}
                  {selectedDocument.invoiceId && (
                    <>
                      {" "}
                      <Link
                        className="font-semibold underline"
                        href={`/invoices/${selectedDocument.invoiceId}`}
                      >
                        Abrir la factura
                      </Link>
                    </>
                  )}
                </p>
              )}
              {reviewError && (
                <p
                  className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
                  role="alert"
                >
                  {reviewError}
                </p>
              )}

              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.8fr)]">
                <form
                  className="space-y-5"
                  onSubmit={(event) => void confirmInvoice(event)}
                >
                  <fieldset
                    className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
                    disabled={!reviewIsEditable || confirming}
                  >
                    <legend className="px-1 text-sm font-semibold text-slate-900">
                      Datos de la factura
                    </legend>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <ReviewField
                        label="Número de factura"
                        onChange={(value) =>
                          updateReview("invoiceNumber", value)
                        }
                        required
                        value={review.invoiceNumber}
                      />
                      <ReviewField
                        label="Fecha de emisión"
                        onChange={(value) => updateReview("invoiceDate", value)}
                        required
                        type="date"
                        value={review.invoiceDate}
                      />
                      <ReviewField
                        label="Moneda"
                        onChange={(value) =>
                          updateReview("currencyCode", value.toUpperCase())
                        }
                        required
                        value={review.currencyCode}
                      />
                      <ReviewField
                        label="NIT del proveedor"
                        onChange={(value) =>
                          updateReview("vendorTaxIdentifier", value)
                        }
                        required
                        value={review.vendorTaxIdentifier}
                      />
                      <ReviewField
                        className="sm:col-span-2"
                        label="Razón social del proveedor"
                        onChange={(value) => updateReview("vendorName", value)}
                        required
                        value={review.vendorName}
                      />
                      <PurchaseOrderPicker
                        className="sm:col-span-2"
                        onChange={(value) =>
                          updateReview("purchaseOrderId", value)
                        }
                        onSearch={setOrderSearch}
                        options={orderOptions}
                        search={orderSearch}
                        value={review.purchaseOrderId}
                      />
                      <ReviewField
                        label="Subtotal"
                        onChange={(value) => updateReview("subtotal", value)}
                        required
                        inputMode="decimal"
                        value={review.subtotal}
                      />
                      <ReviewField
                        label="Impuestos"
                        onChange={(value) => updateReview("taxAmount", value)}
                        required
                        inputMode="decimal"
                        value={review.taxAmount}
                      />
                      <ReviewField
                        label="Total a pagar"
                        onChange={(value) => updateReview("totalAmount", value)}
                        required
                        inputMode="decimal"
                        value={review.totalAmount}
                      />
                    </div>
                    {selectedDocument.extractedData?.buyer.taxIdentifier && (
                      <p className="mt-4 text-xs text-slate-500">
                        NIT del comprador detectado:{" "}
                        {selectedDocument.extractedData.buyer.taxIdentifier}
                      </p>
                    )}
                  </fieldset>

                  <fieldset
                    className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
                    disabled={!reviewIsEditable || confirming}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <legend className="text-sm font-semibold text-slate-900">
                        Líneas de factura
                      </legend>
                      {reviewIsEditable && (
                        <button
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          onClick={addReviewItem}
                          type="button"
                        >
                          Añadir línea
                        </button>
                      )}
                    </div>
                    {review.items.length === 0 ? (
                      <p className="mt-4 rounded-xl bg-amber-50 px-3 py-3 text-xs leading-5 text-amber-900">
                        No se detectaron líneas. Añade al menos una línea
                        revisada antes de confirmar.
                      </p>
                    ) : (
                      <div className="mt-4 space-y-4">
                        {review.items.map((item, index) => (
                          <div
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                            key={index}
                          >
                            <div className="mb-3 flex items-center justify-between">
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Línea {index + 1}
                              </p>
                              {reviewIsEditable && (
                                <button
                                  aria-label={`Eliminar línea ${index + 1}`}
                                  className="text-xs font-medium text-rose-700 hover:underline"
                                  onClick={() => removeReviewItem(index)}
                                  type="button"
                                >
                                  Quitar
                                </button>
                              )}
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <ReviewField
                                label="Identificador de producto"
                                onChange={(value) =>
                                  updateReviewItem(
                                    index,
                                    "productIdentifier",
                                    value,
                                  )
                                }
                                value={item.productIdentifier}
                              />
                              <ReviewField
                                label="Descripción"
                                onChange={(value) =>
                                  updateReviewItem(index, "description", value)
                                }
                                required
                                value={item.description}
                              />
                              <ReviewField
                                label="Cantidad"
                                onChange={(value) =>
                                  updateReviewItem(index, "quantity", value)
                                }
                                required
                                inputMode="decimal"
                                value={item.quantity}
                              />
                              <ReviewField
                                label="Unidad"
                                onChange={(value) =>
                                  updateReviewItem(
                                    index,
                                    "unitOfMeasure",
                                    value,
                                  )
                                }
                                value={item.unitOfMeasure}
                              />
                              <ReviewField
                                label="Precio unitario"
                                onChange={(value) =>
                                  updateReviewItem(index, "unitPrice", value)
                                }
                                required
                                inputMode="decimal"
                                value={item.unitPrice}
                              />
                              <ReviewField
                                label="Valor de línea"
                                onChange={(value) =>
                                  updateReviewItem(index, "lineTotal", value)
                                }
                                required
                                inputMode="decimal"
                                value={item.lineTotal}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </fieldset>

                  {canManage && selectedDocument.status !== "CONFIRMED" && (
                    <div className="sticky bottom-0 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:p-4">
                      <p className="mb-3 text-xs leading-5 text-slate-500">
                        La factura solo se crea después de que la API confirme
                        el guardado. La conciliación se ejecuta por separado.
                      </p>
                      <button
                        className="w-full rounded-xl bg-[#142543] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#203a62] focus:outline-none focus:ring-4 focus:ring-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={confirming || !reviewIsEditable}
                        type="submit"
                      >
                        {confirming
                          ? "Guardando factura…"
                          : "Confirmar y guardar factura"}
                      </button>
                    </div>
                  )}
                </form>

                <aside className="space-y-4">
                  <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Texto extraído
                      </h3>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        Vista de texto sin contenido activo. El original se
                        entrega como descarga protegida.
                      </p>
                    </div>
                    {selectedDocument.extractedData?.textPreview ? (
                      <pre className="mt-4 max-h-[440px] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3 text-[11px] leading-5 text-slate-700">
                        {selectedDocument.extractedData.textPreview}
                      </pre>
                    ) : (
                      <p className="mt-4 rounded-xl bg-slate-50 px-3 py-4 text-xs leading-5 text-slate-500">
                        El documento no contiene texto de vista previa
                        disponible. Puedes descargar el original y completar los
                        datos manualmente.
                      </p>
                    )}
                  </section>
                  <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Revisión segura
                    </h3>
                    <p className="mt-2 text-xs leading-5 text-slate-600">
                      El PDF no se incrusta en la página y el XML nunca se
                      representa como HTML. El archivo original se sirve como
                      adjunto con autenticación y protección contra contenido
                      activo.
                    </p>
                  </section>
                </aside>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function PurchaseOrderPicker({
  value,
  onChange,
  options,
  search,
  onSearch,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: OrderOption[];
  search: string;
  onSearch: (value: string) => void;
  className?: string;
}) {
  const id = useId();
  const searchId = useId();
  return (
    <div className={className}>
      <label className="block" htmlFor={searchId}>
        <span className="mb-1.5 block text-xs font-medium text-slate-600">
          Buscar orden de compra por número
        </span>
        <input
          className="mb-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-4 focus:ring-sky-50"
          id={searchId}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Ej. OC-2026"
          value={search}
        />
      </label>
      <label className="block" htmlFor={id}>
        <span className="mb-1.5 block text-xs font-medium text-slate-600">
          Orden de compra (opcional)
        </span>
        <select
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-4 focus:ring-sky-50"
          id={id}
          onChange={(event) => onChange(event.target.value)}
          value={value}
        >
          <option value="">Sin orden (asociarla después)</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-[11px] text-slate-500">
          El proveedor y la moneda de la factura deben coincidir con los de la
          orden; el servidor lo valida al confirmar.
        </span>
      </label>
    </div>
  );
}

function ReviewField({
  label,
  value,
  onChange,
  required = false,
  type = "text",
  inputMode,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: "text" | "date";
  inputMode?: "decimal";
  className?: string;
}) {
  const id = useId();
  return (
    <label className={`block ${className}`} htmlFor={id}>
      <span className="mb-1.5 block text-xs font-medium text-slate-600">
        {label}
      </span>
      <input
        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-500 focus:ring-4 focus:ring-sky-50 disabled:bg-slate-100 disabled:text-slate-500"
        id={id}
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        type={type}
        value={value}
      />
    </label>
  );
}
