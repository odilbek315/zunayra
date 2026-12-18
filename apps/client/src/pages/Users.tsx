import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Badge, Button, Field, FormActions, GlassCard, Input, PageHeader, Select } from '../components/ui';
import { api, type Page } from '../lib/api';
import { type Role, useAuth } from '../lib/auth';
import { del, useAct, useDomainOptions, usePaged } from '../lib/query';
import { te } from '../lib/format';

interface U { id: string; email: string; name: string; role: Role; isActive: boolean; organizationId: string | null; domainIds: string[] }
const ROLES: Role[] = ['SUPER_ADMIN', 'ADMIN', 'DOMAIN_ADMIN', 'VIEWER'];

export function Users() {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const isSuper = me?.role === 'SUPER_ADMIN';
  const roles = isSuper ? ROLES : (['DOMAIN_ADMIN', 'VIEWER'] as Role[]);
  const { q, page, setPage, onSearch } = usePaged<U>('users', '/api/users');
  const { run, busy } = useAct(['users']);
  const domains = useDomainOptions();
  const orgs = useQuery({ queryKey: ['org-options'], enabled: isSuper, queryFn: () => api<Page<{ id: string; name: string }>>('/api/organizations', { query: { pageSize: 100 } }) });
  const [edit, setEdit] = useState<U | 'new' | null>(null);
  const [removing, setRemoving] = useState<U | null>(null);
  const [f, setF] = useState({ email: '', name: '', password: '', role: 'VIEWER' as Role, organizationId: '', domainIds: [] as string[] });
  const open = (u: U | 'new') => {
    setF(u === 'new' ? { email: '', name: '', password: '', role: 'VIEWER', organizationId: '', domainIds: [] } : { email: u.email, name: u.name, password: '', role: u.role, organizationId: '', domainIds: u.domainIds });
    setEdit(u);
  };
  const toggle = (id: string) => setF((s) => ({ ...s, domainIds: s.domainIds.includes(id) ? s.domainIds.filter((x) => x !== id) : [...s.domainIds, id] }));
  const manageable = (u: U) => u.id !== me?.id && (isSuper || u.role === 'DOMAIN_ADMIN' || u.role === 'VIEWER');
  return (
    <div>
      <PageHeader title={t('nav.users')}>
        <Button onClick={() => open('new')}><Plus size={16} aria-hidden="true" />{t('users.add')}</Button>
      </PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <GlassCard flush>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('auth.email'), cell: (r) => r.email },
            { header: t('common.name'), cell: (r) => r.name },
            { header: t('users.role'), cell: (r) => <Badge variant={r.role === 'SUPER_ADMIN' ? 'danger' : r.role === 'ADMIN' ? 'warning' : r.role === 'DOMAIN_ADMIN' ? 'info' : 'neutral'}>{te('role', r.role)}</Badge> },
            { header: t('common.status'), cell: (r) => <Badge variant={r.isActive ? 'success' : 'neutral'}>{r.isActive ? t('common.active') : t('common.inactive')}</Badge> },
            {
              header: t('common.actions'),
              cell: (r) =>
                manageable(r) ? (
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => open(r)}>{t('common.edit')}</Button>
                    <Button variant="secondary" size="sm" onClick={() => run(() => api(`/api/users/${r.id}`, { method: 'PUT', body: { isActive: !r.isActive } }))}>
                      {r.isActive ? t('common.deactivate') : t('common.activate')}
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => setRemoving(r)}>{t('common.delete')}</Button>
                  </div>
                ) : null,
            },
          ]}
        />
        </GlassCard>
      </PageState>
      {edit && (
        <Modal title={edit === 'new' ? t('users.add') : t('common.edit')} onClose={() => setEdit(null)}>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const body = edit === 'new'
                ? { email: f.email, name: f.name, password: f.password, role: f.role, domainIds: f.domainIds, ...(f.organizationId ? { organizationId: f.organizationId } : {}) }
                : { name: f.name, role: f.role, domainIds: f.domainIds };
              const ok = await run(() => api(edit === 'new' ? '/api/users' : `/api/users/${edit.id}`, { method: edit === 'new' ? 'POST' : 'PUT', body }), t('common.saved'));
              if (ok) setEdit(null);
            }}
          >
            {edit === 'new' && <Field label={t('auth.email')}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>}
            <Field label={t('common.name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
            {edit === 'new' && <Field label={t('auth.password')}><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={12} autoComplete="new-password" /></Field>}
            <Field label={t('users.role')}>
              <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{roles.map((r) => <option key={r} value={r}>{te('role', r)}</option>)}</Select>
            </Field>
            {isSuper && edit === 'new' && (
              <Field label={t('nav.organizations')}>
                <Select value={f.organizationId} onChange={(e) => setF({ ...f, organizationId: e.target.value })}>
                  <option value="">—</option>
                  {orgs.data?.items.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </Field>
            )}
            {(f.role === 'DOMAIN_ADMIN' || f.role === 'VIEWER') && (
              <fieldset className="space-y-1 text-sm">
                <legend className="font-medium">{t('users.domains')}</legend>
                {domains.data?.items.map((d) => (
                  <label key={d.id} className="flex items-center gap-2">
                    <input type="checkbox" checked={f.domainIds.includes(d.id)} onChange={() => toggle(d.id)} /> {d.name}
                  </label>
                ))}
              </fieldset>
            )}
            <FormActions busy={busy} onCancel={() => setEdit(null)} submitLabel={t('common.save')} />
          </form>
        </Modal>
      )}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.email ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/users/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}
