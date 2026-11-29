import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { labelFor } from "./labels.ts";

describe("status labels", () => {
  it("names every purchase-order state the API can return", () => {
    for (const status of ["DRAFT", "OPEN", "PARTIALLY_RECEIVED", "CLOSED", "CANCELLED"]) {
      const { label } = labelFor("purchaseOrderStatus", status);
      assert.notEqual(label, status, `${status} has a Spanish label`);
    }
  });

  it("maps the four match statuses with distinct meaning", () => {
    assert.deepEqual(labelFor("matchStatus", "MATCHED"), { label: "Conciliada", tone: "success" });
    assert.equal(labelFor("matchStatus", "DISCREPANCY").tone, "danger");
    assert.equal(labelFor("matchStatus", "NEEDS_REVIEW").tone, "warning");
    assert.equal(labelFor("matchStatus", "PARTIALLY_MATCHED").tone, "info");
  });

  it("shows an unknown backend value verbatim instead of hiding it", () => {
    assert.deepEqual(labelFor("origin", "SOMETHING_NEW"), {
      label: "SOMETHING_NEW",
      tone: "neutral",
    });
  });

  it("covers discrepancy states, severities and identification methods", () => {
    assert.equal(labelFor("discrepancyStatus", "FALSE_POSITIVE").label, "Falso positivo");
    assert.equal(labelFor("severity", "CRITICAL").label, "Crítica");
    assert.equal(labelFor("identification", "PRODUCT_CODE").label, "Código de producto");
    assert.equal(labelFor("lineStatus", "UNIDENTIFIED").tone, "warning");
  });
});
