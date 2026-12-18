import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/auth';

export function Dashboard() {
  const { user } = useAuth();
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold">{t('nav.dashboard')}</h1>
      <p className="text-muted-foreground">{t('dashboard.welcome', { name: user?.name })}</p>
    </div>
  );
}

export function ComingSoon({ navKey }: { navKey: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold">{t(`nav.${navKey}`)}</h1>
      <p className="text-muted-foreground">
        {t('common.comingSoon')} — {t('common.comingSoonText')}
      </p>
    </div>
  );
}
