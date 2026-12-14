import type { AppUpdateChannel } from '@/config/appUpdate';
import type { AppLocale } from '@/config/locales';
import type { AnimationSpeed } from '@/config/motion';
import type { OutputScrollBehavior } from '@/config/outputScrolling';
import type { ToolPermissionMode } from '@/config/permissions';
import {
    createDefaultSearchKeybindings,
    isSearchKeybindingShortcutAllowed,
    normalizeSearchKeybindings,
    SEARCH_KEYBINDING_DEFINITIONS,
    type SearchKeybindings,
} from '@/config/searchKeybindings';
import type { SearchWindowDefaultSize, SearchWindowSizePreset } from '@/config/searchWindow';
import { normalizeLocalShortcutString } from '@/utils/shortcuts';

import {
    GENERAL_DERIVED_COMPUTED_BINDINGS,
    GENERAL_SCALAR_SETTING_SPECS,
    GENERAL_SETTINGS_DEFAULTS,
    type GeneralScalarSettingKey,
} from './general';

export type { OutputScrollBehavior } from '@/config/outputScrolling';
export type GeneralSettingKey = GeneralScalarSettingKey | 'search_keybindings';
export type GeneralSettingValue = string | number | boolean | number[] | SearchKeybindings | null;

export interface GeneralSettingsData {
    animationSpeed: AnimationSpeed;
    automaticallyReduceMotion: boolean;
    globalShortcut: string;
    searchKeybindings: SearchKeybindings;
    startOnBoot: boolean;
    startMinimized: boolean;
    outputScrollBehavior: OutputScrollBehavior;
    conversationFontSize: number;
    conversationContentWidth: number;
    searchWindowSizePreset: SearchWindowSizePreset;
    searchWindowDefaultSize: SearchWindowDefaultSize;
    language: AppLocale;
    appUpdateChannel: AppUpdateChannel;
    appUpdateAutoCheck: boolean;
    appUpdateLastCheckedAt: string | null;
    /** 调用明细保留天数；0 表示永久保留 */
    usageDetailRetentionDays: number;
    defaultPermissionMode: ToolPermissionMode;
    favoriteModelIds: number[];
}

type GeneralSettingUpdateRunner = (
    key: GeneralSettingKey,
    value: GeneralSettingValue
) => Promise<void>;

type GeneralSettingFieldValue = GeneralSettingValue;

type GeneralScalarSettingStateKey = Exclude<
    keyof GeneralSettingsData,
    'searchKeybindings' | 'searchWindowDefaultSize'
>;
type GeneralPersistedSettingStateKey = Exclude<
    keyof GeneralSettingsData,
    'searchWindowDefaultSize'
>;

type GeneralSettingUpdaterMap = Record<
    keyof GeneralSettingUpdaters,
    (value: unknown) => Promise<void>
>;

export interface GeneralSettingDefinition {
    key: GeneralSettingKey;
    parsePersisted(raw: string | null, current?: GeneralSettingsData): GeneralSettingFieldValue;
    parseUpdate(value: GeneralSettingValue): GeneralSettingFieldValue;
    apply(target: GeneralSettingsData, value: GeneralSettingFieldValue): void;
    read(source: GeneralSettingsData): GeneralSettingFieldValue;
    serializeValue(value: GeneralSettingFieldValue): string;
    eventValue(value: GeneralSettingFieldValue): GeneralSettingValue;
    persistBeforeApply?: boolean;
    shouldRewritePersisted?(raw: string | null, current?: GeneralSettingsData): boolean;
}

export interface GeneralSettingUpdaters {
    updateAnimationSpeed(speed: AnimationSpeed): Promise<void>;
    updateAutomaticallyReduceMotion(enabled: boolean): Promise<void>;
    updateGlobalShortcut(shortcut: string): Promise<void>;
    updateSearchKeybindings(searchKeybindings: SearchKeybindings): Promise<void>;
    updateStartOnBoot(enabled: boolean): Promise<void>;
    updateStartMinimized(enabled: boolean): Promise<void>;
    updateOutputScrollBehavior(mode: OutputScrollBehavior): Promise<void>;
    updateConversationFontSize(size: number): Promise<void>;
    updateConversationContentWidth(width: number): Promise<void>;
    updateSearchWindowSizePreset(preset: SearchWindowSizePreset): Promise<void>;
    updateLanguage(language: AppLocale): Promise<void>;
    updateAppUpdateChannel(channel: AppUpdateChannel): Promise<void>;
    updateAppUpdateAutoCheck(enabled: boolean): Promise<void>;
    updateAppUpdateLastCheckedAt(checkedAt: string | null): Promise<void>;
    updateUsageDetailRetentionDays(days: number): Promise<void>;
    updateDefaultPermissionMode(mode: ToolPermissionMode): Promise<void>;
    updateFavoriteModelIds(ids: number[]): Promise<void>;
}

