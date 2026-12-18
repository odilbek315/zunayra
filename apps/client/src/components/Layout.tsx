import {
  Activity, BarChart3, Building2, ChevronDown, DatabaseBackup, FileText, Globe, LayoutDashboard, List, LogOut, Mail, Menu,
  Settings, Shield, Users, AtSign, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router-dom';
import { LANG_KEY, LANGS } from '../i18n';
import { type Role, useAuth } from '../lib/auth';
import { ThemeToggle } from './theme';
import { Button, cx } from './ui';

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

export function LangSwitcher() {
  const { i18n } = useTranslation();
  const cur = i18n.resolvedLanguage ?? 'en';
  return (
    <div role="group" aria-label="Language" className="glass-field flex rounded-control p-0.5">
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={cur === l}
          onClick={() => {
            void i18n.changeLanguage(l);
            try {
              localStorage.setItem(LANG_KEY, l);
            } catch {
              /* ignore */
            }
          }}
          className={cx(
            'focus-ring cursor-pointer rounded-[0.6rem] px-2.5 py-1 text-xs font-semibold transition',
            cur === l ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!user) return null;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="focus-ring glass-field flex cursor-pointer items-center gap-2 rounded-control py-1 pl-1 pr-2"
      >
        <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:inline">{user.name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="glass-strong absolute right-0 top-full z-50 mt-2 w-56 rounded-control p-2">
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="text-xs text-muted-foreground">{user.role}</p>
          </div>
          <Button role="menuitem" variant="ghost" className="w-full justify-start" onClick={() => void logout()}>
            <LogOut size={14} aria-hidden="true" />
            {t('auth.logout')}
          </Button>
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const { user, organization } = useAuth();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <div className="flex min-h-screen">
      {open && <div className="fixed inset-0 z-20 bg-slate-950/50 backdrop-blur-sm md:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={cx(
          'glass-strong fixed inset-y-0 left-0 z-30 flex w-64 shrink-0 flex-col rounded-none border-y-0 border-l-0 p-3 transition-transform duration-200 md:sticky md:top-0 md:h-screen md:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="mb-4 flex items-center justify-between px-2 py-2">
          <span className="flex items-center gap-2 font-display text-lg font-extrabold">
            <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-control bg-primary text-primary-foreground">
              <Mail size={16} />
            </span>
            {t('app.name')}
          </span>
          <Button variant="ghost" size="sm" className="md:hidden" onClick={() => setOpen(false)} aria-label={t('common.close')}>
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto" aria-label="Main">
          {visibleNav(user.role).map(({ path, key, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              onClick={() => setOpen(false)}
              className={({ isActive }: { isActive: boolean }) =>
                cx(
                  'focus-ring flex items-center gap-3 rounded-control px-3 py-2 text-sm font-medium transition',
                  isActive ? 'bg-primary text-primary-foreground shadow-md' : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground',
                )
              }
            >
              <Icon size={18} aria-hidden="true" />
              {t(`nav.${key}`)}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-20 flex items-center justify-between gap-2 rounded-none border-x-0 border-t-0 px-4 py-2">
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="md:hidden" onClick={() => setOpen(true)} aria-label={t('common.menu')}>
              <Menu size={18} aria-hidden="true" />
            </Button>
            <div className="hidden text-sm font-medium text-muted-foreground md:block">{organization?.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LangSwitcher />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
