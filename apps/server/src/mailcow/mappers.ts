import type { McActive, McAlias, McContainer, McDomain, McMailbox, McVmail } from './types.js';

export const MIB = 1024 * 1024;
export const mibToBytes = (mib: number): number => mib * MIB;

type Raw = Record<string, unknown>;

const num = (v: unknown, fallback = 0): number => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** `YYYY-MM-DD hh:mm:ss` (server time, treated as UTC) -> Date. */
export function parseDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Unix seconds, 0 = never. */
function unixDate(v: unknown): Date | null {
  const n = num(v);
  return n > 0 ? new Date(n * 1000) : null;
}

const flag = (v: unknown): boolean => num(v) === 1;

export function toDomain(r: Raw): McDomain {
  return {
    name: str(r.domain_name),
    description: str(r.description),
    active: flag(r.active_int ?? r.active),
    maxMailboxes: num(r.max_num_mboxes_for_domain),
    maxAliases: num(r.max_num_aliases_for_domain),
    mailboxCount: num(r.mboxes_in_domain),
    aliasCount: num(r.aliases_in_domain),
    maxQuotaBytes: num(r.max_quota_for_domain),
    defaultMailboxQuotaBytes: num(r.def_quota_for_mbox),
    maxMailboxQuotaBytes: num(r.max_quota_for_mbox),
    usedBytes: num(r.quota_used_in_domain),
    createdAt: parseDate(r.created),
  };
}

export function toMailbox(r: Raw): McMailbox {
  const active = num(r.active_int ?? r.active, 1);
  return {
    address: str(r.username),
    localPart: str(r.local_part),
    domain: str(r.domain),
    name: str(r.name),
    quotaBytes: num(r.quota),
    usedBytes: num(r.quota_used),
    messages: num(r.messages),
    active: (active === 0 || active === 2 ? active : 1) as McActive,
    createdAt: parseDate(r.created),
    lastLogin: {
      imap: unixDate(r.last_imap_login),
      smtp: unixDate(r.last_smtp_login),
      sogo: unixDate(r.last_sogo_login),
    },
  };
}

export function toAlias(r: Raw): McAlias {
  const gid = r.group_id;
  return {
    id: num(r.id),
    address: str(r.address),
    domain: str(r.domain),
    goto: str(r.goto)
      .split(/[\s,;]+/)
      .filter(Boolean),
    active: flag(r.active_int ?? r.active),
    groupId: gid === null || gid === undefined || gid === '' ? null : num(gid),
    createdAt: parseDate(r.created),
  };
}

export function toContainer(name: string, r: Raw): McContainer {
  return {
    name: str(r.container) || name,
    state: str(r.state),
    startedAt: parseDate(r.started_at),
    image: str(r.image),
  };
}

export function toVmail(r: Raw): McVmail {
  return {
    disk: str(r.disk),
    used: str(r.used),
    total: str(r.total),
    usedPercent: num(str(r.used_percent).replace('%', '')),
  };
}

/** A non-empty plain object, or null for anything else ({}, [], null, scalars). */
export function asRecord(v: unknown): Raw | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  return Object.keys(v).length === 0 ? null : (v as Raw);
}