export interface ScalarSettingDefinitionOptions {
    key: string;
    stateKey: GeneralScalarSettingStateKey;
    defaultValue: GeneralSettingFieldValue;
    parsePersisted(raw: string | null): GeneralSettingFieldValue;
    parseUpdate(value: GeneralSettingValue): GeneralSettingFieldValue;
    serializeValue?(value: GeneralSettingFieldValue): string;
    eventValue?(value: GeneralSettingFieldValue): GeneralSettingValue;
    afterApply?(target: GeneralSettingsData, value: GeneralSettingFieldValue): void;
    persistBeforeApply?: boolean;
    store?: {
        computedName?: string;
        updaterName?: keyof GeneralSettingUpdaters;
        normalizeUpdate?: (value: unknown) => GeneralSettingValue;
    };
}

export interface GeneralSettingComputedBinding {
    exposedName: string;
    stateKey: keyof GeneralSettingsData;
}

export interface GeneralSettingUpdaterBinding {
    exposedName: keyof GeneralSettingUpdaters;
    key: GeneralSettingKey;
    normalize(value: unknown): GeneralSettingValue;
}

const DEFAULT_GENERAL_SETTINGS: GeneralSettingsData = {
    ...GENERAL_SETTINGS_DEFAULTS,
    searchKeybindings: createDefaultSearchKeybindings(),
} as GeneralSettingsData;

function assignGeneralSettingField(
    target: GeneralSettingsData,
    stateKey: GeneralPersistedSettingStateKey,
    value: GeneralSettingFieldValue
): void {
    (target as unknown as Record<GeneralPersistedSettingStateKey, GeneralSettingFieldValue>)[
        stateKey
    ] = value;
}

function readGeneralSettingField(
    source: GeneralSettingsData,
    stateKey: GeneralPersistedSettingStateKey
): GeneralSettingFieldValue {
    return (source as unknown as Record<GeneralPersistedSettingStateKey, GeneralSettingFieldValue>)[
        stateKey
    ];
}

type RegisteredScalarSettingSpec = ScalarSettingDefinitionOptions & {
    key: GeneralScalarSettingKey;
};

function scalarSettingDefinition(options: RegisteredScalarSettingSpec): GeneralSettingDefinition {
    return {
        key: options.key,
        parsePersisted: options.parsePersisted,
        parseUpdate: options.parseUpdate,
        apply: (target, value) => {
            assignGeneralSettingField(target, options.stateKey, value);
            options.afterApply?.(target, value);
        },
        read: (source) => readGeneralSettingField(source, options.stateKey),
        serializeValue: options.serializeValue ?? String,
        eventValue: options.eventValue ?? String,
        persistBeforeApply: options.persistBeforeApply,
    };
}

function scalarComputedBindings(
    specs: readonly RegisteredScalarSettingSpec[]
): GeneralSettingComputedBinding[] {
    return specs.flatMap((spec) =>
        spec.store?.computedName
            ? [
                  {
                      exposedName: spec.store.computedName,
                      stateKey: spec.stateKey,
                  },
              ]
            : []
    );
}

function scalarUpdaterBindings(
    specs: readonly RegisteredScalarSettingSpec[]
): GeneralSettingUpdaterBinding[] {
    return specs.flatMap((spec) =>
        spec.store?.updaterName
            ? [
                  {
                      exposedName: spec.store.updaterName,
                      key: spec.key,
                      normalize: spec.store.normalizeUpdate ?? String,
                  },
              ]
            : []
    );
}

const LEGACY_SEARCH_INPUT_FOCUS_SHORTCUT = 'Mod+L';
const SEARCH_INPUT_FOCUS_SHORTCUT = 'Mod+E';
const SEARCH_KEEP_VISIBLE_ON_BLUR_SHORTCUT = 'Mod+L';

