import { CircleAlert, Inbox } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import { Button, GlassCard, Skeleton } from './ui';

interface Props {
  loading?: boolean;
  error?: unknown;
  empty?: boolean;
  emptyText?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}

/** Renders loading skeleton / error / empty states, otherwise children. */
export function PageState({ loading, error, empty, emptyText, onRetry, children }: Props) {
  const { t } = useTranslation();
  if (loading)
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  if (error) {
    const unavailable = error instanceof ApiError && error.code === 'MAILCOW_UNAVAILABLE';
    const msg = unavailable ? t('dashboard.unreachable') : error instanceof Error ? error.message : t('common.error');
    return (
      <GlassCard role="alert" className="mx-auto max-w-md text-center">
        <CircleAlert className="mx-auto mb-2 text-destructive" size={28} aria-hidden="true" />
        <p className="mb-3 text-sm text-destructive">{msg}</p>
        {onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )}
      </GlassCard>
    );
  }
  if (empty)
    return (
      <GlassCard className="mx-auto max-w-md py-8 text-center">
        <Inbox className="mx-auto mb-2 text-muted-foreground" size={28} aria-hidden="true" />
        <p className="text-sm text-muted-foreground">{emptyText ?? t('common.empty')}</p>
      </GlassCard>
    );
  return <>{children}</>;
}
