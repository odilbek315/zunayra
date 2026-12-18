import type { Logger } from 'pino';
import { MailcowError, type MailcowErrorCode } from './errors.js';
import type { MailcowMessage } from './types.js';

export type MailcowState = 'connected' | 'degraded' | 'down' | 'unknown';

export interface MailcowStatus {
  state: MailcowState;
  lastSuccessAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
}

export interface MailcowClientOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  retries: number;
  logger: Logger;
  /** Backoff base in ms; delay = base * 2^attempt. */
  retryBaseMs?: number;
  fetchImpl?: typeof fetch;
}

class RetryableError extends MailcowError {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class MailcowClient {
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly retryBaseMs: number;
  private lastSuccessAt: Date | null = null;
  private lastError: string | null = null;
  private failures = 0;
  private everSucceeded = false;

  constructor(private readonly opts: MailcowClientOptions) {
    this.apiBase = `${opts.baseUrl.replace(/\/+$/, '')}/api/v1/`;
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.retryBaseMs = opts.retryBaseMs ?? 200;
  }

  async get<T>(path: string): Promise<T> {
    const started = Date.now();
    let attempt = 0;
    for (;;) {
      try {
        const body = await this.once<T>('GET', path);
        this.ok();
        this.logCall('get', path, started, 'ok');
        return body;
      } catch (err) {
        const e = err instanceof MailcowError ? err : new MailcowError('UNREACHABLE');
        if (e.mailcowCode === 'REJECTED') {
          this.ok(); // Mailcow answered; the request itself was refused
          this.logCall('get', path, started, 'rejected');
          throw e;
        }
        if (err instanceof RetryableError && attempt < this.opts.retries) {
          await sleep(this.retryBaseMs * 2 ** attempt);
          attempt++;
          continue;
        }
        this.fail(e, 'get', path, started);
        throw e;
      }
    }
  }

  async getList<T>(path: string): Promise<T[]> {
    const body = await this.get<unknown>(path);
    if (body === null || body === undefined) return [];
    if (Array.isArray(body)) return body as T[];
    if (typeof body === 'object') return Object.values(body as Record<string, T>);
    return [];
  }

  /** POST add/edit/delete. Never retried: a retry could double-apply a write. */
  async write(op: 'add' | 'edit' | 'delete', resource: string, body: unknown): Promise<MailcowMessage[]> {
    const path = `${op}/${resource}`;
    const started = Date.now();
    try {
      const raw = await this.once<unknown>('POST', path, body);
      const messages = normalizeMessages(raw);
      this.ok(); // transport worked, even if Mailcow refused the operation
      const bad = messages.find((m) => m.type === 'danger' || m.type === 'error');
      if (bad) {
        this.logCall(op, path, started, 'rejected');
        throw new MailcowError('REJECTED', firstMsgKey(bad.msg));
      }
      this.logCall(op, path, started, 'ok');
      return messages;
    } catch (err) {
      if (err instanceof MailcowError && err.mailcowCode === 'REJECTED') throw err;
      const e = err instanceof MailcowError ? err : new MailcowError('UNREACHABLE');
      this.fail(e, op, path, started);
      throw e;
    }
  }

  status(): MailcowStatus {
    let state: MailcowState;
    if (this.failures >= 3) state = 'down';
    else if (this.failures >= 1) state = 'degraded';
    else state = this.everSucceeded ? 'connected' : 'unknown';
    return {
      state,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      consecutiveFailures: this.failures,
    };
  }

  private ok(): void {
    this.everSucceeded = true;
    this.failures = 0;
    this.lastSuccessAt = new Date();
    this.lastError = null;
  }

  private fail(e: MailcowError, op: string, path: string, started: number): void {
    this.failures++;
    this.lastError = e.mailcowCode;
    this.logCall(op, path, started, e.mailcowCode.toLowerCase());
    if (e.mailcowCode === 'TIMEOUT' || e.mailcowCode === 'UNREACHABLE' || e.mailcowCode === 'BAD_RESPONSE') {
      this.opts.logger.warn({ op, path, code: e.mailcowCode, cause: e.internalDetail }, 'mailcow request failed');
    }
    if (e.mailcowCode === 'AUTH') {
      this.opts.logger.error({ op, path }, 'Mailcow rejected the API key: check MAILCOW_API_KEY');
    }
  }

  // The body is deliberately never logged (mailbox writes carry passwords); nor is the key.
  private logCall(op: string, path: string, started: number, outcome: string): void {
    this.opts.logger.debug({ op, path, ms: Date.now() - started, outcome }, 'mailcow call');
  }

  /** One HTTP attempt. Throws RetryableError for network/timeout/5xx. */
  private async once<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const url = this.apiBase + path.replace(/^\/+/, '');
    const headers: Record<string, string> = { 'X-API-Key': this.opts.apiKey, Accept: 'application/json' };
    let payload: string | undefined;
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res: Response;
    let text: string;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      text = await res.text();
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      const code: MailcowErrorCode = name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'UNREACHABLE';
      const detail = code === 'TIMEOUT' ? 'timeout' : causeCode(err);
      throw method === 'GET' ? new RetryableError(code, undefined, detail) : new MailcowError(code, undefined, detail);
    }
    if (res.status === 401 || res.status === 403) throw new MailcowError('AUTH');
    if (res.status >= 500) {
      const d = `http_${res.status}`;
      throw method === 'GET' ? new RetryableError('BAD_RESPONSE', undefined, d) : new MailcowError('BAD_RESPONSE', undefined, d);
    }
    if (res.status >= 400) throw new MailcowError('BAD_RESPONSE', undefined, `http_${res.status}`);
    if (text.trim() === '') return null as T;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new MailcowError('BAD_RESPONSE', undefined, 'invalid_json');
    }
    // Mailcow reports some failures as a 200 body like {type:'error'|'danger', msg}; never treat it as data.
    if (method === 'GET' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const t = (parsed as { type?: unknown }).type;
      if (t === 'danger') throw new MailcowError('REJECTED', firstMsgKey((parsed as { msg?: unknown }).msg));
      if (t === 'error') throw new MailcowError('BAD_RESPONSE', undefined, 'error_body');
    }
    return parsed as T;
  }
}

function normalizeMessages(raw: unknown): MailcowMessage[] {
  const list = Array.isArray(raw) ? raw : [raw];
  const out: MailcowMessage[] = [];
  for (const m of list) {
    if (m && typeof m === 'object' && typeof (m as { type?: unknown }).type === 'string') {
      out.push(m as MailcowMessage);
    } else {
      throw new MailcowError('BAD_RESPONSE');
    }
  }
  return out;
}

/** `msg` is either a language key or `[langKey, ...placeholders]`. */
function firstMsgKey(msg: unknown): string | undefined {
  if (typeof msg === 'string') return msg;
  if (Array.isArray(msg) && typeof msg[0] === 'string') return msg[0];
  return undefined;
}

/** Sanitized network error code such as ECONNREFUSED; never the message (may hold URL or credentials). */
function causeCode(err: unknown): string {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const c = e?.cause?.code ?? e?.code;
  return typeof c === 'string' && /^[A-Z0-9_]{3,40}$/.test(c) ? c : 'network_error';
}
