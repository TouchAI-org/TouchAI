import { createDataManagementWindowFixture } from '@tests/utils/dataManagementWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, disposePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import { setLocale } from '@/i18n';
import DataManagement from '@/views/SettingsView/components/DataManagement/index.vue';

import { getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

let wrapper: VueWrapper | undefined;
let pinia: ReturnType<typeof createPinia>;
let fixture: Awaited<ReturnType<typeof createDataManagementWindowFixture>>;

function clickButton(container: ParentNode, text: string) {
    const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (element) => (element.getAttribute('aria-label') ?? element.textContent?.trim()) === text
    );
    expect(button, `button ${text}`).toBeDefined();
    button!.click();
}

function emitOldExit(element: Element) {
    const event = new Event('animationend', { bubbles: true });
    Object.defineProperty(event, 'animationName', { value: 't-modal-out' });
    element.dispatchEvent(event);
}

async function openDataManagement() {
    wrapper = mount(DataManagement, { attachTo: document.body, global: { plugins: [pinia] } });
    await flushPromises();
    return wrapper;
}

const historyPart = {
    'data-clear-sessions': 'sessions',
    'data-clear-turns': 'turns',
} as const;

async function chooseHistoryAction(view: VueWrapper, target: string) {
    await view.get('[data-testid="settings-storage-cleanup"]').trigger('click');
    await flushPromises();
    for (const part of ['sessions', 'turns', 'usage']) {
        const checkbox = document.querySelector<HTMLElement>(
            `[data-testid="storage-database-${part}"]`
        )!;
        expect(checkbox.getAttribute('aria-checked')).toBe('false');
        if (part === historyPart[target as keyof typeof historyPart]) checkbox.click();
    }
    await flushPromises();
}

