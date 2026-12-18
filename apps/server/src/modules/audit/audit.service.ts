import type { AuditResult, Prisma, PrismaClient } from '@prisma/client';

export interface AuditActor {
  id: string;
  email: string;
  organizationId?: string | null;
}

export interface AuditInput {
  actor: AuditActor | null;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  organizationId?: string | null;
  result: AuditResult;
  details?: Record<string, unknown>;
  ip?: string | null;
}

const SENSITIVE = /pass|secret|token|key/i;

function sanitize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !SENSITIVE.test(k))
        .map(([k, v]) => [k, sanitize(v)]),
    );
  }
  return value;
}

export async function record(prisma: PrismaClient, input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: input.actor?.id ?? null,
        actorEmail: input.actor?.email ?? input.actorEmail ?? 'unknown',
        organizationId: input.organizationId !== undefined ? input.organizationId : (input.actor?.organizationId ?? null),
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        result: input.result,
        details: input.details ? (sanitize(input.details) as Prisma.InputJsonValue) : undefined,
        ip: input.ip ?? null,
      },
    });
  } catch (err) {
    console.error('audit write failed', err instanceof Error ? err.message : err);
  }
}

export const audit = { record };
