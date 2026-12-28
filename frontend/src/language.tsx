import { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { isLanguage, translator } from './i18n';
import type { Language, Translate } from './i18n';

const storageKey = 'briefready.language';
const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void; t: Translate }>(
  { language: 'en', setLanguage: () => {}, t: translator('en') },
);

function initialLanguage(): Language {
  try {
    const value = localStorage.getItem(storageKey);
    if (isLanguage(value)) return value;
  } catch { /* The interface still works without storage. */ }
  return 'en';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = translator(language)('BriefReady — A clearer brief');
    try { localStorage.setItem(storageKey, language); } catch { /* Keep the selection in memory. */ }
  }, [language]);
  const value = useMemo(() => ({ language, setLanguage, t: translator(language) }), [language]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() { return useContext(LanguageContext); }
