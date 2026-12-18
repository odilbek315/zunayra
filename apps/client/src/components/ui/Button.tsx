import type { ButtonHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground shadow-md hover:brightness-110 active:brightness-95',
  secondary: 'glass-field text-foreground hover:bg-card/90',
  outline: 'glass-field text-foreground hover:bg-card/90', // alias of secondary (legacy)
  ghost: 'text-foreground hover:bg-foreground/10',
  danger: 'bg-destructive text-background shadow-md hover:brightness-110 active:brightness-95',
};
const sizes: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1 text-xs',
  md: 'px-3.5 py-2 text-sm',
  lg: 'px-5 py-2.5 text-base',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      className={cx(
        'focus-ring inline-flex cursor-pointer items-center justify-center gap-2 rounded-control font-medium transition duration-150 disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...p}
    />
  );
}

export function FormActions({ busy, onCancel, submitLabel }: { busy?: boolean; onCancel: () => void; submitLabel: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-2 pt-2">
      <Button type="button" variant="secondary" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" disabled={busy}>
        {submitLabel}
      </Button>
    </div>
  );
}
