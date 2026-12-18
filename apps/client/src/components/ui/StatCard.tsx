import { TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { GlassCard } from './GlassCard';

export function StatCard({
  label,
  value,
  icon: Icon,
  trend,
  hint,
}: {
  label: string;
  value: ReactNode;
  icon?: LucideIcon;
  /** Percentage change; positive is up. */
  trend?: number;
  hint?: string;
}) {
  return (
    <GlassCard>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 truncate font-display text-3xl font-bold tracking-tight">{value}</p>
        </div>
        {Icon && (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-primary/15 text-primary">
            <Icon size={20} aria-hidden="true" />
          </span>
        )}
      </div>
      {(trend !== undefined || hint) && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          {trend !== undefined && (
            <span className={`inline-flex items-center gap-1 font-medium ${trend >= 0 ? 'text-success' : 'text-destructive'}`}>
              {trend >= 0 ? <TrendingUp size={14} aria-hidden="true" /> : <TrendingDown size={14} aria-hidden="true" />}
              {Math.abs(trend)}%
            </span>
          )}
          {hint}
        </p>
      )}
    </GlassCard>
  );
}
