import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import type {
    StorageCategory,
    StorageCategoryPart,
    StorageItemsQuery,
    StorageSummary,
} from '@/contracts/storage';
import { setLocale } from '@/i18n';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';

import { installStorageWindow } from '../utils/storageWindow';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

const categories: StorageCategory[] = [
    'attachments',
    'clipboard',
    'thumbnails',
    'temporary',
    'recordings',
    'logs',
    'database',
    'assets',
    'browser',
];
const summary: StorageSummary = {
    categories: categories.map((id) => ({
        id,
        bytes: 2048,
        reclaimableBytes: ['attachments', 'clipboard', 'thumbnails', 'temporary'].includes(id)
            ? 1024
            : 0,
        fileCount: 2,
        unusedFileCount: ['attachments', 'clipboard', 'thumbnails', 'temporary'].includes(id)
            ? 1
            : 0,
        ...(id === 'database'
            ? {
                  parts: [
                      { id: 'settings' as const, bytes: 512, reclaimableBytes: 0, fileCount: 0 },
                      {
                          id: 'sessions' as const,
                          bytes: 1792,
                          reclaimableBytes: 0,
                          fileCount: 0,
                      },
                      { id: 'turns' as const, bytes: 512, reclaimableBytes: 0, fileCount: 0 },
                      { id: 'usage' as const, bytes: 256, reclaimableBytes: 0, fileCount: 0 },
                  ],
              }
            : {}),
        ...(id === 'browser'
            ? {
                  parts: [
                      {
                          id: 'browser_cache' as const,
                          bytes: 1024,
                          reclaimableBytes: 0,
                          fileCount: 1,
                      },
                      {
                          id: 'browser_site_data' as const,
                          bytes: 1024,
                          reclaimableBytes: 0,
                          fileCount: 1,
                      },
                  ],
              }
            : {}),
    })),
    totalBytes: 18432,
    reclaimableBytes: 4096,
    databaseFreeBytes: 1024,
    warnings: [],
    busy: false,
};

let wrapper: VueWrapper | undefined;

beforeEach(() => {
    installStorageWindow();
    vi.useFakeTimers();
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    mockTauriCommand('storage_scan', summary);
    mockTauriCommand('storage_list_items', { items: [], total: 0, totalBytes: 0 });
    mockTauriCommand('storage_cleanup_selected', {
        removedFiles: 2,
        releasedBytes: 2048,
        pendingBytes: 0,
        failedFiles: 0,
        failures: [],
        summary,
    });
});

