// STUB for the website (not from pr-920): replaces a Tauri/store/i18n dependency of the vendored UI.
import { ref } from 'vue';
export const languageIconsRevision = ref(0);
export function getLanguageIcon(_lang?: string): string {
    return '';
}
export function normalizeLanguageIdentifier(lang?: string): string {
    return (lang ?? '').toLowerCase();
}