beforeEach(async () => {
    pinia = createPinia();
    fixture = await createDataManagementWindowFixture();
    fixture.install();
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    mockTauriCommand('storage_list_items', { items: [], total: 0, totalBytes: 0 });
    mockTauriCommand('storage_scan', () => ({
        categories: [
            {
                id: 'database',
                bytes: 1024,
                reclaimableBytes: 0,
                fileCount: 1,
                parts: [
                    { id: 'settings', bytes: 256, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'sessions', bytes: 512, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'turns', bytes: 128, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'usage', bytes: 128, reclaimableBytes: 0, fileCount: 0 },
                ],
            },
        ],
        totalBytes: 1024,
        reclaimableBytes: 0,
        databaseFreeBytes: 0,
        warnings: [],
        busy: false,
    }));
    mockTauriCommand('analytics_get_state', () => ({
        status: 'disabled',
        consentEpoch: 0,
        queueDepth: 0,
        pendingBytes: 0,
        buildEligible: false,
        transportReady: false,
    }));
    mockTauriCommand('obs_diagnostic_mode_status', () => ({ enabled: false, expiresAtMs: 0 }));
    mockTauriCommand('obs_preview_bundle', () => ({ files: [], totalBytes: 0, truncated: false }));
    mockTauriCommand('storage_get_location', () => ({
        currentPath: 'C:/fixture',
        pendingPath: null,
        notice: null,
        previousPath: null,
    }));
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    disposePinia(pinia);
    await fixture.dispose();
    await flushPromises();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given history controls are shown alongside storage maintenance', () => {
    it('user chooses call detail retention from a dropdown', async () => {
        const view = await openDataManagement();
        const trigger = view.get('[data-testid="settings-data-retention-trigger"]');
        expect(trigger.attributes('role')).toBe('combobox');
        expect(trigger.text()).toContain('Forever');
        trigger.element.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
        await flushPromises();
        expect(
            [...document.querySelectorAll('[role=option]')].map((option) =>
                option.textContent?.trim()
            )
        ).toEqual(['Forever', '30 days', '90 days', '365 days']);
    });

    it('user cleans cache while storage is busy, sees backup actions disabled, and recovers on refresh', async () => {
        mockTauriCommand('storage_scan', () => ({
            categories: [],
            totalBytes: 0,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            warnings: [],
            busy: true,
        }));
        const view = await openDataManagement();
        expect(view.text()).not.toContain('Data is in use');
        expect(
            view.get<HTMLButtonElement>('[data-settings-search-target="storage-cleanup"] button')
                .element.disabled
        ).toBe(false);
        for (const target of ['export-settings', 'import-settings']) {
            expect(
                view.get<HTMLButtonElement>(`[data-settings-search-target="${target}"] button`)
                    .element.disabled
            ).toBe(true);
        }
        for (const selector of [
            '[data-testid="settings-data-location-pick"]',
            '[data-testid="settings-data-retention-trigger"]',
        ]) {
            expect(view.get<HTMLButtonElement>(selector).element.disabled, selector).toBe(true);
        }
        await view.get('[data-testid="settings-storage-cleanup"]').trigger('click');
        await flushPromises();
        expect(
            document.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')
                ?.disabled
        ).toBe(true);
        document
            .querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-cancel"]')!
            .click();
        await flushPromises();

        mockTauriCommand('storage_scan', () => ({
            categories: [],
            totalBytes: 0,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            warnings: [],
            busy: false,
        }));
        clickButton(view.element, 'Refresh');
        await flushPromises();

        expect(
            view.get<HTMLButtonElement>('[data-settings-search-target="storage-cleanup"] button')
                .element.disabled
        ).toBe(false);
        expect(
            view.get<HTMLButtonElement>('[data-settings-search-target="export-settings"] button')
                .element.disabled
        ).toBe(false);
        expect(
            view.get<HTMLButtonElement>('[data-settings-search-target="import-settings"] button')
                .element.disabled
        ).toBe(false);
    });

    it('user receives a partial cleanup result then sees released space without a failed-file disclosure', async () => {
        const warning = vi.spyOn(toast, 'warning');
        const view = await openDataManagement();
        mockTauriCommand('storage_cleanup_selected', () => ({
            removedFiles: 1,
            releasedBytes: 0,
            pendingBytes: 0,
            failedFiles: 1,
            failures: [{ path: 'fixture/locked.png', code: 'storage_io_failed' }],
            summary: {
                categories: [],
                totalBytes: 0,
                reclaimableBytes: 0,
                databaseFreeBytes: 0,
                warnings: [],
                busy: false,
            },
        }));
        await chooseHistoryAction(view, 'data-clear-sessions');
        clickButton(document.querySelector('[role=dialog]')!, 'Delete selected');
        await flushPromises();
        expect(document.querySelector('[role=dialog]')?.textContent).toContain('1 files deleted');
        expect(document.querySelector('[role=dialog]')?.textContent).toContain('0 B released');
        expect(document.querySelector('[role=dialog]')?.textContent).not.toContain('not deleted');
        expect(document.querySelector('[role=dialog]')?.textContent).not.toContain('locked.png');
        expect(warning).not.toHaveBeenCalled();
        warning.mockRestore();
    });

    it.each([
        ['conversation sessions', 'data-clear-sessions'],
        ['call details', 'data-clear-turns'],
    ])(
        'user cancels the %s history action and no native data mutation starts',
        async (_label, target) => {
            const view = await openDataManagement();
            await chooseHistoryAction(view, target);
            const dialog = document.querySelector('[role=dialog]')!;
            expect(dialog).not.toBeNull();

            clickButton(dialog, 'Cancel');
            await flushPromises();

            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
            expect(
                view.get<HTMLButtonElement>(
                    '[data-settings-search-target="storage-cleanup"] button'
                ).element.disabled
            ).toBe(false);
        }
    );

    it.each(['succeeds', 'fails'])(
        'user given pending cleanup lists when cancelling then can export only after every read settles and the last read %s',
        async (outcome) => {
            const listings: Array<{ finish: () => void; fail: () => void }> = [];
            mockTauriCommand(
                'storage_list_items',
                () =>
                    new Promise((resolve, reject) => {
                        listings.push({
                            finish: () => resolve({ items: [], total: 0, totalBytes: 0 }),
                            fail: () => reject(new Error('storage_io_failed')),
                        });
                    })
            );
            mockTauriCommand('plugin:dialog|save', 'test-backup.zip');
            mockTauriCommand('database_export_backup', undefined);
            const view = await openDataManagement();
            await chooseHistoryAction(view, 'data-clear-sessions');
            document
                .querySelector<HTMLButtonElement>('[data-testid="storage-database-turns"]')!
                .click();
            await flushPromises();
            expect(listings).toHaveLength(2);

            clickButton(document.querySelector('[role=dialog]')!, 'Cancel');
            await flushPromises();
            expect(document.querySelector('[role=dialog]')).toBeNull();

            const controls = [
                '[data-testid="settings-storage-cleanup"]',
                '[data-testid="settings-storage-refresh"]',
                '[data-settings-search-target="export-settings"] button',
                '[data-settings-search-target="import-settings"] button',
                '[data-testid="settings-data-location-pick"]',
                '[data-testid="settings-data-retention-trigger"]',
            ];
            const expectControlsDisabled = (disabled: boolean) => {
                for (const selector of controls)
                    expect(view.get<HTMLButtonElement>(selector).element.disabled, selector).toBe(
                        disabled
                    );
            };
            expectControlsDisabled(true);
            clickButton(view.element, 'Export');
            await flushPromises();
            expect(document.querySelector('[role=dialog]')).toBeNull();
            expect(getTauriInvokeCalls('database_export_backup')).toEqual([]);
            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);

            listings[0]!.finish();
            await flushPromises();
            expectControlsDisabled(true);

            if (outcome === 'succeeds') listings[1]!.finish();
            else listings[1]!.fail();
            await flushPromises();
            expectControlsDisabled(false);

            clickButton(view.element, 'Export');
            await flushPromises();
            clickButton(document.querySelector('[role=dialog]')!, 'Export');
            await flushPromises();
            expect(document.querySelector('[data-testid=progress-message]')?.textContent).toContain(
                'test-backup.zip'
            );
            expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(1);
            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        }
    );

    it.each([
        ['conversation sessions', 'data-clear-sessions'],
        ['call details', 'data-clear-turns'],
    ])(
        'user selects the %s history action then leaves before confirmation and no detached deletion starts',
        async (_label, target) => {
            const view = await openDataManagement();
            await chooseHistoryAction(view, target);
            const dialog = document.querySelector('[role=dialog]')!;
            expect(dialog).not.toBeNull();

            view.unmount();
            wrapper = undefined;
            clickButton(dialog, 'Delete selected');
            await flushPromises();

            expect(document.querySelector('[role=dialog]')).toBeNull();
            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        }
    );

    it.each([
        ['data-clear-sessions', 'sessions'],
        ['data-clear-turns', 'turns'],
    ])(
        'user chooses %s and confirms then only the selected history scope is cleared',
        async (target, kind) => {
            mockTauriCommand('storage_cleanup_selected', () => ({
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
            }));
            const view = await openDataManagement();
            await chooseHistoryAction(view, target);
            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
            clickButton(document.querySelector('[role=dialog]')!, 'Delete selected');
            await flushPromises();
            expect(
                getTauriInvokeCalls('storage_cleanup_selected').map((call) => call.payload)
            ).toEqual([
                {
                    operationId: expect.any(String),
                    selection: {
                        unused: false,
                        categories: ['database'],
                        parts: { database: [kind] },
                    },
                },
            ]);
        }
    );

    it('user chooses call details and sees that messages and daily totals are retained', async () => {
        mockTauriCommand('storage_list_items', {
            items: [
                {
                    id: 'turn-item',
                    name: 'Turn',
                    bytes: 128,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
            ],
            total: 1,
            totalBytes: 128,
        });
        const view = await openDataManagement();
        await chooseHistoryAction(view, 'data-clear-turns');
        const descriptionId = document
            .querySelector('[data-testid="storage-database-turns"]')
            ?.getAttribute('aria-describedby');
        expect(descriptionId).toBeNull();
        expect(
            document
                .querySelector('[data-testid="storage-items-consequence-turns"]')
                ?.textContent?.trim()
        ).toBe('After deletion, messages and usage totals remain');
    });
});

