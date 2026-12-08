// STUB for the website (not from pr-920): replaces a Tauri/store/i18n dependency of the vendored UI.
// t() reads the real dictionaries extracted from apps/desktop/src/i18n/messages.ts (+ skillsMessages.ts):
// zh-CN.json and en-US.json; tt() uses textMap.ts's zhToEnTextMap (textMap-en.json) like the app.
// The locale is set per render by the site's mock roots (setSiteLocale), since the homepage is built
// once in Chinese (/) and once in English (/en/).
import zhCN from './zh-CN.json';
import enUS from './en-US.json';
import textMapEn from './textMap-en.json';
export type MessageKey = string;
export type MessageParams = Record<string, string | number>;
export type SourceText = string;
export type AppLocale = 'zh-CN' | 'en-US';
const dicts: Record<AppLocale, Record<string, string>> = { 'zh-CN': zhCN, 'en-US': enUS };
const g = globalThis as { __taiLocale?: AppLocale };
export function setSiteLocale(locale: AppLocale): void {
    g.__taiLocale = locale;
}
export function getLocale(): AppLocale {
    return g.__taiLocale ?? 'zh-CN';
}
function format(text: string, params?: MessageParams): string {
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}
export function t(key: MessageKey, params?: MessageParams): string {
    const dict = dicts[getLocale()];
    return format(dict[key] ?? dicts['zh-CN'][key] ?? key, params);
}
export function tp(key: MessageKey, _count: number, params?: MessageParams): string {
    return t(key, params);
}
export function tt(text: string, params?: MessageParams): string {
    const map = textMapEn as Record<string, string>;
    const message = getLocale() === 'en-US' && Object.hasOwn(map, text) ? map[text]! : text;
    return format(message, params);
}
