import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDeleteDialog } from '../components/ConfirmDeleteDialog';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { PageState } from '../components/PageState';
import { ExternalLink, KeyRound, Lock, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { Badge, type BadgeVariant, Button, Field, FormActions, GlassCard, Input, PageHeader, Select } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBytes, formatDateTime, te } from '../lib/format';
import { can, del, useAct, useDomainOptions, usePaged } from '../lib/query';

type Status = 'ACTIVE' | 'DISABLED' | 'LOGIN_DISABLED';
interface Mailbox {
  id: string; address: string; displayName: string; domain: { id: string; name: string };
  quotaMiB: number; usedBytes: string; messageCount: number; status: Status; syncStatus: string;
}
interface Detail extends Mailbox {
  mailcowStatus: 'ok' | 'missing' | 'unavailable';
  lastLogin: { imap: string | null; smtp: string | null; sogo: string | null } | null;
  webmailUrl: string;
}
const TONE: Record<Status, BadgeVariant> = { ACTIVE: 'success', DISABLED: 'danger', LOGIN_DISABLED: 'warning' };

function UsageBar({ used, quotaMiB, label }: { used: string; quotaMiB: number; label?: string }) {
  const pct = quotaMiB > 0 ? Math.min(100, Math.round((Number(used) / (quotaMiB * 1024 * 1024)) * 100)) : 0;
  return (
    <div className="min-w-40">
      <div className="mb-1 flex justify-between gap-2 text-xs text-muted-foreground"><span>{formatBytes(used)} / {quotaMiB} MB</span><span>{pct}%</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct >= 90 ? 'bg-destructive' : pct >= 75 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function MailboxForm({ mailbox, onClose }: { mailbox: Mailbox | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { run, busy } = useAct(['mailboxes', 'mailbox']);
  const domains = useDomainOptions();
  const [f, setF] = useState({ domainId: '', localPart: '', displayName: mailbox?.displayName ?? '', password: '', quotaMiB: mailbox ? String(mailbox.quotaMiB) : '' });
  return (
    <Modal title={mailbox ? t('common.edit') : t('mailboxes.add')} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const quotaMiB = f.quotaMiB ? Number(f.quotaMiB) : undefined;
          const ok = await run(
            () => mailbox
              ? api(`/api/mailboxes/${mailbox.id}`, { method: 'PUT', body: { displayName: f.displayName, quotaMiB } })
              : api('/api/mailboxes', { method: 'POST', body: { domainId: f.domainId, localPart: f.localPart, displayName: f.displayName, password: f.password, quotaMiB } }),
            t('common.saved'),
          );
          if (ok) onClose();
        }}
      >
        {!mailbox && (
          <>
            <Field label={t('nav.domains')}>
              <Select value={f.domainId} onChange={(e) => setF({ ...f, domainId: e.target.value })} required>
                <option value="">—</option>
                {domains.data?.items.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label={t('mailboxes.localPart')}><Input value={f.localPart} onChange={(e) => setF({ ...f, localPart: e.target.value })} required /></Field>
          </>
        )}
        <Field label={t('mailboxes.displayName')}><Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required /></Field>
        {!mailbox && <Field label={t('auth.password')}><Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={10} autoComplete="new-password" /></Field>}
        <Field label={t('mailboxes.quota')}><Input type="number" min={1} value={f.quotaMiB} onChange={(e) => setF({ ...f, quotaMiB: e.target.value })} /></Field>
        <FormActions busy={busy} onCancel={onClose} submitLabel={t('common.save')} />
      </form>
    </Modal>
  );
}

function ResetPassword({ mailbox, onClose }: { mailbox: Mailbox; onClose: () => void }) {
  const { t } = useTranslation();
  const { run, busy } = useAct([]);
  const [password, setPassword] = useState('');
  return (
    <Modal title={`${t('mailboxes.resetPassword')}: ${mailbox.address}`} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => api(`/api/mailboxes/${mailbox.id}/reset-password`, { method: 'POST', body: { password } }), t('common.saved'))) onClose();
        }}
      >
        <Field label={t('auth.password')}><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} autoComplete="new-password" /></Field>
        <FormActions busy={busy} onCancel={onClose} submitLabel={t('common.save')} />
      </form>
    </Modal>
  );
}

