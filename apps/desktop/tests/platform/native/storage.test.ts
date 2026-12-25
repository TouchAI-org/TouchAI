import {
    emitTauriChannelMessage,
    getLastTauriInvokeCall,
    mockTauriCommand,
} from '@tests/utils/tauri';
import { describe, expect, it, vi } from 'vitest';

import { storage } from '@/platform/native/storage';
import { acquireStorageActivity, withStorageActivity } from '@/platform/native/storageActivity';

const summary = {
    categories: [],
    totalBytes: 100,
    reclaimableBytes: 20,
    databaseFreeBytes: 0,
    warnings: [],
    busy: false,
};

describe('user manages application storage', () => {
    it('user publishes the supplied byte view without base64 encoding and retains a Unicode source alias', async () => {
        const bytes = new Uint8Array([99, 0, 128, 255, 98]).subarray(1, 4);
        const result = { hash: 'original-hash', path: '/cache/original', size: 3 };
        mockTauriCommand('storage_publish_attachment_bytes', result);
        await expect(
            storage.publishAttachmentBytes('image', bytes, '/cache/截图.png')
        ).resolves.toEqual(result);
        const call = getLastTauriInvokeCall('storage_publish_attachment_bytes');
        expect(call?.payload).toBe(bytes);
        expect(call?.options).toEqual({
            headers: {
                'x-touchai-attachment-type': 'image',
                'x-touchai-alias-source-path': '%2Fcache%2F%E6%88%AA%E5%9B%BE.png',
            },
        });
    });

    it('user cannot publish bytes after native storage refuses and receives the original error', async () => {
        mockTauriCommand('storage_publish_attachment_bytes', () => {
            throw new Error('storage_corrupt_attachment');
        });
        await expect(storage.publishAttachmentBytes('file', new Uint8Array([1]))).rejects.toThrow(
            'storage_corrupt_attachment'
        );
    });

    it('user given too many bytes when publishing then gets a size error before any native write', async () => {
        await expect(
            storage.publishAttachmentBytes('image', new Uint8Array(50 * 1024 * 1024 + 1))
        ).rejects.toThrow('storage_payload_too_large');
        expect(getLastTauriInvokeCall('storage_publish_attachment_bytes')).toBeUndefined();
    });

    it('user given an empty file when publishing then retains its empty contents', async () => {
        mockTauriCommand('storage_publish_attachment_bytes', () => {
            return { hash: 'empty', path: '/cache/empty', size: 0 };
        });
        await expect(
            storage.publishAttachmentBytes('file', new Uint8Array())
        ).resolves.toMatchObject({ size: 0 });
        const call = getLastTauriInvokeCall('storage_publish_attachment_bytes');
        expect(call?.payload).toBeInstanceOf(Uint8Array);
        expect((call?.payload as Uint8Array).byteLength).toBe(0);
        expect(call?.options).toEqual({
            headers: { 'x-touchai-attachment-type': 'file' },
        });
    });

    it('user adjusts unused files then sends their compact scope and exclusions without expanding deletion to the whole category', async () => {
        mockTauriCommand('storage_cleanup_selected', { removedFiles: 1, summary });
        const selection = {
            unused: true,
            categories: ['attachments' as const],
            parts: { attachments: ['images' as const] },
            unusedScopes: { attachments: ['images' as const] },
            excludedItems: { images: ['keep-image'] },
        };
        expect((await storage.cleanupSelected(selection)).removedFiles).toBe(1);
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({ selection });
    });
    it('user given many files when opening another page then receives only that native page with exact filters', async () => {
        const page = {
            total: 60,
            totalBytes: 6000,
            items: [
                { id: 'file-id', name: '项目.pdf', bytes: 100, modifiedAt: 1000, fileCount: 1 },
            ],
            trackedItems: [
                { id: 'excluded-id', name: '保留.pdf', bytes: 200, modifiedAt: 2000, fileCount: 1 },
            ],
        };
        mockTauriCommand('storage_list_items', page);
        const query = {
            snapshot: 'listing-snapshot',
            category: 'attachments' as const,
            part: 'documents' as const,
            offset: 50,
            newestFirst: true,
            ageRanges: ['older_than_90' as const],
            periodBoundaries: [1727740800, 1730419200],
            period: { start: 1727740800, end: 1730419200 },
            search: '项目',
            trackedIds: ['excluded-id'],
        };
        expect(await storage.listItems(query)).toEqual(page);
        expect(getLastTauriInvokeCall('storage_list_items')?.payload).toEqual({ query });
    });
    it('user given cached listings when closing cleanup then releases the native snapshots', async () => {
        mockTauriCommand('storage_clear_items', undefined);
        await expect(storage.clearItems()).resolves.toBeUndefined();
        expect(getLastTauriInvokeCall('storage_clear_items')).toBeDefined();
    });
    it('user receives measured usage when refreshing storage', async () => {
        mockTauriCommand('storage_scan', summary);
        expect(await storage.scan()).toEqual(summary);
    });

    it('user receives scan measurements before completion and ignores measurements after completion', async () => {
        let resolveScan!: (value: typeof summary) => void;
        mockTauriCommand(
            'storage_scan',
            () =>
                new Promise((resolve) => {
                    resolveScan = resolve;
                })
        );
        const onProgress = vi.fn();
        const pending = storage.scan(onProgress);
        const payload = getLastTauriInvokeCall('storage_scan')?.payload as Record<string, unknown>;
        expect(payload?.progress).toBeDefined();
        const progress = { categories: [{ id: 'logs', bytes: 40, fileCount: 2 }], totalBytes: 40 };
        emitTauriChannelMessage(payload.progress, progress);
        expect(onProgress).toHaveBeenLastCalledWith(progress);
        resolveScan(summary);
        expect(await pending).toEqual(summary);
        emitTauriChannelMessage(payload.progress, { ...progress, totalBytes: 999 }, 1);
        expect(onProgress).toHaveBeenCalledTimes(1);
    });

    it('user keeps recordings and logs when selecting only unused files', async () => {
        mockTauriCommand('storage_cleanup_selected', {
            removedFiles: 1,
            releasedBytes: 20,
            pendingBytes: 0,
            failedFiles: 0,
            failures: [],
            summary,
        });
        expect((await storage.cleanupSelected({ unused: true, categories: [] })).removedFiles).toBe(
            1
        );
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: { unused: true, categories: [] },
        });
    });

    it('user explicitly clears recorded history through native maintenance exclusion', async () => {
        mockTauriCommand('storage_clear_history', undefined);
        await storage.clearHistory('messages');
        expect(getLastTauriInvokeCall('storage_clear_history')?.payload).toEqual({
            kind: 'messages',
        });
    });

    it('user selects retained categories and the native boundary receives only that selection', async () => {
        mockTauriCommand('storage_cleanup_selected', {
            removedFiles: 2,
            releasedBytes: 40,
            pendingBytes: 0,
            failedFiles: 0,
            failures: [],
            summary,
        });
        expect(
            (
                await storage.cleanupSelected({
                    unused: false,
                    categories: ['browser', 'assets'],
                })
            ).removedFiles
        ).toBe(2);
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: { unused: false, categories: ['browser', 'assets'] },
        });
    });

    it('user releases file protection after a failed task without hiding the task error', async () => {
        mockTauriCommand('storage_hold', 'activity-1');
        mockTauriCommand('storage_release', undefined);
        await expect(
            withStorageActivity(async () => {
                throw new Error('task failed');
            })
        ).rejects.toThrow('task failed');
        expect(getLastTauriInvokeCall('storage_release')?.payload).toEqual({
            activityId: 'activity-1',
        });
    });

    it('user protects only the given draft paths and releases them when the draft closes', async () => {
        mockTauriCommand('storage_hold', 'draft-activity');
        mockTauriCommand('storage_release', undefined);
        const release = await acquireStorageActivity([
            '/cache/b.png',
            '/cache/a.png',
            '/cache/b.png',
        ]);
        expect(getLastTauriInvokeCall('storage_hold')?.payload).toEqual({
            paths: ['/cache/b.png', '/cache/a.png'],
        });
        await release();
        expect(getLastTauriInvokeCall('storage_release')?.payload).toEqual({
            activityId: 'draft-activity',
        });
    });

    it('user given retired protection when finishing work then receives the error and can start fresh work', async () => {
        mockTauriCommand('storage_hold', 'retired-activity');
        mockTauriCommand('storage_release', () => {
            throw 'storage_invalid_path';
        });
        await expect(withStorageActivity(async () => 'completed')).rejects.toBe(
            'storage_invalid_path'
        );

        mockTauriCommand('storage_hold', 'replacement-activity');
        mockTauriCommand('storage_release', undefined);
        await expect(withStorageActivity(async () => 'fresh result')).resolves.toBe('fresh result');
        expect(getLastTauriInvokeCall('storage_release')?.payload).toEqual({
            activityId: 'replacement-activity',
        });
    });

    it('user given images in separate age bands when cleaning then passes the exact fine selection', async () => {
        mockTauriCommand('storage_cleanup_selected', {
            removedFiles: 2,
            releasedBytes: 40,
            pendingBytes: 0,
            failedFiles: 0,
            failures: [],
            summary,
        });
        await storage.cleanupSelected({
            unused: false,
            categories: ['attachments', 'browser'],
            parts: { attachments: ['images'], browser: ['browser_cache'] },
            ageRanges: { attachments: ['days_7_to_30', 'older_than_90'] },
        });
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['attachments', 'browser'],
                parts: { attachments: ['images'], browser: ['browser_cache'] },
                ageRanges: { attachments: ['days_7_to_30', 'older_than_90'] },
            },
        });
    });

    it('user cannot publish an attachment after native storage refuses the operation', async () => {
        mockTauriCommand('storage_publish_attachment', () => {
            throw new Error('storage_corrupt_attachment');
        });
        await expect(storage.publishAttachment('file', '/external/document')).rejects.toThrow(
            'storage_corrupt_attachment'
        );
    });
});
