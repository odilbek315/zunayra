import { useQuery } from '@tanstack/react-query';
import { AtSign, Globe, HardDrive, Inbox, Mail, MailX, Send, Activity, BarChart3, Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageState } from '../components/PageState';
import { Badge, type BadgeVariant, GlassCard, PageHeader, StatCard } from '../components/ui';
import { api } from '../lib/api';
import { axisProps, c, gridProps, legendProps, SERIES, tooltipProps } from '../lib/chartTheme';
import { formatBytes, te } from '../lib/format';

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

const statusVariant = (s: string): BadgeVariant =>
  ['ok', 'up', 'running'].includes(s) ? 'success' : ['partial', 'expiring'].includes(s) ? 'warning' : ['down', 'expired', 'unreachable', 'exited'].includes(s) ? 'danger' : 'neutral';

export function Dashboard() {
  const { t } = useTranslation();
  const ov = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/api/statistics/overview') });
  const tr = useQuery({ queryKey: ['traffic'], queryFn: () => api<Traffic>('/api/statistics/email-traffic', { query: { hours: 24 } }) });
  const svc = useQuery({ queryKey: ['mon-services'], queryFn: () => api<{ groups: { group: string; status: string }[] }>('/api/monitoring/services'), retry: false });
  const o = ov.data;
  const links = [
    { to: '/domains', label: t('nav.domains'), icon: Globe },
    { to: '/mailboxes', label: t('nav.mailboxes'), icon: Mail },
    { to: '/aliases', label: t('nav.aliases'), icon: AtSign },
    { to: '/monitoring', label: t('nav.monitoring'), icon: Activity },
    { to: '/statistics', label: t('nav.statistics'), icon: BarChart3 },
  ];
  return (
    <div>
      <PageHeader title={t('nav.dashboard')} />
      <PageState loading={ov.isLoading} error={ov.error} onRetry={() => ov.refetch()}>
        {o && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label={t('nav.domains')} value={o.domains} icon={Globe} />
              <StatCard label={t('nav.mailboxes')} value={o.mailboxes.total} icon={Mail} hint={t('dashboard.activeDisabled', { a: o.mailboxes.active, d: o.mailboxes.disabled })} />
              <StatCard label={t('nav.aliases')} value={o.aliases} icon={AtSign} />
              <StatCard label={t('dashboard.storage')} value={formatBytes(o.storage.usedBytesTotal)} icon={HardDrive} hint={t('dashboard.ofQuota', { q: o.storage.quotaMiBTotal })} />
              <StatCard label={t('dashboard.sent24')} value={o.traffic24h?.sent ?? '—'} icon={Send} />
              <StatCard label={t('dashboard.received24')} value={o.traffic24h?.received ?? '—'} icon={Inbox} />
              <StatCard label={t('dashboard.failed')} value={o.failedDeliveries ?? '—'} icon={MailX} />
              {o.queue && <StatCard label={t('dashboard.queue')} value={o.queue.total} icon={Layers} hint={t('dashboard.deferred', { n: o.queue.deferred })} />}
            </div>
            {svc.data && svc.data.groups.length > 0 && (
              <GlassCard title={t('ops.services')}>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {svc.data.groups.map((g) => (
                    <div key={g.group} className="glass-field flex items-center justify-between gap-2 rounded-control px-3 py-2.5 text-sm">
                      <span className="truncate font-medium">{g.group}</span>
                      <Badge variant={statusVariant(g.status)}>{te('state', g.status)}</Badge>
                    </div>
                  ))}
                </div>
              </GlassCard>
            )}
            <div className="grid gap-4 xl:grid-cols-3">
              <GlassCard
                className="xl:col-span-2"
                title={t('dashboard.traffic')}
                actions={<Badge variant={o.mailcowStatus === 'ok' ? 'success' : 'danger'}>Mailcow</Badge>}
              >
                {o.mailcowStatus === 'unavailable' && <p className="mb-2 text-sm text-destructive">{t('dashboard.unreachable')}</p>}
                <PageState loading={tr.isLoading} error={tr.error} empty={!tr.data?.series} emptyText={t('dashboard.unreachable')} onRetry={() => tr.refetch()}>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={(tr.data?.series ?? []).map((s) => ({ ...s, hour: s.hour.slice(11, 16) }))}>
                        <defs>
                          {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
                            <linearGradient key={k} id={`dash-${k}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={SERIES[k]} stopOpacity={k === 'sent' || k === 'received' ? 0.35 : 0.15} />
                              <stop offset="100%" stopColor={SERIES[k]} stopOpacity={0} />
                            </linearGradient>
                          ))}
                        </defs>
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="hour" {...axisProps} />
                        <YAxis allowDecimals={false} {...axisProps} />
                        <Tooltip {...tooltipProps} />
                        <Legend {...legendProps} />
                        {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
                          <Area key={k} type="monotone" dataKey={k} name={t(`ops.${k}`)} stroke={SERIES[k]} strokeWidth={2} fill={`url(#dash-${k})`} />
                        ))}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </PageState>
              </GlassCard>
              <GlassCard>
                <ul className="grid gap-2">
                  {links.map((l) => (
                    <li key={l.to}>
                      <Link to={l.to} className="glass-field focus-ring flex items-center gap-3 rounded-control px-3 py-2.5 text-sm font-medium hover:bg-primary/10">
                        <l.icon size={18} aria-hidden="true" className="text-primary" />
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </GlassCard>
            </div>
          </div>
        )}
      </PageState>
    </div>
  );
}
