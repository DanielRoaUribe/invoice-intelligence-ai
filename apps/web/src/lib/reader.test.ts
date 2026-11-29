import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Reader, ResponseShapeError, parsePage } from "./api/reader.ts";

describe("Reader", () => {
  it("reads decimal values as strings and never converts them", () => {
    const reader = Reader.of({ total: "19000.0000", qty: "0.1000" });
    assert.equal(reader.str("total"), "19000.0000");
    assert.equal(reader.str("qty"), "0.1000");
  });

  it("rejects a money amount that arrives as a JSON number", () => {
    assert.throws(() => Reader.of({ total: 19000 }).str("total"), ResponseShapeError);
  });

  it("names the field that has the wrong shape", () => {
    assert.throws(
      () => Reader.of({ vendor: { name: 5 } }).obj("vendor").str("name"),
      /respuesta\.vendor\.name/,
    );
  });

  it("distinguishes missing nullable values from wrong types", () => {
    const reader = Reader.of({ a: null, c: 3 });
    assert.equal(reader.optStr("a"), null);
    assert.equal(reader.optStr("b"), null);
    assert.throws(() => reader.optStr("c"), ResponseShapeError);
  });

  it("requires lists to be lists and integers to be integers", () => {
    assert.throws(() => Reader.of({ items: "x" }).arr("items"), ResponseShapeError);
    assert.throws(() => Reader.of({ n: 1.5 }).int("n"), ResponseShapeError);
    assert.equal(Reader.of({ n: 2 }).int("n"), 2);
  });
});

describe("parsePage", () => {
  const page = {
    data: [{ id: "a" }, { id: "b" }],
    pagination: { page: 1, pageSize: 20, totalItems: 2, totalPages: 1 },
  };

  it("parses the shared pagination envelope", () => {
    const result = parsePage(page, (reader) => reader.str("id"));
    assert.deepEqual(result.data, ["a", "b"]);
    assert.equal(result.pagination.totalItems, 2);
  });

  it("fails clearly when the envelope or an item is malformed", () => {
    assert.throws(() => parsePage({ data: [] }, (reader) => reader.str("id")), ResponseShapeError);
    assert.throws(
      () => parsePage({ ...page, data: [{ id: 1 }] }, (reader) => reader.str("id")),
      ResponseShapeError,
    );
  });
});
