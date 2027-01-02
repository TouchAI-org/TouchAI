import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type EffectScope, effectScope, ref } from 'vue';

import { createInputHistorySnapshot } from '@/app/api/agent/history';
import { clipboardDraftApiKey } from '@/app/api/attachments/drafts';
import { storageApiKey } from '@/app/api/settings/storage';
import { createStorageWindow } from '@/app/workflows/storage';
import { createClipboardDrafts } from '@/modules/attachments';
import { storage as storageService } from '@/platform/native/storage';
import {
    createSessionInputHistoryBrowseState,
    navigateSessionInputHistory,
} from '@/views/SearchView/composables/searchInteraction';
import { useSearchAttachments } from '@/views/SearchView/composables/useSearchInput';

let scope: EffectScope | undefined;
let clipboard: ReturnType<typeof createClipboardDrafts>;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
    clipboard = createClipboardDrafts();
    app = createApp({ render: () => null });
    app.provide(clipboardDraftApiKey, clipboard.api);
    app.provide(storageApiKey, createStorageWindow(storageService));
});

function createDraftScope() {
    const effect = effectScope();
    return {
        ...effect,
        stop: effect.stop.bind(effect),
        run: <T>(callback: () => T) => effect.run(() => app.runWithContext(callback)),
    } as EffectScope;
}
const result = {
    removedFiles: 0,
    releasedBytes: 0,
    pendingBytes: 0,
    failedFiles: 0,
    failures: [],
    summary: {
        categories: [],
        totalBytes: 0,
        reclaimableBytes: 0,
        databaseFreeBytes: 0,
        warnings: [],
        busy: false,
    },
};
const attachment = {
    id: 'draft',
    type: 'file' as const,
    path: '/cache/file',
    originPath: '/cache/file',
    name: 'file',
};

afterEach(async () => {
    clipboard.dispose();
    scope?.stop();
    scope = undefined;
    await flushPromises();
});

