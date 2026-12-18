import type { ReactNode } from 'react';
import { cx } from './cx';

export type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
type LegacyTone = 'ok' | 'warn' | 'bad';
const legacy: Record<LegacyTone, BadgeVariant> = { ok: 'success', warn: 'warning', bad: 'danger' };

const styles: Record<BadgeVariant, string> = {
  success: 'bg-success/15 text-success ring-success/30',
  warning: 'bg-warning/15 text-warning ring-warning/30',
  danger: 'bg-destructive/15 text-destructive ring-destructive/30',
  info: 'bg-info/15 text-info ring-info/30',
  neutral: 'bg-muted/70 text-muted-foreground ring-border',
};

export function Badge({
  variant,
  tone,
  children,
}: {
  variant?: BadgeVariant;
  /** @deprecated legacy alias: ok/warn/bad/neutral */
  tone?: LegacyTone | 'neutral';
  children: ReactNode;
}) {
  const v: BadgeVariant = variant ?? (tone ? (tone === 'neutral' ? 'neutral' : legacy[tone]) : 'neutral');
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', styles[v])}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}
