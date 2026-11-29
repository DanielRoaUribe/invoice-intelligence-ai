import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { JwtTokenService } from './jwt-token.service.js';
import { PasswordHasher } from './password-hasher.service.js';

describe('AuthService', () => {
  const user = {
    id: 'user-1',
    email: 'analyst@example.com',
    passwordHash: 'stored-hash',
    role: 'AP_ANALYST',
    isActive: true,
  };
  const prismaMock = {
    user: { findUnique: vi.fn() },
  };
  const passwordHasherMock = {
    verify: vi.fn(),
    hash: vi.fn(),
  };
  const jwtTokenServiceMock = {
    issue: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  async function createService() {
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: PasswordHasher, useValue: passwordHasherMock },
        { provide: JwtTokenService, useValue: jwtTokenServiceMock },
      ],
    }).compile();
    return { service: moduleRef.get(AuthService), moduleRef };
  }

  it('refuses further attempts for an email after repeated failures', async () => {
    prismaMock.user.findUnique.mockResolvedValue(user);
    passwordHasherMock.verify.mockResolvedValue(false);
    const { service } = await createService();
    const attempt = () =>
      service.login({ email: user.email, password: 'wrong-password-value' });

    for (let i = 0; i < 5; i += 1) {
      await expect(attempt()).rejects.toBeInstanceOf(UnauthorizedException);
    }
    await expect(attempt()).rejects.toMatchObject({ status: 429 });
    // Blocked attempts must not reach the password check.
    expect(passwordHasherMock.verify).toHaveBeenCalledTimes(5);
  });

  it('normalizes email and issues a token after valid credentials', async () => {
    prismaMock.user.findUnique.mockResolvedValue(user);
    passwordHasherMock.verify.mockResolvedValue(true);
    jwtTokenServiceMock.issue.mockResolvedValue('signed-test-token');
    const { service, moduleRef } = await createService();

    const result = await service.login({
      email: ' ANALYST@EXAMPLE.COM ',
      password: 'a-valid-test-password',
    });

    expect(prismaMock.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: 'analyst@example.com' },
        select: expect.not.objectContaining({ passwordHash: false }),
      }),
    );
    expect(result).toMatchObject({
      accessToken: 'signed-test-token',
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'user-1', role: 'AP_ANALYST' },
    });
    expect(JSON.stringify(result)).not.toContain('stored-hash');
    await moduleRef.close();
  });

  it('returns the same unauthorized response for unknown users and wrong passwords', async () => {
    passwordHasherMock.hash.mockResolvedValue('dummy-hash');
    const { service, moduleRef } = await createService();

    prismaMock.user.findUnique.mockResolvedValue(null);
    await expect(
      service.login({ email: 'missing@example.com', password: 'invalid' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordHasherMock.hash).toHaveBeenCalledTimes(1);

    prismaMock.user.findUnique.mockResolvedValue(user);
    passwordHasherMock.verify.mockResolvedValue(false);
    await expect(
      service.login({ email: user.email, password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await moduleRef.close();
  });

  it('does not issue tokens for disabled accounts', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...user, isActive: false });
    passwordHasherMock.verify.mockResolvedValue(true);
    const { service, moduleRef } = await createService();

    await expect(
      service.login({ email: user.email, password: 'valid-password' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwtTokenServiceMock.issue).not.toHaveBeenCalled();
    await moduleRef.close();
  });
});
