import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader, Select } from '../components/Modal';
import { PageState } from '../components/PageState';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';

interface Totals { sent: number; received: number; spam: number; rejected: number }
interface Traffic { totals: Totals | null; series: ({ hour: string } & Totals)[] | null }
interface Mbx {
  top: { address: string; domain: string; usedBytes: string; quotaMiB: number }[];
  perDomain: { domain: string; mailboxes: number; usedBytes: string; quotaMiB: number }[];
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted text-muted-foreground"><tr>{head.map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={head.length} className="px-3 py-6 text-center text-muted-foreground">—</td></tr> : rows.map((r, i) => (
            <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className="px-3 py-2">{c}</td>)}</tr>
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
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.statistics')}>
        <Select value={hours} onChange={(e) => setHours(e.target.value)} aria-label={t('ops.hours')}>
          {[24, 72, 168].map((h) => <option key={h} value={h}>{t('ops.last', { n: h })}</option>)}
        </Select>
      </PageHeader>
      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-2 font-medium">{t('dashboard.traffic')}</h2>
        <PageState loading={tr.isLoading} error={tr.error} empty={!!tr.data && !tr.data.series} emptyText={t('dashboard.unreachable')} onRetry={() => tr.refetch()}>
          {tr.data?.totals && (
            <p className="mb-2 text-sm text-muted-foreground">
              {t('ops.sent')}: {tr.data.totals.sent} · {t('ops.received')}: {tr.data.totals.received} · {t('ops.spam')}: {tr.data.totals.spam} · {t('ops.rejected')}: {tr.data.totals.rejected}
            </p>
          )}
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="hour" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Bar dataKey="sent" fill="#2563eb" />
                <Bar dataKey="received" fill="#16a34a" />
                <Bar dataKey="spam" fill="#d97706" />
                <Bar dataKey="rejected" fill="#dc2626" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </PageState>
      </section>
      <PageState loading={mb.isLoading} error={mb.error} onRetry={() => mb.refetch()}>
        {mb.data && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="space-y-2">
              <h2 className="font-medium">{t('ops.topMailboxes')}</h2>
              <Table head={[t('ops.address'), t('ops.used'), t('ops.quota')]} rows={mb.data.top.map((m) => [m.address, formatBytes(m.usedBytes), m.quotaMiB])} />
            </section>
            <section className="space-y-2">
              <h2 className="font-medium">{t('ops.perDomain')}</h2>
              <Table head={[t('ops.domain'), t('ops.mailboxes'), t('ops.used'), t('ops.quota')]} rows={mb.data.perDomain.map((d) => [d.domain, d.mailboxes, formatBytes(d.usedBytes), d.quotaMiB])} />
            </section>
          </div>
        )}
      </PageState>
    </div>
  );
}
