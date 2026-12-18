import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageState } from '../components/PageState';
import { Badge, GlassCard, PageHeader, Select } from '../components/ui';
import { api } from '../lib/api';
import { formatDateTime, te } from '../lib/format';

const TYPES = ['auth-failures', 'bans', 'spam', 'delivery-errors', 'ratelimited'];
interface Events { events: { time: string; type: string; source: string; message: string }[]; partial: boolean }
interface F2b {
  activeBans: { ip: string; network: string; bannedUntil: string | null }[];
  settings: Record<string, number | null>;
}

export function Security() {
  const { t } = useTranslation();
  const [type, setType] = useState('');
  const ev = useQuery({ queryKey: ['sec-events', type], queryFn: () => api<Events>('/api/security/events', { query: { type, limit: 100 } }) });
  const f = useQuery({ queryKey: ['sec-f2b'], queryFn: () => api<F2b>('/api/security/fail2ban') });
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.security')} />
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold">{t('ops.fail2ban')}</h2>
        <PageState loading={f.isLoading} error={f.error} onRetry={() => f.refetch()}>
          {f.data && (
            <div className="grid gap-4 lg:grid-cols-2">
              <GlassCard title={`${t('ops.activeBans')} (${f.data.activeBans.length})`}>
                {f.data.activeBans.length === 0 ? <p className="text-sm text-muted-foreground">{t('ops.noBans')}</p> : (
                  <ul className="space-y-1 text-sm">
                    {f.data.activeBans.map((b) => (
                      <li key={b.network}>{b.network} <span className="text-muted-foreground">{b.bannedUntil ? `${t('ops.until')} ${b.bannedUntil.slice(0, 16).replace('T', ' ')}` : ''}</span></li>
                    ))}
                  </ul>
                )}
              </GlassCard>
              <GlassCard title={t('ops.banSettings')}>
                <dl className="grid grid-cols-2 gap-x-4 text-sm">
                  {Object.entries(f.data.settings).map(([k, v]) => (
                    <Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd>{v ?? '—'}</dd></Fragment>
                  ))}
                </dl>
              </GlassCard>
            </div>
          )}
        </PageState>
      </section>
      <section className="space-y-3">
        <div className="glass flex flex-wrap items-center justify-between gap-2 rounded-glass p-3">
          <h2 className="font-display text-lg font-semibold">{t('ops.events')}</h2>
          <Select className="max-w-xs" value={type} onChange={(e) => setType(e.target.value)} aria-label={t('ops.type')}>
            <option value="">{t('ops.allTypes')}</option>
            {TYPES.map((x) => <option key={x} value={x}>{te('secType', x)}</option>)}
          </Select>
        </div>
        <PageState loading={ev.isLoading} error={ev.error} empty={!!ev.data && ev.data.events.length === 0} onRetry={() => ev.refetch()}>
          {ev.data?.partial && <p className="text-sm text-warning">{t('ops.partial')}</p>}
          <GlassCard flush className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border/50 text-muted-foreground"><tr><th className="px-3 py-2">{t('ops.time')}</th><th className="px-3 py-2">{t('ops.type')}</th><th className="px-3 py-2">{t('ops.source')}</th><th className="px-3 py-2">{t('ops.message')}</th></tr></thead>
              <tbody>
                {ev.data?.events.map((e, i) => (
                  <tr key={i} className="border-t border-border/50 align-top">
                    <td className="whitespace-nowrap px-3 py-2">{formatDateTime(e.time)}</td>
                    <td className="px-3 py-2"><Badge variant={e.type === 'auth-failures' || e.type === 'bans' ? 'danger' : e.type === 'spam' || e.type === 'ratelimited' ? 'warning' : 'info'}>{te('secType', e.type)}</Badge></td>
                    <td className="px-3 py-2">{e.source}</td>
                    <td className="break-all px-3 py-2">{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </GlassCard>
        </PageState>
      </section>
    </div>
  );
}
