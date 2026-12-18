import type { MailcowClient } from './client.js';
import { MailcowError } from './errors.js';
import { asRecord, toAlias, toContainer, toDomain, toMailbox, toVmail } from './mappers.js';
import type {
  McActive,
  McAlias,
  McContainer,
  McDomain,
  McDomainInput,
  McLogType,
  McMailbox,
  McVmail,
} from './types.js';

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;

export class MailcowService {
  constructor(private readonly client: MailcowClient) {}

  status() {
    return this.client.status();
  }

  // ---- domains ----

  async listDomains(): Promise<McDomain[]> {
    return (await this.client.getList<Raw>('get/domain/all')).map(toDomain);
  }

  async getDomain(name: string): Promise<McDomain | null> {
    const r = asRecord(await this.client.get<unknown>(`get/domain/${enc(name)}`));
    if (!r) return null;
    const d = toDomain(r);
    // An alias-domain name returns its target: only accept an exact match.
    return d.name.toLowerCase() === name.toLowerCase() ? d : null;
  }

  async addDomain(i: McDomainInput): Promise<void> {
    await this.client.write('add', 'domain', {
      domain: i.name,
      ...domainAttrs(i),
      dkim_selector: 'dkim',
      key_size: 2048,
      restart_sogo: 1, // SOGo only sees a new domain after a restart
    });
  }

  async editDomain(name: string, p: Partial<McDomainInput>): Promise<void> {
    await this.client.write('edit', 'domain', { items: [name], attr: domainAttrs(p) });
  }

  async deleteDomain(name: string): Promise<void> {
    await this.client.write('delete', 'domain', [name]);
  }

  // ---- mailboxes ----

  async listMailboxes(domain: string): Promise<McMailbox[]> {
    // get/mailbox/all/{unknown} returns EVERY mailbox: validate the domain first.
    if (!(await this.getDomain(domain))) return [];
    const want = domain.toLowerCase();
    return (await this.client.getList<Raw>(`get/mailbox/all/${enc(domain)}`))
      .map(toMailbox)
      .filter((m) => m.domain.toLowerCase() === want);
  }

  async getMailbox(address: string): Promise<McMailbox | null> {
    const r = asRecord(await this.client.get<unknown>(`get/mailbox/${enc(address)}`));
    if (!r) return null;
    const m = toMailbox(r);
    return m.address.toLowerCase() === address.toLowerCase() ? m : null;
  }

  async addMailbox(i: {
    localPart: string;
    domain: string;
    name: string;
    password: string;
    quotaMiB: number;
    active: McActive;
  }): Promise<void> {
    await this.client.write('add', 'mailbox', {
      local_part: i.localPart,
      domain: i.domain,
      name: i.name,
      password: i.password,
      password2: i.password,
      quota: i.quotaMiB,
      active: i.active,
    });
  }

  async editMailbox(
    address: string,
    p: { name?: string; quotaMiB?: number; password?: string; active?: McActive },
  ): Promise<void> {
    const attr: Raw = {};
    if (p.name !== undefined) attr.name = p.name;
    if (p.quotaMiB !== undefined) attr.quota = p.quotaMiB;
    if (p.active !== undefined) attr.active = p.active;
    if (p.password !== undefined) {
      attr.password = p.password;
      attr.password2 = p.password;
    }
    await this.client.write('edit', 'mailbox', { items: [address], attr });
  }

  async deleteMailbox(address: string): Promise<void> {
    await this.client.write('delete', 'mailbox', [address]);
  }

  // ---- aliases ----

  async listAliases(domain: string): Promise<McAlias[]> {
    if (!(await this.getDomain(domain))) return [];
    const want = domain.toLowerCase();
    return (await this.client.getList<Raw>(`get/alias/all/${enc(domain)}`))
      .map(toAlias)
      .filter((a) => a.domain.toLowerCase() === want);
  }

  async getAlias(idOrAddress: number | string): Promise<McAlias | null> {
    const key = String(idOrAddress).toLowerCase();
    const r = asRecord(await this.client.get<unknown>(`get/alias/${enc(String(idOrAddress))}`));
    if (!r) return null;
    const a = toAlias(r);
    const matches = /^\d+$/.test(key) ? a.id === Number(key) : a.address.toLowerCase() === key;
    return matches ? a : null;
  }

