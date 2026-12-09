import { installStorageWindow } from '@tests/utils/storageWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';
import DataLocationRow from '@/views/SettingsView/components/DataManagement/components/DataLocationRow.vue';

import { getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

let wrapper: VueWrapper | undefined;
const current = { currentPath: 'C:/fixture', pendingPath: null, notice: null, previousPath: null };

async function openLocation() {
    wrapper = mount(DataLocationRow, { props: { disabled: false }, attachTo: document.body });
    await flushPromises();
    return wrapper;
}

function pathInput() {
    return wrapper!.get<HTMLInputElement>('[data-testid=settings-data-location-input]');
}

async function confirmMove(label: string) {
    const button = [
        ...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button'),
    ].find((button) => button.textContent?.trim() === label);
    expect(button).toBeDefined();
    button!.click();
    await flushPromises();
}

async function pickDestination() {
    await wrapper!.get('[data-testid=settings-data-location-pick]').trigger('click');
    await flushPromises();
}

async function move() {
    await pathInput().trigger('blur');
    await flushPromises();
}

beforeEach(() => {
    installStorageWindow();
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    mockTauriCommand('storage_get_location', () => current);
    mockTauriCommand('plugin:dialog|open', 'D:/TouchAI');
    mockTauriCommand('storage_schedule_move', () => ({ ...current, pendingPath: 'D:/TouchAI' }));
    mockTauriCommand('storage_cancel_move', () => current);
    mockTauriCommand('plugin:process|restart', undefined);
});
afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    await flushPromises();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given the user can choose where local data lives', () => {
    it.each([
        ['en-US', 'Move data', 'TouchAI restarts when ready', 'Move', 'Cancel'],
        ['zh-CN', '移动数据', '完成后重启 TouchAI', '移动', '取消'],
    ] as const)(
        'user confirms a location change in %s then sees the restart note without repeating the destination',
        async (locale, title, note, action, cancel) => {
            setLocale(locale);
            const destination = 'D:/工作资料/TouchAI/archive-with-a-long-folder-name/本地数据';
            await openLocation();
            await pathInput().setValue(destination);
            await move();
            const confirmation = document.querySelector('[role=alertdialog]')!;
            expect(confirmation.querySelector('h2')?.textContent?.trim()).toBe(title);
            expect(confirmation.textContent).not.toContain(destination);
            expect(confirmation.querySelector('dl')).toBeNull();
            expect(pathInput().element.value).toBe(destination);
            const description = document.getElementById(
                confirmation.getAttribute('aria-describedby')!
            );
            expect(description?.textContent?.trim()).toBe(note);
            expect(
                [...confirmation.querySelectorAll('button')].map((button) =>
                    button.textContent?.trim()
                )
            ).toEqual([cancel, action]);
            await confirmMove(cancel);
            expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
            expect(pathInput().element.value).toBe('C:/fixture');
        }
    );

    it('user confirms a long destination then the move receives the complete path from the settings field', async () => {
        const destination = 'D:/工作资料/TouchAI/archive-with-a-long-folder-name/本地数据';
        await openLocation();
        await pathInput().setValue(destination);
        await move();
        expect(document.querySelector('[role=alertdialog]')?.textContent).not.toContain(
            destination
        );
        await confirmMove('Move');
        expect(getTauriInvokeCalls('storage_schedule_move').map((call) => call.payload)).toEqual([
            { destination },
        ]);
    });

    it('user chooses an overlapping destination then dismisses one concise error and can edit the path again', async () => {
        mockTauriCommand('storage_schedule_move', () => Promise.reject('storage_move_overlap'));
        await openLocation();
        await pickDestination();
        await move();
        await confirmMove('Move');
        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            'Destination cannot be a parent or subfolder of the source'
        );
        expect(wrapper!.find('[role=alert]').exists()).toBe(false);
        document.querySelector<HTMLButtonElement>('[data-testid=data-operation-action]')!.click();
        await flushPromises();
        expect(document.querySelector('[role=dialog]')).toBeNull();
        expect(pathInput().element.disabled).toBe(false);
        expect(getTauriInvokeCalls('plugin:process|restart')).toEqual([]);
    });
    it('user opens a canonical Windows location then sees a familiar folder path in an editable field', async () => {
        mockTauriCommand('storage_get_location', () => ({
            ...current,
            currentPath: '\\\\?\\C:\\TouchAI',
        }));
        await openLocation();
        expect(pathInput().element.value).toBe('C:\\TouchAI');
        expect(pathInput().element.value).not.toContain('\\\\?\\');
        expect(pathInput().attributes('title')).toBeUndefined();
        expect(pathInput().attributes('data-tooltip-state')).toBeUndefined();
        expect(wrapper!.text()).toContain('Where local data is stored');
        await move();
        expect(document.querySelector('[role=alertdialog]')).toBeNull();
        expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
    });

    it('user picks a folder into the field then moves only after confirming', async () => {
        await openLocation();
        await pickDestination();
        expect(pathInput().element.value).toBe('D:/TouchAI');
        expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
        await move();
        expect(document.querySelector('[role=alertdialog]')?.textContent).toContain('Move data');
        await confirmMove('Move');
        expect(getTauriInvokeCalls('storage_schedule_move').map((call) => call.payload)).toEqual([
            { destination: 'D:/TouchAI' },
        ]);
        expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(1);
    });

    it('user types a new folder then confirms and schedules that destination', async () => {
        await openLocation();
        await pathInput().setValue('E:/Typed');
        await move();
        expect(document.querySelector('[role=alertdialog]')?.textContent).toContain('Move data');
        await confirmMove('Move');
        expect(getTauriInvokeCalls('storage_schedule_move').map((call) => call.payload)).toEqual([
            { destination: 'E:/Typed' },
        ]);
    });

    it('user presses Enter in the field then the move proceeds through the same confirmation', async () => {
        await openLocation();
        await pathInput().setValue('E:/Enter');
        await pathInput().trigger('keyup.enter');
        await flushPromises();
        expect(document.querySelector('[role=alertdialog]')?.textContent).toContain('Move data');
        await confirmMove('Move');
        expect(getTauriInvokeCalls('storage_schedule_move')).toHaveLength(1);
    });

    it('user cancels the confirmation then no data move or restart begins', async () => {
        await openLocation();
        await pickDestination();
        await move();
        await confirmMove('Cancel');
        expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
        expect(getTauriInvokeCalls('plugin:process|restart')).toEqual([]);
    });

    it('user cancels a typed move then leaving the field does not reopen the rejected destination', async () => {
        await openLocation();
        await pathInput().setValue('E:/Cancelled');
        await pathInput().trigger('keyup.enter');
        await flushPromises();
        await confirmMove('Cancel');
        expect(pathInput().element.value).toBe('C:/fixture');
        await move();
        expect(document.querySelector('[role=alertdialog][data-state=open]')).toBeNull();
        expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
        expect(pathInput().element.disabled).toBe(false);
    });

    it('user picks an occupied destination then sees a useful refusal and the field returns to the current path', async () => {
        mockTauriCommand('storage_schedule_move', () => {
            throw 'storage_move_not_empty';
        });
        await openLocation();
        await pickDestination();
        await move();
        await confirmMove('Move');
        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            'Choose an empty folder'
        );
        expect(pathInput().element.value).toBe('C:/fixture');
        expect(getTauriInvokeCalls('plugin:process|restart')).toEqual([]);
    });

    it('user cannot restart automatically then can cancel the pending move', async () => {
        mockTauriCommand('plugin:process|restart', () => {
            throw 'unavailable';
        });
        await openLocation();
        await pickDestination();
        await move();
        await confirmMove('Move');
        expect(wrapper!.text()).toContain('Move after restarting: D:/TouchAI');
        expect(pathInput().element.value).toBe('D:/TouchAI');
        expect(pathInput().element.disabled).toBe(true);
        const cancel = wrapper!.findAll('button').find((button) => button.text() === 'Cancel')!;
        await cancel.trigger('click');
        await flushPromises();
        expect(getTauriInvokeCalls('storage_cancel_move')).toHaveLength(1);
        expect(wrapper!.text()).not.toContain('Move after restarting:');
        expect(pathInput().element.value).toBe('C:/fixture');
    });

    it('user leaves before confirming then a detached confirmation cannot schedule a move', async () => {
        await openLocation();
        await pickDestination();
        await move();
        const button = [
            ...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button'),
        ].find((button) => button.textContent?.trim() === 'Move')!;
        wrapper!.unmount();
        wrapper = undefined;
        button.click();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_schedule_move')).toEqual([]);
    });
});
