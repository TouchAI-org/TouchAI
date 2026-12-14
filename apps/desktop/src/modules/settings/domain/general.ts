import { DEFAULT_APP_UPDATE_CHANNEL, normalizeAppUpdateChannel } from '@/config/appUpdate';
import {
    CONVERSATION_FONT_SIZE,
    normalizeConversationFontSize,
} from '@/config/conversationFontSize';
import { CONVERSATION_WIDTH, normalizeConversationWidth } from '@/config/conversationWidth';
import { type AppLocale, normalizeLocale, resolveFirstLaunchLocale } from '@/config/locales';
import { normalizeAnimationSpeed } from '@/config/motion';
import { OUTPUT_SCROLL_BEHAVIORS } from '@/config/outputScrolling';
import { isToolPermissionMode } from '@/config/permissions';
import {
    DEFAULT_SEARCH_WINDOW_SIZE_PRESET,
    resolveSearchWindowDefaultSize,
    type SearchWindowSizePreset,
    SearchWindowSizePreset as SearchWindowSizePresets,
} from '@/config/searchWindow';
import { z } from '@/utils/zod';

import type {
    GeneralSettingComputedBinding,
    GeneralSettingsData,
    OutputScrollBehavior,
    ScalarSettingDefinitionOptions,
} from './definitions';

const outputScrollBehaviorSchema = z.enum(OUTPUT_SCROLL_BEHAVIORS);
const searchWindowSizePresetSchema = z.enum(
    Object.keys(SearchWindowSizePresets) as [SearchWindowSizePreset, ...SearchWindowSizePreset[]]
);

const DEFAULT_GLOBAL_SHORTCUT = 'Alt+Space';
const DEFAULT_OUTPUT_SCROLL_BEHAVIOR: OutputScrollBehavior = 'auto';
const DEFAULT_LANGUAGE: AppLocale = 'zh-CN';
const DEFAULT_SEARCH_WINDOW_DEFAULT_SIZE = resolveSearchWindowDefaultSize(
    DEFAULT_SEARCH_WINDOW_SIZE_PRESET
);

function normalizeOutputScrollBehavior(value: string | null): OutputScrollBehavior {
    const result = outputScrollBehaviorSchema.safeParse(value);
    return result.success ? result.data : DEFAULT_OUTPUT_SCROLL_BEHAVIOR;
}

function normalizeSearchWindowSizePreset(value: string | null): SearchWindowSizePreset {
    const result = searchWindowSizePresetSchema.safeParse(value);
    return result.success ? result.data : DEFAULT_SEARCH_WINDOW_SIZE_PRESET;
}

function booleanFromString(value: unknown, defaultValue: boolean): boolean {
    if (typeof value === 'boolean') {
        return value;
    }
    if (value === null) {
        return defaultValue;
    }
    return String(value) === 'true';
}

function booleanNotFalse(value: unknown, defaultValue: boolean): boolean {
    if (typeof value === 'boolean') {
        return value;
    }
    if (value === null) {
        return defaultValue;
    }
    return String(value) !== 'false';
}

function stringValue(value: unknown, fallback: string): string {
    return String(value || fallback);
}

function nullableString(value: unknown): string | null {
    return value === null ? null : String(value);
}

/** 允许的明细保留天数；0 表示永久保留 */
export const USAGE_DETAIL_RETENTION_OPTIONS = [0, 30, 90, 365] as const;

/** 把持久化值归一成合法档位，未知值回退到「永久保留」 */
function retentionDaysFromString(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return (USAGE_DETAIL_RETENTION_OPTIONS as readonly number[]).includes(parsed)
        ? parsed
        : fallback;
}

function favoriteModelIds(value: unknown): number[] {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((id) => Number.isSafeInteger(id) && id > 0))];
}

