import { describe, expect, it } from 'vitest';
import { assertSafeTestUrl } from './setup/reset-test-db.js';

const dev = 'postgresql://u:p@localhost:5432/zunayra_dev';

describe('assertSafeTestUrl', () => {
  it('accepts a *_test database distinct from dev', () => {
    const t = 'postgresql://u:p@localhost:5432/zunayra_test';
    expect(assertSafeTestUrl(t, dev)).toBe(t);
  });
  it('throws when name does not end with _test', () => {
    expect(() => assertSafeTestUrl('postgresql://u:p@localhost:5432/zunayra_dev', dev)).toThrow(/_test/);
  });
  it('throws when equal to the dev database', () => {
    const same = 'postgresql://u:p@localhost:5432/x_test';
    expect(() => assertSafeTestUrl(same, same)).toThrow(/equals DATABASE_URL/);
  });
  it('throws when unset', () => {
    expect(() => assertSafeTestUrl(undefined, dev)).toThrow(/not set/);
  });
});
