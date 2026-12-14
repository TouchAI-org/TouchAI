import { z } from '@/utils/zod';

export type ScreenshotAttachmentMode = 'always' | 'ask' | 'never';
export type BrowserFingerprintMode = 'off' | 'balanced';
export type BrowserFingerprintProfile = 'off' | 'basic' | 'enhanced';

export const BROWSER_SETTINGS_VERSION = 2;

export interface BrowserDomainRule {
    domain: string;
}

export interface BrowserSettingsConfig {
    version: typeof BROWSER_SETTINGS_VERSION;
    enabled: boolean;
    headless: boolean;
    browserExecutablePath: string;
    browserDataPath: string;
    defaultHomepage: string;
    screenshotAttachmentMode: ScreenshotAttachmentMode;
    fingerprintProfile: BrowserFingerprintProfile;
    fingerprintMode: BrowserFingerprintMode;
    fingerprintLocale: string;
    fingerprintTimezone: string;
    fingerprintUserAgent: string;
    fingerprintWindowSize: string;
    fingerprintStealthScript: boolean;
    blockedDomains: BrowserDomainRule[];
}

export const BROWSER_SETTINGS_KEY = 'browser_settings';

export const DEFAULT_BROWSER_SETTINGS: BrowserSettingsConfig = {
    version: BROWSER_SETTINGS_VERSION,
    enabled: true,
    headless: false,
    browserExecutablePath: '',
    browserDataPath: '',
    defaultHomepage: 'https://touch-ai.org',
    screenshotAttachmentMode: 'ask',
    fingerprintProfile: 'off',
    fingerprintMode: 'off',
    fingerprintLocale: 'zh-CN',
    fingerprintTimezone: 'Asia/Shanghai',
    fingerprintUserAgent: '',
    fingerprintWindowSize: '1366,768',
    fingerprintStealthScript: false,
    blockedDomains: [],
};

const screenshotAttachmentModeSchema = z.enum(['always', 'ask', 'never']);
const fingerprintModeSchema = z.enum(['off', 'balanced']);
const fingerprintProfileSchema = z.enum(['off', 'basic', 'enhanced']);

const browserSettingsSchema = z
    .object({
        version: z.number().int().optional(),
        enabled: z.boolean().optional(),
        headless: z.boolean().optional(),
        browserExecutablePath: z.string().optional(),
        browserDataPath: z.string().optional(),
        defaultHomepage: z.string().optional(),
        screenshotAttachmentMode: screenshotAttachmentModeSchema.optional(),
        fingerprintProfile: fingerprintProfileSchema.optional(),
        fingerprintMode: fingerprintModeSchema.optional(),
        fingerprintLocale: z.string().optional(),
        fingerprintTimezone: z.string().optional(),
        fingerprintUserAgent: z.string().optional(),
        fingerprintWindowSize: z.string().optional(),
        fingerprintStealthScript: z.boolean().optional(),
        blockedDomains: z.array(z.object({ domain: z.string() })).optional(),
    })
    .passthrough();

function cloneDefaultBrowserSettings(): BrowserSettingsConfig {
    return {
        ...DEFAULT_BROWSER_SETTINGS,
        blockedDomains: [],
    };
}

function normalizeDomainRules(value: BrowserDomainRule[] | undefined): BrowserDomainRule[] {
    if (!value) {
        return [];
    }

    const seen = new Set<string>();
    const rules: BrowserDomainRule[] = [];
    for (const rule of value) {
        const domain = rule.domain.trim().toLowerCase();
        if (!domain || seen.has(domain)) {
            continue;
        }
        seen.add(domain);
        rules.push({ domain });
    }
    return rules;
}

function fingerprintProfileFromLegacy(
    mode: BrowserFingerprintMode | undefined,
    stealthScript: boolean | undefined
): BrowserFingerprintProfile {
    if (mode !== 'balanced') {
        return 'off';
    }

    return stealthScript === false ? 'basic' : 'enhanced';
}

function fingerprintModeFromProfile(profile: BrowserFingerprintProfile): BrowserFingerprintMode {
    return profile === 'off' ? 'off' : 'balanced';
}

function fingerprintStealthScriptFromProfile(profile: BrowserFingerprintProfile): boolean {
    return profile === 'enhanced';
}

