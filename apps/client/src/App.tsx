import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, NAV } from './components/Layout';
import { PageState } from './components/PageState';
import { useAuth } from './lib/auth';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { ComingSoon, Dashboard } from './pages/Placeholders';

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
        {NAV.filter((n) => n.path !== '/').map((n) => (
          <Route
            key={n.path}
            path={n.path}
            element={
              <Protected roles={n.roles}>
                <ComingSoon navKey={n.key} />
              </Protected>
            }
          />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
