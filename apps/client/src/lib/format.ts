/** Format a byte count (number or numeric string, as the API sends usedBytes) for humans. */
export function formatBytes(value: number | string | bigint | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

import i18n from '../i18n';

const locale = () => (i18n.resolvedLanguage === 'uz' ? 'uz-UZ' : 'en-US');

/** Locale-aware date+time (current UI language). */
export function formatDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
export function formatDate(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(d);
}
export const formatNumber = (n: number) => new Intl.NumberFormat(locale()).format(n);

/** Translate an API enum value (role, status, ...); falls back to the raw value. */
export const te = (kind: string, v: string | null | undefined): string => (v ? i18n.t(`enum.${kind}.${v}`, { defaultValue: v }) : '');
