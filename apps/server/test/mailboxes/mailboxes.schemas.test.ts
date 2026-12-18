import { describe, expect, it } from 'vitest';
import { createMailboxSchema, localPart, mailboxPassword, updateMailboxSchema } from '../../src/modules/mailboxes/mailboxes.schemas.js';

describe('localPart', () => {
  it('trims and lowercases', () => expect(localPart.parse(' John.Doe ')).toBe('john.doe'));
  it.each(['a..b', '.a', 'a.', '', 'a b', 'a@b', 'x'.repeat(65)])('rejects %j', (v) => {
    expect(localPart.safeParse(v).success).toBe(false);
  });
});

describe('mailboxPassword', () => {
  it('accepts letter+digit, 10+ chars', () => expect(mailboxPassword.safeParse('abcdefghi1').success).toBe(true));
  it.each(['abcdefghij', '1234567890', 'abc123', 'a1'.repeat(65)])('rejects %j', (v) => {
    expect(mailboxPassword.safeParse(v).success).toBe(false);
  });
  it('issue messages never contain the input', () => {
    const r = mailboxPassword.safeParse('SecretValueNoDigit');
    expect(JSON.stringify(r.error?.issues)).not.toContain('SecretValueNoDigit');
  });
});

describe('createMailboxSchema', () => {
  const ok = { domainId: 'd1', localPart: 'Info', displayName: ' Info ', password: 'abcdefghi1' };
  it('normalizes and leaves quota optional', () => {
    expect(createMailboxSchema.parse(ok)).toMatchObject({ localPart: 'info', displayName: 'Info' });
  });
  it('rejects empty displayName and bad quota', () => {
    expect(createMailboxSchema.safeParse({ ...ok, displayName: ' ' }).success).toBe(false);
    expect(createMailboxSchema.safeParse({ ...ok, quotaMiB: 0 }).success).toBe(false);
  });
});

describe('updateMailboxSchema', () => {
  it('requires a change and a valid status', () => {
    expect(updateMailboxSchema.safeParse({}).success).toBe(false);
    expect(updateMailboxSchema.safeParse({ status: 'BOGUS' }).success).toBe(false);
    expect(updateMailboxSchema.safeParse({ status: 'LOGIN_DISABLED' }).success).toBe(true);
  });
});
