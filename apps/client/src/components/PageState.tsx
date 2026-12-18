import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import { Button } from './ui';

interface Props {
  loading?: boolean;
  error?: unknown;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}

/** Renders loading / error / empty states, otherwise children. */
export function PageState({ loading, error, empty, emptyText, onRetry, children }: Props) {
  const { t } = useTranslation();
  if (loading) return <p className="p-6 text-sm text-muted-foreground">{t('common.loading')}</p>;
  if (error) {
    const unavailable = error instanceof ApiError && error.code === 'MAILCOW_UNAVAILABLE';
    const msg = unavailable ? 'Mail server unreachable' : error instanceof Error ? error.message : t('common.error');
    return (
      <div className="space-y-3 p-6" role="alert">
        <p className="text-sm text-destructive">{msg}</p>
        {onRetry && (
          <Button variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )}
      </div>
    );
  }
  if (empty) return <p className="p-6 text-sm text-muted-foreground">{emptyText ?? t('common.empty')}</p>;
  return <>{children}</>;
}