describe('given a draft contains an app-owned attachment', () => {
    it('user pins draft attachment paths and keeps cache cleanup available until removing the last attachment', async () => {
        mockTauriCommand('storage_hold', 'draft-lease');
        mockTauriCommand('storage_release', undefined);
        mockTauriCommand('storage_cleanup_selected', result);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push(attachment);
        await flushPromises();
        expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
            { paths: ['/cache/file'] },
        ]);
        await expect(
            storageService.cleanupSelected({
                unused: true,
                categories: ['temporary'],
                unusedScopes: { temporary: [] },
            })
        ).resolves.toEqual(result);
        draft.removeAttachment('draft');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'draft-lease' },
        ]);
    });

    it('user keeps the hidden draft attachment pinned while browsing text-only history and releases it when discarding the draft', async () => {
        mockTauriCommand('storage_hold', 'draft-history-lease');
        mockTauriCommand('storage_release', undefined);
        mockTauriCommand('storage_cleanup_selected', result);
        const entries = [createInputHistorySnapshot({ text: 'older text', attachments: [] })];
        const browse = ref(createSessionInputHistoryBrowseState(entries.length));
        scope = createDraftScope();
        const draft = scope.run(() =>
            useSearchAttachments({
                retainedAttachmentPaths: () => {
                    if (browse.value.activeBrowseSnapshot === null) return [];
                    return (browse.value.draftBeforeBrowse?.attachments ?? []).flatMap((item) => [
                        item.path,
                        item.originPath,
                    ]);
                },
            })
        )!;
        draft.attachments.value.push(attachment);
        await flushPromises();
        expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
            { paths: ['/cache/file'] },
        ]);

        const older = navigateSessionInputHistory({
            entries,
            currentDraft: createInputHistorySnapshot({
                text: 'unsent',
                attachments: draft.attachments.value,
            }),
            direction: 'older',
            state: browse.value,
        });
        browse.value = older.state;
        draft.attachments.value = older.nextSnapshot.attachments;
        await flushPromises();
        expect(draft.attachments.value).toEqual([]);
        expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
            { paths: ['/cache/file'] },
        ]);
        expect(getTauriInvokeCalls('storage_release')).toEqual([]);
        await expect(
            storageService.cleanupSelected({
                unused: true,
                categories: ['temporary'],
                unusedScopes: { temporary: [] },
            })
        ).resolves.toEqual(result);

        const newer = navigateSessionInputHistory({
            entries,
            currentDraft: older.nextSnapshot,
            direction: 'newer',
            state: browse.value,
        });
        browse.value = newer.state;
        draft.attachments.value = newer.nextSnapshot.attachments;
        await flushPromises();
        expect(draft.attachments.value[0]?.path).toBe(attachment.path);
        expect(getTauriInvokeCalls('storage_hold')).toHaveLength(1);
        expect(getTauriInvokeCalls('storage_release')).toEqual([]);

        draft.clearAttachments();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'draft-history-lease' },
        ]);
    });

    it('user retries draft path protection after temporary storage maintenance finishes', async () => {
        vi.useFakeTimers();
        let attempts = 0;
        try {
            mockTauriCommand('storage_hold', () => {
                attempts += 1;
                if (attempts === 1) throw new Error('storage_busy');
                return 'retry-lease';
            });
            mockTauriCommand('storage_release', undefined);
            mockTauriCommand('storage_cleanup_selected', result);
            scope = createDraftScope();
            const draft = scope.run(() => useSearchAttachments())!;
            draft.attachments.value.push(attachment);
            await flushPromises();
            expect(attempts).toBe(1);
            await expect(
                storageService.cleanupSelected({
                    unused: true,
                    categories: ['temporary'],
                    unusedScopes: { temporary: [] },
                })
            ).resolves.toEqual(result);

            await vi.advanceTimersByTimeAsync(1500);
            await flushPromises();
            expect(attempts).toBe(2);
            expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
                { paths: ['/cache/file'] },
                { paths: ['/cache/file'] },
            ]);

            draft.clearAttachments();
            await flushPromises();
            expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
                { activityId: 'retry-lease' },
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('user can clean storage when draft protection cannot be acquired', async () => {
        mockTauriCommand('storage_hold', () => {
            throw new Error('storage_busy');
        });
        mockTauriCommand('storage_cleanup_selected', result);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push(attachment);
        await flushPromises();
        await expect(
            storageService.cleanupSelected({
                unused: true,
                categories: ['temporary'],
                unusedScopes: { temporary: [] },
            })
        ).resolves.toEqual(result);
        draft.clearAttachments();
        await flushPromises();
    });

    it('user can clean storage when releasing a draft lease fails', async () => {
        mockTauriCommand('storage_hold', 'draft-lease');
        mockTauriCommand('storage_release', () => {
            throw new Error('storage_io_failed');
        });
        mockTauriCommand('storage_cleanup_selected', result);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push(attachment);
        await flushPromises();
        draft.clearAttachments();
        await flushPromises();
        await expect(
            storageService.cleanupSelected({
                unused: true,
                categories: ['temporary'],
                unusedScopes: { temporary: [] },
            })
        ).resolves.toEqual(result);
    });

    it('user leaves before protection resolves and the late response releases the retired lease', async () => {
        let finish: (id: string) => void = () => {};
        mockTauriCommand(
            'storage_hold',
            () =>
                new Promise<string>((resolve) => {
                    finish = resolve;
                })
        );
        mockTauriCommand('storage_release', undefined);
        mockTauriCommand('storage_cleanup_selected', result);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push(attachment);
        await flushPromises();
        scope.stop();
        finish('retired-draft-lease');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'retired-draft-lease' },
        ]);
        await expect(
            storageService.cleanupSelected({
                unused: true,
                categories: ['temporary'],
                unusedScopes: { temporary: [] },
            })
        ).resolves.toEqual(result);
    });

    it('user keeps the prior draft lease when a replacement is pending and releases both after clearing', async () => {
        let finishReplacement: (id: string) => void = () => {};
        let attempts = 0;
        mockTauriCommand('storage_hold', () => {
            attempts += 1;
            if (attempts === 1) return 'first-lease';
            return new Promise<string>((resolve) => {
                finishReplacement = resolve;
            });
        });
        mockTauriCommand('storage_release', undefined);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push({
            ...attachment,
            id: 'first',
            path: '/cache/first',
            originPath: '/cache/first',
        });
        await flushPromises();
        expect(getTauriInvokeCalls('storage_hold')).toHaveLength(1);

        draft.attachments.value = [
            {
                ...attachment,
                id: 'second',
                path: '/cache/second',
                originPath: '/cache/second',
            },
        ];
        await flushPromises();
        expect(getTauriInvokeCalls('storage_hold')).toHaveLength(2);
        expect(getTauriInvokeCalls('storage_release')).toEqual([]);

        draft.clearAttachments();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'first-lease' },
        ]);

        finishReplacement('replacement-lease');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'first-lease' },
            { activityId: 'replacement-lease' },
        ]);
    });

    it('user keeps the prior draft lease when a replacement fails and retries until a new lease succeeds', async () => {
        vi.useFakeTimers();
        let attempts = 0;
        try {
            mockTauriCommand('storage_hold', () => {
                attempts += 1;
                if (attempts === 2) throw new Error('storage_busy');
                return attempts === 1 ? 'first-lease' : 'retry-lease';
            });
            mockTauriCommand('storage_release', undefined);
            scope = createDraftScope();
            const draft = scope.run(() => useSearchAttachments())!;
            draft.attachments.value.push({
                ...attachment,
                id: 'first',
                path: '/cache/first',
                originPath: '/cache/first',
            });
            await flushPromises();

            draft.attachments.value = [
                {
                    ...attachment,
                    id: 'second',
                    path: '/cache/second',
                    originPath: '/cache/second',
                },
            ];
            await flushPromises();
            expect(attempts).toBe(2);
            expect(getTauriInvokeCalls('storage_release')).toEqual([]);

            await vi.advanceTimersByTimeAsync(1500);
            await flushPromises();
            expect(attempts).toBe(3);
            expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
                { paths: ['/cache/first'] },
                { paths: ['/cache/second'] },
                { paths: ['/cache/second'] },
            ]);
            expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
                { activityId: 'first-lease' },
            ]);

            draft.clearAttachments();
            await flushPromises();
            expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
                { activityId: 'first-lease' },
                { activityId: 'retry-lease' },
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('user leaves the view while a replacement is pending and releases both leases', async () => {
        let finishReplacement: (id: string) => void = () => {};
        let attempts = 0;
        mockTauriCommand('storage_hold', () => {
            attempts += 1;
            if (attempts === 1) return 'first-lease';
            return new Promise<string>((resolve) => {
                finishReplacement = resolve;
            });
        });
        mockTauriCommand('storage_release', undefined);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;
        draft.attachments.value.push({
            ...attachment,
            id: 'first',
            path: '/cache/first',
            originPath: '/cache/first',
        });
        await flushPromises();

        draft.attachments.value = [
            {
                ...attachment,
                id: 'second',
                path: '/cache/second',
                originPath: '/cache/second',
            },
        ];
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release')).toEqual([]);

        scope.stop();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'first-lease' },
        ]);

        finishReplacement('late-lease');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'first-lease' },
            { activityId: 'late-lease' },
        ]);
    });

    it('user restores an attachment only after its path is protected and releases the pre-publish lease once the draft lease covers it', async () => {
        let finishGuard: (id: string) => void = () => {};
        let finishLease: (id: string) => void = () => {};
        let attempts = 0;
        mockTauriCommand('storage_hold', () => {
            attempts += 1;
            if (attempts === 1) {
                return new Promise<string>((resolve) => {
                    finishGuard = resolve;
                });
            }
            return new Promise<string>((resolve) => {
                finishLease = resolve;
            });
        });
        mockTauriCommand('storage_release', undefined);
        scope = createDraftScope();
        const draft = scope.run(() => useSearchAttachments())!;

        const restoring = draft.restoreAttachment(attachment);
        await flushPromises();
        expect(draft.attachments.value).toEqual([]);
        expect(getTauriInvokeCalls('storage_hold').map((call) => call.payload)).toEqual([
            { paths: ['/cache/file'] },
        ]);

        finishGuard('guard-lease');
        await flushPromises();
        expect(draft.attachments.value.map((item) => item.id)).toEqual(['draft']);
        expect(getTauriInvokeCalls('storage_hold')).toHaveLength(2);
        expect(getTauriInvokeCalls('storage_release')).toEqual([]);

        finishLease('draft-lease');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'guard-lease' },
        ]);
        await restoring;

        draft.clearAttachments();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_release').map((call) => call.payload)).toEqual([
            { activityId: 'guard-lease' },
            { activityId: 'draft-lease' },
        ]);
    });
});
