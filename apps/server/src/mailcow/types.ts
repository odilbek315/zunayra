export type McActive = 0 | 1 | 2;

export interface MailcowMessage {
  type: string;
  log?: unknown[];
  msg?: unknown;
}

export interface McDomain {
  name: string;
  description: string;
  active: boolean;
  maxMailboxes: number;
  maxAliases: number;
  mailboxCount: number;
  aliasCount: number;
  maxQuotaBytes: number;
  defaultMailboxQuotaBytes: number;
  maxMailboxQuotaBytes: number;
  usedBytes: number;
  createdAt: Date | null;
}

export interface McDomainInput {
  name: string;
  description?: string;
  active?: boolean;
  maxMailboxes?: number;
  maxAliases?: number;
  totalQuotaMiB?: number;
  defaultMailboxQuotaMiB?: number;
  maxMailboxQuotaMiB?: number;
}

export interface McMailbox {
  address: string;
  localPart: string;
  domain: string;
  name: string;
  quotaBytes: number;
  usedBytes: number;
  messages: number;
  active: McActive;
  createdAt: Date | null;
  lastLogin: { imap: Date | null; smtp: Date | null; sogo: Date | null };
}

export interface McAlias {
  id: number;
  address: string;
  domain: string;
  goto: string[];
  active: boolean;
  groupId: number | null;
  createdAt: Date | null;
}

export interface McContainer {
  name: string;
  state: string;
  startedAt: Date | null;
  image: string;
}

export interface McVmail {
  disk: string;
  used: string;
  total: string;
  usedPercent: number;
}

export type McLogType =
  | 'postfix'
  | 'dovecot'
  | 'sogo'
  | 'rspamd-history'
  | 'api'
  | 'ratelimited'
  | 'netfilter'
  | 'acme'
  | 'autodiscover'
  | 'cron'
  | 'sasl'
  | 'ui'
  | 'watchdog';
