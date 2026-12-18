import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DataTable } from '../components/DataTable';
import { Badge, PageHeader, Select } from '../components/Modal';
import { PageState } from '../components/PageState';
import { Field, Input } from '../components/ui';
import { usePaged } from '../lib/query';

interface Log {
  id: string; createdAt: string; actorEmail: string; action: string; entityType: string;
  result: 'SUCCESS' | 'FAILURE'; ip: string | null;
}

export function Audit() {
  const { t } = useTranslation();
  const [action, setAction] = useState('');
  const [result, setResult] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const { q, page, setPage, onSearch } = usePaged<Log>('audit', '/api/audit-logs', {
    action: action || undefined, result: result || undefined, from: from || undefined, to: to || undefined,
  });
  return (
    <div>
      <PageHeader title={t('nav.audit')} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('ops.action')}><Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="mailbox.create" /></Field>
        <Field label={t('ops.result')}>
          <Select value={result} onChange={(e) => setResult(e.target.value)}>
            <option value="">{t('ops.allResults')}</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="FAILURE">FAILURE</option>
          </Select>
        </Field>
        <Field label={t('ops.from')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t('ops.to')}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <PageState loading={q.isLoading} error={q.error} onRetry={() => q.refetch()}>
        <DataTable
          rows={q.data?.items ?? []} total={q.data?.total ?? 0} page={page} pageSize={20} onPageChange={setPage} onSearch={onSearch} rowKey={(r) => r.id}
          columns={[
            { header: t('ops.time'), cell: (r) => r.createdAt.slice(0, 19).replace('T', ' ') },
            { header: t('ops.actor'), cell: (r) => r.actorEmail },
            { header: t('ops.action'), cell: (r) => r.action },
            { header: t('ops.entity'), cell: (r) => r.entityType },
            { header: t('ops.result'), cell: (r) => <Badge tone={r.result === 'SUCCESS' ? 'ok' : 'bad'}>{r.result}</Badge> },
            { header: t('ops.ip'), cell: (r) => r.ip ?? '—' },
          ]}
        />
      </PageState>
    </div>
  );
}
