import { installStorageWindow } from '@tests/utils/storageWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import type { StorageCleanupResult, StorageSummary } from '@/contracts/storage';
import { setLocale } from '@/i18n';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';

import {
    emitTauriChannelMessage,
    getLastTauriInvokeCall,
    getTauriInvokeCalls,
    mockTauriCommand,
} from '../utils/tauri';

const MIB = 1024 * 1024;
const unusedCategories = ['attachments', 'clipboard', 'thumbnails', 'temporary'];
const unusedScopes = { attachments: [], clipboard: [], thumbnails: [], temporary: [] };

function usage(patch: Partial<StorageSummary> = {}): StorageSummary {
    return {
        categories: [
            {
                id: 'attachments',
                bytes: 8 * MIB,
                reclaimableBytes: 2 * MIB,
                fileCount: 4,
                unusedFileCount: 1,
            },
            {
                id: 'clipboard',
                bytes: 4 * MIB,
                reclaimableBytes: MIB,
                fileCount: 2,
                unusedFileCount: 1,
            },
            {
                id: 'thumbnails',
                bytes: 2 * MIB,
                reclaimableBytes: MIB,
                fileCount: 8,
                unusedFileCount: 4,
            },
            {
                id: 'temporary',
                bytes: 2 * MIB,
                reclaimableBytes: 2 * MIB,
                fileCount: 1,
                unusedFileCount: 1,
            },
            { id: 'recordings', bytes: 20 * MIB, reclaimableBytes: 0, fileCount: 2 },
            {
                id: 'logs',
                bytes: 10 * MIB,
                reclaimableBytes: 0,
                fileCount: 5,
                parts: [
                    {
                        id: 'activity',
                        bytes: 8 * MIB,
                        reclaimableBytes: 0,
                        fileCount: 4,
                        olderThanDays: { 7: 8 * MIB, 30: 8 * MIB, 90: 8 * MIB },
                    },
                    {
                        id: 'crashes',
                        bytes: 2 * MIB,
                        reclaimableBytes: 0,
                        fileCount: 1,
                        olderThanDays: { 7: 2 * MIB, 30: 2 * MIB, 90: 2 * MIB },
                    },
                ],
            },
            {
                id: 'database',
                bytes: 8 * MIB,
                reclaimableBytes: 0,
                fileCount: 1,
                parts: [
                    { id: 'settings', bytes: 2 * MIB, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'sessions', bytes: 5 * MIB, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'turns', bytes: 512 * 1024, reclaimableBytes: 0, fileCount: 0 },
                    { id: 'usage', bytes: 512 * 1024, reclaimableBytes: 0, fileCount: 0 },
                ],
            },
            {
                id: 'assets',
                bytes: 30 * MIB,
                reclaimableBytes: 0,
                fileCount: 4,
                parts: [
                    {
                        id: 'fonts',
                        bytes: 20 * MIB,
                        reclaimableBytes: 0,
                        fileCount: 2,
                    },
                    {
                        id: 'drivers',
                        bytes: 10 * MIB,
                        reclaimableBytes: 0,
                        fileCount: 2,
                    },
                ],
            },
            { id: 'browser', bytes: 40 * MIB, reclaimableBytes: 0, fileCount: 5 },
        ],
        totalBytes: 124 * MIB,
        reclaimableBytes: 6 * MIB,
        databaseFreeBytes: 2 * MIB,
        warnings: [],
        busy: false,
        ...patch,
    };
}

