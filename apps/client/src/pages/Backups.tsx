import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DataTable } from '../components/DataTable';
import { Badge, PageHeader } from '../components/Modal';
import { PageState } from '../components/PageState';
import { useToast } from '../components/toast';
import { Button } from '../components/ui';
import { api } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useAct, usePaged } from '../lib/query';

interface Backup {
  id: string; status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED'; startedAt: string | null; sizeBytes: string | null;
  sha256: string | null; integrityVerifiedAt: string | null; error: string | null; createdAt: string;
}
interface McStatus { configured: boolean; status?: Record<string, unknown> | null; error?: string }

export function Backups() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { q, page, setPage } = usePaged<Backup>('backups', '/api/backups');
  const mc = useQuery({ queryKey: ['backups-mailcow'], queryFn: () => api<McStatus>('/api/backups/mailcow-status') });
  const { run, busy } = useAct(['backups']);
  const verify = async (id: string) => {
    try {
      const r = await api<{ ok: boolean; reason?: string }>(`/api/backups/${id}/verify`, { method: 'POST' });
      toast(r.ok ? 'success' : 'error', r.ok ? t('ops.verified') : `${t('ops.verifyFailed')}: ${r.reason ?? ''}`);
      await q.refetch();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.backups')}>
        <Button disabled={busy} onClick={() => run(() => api('/api/backups', { method: 'POST' }), t('ops.backupCreated'))}>{t('ops.createBackup')}</Button>
      </PageHeader>
      <section className="space-y-2">
        <h2 className="font-medium">{t('ops.platformBackups')}</h2>
        <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
          <DataTable
            rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} rowKey={(r) => r.id}
            columns={[
              { header: t('ops.time'), cell: (r) => (r.startedAt ?? r.createdAt).slice(0, 19).replace('T', ' ') },
              { header: t('common.status'), cell: (r) => <Badge tone={r.status === 'SUCCESS' ? 'ok' : r.status === 'FAILED' ? 'bad' : 'warn'}>{r.status}</Badge> },
              { header: t('ops.size'), cell: (r) => formatBytes(r.sizeBytes) },
              { header: t('ops.checksum'), cell: (r) => <span title={r.sha256 ?? ''}>{r.sha256?.slice(0, 12) ?? '—'}</span> },
              { header: t('ops.verifiedAt'), cell: (r) => r.integrityVerifiedAt?.slice(0, 16).replace('T', ' ') ?? '—' },
              { header: t('ops.error'), cell: (r) => <span className="text-destructive">{r.error ?? ''}</span> },
              { header: t('common.actions'), cell: (r) => (r.status === 'SUCCESS' ? <Button variant="outline" onClick={() => verify(r.id)}>{t('ops.verify')}</Button> : null) },
            ]}
          />
        </PageState>
      </section>
      <section className="space-y-2">
        <h2 className="font-medium">{t('ops.mailcowBackups')}</h2>
        <PageState loading={mc.isLoading} error={mc.error} onRetry={() => mc.refetch()}>
          {mc.data && !mc.data.configured && <p className="text-sm text-muted-foreground">{t('ops.notConfigured')}</p>}
          {mc.data?.configured && (mc.data.status
            ? <pre className="overflow-x-auto rounded-md border border-border bg-muted p-3 text-xs">{JSON.stringify(mc.data.status, null, 2)}</pre>
            : <p className="text-sm text-destructive">{mc.data.error}</p>)}
        </PageState>
      </section>
    </div>
  );
}