function migratePersistedSearchKeybindings(
    parsed: Record<string, unknown>,
    globalShortcut: string | undefined
): Record<string, unknown> {
    if ('search.window.keepVisibleOnBlur' in parsed) {
        return parsed;
    }

    const normalizedGlobalShortcut = normalizeLocalShortcutString(globalShortcut);
    const focusShortcut = parsed['search.input.focus'];
    const shouldMigrateFocus =
        typeof focusShortcut === 'string' &&
        normalizeLocalShortcutString(focusShortcut) === LEGACY_SEARCH_INPUT_FOCUS_SHORTCUT &&
        normalizedGlobalShortcut !== SEARCH_INPUT_FOCUS_SHORTCUT &&
        !SEARCH_KEYBINDING_DEFINITIONS.some((definition) => {
            if (definition.id === 'search.input.focus') {
                return false;
            }
            const shortcut = parsed[definition.id];
            return (
                typeof shortcut === 'string' &&
                normalizeLocalShortcutString(shortcut) === SEARCH_INPUT_FOCUS_SHORTCUT &&
                isSearchKeybindingShortcutAllowed(definition, shortcut)
            );
        });

    const migratedBindings = shouldMigrateFocus
        ? { ...parsed, 'search.input.focus': SEARCH_INPUT_FOCUS_SHORTCUT }
        : parsed;
    const hasKeepVisibleConflict =
        normalizedGlobalShortcut === SEARCH_KEEP_VISIBLE_ON_BLUR_SHORTCUT
            ? true
            : SEARCH_KEYBINDING_DEFINITIONS.some((definition) => {
                  if (definition.id === 'search.window.keepVisibleOnBlur') {
                      return false;
                  }
                  const shortcut = migratedBindings[definition.id];
                  return (
                      typeof shortcut === 'string' &&
                      normalizeLocalShortcutString(shortcut) ===
                          SEARCH_KEEP_VISIBLE_ON_BLUR_SHORTCUT &&
                      isSearchKeybindingShortcutAllowed(definition, shortcut)
                  );
              });
    const keepVisibleShortcut = hasKeepVisibleConflict
        ? null
        : SEARCH_KEEP_VISIBLE_ON_BLUR_SHORTCUT;

    return {
        ...migratedBindings,
        'search.window.keepVisibleOnBlur': keepVisibleShortcut,
    };
}

function createLegacyDefaultSearchKeybindings(): Record<string, unknown> {
    const bindings: Record<string, unknown> = { ...createDefaultSearchKeybindings() };
    delete bindings['search.window.keepVisibleOnBlur'];
    bindings['search.input.focus'] = LEGACY_SEARCH_INPUT_FOCUS_SHORTCUT;
    return bindings;
}

function createMigratedDefaultSearchKeybindings(
    globalShortcut: string | undefined
): SearchKeybindings {
    return normalizeSearchKeybindings(
        migratePersistedSearchKeybindings(createLegacyDefaultSearchKeybindings(), globalShortcut)
    );
}

function parsePersistedSearchKeybindings(
    value: string | null,
    current?: GeneralSettingsData
): SearchKeybindings {
    if (!value) {
        return createMigratedDefaultSearchKeybindings(current?.globalShortcut);
    }

    try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return normalizeSearchKeybindings(
                migratePersistedSearchKeybindings(
                    parsed as Record<string, unknown>,
                    current?.globalShortcut
                )
            );
        }
        return normalizeSearchKeybindings(parsed);
    } catch {
        return createMigratedDefaultSearchKeybindings(current?.globalShortcut);
    }
}

function shouldRewritePersistedSearchKeybindings(
    value: string | null,
    current?: GeneralSettingsData
): boolean {
    if (!value) {
        return false;
    }

    try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return false;
        }
        const candidates = parsed as Record<string, unknown>;
        return (
            'search.request.cancel' in candidates ||
            'search.draft.clearAll' in candidates ||
            migratePersistedSearchKeybindings(candidates, current?.globalShortcut) !== candidates
        );
    } catch {
        return false;
    }
}

const SEARCH_KEYBINDINGS_SETTING_DEFINITION: GeneralSettingDefinition = {
    key: 'search_keybindings',
    parsePersisted: parsePersistedSearchKeybindings,
    parseUpdate: (value) => normalizeSearchKeybindings(value),
    apply: (target, value) => {
        target.searchKeybindings = {
            ...(value as SearchKeybindings),
        };
    },
    read: (source) => source.searchKeybindings,
    serializeValue: (value) => JSON.stringify(normalizeSearchKeybindings(value)),
    eventValue: (value) => ({
        ...normalizeSearchKeybindings(value),
    }),
    shouldRewritePersisted: shouldRewritePersistedSearchKeybindings,
};

export const GENERAL_SETTING_DEFINITIONS: readonly GeneralSettingDefinition[] = [
    ...GENERAL_SCALAR_SETTING_SPECS.map(scalarSettingDefinition),
    SEARCH_KEYBINDINGS_SETTING_DEFINITION,
];

