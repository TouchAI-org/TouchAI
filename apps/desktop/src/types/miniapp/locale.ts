/** Locale is host metadata, never inferred from package content. */
export function miniappThemeLocale(theme: unknown): string {
    if (typeof theme === 'object' && theme !== null && '$miniapp' in theme) {
        const snapshot = theme.$miniapp;
        if (
            typeof snapshot === 'object' &&
            snapshot !== null &&
            'locale' in snapshot &&
            typeof snapshot.locale === 'string'
        )
            return snapshot.locale;
    }
    return 'en-US';
}
