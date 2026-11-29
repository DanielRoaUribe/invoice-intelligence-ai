/**
 * Display helpers. Decimal values from the API are strings and stay strings:
 * grouping is done on the text, never through `Number`, so no digit is lost.
 */

const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/;

/** "1234567.5000" -> "1,234,567.5000". Anything that is not a decimal is returned as is. */
export function groupDecimal(value: string): string {
  if (!DECIMAL_PATTERN.test(value)) {
    return value;
  }
  const negative = value.startsWith("-");
  const [whole, fraction] = (negative ? value.slice(1) : value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${fraction === undefined ? "" : `.${fraction}`}`;
}

/** "COP 1,234.5000" */
export function formatMoney(
  amount: string | null | undefined,
  currencyCode: string,
): string {
  if (amount === null || amount === undefined) {
    return "—";
  }
  return `${currencyCode.trim().toUpperCase()} ${groupDecimal(amount)}`;
}

export function formatQuantity(value: string | null | undefined): string {
  return value === null || value === undefined ? "—" : groupDecimal(value);
}

/** Calendar date or timestamp as dd/mm/yyyy, from the text, ignoring time zones for date-only values. */
export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match && value.length <= 10) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("es-CO", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(date);
}

/** Today as YYYY-MM-DD in the browser's local calendar. */
export function todayInputValue(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Current local time as the value of a datetime-local input. */
export function nowInputValue(now: Date = new Date()): string {
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `${todayInputValue(now)}T${hours}:${minutes}`;
}

/** datetime-local value to an ISO timestamp, or undefined when empty/invalid. */
export function inputToIso(value: string): string | undefined {
  if (!value) {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Formats only: the backend remains the authority on every business rule. */
export const FORMAT_PATTERNS = {
  quantity: /^\d{1,14}(?:\.\d{1,4})?$/,
  money: /^\d{1,15}(?:\.\d{1,4})?$/,
  rate: /^(?:100(?:\.0{1,6})?|\d{1,2}(?:\.\d{1,6})?)$/,
  taxIdentifier: /^\s*[0-9][0-9.\-\s]{4,40}$/,
  orderNumber: /^[A-Za-z0-9._/-]{1,100}$/,
  productCode: /^[A-Za-z0-9._/-]{1,64}$/,
  currency: /^[A-Z]{3}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
} as const;

export function isPositiveDecimalText(value: string): boolean {
  return FORMAT_PATTERNS.quantity.test(value) && /[1-9]/.test(value);
}

export function isZeroDecimalText(value: string): boolean {
  return FORMAT_PATTERNS.quantity.test(value) && !/[1-9]/.test(value);
}