function result(patch: Partial<StorageCleanupResult> = {}): StorageCleanupResult {
    return {
        removedFiles: 3,
        releasedBytes: 2 * MIB,
        pendingBytes: 0,
        failedFiles: 0,
        failures: [],
        summary: usage({
            totalBytes: 122 * MIB,
            reclaimableBytes: 4 * MIB,
            categories: usage().categories.map((category) =>
                category.id === 'temporary'
                    ? {
                          ...category,
                          bytes: 0,
                          reclaimableBytes: 0,
                          fileCount: 0,
                          unusedFileCount: 0,
                      }
                    : category
            ),
        }),
        ...patch,
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

let wrapper: VueWrapper | undefined;
let host: HTMLDivElement;

async function openStorage() {
    wrapper = mount(StorageSection, { attachTo: host });
    await flushPromises();
    return wrapper;
}

function action(view: VueWrapper, name: 'cleanup' | 'refresh') {
    return view.get<HTMLButtonElement>(`[data-testid="settings-storage-${name}"]`);
}

function dialog() {
    const element = document.querySelector<HTMLElement>('[role=dialog]');
    expect(element).not.toBeNull();
    return element!;
}

function control(id: string) {
    const element = dialog().querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    expect(element, id).not.toBeNull();
    return element!;
}

function controlText(id: string) {
    return (
        (control(id).closest('label') ?? control(id).closest(`[data-testid="${id}-row"]`))
            ?.textContent ?? ''
    );
}

async function openCleanup(view: VueWrapper) {
    await action(view, 'cleanup').trigger('click');
    await flushPromises();
}

async function confirm() {
    control('storage-cleanup-confirm').click();
    await flushPromises();
}

async function chooseRange(part: string, value: string) {
    control(`storage-range-${part}-trigger`).click();
    await flushPromises();
    document
        .querySelector<HTMLButtonElement>(`[data-testid="storage-range-${part}-${value}"]`)!
        .click();
    await flushPromises();
}

beforeEach(() => {
    installStorageWindow();
    vi.useFakeTimers();
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    host = document.createElement('div');
    document.body.appendChild(host);
    mockTauriCommand('storage_scan', () => usage());
    mockTauriCommand('storage_list_items', { items: [], total: 0, totalBytes: 0 });
    mockTauriCommand('storage_cleanup_selected', () => result());
    mockTauriCommand('plugin:process|restart', undefined);
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    host.remove();
    toast.dismiss();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given storage contains unused files and retained user data', () => {
    it('user dismisses a failed scan dialog then cleanup remains locked until a successful refresh', async () => {
        mockTauriCommand('storage_scan', () => Promise.reject('storage_invalid_path'));
        const view = await openStorage();
        expect(dialog().textContent).toContain('Storage path is unavailable');
        expect(view.find('[role=alert]').exists()).toBe(false);
        control('data-operation-cancel').click();
        await flushPromises();
        expect(document.querySelector('[role=dialog]')).toBeNull();
        expect(action(view, 'cleanup').element.disabled).toBe(true);
        mockTauriCommand('storage_scan', () => usage());
        await action(view, 'refresh').trigger('click');
        await flushPromises();
        expect(action(view, 'cleanup').element.disabled).toBe(false);
    });

    it('user opens the overview and selects any occupied category to read its usage and file count', async () => {
        const view = await openStorage();
        const chart = view.get('figure');
        expect(chart.get('[role=img]').attributes('aria-label')).toBe('Used space');
        expect(chart.text()).toContain('124 MB');
        expect(chart.get('ul').findAll('li')).toHaveLength(9);
        expect(view.find('summary').exists()).toBe(false);
        const browser = chart.get('[data-testid=settings-storage-category-browser]');
        expect(browser.get('button').attributes('aria-description')).toContain('5 files');
        expect(browser.text()).toContain('40 MB');
        expect(browser.text()).not.toContain('32.3%');
        await chart
            .get('[data-testid=settings-storage-category-thumbnails] button')
            .trigger('click');
        expect(chart.get('svg + div').text()).toContain('Thumbnails');
        expect(chart.get('svg + div').text()).toContain('8 files');
        expect(chart.get('svg + div').text()).toContain('1.6%');
        expect(document.querySelector('[role=dialog]')).toBeNull();
    });

    it('user sees temporary files without shared browser screenshots in the storage overview', async () => {
        const screenshotBytes = 2 * MIB;
        mockTauriCommand('storage_scan', () =>
            usage({
                totalBytes: 123 * MIB,
                categories: usage().categories.map((category) =>
                    category.id === 'temporary'
                        ? {
                              ...category,
                              bytes: MIB,
                              logicalBytes: MIB + screenshotBytes,
                              sharedBytes: screenshotBytes,
                              reclaimableBytes: 0,
                              fileCount: 2,
                              unusedFileCount: 0,
                              parts: [
                                  {
                                      id: 'screenshots' as const,
                                      bytes: 0,
                                      logicalBytes: screenshotBytes,
                                      sharedBytes: screenshotBytes,
                                      reclaimableBytes: 0,
                                      fileCount: 1,
                                      unusedFileCount: 0,
                                  },
                                  {
                                      id: 'temporary_files' as const,
                                      bytes: MIB,
                                      logicalBytes: MIB,
                                      reclaimableBytes: 0,
                                      fileCount: 1,
                                      unusedFileCount: 0,
                                  },
                              ],
                          }
                        : category
                ),
            })
        );
        const view = await openStorage();
        const row = view.get('[data-testid=settings-storage-category-temporary]');
        expect(row.text()).toContain('1 MB');
        expect(row.text()).not.toContain('2 MB');
        expect(row.text()).not.toContain('No extra space');
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('123 MB');
        await row.get('button').trigger('click');
        expect(view.get('figure svg + div').text()).toContain('1 file');
    });

    it('user sees independently allocated browser screenshots in the temporary category and total', async () => {
        const screenshotBytes = 2 * MIB;
        mockTauriCommand('storage_scan', () =>
            usage({
                totalBytes: 125 * MIB,
                categories: usage().categories.map((category) =>
                    category.id === 'temporary'
                        ? {
                              ...category,
                              bytes: 3 * MIB,
                              logicalBytes: 3 * MIB,
                              sharedBytes: 0,
                              reclaimableBytes: MIB,
                              fileCount: 2,
                              unusedFileCount: 1,
                              parts: [
                                  {
                                      id: 'screenshots' as const,
                                      bytes: screenshotBytes,
                                      logicalBytes: screenshotBytes,
                                      sharedBytes: 0,
                                      reclaimableBytes: 0,
                                      fileCount: 1,
                                      unusedFileCount: 0,
                                  },
                                  {
                                      id: 'temporary_files' as const,
                                      bytes: MIB,
                                      logicalBytes: MIB,
                                      sharedBytes: 0,
                                      reclaimableBytes: MIB,
                                      fileCount: 1,
                                      unusedFileCount: 1,
                                  },
                              ],
                          }
                        : category
                ),
            })
        );
        const view = await openStorage();
        const row = view.get('[data-testid=settings-storage-category-temporary]');
        expect(row.text()).toContain('3 MB');
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('125 MB');
        await row.get('button').trigger('click');
        expect(view.get('figure svg + div').text()).toContain('2 files');
    });

    it('user sees a shared clipboard category as no extra space without a disabled legend control', async () => {
        mockTauriCommand('storage_scan', () =>
            usage({
                categories: usage().categories.map((category) =>
                    category.id === 'clipboard'
                        ? {
                              ...category,
                              bytes: 0,
                              logicalBytes: 2 * MIB,
                              sharedBytes: 2 * MIB,
                              reclaimableBytes: 0,
                              unusedFileCount: 0,
                          }
                        : category
                ),
            })
        );
        const view = await openStorage();
        const row = view.get('[data-testid=settings-storage-category-clipboard]');
        expect(row.text()).toContain('No extra space');
        expect(row.text()).not.toContain('0 B');
        expect(row.find('button').exists()).toBe(false);
    });

    it('user refreshes usage and sees the latest native totals', async () => {
        const view = await openStorage();
        mockTauriCommand('storage_scan', () => usage({ totalBytes: 80 * MIB }));
        await action(view, 'refresh').trigger('click');
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('80 MB');
    });

    it('user confirms the default unused selection and recovers files and database space in one action', async () => {
        const view = await openStorage();
        await openCleanup(view);
        expect(dialog().textContent).toMatch(/Expected to free\s+8 MB/);
        expect(control('storage-choice-unused').getAttribute('aria-checked')).toBe('true');
        for (const checkbox of dialog().querySelectorAll('[role="checkbox"]')) {
            const key = checkbox.getAttribute('data-testid')?.replace('storage-choice-', '');
            expect(checkbox.getAttribute('aria-checked')).toBe(
                key === 'unused' || key === 'temporary'
                    ? 'true'
                    : key === 'all' || unusedCategories.includes(key ?? '')
                      ? 'mixed'
                      : 'false'
            );
        }
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        expect(action(view, 'refresh').element.disabled).toBe(true);
        await confirm();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: { unused: true, categories: unusedCategories, unusedScopes },
        });
        expect(dialog().textContent).toContain('3 files deleted, 2 MB released');
        expect(view.find('[data-testid=settings-storage-result]').exists()).toBe(false);
        expect(view.emitted('cleaned')).toHaveLength(1);
    });

    it('user pins a category and sees the remaining total when cleanup empties it', async () => {
        const view = await openStorage();
        await view.get('[data-testid=settings-storage-category-temporary] button').trigger('click');
        await openCleanup(view);
        await confirm();
        await vi.advanceTimersByTimeAsync(1000);
        expect(view.get('figure svg + div').text()).toContain('122 MB');
        expect(
            view
                .get('[data-testid=settings-storage-category-temporary] button')
                .attributes('aria-description')
        ).toContain('0 files');
    });

    it.each(['recordings', 'logs'] as const)(
        'user chooses %s and deletes only that selected category',
        async (category) => {
            if (category === 'logs') {
                mockTauriCommand('storage_list_items', {
                    items: [
                        {
                            id: 'activity-item',
                            name: 'activity.log',
                            bytes: 1024,
                            modifiedAt: 1000,
                            fileCount: 1,
                        },
                    ],
                    total: 1,
                    totalBytes: 1024,
                    groups: [],
                });
            }
            const view = await openStorage();
            await openCleanup(view);
            control('storage-choice-unused').click();
            if (category === 'logs') {
                control('storage-row-diagnostic_logs').click();
            } else control(`storage-choice-${category}`).click();
            await flushPromises();
            const descriptionId = control(
                category === 'logs' ? 'storage-row-diagnostic_logs' : `storage-choice-${category}`
            ).getAttribute('aria-describedby');
            if (category === 'recordings') {
                expect(document.getElementById(descriptionId!)?.textContent).toContain(
                    'After deletion, tasks cannot be replayed'
                );
            } else {
                expect(descriptionId).toBeNull();
                expect(
                    dialog()
                        .querySelector('[data-testid="storage-items-consequence-activity"]')
                        ?.textContent?.trim()
                ).toContain('After deletion, these logs are unavailable for troubleshooting');
            }
            expect(control('storage-cleanup-confirm').textContent).toContain('Delete selected');
            await confirm();
            expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
                selection: {
                    unused: false,
                    categories: [category],
                    ...(category === 'logs' ? { parts: { logs: ['activity', 'crashes'] } } : {}),
                },
            });
        }
    );

    it('user selects all categories and sees an estimate without counting unused files twice', async () => {
        const view = await openStorage();
        await openCleanup(view);
        control('storage-choice-all').click();
        await flushPromises();
        expect(dialog().textContent).toMatch(/Expected to free\s+122 MB/);
        expect(control('storage-cleanup-confirm').textContent).toContain('Delete and restart');
        await confirm();
        const payload = getLastTauriInvokeCall('storage_cleanup_selected')?.payload as {
            selection: {
                unused: boolean;
                categories: string[];
                parts?: Record<string, string[]>;
            };
        };
        expect(payload.selection.unused).toBe(true);
        expect(new Set(payload.selection.categories)).toEqual(
            new Set(usage().categories.map((category) => category.id))
        );
        expect(payload.selection.parts).toEqual({
            assets: ['fonts', 'drivers'],
            database: ['sessions', 'turns', 'usage'],
            logs: ['activity', 'crashes'],
        });
    });

    it('user selects all content and deselects one row then the overall selection becomes partial', async () => {
        await openCleanup(await openStorage());
        control('storage-choice-all').click();
        await flushPromises();
        for (const category of ['clipboard', 'thumbnails', 'recordings']) {
            expect(control(`storage-choice-${category}`).getAttribute('aria-checked')).toBe('true');
        }
        expect(control('storage-choice-all').getAttribute('aria-checked')).toBe('true');
        control('storage-choice-clipboard').click();
        await flushPromises();
        expect(control('storage-choice-all').getAttribute('aria-checked')).toBe('mixed');
    });

    it('user selects installed fonts directly and sees independent sizes for fonts and drivers', async () => {
        await openCleanup(await openStorage());
        expect(control('storage-asset-fonts').getAttribute('aria-describedby')).toBeNull();
        control('storage-asset-fonts').click();
        await flushPromises();
        expect(control('storage-asset-fonts').getAttribute('aria-checked')).toBe('true');
        expect(control('storage-asset-drivers').getAttribute('aria-checked')).toBe('false');
        expect(controlText('storage-asset-fonts')).toContain('Fonts');
        expect(controlText('storage-asset-fonts')).toContain('20 MB');
        expect(controlText('storage-asset-drivers')).toContain('Desktop drivers');
        expect(controlText('storage-asset-drivers')).toContain('10 MB');
        const fontDescription = control('storage-asset-fonts').getAttribute('aria-describedby');
        expect(document.getElementById(fontDescription!)?.textContent?.trim()).toBe(
            'After deletion, downloads again on next startup'
        );
        await confirm();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: [...unusedCategories, 'assets'],
                unusedScopes,
                parts: { assets: ['fonts'] },
            },
        });
    });

    it('user opens a log type and sees search and files inline in the same dialog', async () => {
        mockTauriCommand('storage_list_items', {
            items: [
                {
                    id: 'activity-item',
                    name: 'activity.log',
                    bytes: 8 * MIB,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
            ],
            total: 1,
            totalBytes: 8 * MIB,
            groups: [],
        });
        await openCleanup(await openStorage());
        control('storage-row-diagnostic_logs-expand').click();
        await flushPromises();
        control('storage-log-activity').click();
        await flushPromises();
        expect(controlText('storage-log-activity')).toContain('8 MB');
        expect(controlText('storage-log-crashes')).toContain('2 MB');
        expect(control('storage-log-activity').getAttribute('aria-checked')).toBe('true');
        expect(control('storage-log-crashes').getAttribute('aria-checked')).toBe('false');
        expect(dialog().textContent).toContain('activity.log');
        expect(document.querySelector('[data-testid="storage-items-search"]')).not.toBeNull();
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(
            dialog().querySelector('[data-testid="storage-range-activity-trigger"]')
        ).not.toBeNull();
        const search = document.querySelector<HTMLInputElement>(
            '[data-testid="storage-items-search"]'
        )!;
        expect(search).not.toBeNull();
        expect(
            control('storage-log-activity').compareDocumentPosition(search) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(document.querySelector('[data-testid="storage-items-all"]')).toBeNull();
        expect(dialog().querySelectorAll('[data-testid="storage-items-search"]')).toHaveLength(1);
    });

    it('user collapses selected diagnostic logs and sees one consequence on the row', async () => {
        await openCleanup(await openStorage());
        control('storage-row-diagnostic_logs').click();
        await flushPromises();
        control('storage-row-diagnostic_logs-expand').click();
        await flushPromises();
        const descriptionId = control('storage-row-diagnostic_logs').getAttribute(
            'aria-describedby'
        );
        expect(document.getElementById(descriptionId!)?.textContent?.trim()).toBe(
            'After deletion, these logs are unavailable for troubleshooting'
        );
        expect(
            dialog().querySelector('[data-testid="storage-items-consequence-activity"]')
        ).toBeNull();
    });

    it('user selects conversation scopes directly and sees their own size and consequence', async () => {
        mockTauriCommand('storage_list_items', {
            items: [
                {
                    id: 'history-item',
                    name: 'History item',
                    bytes: 512,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
            ],
            total: 1,
            totalBytes: 512,
            groups: [],
        });
        await openCleanup(await openStorage());
        for (const part of ['sessions', 'turns', 'usage'])
            control(`storage-database-${part}`).click();
        await flushPromises();
        const descriptionOf = (id: string) => {
            const descriptionId = control(id).getAttribute('aria-describedby');
            return document.getElementById(descriptionId ?? '')?.textContent?.trim();
        };
        const consequenceOf = (part: string) =>
            dialog()
                .querySelector(`[data-testid="storage-items-consequence-${part}"]`)
                ?.textContent?.trim();
        for (const part of ['sessions', 'turns', 'usage']) {
            expect(control(`storage-database-${part}`).getAttribute('aria-checked')).toBe('true');
        }
        expect(dialog().querySelector('[data-testid="storage-database-settings"]')).toBeNull();
        expect(controlText('storage-database-sessions')).toContain('5 MB');
        expect(controlText('storage-database-turns')).toContain('512 KB');
        expect(controlText('storage-database-usage')).toContain('512 KB');
        expect(descriptionOf('storage-database-sessions')).toBeUndefined();
        expect(descriptionOf('storage-database-turns')).toBeUndefined();
        expect(consequenceOf('sessions')).toBe(
            'After deletion, attachments exclusive to these chats are also removed'
        );
        expect(consequenceOf('turns')).toBe('After deletion, messages and usage totals remain');
        for (const part of ['sessions', 'turns', 'usage']) {
            control(`storage-database-${part}`).click();
        }
        await flushPromises();
        expect(control('storage-database-sessions').getAttribute('aria-checked')).toBe('false');
    });

    it('user selects older logs and sees only that range in the estimate and deletion request', async () => {
        mockTauriCommand('storage_list_items', {
            items: [150, 250, 260].map((modifiedAt) => ({
                id: `activity-${modifiedAt}`,
                name: `activity-${modifiedAt}.log`,
                bytes: MIB,
                modifiedAt,
                fileCount: 1,
            })),
            total: 3,
            totalBytes: 3 * MIB,
            groups: [
                { start: 100, end: 200, total: 1, bytes: MIB },
                { start: 200, end: 300, total: 2, bytes: 2 * MIB },
            ],
        });
        await openCleanup(await openStorage());
        control('storage-choice-unused').click();
        await flushPromises();
        control('storage-row-diagnostic_logs-expand').click();
        await flushPromises();
        control('storage-log-activity').click();
        await flushPromises();
        await chooseRange('activity', '30');
        expect(dialog().textContent).toMatch(/Expected to free\s+3 MB/);
        await confirm();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: {
                    activity: [{ start: 0, end: Math.floor(Date.now() / 1000) - 30 * 86400 }],
                },
            },
        });
    });

    it('user deselects all categories then clears unused files too and cannot confirm', async () => {
        await openCleanup(await openStorage());
        control('storage-choice-all').click();
        await flushPromises();
        control('storage-choice-all').click();
        await flushPromises();
        expect(dialog().textContent).toMatch(/Expected to free\s+0 B/);
        expect(control('storage-choice-unused').getAttribute('aria-checked')).toBe('false');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        expect(control('storage-cleanup-confirm').textContent).toContain('Clean up');
    });

    it('user selects older crash records then sends both log type and date boundaries', async () => {
        mockTauriCommand('storage_list_items', {
            items: [150, 250].map((modifiedAt) => ({
                id: `crash-${modifiedAt}`,
                name: `crash-${modifiedAt}.log`,
                bytes: MIB,
                modifiedAt,
                fileCount: 1,
            })),
            total: 2,
            totalBytes: 2 * MIB,
            groups: [
                { start: 100, end: 200, total: 1, bytes: MIB },
                { start: 200, end: 300, total: 1, bytes: MIB },
            ],
        });
        await openCleanup(await openStorage());
        control('storage-choice-unused').click();
        control('storage-row-diagnostic_logs-expand').click();
        await flushPromises();
        control('storage-log-crashes').click();
        await flushPromises();
        await chooseRange('crashes', '90');
        await confirm();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                itemPeriods: {
                    crashes: [{ start: 0, end: Math.floor(Date.now() / 1000) - 90 * 86400 }],
                },
                parts: { logs: ['crashes'] },
            },
        });
    });

    it('user cancels a destructive selection and reopening restores the unused default', async () => {
        const view = await openStorage();
        await openCleanup(view);
        control('storage-database-sessions').click();
        control('storage-cleanup-cancel').click();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        await openCleanup(view);
        expect(control('storage-database-sessions').getAttribute('aria-checked')).toBe('false');
    });

    it('user with nothing unused sees the content list without an empty unused control', async () => {
        mockTauriCommand('storage_scan', () =>
            usage({
                databaseFreeBytes: 0,
                categories: usage().categories.map((category) => ({
                    ...category,
                    reclaimableBytes: 0,
                    unusedFileCount: 0,
                })),
            })
        );
        await openCleanup(await openStorage());
        expect(dialog().querySelector('[data-testid="storage-choice-unused"]')).toBeNull();
        expect(dialog().textContent).toContain('Conversations');
    });

    it('user does not see a category that holds no bytes', async () => {
        mockTauriCommand('storage_scan', () =>
            usage({
                categories: usage().categories.map((category) =>
                    category.id === 'logs' ? { ...category, bytes: 0, fileCount: 0 } : category
                ),
            })
        );
        await openCleanup(await openStorage());
        expect(dialog().querySelector('[data-testid="storage-choice-logs"]')).toBeNull();
    });
});

