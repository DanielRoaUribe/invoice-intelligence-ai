import { Prisma } from '../generated/prisma/client.js';

function toInputJsonValue(
  value: unknown,
  path = '$',
): Prisma.InputJsonValue | null {
  if (value === null) {
    return null;
  }
  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      toInputJsonValue(entry, `${path}[${index}]`),
    );
  }
  if (typeof value === 'object') {
    const record: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) {
        throw new TypeError(`Undefined JSON property at ${path}.${key}.`);
      }
      record[key] = toInputJsonValue(entry, `${path}.${key}`);
    }
    return record;
  }
  throw new TypeError('Value cannot be represented as JSON.');
}

export function toInputJsonObject(value: object): Prisma.InputJsonObject {
  const record: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      throw new TypeError(`Undefined JSON property at $.${key}.`);
    }
    record[key] = toInputJsonValue(entry);
  }
  return record;
}
