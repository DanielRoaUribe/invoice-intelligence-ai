import type { Prisma } from '../generated/prisma/client.js';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  requestId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  metadata?: unknown;
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  // Decimals and dates serialise to strings, keeping money exact in the log.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Appends one immutable audit record inside the caller's transaction. */
export async function recordAudit(
  transaction: Prisma.TransactionClient,
  entry: AuditEntry,
): Promise<void> {
  await transaction.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      requestId: entry.requestId ?? null,
      beforeState: toJson(entry.beforeState),
      afterState: toJson(entry.afterState),
      metadata: toJson(entry.metadata),
    },
  });
}