describe('user opens and closes data-management dialogs', () => {
    it.each(['settings_only', 'chat_only'] as const)(
        'user opens a %s archive and can restore only its available content',
        async (mode) => {
            mockTauriCommand('plugin:dialog|open', 'fixture.zip');
            mockTauriCommand('database_backup_scope', mode);
            mockTauriCommand('database_import_backup', () => {
                throw 'storage_busy';
            });
            const view = await openDataManagement();
            clickButton(view.element, 'Import');
            await flushPromises();
            const dialog = document.querySelector('[role=dialog]')!;
            const groups = ['Settings', 'Tools', 'Data'].map(
                (label) =>
                    dialog.querySelector<HTMLButtonElement>(
                        `[role=checkbox][aria-label="${label}"]`
                    )!
            );
            expect(groups.map((control) => control.disabled)).toEqual([
                mode === 'chat_only',
                mode === 'chat_only',
                mode === 'settings_only',
            ]);
            const enabled = groups.filter((control) => !control.disabled);
            enabled.forEach((control) => control.click());
            await flushPromises();
            const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
                (button) => button.textContent?.trim() === 'Import'
            )!;
            expect(confirm.disabled).toBe(true);
            enabled.forEach((control) => control.click());
            await flushPromises();
            confirm.click();
            await flushPromises();
            expect(
                getTauriInvokeCalls('database_import_backup').map((call) => call.payload)
            ).toEqual([
                {
                    request: { sourcePath: 'fixture.zip', mode },
                    operationId: expect.any(String),
                },
            ]);
        }
    );

    it('user reopens import choices before an old exit and the new choices remain available', async () => {
        mockTauriCommand('plugin:dialog|open', 'fixture.db');
        const view = await openDataManagement();
        clickButton(view.element, 'Import');
        await flushPromises();
        const previous = document.querySelector('[role=dialog]')!;
        expect(previous).not.toBeNull();
        clickButton(previous, 'Cancel');
        await flushPromises();

        clickButton(view.element, 'Import');
        await flushPromises();
        const current = document.querySelector('[role=dialog]')!;
        emitOldExit(current);
        await flushPromises();

        expect(document.querySelector('[role=dialog]')?.textContent).toContain('Cancel');
        expect(getTauriInvokeCalls('database_import_backup')).toEqual([]);
    });

    it('user cancels backup destination selection and no progress or export starts', async () => {
        mockTauriCommand('plugin:dialog|save', () => null);
        const view = await openDataManagement();

        clickButton(view.element, 'Export');
        await flushPromises();

        clickButton(document.querySelector('[role=dialog]')!, 'Export');
        await flushPromises();

        expect(document.querySelector('[data-testid=progress-message]')).toBeNull();
        expect(getTauriInvokeCalls('database_export_backup')).toEqual([]);
    });

    it('user restarts to apply restored data with a warning when only post-commit cleanup failed', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            mockTauriCommand('plugin:dialog|open', 'D:/backups/full.zip');
            mockTauriCommand('database_backup_scope', 'full');
            mockTauriCommand('database_import_backup', () => {
                throw 'database_import_committed:temporary cleanup failed';
            });
            mockTauriCommand('plugin:process|restart', undefined);
            const view = await openDataManagement();
            const warning = vi.spyOn(toast, 'warning');
            clickButton(view.element, 'Import');
            await flushPromises();
            clickButton(document.querySelector('[role=dialog]')!, 'Import');
            await flushPromises();
            expect(document.querySelector('[role=dialog]')?.textContent).toContain(
                'Imported; some temporary files remain'
            );
            expect(warning).not.toHaveBeenCalled();
            warning.mockRestore();
            await vi.advanceTimersByTimeAsync(4000);
            expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('user exports twice and a previous exit cannot dismiss the current progress dialog', async () => {
        mockTauriCommand('plugin:dialog|save', () => 'test-backup.db');
        const completions: Array<() => void> = [];
        mockTauriCommand(
            'database_export_backup',
            () =>
                new Promise<void>((resolve) => {
                    completions.push(resolve);
                })
        );
        const view = await openDataManagement();
        clickButton(view.element, 'Export');
        await flushPromises();
        clickButton(document.querySelector('[role=dialog]')!, 'Export');
        await flushPromises();
        expect(document.querySelector('[data-testid=progress-message]')).not.toBeNull();
        completions.shift()!();
        await flushPromises();

        clickButton(document.querySelector('[role=dialog]')!, 'Close');
        await flushPromises();
        clickButton(view.element, 'Export');
        await flushPromises();
        clickButton(document.querySelector('[role=dialog]')!, 'Export');
        await flushPromises();
        emitOldExit(
            document.querySelector('[data-testid=progress-message]')!.closest('[role=dialog]')!
        );
        await flushPromises();

        expect(document.querySelector('[data-testid=progress-message]')).not.toBeNull();
        completions.shift()!();
        await flushPromises();
        expect(document.querySelector('[data-testid=progress-message]')?.textContent).toContain(
            'test-backup.db'
        );
        clickButton(document.querySelector('[role=dialog]')!, 'Close');
        await flushPromises();
        expect(getTauriInvokeCalls('database_export_backup')).toHaveLength(2);
    });
});
