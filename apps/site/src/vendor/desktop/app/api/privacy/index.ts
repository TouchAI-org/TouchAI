// STUB for the website (not from pr-920): replaces a Tauri/store/i18n dependency of the vendored UI.
export type PrivacyReviewAnnotation = { start: number; end: number; kind: PrivacyProtectionKind; label?: string };
export type PrivacyProtectionKind = string;
export type PrivacyFilterSettings = { enabled: boolean };
export type PrivacyFilterFailureAction = string;
export async function hashPrivacyText(text: string): Promise<string> {
    return String(text.length);
}
