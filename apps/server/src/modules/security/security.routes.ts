import type { PrismaClient } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../../app.js';
import { AppError } from '../../lib/errors.js';
import { asyncHandler, validate } from '../../lib/http.js';
import { MailcowError } from '../../mailcow/errors.js';
import type { MailcowService } from '../../mailcow/service.js';
import { requireAuth } from '../auth/middleware.js';
import { requirePermission } from '../authz/permissions.js';
import { sanitizeLogMessage } from './log-sanitize.js';

const TYPES = ['auth-failures', 'bans', 'spam', 'delivery-errors', 'ratelimited'] as const;
type EventType = (typeof TYPES)[number];

const eventsQuery = z.object({
  type: z.enum(TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

interface SecEvent {
  time: string;
  type: EventType;
  source: string;
  message: string;
}
type Raw = Record<string, unknown>;

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const iso = (v: unknown): string => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : '';
};
const ipIn = (m: string) =>
  /\b(?:rip|ip)=(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]+)/i.exec(m)?.[1] ?? /\[(\d{1,3}(?:\.\d{1,3}){3})\]/.exec(m)?.[1];
const ev = (time: string, type: EventType, source: string, message: string): SecEvent => ({
  time,
  type,
  source,
  message: sanitizeLogMessage(message),
});

const COLLECTORS: Record<EventType, (mc: MailcowService, n: number) => Promise<SecEvent[]>> = {
  'auth-failures': async (mc, n) => {
    const [d, p] = await Promise.allSettled([mc.getLogs('dovecot', n), mc.getLogs('postfix', n)]);
    if (d.status === 'rejected' && p.status === 'rejected') throw d.reason;
    const dovecot = d.status === 'fulfilled' ? d.value.filter((r) => /auth(?:entication)? failed/i.test(str(r.message))) : [];
    const postfix = p.status === 'fulfilled' ? p.value.filter((r) => /SASL (?:LOGIN|PLAIN) authentication failed/i.test(str(r.message))) : [];
    return [
      ...dovecot.map((r) => ev(iso(r.time), 'auth-failures', ipIn(str(r.message)) ?? 'dovecot', str(r.message))),
      ...postfix.map((r) => ev(iso(r.time), 'auth-failures', ipIn(str(r.message)) ?? 'postfix', str(r.message))),
    ];
  },
  bans: async (mc, n) =>
    (await mc.getLogs('netfilter', n))
      .filter((r) => r.priority === 'crit')
      .map((r) => ev(iso(r.time), 'bans', 'netfilter', str(r.message))),
  spam: async (mc, n) =>
    (await mc.getLogs('rspamd-history', n))
      .filter((r) => r.action !== undefined && r.action !== 'no action')
      .map((r: Raw) =>
        ev(
          iso(r.unix_time),
          'spam',
          str(r.ip) || 'rspamd',
          `${str(r.action)} score=${str(r.score)} from ${str(r.sender_smtp)} to ${Array.isArray(r.rcpt_smtp) ? r.rcpt_smtp.join(',') : ''}`,
        ),
      ),
  'delivery-errors': async (mc, n) =>
    (await mc.getLogs('postfix', n))
      .filter((r) => /status=(bounced|deferred)\b/.test(str(r.message)))
      .map((r) => ev(iso(r.time), 'delivery-errors', str(r.program) || 'postfix', str(r.message))),
  ratelimited: async (mc, n) =>
    (await mc.getLogs('ratelimited', n)).map((r) =>
      ev(iso(r.time), 'ratelimited', str(r.ip) || 'ratelimited', `${str(r.message)} (${str(r.rl_name)} ${str(r.rl_info)}) from ${str(r.from)} to ${str(r.rcpt)}`),
    ),
};

export function createSecurityRouter(deps: AppDeps & { prisma: PrismaClient }): Router {
  const { config, prisma, mailcow } = deps;
  const router = Router();
  router.use(requireAuth(prisma, config), requirePermission('security:read'));

  const need = (): MailcowService => {
    if (!mailcow) throw new MailcowError('UNREACHABLE');
    return mailcow;
  };

  router.get(
    '/events',
    validate({ query: eventsQuery }),
    asyncHandler(async (req, res) => {
      const q = req.valid.query as z.infer<typeof eventsQuery>;
      const mc = need();
      const types = q.type ? [q.type] : [...TYPES];
      const results = await Promise.allSettled(types.map((t) => COLLECTORS[t](mc, q.limit)));
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length === results.length) {
        const reason = (failed[0] as PromiseRejectedResult).reason;
        throw reason instanceof AppError ? reason : new MailcowError('UNREACHABLE');
      }
      const events = results
        .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
        .sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
        .slice(0, q.limit);
      res.json({ events, partial: failed.length > 0 });
    }),
  );

  router.get(
    '/fail2ban',
    asyncHandler(async (_req, res) => {
      const f = (await need().getFail2ban()) as Raw;
      const bans = Array.isArray(f.active_bans) ? (f.active_bans as Raw[]) : [];
      const list = (v: unknown) => str(v).split(/[\s,]+/).filter(Boolean).length;
      res.json({
        activeBans: bans.map((b) => ({
          ip: str(b.ip),
          network: str(b.network),
          bannedUntil: iso(b.banned_until) || null,
          queuedForUnban: Boolean(b.queued_for_unban),
        })),
        settings: {
          banTime: f.ban_time ?? null,
          banTimeIncrement: f.ban_time_increment ?? null,
          maxBanTime: f.max_ban_time ?? null,
          maxAttempts: f.max_attempts ?? null,
          retryWindow: f.retry_window ?? null,
          netbanIpv4: f.netban_ipv4 ?? null,
          netbanIpv6: f.netban_ipv6 ?? null,
          permanentBans: Array.isArray(f.perm_bans) ? f.perm_bans.length : 0,
          whitelistEntries: list(f.whitelist),
          blacklistEntries: list(f.blacklist),
        },
      });
    }),
  );

  return router;
}
