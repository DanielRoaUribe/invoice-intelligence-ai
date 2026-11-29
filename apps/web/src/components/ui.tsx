"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { type LabelKind, type Tone, labelFor } from "../lib/labels";
import type { ResourceState } from "../lib/use-resource";

// ------------------------------------------------------------------ styles

export const inputClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

export function buttonClass(variant: ButtonVariant = "primary"): string {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:opacity-60";
  switch (variant) {
    case "primary":
      return `${base} bg-indigo-700 text-white hover:bg-indigo-800 focus:ring-indigo-200`;
    case "danger":
      return `${base} bg-rose-700 text-white hover:bg-rose-800 focus:ring-rose-200`;
    case "ghost":
      return `${base} text-slate-600 hover:bg-slate-100 focus:ring-slate-200`;
    default:
      return `${base} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:ring-sky-100`;
  }
}

const TONES: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700 ring-slate-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  warning: "bg-amber-50 text-amber-900 ring-amber-200",
  danger: "bg-rose-50 text-rose-800 ring-rose-200",
  accent: "bg-indigo-50 text-indigo-800 ring-indigo-200",
};

// -------------------------------------------------------------- primitives

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/** Badge for a backend enum value. The text carries the meaning, not only the colour. */
export function StatusBadge({ kind, value }: { kind: LabelKind; value: string }) {
  const { label, tone } = labelFor(kind, value);
  return <Badge tone={tone}>{label}</Badge>;
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        {eyebrow && <p className="text-sm font-semibold text-indigo-700">{eyebrow}</p>}
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className = "",
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={`rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-900/[0.03] sm:p-6 ${className}`}
    >
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && (
              <h2 className="text-base font-semibold text-slate-900" id={headingId}>
                {title}
              </h2>
            )}
            {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Alert({
  tone = "danger",
  children,
  action,
}: {
  tone?: "danger" | "success" | "warning" | "info";
  children: ReactNode;
  action?: ReactNode;
}) {
  const styles = {
    danger: "border-rose-200 bg-rose-50 text-rose-800",
    success: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    info: "border-sky-200 bg-sky-50 text-sky-800",
  }[tone];
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${styles}`}
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
    >
      <div>{children}</div>
      {action}
    </div>
  );
}

export function LoadingBlock({ label = "Cargando…" }: { label?: string }) {
  return (
    <div
      aria-busy="true"
      className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-6"
      role="status"
    >
      <span className="sr-only">{label}</span>
      <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
      <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
      <div className="h-4 w-5/6 animate-pulse rounded bg-slate-100" />
      <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Renders loading, error (with retry) or the content of a loaded resource. */
export function ResourceView<T>({
  state,
  onRetry,
  children,
}: {
  state: ResourceState<T>;
  onRetry?: () => void;
  children: (value: T) => ReactNode;
}) {
  if (state.status === "loading") {
    return <LoadingBlock />;
  }
  if (state.status === "error") {
    return (
      <Alert
        action={
          onRetry && (
            <button className={buttonClass("secondary")} onClick={onRetry} type="button">
              Reintentar
            </button>
          )
        }
      >
        {state.message}
      </Alert>
    );
  }
  return <>{children(state.value)}</>;
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  onPage,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onPage: (page: number) => void;
}) {
  if (totalItems === 0) {
    return null;
  }
  return (
    <nav
      aria-label="Paginación"
      className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600"
    >
      <p>
        Página {page} de {Math.max(totalPages, 1)} · {totalItems} registros
      </p>
      <div className="flex gap-2">
        <button
          className={buttonClass("secondary")}
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          type="button"
        >
          Anterior
        </button>
        <button
          className={buttonClass("secondary")}
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
          type="button"
        >
          Siguiente
        </button>
      </div>
    </nav>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor={htmlFor}>
        {label}
        {required && <span aria-hidden="true" className="text-rose-600"> *</span>}
      </label>
      {children}
      {hint && !error && (
        <p className="mt-1 text-xs text-slate-500" id={`${htmlFor}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="mt-1 text-xs font-medium text-rose-700" id={`${htmlFor}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tables

export function TableWrap({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full divide-y divide-slate-200 text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, align = "left" }: { children?: ReactNode; align?: "left" | "right" }) {
  return (
    <th
      className={`bg-slate-50 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 ${
        align === "right" ? "text-right" : "text-left"
      }`}
      scope="col"
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  mono = false,
  className = "",
}: {
  children?: ReactNode;
  align?: "left" | "right";
  mono?: boolean;
  className?: string;
}) {
  return (
    <td
      className={`px-3.5 py-3 align-top text-slate-700 ${align === "right" ? "text-right tabular-nums" : ""} ${
        mono ? "font-mono text-xs" : ""
      } ${className}`}
    >
      {children}
    </td>
  );
}

// ------------------------------------------------------------------ dialogs

/** Modal built on the native <dialog>: focus trap, Escape and backdrop come from the browser. */
export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      aria-labelledby={titleId}
      className="m-auto w-[min(92vw,40rem)] rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/50"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      ref={ref}
    >
      {open && (
        <div className="p-6">
          <h2 className="text-lg font-semibold text-slate-950" id={titleId}>
            {title}
          </h2>
          {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
          <div className="mt-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}

/** Asks for a reason (5 to 500 characters, like the API) before a destructive action. */
export function ReasonDialog({
  open,
  title,
  description,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const fieldId = useId();
  return (
    <Dialog description={description} onClose={onClose} open={open} title={title}>
      <ReasonForm
        busy={busy}
        confirmLabel={confirmLabel}
        error={error}
        fieldId={fieldId}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    </Dialog>
  );
}

function ReasonForm({
  busy,
  confirmLabel,
  error,
  fieldId,
  onClose,
  onConfirm,
}: {
  busy: boolean;
  confirmLabel: string;
  error: string | null;
  fieldId: string;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  const invalid = trimmed.length > 0 && trimmed.length < 5;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed.length >= 5) onConfirm(trimmed);
      }}
    >
      <Field
        error={invalid ? "Escribe al menos 5 caracteres." : null}
        htmlFor={fieldId}
        label="Motivo"
        required
      >
        <textarea
          aria-describedby={invalid ? `${fieldId}-error` : undefined}
          className={inputClass}
          id={fieldId}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          required
          rows={3}
          value={reason}
        />
      </Field>
      {error && <Alert>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <button className={buttonClass("secondary")} onClick={onClose} type="button">
          Volver
        </button>
        <button
          className={buttonClass("danger")}
          disabled={busy || trimmed.length < 5}
          type="submit"
        >
          {busy ? "Procesando…" : confirmLabel}
        </button>
      </div>
    </form>
  );
}
