import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { PageState } from '../components/PageState';
import { useToast } from '../components/toast';
import { Check, Copy, Pencil, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';
import { Badge, Button, Field, FormActions, GlassCard, Input, PageHeader, Select, Tabs } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { type Domain, can, del, useAct, usePaged } from '../lib/query';
import { te } from '../lib/format';

const QUOTA_KEYS = ['maxMailboxes', 'maxAliases', 'totalQuotaMiB', 'defaultMailboxQuotaMiB', 'maxMailboxQuotaMiB'] as const;
const DEFAULTS = { maxMailboxes: 50, maxAliases: 400, totalQuotaMiB: 10240, defaultMailboxQuotaMiB: 1024, maxMailboxQuotaMiB: 5120 };

function DomainForm({ domain, onClose }: { domain: Domain | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { run, busy } = useAct(['domains', 'domain', 'domain-options']);
  const { user } = useAuth();
  const orgs = useQuery({ queryKey: ['org-options'], enabled: !domain && user?.role === 'SUPER_ADMIN' && !user.organizationId, queryFn: () => api<{ items: { id: string; name: string }[] }>('/api/organizations', { query: { pageSize: 100 } }) });
  const [organizationId, setOrganizationId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState(domain?.description ?? '');
  const [q, setQ] = useState<Record<(typeof QUOTA_KEYS)[number], number>>(domain ? Object.fromEntries(QUOTA_KEYS.map((k) => [k, domain[k]])) as never : DEFAULTS);
  return (
    <Modal title={domain ? t('common.edit') : t('domains.add')} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = domain ? { description, ...q } : { name, organizationId: organizationId || undefined, description: description || undefined, ...q };
          const ok = await run(() => api(domain ? `/api/domains/${domain.id}` : '/api/domains', { method: domain ? 'PUT' : 'POST', body }), t('common.saved'));
          if (ok) onClose();
        }}
      >
        {orgs.data && <Field label={t('nav.organizations')}><Select value={organizationId} onChange={(e) => setOrganizationId(e.target.value)} required><option value="">—</option>{orgs.data.items.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Field>}
        {!domain && <Field label={t('common.name')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="example.com" required /></Field>}
        <Field label={t('domains.description')}><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          {QUOTA_KEYS.map((k) => (
            <Field key={k} label={t(`domains.${k}`)}>
              <Input type="number" min={k === 'maxAliases' ? 0 : 1} value={q[k]} onChange={(e) => setQ({ ...q, [k]: Number(e.target.value) })} required />
            </Field>
          ))}
        </div>
        <FormActions busy={busy} onCancel={onClose} submitLabel={t('common.save')} />
      </form>
    </Modal>
  );
}

export function Domains() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const write = can(user?.role, 'domain:write');
  const { q, page, setPage, onSearch } = usePaged<Domain>('domains', '/api/domains');
  const { run, busy } = useAct(['domains', 'domain-options']);
  const [edit, setEdit] = useState<Domain | 'new' | null>(null);
  const [removing, setRemoving] = useState<Domain | null>(null);
  return (
    <div>
      <PageHeader title={t('nav.domains')}>
        {user?.role === 'SUPER_ADMIN' && <Button variant="secondary" disabled={busy} onClick={() => run(() => api('/api/domains/sync', { method: 'POST' }), t('domains.synced'))}><RefreshCw size={16} aria-hidden="true" />{t('domains.syncAll')}</Button>}
        {write && <Button onClick={() => setEdit('new')}><Plus size={16} aria-hidden="true" />{t('domains.add')}</Button>}
      </PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('common.name'), cell: (r) => <Link className="font-medium text-primary hover:underline" to={`/domains/${r.id}`}>{r.name}</Link> },
            { header: t('common.status'), cell: (r) => <Badge variant={r.isActive ? 'success' : 'neutral'}>{r.isActive ? t('common.active') : t('common.inactive')}</Badge> },
            { header: t('nav.mailboxes'), cell: (r) => `${r.mailboxCount} / ${r.maxMailboxes}` },
            { header: t('nav.aliases'), cell: (r) => `${r.aliasCount} / ${r.maxAliases}` },
            { header: t('domains.sync'), cell: (r) => <Badge variant={r.syncStatus === 'SYNCED' ? 'success' : 'warning'}>{te('sync', r.syncStatus)}</Badge> },
            {
              header: t('common.actions'),
              cell: (r) =>
                write ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setEdit(r)}><Pencil size={14} aria-hidden="true" />{t('common.edit')}</Button>
                    <Button variant="secondary" size="sm" onClick={() => run(() => api(`/api/domains/${r.id}`, { method: 'PUT', body: { isActive: !r.isActive } }))}><Power size={14} aria-hidden="true" />{r.isActive ? t('common.deactivate') : t('common.activate')}</Button>
                    <Button variant="secondary" size="sm" onClick={() => run(() => api(`/api/domains/${r.id}/sync`, { method: 'POST' }), t('domains.synced'))}><RefreshCw size={14} aria-hidden="true" />{t('domains.sync')}</Button>
                    <Button variant="danger" size="sm" onClick={() => setRemoving(r)}><Trash2 size={14} aria-hidden="true" />{t('common.delete')}</Button>
                  </div>
                ) : null,
            },
          ]}
        />
      </PageState>
      {edit && <DomainForm domain={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.name ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/domains/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}

interface DnsRecord { kind: string; type: string; name: string; value: string; priority?: number; note?: string }
interface DnsResult extends DnsRecord { status: 'CONFIGURED' | 'MISSING' | 'INVALID' | 'PENDING' | 'UNKNOWN'; found: string[]; message: string }
const TONE = { CONFIGURED: 'success', MISSING: 'danger', INVALID: 'danger', PENDING: 'warning', UNKNOWN: 'neutral' } as const;

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [done, setDone] = useState(false);
  const Icon = done ? Check : Copy;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('common.copy')}
      title={t('common.copy')}
      onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); toast('success', t('common.copied')); }, () => toast('error', t('common.error')))}
    >
      <Icon size={14} aria-hidden="true" />
    </Button>
  );
}

function DnsTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const records = useQuery({ queryKey: ['dns-records', id], queryFn: () => api<{ records: DnsRecord[]; message: string }>(`/api/domains/${id}/dns-records`) });
  const check = useQuery({ queryKey: ['dns-check', id], enabled: false, queryFn: () => api<{ results: DnsResult[]; checkedAt: string }>(`/api/domains/${id}/dns-check`) });
  const statusOf = (r: DnsRecord) => check.data?.results.find((x) => x.kind === r.kind && x.name === r.name);
  return (
    <PageState loading={records.isLoading} error={records.error} onRetry={() => records.refetch()}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{t('domains.createRecords')}</p>
          <Button disabled={check.isFetching} onClick={() => check.refetch()}><RefreshCw size={16} aria-hidden="true" className={check.isFetching ? 'animate-spin' : ''} />{check.isFetching ? t('common.loading') : t('domains.checkDns')}</Button>
        </div>
        {check.error && <p className="text-sm text-destructive">{(check.error as Error).message}</p>}
        <GlassCard flush className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-foreground/5 text-xs uppercase tracking-wide text-muted-foreground"><tr>{['kind', 'type', 'name', 'value', 'status'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{t(`dns.${h}`)}</th>)}</tr></thead>
            <tbody>
              {records.data?.records.map((r) => {
                const s = statusOf(r);
                return (
                  <tr key={r.kind + r.name} className="border-t border-border/50 align-top hover:bg-foreground/5">
                    <td className="px-4 py-3"><Badge variant="info">{r.kind}</Badge></td>
                    <td className="px-4 py-3 font-mono text-xs">{r.type}{r.priority !== undefined ? ` (${r.priority})` : ''}</td>
                    <td className="px-4 py-3"><div className="flex items-start gap-1"><span className="break-all">{r.name}</span><CopyButton text={r.name} /></div></td>
                    <td className="px-4 py-3"><div className="flex items-start gap-1"><span className="max-w-md break-all font-mono text-xs">{r.value}</span><CopyButton text={r.value} /></div></td>
                    <td className="px-4 py-3">{s ? <span title={s.message}><Badge variant={TONE[s.status]}>{te('dns', s.status)}</Badge></span> : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </GlassCard>
      </div>
    </PageState>
  );
}

export function DomainDetail() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { user } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState<'overview' | 'dns'>('overview');
  const [edit, setEdit] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { run, busy } = useAct(['domains', 'domain']);
  const q = useQuery({ queryKey: ['domain', id], queryFn: () => api<Domain & { mailcowStatus: string }>(`/api/domains/${id}`) });
  const d = q.data;
  const write = can(user?.role, 'domain:write');
  return (
    <div>
      <PageHeader title={d?.name ?? t('nav.domains')}>
        <Link to="/domains"><Button variant="secondary">{t('common.back')}</Button></Link>
        {d && write && <Button variant="secondary" onClick={() => setEdit(true)}><Pencil size={16} aria-hidden="true" />{t('common.edit')}</Button>}
        {d && write && <Button variant="danger" onClick={() => setRemoving(true)}><Trash2 size={16} aria-hidden="true" />{t('common.delete')}</Button>}
      </PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {d && (
          <div className="space-y-4">
            <Tabs tabs={[{ id: 'overview', label: t('domains.overview') }, { id: 'dns', label: 'DNS' }]} value={tab} onChange={(v) => setTab(v as 'overview' | 'dns')} />
            {tab === 'overview' ? (
              <GlassCard><dl className="grid max-w-xl grid-cols-2 gap-3 text-sm">
                <dt className="text-muted-foreground">{t('common.status')}</dt><dd><Badge variant={d.isActive ? 'success' : 'neutral'}>{d.isActive ? t('common.active') : t('common.inactive')}</Badge></dd>
                <dt className="text-muted-foreground">Mailcow</dt><dd>{d.mailcowStatus === 'unavailable' ? t('dashboard.unreachable') : d.mailcowStatus}</dd>
                <dt className="text-muted-foreground">{t('domains.description')}</dt><dd>{d.description || '—'}</dd>
                <dt className="text-muted-foreground">{t('nav.mailboxes')}</dt><dd>{d.mailboxCount} / {d.maxMailboxes}</dd>
                <dt className="text-muted-foreground">{t('nav.aliases')}</dt><dd>{d.aliasCount} / {d.maxAliases}</dd>
                <dt className="text-muted-foreground">{t('domains.totalQuotaMiB')}</dt><dd>{d.totalQuotaMiB}</dd>
                <dt className="text-muted-foreground">{t('domains.defaultMailboxQuotaMiB')}</dt><dd>{d.defaultMailboxQuotaMiB}</dd>
                <dt className="text-muted-foreground">{t('domains.maxMailboxQuotaMiB')}</dt><dd>{d.maxMailboxQuotaMiB}</dd>
              </dl></GlassCard>
            ) : (
              <DnsTab id={id} />
            )}
          </div>
        )}
      </PageState>
      {edit && d && <DomainForm domain={d} onClose={() => setEdit(false)} />}
      <ConfirmDeleteDialog
        open={removing}
        name={d?.name ?? ''}
        busy={busy}
        onCancel={() => setRemoving(false)}
        onConfirm={async (n) => { if (await run(() => del(`/api/domains/${id}`, n), t('common.deleted'))) nav('/domains'); }}
      />
    </div>
  );
}
