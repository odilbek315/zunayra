import { describe, expect, it } from 'vitest';
import { sanitizeLogMessage } from '../../src/modules/security/log-sanitize.js';

describe('sanitizeLogMessage', () => {
  it.each([
    ['login failed user=a password=secret', 'secret'],
    ['x pass=hunter2 y', 'hunter2'],
    ['sasl_password=topsecret', 'topsecret'],
    ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
    ['password="two words"', 'words'],
    ['curl -H "Authorization: Bearer abc.def.ghi"', 'abc.def.ghi'],
  ])('redacts %s', (input, leaked) => {
    const out = sanitizeLogMessage(input);
    expect(out).not.toContain(leaked);
    expect(out).toContain('[redacted]');
  });
  it('keeps unrelated text', () => {
    expect(sanitizeLogMessage('connect from mock.example[192.0.2.10]')).toBe('connect from mock.example[192.0.2.10]');
  });
  it('truncates to 500 chars', () => {
    expect(sanitizeLogMessage('a'.repeat(900))).toHaveLength(500);
  });
});
