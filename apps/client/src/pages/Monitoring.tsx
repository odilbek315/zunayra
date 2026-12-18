import i18n from '../i18n';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageState } from '../components/PageState';
import { Badge, type BadgeVariant, Button, GlassCard, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { formatBytes, formatDate, formatDateTime, te } from '../lib/format';

interface Health { api: string; database: string; mailcow: { state: string; version: string | null } }
interface Services { services: { name: string; state: string; startedAt: string | null; group: string }[]; groups: { group: string; status: string }[] }
interface Resources {
  host: { cpuCores: number | null; cpuUsagePercent: number | null; memoryTotalBytes: number | null; memoryUsagePercent: number | null; uptimeSec: number | null } | null;
  vmail: { used: string; total: string; usedPercent: number | null } | null;
}
interface Tls { validTo: string | null; daysRemaining: number | null; issuer: string | null; status: string }

const variant = (s: string): BadgeVariant =>
  ['ok', 'up', 'running'].includes(s) ? 'success' : ['down', 'expired', 'unreachable', 'exited'].includes(s) ? 'danger' : ['partial', 'expiring'].includes(s) ? 'warning' : 'neutral';
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(0)}%`);
const uptime = (s: number | null | undefined) => (s == null ? '—' : `${Math.floor(s / 86400)}${i18n.t('ops.dayShort')} ${Math.floor((s % 86400) / 3600)}${i18n.t('ops.hourShort')}`);

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4 py-1.5 text-sm"><span className="text-muted-foreground">{k}</span><span className="font-medium">{v}</span></div>
);

function Meter({ label, value, detail }: { label: string; value: number | null | undefined; detail: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const color = v >= 90 ? 'bg-destructive' : v >= 75 ? 'bg-warning' : 'bg-primary';
  return (
    <div className="py-1.5">
      <div className="mb-1.5 flex items-center justify-between gap-4 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{detail}</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-muted/70">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function Monitoring() {
  const { t } = useTranslation();
  const opts = { refetchInterval: 30000 };
  const health = useQuery({ queryKey: ['mon-health'], queryFn: () => api<Health>('/api/monitoring/health'), ...opts });
  const svc = useQuery({ queryKey: ['mon-services'], queryFn: () => api<Services>('/api/monitoring/services'), ...opts });
  const res = useQuery({ queryKey: ['mon-resources'], queryFn: () => api<Resources>('/api/monitoring/resources'), ...opts });
  const tls = useQuery({ queryKey: ['mon-tls'], queryFn: () => api<Tls>('/api/monitoring/tls') });
  const refresh = () => { void health.refetch(); void svc.refetch(); void res.refetch(); void tls.refetch(); };
  const h = health.data;
  return (
    <div>
      <PageHeader title={t('nav.monitoring')}>
        <Button variant="secondary" onClick={refresh}><RefreshCw size={16} aria-hidden="true" />{t('ops.refresh')}</Button>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard title={t('ops.mailcow')}>
          <PageState loading={health.isLoading} error={health.error} onRetry={() => health.refetch()}>
            {h && (
              <>
                <Row k={t('ops.api')} v={<Badge variant={variant(h.api)}>{te('state', h.api)}</Badge>} />
                <Row k={t('ops.database')} v={<Badge variant={variant(h.database)}>{te('state', h.database)}</Badge>} />
                <Row k={t('ops.mailcow')} v={<Badge variant={variant(h.mailcow.state)}>{te('state', h.mailcow.state)}</Badge>} />
                <Row k={t('ops.version')} v={h.mailcow.version ?? '—'} />
              </>
            )}
          </PageState>
        </GlassCard>
        <GlassCard title={t('ops.tls')}>
          <PageState loading={tls.isLoading} error={tls.error} onRetry={() => tls.refetch()}>
            {tls.data && (
              <>
                <Row k={t('common.status')} v={<Badge variant={variant(tls.data.status)}>{te('state', tls.data.status)}</Badge>} />
                <Row k={t('ops.validTo')} v={formatDate(tls.data.validTo)} />
                <Row k={t('ops.daysLeft')} v={tls.data.daysRemaining ?? '—'} />
                <Row k={t('ops.issuer')} v={tls.data.issuer ?? '—'} />
              </>
            )}
          </PageState>
        </GlassCard>
        <GlassCard title={t('ops.resources')}>
          <PageState loading={res.isLoading} error={res.error} empty={!!res.data && !res.data.host && !res.data.vmail} emptyText={t('ops.unavailable')} onRetry={() => res.refetch()}>
            {res.data && (
              <>
                {res.data.host && (
                  <>
                    <Meter label={t('ops.cpu')} value={res.data.host.cpuUsagePercent} detail={`${pct(res.data.host.cpuUsagePercent)} (${res.data.host.cpuCores ?? '—'})`} />
                    <Meter label={t('ops.memory')} value={res.data.host.memoryUsagePercent} detail={`${pct(res.data.host.memoryUsagePercent)} / ${formatBytes(res.data.host.memoryTotalBytes)}`} />
                    <Row k={t('ops.uptime')} v={uptime(res.data.host.uptimeSec)} />
                  </>
                )}
                {res.data.vmail && <Meter label={t('ops.vmail')} value={res.data.vmail.usedPercent} detail={`${res.data.vmail.used} / ${res.data.vmail.total} (${pct(res.data.vmail.usedPercent)})`} />}
              </>
            )}
          </PageState>
        </GlassCard>
        <GlassCard title={t('ops.services')} className="lg:col-span-2">
          <PageState loading={svc.isLoading} error={svc.error} empty={!!svc.data && svc.data.services.length === 0} emptyText={t('ops.unavailable')} onRetry={() => svc.refetch()}>
            {svc.data && (
              <div className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {svc.data.groups.map((g) => (
                    <div key={g.group} className="glass-field flex items-center justify-between gap-2 rounded-control px-3 py-2.5 text-sm">
                      <span className="truncate font-medium">{g.group}</span>
                      <Badge variant={variant(g.status)}>{te('state', g.status)}</Badge>
                    </div>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {svc.data.services.map((s) => (
                    <div key={s.name} className="glass-field rounded-control px-3 py-2.5 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{s.name}</span>
                        <Badge variant={variant(s.state)}>{te('state', s.state)}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{t('ops.started')}: {formatDateTime(s.startedAt)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </PageState>
        </GlassCard>
      </div>
    </div>
  );
}
