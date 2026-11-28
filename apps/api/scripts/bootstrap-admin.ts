import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { UserRole } from '../src/generated/prisma/enums.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const connectionString = process.env.DATABASE_URL;

if (!email || !password || !connectionString) {
  console.error(
    'Set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD, and DATABASE_URL in the process environment.',
  );
  process.exitCode = 1;
} else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 128) {
  console.error('Administrator email or password does not meet validation requirements.');
  process.exitCode = 1;
} else {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const userCount = await prisma.user.count();
    if (userCount > 0) {
      throw new Error('Bootstrap is only permitted when the user table is empty.');
    }
    const passwordHash = await new PasswordHasher().hash(password);
    const user = await prisma.$transaction(async (transaction) => {
      const created = await transaction.user.create({
        data: { email, passwordHash, role: UserRole.ADMIN },
        select: { id: true, role: true },
      });
      await transaction.auditLog.create({
        data: {
          action: 'INITIAL_ADMIN_BOOTSTRAPPED',
          entityType: 'User',
          entityId: created.id,
          afterState: { role: created.role },
        },
      });
      return created;
    });
    console.info('Initial administrator created successfully.');
  } catch (error) {
    console.error(
      `Administrator bootstrap failed (${error instanceof Error ? error.name : 'UnknownError'}).`,
    );
    process.exitCode = 1;
  } finally {
    delete process.env.BOOTSTRAP_ADMIN_EMAIL;
    delete process.env.BOOTSTRAP_ADMIN_PASSWORD;
    await prisma.$disconnect();
  }
}
