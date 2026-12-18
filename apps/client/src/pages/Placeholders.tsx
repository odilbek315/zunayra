import { useTranslation } from 'react-i18next';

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
