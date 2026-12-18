import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Badge, Button, Field, FormActions, GlassCard, Input, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { del, useAct, usePaged } from '../lib/query';

interface Org { id: string; name: string; isActive: boolean; createdAt: string }

export function Organizations() {
  const { t } = useTranslation();
  const { q, page, setPage, onSearch } = usePaged<Org>('orgs', '/api/organizations');
  const { run, busy } = useAct(['orgs']);
  const [edit, setEdit] = useState<Org | 'new' | null>(null);
  const [removing, setRemoving] = useState<Org | null>(null);
  const [name, setName] = useState('');
  const open = (o: Org | 'new') => { setName(o === 'new' ? '' : o.name); setEdit(o); };
  return (
    <div>
      <PageHeader title={t('nav.organizations')}>
        <Button onClick={() => open('new')}><Plus size={16} aria-hidden="true" />{t('org.add')}</Button>
      </PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <GlassCard flush>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('common.name'), cell: (r) => r.name },
            { header: t('common.status'), cell: (r) => <Badge variant={r.isActive ? 'success' : 'neutral'}>{r.isActive ? t('common.active') : t('common.inactive')}</Badge> },
            {
              header: t('common.actions'),
              cell: (r) => (
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => open(r)}>{t('common.edit')}</Button>
                  <Button variant="secondary" size="sm" onClick={() => run(() => api(`/api/organizations/${r.id}`, { method: 'PUT', body: { isActive: !r.isActive } }))}>
                    {r.isActive ? t('common.deactivate') : t('common.activate')}
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => setRemoving(r)}>{t('common.delete')}</Button>
                </div>
              ),
            },
          ]}
        />
        </GlassCard>
      </PageState>
      {edit && (
        <Modal title={edit === 'new' ? t('org.add') : t('common.edit')} onClose={() => setEdit(null)}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(() => (edit === 'new' ? api('/api/organizations', { method: 'POST', body: { name } }) : api(`/api/organizations/${edit.id}`, { method: 'PUT', body: { name } })), t('common.saved'));
              if (ok) setEdit(null);
            }}
          >
            <Field label={t('common.name')}><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
            <FormActions busy={busy} onCancel={() => setEdit(null)} submitLabel={t('common.save')} />
          </form>
        </Modal>
      )}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.name ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/organizations/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}
