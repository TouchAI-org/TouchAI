import { Channel } from '@tauri-apps/api/core';

import {
    type DataLocationInfo,
    type StorageCleanupResult,
    type StorageCleanupSelection,
    type StorageHistoryKind,
    type StorageItemsPage,
    type StorageItemsQuery,
    type StoragePublishedAttachment,
    type StorageScanProgress,
    type StorageSummary,
} from '@/contracts/storage';

import { invoke } from './invoke';

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

export type {
    DataLocationInfo,
    StorageCategory,
    StorageCategoryUsage,
    StorageCleanupResult,
    StorageCleanupSelection,
    StorageHistoryKind,
    StoragePublishedAttachment,
    StorageSummary,
} from '@/contracts/storage';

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
    cleanupSelected(
        selection: StorageCleanupSelection,
        operationId?: string
    ): Promise<StorageCleanupResult> {
        return invoke('storage_cleanup_selected', {
            selection,
            ...(operationId ? { operationId } : {}),
        });
    },
    clearHistory(kind: StorageHistoryKind): Promise<void> {
        return invoke('storage_clear_history', { kind });
    },
    hold(paths?: string[]): Promise<string> {
        return paths === undefined ? invoke('storage_hold') : invoke('storage_hold', { paths });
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
    async publishAttachmentBytes(
        type: 'image' | 'file',
        bytes: Uint8Array,
        aliasSourcePath?: string
    ): Promise<StoragePublishedAttachment> {
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('storage_payload_too_large');
        return invoke('storage_publish_attachment_bytes', bytes, {
            headers: {
                'x-touchai-attachment-type': type,
                ...(aliasSourcePath === undefined
                    ? {}
                    : {
                          'x-touchai-alias-source-path': encodeURIComponent(aliasSourcePath),
                      }),
            },
        });
    },
    imagePreview(hash: string): Promise<string> {
        return invoke('storage_image_preview', { hash });
    },
    copyOriginalImage(hash: string): Promise<void> {
        return invoke('storage_copy_original_image', { hash });
    },
} as const;