export function parseBrowserSettingsConfig(configJson: string | null): BrowserSettingsConfig {
    if (!configJson) {
        return cloneDefaultBrowserSettings();
    }

    try {
        const parsed = browserSettingsSchema.safeParse(JSON.parse(configJson));
        if (!parsed.success) {
            return cloneDefaultBrowserSettings();
        }

        const data = parsed.data;
        const fingerprintProfile =
            data.fingerprintProfile ??
            fingerprintProfileFromLegacy(data.fingerprintMode, data.fingerprintStealthScript);
        return {
            version: BROWSER_SETTINGS_VERSION,
            enabled: data.enabled ?? DEFAULT_BROWSER_SETTINGS.enabled,
            headless: data.headless ?? DEFAULT_BROWSER_SETTINGS.headless,
            browserExecutablePath: data.browserExecutablePath?.trim() ?? '',
            browserDataPath: data.browserDataPath?.trim() ?? '',
            defaultHomepage:
                data.defaultHomepage?.trim() ?? DEFAULT_BROWSER_SETTINGS.defaultHomepage,
            screenshotAttachmentMode:
                data.screenshotAttachmentMode ?? DEFAULT_BROWSER_SETTINGS.screenshotAttachmentMode,
            fingerprintProfile,
            fingerprintMode: fingerprintModeFromProfile(fingerprintProfile),
            fingerprintLocale:
                data.fingerprintLocale?.trim() || DEFAULT_BROWSER_SETTINGS.fingerprintLocale,
            fingerprintTimezone:
                data.fingerprintTimezone?.trim() || DEFAULT_BROWSER_SETTINGS.fingerprintTimezone,
            fingerprintUserAgent: data.fingerprintUserAgent?.trim() ?? '',
            fingerprintWindowSize:
                normalizeFingerprintWindowSize(data.fingerprintWindowSize) ??
                DEFAULT_BROWSER_SETTINGS.fingerprintWindowSize,
            fingerprintStealthScript: fingerprintStealthScriptFromProfile(fingerprintProfile),
            blockedDomains: normalizeDomainRules(data.blockedDomains),
        };
    } catch {
        return cloneDefaultBrowserSettings();
    }
}

export function serializeBrowserSettingsConfig(config: BrowserSettingsConfig): string {
    const fingerprintProfile =
        config.fingerprintProfile ??
        fingerprintProfileFromLegacy(config.fingerprintMode, config.fingerprintStealthScript);
    const normalized: BrowserSettingsConfig = {
        version: BROWSER_SETTINGS_VERSION,
        enabled: config.enabled,
        headless: config.headless,
        browserExecutablePath: config.browserExecutablePath.trim(),
        browserDataPath: config.browserDataPath.trim(),
        defaultHomepage: config.defaultHomepage.trim(),
        screenshotAttachmentMode: config.screenshotAttachmentMode,
        fingerprintProfile,
        fingerprintMode: fingerprintModeFromProfile(fingerprintProfile),
        fingerprintLocale:
            config.fingerprintLocale.trim() || DEFAULT_BROWSER_SETTINGS.fingerprintLocale,
        fingerprintTimezone:
            config.fingerprintTimezone.trim() || DEFAULT_BROWSER_SETTINGS.fingerprintTimezone,
        fingerprintUserAgent: config.fingerprintUserAgent.trim(),
        fingerprintWindowSize:
            normalizeFingerprintWindowSize(config.fingerprintWindowSize) ??
            DEFAULT_BROWSER_SETTINGS.fingerprintWindowSize,
        fingerprintStealthScript: fingerprintStealthScriptFromProfile(fingerprintProfile),
        blockedDomains: normalizeDomainRules(config.blockedDomains),
    };

    return JSON.stringify(normalized);
}

export function normalizeFingerprintWindowSize(value: string | undefined): string | null {
    const match = value?.trim().match(/^(\d{3,5})\s*[,xX]\s*(\d{3,5})$/);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width < 800 || width > 3840 || height < 600 || height > 2160) return null;
    return `${width},${height}`;
}

type BrowserSettingsValidationMessageKey = 'settings.browser.validation.invalidHomepage';

export function getDefaultHomepageError(
    config: BrowserSettingsConfig
): BrowserSettingsValidationMessageKey | null {
    const value = config.defaultHomepage.trim();
    if (!value) {
        return null;
    }

    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:'
            ? null
            : 'settings.browser.validation.invalidHomepage';
    } catch {
        return 'settings.browser.validation.invalidHomepage';
    }
}
