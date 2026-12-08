// STUB for the website (not from pr-920): replaces a Tauri/store/i18n dependency of the vendored UI.
// The site shows no privacy annotations on these mocks, as with the filter switched off.
export function usePrivacyStore() {
    return {
        privacyFilterSettings: { enabled: false },
        reviewGeneration: 0,
        hasPrivacyAnnotations: (_id?: number) => false,
        selectPrivacyAnnotations: (_id?: number, _text?: string, _hash?: string) => [],
    };
}