/** Row actions shared by the list and detail pages. */
function Actions({ m, run, onEdit, onReset, onDelete }: { m: Mailbox; run: ReturnType<typeof useAct>['run']; onEdit: () => void; onReset: () => void; onDelete: () => void }) {
  const { t } = useTranslation();
  const post = (p: string) => run(() => api(`/api/mailboxes/${m.id}/${p}`, { method: 'POST' }));
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" onClick={onEdit}><Pencil size={14} aria-hidden="true" />{t('common.edit')}</Button>
      <Button variant="secondary" size="sm" onClick={onReset}><KeyRound size={14} aria-hidden="true" />{t('mailboxes.resetPassword')}</Button>
      {m.status === 'ACTIVE' ? (
        <>
          <Button variant="secondary" size="sm" onClick={() => post('block-login')}><Lock size={14} aria-hidden="true" />{t('mailboxes.blockLogin')}</Button>
          <Button variant="secondary" size="sm" onClick={() => post('disable')}><Power size={14} aria-hidden="true" />{t('common.deactivate')}</Button>
        </>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => post('enable')}><Power size={14} aria-hidden="true" />{t('common.activate')}</Button>
      )}
      <Button variant="danger" size="sm" onClick={onDelete}><Trash2 size={14} aria-hidden="true" />{t('common.delete')}</Button>
    </div>
  );
}

export function Mailboxes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const write = can(user?.role, 'mail:write');
  const [domainId, setDomainId] = useState('');
  const [status, setStatus] = useState('');
  const { q, page, setPage, onSearch } = usePaged<Mailbox>('mailboxes', '/api/mailboxes', { domainId: domainId || undefined, status: status || undefined });
  const domains = useDomainOptions();
  const { run, busy } = useAct(['mailboxes']);
  const [edit, setEdit] = useState<Mailbox | 'new' | null>(null);
  const [reset, setReset] = useState<Mailbox | null>(null);
  const [removing, setRemoving] = useState<Mailbox | null>(null);
  return (
    <div>
      <PageHeader title={t('nav.mailboxes')}>
        {write && <Button onClick={() => setEdit('new')}><Plus size={16} aria-hidden="true" />{t('mailboxes.add')}</Button>}
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-2">
        <Select className="max-w-48" aria-label={t('nav.domains')} value={domainId} onChange={(e) => { setDomainId(e.target.value); setPage(1); }}>
          <option value="">{t('common.allDomains')}</option>
          {domains.data?.items.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <Select className="max-w-48" aria-label={t('common.status')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('common.allStatuses')}</option>
          {['ACTIVE', 'DISABLED', 'LOGIN_DISABLED'].map((s) => <option key={s} value={s}>{te('mailbox', s)}</option>)}
        </Select>
      </div>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('mailboxes.address'), cell: (r) => <Link className="font-medium text-primary hover:underline" to={`/mailboxes/${r.id}`}>{r.address}</Link> },
            { header: t('mailboxes.displayName'), cell: (r) => r.displayName },
            { header: t('mailboxes.usage'), cell: (r) => <UsageBar used={r.usedBytes} quotaMiB={r.quotaMiB} label={r.address} /> },
            { header: t('common.status'), cell: (r) => <Badge variant={TONE[r.status]}>{te('mailbox', r.status)}</Badge> },
            { header: t('common.actions'), cell: (r) => write ? <Actions m={r} run={run} onEdit={() => setEdit(r)} onReset={() => setReset(r)} onDelete={() => setRemoving(r)} /> : null },
          ]}
        />
      </PageState>
      {edit && <MailboxForm mailbox={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {reset && <ResetPassword mailbox={reset} onClose={() => setReset(null)} />}
      <ConfirmDeleteDialog
        key={removing?.id}
        open={!!removing}
        name={removing?.address ?? ''}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={async (n) => { if (await run(() => del(`/api/mailboxes/${removing!.id}`, n), t('common.deleted'))) setRemoving(null); }}
      />
    </div>
  );
}

