import { Mail } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { ThemeToggle } from '../components/theme';
import { useToast } from '../components/toast';
import { Button, Field, Input } from '../components/ui';
import { useAuth } from '../lib/auth';

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <LanguageSwitcher />
        <ThemeToggle />
      </div>
      <div className="glass-strong w-full max-w-sm space-y-4 rounded-glass p-8">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-control bg-primary text-primary-foreground">
            <Mail size={20} />
          </span>
          <h1 className="font-display text-xl font-bold">{title}</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  return (
    <Shell title={t('auth.signInTitle')}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await login(email, password);
            nav('/', { replace: true });
          } catch (err) {
            toast('error', err instanceof Error ? err.message : t('common.error'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={t('auth.email')}>
          <Input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('auth.password')}>
          <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" disabled={busy}>
          {t('auth.signIn')}
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {t('auth.noAccount')}{' '}
        <Link to="/register" className="font-medium text-primary underline">
          {t('auth.register')}
        </Link>
      </p>
    </Shell>
  );
}

export function RegisterPage() {
  const { register, login } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', organizationName: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Shell title={t('auth.registerTitle')}>
      <p className="text-sm text-muted-foreground">{t('auth.registerHint')}</p>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await register(f);
            await login(f.email, f.password);
            nav('/', { replace: true });
          } catch (err) {
            toast('error', err instanceof Error ? err.message : t('common.error'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label={t('auth.name')}>
          <Input required value={f.name} onChange={set('name')} />
        </Field>
        <Field label={t('auth.organization')}>
          <Input required value={f.organizationName} onChange={set('organizationName')} />
        </Field>
        <Field label={t('auth.email')}>
          <Input type="email" required autoComplete="username" value={f.email} onChange={set('email')} />
        </Field>
        <Field label={t('auth.password')}>
          <Input type="password" required autoComplete="new-password" value={f.password} onChange={set('password')} />
        </Field>
        <Button type="submit" className="w-full" disabled={busy}>
          {t('auth.register')}
        </Button>
      </form>
      <Link to="/login" className="text-sm font-medium text-primary underline">
        {t('auth.haveAccount')}
      </Link>
    </Shell>
  );
}
