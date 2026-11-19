import { Channel } from '@tauri-apps/api/core';

import {
    type DataLocationInfo,
    SAFE_STORAGE_CATEGORIES,
    type StorageCategory,
    type StorageCleanupResult,
    type StorageCleanupSelection,
    type StorageCompactionResult,
    type StorageHistoryKind,
    type StorageItemsPage,
    type StorageItemsQuery,
    type StoragePublishedAttachment,
    type StorageScanProgress,
    type StorageSummary,
} from '@/contracts/storage';

import { invoke } from './invoke';

export type {
    DataLocationInfo,
    StorageCategory,
    StorageCategoryUsage,
    StorageCleanupResult,
    StorageCleanupSelection,
    StorageCompactionResult,
    StorageHistoryKind,
    StoragePublishedAttachment,
    StorageSummary,
} from '@/contracts/storage';
export { SAFE_STORAGE_CATEGORIES } from '@/contracts/storage';

export const storage = {
    getLocation(): Promise<DataLocationInfo> {
        return invoke('storage_get_location');
    },
    scheduleMove(destination: string): Promise<DataLocationInfo> {
        return invoke('storage_schedule_move', { destination });
    },
    cancelMove(): Promise<DataLocationInfo> {
        return invoke('storage_cancel_move');
    },
    async scan(onProgress?: (progress: StorageScanProgress) => void): Promise<StorageSummary> {
        if (!onProgress) return invoke('storage_scan');
        const progress = new Channel<StorageScanProgress>(onProgress);
        try {
            return await invoke('storage_scan', { progress });
        } finally {
            progress.onmessage = () => {};
        }
    },
    listItems(query: StorageItemsQuery): Promise<StorageItemsPage> {
        return invoke('storage_list_items', { query });
    },
    clearItems(): Promise<void> {
        return invoke('storage_clear_items');
    },
    cleanup(
        categories: StorageCategory[] = [...SAFE_STORAGE_CATEGORIES]
    ): Promise<StorageCleanupResult> {
        return invoke('storage_cleanup', { categories });
    },
    cleanupSelected(
        selection: StorageCleanupSelection,
        operationId?: string
    ): Promise<StorageCleanupResult> {
        return invoke('storage_cleanup_selected', {
            selection,
            ...(operationId ? { operationId } : {}),
        });
    },
    compactDatabase(): Promise<StorageCompactionResult> {
        return invoke('storage_compact_database');
    },
    clearHistory(kind: StorageHistoryKind): Promise<void> {
        return invoke('storage_clear_history', { kind });
    },
    hold(): Promise<string> {
        return invoke('storage_hold');
    },
    pinPaths(paths: string[]): Promise<string> {
        return invoke('storage_pin_paths', { paths });
    },
    release(activityId: string): Promise<void> {
        return invoke('storage_release', { activityId });
    },
    publishAttachment(
        type: 'image' | 'file',
        sourcePath: string,
        expectedHash?: string,
        aliasSourcePath?: string
    ): Promise<StoragePublishedAttachment> {
        return invoke('storage_publish_attachment', {
            attachmentType: type,
            sourcePath,
            expectedHash,
            aliasSourcePath,
        });
    },
} as const;
