import { createDataManagementWindowFixture } from '@tests/utils/dataManagementWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

let fixture: Awaited<ReturnType<typeof createDataManagementWindowFixture>> | undefined;
let release: (() => void) | undefined;
afterEach(async () => {
    release?.();
    release = undefined;
    await fixture?.dispose();
    fixture = undefined;
    vi.useRealTimers();
});

describe('given an admitted operation can outlive the window response deadline', () => {
    it('user waits over one minute for export then receives the completed backup without a failure or duplicate export', async () => {
        fixture = await createDataManagementWindowFixture();
        vi.useFakeTimers();
        mockTauriCommand('plugin:dialog|save', '/fixture/slow.zip');
        let complete!: () => void;
        mockTauriCommand(
            'database_export_backup',
            () =>
                new Promise<void>((resolve) => {
                    complete = resolve;
                    release = resolve;
                })
        );
        mockTauriCommand('data_operation_status', () => ({
            id:
                (
                    getTauriInvokeCalls('database_export_backup')[0]?.payload as Record<
                        string,
                        unknown
                    >
                )?.operationId ?? 'native-export',
            kind: 'export',
            state: 'running',
            phase: 'compressing',
            completed: 4,
            total: 10,
            cancellable: true,
            error: null,
            result: null,
            revision: 1,
        }));
        let outcome = 'waiting';
        const result = fixture.api.exportDatabase().then(
            (path) => {
                outcome = 'success';
                return path;
            },
            () => {
                outcome = 'failed';
                return null;
            }
        );
        await flushPromises();
        await vi.advanceTimersByTimeAsync(61_000);
        expect(outcome).toBe('waiting');
        expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(1);
        complete();
        await expect(result).resolves.toBe('/fixture/slow.zip');
    });
});
