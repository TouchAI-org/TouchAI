import type { AppIconName } from '@components/appIconMap';

import { SEARCH_KEYBINDING_DEFINITIONS } from '@/config/searchKeybindings';
import { type MessageKey, t } from '@/i18n';
import { messages } from '@/i18n/messages';
import { detectDesktopPlatform } from '@/utils/platform';

import { flattenSettingsNavigation, type NavigationSection } from './settingsNavigation';

export interface SettingsSearchResult {
    id: string;
    section: NavigationSection;
    targetId?: string;
    label: string;
    description: string;
    sectionLabel: string;
    icon: AppIconName;
    /** All translations plus the section label; searched but never rendered. */
    haystack: string;
}

interface SearchItemDefinition {
    labelKey: MessageKey;
    descriptionKey?: MessageKey;
    targetId: string;
    requiresPrivacyModel?: boolean;
}

const STORAGE_SETTINGS_SEARCH_ITEMS: readonly SearchItemDefinition[] = [
    {
        labelKey: 'settings.storage.title',
        descriptionKey: 'settings.storage.search.usage',
        targetId: 'storage',
    },
    { labelKey: 'settings.storage.category.attachments', targetId: 'storage-category-attachments' },
    { labelKey: 'settings.storage.category.clipboard', targetId: 'storage-category-clipboard' },
    { labelKey: 'settings.storage.category.thumbnails', targetId: 'storage-category-thumbnails' },
    { labelKey: 'settings.storage.category.temporary', targetId: 'storage-category-temporary' },
    { labelKey: 'settings.storage.category.recordings', targetId: 'storage-category-recordings' },
    { labelKey: 'settings.storage.category.logs', targetId: 'storage-category-logs' },
    { labelKey: 'settings.storage.category.database', targetId: 'storage-category-database' },
    { labelKey: 'settings.storage.category.assets', targetId: 'storage-category-assets' },
    { labelKey: 'settings.storage.category.browser', targetId: 'storage-category-browser' },
    {
        labelKey: 'settings.storage.safeCleanup',
        descriptionKey: 'settings.storage.search.cleanup',
        targetId: 'storage-cleanup',
    },
    {
        labelKey: 'settings.storage.compactDatabase',
        descriptionKey: 'settings.storage.search.compaction',
        targetId: 'storage-compaction',
    },
    { labelKey: 'settings.storage.managedRecordings', targetId: 'storage-recordings' },
    { labelKey: 'settings.storage.managedLogs', targetId: 'storage-logs' },
];

/**
 * Every translation of a message key, so a search matches what the user typed even when it
 * is not in the active interface language. Someone reading the Chinese UI still knows the
 * setting as "start minimized", and the reverse holds too.
 */
function translationsOf(key: MessageKey | undefined): string[] {
    if (!key) return [];

    return Object.values(messages)
        .map((dictionary) => dictionary[key])
        .filter((text): text is string => typeof text === 'string' && text.length > 0);
}

