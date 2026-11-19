import {
    createScheduler,
    releaseBackgroundTasks,
    schedulerNetwork,
    waitForScheduledIdle,
} from '@tests/utils/schedulerHost';
import { mockTauriCommand } from '@tests/utils/tauri';
import { describe, expect, it, vi } from 'vitest';

await import('@/app/composition/main');

describe('given storage maintenance prevents a one-time task from starting', () => {
    it.each([new Error('storage_busy'), 'storage_busy'])(
        'user waits through an admission rejection %s then receives exactly one scheduled answer',
        async (failure) => {
            let busy = true;
            const attempts: number[] = [];
            mockTauriCommand('storage_hold', () => {
                attempts.push(Date.now());
                if (busy) throw failure;
                return 'scheduled-storage';
            });
            const scheduler = createScheduler();
            const task = await scheduler.addTask({
                name: 'One-time digest',
                prompt: 'Summarize after cleanup',
                trigger: { type: 'once', timestamp: Date.now() + 1_000 },
            });

            await vi.advanceTimersByTimeAsync(1_000);
            expect(scheduler.getTask(task.id)).toMatchObject({ enabled: true, lastRunAt: null });
            expect(scheduler.getTask(task.id)?.nextRunAt).toBeGreaterThan(Date.now());
            await vi.advanceTimersByTimeAsync(4_000);
            expect(schedulerNetwork.requests).toEqual([]);
            expect(attempts.length).toBeGreaterThan(1);
            expect(attempts.length).toBeLessThanOrEqual(5);
            expect(attempts.slice(1).every((time, index) => time - attempts[index]! >= 1_000)).toBe(
                true
            );

            busy = false;
            await vi.advanceTimersByTimeAsync(1_000);
            await vi.waitFor(() => expect(schedulerNetwork.requests).toHaveLength(1));
            expect(schedulerNetwork.requests[0]).toMatchObject({
                messages: expect.arrayContaining([
                    expect.objectContaining({ role: 'user', content: 'Summarize after cleanup' }),
                ]),
            });
            await releaseBackgroundTasks();
            await vi.advanceTimersByTimeAsync(0);
            expect(scheduler.getTask(task.id)).toMatchObject({ enabled: false, nextRunAt: null });
            expect(scheduler.getTask(task.id)?.lastRunAt).not.toBeNull();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(schedulerNetwork.requests).toHaveLength(1);
        }
    );

    it.each(['unschedule', 'disable', 'remove', 'dispose'] as const)(
        'user cancels deferred work with %s then sees no answer when maintenance ends',
        async (action) => {
            mockTauriCommand('storage_hold', () => {
                throw new Error('storage_busy');
            });
            const scheduler = createScheduler();
            const task = await scheduler.addTask({
                name: 'Deferred digest',
                prompt: 'Summarize',
                trigger: { type: 'once', timestamp: Date.now() + 1_000 },
            });
            await vi.advanceTimersByTimeAsync(1_000);
            expect(scheduler.getTask(task.id)?.nextRunAt).toBeGreaterThan(Date.now());

            if (action === 'unschedule') scheduler.unscheduleTask(task.id);
            else if (action === 'disable') await scheduler.updateTask(task.id, { enabled: false });
            else if (action === 'remove') await scheduler.removeTask(task.id);
            else scheduler.dispose();
            mockTauriCommand('storage_hold', 'available-storage');
            await vi.advanceTimersByTimeAsync(60_000);

            expect(schedulerNetwork.requests).toEqual([]);
        }
    );

    it('user edits a deferred task then receives the updated prompt only at its new scheduled time', async () => {
        mockTauriCommand('storage_hold', () => {
            throw 'storage_busy';
        });
        const scheduler = createScheduler();
        const task = await scheduler.addTask({
            name: 'Deferred digest',
            prompt: 'Old prompt',
            trigger: { type: 'once', timestamp: Date.now() + 1_000 },
        });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(scheduler.getTask(task.id)?.enabled).toBe(true);
        await scheduler.updateTask(task.id, {
            prompt: 'Updated prompt',
            trigger: { type: 'once', timestamp: Date.now() + 10_000 },
        });
        mockTauriCommand('storage_hold', 'available-storage');

        await vi.advanceTimersByTimeAsync(9_999);
        expect(schedulerNetwork.requests).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        await vi.waitFor(() => expect(schedulerNetwork.requests).toHaveLength(1));
        expect(schedulerNetwork.requests[0]).toMatchObject({
            messages: expect.arrayContaining([
                expect.objectContaining({ role: 'user', content: 'Updated prompt' }),
            ]),
        });
        await releaseBackgroundTasks();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(schedulerNetwork.requests).toHaveLength(1);
    });

    it('user changes a schedule while admission is pending then a late rejection cannot rearm the old time', async () => {
        const admission = Promise.withResolvers<string>();
        mockTauriCommand('storage_hold', () => admission.promise);
        const scheduler = createScheduler();
        const task = await scheduler.addTask({
            name: 'Pending digest',
            prompt: 'Old prompt',
            trigger: { type: 'once', timestamp: Date.now() + 1_000 },
        });
        await vi.advanceTimersByTimeAsync(1_000);
        const nextRunAt = Date.now() + 10_000;
        await scheduler.updateTask(task.id, {
            prompt: 'Updated prompt',
            trigger: { type: 'once', timestamp: nextRunAt },
        });
        admission.reject(new Error('storage_busy'));
        await vi.advanceTimersByTimeAsync(0);
        mockTauriCommand('storage_hold', 'available-storage');

        expect(scheduler.getTask(task.id)).toMatchObject({ enabled: true, nextRunAt });
        await vi.advanceTimersByTimeAsync(9_999);
        expect(schedulerNetwork.requests).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        await vi.waitFor(() => expect(schedulerNetwork.requests).toHaveLength(1));
        await releaseBackgroundTasks();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(schedulerNetwork.requests).toHaveLength(1);
    });

    it('user receives an ordinary execution failure then the one-time task stays disabled without retrying', async () => {
        const scheduler = createScheduler();
        const task = await scheduler.addTask({
            name: 'Rejected digest',
            prompt: 'Summarize',
            trigger: { type: 'once', timestamp: Date.now() + 1_000 },
        });
        schedulerNetwork.respondToGeneration = async () => new Response('{}', { status: 401 });

        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(schedulerNetwork.requests).toHaveLength(1));
        await waitForScheduledIdle();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduler.getTask(task.id)).toMatchObject({ enabled: false, nextRunAt: null });
        expect(scheduler.getTask(task.id)?.lastRunAt).not.toBeNull();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(schedulerNetwork.requests).toHaveLength(1);
    });
});