describe('given a completed overview cannot account for every storage root', () => {
    it.each([
        { warnings: ['storage_scan_incomplete'] },
        { warnings: ['first', 'second', 'third', 'fourth', 'fifth', 'storage_scan_incomplete'] },
    ])(
        'user closes an incomplete overview warning and cleans only selected temporary files: %j',
        async ({ warnings }) => {
            mockTauriCommand('storage_scan', () =>
                usage({
                    warnings,
                    categories: usage().categories.map((category) =>
                        category.id === 'temporary'
                            ? {
                                  ...category,
                                  parts: [{ ...category, id: 'temporary_files' as const }],
                              }
                            : category
                    ),
                })
            );
            mockTauriCommand('storage_list_items', {
                items: [
                    {
                        id: 'temporary-file',
                        name: 'tool.tmp',
                        bytes: 2 * MIB,
                        modifiedAt: 1000,
                        fileCount: 1,
                        unused: true,
                    },
                ],
                total: 1,
                totalBytes: 2 * MIB,
                unusedTotal: 1,
                unusedBytes: 2 * MIB,
                groups: [],
            });
            mockTauriCommand('storage_cleanup_selected', () => result({ removedFiles: 1 }));
            const view = await openStorage();
            expect(dialog().textContent).toContain('Scan incomplete');
            expect(action(view, 'cleanup').element.disabled).toBe(false);
            expect(control('data-operation-action').textContent?.trim()).toBe('Close');
            control('data-operation-action').click();
            await flushPromises();
            expect(document.querySelector('[role=dialog]')).toBeNull();

            await openCleanup(view);
            control('storage-choice-unused').click();
            await flushPromises();
            control('storage-temporary-temporary_files').click();
            await flushPromises();
            expect(control('storage-cleanup-confirm').disabled).toBe(false);
            await confirm();

            expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
                selection: {
                    unused: false,
                    categories: ['temporary'],
                    parts: { temporary: ['temporary_files'] },
                },
            });
            expect(dialog().textContent).toContain('1 files deleted, 2 MB released');
            expect(view.get('[data-testid=settings-storage-total]').text()).toContain('122 MB');
            expect(view.emitted('cleaned')).toHaveLength(1);
        }
    );

    it('user selects files after a partial overview and sees an error when the selected roots cannot be scanned', async () => {
        mockTauriCommand('storage_scan', () => usage({ warnings: ['storage_scan_incomplete'] }));
        mockTauriCommand('storage_cleanup_selected', () =>
            Promise.reject('storage_scan_incomplete')
        );
        const view = await openStorage();
        expect(action(view, 'cleanup').element.disabled).toBe(false);
        control('data-operation-action').click();
        await flushPromises();
        await openCleanup(view);
        await confirm();

        expect(dialog().textContent).toContain('Scan incomplete');
        expect(control('data-operation-action').textContent?.trim()).toBe('Refresh');
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('124 MB');
        expect(view.emitted('cleaned')).toBeUndefined();
        expect(action(view, 'cleanup').element.disabled).toBe(true);

        control('data-operation-action').click();
        await flushPromises();
        expect(dialog().textContent).toContain('Scan incomplete');
        expect(control('data-operation-action').textContent?.trim()).toBe('Close');
        expect(action(view, 'cleanup').element.disabled).toBe(false);
    });
});

