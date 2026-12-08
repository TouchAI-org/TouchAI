// The homepage is built twice: Chinese at / and English at /en/. Components take `lang` and pick
// their copy inline with t('中文', 'English'), so both languages share one template (the language
// switch swaps text in place by walking the two pages side by side; see scripts/switches.ts).
export type Lang = 'zh' | 'en';
export const tr =
    (lang: Lang) =>
    (zh: string, en: string): string =>
        lang === 'en' ? en : zh;
export const htmlLang = (lang: Lang) => (lang === 'en' ? 'en' : 'zh-CN');
export const homePath = (lang: Lang) => (lang === 'en' ? '/en/' : '/');
