import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, NAV } from './components/Layout';
import { PageState } from './components/PageState';
import { useAuth } from './lib/auth';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { Aliases } from './pages/Aliases';
import { Dashboard } from './pages/Dashboard';
import { DomainDetail, Domains } from './pages/Domains';
import { Lists } from './pages/Lists';
import { MailboxDetail, Mailboxes } from './pages/Mailboxes';
import { Organizations } from './pages/Organizations';
import { Audit } from './pages/Audit';
import { Backups } from './pages/Backups';
import { Monitoring } from './pages/Monitoring';
import { Security } from './pages/Security';
import { SettingsPage } from './pages/Settings';
import { Statistics } from './pages/Statistics';
import { Users } from './pages/Users';

const PAGES: Record<string, React.ReactNode> = {
  '/organizations': <Organizations />,
  '/users': <Users />,
  '/domains': <Domains />,
  '/mailboxes': <Mailboxes />,
  '/aliases': <Aliases />,
  '/lists': <Lists />,
  '/monitoring': <Monitoring />,
  '/statistics': <Statistics />,
  '/security': <Security />,
  '/audit': <Audit />,
  '/backups': <Backups />,
  '/settings': <SettingsPage />,
};

function Protected({ roles, children }: { roles?: string[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  if (loading) return <PageState loading>{null}</PageState>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <p className="p-6 text-sm text-destructive">{t('common.error')} (403)</p>;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="domains/:id" element={<DomainDetail />} />
        <Route path="mailboxes/:id" element={<MailboxDetail />} />
        {NAV.filter((n) => n.path !== '/').map((n) => (
          <Route
            key={n.path}
            path={n.path}
            element={
              <Protected roles={n.roles}>
                {PAGES[n.path]}
              </Protected>
            }
          />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
