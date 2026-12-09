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

function encodeAttachment(bytes: Uint8Array): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error ?? new Error('storage_io_failed'));
        reader.onabort = () => reject(new Error('storage_io_failed'));
        reader.onload = () => {
            const result = reader.result;
            const separator = typeof result === 'string' ? result.indexOf(',') : -1;
            if (typeof result !== 'string' || separator < 0) {
                reject(new Error('storage_io_failed'));
                return;
            }
            resolve(result.slice(separator + 1));
        };
        const view =
            bytes.buffer instanceof ArrayBuffer
                ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
                : new Uint8Array(bytes);
        reader.readAsDataURL(new Blob([view], { type: 'application/octet-stream' }));
    });
}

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
    async publishAttachmentBytes(
        type: 'image' | 'file',
        bytes: Uint8Array,
        aliasSourcePath?: string
    ): Promise<StoragePublishedAttachment> {
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('storage_payload_too_large');
        // Existing CSP uses Tauri's postMessage transport; raw IPC becomes a large JSON array there.
        const data = await encodeAttachment(bytes);
        return invoke('storage_publish_attachment_bytes', {
            input: { attachmentType: type, data, aliasSourcePath },
        });
    },
} as const;
