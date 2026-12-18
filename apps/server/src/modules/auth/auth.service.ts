import type { PrismaClient, User } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from './password.js';

export type PublicUser = Omit<User, 'passwordHash'>;

export function toPublicUser(u: User): PublicUser {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'org';

export async function registerFirstUser(
  prisma: PrismaClient,
  input: { email: string; password: string; name: string; organizationName: string },
): Promise<User> {
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) throw new AppError('FORBIDDEN', 'Registration is closed');
    const org = await tx.organization.create({
      data: { name: input.organizationName, slug: slugify(input.organizationName) },
    });
    return tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        name: input.name,
        role: 'SUPER_ADMIN',
        organizationId: org.id,
      },
    });
  });
}

// Used to equalize timing when the email is unknown.
let dummyHash: Promise<string> | undefined;

/** Returns the user on success, null on any failure (unknown email, bad password, inactive). */
export async function authenticate(prisma: PrismaClient, email: string, password: string): Promise<User | null> {
  const user = await prisma.user.findUnique({ where: { email }, include: { organization: { select: { isActive: true } } } });
  if (!user) {
    dummyHash ??= hashPassword('dummy-password-for-timing-1');
    await verifyPassword(await dummyHash, password);
    return null;
  }
  const ok = await verifyPassword(user.passwordHash, password);
  if (!ok || !user.isActive || (user.role !== 'SUPER_ADMIN' && user.organization?.isActive === false)) return null;
  const { organization: _org, ...plain } = user;
  return plain;
}

export async function changePassword(
  prisma: PrismaClient,
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new AppError('VALIDATION_ERROR', 'Current password is incorrect');
  }
  const passwordHash = await hashPassword(newPassword);
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } }),
  ]);
}
