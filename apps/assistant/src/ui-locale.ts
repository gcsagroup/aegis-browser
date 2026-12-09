import {uiMessages} from './ui-messages.ts';

export const UI_LOCALES = ['zh-CN', 'en', 'zh-TW'] as const;
export type UiLocale = typeof UI_LOCALES[number];
/** Same three language families as the browser's Aegis settings. An absent
 * standalone launch retains its Chinese default; unsupported languages use English. */
export function normalizeUiLocale(value?: string): UiLocale {
  if (!value) return 'zh-CN';
  const locale = value.replaceAll('_', '-').toLowerCase();
  if (/^zh-(?:tw|hk|mo|hant)(?:-|$)/.test(locale)) return 'zh-TW';
  return /^zh(?:-|$)/.test(locale) ? 'zh-CN' : 'en';
}
export function uiLocale(): UiLocale {
  return normalizeUiLocale(globalThis.document?.documentElement.lang);
}
export type UiFields = Readonly<Record<string, string | number>>;
/** Product-owned labels only. Never pass model prose, document contents or
 * an unclassified provider error here. No DOM observer and no preference store.
 * Like DSH LocaleRuntime, replacement is a single pass: values cannot inject
 * another placeholder. Callers use textContent/attributes, never innerHTML. */
export function uiText(message: string, fields: UiFields = {}, locale = uiLocale()): string {
  const row = Object.hasOwn(uiMessages, message) ? uiMessages[message as keyof typeof uiMessages] : undefined;
  const text = !row ? message : locale === 'zh-CN' ? ('2' in row ? row[2] ?? message : message) : row[locale === 'en' ? 0 : 1];
  return text.replace(/\{(\w+)\}/g, (placeholder, key: string) => Object.hasOwn(fields, key) ? String(fields[key]) : placeholder);
}
