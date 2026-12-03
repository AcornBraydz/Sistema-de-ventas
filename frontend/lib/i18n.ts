import { en, type TranslationKey } from "./locales/en";
import { es } from "./locales/es";

export type Language = "en" | "es";

export const DEFAULT_LANGUAGE: Language = "es";
export const LANGUAGE_COOKIE = "nodedr-pos-language";
export const LANGUAGE_STORAGE_KEY = "nodedr-pos-language";

export interface LanguageOption {
  code: Language;
  label: string;
  native: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: "es", label: "Spanish (Mexico)", native: "Español (México)" },
  { code: "en", label: "English", native: "English" },
];

export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "es";
}

export function dateLocale(language: Language): string {
  return language === "es" ? "es-MX" : "en-US";
}

export function currentLanguage(): Language {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (isLanguage(stored)) return stored;
    } catch {}
    const match = document.cookie.match(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=([^;]+)`));
    if (match && isLanguage(match[1])) return match[1];
  }
  return DEFAULT_LANGUAGE;
}

const dictionaries: Record<Language, Record<TranslationKey, string>> = { en, es };

export type TranslateParams = Record<string, string | number>;

export function translate(language: Language, key: TranslationKey, params?: TranslateParams): string {
  const value = dictionaries[language]?.[key] ?? dictionaries.en[key] ?? key;
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

export type { TranslationKey };