afterEach(async () => {
    wrapper?.unmount();
    toast.dismiss();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

async function openSelection() {
    wrapper = mount(StorageSection, { attachTo: document.body });
    await flushPromises();
    const button = wrapper.get('[data-testid="settings-storage-cleanup"]');
    expect(button.text()).toBe('Clean up space');
    await button.trigger('click');
    await flushPromises();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog!;
}

function choose(dialog: HTMLElement, key: string) {
    const checkbox = dialog.querySelector<HTMLButtonElement>(
        `[data-testid="storage-choice-${key}"]`
    );
    expect(checkbox, key).not.toBeNull();
    checkbox!.click();
}

describe('given managed content can be removed and settings are protected', () => {
    it.each([false, true])(
        'user narrows unused files and restores all time %s then keeps referenced files unchecked and submits the chosen scope',
        async (restoreAll) => {
            mockTauriCommand('storage_scan', {
                ...summary,
                databaseFreeBytes: 0,
                categories: [
                    {
                        id: 'attachments',
                        bytes: 4096,
                        reclaimableBytes: 2048,
                        fileCount: 4,
                        unusedFileCount: 2,
                        parts: [
                            {
                                id: 'images',
                                bytes: 4096,
                                reclaimableBytes: 2048,
                                fileCount: 4,
                                unusedFileCount: 2,
                            },
                        ],
                    },
                ],
            });
            const cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;
            const items = [
                {
                    id: 'old-unused',
                    name: 'Old unused',
                    bytes: 1024,
                    modifiedAt: cutoff - 1,
                    fileCount: 1,
                    unused: true,
                },
                {
                    id: 'old-used',
                    name: 'Old referenced',
                    bytes: 1024,
                    modifiedAt: cutoff - 1,
                    fileCount: 1,
                    unused: false,
                },
                {
                    id: 'new-unused',
                    name: 'New unused',
                    bytes: 1024,
                    modifiedAt: cutoff + 1,
                    fileCount: 1,
                    unused: true,
                },
                {
                    id: 'new-used',
                    name: 'New referenced',
                    bytes: 1024,
                    modifiedAt: cutoff + 1,
                    fileCount: 1,
                    unused: false,
                },
            ];
            mockTauriCommand('storage_list_items', (payload: unknown) => {
                const { query } = payload as { query: StorageItemsQuery };
                const filtered = query.period ? items.slice(0, 2) : items;
                return {
                    items: filtered,
                    total: filtered.length,
                    totalBytes: filtered.length * 1024,
                    unusedTotal: filtered.length / 2,
                    unusedBytes: filtered.length * 512,
                    groups: [
                        { start: 0, end: cutoff, total: 2, bytes: 2048 },
                        { start: cutoff, end: null, total: 2, bytes: 2048 },
                    ],
                };
            });
            const dialog = await openSelection();
            const control = (id: string) =>
                dialog.querySelector<HTMLButtonElement>(`[data-testid="storage-${id}"]`)!;
            control('attachments-images-expand').click();
            await flushPromises();
            control('range-images-trigger').click();
            await flushPromises();
            document
                .querySelector<HTMLButtonElement>('[data-testid="storage-range-images-30"]')!
                .click();
            await flushPromises();
            expect(control('item-old-unused').getAttribute('aria-checked')).toBe('true');
            expect(control('item-old-used').getAttribute('aria-checked')).toBe('false');
            expect(control('choice-unused').getAttribute('aria-checked')).toBe('mixed');
            expect(dialog.textContent).toMatch(/Expected to free\s+1 KB/);
            if (restoreAll) {
                control('range-images-trigger').click();
                await flushPromises();
                document
                    .querySelector<HTMLButtonElement>('[data-testid="storage-range-images-all"]')!
                    .click();
                await flushPromises();
                expect(control('item-new-unused').getAttribute('aria-checked')).toBe('true');
                expect(control('item-old-used').getAttribute('aria-checked')).toBe('false');
                expect(control('item-new-used').getAttribute('aria-checked')).toBe('false');
                expect(control('choice-unused').getAttribute('aria-checked')).toBe('true');
                expect(dialog.textContent).toMatch(/Expected to free\s+2 KB/);
            }
            control('cleanup-confirm').click();
            await flushPromises();
            expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
                selection: {
                    unused: true,
                    categories: ['attachments'],
                    parts: { attachments: ['images'] },
                    unusedScopes: { attachments: ['images'] },
                    ...(restoreAll ? {} : { itemPeriods: { images: [{ start: 0, end: cutoff }] } }),
                },
            });
        }
    );

    it('user excludes an unused file while searching then sees a partial shortcut and submits only the remaining subset', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: 3072,
                    reclaimableBytes: 2048,
                    fileCount: 3,
                    unusedFileCount: 2,
                    parts: [
                        {
                            id: 'images',
                            bytes: 3072,
                            reclaimableBytes: 2048,
                            fileCount: 3,
                            unusedFileCount: 2,
                        },
                    ],
                },
            ],
        });
        const items = [
            {
                id: 'first',
                name: 'First image',
                bytes: 1024,
                modifiedAt: 1000,
                fileCount: 1,
                unused: true,
            },
            {
                id: 'second',
                name: 'Second image',
                bytes: 1024,
                modifiedAt: 1000,
                fileCount: 1,
                unused: true,
            },
            {
                id: 'used',
                name: 'Used image',
                bytes: 1024,
                modifiedAt: 1000,
                fileCount: 1,
                unused: false,
            },
        ];
        mockTauriCommand('storage_list_items', {
            items,
            total: 3,
            totalBytes: 3072,
            unusedTotal: 2,
            unusedBytes: 2048,
        });
        const dialog = await openSelection();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images-expand"]')!
            .click();
        await flushPromises();
        mockTauriCommand('storage_list_items', {
            items: [items[0]],
            total: 1,
            totalBytes: 1024,
            unusedTotal: 1,
            unusedBytes: 1024,
        });
        const input = dialog.querySelector<HTMLInputElement>(
            '[data-testid="storage-items-search"]'
        )!;
        input.value = 'First';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(250);
        await flushPromises();
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-item-first"]')!.click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-choice-unused"]')!
                .getAttribute('aria-checked')
        ).toBe('mixed');
        expect(dialog.textContent).toMatch(/Expected to free\s+1 KB/);
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: ['attachments'],
                parts: { attachments: ['images'] },
                unusedScopes: { attachments: ['images'] },
                excludedItems: { images: ['first'] },
            },
        });
    });

    it('user clears one fully unused zero-byte row then sees the shortcut become partial without selecting referenced content', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: 1024,
                    reclaimableBytes: 0,
                    fileCount: 3,
                    unusedFileCount: 2,
                    parts: [
                        {
                            id: 'images',
                            bytes: 0,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                        {
                            id: 'documents',
                            bytes: 0,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                        {
                            id: 'originals',
                            bytes: 1024,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        const control = (id: string) =>
            dialog.querySelector<HTMLButtonElement>(`[data-testid="storage-${id}"]`)!;
        control('row-attachments-expand').click();
        await flushPromises();
        expect(control('choice-unused').getAttribute('aria-checked')).toBe('true');
        expect(control('attachments-images').getAttribute('aria-checked')).toBe('true');
        expect(control('attachments-documents').getAttribute('aria-checked')).toBe('true');
        expect(control('attachments-originals').getAttribute('aria-checked')).toBe('false');
        control('attachments-images').click();
        await flushPromises();
        expect(control('choice-unused').getAttribute('aria-checked')).toBe('mixed');
        expect(control('cleanup-confirm').disabled).toBe(false);
        control('cleanup-confirm').click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: ['attachments'],
                parts: { attachments: ['documents'] },
                unusedScopes: { attachments: ['documents'] },
            },
        });
    });

    it('user selects unused files then sees linked partial rows and only unused files checked', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: 3072,
                    reclaimableBytes: 1024,
                    fileCount: 3,
                    unusedFileCount: 1,
                    parts: [
                        {
                            id: 'images',
                            bytes: 2048,
                            reclaimableBytes: 1024,
                            fileCount: 2,
                            unusedFileCount: 1,
                        },
                        {
                            id: 'documents',
                            bytes: 1024,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        mockTauriCommand('storage_list_items', {
            total: 2,
            totalBytes: 2048,
            unusedTotal: 1,
            unusedBytes: 1024,
            items: [
                {
                    id: 'unused',
                    name: 'Unused image',
                    bytes: 1024,
                    modifiedAt: 1000,
                    fileCount: 1,
                    unused: true,
                },
                {
                    id: 'used',
                    name: 'Conversation image',
                    bytes: 1024,
                    modifiedAt: 1000,
                    fileCount: 1,
                    unused: false,
                },
            ],
        });
        const dialog = await openSelection();
        const control = (id: string) =>
            dialog.querySelector<HTMLButtonElement>(`[data-testid="storage-${id}"]`)!;
        expect(getTauriInvokeCalls('storage_list_items')).toEqual([]);
        control('row-attachments-expand').click();
        await flushPromises();
        expect(control('attachments-images').getAttribute('aria-checked')).toBe('mixed');
        expect(control('attachments-documents').getAttribute('aria-checked')).toBe('false');
        expect(control('item-unused').getAttribute('aria-checked')).toBe('true');
        expect(control('item-used').getAttribute('aria-checked')).toBe('false');
        control('item-unused').click();
        await flushPromises();
        expect(control('attachments-images').getAttribute('aria-checked')).toBe('false');
        expect(control('choice-unused').getAttribute('aria-checked')).toBe('false');
        expect(control('cleanup-confirm').disabled).toBe(true);
        control('choice-unused').click();
        await flushPromises();
        control('cleanup-confirm').click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: ['attachments'],
                parts: { attachments: ['images'] },
                unusedScopes: { attachments: ['images'] },
            },
        });
    });

    it('user opens cleanup with every user-facing content type then sees five purpose groups and merged rows with expandable subtypes', async () => {
        const catalog: Partial<Record<StorageCategory, StorageCategoryPart[]>> = {
            attachments: ['images', 'documents', 'originals'],
            clipboard: ['referenced', 'unreferenced'],
            temporary: ['screenshots', 'temporary_files'],
            recordings: ['cua_recordings', 'agent_desktop_recordings', 'other_recordings'],
            logs: ['activity', 'crashes'],
            database: ['sessions', 'turns', 'model_usage', 'search_usage'],
            browser: ['browser_cache', 'browser_site_data', 'browser_history'],
            assets: [
                'fonts',
                'cua_driver',
                'agent_desktop_driver',
                'legacy_drivers',
                'retired_drivers',
                'tool_binaries',
                'skills',
                'other_resources',
            ],
        };
        mockTauriCommand('storage_scan', {
            ...summary,
            categories: summary.categories.map((category) => ({
                ...category,
                parts: catalog[category.id]?.map((id) => ({
                    id,
                    bytes: 1024,
                    reclaimableBytes: 0,
                    fileCount: 1,
                })),
            })),
        });
        const dialog = await openSelection();
        const groups = [
            ['Conversation content', ['Conversations', 'Attachments', 'Attachment originals']],
            [
                'Browser data',
                ['Web cache', 'Sign-in and site data', 'Browsing history', 'Browser screenshots'],
            ],
            [
                'Activity records',
                ['Call details', 'Usage statistics', 'Task records', 'Diagnostic logs'],
            ],
            ['Temporary data', ['Clipboard copies', 'Thumbnails', 'File processing leftovers']],
            [
                'App resources',
                [
                    'Fonts',
                    'Desktop drivers',
                    'Legacy drivers',
                    'Built-in tools',
                    'App skills',
                    'Other resources',
                ],
            ],
        ] as const;
        const sections = [...dialog.querySelectorAll('section[aria-labelledby]')];
        expect(sections.map((section) => section.querySelector('h3')?.textContent?.trim())).toEqual(
            groups.map(([heading]) => heading)
        );
        for (const [index, [, labels]] of groups.entries()) {
            expect(
                [...sections[index]!.querySelectorAll('[role="checkbox"]')].map((checkbox) =>
                    checkbox.getAttribute('aria-label')
                )
            ).toEqual(labels);
        }
        expect(getTauriInvokeCalls('storage_list_items')).toEqual([]);
        const ids = [...dialog.querySelectorAll('[role="checkbox"]')].map(
            (checkbox) => (checkbox as HTMLElement).dataset.testid
        );
        expect(new Set(ids).size).toBe(ids.length);
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-row-attachments-expand"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-attachments-images"]')
                ?.getAttribute('aria-label')
        ).toBe('Image attachments');
        expect(
            dialog
                .querySelector('[data-testid="storage-attachments-documents"]')
                ?.getAttribute('aria-label')
        ).toBe('File attachments');
        expect(
            dialog
                .querySelector('[data-testid="storage-temporary-screenshots"]')
                ?.getAttribute('aria-label')
        ).toBe('Browser screenshots');
        choose(dialog, 'unused');
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-database-turns"]')!.click();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-row-attachments"]')
                ?.getAttribute('aria-checked')
        ).toBe('mixed');
        expect(
            dialog
                .querySelector('[data-testid="storage-database-sessions"]')
                ?.getAttribute('aria-checked')
        ).toBe('false');
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        const payload = getLastTauriInvokeCall('storage_cleanup_selected')?.payload as {
            selection: { unused: boolean; categories: string[]; parts: Record<string, string[]> };
        };
        expect(new Set(payload.selection.categories)).toEqual(new Set(['attachments', 'database']));
        expect(payload.selection).toMatchObject({
            unused: false,
            parts: { attachments: ['images'], database: ['turns'] },
        });
    });

    it('user selects independently allocated browser screenshots and cleans up only that part', async () => {
        const screenshotBytes = 1024;
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: screenshotBytes,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'temporary',
                    bytes: screenshotBytes,
                    logicalBytes: screenshotBytes,
                    sharedBytes: 0,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 0,
                    parts: [
                        {
                            id: 'screenshots',
                            bytes: screenshotBytes,
                            logicalBytes: screenshotBytes,
                            sharedBytes: 0,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        const row = dialog.querySelector<HTMLButtonElement>(
            '[data-testid="storage-temporary-screenshots"]'
        );
        expect(row?.getAttribute('aria-label')).toBe('Browser screenshots');
        expect(row?.getAttribute('aria-checked')).toBe('false');

        row!.click();
        await flushPromises();
        expect(dialog.textContent).toMatch(/Expected to free\s+1 KB/);

        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['temporary'],
                parts: { temporary: ['screenshots'] },
            },
        });
    });

    it('user does not see shared browser screenshots and keeps the release estimate conservative', async () => {
        const screenshotBytes = 140 * 1024;
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: screenshotBytes,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: screenshotBytes,
                    logicalBytes: screenshotBytes,
                    sharedBytes: screenshotBytes,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 0,
                    parts: [
                        {
                            id: 'images',
                            bytes: screenshotBytes,
                            logicalBytes: screenshotBytes,
                            sharedBytes: screenshotBytes,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
                {
                    id: 'temporary',
                    bytes: 0,
                    logicalBytes: screenshotBytes,
                    sharedBytes: screenshotBytes,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 0,
                    parts: [
                        {
                            id: 'screenshots',
                            bytes: 0,
                            logicalBytes: screenshotBytes,
                            sharedBytes: screenshotBytes,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        expect(dialog.textContent).not.toContain('Browser screenshots');
        expect(dialog.textContent).not.toContain('No space freed');
        expect(dialog.textContent).not.toContain('No extra space');
        expect(dialog.querySelector('[data-testid*="screenshot"]')).toBeNull();

        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        expect(dialog.textContent).toMatch(/Selected files\s+140 KB/);
        expect(dialog.textContent).not.toMatch(/Expected to free\s+140 KB/);

        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        choose(dialog, 'all');
        await flushPromises();
        expect(dialog.textContent).toMatch(/Selected files\s+140 KB/);
        expect(dialog.textContent).not.toMatch(/Expected to free\s+140 KB/);
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        const payload = getLastTauriInvokeCall('storage_cleanup_selected')?.payload as {
            selection: { categories: string[]; parts?: Record<string, string[]> };
        };
        expect(payload.selection.categories).toEqual(['attachments']);
        expect(payload.selection.parts).toEqual({ attachments: ['images'] });
        expect(JSON.stringify(payload.selection)).not.toContain('screenshots');
    });

    it('user selects every visible shared file and still sees an unknown release estimate', async () => {
        const sharedBytes = 140 * 1024;
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: sharedBytes,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: sharedBytes,
                    logicalBytes: sharedBytes,
                    sharedBytes,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 0,
                    parts: [
                        {
                            id: 'images',
                            bytes: sharedBytes,
                            logicalBytes: sharedBytes,
                            sharedBytes,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        choose(dialog, 'all');
        await flushPromises();
        expect(dialog.textContent).toMatch(/Selected files\s+140 KB/);
        expect(dialog.textContent).not.toMatch(/Expected to free\s+140 KB/);

        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['attachments'],
                parts: { attachments: ['images'] },
            },
        });
    });

    it('user unchecks one unused alias then sees expected release only while the full unused scope is selected', async () => {
        const sharedBytes = 140 * 1024;
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: sharedBytes,
            reclaimableBytes: sharedBytes,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: 0,
                    logicalBytes: sharedBytes,
                    sharedBytes,
                    unusedBytes: sharedBytes,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 1,
                    parts: [
                        {
                            id: 'images',
                            bytes: 0,
                            logicalBytes: sharedBytes,
                            sharedBytes,
                            unusedBytes: sharedBytes,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                    ],
                },
                {
                    id: 'clipboard',
                    bytes: sharedBytes,
                    logicalBytes: sharedBytes,
                    sharedBytes,
                    unusedBytes: sharedBytes,
                    reclaimableBytes: sharedBytes,
                    fileCount: 1,
                    unusedFileCount: 1,
                    parts: [
                        {
                            id: 'unreferenced',
                            bytes: sharedBytes,
                            logicalBytes: sharedBytes,
                            sharedBytes,
                            unusedBytes: sharedBytes,
                            reclaimableBytes: sharedBytes,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        expect(dialog.textContent).toMatch(/Expected to free\s+140 KB/);

        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        expect(dialog.textContent).toMatch(/Selected files\s+140 KB/);
        expect(dialog.textContent).not.toMatch(/Expected to free\s+140 KB/);

        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        expect(dialog.textContent).toMatch(/Expected to free\s+140 KB/);
    });

    it('user sees clipboard copies once and selecting the row removes used and unused copies together', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            categories: summary.categories.map((category) =>
                category.id === 'clipboard'
                    ? {
                          ...category,
                          parts: [
                              {
                                  id: 'referenced' as const,
                                  bytes: 1536,
                                  reclaimableBytes: 0,
                                  fileCount: 1,
                              },
                              {
                                  id: 'unreferenced' as const,
                                  bytes: 512,
                                  reclaimableBytes: 512,
                                  fileCount: 1,
                                  unusedFileCount: 1,
                              },
                          ],
                      }
                    : category
            ),
        });
        const dialog = await openSelection();
        const row = () =>
            dialog.querySelector<HTMLButtonElement>('[data-testid="storage-choice-clipboard"]')!;
        expect(dialog.querySelector('[data-testid="storage-clipboard-referenced"]')).toBeNull();
        expect(dialog.querySelector('[data-testid="storage-clipboard-unreferenced"]')).toBeNull();
        expect(row().getAttribute('aria-label')).toBe('Clipboard copies');
        expect(row().getAttribute('aria-checked')).toBe('mixed');
        expect(dialog.textContent).not.toContain('Historical links may stop working');
        choose(dialog, 'all');
        await flushPromises();
        choose(dialog, 'all');
        await flushPromises();
        row().click();
        await flushPromises();
        expect(row().getAttribute('aria-checked')).toBe('true');
        expect(dialog.textContent).toContain('Historical links may stop working');
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['clipboard'],
                parts: { clipboard: ['referenced', 'unreferenced'] },
            },
        });
    });

    it.each([
        [
            'current_drivers',
            ['cua_driver', 'agent_desktop_driver'],
            'After deletion, reinstall drivers to use desktop controls',
        ],
        [
            'legacy_drivers',
            ['legacy_drivers', 'retired_drivers'],
            'After deletion, reinstall old drivers to use them',
        ],
    ] as const)(
        'user selects %s then sees its consequence through expansion and partial selection until all children are deselected',
        async (group, driverParts, consequence) => {
            mockTauriCommand('storage_scan', {
                ...summary,
                databaseFreeBytes: 0,
                categories: [
                    {
                        id: 'assets',
                        bytes: 2048,
                        reclaimableBytes: 0,
                        fileCount: 2,
                        parts: driverParts.map((id) => ({
                            id,
                            bytes: 1024,
                            reclaimableBytes: 0,
                            fileCount: 1,
                        })),
                    },
                ],
            });
            const dialog = await openSelection();
            const control = (id: string) =>
                dialog.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
            const groupControl = control(`storage-row-${group}`);
            const expand = control(`storage-row-${group}-expand`);
            const description = () =>
                document
                    .getElementById(groupControl.getAttribute('aria-describedby') ?? '')
                    ?.textContent?.trim();
            expand.click();
            await flushPromises();
            expect(description()).toBeUndefined();
            groupControl.click();
            await flushPromises();
            expect(expand.getAttribute('aria-expanded')).toBe('true');
            expect(description()).toBe(consequence);
            control(`storage-row-part-${driverParts[0]}`).click();
            await flushPromises();
            expect(groupControl.getAttribute('aria-checked')).toBe('mixed');
            expect(description()).toBe(consequence);
            expand.click();
            await flushPromises();
            expect(description()).toBe(consequence);
            expand.click();
            await flushPromises();
            control(`storage-row-part-${driverParts[1]}`).click();
            await flushPromises();
            expect(description()).toBeUndefined();
            expect(control('storage-cleanup-confirm').disabled).toBe(true);
            expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        }
    );

    it('user given unselected conversations when entering details then can inspect them without choosing deletion', async () => {
        mockTauriCommand('storage_list_items', { items: [], total: 0, totalBytes: 0 });
        const dialog = await openSelection();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-database-sessions-expand"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-database-sessions"]')
                ?.getAttribute('aria-checked')
        ).toBe('false');
        expect(dialog.querySelector('[data-testid="storage-database-sessions"]')).not.toBeNull();
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user given conversation scopes when selecting one then other scopes stay unselected', async () => {
        const dialog = await openSelection();
        choose(dialog, 'unused');
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-database-sessions"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-database-turns"]')
                ?.getAttribute('aria-checked')
        ).toBe('false');
    });

    it('user selects a cleanup category then sees its consequence until deselecting it', async () => {
        const dialog = await openSelection();
        expect(wrapper!.find('[data-testid="settings-storage-recordings"]').exists()).toBe(false);
        expect(wrapper!.find('[data-testid="settings-storage-compact"]').exists()).toBe(false);
        choose(dialog, 'unused');
        await flushPromises();
        const descriptions = [
            ['storage-choice-clipboard', 'Historical links may stop working'],
            ['storage-choice-thumbnails', 'Image previews in search results'],
            ['storage-browser-browser_site_data', 'Signs you out of websites'],
        ] as const;
        for (const [id, description] of descriptions) {
            const checkbox = dialog.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
            expect(checkbox).not.toBeNull();
            expect(checkbox!.getAttribute('aria-describedby')).toBeNull();
            checkbox!.click();
            await flushPromises();
            const descriptionId = checkbox!.getAttribute('aria-describedby');
            expect(descriptionId).toBeTruthy();
            const explanation = document.getElementById(descriptionId!);
            expect(explanation?.textContent?.trim()).toBe(description);
            expect(dialog.contains(explanation!)).toBe(true);
            checkbox!.click();
            await flushPromises();
            expect(checkbox!.getAttribute('aria-describedby')).toBeNull();
            expect(document.getElementById(descriptionId!)).toBeNull();
        }
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-choice-attachments"]')!
            .click();
        await flushPromises();
        const attachmentsDescription = dialog
            .querySelector('[data-testid="storage-choice-attachments"]')
            ?.getAttribute('aria-describedby');
        expect(document.getElementById(attachmentsDescription!)?.textContent?.trim()).toBe(
            'After deletion, chat images and files become unavailable'
        );
        expect(dialog.querySelector('[data-testid="storage-items-consequence-images"]')).toBeNull();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-choice-attachments"]')!
            .click();
        await flushPromises();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-choice-recordings"]')!
            .click();
        await flushPromises();
        const recordingsDescription = dialog
            .querySelector('[data-testid="storage-choice-recordings"]')
            ?.getAttribute('aria-describedby');
        expect(document.getElementById(recordingsDescription!)?.textContent?.trim()).toBe(
            'After deletion, tasks cannot be replayed'
        );
        expect(
            dialog.querySelector('[data-testid="storage-items-consequence-cua_recordings"]')
        ).toBeNull();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-choice-recordings"]')!
            .click();
        await flushPromises();
        for (const id of ['storage-choice-unused', 'storage-choice-thumbnails']) {
            expect(
                dialog.querySelector(`[data-testid="${id}"]`)?.getAttribute('aria-describedby')
            ).toBeNull();
        }
        expect(dialog.textContent).not.toContain('All files in the selected categories');
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user selects referenced attachments and browser data and confirms their explicit deletion', async () => {
        const dialog = await openSelection();
        choose(dialog, 'unused');
        choose(dialog, 'attachments');
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-browser-browser_site_data"]')!
            .click();
        await flushPromises();
        expect(dialog.textContent).toContain(
            'After deletion, chat images and files become unavailable'
        );
        expect(dialog.textContent).toContain('Signs you out of websites');
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['attachments', 'browser'],
                parts: { browser: ['browser_site_data'] },
            },
        });
    });

    it('user selects conversation data and confirms without selecting settings or restarting', async () => {
        mockTauriCommand('storage_list_items', {
            items: [
                {
                    id: 'conversation-item',
                    name: 'Conversation',
                    bytes: 512,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
            ],
            total: 1,
            totalBytes: 512,
            groups: [],
        });
        const dialog = await openSelection();
        for (const part of ['sessions', 'turns', 'usage'])
            dialog
                .querySelector<HTMLButtonElement>(`[data-testid="storage-database-${part}"]`)!
                .click();
        await flushPromises();
        for (const text of [
            'After deletion, attachments exclusive to these chats are also removed',
            'After deletion, messages and usage totals remain',
        ]) {
            expect(dialog.textContent).toContain(text);
        }
        for (const part of ['sessions', 'turns', 'usage']) {
            expect(
                dialog
                    .querySelector(`[data-testid="storage-database-${part}"]`)
                    ?.getAttribute('aria-checked')
            ).toBe('true');
        }
        expect(dialog.querySelector('[data-testid="storage-database-settings"]')).toBeNull();
        expect(dialog.textContent).not.toContain('Resets settings and restarts');
        const confirm = dialog.querySelector<HTMLButtonElement>(
            '[data-testid="storage-cleanup-confirm"]'
        )!;
        expect(confirm.textContent).toContain('Delete selected');
        expect(confirm.disabled).toBe(false);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        confirm.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: ['attachments', 'clipboard', 'thumbnails', 'temporary', 'database'],
                unusedScopes: { attachments: [], clipboard: [], thumbnails: [], temporary: [] },
                parts: { database: ['sessions', 'turns', 'usage'] },
            },
        });
        expect(getTauriInvokeCalls('plugin:process|restart')).toEqual([]);
    });

    it('user given settings and system skills when selecting all then sees only removable content in choices and estimates', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'database',
                    bytes: 8192,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    parts: [
                        { id: 'settings', bytes: 7168, reclaimableBytes: 0, fileCount: 3 },
                        ...['preferences', 'models', 'tool_settings'].map((id) => ({
                            id,
                            parent: 'settings',
                            bytes: 2048,
                            reclaimableBytes: 0,
                            fileCount: 1,
                        })),
                        { id: 'sessions', bytes: 1024, reclaimableBytes: 0, fileCount: 1 },
                    ],
                },
                {
                    id: 'browser',
                    bytes: 3072,
                    reclaimableBytes: 0,
                    fileCount: 2,
                    parts: [
                        {
                            id: 'browser_preferences',
                            bytes: 2048,
                            reclaimableBytes: 0,
                            fileCount: 1,
                        },
                        { id: 'browser_cache', bytes: 1024, reclaimableBytes: 0, fileCount: 1 },
                    ],
                },
                {
                    id: 'assets',
                    bytes: 3072,
                    reclaimableBytes: 0,
                    fileCount: 2,
                    parts: [
                        { id: 'system_skills', bytes: 2048, reclaimableBytes: 0, fileCount: 1 },
                        { id: 'skills', bytes: 1024, reclaimableBytes: 0, fileCount: 1 },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        choose(dialog, 'all');
        await flushPromises();
        expect(dialog.textContent).toMatch(/Expected to free\s+3 KB/);
        expect(dialog.querySelector('[data-testid="storage-asset-system_skills"]')).toBeNull();
        for (const part of ['settings', 'preferences', 'models', 'tool_settings']) {
            expect(dialog.querySelector(`[data-testid="storage-database-${part}"]`)).toBeNull();
        }
        expect(
            dialog.querySelector('[data-testid="storage-browser-browser_preferences"]')
        ).toBeNull();
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        const payload = getLastTauriInvokeCall('storage_cleanup_selected')?.payload;
        expect(payload).toEqual({
            selection: {
                unused: false,
                categories: expect.arrayContaining(['database', 'browser', 'assets']),
                parts: { database: ['sessions'], browser: ['browser_cache'], assets: ['skills'] },
            },
        });
        expect(payload).toHaveProperty('selection.categories.length', 3);
    });

    it('user given only settings and system skills when opening cleanup then cannot select or delete them', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'database',
                    bytes: 512,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    parts: [{ id: 'settings', bytes: 512, reclaimableBytes: 0, fileCount: 1 }],
                },
                {
                    id: 'assets',
                    bytes: 512,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    parts: [{ id: 'system_skills', bytes: 512, reclaimableBytes: 0, fileCount: 1 }],
                },
                {
                    id: 'browser',
                    bytes: 512,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    parts: [
                        {
                            id: 'browser_preferences',
                            bytes: 512,
                            reclaimableBytes: 0,
                            fileCount: 1,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        expect(dialog.querySelector('[data-testid="storage-choice-database"]')).toBeNull();
        expect(dialog.querySelector('[data-testid="storage-choice-browser"]')).toBeNull();
        choose(dialog, 'all');
        await flushPromises();
        expect(
            dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!
                .disabled
        ).toBe(true);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user cancels a selection and keeps every file', async () => {
        const dialog = await openSelection();
        choose(dialog, 'recordings');
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-cancel"]')!.click();
        await flushPromises();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user given two images when selecting one file then submits only its identifier and keeps the parent partially selected', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            categories: summary.categories.map((category) =>
                category.id === 'attachments'
                    ? {
                          ...category,
                          parts: [{ id: 'images', bytes: 2048, reclaimableBytes: 0, fileCount: 2 }],
                      }
                    : category
            ),
        });
        mockTauriCommand('storage_list_items', {
            total: 2,
            totalBytes: 2048,
            groups: [{ start: 0, end: 2000, total: 2, bytes: 2048 }],
            items: [
                {
                    id: 'image-one',
                    name: 'Project image.png',
                    bytes: 1024,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
                {
                    id: 'image-two',
                    name: 'Keep this image.png',
                    bytes: 1024,
                    modifiedAt: 1000,
                    fileCount: 1,
                },
            ],
        });
        const dialog = await openSelection();
        choose(dialog, 'unused');
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images-expand"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-attachments-images"]')
                ?.getAttribute('aria-describedby')
        ).toBeNull();
        document
            .querySelector<HTMLButtonElement>('[data-testid="storage-item-image-one"]')!
            .click();
        await flushPromises();
        expect(
            dialog
                .querySelector('[data-testid="storage-attachments-images"]')
                ?.getAttribute('aria-checked')
        ).toBe('mixed');
        expect(
            dialog
                .querySelector('[data-testid="storage-items-consequence-images"]')
                ?.textContent?.trim()
        ).toBe('After deletion, chat images and files become unavailable');
        dialog.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!.click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['attachments'],
                parts: { attachments: ['images'] },
                items: { images: ['image-one'] },
            },
        });
    });

    it('user selects reference-only files when cleaning then sees the neutral cleanup action instead of a danger action', async () => {
        const sharedBytes = 140 * 1024;
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: 0,
            reclaimableBytes: 0,
            databaseFreeBytes: 0,
            categories: [
                {
                    id: 'attachments',
                    bytes: 0,
                    logicalBytes: sharedBytes,
                    sharedBytes,
                    reclaimableBytes: 0,
                    fileCount: 1,
                    unusedFileCount: 0,
                    parts: [
                        {
                            id: 'images',
                            bytes: 0,
                            logicalBytes: sharedBytes,
                            sharedBytes,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        dialog
            .querySelector<HTMLButtonElement>('[data-testid="storage-attachments-images"]')!
            .click();
        await flushPromises();
        expect(dialog.textContent).toMatch(/Expected to free\s+0 B/);
        const confirm = dialog.querySelector<HTMLButtonElement>(
            '[data-testid="storage-cleanup-confirm"]'
        )!;
        expect(confirm.textContent).toContain('Clean up');
        expect(confirm.classList.contains('bg-control')).toBe(true);
        expect(confirm.classList.contains('bg-control-danger')).toBe(false);
    });
});

describe('given storage is busy while cache categories have parts', () => {
    it('user switches cache rows while busy then submits only the selected unused parts', async () => {
        mockTauriCommand('storage_scan', {
            ...summary,
            busy: true,
            databaseFreeBytes: 0,
            totalBytes: 7168,
            reclaimableBytes: 3072,
            categories: [
                {
                    id: 'clipboard',
                    bytes: 3072,
                    reclaimableBytes: 1024,
                    fileCount: 2,
                    unusedFileCount: 1,
                    parts: [
                        {
                            id: 'referenced',
                            bytes: 2048,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                        {
                            id: 'unreferenced',
                            bytes: 1024,
                            reclaimableBytes: 1024,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                    ],
                },
                {
                    id: 'thumbnails',
                    bytes: 1024,
                    reclaimableBytes: 1024,
                    fileCount: 1,
                    unusedFileCount: 1,
                },
                {
                    id: 'temporary',
                    bytes: 3072,
                    reclaimableBytes: 1024,
                    fileCount: 2,
                    unusedFileCount: 1,
                    parts: [
                        {
                            id: 'screenshots',
                            bytes: 1024,
                            reclaimableBytes: 0,
                            fileCount: 1,
                            unusedFileCount: 0,
                        },
                        {
                            id: 'temporary_files',
                            bytes: 2048,
                            reclaimableBytes: 1024,
                            fileCount: 1,
                            unusedFileCount: 1,
                        },
                    ],
                },
            ],
        });
        const dialog = await openSelection();
        const control = (id: string) =>
            dialog.querySelector<HTMLButtonElement>(`[data-testid="storage-${id}"]`)!;
        expect(dialog.textContent).toMatch(/Expected to free\s+3 KB/);
        expect(control('choice-unused').getAttribute('aria-checked')).toBe('true');
        expect(control('choice-clipboard').getAttribute('aria-checked')).toBe('true');
        expect(control('choice-thumbnails').getAttribute('aria-checked')).toBe('true');
        expect(control('temporary-temporary_files').getAttribute('aria-checked')).toBe('true');

        control('choice-clipboard').click();
        await flushPromises();
        expect(control('choice-clipboard').getAttribute('aria-checked')).toBe('false');
        control('choice-clipboard').click();
        await flushPromises();
        expect(control('choice-clipboard').getAttribute('aria-checked')).toBe('true');

        control('choice-thumbnails').click();
        await flushPromises();
        expect(control('choice-thumbnails').getAttribute('aria-checked')).toBe('false');
        control('choice-thumbnails').click();
        await flushPromises();
        expect(control('choice-thumbnails').getAttribute('aria-checked')).toBe('true');

        control('temporary-temporary_files').click();
        await flushPromises();
        expect(control('temporary-temporary_files').getAttribute('aria-checked')).toBe('false');
        control('temporary-temporary_files').click();
        await flushPromises();
        expect(control('temporary-temporary_files').getAttribute('aria-checked')).toBe('true');

        control('cleanup-confirm').click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: true,
                categories: ['clipboard', 'thumbnails', 'temporary'],
                unusedScopes: {
                    clipboard: ['unreferenced'],
                    thumbnails: [],
                    temporary: ['temporary_files'],
                },
            },
        });
    });
});
