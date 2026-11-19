import { emitTo } from '@tauri-apps/api/event';
import { mockWindows } from '@tauri-apps/api/mocks';
import { createAgentWindowFixture } from '@tests/utils/agentWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initializeAgentWindow } from '@/app/bootstrap/agent';
import { createPendingMessagePersistence } from '@/app/workflows/agent/pending';
import type { StorageCleanupResult } from '@/contracts/storage';
import clearMessagesSql from '@/database/artifacts/storage/clear_messages.sql?raw';

const windows: ReturnType<typeof initializeAgentWindow>[] = [];
afterEach(async () => {
    for (const host of windows.splice(0).reverse()) await host.dispose();
});
async function clients() {
    const fixture = createAgentWindowFixture();
    windows.push(fixture.window);
    await fixture.window.ready;
    mockWindows('settings');
    const settings = initializeAgentWindow();
    windows.push(settings);
    return { ...fixture, settings };
}

async function restorePending(fixture: Awaited<ReturnType<typeof clients>>) {
    fixture.database.exec(
        "INSERT INTO sessions (id, session_id, title, model) VALUES (7, 'pending-clear', 'Saved', 'fixture-model')"
    );
    const store = createPendingMessagePersistence();
    store.enqueue(7, {
        id: 'pending-clear',
        prompt: 'Delete this queued prompt',
        attachments: [],
        delivery: 'queue',
        createdAt: Date.now(),
    });
    await store.flush(7);
    expect(await fixture.window.api.restoreSessionQueue(7)).toHaveLength(1);
}

