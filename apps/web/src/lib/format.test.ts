import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FORMAT_PATTERNS,
  formatDate,
  formatMoney,
  formatQuantity,
  groupDecimal,
  inputToIso,
  isPositiveDecimalText,
  isZeroDecimalText,
  nowInputValue,
  todayInputValue,
} from "./format.ts";

describe("decimal display", () => {
  it("groups thousands on the text without touching the digits", () => {
    assert.equal(groupDecimal("1234567.5000"), "1,234,567.5000");
    assert.equal(groupDecimal("-1234.5"), "-1,234.5");
    assert.equal(groupDecimal("0.0000"), "0.0000");
  });

  it("keeps every digit of values a JavaScript number could not hold", () => {
    assert.equal(
      groupDecimal("123456789012345678.1234"),
      "123,456,789,012,345,678.1234",
    );
    // 0.1 + 0.2 style digits survive because nothing is parsed as a float.
    assert.equal(groupDecimal("0.3000"), "0.3000");
  });

  it("returns values that are not decimals unchanged", () => {
    assert.equal(groupDecimal("abc"), "abc");
    assert.equal(groupDecimal("1e3"), "1e3");
  });

  it("formats money with the currency and shows a dash for missing values", () => {
    assert.equal(formatMoney("19000.0000", "cop"), "COP 19,000.0000");
    assert.equal(formatMoney(null, "COP"), "—");
    assert.equal(formatMoney(undefined, "COP"), "—");
    assert.equal(formatQuantity(null), "—");
    assert.equal(formatQuantity("1250.5000"), "1,250.5000");
  });
});

describe("dates", () => {
  it("formats a date-only value without shifting it across time zones", () => {
    assert.equal(formatDate("2026-11-28"), "28/11/2026");
    assert.equal(formatDate(null), "—");
    assert.equal(formatDate(""), "—");
  });

  it("builds input values from the local calendar with zero padding", () => {
    const date = new Date(2026, 0, 5, 7, 3);
    assert.equal(todayInputValue(date), "2026-01-05");
    assert.equal(nowInputValue(date), "2026-01-05T07:03");
  });

  it("converts a datetime-local value to an ISO timestamp", () => {
    assert.match(inputToIso("2026-11-28T15:30") ?? "", /^2026-11-28T\d{2}:30:00\.000Z$|^2026-11-2[789]T/);
    assert.equal(inputToIso(""), undefined);
    assert.equal(inputToIso("not a date"), undefined);
  });
});

describe("format patterns (the API remains the authority)", () => {
  it("accepts positive quantities with up to four decimals only", () => {
    assert.equal(isPositiveDecimalText("1"), true);
    assert.equal(isPositiveDecimalText("0.0001"), true);
    assert.equal(isPositiveDecimalText("0"), false);
    assert.equal(isPositiveDecimalText("0.0000"), false);
    assert.equal(isPositiveDecimalText("1.12345"), false);
    assert.equal(isPositiveDecimalText("-1"), false);
    assert.equal(isPositiveDecimalText("1,5"), false);
    assert.equal(isPositiveDecimalText(""), false);
    assert.equal(isZeroDecimalText("0.0000"), true);
    assert.equal(isZeroDecimalText("1"), false);
  });

  it("validates tax rates between 0 and 100", () => {
    for (const ok of ["0", "19", "19.5", "100", "100.0", "19.000001"]) {
      assert.equal(FORMAT_PATTERNS.rate.test(ok), true, ok);
    }
    for (const bad of ["101", "100.5", "-1", "19.0000001", "abc", ""]) {
      assert.equal(FORMAT_PATTERNS.rate.test(bad), false, bad);
    }
  });

  it("validates identifiers, currency and order numbers", () => {
    assert.equal(FORMAT_PATTERNS.taxIdentifier.test("900123456-7"), true);
    assert.equal(FORMAT_PATTERNS.taxIdentifier.test("12"), false);
    assert.equal(FORMAT_PATTERNS.currency.test("COP"), true);
    assert.equal(FORMAT_PATTERNS.currency.test("cop"), false);
    assert.equal(FORMAT_PATTERNS.orderNumber.test("OC-2026/001"), true);
    assert.equal(FORMAT_PATTERNS.orderNumber.test("OC 001"), false);
    assert.equal(FORMAT_PATTERNS.money.test("10000.0000"), true);
    assert.equal(FORMAT_PATTERNS.money.test("1e3"), false);
  });
});
