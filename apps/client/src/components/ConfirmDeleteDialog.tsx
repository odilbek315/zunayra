import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input } from './ui';

interface Props {
  open: boolean;
  /** Exact name the user must type; sent to the API as `{confirm: name}`. */
  name: string;
  busy?: boolean;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}

export function ConfirmDeleteDialog({ open, name, busy, onConfirm, onCancel }: Props) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="del-title" className="w-full max-w-md space-y-4 rounded-lg border border-border bg-card p-6">
        <h2 id="del-title" className="text-lg font-semibold">
          {t('confirm.title', { name })}
        </h2>
        <p className="text-sm text-destructive">{t('confirm.warning')}</p>
        <label className="block space-y-1 text-sm">
          <span>{t('confirm.typeName', { name })}</span>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={typed !== name || busy} onClick={() => onConfirm(typed)}>
            {t('common.delete')}
          </Button>
        </div>
      </div>
    </div>
  );
}