const cleanupResult: StorageCleanupResult = {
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

describe('given production data management through main', () => {
    it('user given unused files when confirming their linked scopes then receives the complete cleanup result without widening selection', async () => {
        const fixture = await clients();
        const result: StorageCleanupResult = {
            ...cleanupResult,
            summary: {
                ...cleanupResult.summary,
                categories: [
                    {
                        id: 'clipboard',
                        bytes: 4096,
                        reclaimableBytes: 0,
                        fileCount: 1,
                        unusedFileCount: 0,
                        parts: [
                            {
                                id: 'referenced',
                                bytes: 4096,
                                reclaimableBytes: 0,
                                fileCount: 1,
                                unusedFileCount: 0,
                            },
                        ],
                    },
                ],
            },
        };
        mockTauriCommand('storage_cleanup_selected', result);
        const selection = {
            unused: true,
            categories: [],
            unusedScopes: { clipboard: ['unreferenced' as const] },
        };
        await expect(fixture.settings.storage.cleanupSelected(selection)).resolves.toEqual(result);
        expect(getTauriInvokeCalls('storage_cleanup_selected').at(-1)?.payload).toEqual({
            selection,
            operationId: expect.any(String),
        });
    });

    it('user given native unused counts when cleanup commits then sees success and keeps the returned accounting', async () => {
        const fixture = await clients();
        const result: StorageCleanupResult = {
            ...cleanupResult,
            summary: {
                ...cleanupResult.summary,
                categories: [
                    {
                        id: 'logs',
                        bytes: 4096,
                        reclaimableBytes: 0,
                        fileCount: 1,
                        unusedFileCount: 0,
                    },
                ],
            },
        };
        mockTauriCommand('storage_cleanup_selected', result);
        await expect(
            fixture.settings.storage.cleanupSelected({ unused: false, categories: ['logs'] })
        ).resolves.toEqual(result);
    });

    it('user given a month and excluded file when settings confirms cleanup then main preserves the exact selection', async () => {
        const fixture = await clients();
        mockTauriCommand('storage_cleanup_selected', cleanupResult);
        const selection = {
            unused: false,
            categories: ['logs' as const],
            parts: { logs: ['activity' as const] },
            itemPeriods: { activity: [{ start: 1727740800, end: 1730419200 }] },
            excludedItems: { activity: ['keep-file'] },
        };
        await expect(fixture.settings.storage.cleanupSelected(selection)).resolves.toEqual(
            cleanupResult
        );
        expect(getTauriInvokeCalls('storage_cleanup_selected').at(-1)?.payload).toEqual({
            selection,
            operationId: expect.any(String),
        });
    });
    it('user given a restored pending prompt when settings clears messages then cannot restore or edit the deleted prompt', async () => {
        const fixture = await clients();
        await restorePending(fixture);
        mockTauriCommand('storage_clear_history', () =>
            fixture.database.exec('DELETE FROM session_pending_messages')
        );
        await fixture.settings.dataManagement!.clear('messages');
        expect(await fixture.window.api.restoreSessionQueue(7)).toEqual([]);
        expect(
            fixture.window.api.updateSessionUserMessage(7, 'pending-clear', {
                prompt: 'Stale edit',
            })
        ).toBe(false);
    });

    it('user given a restored queue when clearing messages then cannot edit during cleanup and sees committed deletions despite a file warning', async () => {
        const fixture = await clients();
        await restorePending(fixture);
        const admitted = Promise.withResolvers<void>();
        const finish = Promise.withResolvers<void>();
        const result = {
            ...cleanupResult,
            failedFiles: 1,
            failures: [{ path: '/fixture/locked', code: 'storage_io_failed' }],
        };
        mockTauriCommand('storage_cleanup_selected', async () => {
            admitted.resolve();
            await finish.promise;
            fixture.database.exec('DELETE FROM session_pending_messages');
            return result;
        });
        const cleaning = fixture.settings.storage.cleanupSelected({
            unused: false,
            categories: ['database'],
            history: 'messages',
        });
        await admitted.promise;
        expect(
            fixture.window.api.updateSessionUserMessage(7, 'pending-clear', {
                prompt: 'Stale edit',
            })
        ).toBe(false);
        expect(
            fixture.window.api.enqueueSessionUserMessage(7, { prompt: 'Later' }, 'queue')
        ).toBeNull();
        finish.resolve();
        expect(await cleaning).toEqual(result);
        expect(await fixture.window.api.restoreSessionQueue(7)).toEqual([]);
        expect(
            fixture.database.prepare('SELECT count(*) AS count FROM session_pending_messages').get()
        ).toEqual({ count: 0 });
    });

    it('user given a restored queue when cleanup is refused then retains the queue and can edit it again', async () => {
        const fixture = await clients();
        await restorePending(fixture);
        mockTauriCommand('storage_cleanup_selected', () => {
            throw 'storage_busy';
        });
        await expect(
            fixture.settings.storage.cleanupSelected({ unused: false, categories: ['attachments'] })
        ).rejects.toMatchObject({ code: 'storage_busy' });
        expect(await fixture.window.api.restoreSessionQueue(7)).toHaveLength(1);
        expect(
            fixture.window.api.updateSessionUserMessage(7, 'pending-clear', {
                prompt: 'Still available',
            })
        ).toBe(true);
        await flushPromises();
        expect(
            fixture.database.prepare('SELECT prompt FROM session_pending_messages').get()
        ).toEqual({ prompt: 'Still available' });
    });

    it('user given a queued attachment when deleting attachment files then keeps the prompt with no stale attachment in memory', async () => {
        const fixture = await clients();
        fixture.database.exec(
            "INSERT INTO sessions (id, session_id, title, model) VALUES (7, 'attachment-cleanup', 'Saved', 'fixture-model'); INSERT INTO attachments (id, hash, type, original_name, origin_path, mime_type) VALUES (1, 'queued-file', 'file', 'reference.txt', '/fixture/reference.txt', 'text/plain')"
        );
        mockTauriCommand('get_app_directory_path', '/fixture/cache');
        mockTauriCommand('plugin:path|join', (payload: unknown) =>
            (payload as { paths: string[] }).paths.join('/')
        );
        mockTauriCommand('plugin:fs|mkdir', undefined);
        fixture.database
            .prepare(
                'INSERT INTO session_pending_messages (id, session_id, position, prompt, payload_json) VALUES (?, ?, ?, ?, ?)'
            )
            .run(
                'queued-file',
                7,
                0,
                'Keep my prompt',
                JSON.stringify({
                    attachments: [
                        {
                            hash: 'queued-file',
                            type: 'file',
                            name: 'reference.txt',
                            originPath: '/fixture/reference.txt',
                        },
                    ],
                })
            );
        const api = fixture.window.api;
        expect((await api.restoreSessionQueue(7))[0]?.attachments).toHaveLength(1);
        mockTauriCommand('storage_cleanup_selected', () => {
            fixture.database.exec(
                "UPDATE session_pending_messages SET payload_json = '{}'; DELETE FROM attachments"
            );
            return cleanupResult;
        });
        await fixture.settings.storage.cleanupSelected({
            unused: false,
            categories: ['attachments'],
        });
        expect(await api.restoreSessionQueue(7)).toEqual([
            expect.objectContaining({
                prompt: 'Keep my prompt',
                attachments: [],
                inputSnapshot: expect.objectContaining({ attachments: [] }),
            }),
        ]);
    });

    it('user given a reset requiring restart when attempting to send again then cannot write into the closed profile', async () => {
        const fixture = await clients();
        await restorePending(fixture);
        mockTauriCommand('storage_cleanup_selected', () => {
            fixture.database.exec('DELETE FROM session_pending_messages');
            return { ...cleanupResult, restartRequired: true };
        });
        await fixture.settings.storage.cleanupSelected({ unused: false, categories: ['database'] });
        await expect(fixture.window.api.startTask({ prompt: 'After reset' })).rejects.toThrow(
            'storage_busy'
        );
        expect(await fixture.window.api.restoreSessionQueue(7)).toEqual([]);
    });

    it('user given saved history when settings reads statistics and clears messages then preserves sessions and the existing deletion behavior', async () => {
        const fixture = await clients();
        fixture.database
            .exec(`INSERT INTO sessions (id, session_id, title, model) VALUES (7, 'data-fixture', 'Saved', 'fixture-model');
            INSERT INTO messages (id, session_id, role) VALUES (8, 7, 'user');`);
        mockTauriCommand('storage_clear_history', () => fixture.database.exec(clearMessagesSql));
        expect(await fixture.settings.dataManagement!.stats()).toEqual({
            sessions: 1,
            messages: 1,
            sessionTurns: 0,
        });
        await fixture.settings.dataManagement!.clear('messages');
        expect(await fixture.settings.dataManagement!.stats()).toEqual({
            sessions: 1,
            messages: 0,
            sessionTurns: 0,
        });
        expect(fixture.window.dataManagement).toBeUndefined();
    });

    it('user given an export destination when settings exports then preserves the native command and progress without a local backup writer', async () => {
        const fixture = await clients();
        mockTauriCommand('plugin:dialog|save', '/fixture/backup.db');
        const progress: Array<number | undefined> = [];
        expect(
            await fixture.settings.dataManagement!.exportDatabase((_text, value) =>
                progress.push(value)
            )
        ).toBe('/fixture/backup.db');
        expect(getTauriInvokeCalls('database_export_backup').map(({ payload }) => payload)).toEqual(
            [{ targetPath: '/fixture/backup.db', mode: 'full', operationId: expect.any(String) }]
        );
        expect(progress).toEqual([undefined, 100]);
    });

    it.each(['full', 'chat_only', 'settings_only'] as const)(
        'user given an approved %s import when native succeeds then records the same restart notice bytes',
        async (mode) => {
            const fixture = await clients();
            mockTauriCommand('plugin:dialog|open', '/fixture/import.db');
            expect(await fixture.settings.dataManagement!.importDatabase(mode)).toBe(true);
            expect(
                getTauriInvokeCalls('database_import_backup').map(({ payload }) => payload)
            ).toEqual([
                {
                    request: { sourcePath: '/fixture/import.db', mode },
                    operationId: expect.any(String),
                },
            ]);
            expect(
                fixture.database
                    .prepare('SELECT value FROM touchai_meta WHERE key = ?')
                    .get('import_success')?.value
            ).toBe(JSON.stringify({ type: 'import-success', version: 1, importMode: mode }));
        }
    );

    it('user given cancelled backup pickers when leaving the dialogs then starts no native backup or import', async () => {
        const fixture = await clients();
        mockTauriCommand('plugin:dialog|save', null);
        mockTauriCommand('plugin:dialog|open', null);
        await expect(fixture.settings.dataManagement!.exportDatabase()).rejects.toMatchObject({
            code: 'DATABASE_BACKUP_CANCELLED',
        });
        expect(await fixture.settings.dataManagement!.importDatabase('full')).toBe(false);
        expect(getTauriInvokeCalls('database_export_backup')).toEqual([]);
        expect(getTauriInvokeCalls('database_import_backup')).toEqual([]);
    });

    it('user given a failed native import when trying explicitly again then receives a safe failure without a fabricated success marker', async () => {
        const fixture = await clients();
        mockTauriCommand('plugin:dialog|open', '/fixture/import.db');
        mockTauriCommand('database_import_backup', () => {
            throw new Error('private native database failure');
        });
        await expect(fixture.settings.dataManagement!.importDatabase('full')).rejects.toMatchObject(
            { code: 'DATA_MANAGEMENT_UNCONFIRMED', message: 'DATA_MANAGEMENT_UNCONFIRMED' }
        );
        expect(
            fixture.database.prepare('SELECT count(*) AS count FROM touchai_meta').get()
        ).toEqual({ count: 0 });
        expect(getTauriInvokeCalls('database_import_backup')).toHaveLength(1);
        mockTauriCommand('database_import_backup', undefined);
        expect(await fixture.settings.dataManagement!.importDatabase('full')).toBe(true);
    });

    it('user given settings without main when requesting a clear then receives a bounded refusal without a local deletion', async () => {
        vi.useFakeTimers();
        const fixture = createAgentWindowFixture('settings');
        windows.push(fixture.window);
        const failure = expect(
            fixture.window.dataManagement!.clear('sessions')
        ).rejects.toMatchObject({ code: 'DATA_MANAGEMENT_UNCONFIRMED' });
        await vi.advanceTimersByTimeAsync(60_000);
        await failure;
        expect(
            getTauriInvokeCalls('database_query').filter(({ payload }) =>
                JSON.stringify(payload).includes('delete')
            )
        ).toEqual([]);
    });

    it('user given repeated and malformed commands when an import is admitted then receives only one native effect and no substituted clear', async () => {
        const fixture = await clients();
        fixture.database.exec(
            "INSERT INTO sessions (id, session_id, title, model) VALUES (7, 'kept', 'Saved', 'fixture-model')"
        );
        let complete!: () => void;
        mockTauriCommand(
            'database_import_backup',
            () =>
                new Promise<void>((resolve) => {
                    complete = resolve;
                })
        );
        const request = {
            requestId: crypto.randomUUID(),
            createdAt: Date.now(),
            from: 'settings',
            command: { operation: 'import', sourcePath: '/fixture/import.db', mode: 'full' },
        };
        await emitTo('main', 'data-management:request', request);
        await flushPromises();
        await emitTo('main', 'data-management:request', request);
        await emitTo('main', 'data-management:request', {
            ...request,
            command: { operation: 'clear', category: 'sessions' },
        });
        await emitTo('main', 'data-management:request', {
            ...request,
            requestId: crypto.randomUUID(),
            command: { operation: 'clear', category: 'everything' },
        });
        await emitTo('main', 'data-management:request', {
            ...request,
            requestId: crypto.randomUUID(),
            from: 'tray-menu',
            command: { operation: 'clear', category: 'sessions' },
        });
        await flushPromises();
        expect(getTauriInvokeCalls('database_import_backup')).toHaveLength(1);
        expect(fixture.database.prepare('SELECT count(*) AS count FROM sessions').get()).toEqual({
            count: 1,
        });
        complete();
        await flushPromises();
        await emitTo('main', 'data-management:request', request);
        await flushPromises();
        expect(getTauriInvokeCalls('database_import_backup')).toHaveLength(1);
    });

    it('user given an admitted native import when main closes then sees an unconfirmed outcome without a later database write or local replay', async () => {
        const fixture = await clients();
        vi.useFakeTimers();
        mockTauriCommand('plugin:dialog|open', '/fixture/import.db');
        let complete!: () => void;
        mockTauriCommand(
            'database_import_backup',
            () =>
                new Promise<void>((resolve) => {
                    complete = resolve;
                })
        );
        const failure = expect(
            fixture.settings.dataManagement!.importDatabase('full')
        ).rejects.toMatchObject({ code: 'DATA_MANAGEMENT_UNCONFIRMED' });
        await flushPromises();
        const disposal = fixture.window.dispose();
        await flushPromises();
        complete();
        await disposal;
        await vi.advanceTimersByTimeAsync(60_000);
        await failure;
        expect(
            fixture.database.prepare('SELECT count(*) AS count FROM touchai_meta').get()
        ).toEqual({ count: 0 });
        expect(getTauriInvokeCalls('database_import_backup')).toHaveLength(1);
    });

    it('user given a full command history when repeating an old export then cannot replay a completed effect through eviction or expiry', async () => {
        const fixture = await clients();
        mockTauriCommand('plugin:dialog|save', '/fixture/backup.db');
        vi.useFakeTimers();
        for (let index = 0; index < 64; index++)
            await fixture.settings.dataManagement!.exportDatabase();
        const first = getTauriInvokeCalls('plugin:event|emit_to').find(
            ({ payload }) =>
                payload && 'event' in payload && payload.event === 'data-management:request'
        )!.payload!;
        await expect(fixture.settings.dataManagement!.exportDatabase()).rejects.toMatchObject({
            code: 'DATA_MANAGEMENT_UNAVAILABLE',
        });
        await emitTo(
            'main',
            'data-management:request',
            'payload' in first ? first.payload : undefined
        );
        await flushPromises();
        expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(64);
        await vi.advanceTimersByTimeAsync(300_000);
        await emitTo(
            'main',
            'data-management:request',
            'payload' in first ? first.payload : undefined
        );
        await flushPromises();
        expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(64);
        await fixture.settings.dataManagement!.exportDatabase();
        expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(65);
    });
});
