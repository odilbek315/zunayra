import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageState } from '../components/PageState';
import { Badge, GlassCard, PageHeader, Select } from '../components/ui';
import { api } from '../lib/api';
import { axisProps, gridProps, legendProps, SERIES, tooltipProps } from '../lib/chartTheme';
import { formatBytes } from '../lib/format';

interface Totals { sent: number; received: number; spam: number; rejected: number }
interface Traffic { totals: Totals | null; series: ({ hour: string } & Totals)[] | null }
interface Mbx {
  top: { address: string; domain: string; usedBytes: string; quotaMiB: number }[];
  perDomain: { domain: string; mailboxes: number; usedBytes: string; quotaMiB: number }[];
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-muted-foreground"><tr>{head.map((h) => <th key={h} className="px-5 py-2.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={head.length} className="px-5 py-6 text-center text-muted-foreground">—</td></tr> : rows.map((r, i) => (
            <tr key={i} className="border-t border-border/50 hover:bg-primary/5">{r.map((cell, j) => <td key={j} className="px-5 py-2.5">{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Statistics() {
  const { t } = useTranslation();
  const [hours, setHours] = useState('24');
  const tr = useQuery({ queryKey: ['stat-traffic', hours], queryFn: () => api<Traffic>('/api/statistics/email-traffic', { query: { hours } }) });
  const mb = useQuery({ queryKey: ['stat-mailboxes'], queryFn: () => api<Mbx>('/api/statistics/mailboxes') });
  const series = (tr.data?.series ?? []).map((s) => ({ ...s, hour: s.hour.slice(5, 13).replace('T', ' ') }));
  const totals = tr.data?.totals;
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.statistics')}>
        <Select value={hours} onChange={(e) => setHours(e.target.value)} aria-label={t('ops.hours')}>
          {[24, 72, 168].map((h) => <option key={h} value={h}>{t('ops.last', { n: h })}</option>)}
        </Select>
      </PageHeader>
      <GlassCard
        title={t('dashboard.traffic')}
        actions={totals && (
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="info">{t('ops.sent')}: {totals.sent}</Badge>
            <Badge variant="success">{t('ops.received')}: {totals.received}</Badge>
            <Badge variant="warning">{t('ops.spam')}: {totals.spam}</Badge>
            <Badge variant="danger">{t('ops.rejected')}: {totals.rejected}</Badge>
          </div>
        )}
      >
        <PageState loading={tr.isLoading} error={tr.error} empty={!!tr.data && !tr.data.series} emptyText={t('dashboard.unreachable')} onRetry={() => tr.refetch()}>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="hour" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip {...tooltipProps} />
                <Legend {...legendProps} />
                {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
                  <Bar key={k} dataKey={k} name={t(`ops.${k}`)} fill={SERIES[k]} radius={[4, 4, 0, 0]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </PageState>
      </GlassCard>
      <PageState loading={mb.isLoading} error={mb.error} onRetry={() => mb.refetch()}>
        {mb.data && (
          <div className="grid gap-4 lg:grid-cols-2">
            <GlassCard title={t('ops.topMailboxes')} flush>
              <Table head={[t('ops.address'), t('ops.used'), t('ops.quota')]} rows={mb.data.top.map((m) => [m.address, formatBytes(m.usedBytes), m.quotaMiB])} />
            </GlassCard>
            <GlassCard title={t('ops.perDomain')} flush>
              <Table head={[t('ops.domain'), t('ops.mailboxes'), t('ops.used'), t('ops.quota')]} rows={mb.data.perDomain.map((d) => [d.domain, d.mailboxes, formatBytes(d.usedBytes), d.quotaMiB])} />
            </GlassCard>
          </div>
        )}
      </PageState>
    </div>
  );
}
