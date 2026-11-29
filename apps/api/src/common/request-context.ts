import { BadRequestException, ConflictException } from '@nestjs/common';
import type { RequestWithAuthUser } from '../auth/auth.types.js';

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Correlation identifier supplied by the caller; sanitised before storing. */
export function requestIdOf(request: RequestWithAuthUser): string | null {
  const raw = firstHeader(request.headers['x-request-id'])?.trim();
  return raw && /^[A-Za-z0-9._:-]{1,128}$/.test(raw) ? raw : null;
}

/**
 * Parses an optimistic-concurrency `If-Match` header (`3`, `"3"` or `W/"3"`).
 * Returns undefined when the header is absent.
 */
export function ifMatchVersionOf(
  request: RequestWithAuthUser,
): number | undefined {
  const raw = firstHeader(request.headers['if-match'])?.trim();
  if (raw === undefined || raw === '') {
    return undefined;
  }
  const match = /^(?:W\/)?"?(\d{1,9})"?$/.exec(raw);
  if (!match) {
    throw new BadRequestException({
      code: 'INVALID_IF_MATCH',
      message: 'If-Match must contain the numeric resource version.',
    });
  }
  return Number(match[1]);
}

export function assertVersion(
  expected: number | undefined,
  current: number,
): void {
  if (expected !== undefined && expected !== current) {
    throw new ConflictException({
      code: 'VERSION_CONFLICT',
      message: 'The resource was modified by someone else. Reload and retry.',
    });
  }
}
