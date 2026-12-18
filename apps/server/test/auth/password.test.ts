import { describe, expect, it } from 'vitest';
import { hashPassword, passwordPolicy, verifyPassword } from '../../src/modules/auth/password.js';

describe('password', () => {
  it('hashes (argon2id) and verifies', async () => {
    const h = await hashPassword('CorrectHorse123');
    expect(h).not.toBe('CorrectHorse123');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(h, 'CorrectHorse123')).toBe(true);
    expect(await verifyPassword(h, 'wrong-password-1')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });

  it('policy rejects weak passwords and accepts a good one', () => {
    expect(passwordPolicy.safeParse('short1').success).toBe(false);
    expect(passwordPolicy.safeParse('allletterslong').success).toBe(false);
    expect(passwordPolicy.safeParse('123456789012').success).toBe(false);
    expect(passwordPolicy.safeParse('a1'.repeat(65)).success).toBe(false);
    expect(passwordPolicy.safeParse('CorrectHorse123').success).toBe(true);
  });
});
