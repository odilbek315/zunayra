import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';

// Add Uzbek later: import uz from './uz.json' and register it under `resources`.
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});
export default i18n;
