import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../generated/prisma/enums.js';
import { AUTH_ROLES_METADATA } from './auth.types.js';

export const Roles = (...roles: UserRole[]) =>
  SetMetadata(AUTH_ROLES_METADATA, roles);
