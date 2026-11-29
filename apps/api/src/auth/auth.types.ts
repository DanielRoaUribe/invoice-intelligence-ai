import type { UserRole } from '../generated/prisma/enums.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface RequestWithAuthUser {
  headers: {
    authorization?: string;
    'x-request-id'?: string | string[];
    'if-match'?: string | string[];
  };
  user?: AuthenticatedUser;
}

export const AUTH_ROLES_METADATA = 'auth:roles';
