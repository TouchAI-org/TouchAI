import { mockWindows } from '@tauri-apps/api/mocks';
import { createAgentWindowFixture, network, response } from '@tests/utils/agentWindow';
import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';

import { initializeAgentWindow } from '@/app/bootstrap/agent';
import type { StorageCleanupResult } from '@/contracts/storage';

await import('@/app/composition/main');

const windows: ReturnType<typeof initializeAgentWindow>[] = [];
afterEach(async () => {
    for (const window of windows.splice(0).reverse()) await window.dispose();
});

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

async function fixture() {
    const unavailableSessions = new Set<number>();
    const main = createAgentWindowFixture('main', undefined, {
        beforeQuery({ sql, params, method }) {
            if (
                method !== 'run' &&
                sql.includes('session_pending_messages') &&
                unavailableSessions.has(Number(params[0]))
            )
                throw new Error('fixture queue read unavailable');
        },
    });
    windows.push(main.window);
    await main.window.ready;
    mockWindows('settings');
    const settings = initializeAgentWindow();
    windows.push(settings);
    for (const id of [1, 2, 3]) {
        main.database
            .prepare('INSERT INTO sessions (id, session_id, title, model) VALUES (?, ?, ?, ?)')
            .run(id, `queue-${id}`, `Saved ${id}`, 'fixture-model');
        main.database
            .prepare(
                'INSERT INTO session_pending_messages (id, session_id, position, prompt, payload_json) VALUES (?, ?, 0, ?, ?)'
            )
            .run(`pending-${id}`, id, `Original prompt ${id}`, '{}');
        expect(await main.window.api.restoreSessionQueue(id)).toHaveLength(1);
    }
    return { ...main, settings, unavailableSessions };
}

describe('given a queue cannot reload after resumable storage maintenance', () => {
    it('user starts an unrelated task after cleanup reports the reload failure then receives an answer without stale queued prompts running', async () => {
        const { window, settings, database, unavailableSessions } = await fixture();
        mockTauriCommand('storage_cleanup_selected', () => {
            database.exec('DELETE FROM session_pending_messages WHERE session_id IN (2, 3)');
            unavailableSessions.add(2);
            return cleanupResult;
        });
        await expect(
            settings.storage.cleanupSelected({ unused: false, categories: ['database'] })
        ).rejects.toMatchObject({ code: 'DATA_MANAGEMENT_UNCONFIRMED' });

        const api = window.api;
        network.replies.push(response('Available after cleanup'));
        const started = await api.startTask({ prompt: 'Unrelated new prompt' });
        await expect(started.completion).resolves.toMatchObject({
            response: 'Available after cleanup',
        });
        unavailableSessions.clear();
        for (const id of [2, 3]) {
            expect(
                api.updateSessionUserMessage(id, `pending-${id}`, { prompt: 'Stale edit' })
            ).toBe(false);
            api.resumeSessionQueue(id);
            expect(await api.restoreSessionQueue(id)).toEqual([]);
        }
        await flushPromises();
        expect(network.requests).toHaveLength(1);
        expect(
            database.prepare('SELECT id FROM session_pending_messages ORDER BY session_id').all()
        ).toEqual([{ id: 'pending-1' }]);
    });

    it('user reopens queues after one reload fails then keeps reconciled edits and reads unreconciled queues from current storage', async () => {
        const { window, settings, database, unavailableSessions } = await fixture();
        const api = window.api;
        expect(api.setSessionUserMessageEditing(1, 'pending-1', true)).toBe(true);
        mockTauriCommand('storage_cleanup_selected', () => {
            database.exec(
                "DELETE FROM session_pending_messages WHERE session_id = 2; UPDATE session_pending_messages SET prompt = 'Retained current prompt' WHERE session_id = 3"
            );
            unavailableSessions.add(2);
            return cleanupResult;
        });
        await expect(
            settings.storage.cleanupSelected({ unused: false, categories: ['database'] })
        ).rejects.toMatchObject({ code: 'DATA_MANAGEMENT_UNCONFIRMED' });
        unavailableSessions.clear();

        expect(await api.restoreSessionQueue(1)).toEqual([
            expect.objectContaining({ id: 'pending-1', editing: true }),
        ]);
        expect(await api.restoreSessionQueue(2)).toEqual([]);
        expect(await api.restoreSessionQueue(3)).toEqual([
            expect.objectContaining({ id: 'pending-3', prompt: 'Retained current prompt' }),
        ]);
        expect(api.updateSessionUserMessage(2, 'pending-2', { prompt: 'Stale edit' })).toBe(false);
        expect(network.requests).toEqual([]);
    });
});
