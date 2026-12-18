import { describe, expect, it } from 'vitest';
import en from './en.json';
import uz from './uz.json';

const keys = (o: Record<string, unknown>, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`],
  );
const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();

describe('uz.json', () => {
  it('has the same keys as en.json', () => {
    expect(keys(uz).sort()).toEqual(keys(en).sort());
  });
  it('keeps placeholders', () => {
    const flat = (o: Record<string, unknown>): Record<string, string> =>
      Object.fromEntries(keys(o).map((k) => [k, k.split('.').reduce<any>((a, c) => a[c], o)]));
    const e = flat(en), u = flat(uz);
    for (const k of Object.keys(e)) expect(ph(u[k]!)).toBe(ph(e[k]!));
  });
});
