import React, { createContext, useContext, useEffect, useState } from 'react';
import { getDictionary, isSupportedLanguageCode, SUPPORTED_LANGUAGES } from '@/src/i18n/translations';
import type { LanguageCode } from '@/src/types/tami';

interface LanguageContextValue {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  toggleLanguage: () => void;
  dict: ReturnType<typeof getDictionary>;
}

const LANG_STORAGE_KEY = 'tami_language_code';

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    if (typeof window === 'undefined') return 'vi';
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isSupportedLanguageCode(saved) ? saved : 'vi';
  });

  useEffect(() => {
    document.documentElement.lang = language;
    window.localStorage.setItem(LANG_STORAGE_KEY, language);
  }, [language]);

  const setLanguage = (next: LanguageCode) => {
    setLanguageState(isSupportedLanguageCode(next) ? next : 'vi');
  };

  const toggleLanguage = () => {
    setLanguageState((prev) => {
      const idx = SUPPORTED_LANGUAGES.findIndex((item) => item.code === prev);
      const nextIdx = (idx + 1) % SUPPORTED_LANGUAGES.length;
      return SUPPORTED_LANGUAGES[nextIdx]?.code || 'vi';
    });
  };

  const dict = getDictionary(language);

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, dict }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
