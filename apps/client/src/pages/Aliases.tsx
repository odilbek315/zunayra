import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Badge, FormActions, Modal, PageHeader, Select } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Button, Field, Input } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { can, del, useAct, useDomainOptions, usePaged } from '../lib/query';

interface Alias {
  id: string; address: string; domain: { id: string; name: string }; goto: string[]; isActive: boolean;
  publicComment: string | null; distributionListId: string | null;
}

const parseList = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

export function Aliases() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const write = can(user?.role, 'mail:write');
  const { q, page, setPage, onSearch } = usePaged<Alias>('aliases', '/api/aliases');
  const { run, busy } = useAct(['aliases']);
  const domains = useDomainOptions();
  const [edit, setEdit] = useState<Alias | 'new' | null>(null);
  const [removing, setRemoving] = useState<Alias | null>(null);
  const [f, setF] = useState({ domainId: '', address: '', goto: '', publicComment: '' });
  const open = (a: Alias | 'new') => {
    setF(a === 'new' ? { domainId: '', address: '', goto: '', publicComment: '' } : { domainId: a.domain.id, address: a.address, goto: a.goto.join('\n'), publicComment: a.publicComment ?? '' });
    setEdit(a);
  };
  return (
    <div>
      <PageHeader title={t('nav.aliases')}>{write && <Button onClick={() => open('new')}>{t('aliases.add')}</Button>}</PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('mailboxes.address'), cell: (r) => r.address },
            { header: t('aliases.goto'), cell: (r) => <span className="break-all">{r.goto.join(', ')}</span> },
            { header: t('common.status'), cell: (r) => <Badge tone={r.isActive ? 'ok' : 'neutral'}>{r.isActive ? t('common.active') : t('common.inactive')}</Badge> },
            {
              header: t('common.actions'),
              cell: (r) =>
                !write ? null : r.distributionListId ? (
                  <span className="text-xs text-muted-foreground">{t('aliases.managedByList')}</span>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => open(r)}>{t('common.edit')}</Button>
                    <Button variant="outline" onClick={() => run(() => api(`/api/aliases/${r.id}`, { method: 'PUT', body: { isActive: !r.isActive } }))}>{r.isActive ? t('common.deactivate') : t('common.activate')}</Button>
                    <Button variant="danger" onClick={() => setRemoving(r)}>{t('common.delete')}</Button>
                  </div>
                ),
            },
          ]}
        />
      </PageState>
      {edit && (
        <Modal title={edit === 'new' ? t('aliases.add') : t('common.edit')} onClose={() => setEdit(null)}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const goto = parseList(f.goto);
              const ok = await run(
                () => edit === 'new'
                  ? api('/api/aliases', { method: 'POST', body: { domainId: f.domainId, address: f.address, goto, publicComment: f.publicComment || undefined } })
                  : api(`/api/aliases/${edit.id}`, { method: 'PUT', body: { goto, publicComment: f.publicComment } }),
                t('common.saved'),
              );
              if (ok) setEdit(null);
            }}
          >
            {edit === 'new' && (
              <>
                <Field label={t('nav.domains')}>
                  <Select value={f.domainId} onChange={(e) => setF({ ...f, domainId: e.target.value })} required>
                    <option value="">—</option>
                    {domains.data?.items.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </Select>
                </Field>
                <Field label={t('mailboxes.address')}><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="sales@example.com" required /></Field>
              </>
            )}
            <Field label={t('aliases.gotoHint')}>
              <textarea className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" rows={3} value={f.goto} onChange={(e) => setF({ ...f, goto: e.target.value })} required />
            </Field>
            <Field label={t('aliases.comment')}><Input value={f.publicComment} onChange={(e) => setF({ ...f, publicComment: e.target.value })} /></Field>
            <FormActions busy={busy} onCancel={() => setEdit(null)} submitLabel={t('common.save')} />
          </form>
        </Modal>
      )}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.address ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/aliases/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}