describe('given storage cannot be changed yet', () => {
    it('user waits for the first scan before maintenance is available', async () => {
        const scan = deferred<StorageSummary>();
        mockTauriCommand('storage_scan', () => scan.promise);
        const view = await openStorage();
        expect(action(view, 'refresh').attributes('aria-label')).toBe('Scanning storage...');
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('0 B');
        expect(view.findAll('[data-testid^=settings-storage-category-]')).toHaveLength(9);
        expect(action(view, 'cleanup').element.disabled).toBe(true);
        scan.resolve(usage());
        await flushPromises();
        expect(action(view, 'cleanup').element.disabled).toBe(false);
    });

    it('user sees measured bytes while the first scan is still running and can clean only after completion', async () => {
        const scan = deferred<StorageSummary>();
        mockTauriCommand('storage_scan', () => scan.promise);
        const view = await openStorage();
        const payload = getLastTauriInvokeCall('storage_scan')?.payload as Record<string, unknown>;
        expect(payload?.progress).toBeDefined();
        emitTauriChannelMessage(payload.progress, {
            categories: [{ id: 'logs', bytes: 3 * MIB, fileCount: 2 }],
            totalBytes: 3 * MIB,
        });
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('3 MB');
        expect(view.get('[data-testid=settings-storage-category-logs]').text()).toContain('3 MB');
        expect(action(view, 'refresh').attributes('aria-busy')).toBe('true');
        expect(action(view, 'cleanup').element.disabled).toBe(true);
        emitTauriChannelMessage(
            payload.progress,
            {
                categories: [{ id: 'logs', bytes: 10 * MIB, fileCount: 5 }],
                totalBytes: 10 * MIB,
            },
            1
        );
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('10 MB');
        scan.resolve(usage());
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('124 MB');
        expect(action(view, 'refresh').attributes('aria-busy')).toBe('false');
        expect(action(view, 'cleanup').element.disabled).toBe(false);
    });

    it('user keeps the last completed totals after a refresh fails and late progress cannot overwrite them', async () => {
        const view = await openStorage();
        const scan = deferred<StorageSummary>();
        mockTauriCommand('storage_scan', () => scan.promise);
        await action(view, 'refresh').trigger('click');
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('0 B');
        const payload = getLastTauriInvokeCall('storage_scan')?.payload as Record<string, unknown>;
        expect(payload?.progress).toBeDefined();
        emitTauriChannelMessage(payload.progress, { categories: [], totalBytes: 2 * MIB });
        await flushPromises();
        scan.reject('storage_io_failed');
        await flushPromises();
        emitTauriChannelMessage(payload.progress, { categories: [], totalBytes: 999 * MIB }, 1);
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('124 MB');
        expect(view.text()).not.toContain('999 MB');
        expect(action(view, 'refresh').element.disabled).toBe(false);
        expect(action(view, 'refresh').attributes('aria-busy')).toBe('false');
        expect(action(view, 'cleanup').element.disabled).toBe(true);
    });

    it.each([{ busy: true }, { busy: true, warnings: ['storage_scan_incomplete'] }])(
        'user cleans unused cache while storage is busy and refreshes after the active work finishes: %j',
        async (patch) => {
            mockTauriCommand('storage_scan', () => usage(patch));
            const view = await openStorage();
            expect(view.text()).not.toContain('Data is in use');
            expect(action(view, 'cleanup').element.disabled).toBe(false);
            if (patch.warnings?.length) {
                expect(dialog().textContent).toContain('Scan incomplete');
                control('data-operation-action').click();
                await flushPromises();
            }

            await openCleanup(view);
            expect(control('storage-choice-attachments').disabled).toBe(true);
            expect(control('storage-choice-clipboard').disabled).toBe(false);
            expect(control('storage-choice-thumbnails').disabled).toBe(false);
            expect(control('storage-choice-unused').getAttribute('aria-checked')).toBe('true');
            expect(dialog().textContent).toMatch(/Expected to free\s+4 MB/);
            await confirm();
            expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
                selection: {
                    unused: true,
                    categories: ['clipboard', 'thumbnails', 'temporary'],
                    unusedScopes: { clipboard: [], thumbnails: [], temporary: [] },
                },
            });

            mockTauriCommand('storage_scan', () => usage());
            await action(view, 'refresh').trigger('click');
            await flushPromises();
            await openCleanup(view);
            expect(control('storage-choice-attachments').disabled).toBe(false);
            expect(control('storage-choice-clipboard').disabled).toBe(false);
            expect(dialog().textContent).toMatch(/Expected to free\s+8 MB/);
        }
    );

    it('user sees an empty overview and cannot confirm an empty selection', async () => {
        mockTauriCommand('storage_scan', () =>
            usage({
                categories: usage().categories.map((category) => ({
                    ...category,
                    bytes: 0,
                    reclaimableBytes: 0,
                    fileCount: 0,
                    unusedFileCount: 0,
                })),
                totalBytes: 0,
                reclaimableBytes: 0,
                databaseFreeBytes: 0,
            })
        );
        const view = await openStorage();
        expect(view.get('figure').find('circle').exists()).toBe(true);
        await openCleanup(view);
        expect(dialog().querySelector('[data-testid="storage-choice-unused"]')).toBeNull();
        expect(dialog().querySelector('[data-testid^="storage-group-"]')).toBeNull();
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
    });

    it('user has only retained files and must explicitly select them', async () => {
        mockTauriCommand('storage_scan', () =>
            usage({
                categories: usage().categories.map((category) => ({
                    ...category,
                    reclaimableBytes: 0,
                    unusedFileCount: 0,
                })),
                reclaimableBytes: 0,
                databaseFreeBytes: 0,
            })
        );
        await openCleanup(await openStorage());
        expect(dialog().querySelector('[data-testid="storage-choice-unused"]')).toBeNull();
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        control('storage-choice-recordings').click();
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it.each([
        ['unexpected', 'Scan failed'],
        [new Error('storage_corrupt_attachment'), 'Attachment verification failed'],
        ['storage_scan_incomplete', 'Scan incomplete'],
    ])('user sees a failed scan and can recover by refreshing: %s', async (error, notice) => {
        mockTauriCommand('storage_scan', () => Promise.reject(error));
        const view = await openStorage();
        expect(dialog().textContent).toContain(notice);
        expect(action(view, 'cleanup').element.disabled).toBe(true);
        mockTauriCommand('storage_scan', () => usage());
        await action(view, 'refresh').trigger('click');
        await flushPromises();
        expect(document.querySelector('[role=dialog]')).toBeNull();
    });

    it.each([
        [{ code: 'storage_busy' }, 'Data is in use'],
        ['storage_insufficient_space', 'Not enough disk space'],
        ['storage_settings_protected', 'Settings cannot be cleaned up'],
        ['storage_system_skills_protected', 'System skills cannot be deleted'],
        ['unexpected', 'Cleanup failed'],
    ])(
        'user receives a cleanup refusal and retains the existing totals: %j',
        async (error, notice) => {
            mockTauriCommand('storage_cleanup_selected', () => Promise.reject(error));
            const view = await openStorage();
            await openCleanup(view);
            await confirm();
            expect(dialog().textContent).toContain(notice);
            expect(view.get('[data-testid=settings-storage-total]').text()).toContain('124 MB');
            expect(action(view, 'cleanup').element.disabled).toBe(true);
            await action(view, 'refresh').trigger('click');
            await flushPromises();
            expect(action(view, 'cleanup').element.disabled).toBe(false);
        }
    );

    it('user starts another data operation and cannot confirm cleanup until it finishes', async () => {
        const view = await openStorage();
        await openCleanup(view);
        await view.setProps({ disabled: true });
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await confirm();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        await view.setProps({ disabled: false });
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it('user confirms deletion once and cannot resubmit or close it while running', async () => {
        const cleanup = deferred<StorageCleanupResult>();
        mockTauriCommand('storage_cleanup_selected', () => cleanup.promise);
        await openCleanup(await openStorage());
        await confirm();
        expect(control('storage-cleanup-cancel').disabled).toBe(true);
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await confirm();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toHaveLength(1);
        cleanup.resolve(result());
        await flushPromises();
    });
});

describe('given cleanup reports partial results or requires restart', () => {
    it('user dismisses partial cleanup and refreshes when the scan fails then sees only the new scan error', async () => {
        mockTauriCommand('storage_cleanup_selected', () =>
            result({
                failedFiles: 1,
                failures: [{ path: 'previous.tmp', code: 'storage_io_failed' }],
            })
        );
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        control('data-operation-action').click();
        await flushPromises();
        mockTauriCommand('storage_scan', () => Promise.reject('storage_invalid_path'));
        await action(view, 'refresh').trigger('click');
        await flushPromises();
        expect(dialog().querySelector('h2')?.textContent).toBe('Storage');
        expect(dialog().textContent).toContain('Storage path is unavailable');
        expect(dialog().textContent).not.toContain('previous.tmp');
        expect(dialog().querySelector('[data-testid=settings-storage-failures]')).toBeNull();
    });
    it('user sees the cleanup result without failed-file details before choosing to restart', async () => {
        mockTauriCommand('storage_cleanup_selected', () =>
            result({
                restartRequired: true,
                failedFiles: 1,
                failures: [{ path: 'managed/locked-font.woff2', code: 'storage_io_failed' }],
            })
        );
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        expect(getTauriInvokeCalls('plugin:process|restart')).toEqual([]);
        expect(dialog().textContent).toContain('3 files deleted, 2 MB released');
        expect(dialog().textContent).not.toContain('managed/locked-font.woff2');
        expect(dialog().querySelector('details')).toBeNull();
        expect(control('data-operation-action').textContent?.trim()).toBe('Restart');
        expect(action(view, 'cleanup').element.disabled).toBe(true);
    });
    it('user completes partial cleanup and sees pending space without a failed-file disclosure', async () => {
        mockTauriCommand('storage_cleanup_selected', () =>
            result({
                pendingBytes: MIB,
                failedFiles: 7,
                failures: Array.from({ length: 7 }, (_, index) => ({
                    path: index === 0 ? '<script>unsafe-file-name</script>' : `failed-${index}.tmp`,
                    code: 'storage_io_failed',
                })),
            })
        );
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        expect(dialog().textContent).toContain('Estimated space still to release: 1 MB');
        expect(dialog().textContent).not.toContain('files not deleted');
        expect(dialog().querySelector('details')).toBeNull();
        expect(dialog().textContent).not.toContain('unsafe-file-name');
        expect(dialog().textContent).not.toContain('failed-6.tmp');
        expect(action(view, 'cleanup').element.disabled).toBe(false);
    });

    it('user sees no observed release when files remain physically allocated', async () => {
        mockTauriCommand('storage_cleanup_selected', () =>
            result({ releasedBytes: 0, pendingBytes: 2 * MIB })
        );
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        expect(dialog().textContent).toContain('3 files deleted, 0 B released');
        expect(dialog().textContent).toContain('Estimated space still to release: 2 MB');
    });

    it('user sees committed cleanup and can select more files when the final overview is incomplete', async () => {
        mockTauriCommand('storage_cleanup_selected', () =>
            result({ summary: usage({ warnings: ['storage_scan_incomplete'] }) })
        );
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        expect(dialog().textContent).toContain('3 files deleted');
        expect(dialog().textContent).toContain('Scan incomplete');
        expect(action(view, 'cleanup').element.disabled).toBe(false);
        control('data-operation-action').click();
        await flushPromises();
        await openCleanup(view);
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it('user deletes installed assets and the app restarts before using removed resources', async () => {
        mockTauriCommand('storage_cleanup_selected', () => result({ restartRequired: true }));
        const view = await openStorage();
        await openCleanup(view);
        control('storage-asset-fonts').click();
        control('storage-asset-drivers').click();
        await flushPromises();
        expect(control('storage-cleanup-confirm').textContent).toContain('Delete and restart');
        await confirm();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: [...unusedCategories, 'assets'],
                unusedScopes,
                parts: { assets: ['fonts', 'drivers'] },
            },
        });
        expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(1);
        expect(view.emitted('cleaned')).toBeUndefined();
        expect(action(view, 'refresh').element.disabled).toBe(true);
    });

    it('user cannot restart automatically and can retry restart while further changes stay disabled', async () => {
        mockTauriCommand('storage_cleanup_selected', () => result({ restartRequired: true }));
        mockTauriCommand('plugin:process|restart', () => Promise.reject('restart unavailable'));
        const view = await openStorage();
        await openCleanup(view);
        await confirm();
        expect(dialog().textContent).toContain('Automatic restart failed. Try again');
        expect(action(view, 'cleanup').element.disabled).toBe(true);
        const restart = control('data-operation-action');
        expect(restart).toBeDefined();
        mockTauriCommand('plugin:process|restart', undefined);
        restart.click();
        await flushPromises();
        expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(2);
    });
});

describe('given the user leaves settings during an asynchronous operation', () => {
    it('user leaves with a selection open and no detached deletion starts', async () => {
        const view = await openStorage();
        await openCleanup(view);
        view.unmount();
        wrapper = undefined;
        await flushPromises();
        expect(document.querySelector('[role=dialog]')).toBeNull();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user leaves during a scan and a late failure does not notify another page', async () => {
        const scan = deferred<StorageSummary>();
        mockTauriCommand('storage_scan', () => scan.promise);
        const view = await openStorage();
        view.unmount();
        wrapper = undefined;
        scan.reject('storage_io_failed');
        await flushPromises();
        expect(document.querySelector('[data-sonner-toast]')).toBeNull();
    });

    it.each([false, true])(
        'user leaves after confirming and committed cleanup only restarts when required: %s',
        async (restartRequired) => {
            const cleanup = deferred<StorageCleanupResult>();
            mockTauriCommand('storage_cleanup_selected', () => cleanup.promise);
            const view = await openStorage();
            await openCleanup(view);
            await confirm();
            view.unmount();
            wrapper = undefined;
            cleanup.resolve(result({ restartRequired }));
            await flushPromises();
            expect(getTauriInvokeCalls('storage_scan')).toHaveLength(1);
            expect(getTauriInvokeCalls('plugin:process|restart')).toHaveLength(
                restartRequired ? 1 : 0
            );
            expect(document.querySelector('[data-sonner-toast]')).toBeNull();
        }
    );

    it('user reopens storage before an old scan finishes and only the new totals appear', async () => {
        const oldScan = deferred<StorageSummary>();
        mockTauriCommand('storage_scan', () => oldScan.promise);
        (await openStorage()).unmount();
        wrapper = undefined;
        mockTauriCommand('storage_scan', () => usage({ totalBytes: 50 * MIB }));
        const view = await openStorage();
        oldScan.resolve(usage({ totalBytes: 999 * MIB }));
        await flushPromises();
        expect(view.get('[data-testid=settings-storage-total]').text()).toContain('50 MB');
        expect(view.text()).not.toContain('999 MB');
    });
});
