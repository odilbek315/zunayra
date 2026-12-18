import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Optional header title; with `actions` renders a header row. */
  title?: ReactNode;
  actions?: ReactNode;
  /** Stronger blur/opacity (modals, popovers). */
  strong?: boolean;
  /** Remove body padding (tables). */
  flush?: boolean;
}

export function GlassCard({ title, actions, strong, flush, className, children, ...p }: Props) {
  return (
    <section className={cx(strong ? 'glass-strong' : 'glass', 'rounded-glass', className)} {...p}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-border/50 px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? '' : 'p-5'}>{children}</div>
    </section>
  );
}
