import {uiMessages, type UiMessageId} from './ui-messages.ts';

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
// 只使用内置名称，不能把启动参数原文拼入模型指令。
export function responseLanguage(locale?: UiLocale): string {
  return locale === 'en' ? 'English' : locale === 'zh-TW' ? '繁體中文' : '简体中文';
}
// 服务端生成 Markdown 时没有页面可读取语言。仅在一次同步排版内使用
// 当前窗口的语言，嵌套、异常和下一次导出都不能继承这次的选择。
let exportLocale: UiLocale | undefined;
export function renderExportText(locale: UiLocale, render: () => string): string {
  const previous = exportLocale;
  try { exportLocale = locale; return render(); }
  finally { exportLocale = previous; }
}
export function uiLocale(): UiLocale {
  return exportLocale ?? normalizeUiLocale(typeof document === 'undefined' ? undefined : document.documentElement.lang);
}
export type UiFields = Readonly<Record<string, string | number>>;
const messages = new Map(Object.entries(uiMessages));
// 仅用于产品词条。单次替换参数，原文中的占位符不再展开。
export function uiText(message: UiMessageId, fields: UiFields = {}, locale = uiLocale()): string {
  const row = messages.get(message);
  const text = row ? row[locale === 'en' ? 0 : locale === 'zh-TW' ? 1 : 2] : message;
  return text.replace(/\{(\w+)\}/g, (placeholder, key: string) => Object.hasOwn(fields, key) ? String(fields[key]) : placeholder);
}
