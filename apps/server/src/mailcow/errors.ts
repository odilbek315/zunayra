import { AppError, type ErrorCode } from '../lib/errors.js';

export type MailcowErrorCode = 'TIMEOUT' | 'UNREACHABLE' | 'AUTH' | 'REJECTED' | 'BAD_RESPONSE';

/** Mailcow message keys that mean "the thing already exists". */
const CONFLICT_KEYS = new Set(['domain_exists', 'object_exists', 'is_alias_or_mailbox']);

function toApiCode(mailcowCode: MailcowErrorCode, mailcowMessage?: string): ErrorCode {
  if (mailcowCode !== 'REJECTED') return 'MAILCOW_UNAVAILABLE';
  return mailcowMessage && CONFLICT_KEYS.has(mailcowMessage) ? 'CONFLICT' : 'MAILCOW_REJECTED';
}

function publicMessage(mailcowCode: MailcowErrorCode, mailcowMessage?: string): string {
  if (mailcowCode === 'REJECTED') {
    return mailcowMessage ? `Mailcow rejected the request: ${mailcowMessage}` : 'Mailcow rejected the request';
  }
  return 'Mail server is temporarily unavailable';
}

/**
 * Failure talking to Mailcow. Renders through the normal AppError envelope.
 * The public message never contains the API key or the base URL.
 */
export class MailcowError extends AppError {
  constructor(
    readonly mailcowCode: MailcowErrorCode,
    readonly mailcowMessage?: string,
    readonly internalDetail?: string,
  ) {
    super(toApiCode(mailcowCode, mailcowMessage), publicMessage(mailcowCode, mailcowMessage), mailcowMessage ? { mailcowMessage } : undefined);
    this.name = 'MailcowError';
  }
}
