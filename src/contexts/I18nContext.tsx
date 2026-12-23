import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { installDomTranslator, translateSubtree } from '../i18n/domTranslator';
import {
  AppLocale,
  I18nScope,
  KEY_DICTIONARY,
  LOCALE_FULL_NAMES,
  LOCALE_LABELS,
  SCOPE_LABELS,
  translateText,
} from '../i18n/translations';

export type { AppLocale, I18nScope };

const SCOPE_STORAGE_KEYS: Record<I18nScope, string> = {
  public: 'tanacolis_locale_public_v1',
  agent: 'tanacolis_locale_agent_v1',
  admin: 'tanacolis_locale_admin_v1',
};

function readScopeLocale(scope: I18nScope): AppLocale {
  try {
    const saved = window.localStorage.getItem(SCOPE_STORAGE_KEYS[scope]);
    if (saved === 'mg' || saved === 'en' || saved === 'fr') return saved;
  } catch {
    // ignore storage read errors
  }
  return 'fr';
}

function writeScopeLocale(scope: I18nScope, locale: AppLocale): void {
  try {
    window.localStorage.setItem(SCOPE_STORAGE_KEYS[scope], locale);
  } catch {
    // ignore storage quota errors
  }
}

interface I18nContextValue {
  scope: I18nScope;
  setScope: (nextScope: I18nScope) => void;
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  t: (key: string, fallback?: string) => string;
  tr: (text: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  scope: 'public',
  setScope: () => {},
  locale: 'fr',
  setLocale: () => {},
  t: (key, fallback) => fallback || KEY_DICTIONARY.fr[key] || key,
  tr: (text) => text,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [scope, setScopeState] = useState<I18nScope>('public');
  const [localesByScope, setLocalesByScope] = useState<Record<I18nScope, AppLocale>>(() => ({
    public: readScopeLocale('public'),
    agent: readScopeLocale('agent'),
    admin: readScopeLocale('admin'),
  }));

  const locale = localesByScope[scope];
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const setScope = useCallback((nextScope: I18nScope) => {
    setScopeState((prev) => (prev === nextScope ? prev : nextScope));
  }, []);

  const setLocale = useCallback(
    (next: AppLocale) => {
      setLocalesByScope((prev) => {
        if (prev[scope] === next) return prev;
        return { ...prev, [scope]: next };
      });
      writeScopeLocale(scope, next);
    },
    [scope]
  );

  // Keep <html lang> and document.title aligned with the active space's language
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      const titles: Record<AppLocale, string> = {
        fr: 'TanaColis — Suivi & Logistique RN5 Madagascar',
        mg: 'TanaColis — Fanaraha-maso & Fitaterana RN5 Madagasikara',
        en: 'TanaColis — RN5 Parcel Tracking & Logistics Madagascar',
      };
      document.title = titles[locale];
    }
  }, [locale]);

  // Install React-safe DOM translator once and re-run on space or language changes
  useEffect(() => {
    return installDomTranslator(() => localeRef.current);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    // Allow React to finish flushing the current render commit before translating newly switched scope
    const id = window.requestAnimationFrame(() => {
      translateSubtree(document.body, locale);
    });
    return () => window.cancelAnimationFrame(id);
  }, [locale, scope]);

  const t = useCallback(
    (key: string, fallback?: string) => {
      return KEY_DICTIONARY[locale][key] || KEY_DICTIONARY.fr[key] || fallback || key;
    },
    [locale]
  );

  const tr = useCallback((text: string) => translateText(text, locale), [locale]);

  const value = useMemo(
    () => ({ scope, setScope, locale, setLocale, t, tr }),
    [scope, setScope, locale, setLocale, t, tr]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

const LOCALE_ORDER: readonly AppLocale[] = ['fr', 'mg', 'en'];

export function LanguageToggle() {
  const { scope, locale, setLocale } = useI18n();
  const scopeLabel = SCOPE_LABELS[scope][locale];

  return (
    <div
      data-no-translate
      role="group"
      aria-label={`${scopeLabel} — FR / MG / EN`}
      title={scopeLabel}
      className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-lg shrink-0 min-h-[34px] sm:min-h-[36px]"
    >
      <Globe className="w-3.5 h-3.5 text-emerald-700 ml-1.5 mr-0.5 shrink-0 hidden sm:inline" aria-hidden="true" />
      {LOCALE_ORDER.map((code) => {
        const active = locale === code;
        return (
          <button
            key={code}
            type="button"
            onClick={() => setLocale(code)}
            aria-pressed={active}
            title={`${LOCALE_FULL_NAMES[code]} (${scopeLabel})`}
            className={`px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-bold rounded-md transition-colors whitespace-nowrap min-h-[26px] sm:min-h-[28px] ${
              active
                ? 'bg-emerald-700 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
            }`}
          >
            {LOCALE_LABELS[code]}
          </button>
        );
      })}
    </div>
  );
}