export const GENERAL_SETTING_COMPUTED_BINDINGS: readonly GeneralSettingComputedBinding[] = [
    ...scalarComputedBindings(GENERAL_SCALAR_SETTING_SPECS),
    { exposedName: 'searchKeybindings', stateKey: 'searchKeybindings' },
    ...GENERAL_DERIVED_COMPUTED_BINDINGS,
];

export const GENERAL_SETTING_UPDATER_BINDINGS: readonly GeneralSettingUpdaterBinding[] = [
    ...scalarUpdaterBindings(GENERAL_SCALAR_SETTING_SPECS),
    {
        exposedName: 'updateSearchKeybindings',
        key: 'search_keybindings',
        normalize: (value) => normalizeSearchKeybindings(value),
    },
];

const generalSettingDefinitionByKey = new Map(
    GENERAL_SETTING_DEFINITIONS.map((definition) => [definition.key, definition])
);

export function getGeneralSettingDefinition(
    key: GeneralSettingKey
): GeneralSettingDefinition | null {
    return generalSettingDefinitionByKey.get(key) ?? null;
}

export function createGeneralSettingUpdaters(
    updateSetting: GeneralSettingUpdateRunner
): GeneralSettingUpdaters {
    const updaters: Partial<GeneralSettingUpdaterMap> = {};
    for (const binding of GENERAL_SETTING_UPDATER_BINDINGS) {
        updaters[binding.exposedName] = (value) =>
            updateSetting(binding.key, binding.normalize(value));
    }
    return updaters as GeneralSettingUpdaters;
}

export function createDefaultGeneralSettings(): GeneralSettingsData {
    const defaults: GeneralSettingsData = {
        ...DEFAULT_GENERAL_SETTINGS,
        favoriteModelIds: [],
        searchKeybindings: { ...DEFAULT_GENERAL_SETTINGS.searchKeybindings },
        searchWindowDefaultSize: { ...DEFAULT_GENERAL_SETTINGS.searchWindowDefaultSize },
    };
    return defaults;
}

export function cloneGeneralSettingsSnapshot(source: GeneralSettingsData): GeneralSettingsData {
    const snapshot: GeneralSettingsData = {
        animationSpeed: source.animationSpeed,
        automaticallyReduceMotion: source.automaticallyReduceMotion,
        globalShortcut: source.globalShortcut,
        startOnBoot: source.startOnBoot,
        startMinimized: source.startMinimized,
        outputScrollBehavior: source.outputScrollBehavior,
        conversationFontSize: source.conversationFontSize,
        conversationContentWidth: source.conversationContentWidth,
        searchWindowSizePreset: source.searchWindowSizePreset,
        language: source.language,
        appUpdateChannel: source.appUpdateChannel,
        appUpdateAutoCheck: source.appUpdateAutoCheck,
        appUpdateLastCheckedAt: source.appUpdateLastCheckedAt,
        usageDetailRetentionDays: source.usageDetailRetentionDays,
        defaultPermissionMode: source.defaultPermissionMode,
        favoriteModelIds: [...source.favoriteModelIds],
        searchKeybindings: { ...source.searchKeybindings },
        searchWindowDefaultSize: { ...source.searchWindowDefaultSize },
    };
    return snapshot;
}

export function applyGeneralSettingValue(
    target: GeneralSettingsData,
    key: GeneralSettingKey,
    value: GeneralSettingValue
): void {
    const definition = requireGeneralSettingDefinition(key);
    definition.apply(target, definition.parseUpdate(value));
}

export function applyPersistedGeneralSettingValue(
    target: GeneralSettingsData,
    key: GeneralSettingKey,
    value: string | null
): void {
    const definition = requireGeneralSettingDefinition(key);
    definition.apply(target, definition.parsePersisted(value, target));
}

export function serializeGeneralSetting(
    source: GeneralSettingsData,
    key: GeneralSettingKey
): string {
    const definition = requireGeneralSettingDefinition(key);
    return definition.serializeValue(definition.read(source));
}

export function getGeneralSettingEventValue(
    source: GeneralSettingsData,
    key: GeneralSettingKey
): GeneralSettingValue {
    const definition = requireGeneralSettingDefinition(key);
    return definition.eventValue(definition.read(source));
}

function requireGeneralSettingDefinition(key: GeneralSettingKey): GeneralSettingDefinition {
    const definition = getGeneralSettingDefinition(key);
    if (!definition) {
        throw new Error(`Unknown general setting key: ${key}`);
    }
    return definition;
}
