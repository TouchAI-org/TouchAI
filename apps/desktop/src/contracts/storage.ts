export type StorageCategory =
    | 'attachments'
    | 'clipboard'
    | 'thumbnails'
    | 'temporary'
    | 'recordings'
    | 'logs'
    | 'database'
    | 'assets'
    | 'browser';
export type StorageHistoryKind = 'sessions' | 'messages' | 'turns';
export const STORAGE_PARTS = [
    'images',
    'documents',
    'originals',
    'referenced',
    'unreferenced',
    'screenshots',
    'temporary_files',
    'cua_recordings',
    'agent_desktop_recordings',
    'other_recordings',
    'fonts',
    'drivers',
    'cua_driver',
    'agent_desktop_driver',
    'legacy_drivers',
    'retired_drivers',
    'tool_binaries',
    'skills',
    'system_skills',
    'other_resources',
    'browser_cache',
    'browser_site_data',
    'browser_history',
    'browser_preferences',
    'activity',
    'crashes',
    'settings',
    'preferences',
    'models',
    'tool_settings',
    'sessions',
    'turns',
    'usage',
    'model_usage',
    'search_usage',
] as const;
export type StorageCategoryPart = (typeof STORAGE_PARTS)[number];

export interface StorageCategoryPartUsage {
    id: StorageCategoryPart;
    parent?: StorageCategoryPart;
    bytes: number;
    logicalBytes?: number;
    sharedBytes?: number;
    unusedBytes?: number;
    reclaimableBytes: number;
    fileCount: number;
    unusedFileCount?: number;
    olderThanDays?: Partial<Record<7 | 30 | 90, number>>;
}

export interface StorageCategoryUsage {
    id: StorageCategory;
    bytes: number;
    logicalBytes?: number;
    sharedBytes?: number;
    unusedBytes?: number;
    reclaimableBytes: number;
    fileCount: number;
    unusedFileCount?: number;
    olderThanDays?: Partial<Record<7 | 30 | 90, number>>;
    parts?: StorageCategoryPartUsage[];
}

export interface StorageSummary {
    categories: StorageCategoryUsage[];
    totalBytes: number;
    reclaimableBytes: number;
    databaseFreeBytes: number;
    warnings: string[];
    busy: boolean;
}

export interface StorageScanProgress {
    categories: Pick<
        StorageCategoryUsage,
        'id' | 'bytes' | 'logicalBytes' | 'sharedBytes' | 'fileCount'
    >[];
    totalBytes: number;
}

export interface StorageCleanupResult {
    removedFiles: number;
    releasedBytes: number;
    pendingBytes: number;
    failedFiles: number;
    failures: { path: string; code: string }[];
    summary: StorageSummary;
    restartRequired?: boolean;
}

export interface StorageCleanupSelection {
    unused: boolean;
    categories: StorageCategory[];
    unusedScopes?: Partial<Record<StorageCategory, StorageCategoryPart[]>>;
    olderThanDays?: Partial<Record<StorageCategory, 7 | 30 | 90>>;
    ageRanges?: Partial<Record<StorageCategory, StorageAgeRange[]>>;
    parts?: Partial<Record<StorageCategory, StorageCategoryPart[]>>;
    items?: Partial<Record<StorageCategoryPart, string[]>>;
    excludedItems?: Partial<Record<StorageCategoryPart, string[]>>;
    itemPeriods?: Partial<Record<StorageCategoryPart, StorageItemPeriod[]>>;
    partAgeRanges?: Partial<Record<StorageCategoryPart, StorageAgeRange[]>>;
    history?: StorageHistoryKind;
    logScope?: 'activity' | 'crashes';
}

export type StorageAgeRange = 'last_7_days' | 'days_7_to_30' | 'days_30_to_90' | 'older_than_90';

export interface StorageItem {
    id: string;
    name: string;
    bytes: number;
    modifiedAt: number;
    fileCount: number;
    unused?: boolean;
    shared?: boolean;
}

export interface StorageItemsQuery {
    snapshot?: string;
    category: StorageCategory;
    part: StorageCategoryPart;
    ageRanges?: StorageAgeRange[];
    offset?: number;
    newestFirst?: boolean;
    periodBoundaries?: number[];
    period?: StorageItemPeriod;
    search?: string;
    trackedIds?: string[];
}

export interface StorageItemPeriod {
    start: number;
    end: number | null;
}

export interface StorageItemGroup extends StorageItemPeriod {
    total: number;
    bytes: number;
}

export interface StorageItemsPage {
    snapshot?: string;
    items: StorageItem[];
    total: number;
    totalBytes: number;
    unusedTotal?: number;
    unusedBytes?: number;
    groups?: StorageItemGroup[];
    trackedItems?: StorageItem[];
}

export interface DataLocationInfo {
    currentPath: string;
    pendingPath: string | null;
    notice: string | null;
    previousPath: string | null;
}

export interface StoragePublishedAttachment {
    hash: string;
    path: string;
    size: number;
}

export const SAFE_STORAGE_CATEGORIES: readonly StorageCategory[] = [
    'attachments',
    'clipboard',
    'thumbnails',
    'temporary',
];

export const CACHE_STORAGE_CATEGORIES: readonly StorageCategory[] = [
    'clipboard',
    'thumbnails',
    'temporary',
];

export function isCacheOnlyStorageCleanup(selection: StorageCleanupSelection): boolean {
    return (
        selection.categories.length > 0 &&
        selection.categories.every((category) => CACHE_STORAGE_CATEGORIES.includes(category)) &&
        selection.unused &&
        selection.unusedScopes !== undefined &&
        selection.categories.every(
            (category) => selection.unusedScopes?.[category] !== undefined
        ) &&
        Object.keys(selection.olderThanDays ?? {}).length === 0 &&
        Object.keys(selection.ageRanges ?? {}).length === 0 &&
        Object.keys(selection.parts ?? {}).length === 0 &&
        Object.keys(selection.items ?? {}).length === 0 &&
        Object.keys(selection.excludedItems ?? {}).length === 0 &&
        Object.keys(selection.itemPeriods ?? {}).length === 0 &&
        Object.keys(selection.partAgeRanges ?? {}).length === 0 &&
        selection.history == null &&
        selection.logScope == null
    );
}
