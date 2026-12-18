import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useToast } from '../components/toast';
import { api, type Page } from './api';
import type { Role } from './auth';

export interface Domain {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  organizationId: string;
  maxMailboxes: number;
  maxAliases: number;
  totalQuotaMiB: number;
  defaultMailboxQuotaMiB: number;
  maxMailboxQuotaMiB: number;
  syncStatus: string;
  mailboxCount: number;
  aliasCount: number;
}

type Action = 'domain:write' | 'mail:write' | 'user:manage' | 'org:manage';
/** Mirrors the server permission matrix (server stays authoritative). */
export function can(role: Role | undefined, action: Action): boolean {
  if (!role) return false;
  if (role === 'SUPER_ADMIN') return true;
  if (action === 'org:manage') return false;
  if (action === 'mail:write') return role !== 'VIEWER';
  return role === 'ADMIN';
}

/** Paged list with search; keeps the previous page visible while a new one loads. */
export function usePaged<T>(key: string, path: string, extra: Record<string, string | undefined> = {}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const q = useQuery({
    queryKey: [key, page, search, extra],
    queryFn: () => api<Page<T>>(path, { query: { page, pageSize: 20, search, ...extra } }),
    placeholderData: keepPreviousData,
  });
  return { q, page, setPage, onSearch: (s: string) => { setSearch(s); setPage(1); } };
}

export function useDomainOptions() {
  return useQuery({ queryKey: ['domain-options'], queryFn: () => api<Page<Domain>>('/api/domains', { query: { pageSize: 100 } }) });
}

/** Runs a mutation: toasts errors/success, refreshes the given query keys. Returns true on success. */
export function useAct(keys: string[]) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      for (const k of keys) await qc.invalidateQueries({ queryKey: [k] });
      if (ok) toast('success', ok);
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy };
}

export const del = (path: string, confirm: string) => api(path, { method: 'DELETE', body: { confirm } });
