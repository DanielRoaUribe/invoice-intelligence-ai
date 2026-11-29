/**
 * Narrowing helper for API responses. Responses are untrusted until checked:
 * every field a screen relies on is read through this class, which throws a
 * `ResponseShapeError` instead of letting a malformed value reach the UI.
 * Decimal fields are read as strings; nothing here converts them to numbers.
 */
export class ResponseShapeError extends Error {
  constructor(path: string, expected: string) {
    super(`La API devolvió un formato inesperado en ${path} (se esperaba ${expected}).`);
    this.name = "ResponseShapeError";
  }
}

export class Reader {
  private readonly value: unknown;
  private readonly path: string;

  // Explicit fields (no parameter properties) so Node's type stripping can run this file in tests.
  private constructor(value: unknown, path: string) {
    this.value = value;
    this.path = path;
  }

  static of(value: unknown, path = "respuesta"): Reader {
    return new Reader(value, path);
  }

  private record(): Record<string, unknown> {
    if (
      typeof this.value !== "object" ||
      this.value === null ||
      Array.isArray(this.value)
    ) {
      throw new ResponseShapeError(this.path, "un objeto");
    }
    return this.value as Record<string, unknown>;
  }

  private child(key: string): unknown {
    return this.record()[key];
  }

  str(key: string): string {
    const value = this.child(key);
    if (typeof value !== "string") {
      throw new ResponseShapeError(`${this.path}.${key}`, "texto");
    }
    return value;
  }

  optStr(key: string): string | null {
    const value = this.child(key);
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== "string") {
      throw new ResponseShapeError(`${this.path}.${key}`, "texto o nulo");
    }
    return value;
  }

  int(key: string): number {
    const value = this.child(key);
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new ResponseShapeError(`${this.path}.${key}`, "entero");
    }
    return value;
  }

  bool(key: string): boolean {
    const value = this.child(key);
    if (typeof value !== "boolean") {
      throw new ResponseShapeError(`${this.path}.${key}`, "booleano");
    }
    return value;
  }

  obj(key: string): Reader {
    const value = this.child(key);
    const reader = new Reader(value, `${this.path}.${key}`);
    reader.record();
    return reader;
  }

  optObj(key: string): Reader | null {
    const value = this.child(key);
    if (value === null || value === undefined) {
      return null;
    }
    return this.obj(key);
  }

  arr(key: string): Reader[] {
    const value = this.child(key);
    if (!Array.isArray(value)) {
      throw new ResponseShapeError(`${this.path}.${key}`, "lista");
    }
    return value.map((entry, index) => {
      const reader = new Reader(entry, `${this.path}.${key}[${index}]`);
      reader.record();
      return reader;
    });
  }

  strArr(key: string): string[] {
    const value = this.child(key);
    if (
      !Array.isArray(value) ||
      !value.every((entry) => typeof entry === "string")
    ) {
      throw new ResponseShapeError(`${this.path}.${key}`, "lista de textos");
    }
    return value as string[];
  }

  /** Free-form JSON that the UI only displays and never interprets. */
  json(key: string): unknown {
    return this.child(key) ?? null;
  }
}

export interface Pagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface Page<T> {
  data: T[];
  pagination: Pagination;
}

export function parsePage<T>(
  value: unknown,
  parseItem: (reader: Reader) => T,
): Page<T> {
  const root = Reader.of(value);
  const pagination = root.obj("pagination");
  return {
    data: root.arr("data").map(parseItem),
    pagination: {
      page: pagination.int("page"),
      pageSize: pagination.int("pageSize"),
      totalItems: pagination.int("totalItems"),
      totalPages: pagination.int("totalPages"),
    },
  };
}
