import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { JwtTokenService } from './jwt-token.service.js';
import { PasswordHasher } from './password-hasher.service.js';
import { RolesGuard } from './roles.guard.js';

@Module({
  imports: [PrismaModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtTokenService,
    JwtAuthGuard,
    PasswordHasher,
    RolesGuard,
  ],
  exports: [JwtAuthGuard, JwtTokenService, RolesGuard],
})
export class AuthModule {}
