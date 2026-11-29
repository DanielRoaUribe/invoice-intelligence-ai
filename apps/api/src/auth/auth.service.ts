import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import type { AuthenticatedUser } from './auth.types.js';
import { JwtTokenService } from './jwt-token.service.js';
import { LoginThrottle } from './login-throttle.js';
import { PasswordHasher } from './password-hasher.service.js';

const DUMMY_ACCOUNT_PASSWORD = 'not-a-real-account-password';

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

@Injectable()
export class AuthService {
  private readonly loginThrottle = new LoginThrottle();

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly jwtTokenService: JwtTokenService,
  ) {}

  async login(input: LoginDto) {
    const email = input.email.trim().toLowerCase();
    if (this.loginThrottle.isBlocked(email)) {
      throw new HttpException(
        {
          code: 'LOGIN_RATE_LIMITED',
          message: 'Too many failed sign-in attempts. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        role: true,
        isActive: true,
      },
    });
    const passwordMatches = user
      ? await this.passwordHasher.verify(input.password, user.passwordHash)
      : (await this.passwordHasher.hash(DUMMY_ACCOUNT_PASSWORD), false);

    if (!user || !user.isActive || !passwordMatches) {
      this.loginThrottle.recordFailure(email);
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Email or password is incorrect.',
      });
    }

    this.loginThrottle.reset(email);
    return {
      accessToken: await this.jwtTokenService.issue(user.id),
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: user.id, email: user.email, role: user.role },
    };
  }

  async listUsers() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async createUser(input: CreateUserDto, actor: AuthenticatedUser) {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await this.passwordHasher.hash(input.password);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.create({
          data: { email, passwordHash, role: input.role },
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
            createdAt: true,
          },
        });
        await transaction.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'USER_CREATED',
            entityType: 'User',
            entityId: user.id,
            afterState: { role: user.role, isActive: user.isActive },
          },
        });
        return user;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'USER_EMAIL_EXISTS',
          message: 'A user with this email already exists.',
        });
      }
      throw error;
    }
  }

  async updateUser(
    id: string,
    input: UpdateUserDto,
    actor: AuthenticatedUser,
  ) {
    const passwordHash = input.password
      ? await this.passwordHasher.hash(input.password)
      : undefined;
    return this.prisma.$transaction(
      async (transaction) => {
        const current = await transaction.user.findUnique({
          where: { id },
          select: {
            id: true,
            role: true,
            isActive: true,
          },
        });
        if (!current) {
          throw new NotFoundException('User not found.');
        }

        const removesActiveAdmin =
          current.role === UserRole.ADMIN &&
          current.isActive &&
          (input.role !== undefined && input.role !== UserRole.ADMIN ||
            input.isActive === false);
        if (removesActiveAdmin) {
          const activeAdminCount = await transaction.user.count({
            where: { role: UserRole.ADMIN, isActive: true },
          });
          if (activeAdminCount <= 1) {
            throw new ConflictException({
              code: 'LAST_ACTIVE_ADMIN',
              message: 'The last active administrator cannot be disabled or demoted.',
            });
          }
        }

        const user = await transaction.user.update({
          where: { id },
          data: {
            ...(input.role !== undefined ? { role: input.role } : {}),
            ...(input.isActive !== undefined
              ? { isActive: input.isActive }
              : {}),
            ...(passwordHash !== undefined ? { passwordHash } : {}),
          },
          select: {
            id: true,
            email: true,
            role: true,
            isActive: true,
            updatedAt: true,
          },
        });
        await transaction.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'USER_UPDATED',
            entityType: 'User',
            entityId: user.id,
            beforeState: {
              role: current.role,
              isActive: current.isActive,
            },
            afterState: {
              role: user.role,
              isActive: user.isActive,
              passwordChanged: passwordHash !== undefined,
            },
          },
        });
        return user;
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
