import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '../generated/prisma/enums.js';
import { AUTH_ROLES_METADATA, type RequestWithAuthUser } from './auth.types.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<UserRole[]>(
      AUTH_ROLES_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (!roles || roles.length === 0) {
      throw new ForbiddenException({
        code: 'ROLE_REQUIRED',
        message: 'This endpoint has no access policy configured.',
      });
    }

    const request = context
      .switchToHttp()
      .getRequest<RequestWithAuthUser>();
    if (!request.user || !roles.includes(request.user.role)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ROLE',
        message: 'Your role cannot access this endpoint.',
      });
    }
    return true;
  }
}
