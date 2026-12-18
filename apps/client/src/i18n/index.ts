import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import uz from './uz.json';

export const LANG_KEY = 'zunayra.lang';
export const LANGS = ['en', 'uz'] as const;

function initialLang(): string {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v && (LANGS as readonly string[]).includes(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return 'en';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, uz: { translation: uz } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});
export default i18n;
