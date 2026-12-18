import { Prisma, type PrismaClient, type Role } from '@prisma/client';
import { Router } from 'express';
import type { AppDeps } from '../../app.js';
import { AppError, conflict, forbidden, notFound, validation } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { pageArgs, paginationQuery, toPage, type PaginationQuery } from '../../lib/pagination.js';
import { audit } from '../audit/audit.service.js';
import { toPublicUser } from '../auth/auth.service.js';
import { requireAuth, type AuthUser } from '../auth/middleware.js';
import { hashPassword } from '../auth/password.js';
import { requirePermission } from '../authz/permissions.js';
import { domainScope } from '../authz/scope.js';
import { createUserSchema, deleteUserSchema, idParams, updateUserSchema } from './users.schemas.js';

const ADMIN_MANAGEABLE: readonly Role[] = ['DOMAIN_ADMIN', 'VIEWER'];

export function createUsersRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma } = deps;
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('user:manage'));

  const now = () => deps.now?.() ?? new Date();
  const isSuper = (u: AuthUser) => u.role === 'SUPER_ADMIN';

  /** Users the actor may see; null org on a non-super actor matches nothing. */
  const userScope = (actor: AuthUser): Prisma.UserWhereInput =>
    isSuper(actor) ? {} : { organizationId: actor.organizationId ?? '__none__' };

  /** Out-of-scope users are reported as 404; ADMIN may only manage DOMAIN_ADMIN/VIEWER (403). */
  async function loadManagedUser(actor: AuthUser, id: string) {
    const user = await prisma.user.findFirst({ where: { AND: [{ id }, userScope(actor)] } });
    if (!user) throw notFound('User not found');
    if (user.id !== actor.id && !isSuper(actor) && !ADMIN_MANAGEABLE.includes(user.role)) {
      throw forbidden('You cannot manage this user');
    }
    return user;
  }

  /** Domains the actor may grant, restricted to the target org. */
  async function assertGrantable(actor: AuthUser, orgId: string, domainIds: string[]) {
    if (domainIds.length === 0) return;
    const unique = [...new Set(domainIds)];
    const scope = await domainScope(prisma, actor);
    const found = await prisma.domain.count({
      where: { AND: [{ id: { in: unique }, organizationId: orgId }, scope] },
    });
    if (found !== unique.length) {
      if (isSuper(actor)) throw validation({ domainIds: 'Unknown domain or domain not in the user organization' });
      throw forbidden('You can only grant domains within your own scope');
    }
  }

  /** Failure rows go to the target's org; platform-level SUPER_ADMIN actions without a known org get null. */
  const initialAuditOrg = (actor: AuthUser): string | null => (isSuper(actor) ? null : actor.organizationId);

  const fail = (
    req: Express.Request & { ip?: string },
    actor: AuthUser,
    action: string,
    e: unknown,
    entityId: string | undefined,
    organizationId: string | null,
  ) =>
    audit.record(prisma, {
      actor,
      action,
      entityType: 'User',
      entityId,
      organizationId,
      result: 'FAILURE',
      details: { code: e instanceof AppError ? e.code : 'INTERNAL' },
      ip: req.ip,
    });

  router.get(
    '/',
    validate({ query: paginationQuery }),
    asyncHandler(async (req, res) => {
      const q = req.valid.query as PaginationQuery;
      const where: Prisma.UserWhereInput = {
        AND: [
          userScope(req.user!),
          q.search
            ? {
                OR: [
                  { email: { contains: q.search, mode: 'insensitive' } },
                  { name: { contains: q.search, mode: 'insensitive' } },
                ],
              }
            : {},
        ],
      };
      const [rows, total] = await Promise.all([
        prisma.user.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { domainMemberships: { select: { domainId: true } } },
          ...pageArgs(q),
        }),
        prisma.user.count({ where }),
      ]);
      const items = rows.map(({ domainMemberships, ...u }) => ({
        ...toPublicUser(u as never),
        domainIds: domainMemberships.map((m) => m.domainId),
      }));
      res.json(toPage(items, total, q));
    }),
  );

  router.get(
    '/:id',
    validate({ params: idParams }),
    asyncHandler(async (req, res) => {
      const { id } = req.valid.params as { id: string };
      const row = await prisma.user.findFirst({
        where: { AND: [{ id }, userScope(req.user!)] },
        include: { domainMemberships: { select: { domainId: true } } },
      });
      if (!row) throw notFound('User not found');
      const { domainMemberships, ...u } = row;
      res.json({ ...toPublicUser(u as never), domainIds: domainMemberships.map((m) => m.domainId) });
    }),
  );

  router.post(
    '/',
    validate({ body: createUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = req.user!;
      const body = req.valid.body as {
        email: string;
        name: string;
        password: string;
        role: Role;
        organizationId?: string;
        domainIds?: string[];
      };
      let auditOrg = initialAuditOrg(actor);
      try {
        let orgId: string;
        if (isSuper(actor)) {
          orgId = body.organizationId ?? actor.organizationId ?? '';
          if (!orgId || !(await prisma.organization.findUnique({ where: { id: orgId } }))) {
            throw validation({ organizationId: 'Organization not found' });
          }
        } else {
          if (!ADMIN_MANAGEABLE.includes(body.role)) throw forbidden('You cannot create users with this role');
          if (body.organizationId && body.organizationId !== actor.organizationId) {
            throw forbidden('You can only create users in your own organization');
          }
          if (!actor.organizationId) throw forbidden('Your account has no organization');
          orgId = actor.organizationId;
        }
        auditOrg = orgId;
        const domainIds = body.domainIds ?? [];
        await assertGrantable(actor, orgId, domainIds);
        const passwordHash = await hashPassword(body.password);
        let created;
        try {
          created = await prisma.user.create({
            data: {
              email: body.email,
              name: body.name,
              role: body.role,
              passwordHash,
              organizationId: orgId,
              domainMemberships: { create: [...new Set(domainIds)].map((domainId) => ({ domainId })) },
            },
          });
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            throw conflict('A user with this email already exists');
          }
          throw e;
        }
        await audit.record(prisma, {
          actor,
          action: 'user.create',
          entityType: 'User',
          entityId: created.id,
          organizationId: orgId,
          result: 'SUCCESS',
          details: { email: created.email, role: created.role, domainIds },
          ip: req.ip,
        });
        res.status(201).json({ ...toPublicUser(created), domainIds: [...new Set(domainIds)] });
      } catch (e) {
        await fail(req, actor, 'user.create', e, undefined, auditOrg);
        throw e;
      }
    }),
  );

  router.put(
    '/:id',
    validate({ params: idParams, body: updateUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = req.user!;
      const { id } = req.valid.params as { id: string };
      const body = req.valid.body as { name?: string; role?: Role; isActive?: boolean; domainIds?: string[] };
      let auditOrg = initialAuditOrg(actor);
      try {
        const target = await loadManagedUser(actor, id);
        auditOrg = target.organizationId;
        if (id === actor.id && (body.isActive === false || (body.role && body.role !== actor.role))) {
          throw conflict('You cannot deactivate yourself or change your own role');
        }
        if (body.role && !isSuper(actor) && !ADMIN_MANAGEABLE.includes(body.role)) {
          throw forbidden('You cannot assign this role');
        }
        if (body.domainIds) {
          if (!target.organizationId) throw validation({ domainIds: 'User has no organization; cannot grant domains' });
          await assertGrantable(actor, target.organizationId, body.domainIds);
        }

        const updated = await prisma.$transaction(async (tx) => {
          const u = await tx.user.update({
            where: { id },
            data: { name: body.name, role: body.role, isActive: body.isActive },
          });
          if (body.isActive === false) {
            await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now() } });
          }
          if (body.domainIds) {
            // Only touch memberships the actor is allowed to manage.
            const scope = await domainScope(prisma, actor);
            await tx.domainMember.deleteMany({ where: { userId: id, domain: scope } });
            const ids = [...new Set(body.domainIds)];
            if (ids.length) {
              await tx.domainMember.createMany({
                data: ids.map((domainId) => ({ userId: id, domainId })),
                skipDuplicates: true,
              });
            }
          }
          return u;
        });
        await audit.record(prisma, {
          actor,
          action: 'user.update',
          entityType: 'User',
          entityId: id,
          organizationId: target.organizationId,
          result: 'SUCCESS',
          details: body,
          ip: req.ip,
        });
        const memberships = await prisma.domainMember.findMany({ where: { userId: id }, select: { domainId: true } });
        res.json({ ...toPublicUser(updated), domainIds: memberships.map((m) => m.domainId) });
      } catch (e) {
        await fail(req, actor, 'user.update', e, id, auditOrg);
        throw e;
      }
    }),
  );

  router.delete(
    '/:id',
    validate({ params: idParams, body: deleteUserSchema }),
    asyncHandler(async (req, res) => {
      const actor = req.user!;
      const { id } = req.valid.params as { id: string };
      const { confirm } = req.valid.body as { confirm?: string };
      let auditOrg = initialAuditOrg(actor);
      try {
        const target = await loadManagedUser(actor, id);
        auditOrg = target.organizationId;
        if (id === actor.id) throw conflict('You cannot delete yourself');
        if (confirm !== target.email) {
          throw new AppError('CONFIRMATION_REQUIRED', 'Type the user email to confirm deletion');
        }
        await prisma.user.delete({ where: { id } });
        await audit.record(prisma, {
          actor,
          action: 'user.delete',
          entityType: 'User',
          entityId: id,
          organizationId: target.organizationId,
          result: 'SUCCESS',
          details: { email: target.email },
          ip: req.ip,
        });
        res.status(204).end();
      } catch (e) {
        await fail(req, actor, 'user.delete', e, id, auditOrg);
        throw e;
      }
    }),
  );

  return router;
}