const settingDefinitions: Partial<Record<NavigationSection, SearchItemDefinition[]>> = {
    general: [
        { labelKey: 'settings.general.startOnBoot', targetId: 'start-on-boot' },
        { labelKey: 'settings.general.startMinimized', targetId: 'start-minimized' },
        { labelKey: 'settings.general.windowSize', targetId: 'window-size' },
        {
            labelKey: 'settings.general.sendShortcut',
            descriptionKey: 'settings.general.sendShortcutDescription',
            targetId: 'send-shortcut',
        },
        { labelKey: 'settings.general.conversationFontSize', targetId: 'conversation-font-size' },
        { labelKey: 'settings.general.outputScrollBehavior', targetId: 'output-scroll' },
        { labelKey: 'settings.general.motion.speed', targetId: 'animation-speed' },
        {
            labelKey: 'settings.general.motion.automatic',
            descriptionKey: 'settings.general.motion.automaticDescription',
            targetId: 'automatically-reduce-motion',
        },
        {
            labelKey: 'settings.general.interfaceLanguage',
            descriptionKey: 'settings.general.languageDescription',
            targetId: 'language',
        },
        { labelKey: 'settings.general.update.channelTitle', targetId: 'updates' },
        { labelKey: 'settings.general.update.channelRowLabel', targetId: 'update-channel' },
        { labelKey: 'settings.general.update.autoCheck', targetId: 'update-auto-check' },
    ],
    shortcuts: [
        {
            labelKey: 'settings.general.activationShortcut',
            descriptionKey: 'settings.general.activationShortcutDescription',
            targetId: 'activation-shortcut',
        },
        ...SEARCH_KEYBINDING_DEFINITIONS.map((definition) => ({
            labelKey: definition.labelKey,
            descriptionKey: definition.descriptionKey,
            targetId: definition.id,
        })),
    ],
    'ai-services': [
        { labelKey: 'settings.dataManagement.modelDatabase', targetId: 'model-database' },
        { labelKey: 'settings.ai.providerConfigTitle', targetId: 'provider-config' },
        { labelKey: 'settings.ai.apiEndpoint', targetId: 'provider-endpoint' },
        { labelKey: 'settings.ai.apiKey', targetId: 'provider-api-key' },
        { labelKey: 'settings.ai.modelListTitle', targetId: 'models' },
        { labelKey: 'settings.ai.setDefaultModel', targetId: 'models' },
    ],
    search: [
        { labelKey: 'settings.search.defaultProvider', targetId: 'search-default-provider' },
        { labelKey: 'settings.search.maxResults', targetId: 'search-max-results' },
        { labelKey: 'settings.search.timeout', targetId: 'search-timeout' },
        { labelKey: 'settings.search.section.strategy', targetId: 'search-strategy' },
        { labelKey: 'settings.search.section.provider', targetId: 'search-providers' },
        { labelKey: 'settings.search.section.routing', targetId: 'search-routing' },
        { labelKey: 'settings.search.priority', targetId: 'search-priority' },
        { labelKey: 'settings.search.parallelProviders', targetId: 'search-parallelProviders' },
        { labelKey: 'settings.search.everything.label', targetId: 'search-everything' },
    ],
    'privacy-filter': [
        { labelKey: 'settings.privacyFilter.enabled', targetId: 'privacy-filter-enabled' },
        {
            labelKey: 'settings.privacyFilter.section.ruleCategories',
            targetId: 'privacy-filter-scope',
        },
        {
            labelKey: 'settings.privacyFilter.section.modelCategories',
            targetId: 'privacy-filter-scope',
        },
        {
            labelKey: 'settings.privacyFilter.mode.label',
            targetId: 'privacy-filter-mode',
        },
        {
            labelKey: 'settings.privacyFilter.failureAction.label',
            targetId: 'privacy-filter-failure-action',
            requiresPrivacyModel: true,
        },
        // Model controls are conditional; locating them must not change the active mode.
        { labelKey: 'settings.privacyFilter.model', targetId: 'privacy-filter-mode' },
        {
            labelKey: 'settings.privacyFilter.confidenceThreshold',
            targetId: 'privacy-filter-mode',
        },
        { labelKey: 'settings.privacyFilter.maskedWords', targetId: 'privacy-filter-masked-words' },
        {
            labelKey: 'settings.privacyFilter.records.title',
            targetId: 'privacy-protection-records',
        },
        {
            labelKey: 'settings.privacyFilter.secretPrefixes',
            targetId: 'privacy-filter-secret-prefixes',
        },
    ],
    browser: [
        { labelKey: 'settings.browser.browserDataPath', targetId: 'browser-data-path' },
        { labelKey: 'settings.browser.executablePath', targetId: 'browser-executable' },
        { labelKey: 'settings.browser.defaultHomepage', targetId: 'browser-homepage' },
        { labelKey: 'settings.browser.defaultMode', targetId: 'browser-mode' },
        { labelKey: 'settings.browser.screenshotAttachment', targetId: 'browser-screenshot' },
        { labelKey: 'settings.browser.permissionMode', targetId: 'browser-permission-mode' },
        {
            labelKey: 'settings.browser.existingSessionPolicy',
            targetId: 'browser-existing-session',
        },
        { labelKey: 'settings.browser.blockedDomains', targetId: 'browser-blocked-domains' },
        { labelKey: 'settings.browser.allowedDomains', targetId: 'browser-allowed-domains' },
        { labelKey: 'settings.browser.fingerprintProfile', targetId: 'browser-fingerprint' },
        { labelKey: 'settings.browser.localeTimezone', targetId: 'browser-locale-timezone' },
        {
            labelKey: 'settings.browser.userAgent',
            descriptionKey: 'settings.browser.userAgent.description',
            targetId: 'browser-user-agent',
        },
        { labelKey: 'settings.browser.windowSize', targetId: 'browser-window-size' },
    ],
    'computer-use': [
        { labelKey: 'settings.computerUse.capabilities', targetId: 'computer-use-capabilities' },
        { labelKey: 'settings.computerUse.field.driver', targetId: 'computer-use-driver' },
        {
            labelKey: 'settings.computerUse.field.driverDirectory',
            targetId: 'computer-use-driver-directory',
        },
        { labelKey: 'settings.computerUse.field.cursor', targetId: 'computer-use-cursor' },
        { labelKey: 'settings.computerUse.field.maxImage', targetId: 'computer-use-max-image' },
        { labelKey: 'settings.computerUse.field.approval', targetId: 'computer-use-approval-mode' },
        {
            labelKey: 'settings.computerUse.field.foreground',
            descriptionKey: 'settings.computerUse.hint.foreground',
            targetId: 'computer-use-foreground',
        },
        {
            labelKey: 'settings.computerUse.field.recording',
            targetId: 'computer-use-recording',
        },
    ],
    'data-management': [
        ...STORAGE_SETTINGS_SEARCH_ITEMS,
        { labelKey: 'settings.dataManagement.clearAllSessions', targetId: 'storage-cleanup' },
        { labelKey: 'settings.dataManagement.clearAllMessages', targetId: 'storage-cleanup' },
        { labelKey: 'settings.dataManagement.clearSessionTurns', targetId: 'storage-cleanup' },
        { labelKey: 'settings.dataManagement.retention.label', targetId: 'data-retention' },
        { labelKey: 'settings.storage.location.title', targetId: 'data-location' },
        { labelKey: 'settings.dataManagement.exportSettings', targetId: 'export-settings' },
        { labelKey: 'settings.dataManagement.importSettings', targetId: 'import-settings' },
        {
            labelKey: 'settings.diagnostics.title',
            targetId: 'diagnostics',
        },
        {
            labelKey: 'settings.diagnostics.diagnosticMode',
            targetId: 'diagnostic-mode',
        },
        {
            labelKey: 'settings.diagnostics.exportBundle',
            targetId: 'diagnostic-export',
        },
        {
            labelKey: 'settings.diagnostics.crashRecords',
            targetId: 'storage-cleanup',
        },
        {
            labelKey: 'settings.analytics.title',
            targetId: 'analytics',
        },
        {
            labelKey: 'settings.analytics.share',
            descriptionKey: 'settings.analytics.shareDescription',
            targetId: 'analytics-share',
        },
    ],
};

