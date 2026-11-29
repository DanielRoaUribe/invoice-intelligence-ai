/** Monetary amounts and quantities travel as strings, never as JSON numbers. */
export const MONEY_PATTERN = /^\d{1,15}(?:\.\d{1,4})?$/;
export const QUANTITY_PATTERN = /^\d{1,14}(?:\.\d{1,4})?$/;
export const RATE_PATTERN = /^(?:100(?:\.0{1,6})?|\d{1,2}(?:\.\d{1,6})?)$/;
export const CURRENCY_PATTERN = /^[A-Z]{3}$/;
export const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const PRODUCT_CODE_PATTERN = /^[A-Za-z0-9._/-]{1,64}$/;
