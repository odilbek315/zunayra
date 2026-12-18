import { describe, expect, it } from 'vitest';
import { formatBytes } from './format';

describe('formatBytes', () => {
  it('formats units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes('1073741824')).toBe('1.0 GB');
    expect(formatBytes(50 * 1024 ** 2)).toBe('50 MB');
  });
  it('handles empty/invalid', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes('abc')).toBe('—');
  });
});
