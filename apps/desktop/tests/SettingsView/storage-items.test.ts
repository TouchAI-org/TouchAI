import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StorageItemsQuery } from '@/contracts/storage';
import { setLocale } from '@/i18n';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';

import { installStorageWindow } from '../utils/storageWindow';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

const now = new Date(2026, 10, 23, 12);
const cutoff = now.getTime() / 1000 - 30 * 86400;
const rows = Array.from({ length: 62 }, (_, index) => ({
    id: `log-${index}`,
    name: `Log ${index}`,
    bytes: 1024,
    fileCount: 1,
    modifiedAt: new Date(2026, index < 60 ? 9 : 10, 2).getTime() / 1000,
}));
const summary = {
    categories: [
        {
            id: 'logs',
            bytes: 63488,
            reclaimableBytes: 0,
            fileCount: 62,
            parts: [{ id: 'activity', bytes: 63488, reclaimableBytes: 0, fileCount: 62 }],
        },
    ],
    totalBytes: 63488,
    reclaimableBytes: 0,
    databaseFreeBytes: 0,
    warnings: [],
    busy: false,
};
let wrapper: VueWrapper | undefined;
function listing(payload: unknown, items = rows) {
    const { query } = payload as { query: StorageItemsQuery };
    const starts = [0, ...(query.periodBoundaries ?? [])];
    const groups = query.periodBoundaries
        ? starts.flatMap((start, index) => {
              const end = starts[index + 1] ?? null;
              const members = items.filter(
                  (item) => item.modifiedAt >= start && (end === null || item.modifiedAt < end)
              );
              return members.length
                  ? [{ start, end, total: members.length, bytes: members.length * 1024 }]
                  : [];
          })
        : [];
    const filtered = items.filter(
        (item) =>
            (!query.period ||
                (item.modifiedAt >= query.period.start &&
                    (query.period.end === null || item.modifiedAt < query.period.end))) &&
            (!query.search || item.name === query.search)
    );
    return {
        total: filtered.length,
        totalBytes: filtered.length * 1024,
        items: filtered.slice(query.offset ?? 0, (query.offset ?? 0) + 50),
        groups,
        trackedItems: items.filter((item) => query.trackedIds?.includes(item.id)),
    };
}
function control(id: string) {
    const element = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    expect(element, id).not.toBeNull();
    return element!;
}
async function click(id: string) {
    if (!document.querySelector(`[data-testid="${id}"]`) && id.startsWith('storage-log-')) {
        const expand =
            document.querySelector<HTMLButtonElement>(
                '[data-testid="storage-row-diagnostic_logs-expand"]'
            ) ??
            document.querySelector<HTMLButtonElement>(
                '[data-testid="storage-log-activity-expand"]'
            );
        expand?.click();
        await flushPromises();
    }
    control(id).click();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(32);
    await flushPromises();
}
async function search(value: string) {
    const input = document.querySelector<HTMLInputElement>('[data-testid="storage-items-search"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
}
async function openLogs(selected = true) {
    wrapper = mount(StorageSection, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-testid="settings-storage-cleanup"]').trigger('click');
    await flushPromises();
    if (selected) {
        await click('storage-log-activity');
        control('storage-range-activity-trigger').click();
        await flushPromises();
        control('storage-range-activity-30').click();
        await flushPromises();
    } else await click('storage-log-activity-expand');
    await vi.advanceTimersByTimeAsync(32);
    await flushPromises();
}
beforeEach(() => {
    installStorageWindow();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    setLocale('en-US');
    mockTauriCommand('storage_scan', summary);
    mockTauriCommand('storage_list_items', listing);
    mockTauriCommand('storage_cleanup_selected', {
        removedFiles: 59,
        releasedBytes: 60416,
        pendingBytes: 0,
        failedFiles: 0,
        failures: [],
        summary,
    });
});
afterEach(async () => {
    wrapper?.unmount();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given cleanup items span ranges and multiple pages', () => {
    it('user opens a category with no remaining files then sees its empty state without search or range controls', async () => {
        mockTauriCommand('storage_list_items', (payload) => listing(payload, []));
        await openLogs(false);
        await click('storage-log-activity');

        expect(document.querySelector('[data-testid="empty-state"]')?.textContent).toContain(
            'No items in this range'
        );
        expect(document.querySelector('[data-testid="storage-items-search"]')).toBeNull();
        expect(document.querySelector('[data-testid="storage-range-activity-trigger"]')).toBeNull();
    });

    it('user opens a multi-page list then sees show more at the end inside the scroll area', async () => {
        await openLogs(false);

        const viewport = document.querySelector<HTMLElement>(
            '[data-testid="storage-items-viewport"]'
        )!;
        const more = control('storage-items-more');

        expect(viewport.contains(more)).toBe(true);
        const fileControls = viewport.querySelectorAll('[role="checkbox"]');
        expect(fileControls.length).toBeGreaterThan(0);
        for (const fileControl of fileControls) {
            expect(
                fileControl.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        }
        expect([...viewport.querySelectorAll('button')].at(-1)).toBe(more);
    });

    it('user opens an unselected detail list and sees no deletion consequence', async () => {
        await openLogs(false);

        expect(
            document.querySelector('[data-testid="storage-items-consequence-activity"]')
        ).toBeNull();
    });

    it('user selects a log type then sees its one-line deletion consequence', async () => {
        await openLogs();

        expect(
            document
                .querySelector('[data-testid="storage-items-consequence-activity"]')
                ?.textContent?.trim()
        ).toBe('After deletion, these logs are unavailable for troubleshooting');
    });

    it('user searches selected files while results are pending then cannot confirm until the search finishes', async () => {
        await openLogs();
        let finish!: (value: ReturnType<typeof listing>) => void;
        mockTauriCommand(
            'storage_list_items',
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        );
        const input = document.querySelector<HTMLInputElement>(
            '[data-testid="storage-items-search"]'
        )!;
        input.value = 'Log 10';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await vi.advanceTimersByTimeAsync(250);
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        finish(listing({ query: { category: 'logs', part: 'activity', search: 'Log 10' } }));
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user searches a visible selected file then waits for results and retains its exclusion after searching again', async () => {
        await openLogs();
        const input = document.querySelector<HTMLInputElement>(
            '[data-testid="storage-items-search"]'
        )!;
        input.value = 'Log 0';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await flushPromises();

        expect(control('storage-item-log-0').disabled).toBe(true);
        control('storage-item-log-0').click();
        await flushPromises();
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');

        await vi.advanceTimersByTimeAsync(250);
        await flushPromises();
        expect(control('storage-item-log-0').disabled).toBe(false);
        await click('storage-item-log-0');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');

        await search('');
        await search('Log 0');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toMatchObject({
            selection: {
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
                excludedItems: { activity: ['log-0'] },
            },
        });
    });

    it('user opens selected details then sees files directly in the same dialog with a full range estimate', async () => {
        await openLogs();
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[data-testid^="storage-month-"]')).toBeNull();
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+60 KB/
        );
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user excludes a file from a second page then submits the entire range except that file', async () => {
        await openLogs();
        await click('storage-items-more');
        const viewport = document.querySelector<HTMLElement>(
            '[data-testid="storage-items-viewport"]'
        )!;
        viewport.scrollTop = 59 * 40;
        viewport.dispatchEvent(new Event('scroll'));
        await vi.advanceTimersByTimeAsync(32);
        await flushPromises();
        await click('storage-item-log-59');
        expect(control('storage-log-activity').getAttribute('aria-checked')).toBe('mixed');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+59 KB/
        );
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
                excludedItems: { activity: ['log-59'] },
            },
        });
    });

    it('user searches within all selected files and excludes a match then keeps the full selection estimate', async () => {
        await openLogs(false);
        await click('storage-log-activity');
        await search('Log 60');
        await click('storage-item-log-60');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+61 KB/
        );
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                excludedItems: { activity: ['log-60'] },
            },
        });
    });

    it('user searches without selecting the content type then only the checked matching file is deleted', async () => {
        await openLogs(false);
        await search('Log 60');
        await click('storage-item-log-60');
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                items: { activity: ['log-60'] },
            },
        });
    });

    it('user encounters a failed detail list then retries without selecting any deletion', async () => {
        mockTauriCommand('storage_list_items', () => {
            throw new Error('storage_scan_incomplete');
        });
        await openLogs(false);
        expect(
            document
                .querySelector('[data-testid="storage-items-retry"]')
                ?.closest('[role="status"]')?.textContent
        ).toContain('File list could not load');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        mockTauriCommand('storage_list_items', listing);
        await click('storage-items-retry');
        expect(control('storage-log-activity').getAttribute('aria-checked')).toBe('false');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');
    });

    it('user searches after the cached list expires then sees fresh results automatically while retaining the range and excluded files', async () => {
        const refreshItems = [rows[0]!, rows[1]!, rows[10]!, rows[60]!];
        mockTauriCommand('storage_scan', {
            ...summary,
            totalBytes: 4096,
            categories: [
                {
                    ...summary.categories[0],
                    bytes: 4096,
                    fileCount: 4,
                    parts: [{ id: 'activity', bytes: 4096, reclaimableBytes: 0, fileCount: 4 }],
                },
            ],
        });
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload, refreshItems),
            snapshot: 'original-list',
        }));
        await openLogs();
        await click('storage-item-log-0');
        let finishRenewal!: () => void;
        const renewal = new Promise<void>((resolve) => {
            finishRenewal = resolve;
        });
        mockTauriCommand('storage_list_items', async ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            await renewal;
            return { ...listing({ query }, refreshItems), snapshot: 'updated-list' };
        });
        await search('Log 10');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        expect(document.querySelector('[data-testid="storage-items-retry"]')).toBeNull();
        expect(document.querySelector('[role="alert"]')).toBeNull();
        finishRenewal();
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        expect(control('storage-item-log-10').getAttribute('aria-checked')).toBe('true');
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        await search('');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
                excludedItems: { activity: ['log-0'] },
            },
        });
    });

    it('user changes the range after the cached list expires then sees the new range and its size without a refresh action', async () => {
        const refreshItems = [rows[0]!, rows[1]!, rows[60]!];
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload, refreshItems),
            snapshot: 'original-list',
        }));
        await openLogs(false);
        await click('storage-log-activity');
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            return { ...listing({ query }, refreshItems), snapshot: 'updated-list' };
        });
        control('storage-range-activity-trigger').click();
        await flushPromises();
        control('storage-range-activity-30').click();
        await flushPromises();
        expect(document.querySelector('[data-testid="storage-items-retry"]')).toBeNull();
        expect(document.querySelector('[role="alert"]')).toBeNull();
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[data-testid="storage-item-log-60"]')).toBeNull();
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
            },
        });
    });

    it('user loads another page after the cached list expires then sees only the renewed listing when returning to earlier rows', async () => {
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload),
            snapshot: 'original-list',
        }));
        await openLogs(false);
        await click('storage-log-activity');
        await click('storage-item-log-0');
        const updatedRows = rows.map((item) => ({ ...item, name: `Updated ${item.name}` }));
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            return { ...listing({ query }, updatedRows), snapshot: 'updated-list' };
        });
        await click('storage-items-more');
        expect(document.querySelector('[data-testid="storage-items-retry"]')).toBeNull();
        const viewport = document.querySelector<HTMLElement>(
            '[data-testid="storage-items-viewport"]'
        )!;
        viewport.scrollTop = 0;
        viewport.dispatchEvent(new Event('scroll'));
        await vi.advanceTimersByTimeAsync(32);
        await flushPromises();
        expect(control('storage-item-log-0').getAttribute('aria-label')).toBe('Updated Log 0');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+61 KB/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user encounters a read failure during automatic renewal then sees an error without repeated scans or enabled deletion', async () => {
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload, [rows[0]!, rows[10]!]),
            snapshot: 'original-list',
        }));
        await openLogs(false);
        await click('storage-log-activity');
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            throw new Error(
                query.snapshot ? 'storage_snapshot_expired' : 'storage_scan_incomplete'
            );
        });
        await search('Log 10');
        expect(
            document
                .querySelector('[data-testid="storage-items-retry"]')
                ?.closest('[role="status"]')?.textContent
        ).toContain('File list could not load');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        const requests = getTauriInvokeCalls('storage_list_items');
        expect(requests).toHaveLength(3);
        await vi.advanceTimersByTimeAsync(1000);
        await flushPromises();
        expect(getTauriInvokeCalls('storage_list_items')).toHaveLength(requests.length);
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });

    it('user loads another page after the list shrinks then sees the remaining files without getting stuck on an empty page', async () => {
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload),
            snapshot: 'original-list',
        }));
        await openLogs(false);
        await click('storage-log-activity');
        const remainingRows = rows.slice(0, 4);
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            return { ...listing({ query }, remainingRows), snapshot: 'updated-list' };
        });
        await click('storage-items-more');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelectorAll('[data-testid^="storage-item-log-"]')).toHaveLength(4);
        expect(document.querySelector('[data-testid="storage-items-more"]')).toBeNull();
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+4 KB/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it('user searches after new files arrive then sees the renewed full selection size without clearing the search', async () => {
        const initialRows = [rows[0]!, rows[1]!, rows[10]!, rows[60]!];
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload, initialRows),
            snapshot: 'original-list',
        }));
        await openLogs();
        await click('storage-item-log-0');
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            return { ...listing({ query }, [...initialRows, rows[11]!]), snapshot: 'updated-list' };
        });
        await search('Log 10');
        expect(control('storage-item-log-10').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+3 KB/
        );
        expect(
            document.querySelector<HTMLInputElement>('[data-testid="storage-items-search"]')?.value
        ).toBe('Log 10');
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toMatchObject({
            selection: {
                excludedItems: { activity: ['log-0'] },
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
            },
        });
    });

    it('user renews after an excluded file disappears then keeps the remaining file selected with an accurate size', async () => {
        const initialRows = [rows[0]!, rows[10]!];
        mockTauriCommand('storage_list_items', (payload: unknown) => ({
            ...listing(payload, initialRows),
            snapshot: 'original-list',
        }));
        await openLogs();
        await click('storage-item-log-0');
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) => {
            if (query.snapshot === 'original-list') throw new Error('storage_snapshot_expired');
            return { ...listing({ query }, [rows[10]!]), snapshot: 'updated-list' };
        });
        await search('Log 10');
        await search('');
        expect(control('storage-item-log-10').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+1 KB/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: cutoff }] },
            },
        });
    });

    it('user collapses and reopens details then their range and excluded files remain selected', async () => {
        await openLogs();
        await click('storage-item-log-0');
        await search('Log 10');
        await click('storage-log-activity-expand');
        await click('storage-log-activity-expand');
        expect(
            document.querySelector<HTMLInputElement>('[data-testid="storage-items-search"]')?.value
        ).toBe('');
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('false');
        expect(control('storage-item-log-1').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+59 KB/
        );
    });

    it('user searches a recent file while an older range is active then sees no match and keeps the older selection', async () => {
        await openLogs();
        await search('Log 60');
        expect(document.querySelector('[data-testid="storage-item-log-60"]')).toBeNull();
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
            'No items in this range'
        );
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+60 KB/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        expect(
            document.querySelector<HTMLInputElement>('[data-testid="storage-items-search"]')?.value
        ).toBe('Log 60');
        expect(control('storage-range-activity-trigger').disabled).toBe(false);
        await search('');
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');
    });
});