export const GENERAL_SCALAR_SETTING_SPECS = [
    {
        key: 'favorite_model_ids',
        stateKey: 'favoriteModelIds',
        defaultValue: [],
        parsePersisted: favoriteModelIds,
        parseUpdate: favoriteModelIds,
        serializeValue: (value) => JSON.stringify(value),
        eventValue: favoriteModelIds,
        persistBeforeApply: true,
        store: {
            computedName: 'favoriteModelIds',
            updaterName: 'updateFavoriteModelIds',
            normalizeUpdate: favoriteModelIds,
        },
    },
    {
        key: 'animation_speed',
        stateKey: 'animationSpeed',
        defaultValue: 'standard',
        parsePersisted: normalizeAnimationSpeed,
        parseUpdate: normalizeAnimationSpeed,
        persistBeforeApply: true,
        store: {
            computedName: 'animationSpeed',
            updaterName: 'updateAnimationSpeed',
            normalizeUpdate: normalizeAnimationSpeed,
        },
    },
    {
        key: 'automatically_reduce_motion',
        stateKey: 'automaticallyReduceMotion',
        defaultValue: true,
        parsePersisted: (raw) => booleanNotFalse(raw, true),
        parseUpdate: (value) => booleanNotFalse(value, true),
        eventValue: (value) => value as boolean,
        persistBeforeApply: true,
        store: {
            computedName: 'automaticallyReduceMotion',
            updaterName: 'updateAutomaticallyReduceMotion',
            normalizeUpdate: Boolean,
        },
    },
    {
        key: 'global_shortcut',
        stateKey: 'globalShortcut',
        defaultValue: DEFAULT_GLOBAL_SHORTCUT,
        parsePersisted: (raw) => stringValue(raw, DEFAULT_GLOBAL_SHORTCUT),
        parseUpdate: (value) => stringValue(value, DEFAULT_GLOBAL_SHORTCUT),
        store: {
            computedName: 'globalShortcut',
            updaterName: 'updateGlobalShortcut',
            normalizeUpdate: String,
        },
    },
    {
        key: 'start_on_boot',
        stateKey: 'startOnBoot',
        defaultValue: false,
        parsePersisted: (raw) => booleanFromString(raw, false),
        parseUpdate: (value) => booleanFromString(value, false),
        eventValue: (value) => value as boolean,
        store: {
            updaterName: 'updateStartOnBoot',
            normalizeUpdate: Boolean,
        },
    },
    {
        key: 'start_minimized',
        stateKey: 'startMinimized',
        defaultValue: true,
        parsePersisted: (raw) => booleanFromString(raw, true),
        parseUpdate: (value) => booleanFromString(value, true),
        eventValue: (value) => value as boolean,
        store: {
            updaterName: 'updateStartMinimized',
            normalizeUpdate: Boolean,
        },
    },
    {
        key: 'output_scroll_behavior',
        stateKey: 'outputScrollBehavior',
        defaultValue: DEFAULT_OUTPUT_SCROLL_BEHAVIOR,
        parsePersisted: normalizeOutputScrollBehavior,
        parseUpdate: (value) => normalizeOutputScrollBehavior(String(value)),
        store: {
            computedName: 'outputScrollBehavior',
            updaterName: 'updateOutputScrollBehavior',
            normalizeUpdate: String,
        },
    },
    {
        key: 'conversation_font_size',
        stateKey: 'conversationFontSize',
        defaultValue: CONVERSATION_FONT_SIZE.default,
        parsePersisted: normalizeConversationFontSize,
        parseUpdate: normalizeConversationFontSize,
        eventValue: Number,
        persistBeforeApply: true,
        store: {
            computedName: 'conversationFontSize',
            updaterName: 'updateConversationFontSize',
            normalizeUpdate: normalizeConversationFontSize,
        },
    },
    {
        key: 'conversation_content_width',
        stateKey: 'conversationContentWidth',
        defaultValue: CONVERSATION_WIDTH.default,
        parsePersisted: normalizeConversationWidth,
        parseUpdate: normalizeConversationWidth,
        eventValue: Number,
        store: {
            computedName: 'conversationContentWidth',
            updaterName: 'updateConversationContentWidth',
            normalizeUpdate: normalizeConversationWidth,
        },
    },
    {
        key: 'search_window_size_preset',
        stateKey: 'searchWindowSizePreset',
        defaultValue: DEFAULT_SEARCH_WINDOW_SIZE_PRESET,
        parsePersisted: normalizeSearchWindowSizePreset,
        parseUpdate: (value) => normalizeSearchWindowSizePreset(String(value)),
        afterApply: (target, value) => {
            target.searchWindowDefaultSize = {
                ...resolveSearchWindowDefaultSize(value as SearchWindowSizePreset),
            };
        },
        store: {
            computedName: 'searchWindowSizePreset',
            updaterName: 'updateSearchWindowSizePreset',
            normalizeUpdate: String,
        },
    },
    {
        key: 'language',
        stateKey: 'language',
        defaultValue: DEFAULT_LANGUAGE,
        parsePersisted: (raw) => (raw === null ? resolveFirstLaunchLocale() : normalizeLocale(raw)),
        parseUpdate: normalizeLocale,
        persistBeforeApply: true,
        store: {
            computedName: 'language',
            updaterName: 'updateLanguage',
            normalizeUpdate: normalizeLocale,
        },
    },
    {
        key: 'app_update_channel',
        stateKey: 'appUpdateChannel',
        defaultValue: DEFAULT_APP_UPDATE_CHANNEL,
        parsePersisted: normalizeAppUpdateChannel,
        parseUpdate: normalizeAppUpdateChannel,
        store: {
            computedName: 'appUpdateChannel',
            updaterName: 'updateAppUpdateChannel',
            normalizeUpdate: normalizeAppUpdateChannel,
        },
    },
    {
        key: 'app_update_auto_check',
        stateKey: 'appUpdateAutoCheck',
        defaultValue: true,
        parsePersisted: (raw) => booleanNotFalse(raw, true),
        parseUpdate: (value) => booleanNotFalse(value, true),
        eventValue: (value) => value as boolean,
        store: {
            computedName: 'appUpdateAutoCheck',
            updaterName: 'updateAppUpdateAutoCheck',
            normalizeUpdate: Boolean,
        },
    },
    {
        key: 'app_update_last_checked_at',
        stateKey: 'appUpdateLastCheckedAt',
        defaultValue: null,
        parsePersisted: (raw) => raw || null,
        parseUpdate: nullableString,
        serializeValue: (value) => (value as string | null) ?? '',
        eventValue: (value) => value as string | null,
        store: {
            computedName: 'appUpdateLastCheckedAt',
            updaterName: 'updateAppUpdateLastCheckedAt',
            normalizeUpdate: (value) => (value === null ? null : String(value)),
        },
    },
    {
        key: 'usage_detail_retention_days',
        stateKey: 'usageDetailRetentionDays',
        // 0 = 永久保留。默认不删用户数据，清理必须由用户显式开启。
        defaultValue: 0,
        parsePersisted: (raw) => retentionDaysFromString(raw, 0),
        parseUpdate: (value) => retentionDaysFromString(value, 0),
        store: {
            computedName: 'usageDetailRetentionDays',
            updaterName: 'updateUsageDetailRetentionDays',
            normalizeUpdate: Number,
        },
    },
    {
        key: 'default_permission_mode',
        stateKey: 'defaultPermissionMode',
        defaultValue: 'ask',
        parsePersisted: (raw) => (isToolPermissionMode(raw) ? raw : 'ask'),
        parseUpdate: (value) => (isToolPermissionMode(value) ? value : 'ask'),
        store: {
            computedName: 'defaultPermissionMode',
            updaterName: 'updateDefaultPermissionMode',
            normalizeUpdate: (value) => (isToolPermissionMode(value) ? value : 'ask'),
        },
    },
] as const satisfies readonly ScalarSettingDefinitionOptions[];

export type GeneralScalarSettingKey = (typeof GENERAL_SCALAR_SETTING_SPECS)[number]['key'];

export const GENERAL_SETTINGS_DEFAULTS = {
    ...Object.fromEntries(
        GENERAL_SCALAR_SETTING_SPECS.map((setting) => [setting.stateKey, setting.defaultValue])
    ),
    searchWindowDefaultSize: { ...DEFAULT_SEARCH_WINDOW_DEFAULT_SIZE },
} as GeneralSettingsData;

export const GENERAL_DERIVED_COMPUTED_BINDINGS: readonly GeneralSettingComputedBinding[] = [
    { exposedName: 'searchWindowDefaultSize', stateKey: 'searchWindowDefaultSize' },
];
