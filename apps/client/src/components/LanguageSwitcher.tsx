import { Languages } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LANG_KEY } from '../i18n';

const NAMES: Record<string, string> = { en: 'English', uz: "O'zbekcha" };

export function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  const cur = i18n.resolvedLanguage ?? 'en';
  useEffect(() => {
    document.documentElement.lang = cur;
  }, [cur]);
  return (
    <label className="glass-field relative flex items-center gap-1.5 rounded-control px-2 py-1.5 text-sm">
      <Languages size={16} aria-hidden="true" />
      <select
        aria-label={t('common.language')}
        value={cur}
        onChange={(e) => {
          const l = e.target.value;
          void i18n.changeLanguage(l);
          try {
            localStorage.setItem(LANG_KEY, l);
          } catch {
            /* ignore */
          }
        }}
        className="focus-ring cursor-pointer rounded bg-transparent text-sm font-medium text-foreground"
      >
        {Object.entries(NAMES).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
}
