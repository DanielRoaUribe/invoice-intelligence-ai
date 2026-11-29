import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type HeaderDraft,
  type LineDraft,
  emptyLine,
  toLineInputs,
  validatePurchaseOrderForm,
} from "./purchase-order-form.ts";

const header: HeaderDraft = {
  vendorId: "vendor-1",
  orderNumber: "OC-2026-001",
  currencyCode: "COP",
  orderedAt: "2026-11-28",
  expectedAt: "2026-12-05",
  notes: "",
};

function line(overrides: Partial<LineDraft> = {}): LineDraft {
  return {
    ...emptyLine(),
    description: "Papel carta",
    quantity: "2",
    unitPrice: "10000",
    taxRate: "19",
    ...overrides,
  };
}

describe("validatePurchaseOrderForm", () => {
  it("accepts a well-formed order", () => {
    const result = validatePurchaseOrderForm(header, [line(), line()], {
      requireVendor: true,
    });
    assert.equal(result.hasErrors, false);
  });

  it("requires a vendor only when creating", () => {
    assert.equal(
      validatePurchaseOrderForm({ ...header, vendorId: "" }, [line()], {
        requireVendor: true,
      }).header.vendorId,
      "Selecciona un proveedor.",
    );
    assert.equal(
      validatePurchaseOrderForm({ ...header, vendorId: "" }, [line()], {
        requireVendor: false,
      }).hasErrors,
      false,
    );
  });

  it("flags a malformed number, currency and an inverted date range", () => {
    const result = validatePurchaseOrderForm(
      { ...header, orderNumber: "OC 1", currencyCode: "cop", expectedAt: "2026-11-01" },
      [line()],
      { requireVendor: true },
    );
    assert.ok(result.header.orderNumber);
    assert.ok(result.header.currencyCode);
    assert.ok(result.header.expectedAt);
  });

  it("requires at least one line", () => {
    const result = validatePurchaseOrderForm(header, [], { requireVendor: true });
    assert.equal(result.lineList, "Agrega al menos una línea.");
    assert.equal(result.hasErrors, true);
  });

  it("checks the format of every line field independently", () => {
    const result = validatePurchaseOrderForm(
      header,
      [
        line({ quantity: "0" }),
        line({ unitPrice: "1e3" }),
        line({ taxRate: "150" }),
        line({ description: "  " }),
        line({ productCode: "bad code" }),
      ],
      { requireVendor: true },
    );
    assert.ok(result.lines[0].quantity);
    assert.ok(result.lines[1].unitPrice);
    assert.ok(result.lines[2].taxRate);
    assert.ok(result.lines[3].description);
    assert.ok(result.lines[4].productCode);
    assert.equal(result.hasErrors, true);
  });

  it("does not compute or judge any money total", () => {
    const result = validatePurchaseOrderForm(header, [line({ unitPrice: "0" })], {
      requireVendor: true,
    });
    assert.equal(result.hasErrors, false);
  });
});

describe("toLineInputs", () => {
  it("numbers lines by position and omits empty optional fields", () => {
    const inputs = toLineInputs([
      line({ productCode: " tec-1 ", unitOfMeasure: "", taxRate: "" }),
      line({ description: " Cable ", quantity: " 3.5 " }),
    ]);
    assert.deepEqual(inputs[0], {
      lineNumber: 1,
      description: "Papel carta",
      quantity: "2",
      unitPrice: "10000",
      productCode: "tec-1",
    });
    assert.equal(inputs[1].lineNumber, 2);
    assert.equal(inputs[1].description, "Cable");
    assert.equal(inputs[1].quantity, "3.5");
    // Amounts stay strings all the way to the request.
    assert.equal(typeof inputs[1].unitPrice, "string");
  });
});
