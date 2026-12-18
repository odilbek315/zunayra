import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Badge, PageHeader } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Button } from '../components/ui';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';

interface Health { api: string; database: string; mailcow: { state: string; version: string | null } }
interface Services { services: { name: string; state: string; startedAt: string | null; group: string }[]; groups: { group: string; status: string }[] }
interface Resources {
  host: { cpuCores: number | null; cpuUsagePercent: number | null; memoryTotalBytes: number | null; memoryUsagePercent: number | null; uptimeSec: number | null } | null;
  vmail: { used: string; total: string; usedPercent: number | null } | null;
}
interface Tls { validTo: string | null; daysRemaining: number | null; issuer: string | null; status: string }

type Tone = 'ok' | 'bad' | 'warn' | 'neutral';
const tone = (s: string): Tone =>
  ['ok', 'up', 'running'].includes(s) ? 'ok' : ['down', 'expired', 'unreachable', 'exited'].includes(s) ? 'bad' : ['partial', 'expiring'].includes(s) ? 'warn' : 'neutral';
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(0)}%`);
const uptime = (s: number | null | undefined) => (s == null ? '—' : `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-2 font-medium">{title}</h2>
      {children}
    </section>
  );
}
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-muted-foreground">{k}</span><span>{v}</span></div>
);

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
      <PageHeader title={t('nav.monitoring')}><Button variant="outline" onClick={refresh}>{t('ops.refresh')}</Button></PageHeader>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={t('ops.mailcow')}>
          <PageState loading={health.isLoading} error={health.error} onRetry={() => health.refetch()}>
            {h && (
              <>
                <Row k={t('ops.api')} v={<Badge tone={tone(h.api)}>{h.api}</Badge>} />
                <Row k={t('ops.database')} v={<Badge tone={tone(h.database)}>{h.database}</Badge>} />
                <Row k={t('ops.mailcow')} v={<Badge tone={tone(h.mailcow.state)}>{h.mailcow.state}</Badge>} />
                <Row k={t('ops.version')} v={h.mailcow.version ?? '—'} />
              </>
            )}
          </PageState>
        </Section>
        <Section title={t('ops.tls')}>
          <PageState loading={tls.isLoading} error={tls.error} onRetry={() => tls.refetch()}>
            {tls.data && (
              <>
                <Row k={t('common.status')} v={<Badge tone={tone(tls.data.status)}>{tls.data.status}</Badge>} />
                <Row k={t('ops.validTo')} v={tls.data.validTo?.slice(0, 10) ?? '—'} />
                <Row k={t('ops.daysLeft')} v={tls.data.daysRemaining ?? '—'} />
                <Row k={t('ops.issuer')} v={tls.data.issuer ?? '—'} />
              </>
            )}
          </PageState>
        </Section>
        <Section title={t('ops.resources')}>
          <PageState loading={res.isLoading} error={res.error} empty={!!res.data && !res.data.host && !res.data.vmail} emptyText={t('ops.unavailable')} onRetry={() => res.refetch()}>
            {res.data && (
              <>
                {res.data.host && (
                  <>
                    <Row k={t('ops.cpu')} v={`${pct(res.data.host.cpuUsagePercent)} (${res.data.host.cpuCores ?? '—'})`} />
                    <Row k={t('ops.memory')} v={`${pct(res.data.host.memoryUsagePercent)} / ${formatBytes(res.data.host.memoryTotalBytes)}`} />
                    <Row k={t('ops.uptime')} v={uptime(res.data.host.uptimeSec)} />
                  </>
                )}
                {res.data.vmail && <Row k={t('ops.vmail')} v={`${res.data.vmail.used} / ${res.data.vmail.total} (${pct(res.data.vmail.usedPercent)})`} />}
              </>
            )}
          </PageState>
        </Section>
        <Section title={t('ops.services')}>
          <PageState loading={svc.isLoading} error={svc.error} empty={!!svc.data && svc.data.services.length === 0} emptyText={t('ops.unavailable')} onRetry={() => svc.refetch()}>
            {svc.data && (
              <>
                <div className="mb-3 flex flex-wrap gap-2">
                  {svc.data.groups.map((g) => <Badge key={g.group} tone={tone(g.status)}>{g.group}: {g.status}</Badge>)}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-muted-foreground"><tr><th className="py-1 pr-3">{t('ops.service')}</th><th className="pr-3">{t('ops.state')}</th><th>{t('ops.started')}</th></tr></thead>
                    <tbody>
                      {svc.data.services.map((s) => (
                        <tr key={s.name} className="border-t border-border">
                          <td className="py-1 pr-3">{s.name}</td>
                          <td className="pr-3"><Badge tone={tone(s.state)}>{s.state}</Badge></td>
                          <td>{s.startedAt?.slice(0, 16).replace('T', ' ') ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </PageState>
        </Section>
      </div>
    </div>
  );
}
