import { emitTo } from '@tauri-apps/api/event';
import { installStorageWindow } from '@tests/utils/storageWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineComponent, h, KeepAlive, ref } from 'vue';

import { setLocale } from '@/i18n';
import OperationProgress from '@/views/SettingsView/components/DataManagement/components/OperationProgress.vue';

let view: VueWrapper | undefined;
const running = {
    id: 'export-1',
    kind: 'export',
    state: 'running',
    phase: 'compressing',
    completed: 3,
    total: 10,
    cancellable: true,
    error: null,
    result: null,
    revision: 1,
};
beforeEach(() => {
    installStorageWindow();
    setLocale('en-US');
});
afterEach(() => {
    view?.unmount();
    view = undefined;
    document.body.innerHTML = '';
    setLocale('zh-CN');
});
async function open(status: unknown) {
    mockTauriCommand('data_operation_status', status);
    view = mount(OperationProgress, { attachTo: document.body });
    await flushPromises();
}

describe('given data operations continue outside the settings page', () => {
    it('user finishes cleanup then reads its result once without a redundant completed subtitle', async () => {
        await open({
            ...running,
            kind: 'cleanup',
            state: 'succeeded',
            cancellable: false,
            result: { removedFiles: 28, releasedBytes: 30 * 1024 * 1024 },
        });
        expect(document.querySelector('[data-testid=progress-message]')?.textContent?.trim()).toBe(
            '28 files deleted, 30 MB released'
        );
        expect(document.querySelector('[role=dialog]')?.textContent).not.toContain('Completed');
        expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
    });

    it('user encounters an export failure then sees a terminal title instead of exporting', async () => {
        await open({ ...running, state: 'failed', cancellable: false });
        expect(document.querySelector('[role=dialog] h2')?.textContent).toBe('Export backup');
        expect(document.body.textContent).not.toContain('Exporting');
    });

    it('user leaves and returns to a cached settings section then sees only one current progress dialog', async () => {
        mockTauriCommand('data_operation_status', running);
        const visible = ref(true);
        view = mount(
            defineComponent({
                setup: () => () =>
                    h(KeepAlive, {}, () => (visible.value ? h(OperationProgress) : null)),
            }),
            { attachTo: document.body }
        );
        await flushPromises();
        expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
        visible.value = false;
        await flushPromises();
        expect(document.querySelectorAll('[role=dialog]')).toHaveLength(0);
        await emitTo('settings', 'data-operation:changed', { ...running, revision: 2 });
        visible.value = true;
        await flushPromises();
        expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
        expect(document.body.textContent).toContain('Compressing backup');
    });

    it('user reopens a running export then sees actual progress and can request safe cancellation', async () => {
        await open(running);
        expect(document.body.textContent).toContain('Compressing backup');
        expect(document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe(
            '30'
        );
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-cancel]')!.click();
        await flushPromises();
        expect(getTauriInvokeCalls('data_operation_cancel').at(-1)?.payload).toEqual({
            id: 'export-1',
        });
        await emitTo('settings', 'data-operation:changed', {
            ...running,
            state: 'cancelling',
            cancellable: false,
            revision: 2,
        });
        await flushPromises();
        expect(document.body.textContent).toContain('Cancelling');
        expect(document.querySelector('[data-testid=data-operation-cancel]')).toBeNull();
    });

    it('user reopens a committed import when restart fails then keeps the result and can retry restart', async () => {
        await open({
            ...running,
            kind: 'import',
            state: 'restart_required',
            phase: 'restoring',
            cancellable: false,
            total: null,
        });
        mockTauriCommand('plugin:process|restart', () => Promise.reject('unavailable'));
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-action]')!.click();
        await flushPromises();
        expect(document.body.textContent).toContain('Automatic restart failed. Try again');
        expect(document.querySelector('[data-testid=data-operation-cancel]')).toBeNull();
        mockTauriCommand('plugin:process|restart', undefined);
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-action]')!.click();
        await flushPromises();
        expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(2);
    });

    it('user receives an old progress event after completion then keeps the final result without a cancel control', async () => {
        await open({ ...running, state: 'succeeded', cancellable: false, revision: 9 });
        await emitTo('settings', 'data-operation:changed', running);
        await flushPromises();
        expect(document.body.textContent).toContain('Completed');
        expect(document.querySelector('[data-testid=data-operation-cancel]')).toBeNull();
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-action]')!.click();
        await flushPromises();
        expect(getTauriInvokeCalls('data_operation_acknowledge').at(-1)?.payload).toEqual({
            id: 'export-1',
        });
        expect(document.querySelector('[role=dialog]')).toBeNull();
    });

    it('user starts another export when an earlier result dismissal arrives late then still sees the active progress', async () => {
        await open(running);
        await emitTo('settings', 'data-operation:changed', null);
        await flushPromises();
        expect(document.body.textContent).toContain('Compressing backup');
        expect(document.querySelector('[data-testid=data-operation-cancel]')).not.toBeNull();
    });

    it('user starts another export while a dismissed result is being checked then ignores the older empty response', async () => {
        await open({ ...running, state: 'succeeded', cancellable: false });
        let complete!: (value: null) => void;
        mockTauriCommand(
            'data_operation_status',
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        await emitTo('settings', 'data-operation:changed', null);
        await flushPromises();
        await emitTo('settings', 'data-operation:changed', {
            ...running,
            id: 'second',
            revision: 2,
        });
        await flushPromises();
        complete(null);
        await flushPromises();
        expect(document.body.textContent).toContain('Compressing backup');
    });

    it('user closes a completed result while another export starts then keeps the newer task visible', async () => {
        await open({ ...running, state: 'succeeded', cancellable: false });
        let complete!: () => void;
        mockTauriCommand(
            'data_operation_acknowledge',
            () =>
                new Promise<void>((resolve) => {
                    complete = resolve;
                })
        );
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-action]')!.click();
        await flushPromises();
        await emitTo('settings', 'data-operation:changed', {
            ...running,
            id: 'second',
            revision: 2,
        });
        await flushPromises();
        complete();
        await flushPromises();
        expect(document.body.textContent).toContain('Compressing backup');
    });
});
