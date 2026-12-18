import {
  Activity, BarChart3, Building2, DatabaseBackup, FileText, Globe, LayoutDashboard, List, LogOut, Mail, Menu,
  Settings, Shield, Users, AtSign, type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router-dom';
import { LANG_KEY, LANGS } from '../i18n';
import { type Role, useAuth } from '../lib/auth';
import { ThemeToggle } from './theme';
import { Button } from './ui';

export interface NavItem {
  path: string;
  key: string;
  icon: LucideIcon;
  roles?: Role[];
}
export const NAV: NavItem[] = [
  { path: '/', key: 'dashboard', icon: LayoutDashboard },
  { path: '/organizations', key: 'organizations', icon: Building2, roles: ['SUPER_ADMIN'] },
  { path: '/users', key: 'users', icon: Users, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { path: '/domains', key: 'domains', icon: Globe },
  { path: '/mailboxes', key: 'mailboxes', icon: Mail },
  { path: '/aliases', key: 'aliases', icon: AtSign },
  { path: '/lists', key: 'lists', icon: List },
  { path: '/monitoring', key: 'monitoring', icon: Activity },
  { path: '/statistics', key: 'statistics', icon: BarChart3 },
  { path: '/security', key: 'security', icon: Shield, roles: ['SUPER_ADMIN'] },
  { path: '/audit', key: 'audit', icon: FileText },
  { path: '/backups', key: 'backups', icon: DatabaseBackup, roles: ['SUPER_ADMIN'] },
  { path: '/settings', key: 'settings', icon: Settings, roles: ['SUPER_ADMIN'] },
];
export const visibleNav = (role: Role) => NAV.filter((n) => !n.roles || n.roles.includes(role));

export function Layout() {
  const { user, organization, logout } = useAuth();
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <div className="flex min-h-screen">
      {open && <div className="fixed inset-0 z-20 bg-black/40 md:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={`fixed z-30 h-full w-60 shrink-0 border-r border-border bg-card p-3 transition-transform md:static md:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="mb-4 px-2 py-2 text-lg font-semibold">{t('app.name')}</div>
        <nav className="space-y-1" aria-label="Main">
          {visibleNav(user.role).map(({ path, key, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              onClick={() => setOpen(false)}
              className={({ isActive }: { isActive: boolean }) =>
                `flex items-center gap-2 rounded-md px-3 py-2 text-sm ${isActive ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`
              }
            >
              <Icon size={16} />
              {t(`nav.${key}`)}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border px-4 py-2">
          <Button variant="ghost" className="md:hidden" onClick={() => setOpen(true)} aria-label={t('common.menu')}>
            <Menu size={18} />
          </Button>
          <div className="hidden text-sm text-muted-foreground md:block">{organization?.name}</div>
          <div className="flex items-center gap-2">
            <span className="hidden text-sm sm:inline">
              {user.name} <span className="text-muted-foreground">({user.role})</span>
            </span>
            <select
              aria-label="Language"
              className="rounded-md border border-border bg-background px-2 py-1 text-sm"
              value={i18n.resolvedLanguage ?? 'en'}
              onChange={(e) => {
                void i18n.changeLanguage(e.target.value);
                try {
                  localStorage.setItem(LANG_KEY, e.target.value);
                } catch {
                  /* ignore */
                }
              }}
            >
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
            <ThemeToggle />
            <Button variant="outline" onClick={() => void logout()}>
              <LogOut size={14} />
              {t('auth.logout')}
            </Button>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
