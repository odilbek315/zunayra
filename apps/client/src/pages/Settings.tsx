import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PageState } from '../components/PageState';
import { useToast } from '../components/toast';
import { Badge, Button, Field, GlassCard, Input, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAct } from '../lib/query';
import { formatDateTime, te } from '../lib/format';

interface Settings {
  mailHostname: string; webmailUrl: string; serverIpv4: string | null; corsOrigins: string[];
  mailcow: { baseUrl: string; connection: { state: string } };
}
interface Session { id: string; userAgent: string | null; ip: string | null; createdAt: string; expiresAt: string; current: boolean }

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-muted-foreground">{k}</span><span className="break-all text-right">{v}</span></div>
);
const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <GlassCard title={title}>{children}</GlassCard>
);

export function SettingsPage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const st = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/api/settings'), enabled: user?.role === 'SUPER_ADMIN' });
  const ses = useQuery({ queryKey: ['sessions'], queryFn: () => api<{ items: Session[] }>('/api/auth/sessions') });
  const { run, busy } = useAct(['sessions']);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const s = st.data;

  const changePw = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
      toast('success', t('ops.passwordChanged'));
      await logout();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div>
      <PageHeader title={t('nav.settings')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Box title={t('ops.profile')}>
          <Row k={t('common.name')} v={user?.name} />
          <Row k={t('ops.email')} v={user?.email} />
          <Row k={t('ops.role')} v={user?.role ? <Badge variant={user.role === 'SUPER_ADMIN' ? 'danger' : user.role === 'ADMIN' ? 'warning' : user.role === 'DOMAIN_ADMIN' ? 'info' : 'neutral'}>{te('role', user.role)}</Badge> : null} />
        </Box>
        <Box title={t('ops.changePassword')}>
          <form onSubmit={changePw} className="space-y-3">
            <Field label={t('ops.currentPassword')}><Input type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
            <Field label={t('ops.newPassword')}><Input type="password" autoComplete="new-password" required minLength={12} value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <Button type="submit">{t('ops.changePassword')}</Button>
          </form>
        </Box>
        <Box title={t('ops.server')}>
          <PageState loading={st.isLoading} error={st.error} onRetry={() => st.refetch()}>
            {s && (
              <>
                <Row k={t('ops.hostname')} v={s.mailHostname} />
                <Row k={t('ops.baseUrl')} v={s.mailcow.baseUrl} />
                <Row k={t('ops.connection')} v={<Badge variant={s.mailcow.connection.state === 'up' ? 'success' : 'neutral'}>{te('state', s.mailcow.connection.state)}</Badge>} />
                <Row k={t('ops.serverIp')} v={s.serverIpv4 ?? '—'} />
                <Row k={t('ops.cors')} v={s.corsOrigins.join(', ') || '—'} />
                <Row k={t('ops.webmail')} v={<a className="focus-ring rounded-control text-primary underline" href={s.webmailUrl} target="_blank" rel="noreferrer">{t('ops.openWebmail')}</a>} />
              </>
            )}
          </PageState>
        </Box>
        <Box title={t('ops.sessions')}>
          <PageState loading={ses.isLoading} error={ses.error} empty={!!ses.data && ses.data.items.length === 0} onRetry={() => ses.refetch()}>
            <ul className="divide-y divide-border/50">
              {ses.data?.items.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="truncate">{x.userAgent ?? '—'} {x.current && <Badge variant="success">{t('ops.current')}</Badge>}</div>
                    <div className="text-xs text-muted-foreground">{x.ip ?? '—'} · {formatDateTime(x.createdAt)}</div>
                  </div>
                  {!x.current && (
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => run(() => api(`/api/auth/sessions/${x.id}`, { method: 'DELETE' }), t('ops.revoked'))}>{t('ops.revoke')}</Button>
                  )}
                </li>
              ))}
            </ul>
          </PageState>
        </Box>
      </div>
    </div>
  );
}
