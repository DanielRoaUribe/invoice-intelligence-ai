import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  ApiError,
  apiRequest,
  describeError,
  queryString,
  toApiError,
} from "./http.ts";

interface FetchCall {
  url: string;
  init: RequestInit;
}
const realFetch = globalThis.fetch;

function mockFetch(status: number, body: unknown, calls: FetchCall[] = []) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("apiRequest", () => {
  it("sends the token, If-Match, a request id and the JSON body", async () => {
    const calls = mockFetch(200, { id: "po-1" });
    const result = await apiRequest("/api/purchase-orders/po-1/issue", {
      token: "secret-token",
      method: "POST",
      body: { reason: "ok" },
      ifMatchVersion: 3,
    });

    assert.deepEqual(result, { id: "po-1" });
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(calls[0].init.method, "POST");
    assert.equal(headers.Authorization, "Bearer secret-token");
    assert.equal(headers["If-Match"], "3");
    assert.equal(headers["Content-Type"], "application/json");
    assert.match(headers["X-Request-Id"], /^[0-9a-f-]{36}$/);
    assert.equal(calls[0].init.body, JSON.stringify({ reason: "ok" }));
    assert.equal(calls[0].init.cache, "no-store");
  });

  it("omits the optional headers when they do not apply", async () => {
    const calls = mockFetch(200, { ok: true });
    await apiRequest("/api/vendors");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(calls[0].init.method, "GET");
    assert.equal("Authorization" in headers, false);
    assert.equal("If-Match" in headers, false);
    assert.equal("Content-Type" in headers, false);
  });

  it("keeps a decimal string exactly as the API wrote it", async () => {
    mockFetch(200, { total: "123456789012345678.1234" });
    const body = (await apiRequest("/api/x")) as { total: string };
    assert.equal(body.total, "123456789012345678.1234");
  });

  it("turns 409 VERSION_CONFLICT into a recognisable conflict", async () => {
    mockFetch(409, { statusCode: 409, code: "VERSION_CONFLICT", message: "stale" });
    await assert.rejects(apiRequest("/api/x", { method: "POST" }), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.isVersionConflict, true);
      assert.match(error.message, /Recarga los datos/);
      return true;
    });
  });

  it("reports a network failure as status 0", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    await assert.rejects(apiRequest("/api/x"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 0);
      assert.equal(error.code, "NETWORK_ERROR");
      return true;
    });
  });

  it("copes with an error response that is not JSON", async () => {
    globalThis.fetch = (async () =>
      new Response("<html>bad gateway</html>", { status: 502 })) as typeof fetch;
    await assert.rejects(apiRequest("/api/x"), (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 502);
      assert.doesNotMatch(error.message, /html/);
      return true;
    });
  });
});

describe("error messages", () => {
  it("explains 401 and 403 without echoing server text", () => {
    const unauthorized = toApiError(401, { message: "jwt expired secret" });
    assert.match(unauthorized.message, /sesión/);
    assert.doesNotMatch(unauthorized.message, /secret/);
    assert.match(
      toApiError(403, { code: "INSUFFICIENT_ROLE", message: "x" }).message,
      /rol/,
    );
  });

  it("maps the documented 409 and 422 codes to Spanish", () => {
    assert.match(
      toApiError(409, { code: "OVER_RECEIPT_NOT_ALLOWED" }).message,
      /supera la cantidad ordenada/,
    );
    assert.match(toApiError(409, { code: "VENDOR_TAX_ID_EXISTS" }).message, /NIT/);
    assert.match(toApiError(409, { code: "PURCHASE_ORDER_READ_ONLY_ETL" }).message, /ETL/);
    assert.match(toApiError(422, { code: "VENDOR_MISMATCH" }).message, /proveedor/);
    assert.match(toApiError(422, { code: "CURRENCY_MISMATCH" }).message, /moneda/);
    assert.match(
      toApiError(422, { code: "LINE_NOT_IN_PURCHASE_ORDER" }).message,
      /no pertenece/,
    );
  });

  it("shows the field messages of a 400 validation error", () => {
    const error = toApiError(400, {
      code: "VALIDATION_ERROR",
      message: "Request validation failed.",
      details: ["lines.0.quantity must match pattern", "orderNumber must match pattern"],
    });
    assert.match(error.message, /^Datos inválidos: lines\.0\.quantity/);
    assert.equal(error.details.length, 2);
  });

  it("keeps the server message for an unknown 409 code and explains a bare 422", () => {
    assert.equal(
      toApiError(409, { code: "NEW_RULE", message: "Regla nueva violada." }).message,
      "Regla nueva violada.",
    );
    assert.match(toApiError(422, {}).message, /reglas de negocio/);
  });

  it("hides 5xx internals", () => {
    assert.doesNotMatch(toApiError(500, { message: "stack trace" }).message, /stack/);
  });

  it("describes any thrown value", () => {
    assert.equal(describeError(new ApiError(409, null, "Conflicto")), "Conflicto");
    assert.equal(describeError(new Error("boom")), "boom");
    assert.equal(describeError("x"), "Ocurrió un error inesperado.");
  });
});

describe("queryString", () => {
  it("keeps defined values and drops empty ones", () => {
    assert.equal(
      queryString({ page: 1, search: "", status: undefined, ok: false }),
      "?page=1&ok=false",
    );
    assert.equal(queryString({}), "");
  });
});
