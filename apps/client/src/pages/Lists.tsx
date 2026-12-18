import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { Badge, Button, Field, FormActions, Input, PageHeader, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { can, del, useAct, useDomainOptions, usePaged } from '../lib/query';

interface Dl { id: string; name: string; description: string | null; address: string; domain: { id: string; name: string }; members: string[]; memberCount: number }

const parseList = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

export function Lists() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const write = can(user?.role, 'mail:write');
  const { q, page, setPage, onSearch } = usePaged<Dl>('lists', '/api/distribution-lists');
  const { run, busy } = useAct(['lists']);
  const domains = useDomainOptions();
  const [edit, setEdit] = useState<Dl | 'new' | null>(null);
  const [members, setMembers] = useState<Dl | null>(null);
  const [removing, setRemoving] = useState<Dl | null>(null);
  const [f, setF] = useState({ domainId: '', name: '', description: '', address: '', members: '' });
  const [newMember, setNewMember] = useState('');
  // keep the open members dialog in sync with refreshed data
  const live = members ? (q.data?.items.find((x) => x.id === members.id) ?? members) : null;
  const open = (d: Dl | 'new') => {
    setF(d === 'new' ? { domainId: '', name: '', description: '', address: '', members: '' } : { domainId: d.domain.id, name: d.name, description: d.description ?? '', address: d.address, members: '' });
    setEdit(d);
  };
  return (
    <div>
      <PageHeader title={t('nav.lists')}>{write && <Button onClick={() => open('new')}><Plus size={16} aria-hidden="true" />{t('lists.add')}</Button>}</PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('common.name'), cell: (r) => <span className="font-medium">{r.name}</span> },
            { header: t('mailboxes.address'), cell: (r) => r.address },
            {
              header: t('lists.members'),
              cell: (r) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="info">{r.memberCount}</Badge>
                  {r.members.slice(0, 3).map((m) => <span key={m} className="glass-field break-all rounded-full px-2.5 py-0.5 text-xs">{m}</span>)}
                  {r.members.length > 3 && <span className="text-xs text-muted-foreground">+{r.members.length - 3}</span>}
                </div>
              ),
            },
            {
              header: t('common.actions'),
              cell: (r) => (
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setMembers(r)}><Users size={14} aria-hidden="true" />{t('lists.members')}</Button>
                  {write && <Button variant="secondary" size="sm" onClick={() => open(r)}><Pencil size={14} aria-hidden="true" />{t('common.edit')}</Button>}
                  {write && <Button variant="danger" size="sm" onClick={() => setRemoving(r)}><Trash2 size={14} aria-hidden="true" />{t('common.delete')}</Button>}
                </div>
              ),
            },
          ]}
        />
      </PageState>
      {edit && (
        <Modal title={edit === 'new' ? t('lists.add') : t('common.edit')} onClose={() => setEdit(null)}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(
                () => edit === 'new'
                  ? api('/api/distribution-lists', { method: 'POST', body: { domainId: f.domainId, name: f.name, description: f.description || undefined, address: f.address, members: parseList(f.members) } })
                  : api(`/api/distribution-lists/${edit.id}`, { method: 'PUT', body: { name: f.name, description: f.description } }),
                t('common.saved'),
              );
              if (ok) setEdit(null);
            }}
          >
            {edit === 'new' && (
              <Field label={t('nav.domains')}>
                <Select value={f.domainId} onChange={(e) => setF({ ...f, domainId: e.target.value })} required>
                  <option value="">—</option>
                  {domains.data?.items.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label={t('common.name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
            <Field label={t('domains.description')}><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            {edit === 'new' && (
              <>
                <Field label={t('mailboxes.address')}><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} required /></Field>
                <Field label={t('aliases.gotoHint')}>
                  <Textarea rows={3} value={f.members} onChange={(e) => setF({ ...f, members: e.target.value })} required />
                </Field>
              </>
            )}
            <FormActions busy={busy} onCancel={() => setEdit(null)} submitLabel={t('common.save')} />
          </form>
        </Modal>
      )}
      {live && (
        <Modal title={`${t('lists.members')}: ${live.name}`} onClose={() => setMembers(null)}>
          <ul className="mb-3 divide-y divide-border/50 text-sm">
            {live.members.map((m) => (
              <li key={m} className="flex items-center justify-between gap-2 py-2">
                <span className="glass-field break-all rounded-full px-3 py-1 text-xs">{m}</span>
                {write && live.members.length > 1 && (
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => run(() => api(`/api/distribution-lists/${live.id}/members`, { method: 'POST', body: { remove: [m] } }))}>{t('common.remove')}</Button>
                )}
              </li>
            ))}
          </ul>
          {write && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => api(`/api/distribution-lists/${live.id}/members`, { method: 'POST', body: { add: [newMember] } }))) setNewMember('');
              }}
            >
              <Input type="email" placeholder="user@example.com" value={newMember} onChange={(e) => setNewMember(e.target.value)} required />
              <Button type="submit" disabled={busy}>{t('common.add')}</Button>
            </form>
          )}
        </Modal>
      )}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.name ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/distribution-lists/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}
