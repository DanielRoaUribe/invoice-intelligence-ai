import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type ReceiptLineDraft,
  lineHasQuantity,
  toReceiptLines,
  validateReceiptForm,
} from "./receipt-form.ts";

const blank = (id: string): ReceiptLineDraft => ({
  purchaseOrderItemId: id,
  received: "",
  rejected: "",
  notes: "",
});

describe("validateReceiptForm", () => {
  it("accepts a partial receipt of one line", () => {
    const result = validateReceiptForm("REC-001", [
      { ...blank("a"), received: "4" },
      blank("b"),
    ]);
    assert.equal(result.hasErrors, false);
  });

  it("requires something to receive or reject", () => {
    const result = validateReceiptForm("REC-001", [
      blank("a"),
      { ...blank("b"), received: "0" },
    ]);
    assert.equal(result.nothingToReceive, true);
    assert.equal(result.hasErrors, true);
  });

  it("requires a valid receipt number", () => {
    assert.ok(validateReceiptForm("", [{ ...blank("a"), received: "1" }]).receiptNumber);
    assert.ok(validateReceiptForm("REC 1", [{ ...blank("a"), received: "1" }]).receiptNumber);
  });

  it("needs a reason when something is rejected", () => {
    const result = validateReceiptForm("REC-1", [
      { ...blank("a"), received: "3", rejected: "1" },
    ]);
    assert.ok(result.lines.a.notes);
    const fixed = validateReceiptForm("REC-1", [
      { ...blank("a"), received: "3", rejected: "1", notes: "Cajas dañadas" },
    ]);
    assert.equal(fixed.hasErrors, false);
  });

  it("flags malformed quantities without judging whether they are acceptable", () => {
    const bad = validateReceiptForm("REC-1", [
      { ...blank("a"), received: "1,5", rejected: "x" },
    ]);
    assert.ok(bad.lines.a.received);
    assert.ok(bad.lines.a.rejected);
    // Receiving far more than ordered is well formed; only the API can refuse it.
    const huge = validateReceiptForm("REC-1", [{ ...blank("a"), received: "99999999" }]);
    assert.equal(huge.hasErrors, false);
  });
});

describe("toReceiptLines", () => {
  it("sends only the lines with a quantity", () => {
    const lines = toReceiptLines([
      { ...blank("a"), received: " 4 " },
      blank("b"),
      { ...blank("c"), received: "0" },
    ]);
    assert.deepEqual(lines, [{ purchaseOrderItemId: "a", quantityReceived: "4" }]);
  });

  it("sends zero received when a line only has a rejection", () => {
    const [line] = toReceiptLines([{ ...blank("a"), rejected: "2", notes: "Defectuoso" }]);
    assert.deepEqual(line, {
      purchaseOrderItemId: "a",
      quantityReceived: "0",
      quantityRejected: "2",
      notes: "Defectuoso",
    });
    assert.equal(lineHasQuantity({ ...blank("a"), rejected: "2" }), true);
  });
});
