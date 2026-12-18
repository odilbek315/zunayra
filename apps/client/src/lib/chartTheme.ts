import type { CSSProperties } from 'react';

export const c = (v: string, a?: number) => `hsl(var(--${v})${a !== undefined ? ` / ${a}` : ''})`;
export const SERIES = {
  sent: c('primary'),
  received: c('success'),
  spam: c('warning'),
  rejected: c('destructive'),
} as const;
export const axisProps = { stroke: c('muted-foreground'), tick: { fill: c('muted-foreground'), fontSize: 12 }, tickLine: false, axisLine: false } as const;
export const gridProps = { stroke: c('border', 0.5), strokeDasharray: '3 3', vertical: false } as const;
export const tooltipProps = {
  contentStyle: {
    background: c('card', 0.92),
    border: `1px solid ${c('border')}`,
    borderRadius: 12,
    color: c('foreground'),
    backdropFilter: 'blur(12px)',
    fontSize: 12,
  } as CSSProperties,
  labelStyle: { color: c('foreground'), fontWeight: 600 } as CSSProperties,
  itemStyle: { color: c('foreground') } as CSSProperties,
  cursor: { stroke: c('border'), fill: c('primary', 0.08) },
};
export const legendProps = { wrapperStyle: { fontSize: 12, color: c('muted-foreground') } as CSSProperties };