export function searchSettings(query: string, useLocalPrivacyModel = true): SettingsSearchResult[] {
    const tokens = query.normalize('NFKC').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

    const results = flattenSettingsNavigation().flatMap((section) => {
        const common = { section: section.id, sectionLabel: section.label, icon: section.icon };
        const sectionResult: SettingsSearchResult = {
            ...common,
            id: section.id,
            label: section.label,
            description: section.description,
            haystack: `${section.label} ${section.description}`,
        };
        const definitions = (settingDefinitions[section.id] ?? []).filter(
            (definition) => useLocalPrivacyModel || !definition.requiresPrivacyModel
        );
        return [
            sectionResult,
            ...definitions
                .filter(
                    (definition) =>
                        definition.targetId !== 'search-everything' ||
                        detectDesktopPlatform() === 'windows'
                )
                .map((definition) => ({
                    ...common,
                    id: `${section.id}:${definition.labelKey}`,
                    targetId: definition.targetId,
                    label: t(definition.labelKey),
                    description: definition.descriptionKey ? t(definition.descriptionKey) : '',
                    // Every translation joins the searchable text, so a query typed in another
                    // language still finds the row that is displayed in the active one.
                    haystack: [
                        ...translationsOf(definition.labelKey),
                        ...translationsOf(definition.descriptionKey),
                        section.label,
                    ].join(' '),
                })),
        ];
    });

    return results
        .map((result) => {
            const label = result.label.normalize('NFKC').toLocaleLowerCase();
            const haystack = result.haystack.normalize('NFKC').toLocaleLowerCase();
            const score = tokens.every((token) => haystack.includes(token))
                ? tokens.reduce((total, token) => total + (label.includes(token) ? 2 : 1), 0)
                : 0;
            return { result, score };
        })
        .filter(({ score }) => score > 0)
        .sort((left, right) => right.score - left.score)
        .map(({ result }) => result);
}
