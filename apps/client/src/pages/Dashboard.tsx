import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader } from '../components/Modal';
import { PageState } from '../components/PageState';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';

interface Totals { sent: number; received: number; spam: number; rejected: number }
interface Overview {
  domains: number;
  mailboxes: { total: number; active: number; disabled: number };
  aliases: number;
  storage: { quotaMiBTotal: number; usedBytesTotal: string };
  queue: { total: number; deferred: number } | null;
  traffic24h: Totals | null;
  failedDeliveries: number | null;
  mailcowStatus: 'ok' | 'unavailable';
}
interface Traffic {
  totals: Totals | null;
  series: ({ hour: string } & Totals)[] | null;
  mailcowStatus: 'ok' | 'unavailable';
}

function Card({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold">{value}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function Dashboard() {
  const { t } = useTranslation();
  const ov = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/api/statistics/overview') });
  const tr = useQuery({ queryKey: ['traffic'], queryFn: () => api<Traffic>('/api/statistics/email-traffic', { query: { hours: 24 } }) });
  const o = ov.data;
  return (
    <div>
      <PageHeader title={t('nav.dashboard')} />
      <PageState loading={ov.isLoading} error={ov.error} onRetry={() => ov.refetch()}>
        {o && (
          <div className="space-y-6">
            {o.mailcowStatus === 'unavailable' && <p className="text-sm text-destructive">{t('dashboard.unreachable')}</p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Card label={t('nav.domains')} value={o.domains} />
              <Card label={t('nav.mailboxes')} value={o.mailboxes.total} sub={t('dashboard.activeDisabled', { a: o.mailboxes.active, d: o.mailboxes.disabled })} />
              <Card label={t('nav.aliases')} value={o.aliases} />
              <Card label={t('dashboard.storage')} value={formatBytes(o.storage.usedBytesTotal)} sub={t('dashboard.ofQuota', { q: o.storage.quotaMiBTotal })} />
              <Card label={t('dashboard.sent24')} value={o.traffic24h?.sent ?? '—'} />
              <Card label={t('dashboard.received24')} value={o.traffic24h?.received ?? '—'} />
              <Card label={t('dashboard.failed')} value={o.failedDeliveries ?? '—'} />
              {o.queue && <Card label={t('dashboard.queue')} value={o.queue.total} sub={t('dashboard.deferred', { n: o.queue.deferred })} />}
            </div>
            <section className="rounded-lg border border-border bg-card p-4">
              <h2 className="mb-2 font-medium">{t('dashboard.traffic')}</h2>
              <PageState loading={tr.isLoading} error={tr.error} empty={!tr.data?.series} emptyText={t('dashboard.unreachable')} onRetry={() => tr.refetch()}>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={(tr.data?.series ?? []).map((s) => ({ ...s, hour: s.hour.slice(11, 16) }))}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="hour" />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="sent" stroke="#2563eb" dot={false} />
                      <Line type="monotone" dataKey="received" stroke="#16a34a" dot={false} />
                      <Line type="monotone" dataKey="spam" stroke="#d97706" dot={false} />
                      <Line type="monotone" dataKey="rejected" stroke="#dc2626" dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </PageState>
            </section>
          </div>
        )}
      </PageState>
    </div>
  );
}
