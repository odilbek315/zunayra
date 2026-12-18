import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, refreshAccessToken, setAccessToken, setAuthFailureHandler } from './api';

export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'DOMAIN_ADMIN' | 'VIEWER';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  organizationId: string | null;
}
export interface Organization {
  id: string;
  name: string;
}
interface AuthState {
  user: User | null;
  organization: Organization | null;
  /** true until the initial session restore finished */
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; name: string; organizationName: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);
export const useAuth = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    qc.clear();
  }, [qc]);

  const loadMe = useCallback(async () => {
    const me = await api<{ user: User; organization: Organization | null }>('/api/auth/me');
    setUser(me.user);
    setOrganization(me.organization);
  }, []);

  useEffect(() => {
    setAuthFailureHandler(clear); // ProtectedRoute redirects to /login once user is null
    let cancelled = false;
    (async () => {
      try {
        if (await refreshAccessToken()) await loadMe();
      } catch {
        clear();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clear, loadMe]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      organization,
      loading,
      login: async (email, password) => {
        const r = await api<{ accessToken: string }>('/api/auth/login', { method: 'POST', body: { email, password }, noRefresh: true });
        setAccessToken(r.accessToken);
        await loadMe();
      },
      register: async (input) => {
        await api('/api/auth/register', { method: 'POST', body: input, noRefresh: true });
      },
      logout: async () => {
        try {
          await api('/api/auth/logout', { method: 'POST', noRefresh: true });
        } finally {
          clear();
        }
      },
    }),
    [user, organization, loading, loadMe, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