  async addAlias(i: { address: string; goto: string[]; active: boolean; publicComment?: string }): Promise<McAlias> {
    const body: Raw = { address: i.address, goto: i.goto.join(','), active: i.active ? 1 : 0 };
    if (i.publicComment !== undefined) body.public_comment = i.publicComment;
    await this.client.write('add', 'alias', body);
    const created = await this.getAlias(i.address);
    if (!created) throw new MailcowError('BAD_RESPONSE');
    return created;
  }

  async editAlias(id: number, p: { goto?: string[]; active?: boolean; publicComment?: string }): Promise<void> {
    const attr: Raw = {};
    if (p.goto !== undefined) attr.goto = p.goto.join(',');
    if (p.active !== undefined) attr.active = p.active ? 1 : 0;
    if (p.publicComment !== undefined) attr.public_comment = p.publicComment;
    await this.client.write('edit', 'alias', { items: [id], attr });
  }

  async deleteAlias(id: number): Promise<void> {
    await this.client.write('delete', 'alias', [id]);
  }

  // ---- DKIM ----

  async getDkim(domain: string): Promise<{ selector: string; txt: string } | null> {
    const r = asRecord(await this.client.get<unknown>(`get/dkim/${enc(domain)}`));
    if (!r) return null;
    const { dkim_selector, dkim_txt } = r;
    if (typeof dkim_selector !== 'string' || typeof dkim_txt !== 'string') return null;
    return { selector: dkim_selector, txt: dkim_txt };
  }

  // ---- status / monitoring ----

  async getContainers(): Promise<McContainer[]> {
    const r = await this.client.get<Record<string, Raw> | null>('get/status/containers');
    if (!r || typeof r !== 'object') return [];
    return Object.entries(r).map(([name, v]) => toContainer(name, v));
  }

  async getVmail(): Promise<McVmail> {
    return toVmail(await this.object('get/status/vmail'));
  }

  async getVersion(): Promise<string> {
    const r = await this.object('get/status/version');
    if (typeof r.version !== 'string') throw new MailcowError('BAD_RESPONSE');
    return r.version;
  }

  getHost(): Promise<Raw> {
    return this.object('get/status/host');
  }

  getLogs(type: McLogType, count: number): Promise<Raw[]> {
    const n = Number.isInteger(count) && count >= 1 ? count : 1;
    return this.client.getList<Raw>(`get/logs/${type}/${n}`);
  }

  /** Entries `from`..`to` (1 = newest, inclusive): the documented `from-to` form. */
  getLogsRange(type: McLogType, from: number, to: number): Promise<Raw[]> {
    const a = Math.max(1, Math.floor(from));
    const b = Math.max(a, Math.floor(to));
    return this.client.getList<Raw>(`get/logs/${type}/${a}-${b}`);
  }

  getRspamdStats(): Promise<Raw> {
    return this.object('get/logs/rspamd-stats');
  }

  getMailQueue(): Promise<Raw[]> {
    return this.client.getList<Raw>('get/mailq/all');
  }

  getFail2ban(): Promise<Raw> {
    return this.object('get/fail2ban');
  }

  /** A single-object read: anything that is not a plain object is a bad response. */
  private async object(path: string): Promise<Raw> {
    const r = await this.client.get<unknown>(path);
    if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new MailcowError('BAD_RESPONSE');
    return r as Raw;
  }
}

/** Quotas go out in MiB; Mailcow returns bytes on reads. */
function domainAttrs(i: Partial<McDomainInput>): Raw {
  const a: Raw = {};
  if (i.description !== undefined) a.description = i.description;
  if (i.active !== undefined) a.active = i.active ? 1 : 0;
  if (i.maxMailboxes !== undefined) a.mailboxes = i.maxMailboxes;
  if (i.maxAliases !== undefined) a.aliases = i.maxAliases;
  if (i.totalQuotaMiB !== undefined) a.quota = i.totalQuotaMiB;
  if (i.defaultMailboxQuotaMiB !== undefined) a.defquota = i.defaultMailboxQuotaMiB;
  if (i.maxMailboxQuotaMiB !== undefined) a.maxquota = i.maxMailboxQuotaMiB;
  return a;
}