export function MailboxDetail() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { user } = useAuth();
  const nav = useNavigate();
  const write = can(user?.role, 'mail:write');
  const { run, busy } = useAct(['mailboxes', 'mailbox']);
  const q = useQuery({ queryKey: ['mailbox', id], queryFn: () => api<Detail>(`/api/mailboxes/${id}`) });
  const webmail = useQuery({ queryKey: ['webmail'], queryFn: () => api<{ url: string }>('/api/webmail') });
  const [edit, setEdit] = useState(false);
  const [reset, setReset] = useState(false);
  const [removing, setRemoving] = useState(false);
  const m = q.data;
  const pct = m ? Math.min(100, Math.round((Number(m.usedBytes) / (m.quotaMiB * 1024 * 1024)) * 100)) : 0;
  const fmt = (v: string | null | undefined) => formatDateTime(v);
  return (
    <div>
      <PageHeader title={m?.address ?? t('nav.mailboxes')}>
        <Link to="/mailboxes"><Button variant="secondary">{t('common.back')}</Button></Link>
        {webmail.data?.url && <a href={webmail.data.url} target="_blank" rel="noreferrer"><Button><ExternalLink size={16} aria-hidden="true" />{t('mailboxes.openWebmail')}</Button></a>}
      </PageHeader>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        {m && (
          <div className="max-w-2xl space-y-4">
            {m.mailcowStatus !== 'ok' && <p className="glass rounded-control px-4 py-3 text-sm text-destructive">{m.mailcowStatus === 'unavailable' ? t('dashboard.unreachable') : t('mailboxes.missingInMailcow')}</p>}
            <GlassCard title={t('mailboxes.usage')}>
              <div className="mb-2 flex justify-between text-sm"><span>{formatBytes(m.usedBytes)} / {m.quotaMiB} MB</span><span className="font-semibold">{pct}%</span></div>
              <div className="h-3 overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={t('mailboxes.usage')} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full rounded-full ${pct >= 90 ? 'bg-destructive' : pct >= 75 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
              </div>
            </GlassCard>
            <GlassCard><dl className="grid grid-cols-2 gap-3 text-sm">
              <dt className="text-muted-foreground">{t('mailboxes.displayName')}</dt><dd>{m.displayName}</dd>
              <dt className="text-muted-foreground">{t('common.status')}</dt><dd><Badge variant={TONE[m.status]}>{te('mailbox', m.status)}</Badge></dd>
              <dt className="text-muted-foreground">{t('mailboxes.messages')}</dt><dd>{m.messageCount}</dd>
              <dt className="text-muted-foreground">{t('mailboxes.lastLogins')} IMAP</dt><dd>{fmt(m.lastLogin?.imap)}</dd>
              <dt className="text-muted-foreground">{t('mailboxes.lastLogins')} SMTP</dt><dd>{fmt(m.lastLogin?.smtp)}</dd>
              <dt className="text-muted-foreground">{t('mailboxes.lastLogins')} Webmail</dt><dd>{fmt(m.lastLogin?.sogo)}</dd>
            </dl></GlassCard>
            {write && <Actions m={m} run={run} onEdit={() => setEdit(true)} onReset={() => setReset(true)} onDelete={() => setRemoving(true)} />}
          </div>
        )}
      </PageState>
      {edit && m && <MailboxForm mailbox={m} onClose={() => setEdit(false)} />}
      {reset && m && <ResetPassword mailbox={m} onClose={() => setReset(false)} />}
      <ConfirmDeleteDialog
        open={removing}
        name={m?.address ?? ''}
        busy={busy}
        onCancel={() => setRemoving(false)}
        onConfirm={async (n) => { if (await run(() => del(`/api/mailboxes/${id}`, n), t('common.deleted'))) nav('/mailboxes'); }}
      />
    </div>
  );
}
