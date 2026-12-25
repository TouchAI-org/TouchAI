import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StorageItem, StorageItemsQuery } from '@/contracts/storage';
import { setLocale } from '@/i18n';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';

import { installStorageWindow } from '../utils/storageWindow';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

const now = new Date(2026, 10, 26, 12);
const rows = [5, 20, 60, 120].map((days, index) => ({
    id: `log-${index}`,
    name: `Log ${index}`,
    bytes: 1024,
    fileCount: 1,
    modifiedAt: now.getTime() / 1000 - days * 86400,
}));
const summary = {
    categories: [
        {
            id: 'logs',
            bytes: 8192,
            reclaimableBytes: 0,
            fileCount: 8,
            parts: ['activity', 'crashes'].map((id) => ({
                id,
                bytes: 4096,
                reclaimableBytes: 0,
                fileCount: 4,
            })),
        },
    ],
    totalBytes: 8192,
    reclaimableBytes: 0,
    databaseFreeBytes: 0,
    warnings: [],
    busy: false,
};
let wrapper: VueWrapper | undefined;

function listing(payload: unknown, catalog: StorageItem[] = rows) {
    const { query } = payload as { query: StorageItemsQuery };
    const searched = catalog.filter((item) => !query.search || item.name.includes(query.search));
    const starts = [0, ...(query.periodBoundaries ?? [])];
    const groups = query.periodBoundaries
        ? starts.flatMap((start, index) => {
              const end = starts[index + 1] ?? null;
              const members = searched.filter(
                  (item) => item.modifiedAt >= start && (end === null || item.modifiedAt < end)
              );
              return members.length
                  ? [
                        {
                            start,
                            end,
                            total: members.length,
                            bytes: members.reduce((sum, item) => sum + item.bytes, 0),
                        },
                    ]
                  : [];
          })
        : [];
    const items = searched.filter(
        (item) =>
            !query.period ||
            (item.modifiedAt >= query.period.start &&
                (query.period.end === null || item.modifiedAt < query.period.end))
    );
    return {
        items: items.slice(query.offset ?? 0, (query.offset ?? 0) + 50),
        total: items.length,
        totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
        groups,
    };
}
function control(id: string) {
    const element = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    expect(element, id).not.toBeNull();
    return element!;
}
async function click(id: string) {
    if (!document.querySelector(`[data-testid="${id}"]`) && id.startsWith('storage-log-')) {
        control('storage-row-diagnostic_logs-expand').click();
        await flushPromises();
    }
    control(id).click();
    await flushPromises();
}
async function openRange(part = 'activity') {
    control(`storage-range-${part}-trigger`).click();
    await flushPromises();
}
async function chooseRange(value: string, part = 'activity') {
    await openRange(part);
    control(`storage-range-${part}-${value}`).click();
    await flushPromises();
}
async function open() {
    wrapper = mount(StorageSection, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-testid="settings-storage-cleanup"]').trigger('click');
    await flushPromises();
}
async function date(value: string) {
    const day = document.querySelector<HTMLButtonElement>(
        `[data-testid="storage-range-activity-content"] [data-value="${value}"]:not([data-outside-view])`
    );
    expect(day, value).not.toBeNull();
    day!.focus();
    day!.click();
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
        removedFiles: 1,
        releasedBytes: 1024,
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

describe('given cleanup content has independent inline ranges', () => {
    it('user opens the range menu with only recent data then can choose all time or custom dates without empty older presets', async () => {
        mockTauriCommand('storage_list_items', (payload) => listing(payload, [rows[0]!]));
        await open();
        await click('storage-log-activity');
        await openRange();
        expect(
            [...document.querySelectorAll('[data-preset]')].map((option) =>
                option.textContent?.trim()
            )
        ).toEqual(['All time']);
        expect(document.querySelector('[data-reka-calendar-cell-trigger]')).not.toBeNull();
        expect(getTauriInvokeCalls('storage_list_items')).toHaveLength(1);
    });
    it('user opens the range menu with an older zero-byte file beyond the first page then sees only populated presets', async () => {
        const catalog = [
            ...Array.from({ length: 50 }, (_, index) => ({ ...rows[0]!, id: `recent-${index}` })),
            { ...rows[2]!, id: 'empty-old-file', bytes: 0 },
        ];
        mockTauriCommand('storage_list_items', (payload) => listing(payload, catalog));
        await open();
        await click('storage-log-activity');
        expect(document.querySelector('[data-testid="storage-item-empty-old-file"]')).toBeNull();
        await openRange();
        expect(
            [...document.querySelectorAll('[data-preset]')].map((option) =>
                option.textContent?.trim()
            )
        ).toEqual(['All time', '7+ days', '30+ days']);
        control('storage-range-activity-30').click();
        await flushPromises();
        expect(control('storage-item-empty-old-file').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+0 B/
        );
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });
    it('user searches without a match then the range menu still offers ranges containing other files', async () => {
        await open();
        await click('storage-log-activity');
        const search = document.querySelector<HTMLInputElement>(
            '[data-testid="storage-items-search"]'
        )!;
        search.value = 'No match';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(250);
        await flushPromises();
        await openRange();
        expect(
            [...document.querySelectorAll('[data-preset]')].map((option) =>
                option.textContent?.trim()
            )
        ).toEqual(['All time', '7+ days', '30+ days', '90+ days']);
    });
    it('user hides a chosen range by deselecting the row then sees the same range when selecting it again', async () => {
        await open();
        await click('storage-log-activity');
        await chooseRange('30');
        await click('storage-log-activity');
        expect(document.querySelector('[data-testid="storage-range-activity-trigger"]')).toBeNull();
        await click('storage-log-activity');
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        await click('storage-choice-all');
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        await click('storage-log-crashes-expand');
        expect(control('storage-range-crashes-trigger').textContent).toContain('All time');
    });
    it('user reselects a partially selected older range then keeps that range instead of expanding to all time', async () => {
        await open();
        await click('storage-log-activity');
        await chooseRange('30');
        await click('storage-item-log-2');
        await click('storage-log-activity');
        expect(control('storage-range-activity-trigger').textContent).toContain(
            'Older than 30 days'
        );
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: now.getTime() / 1000 - 30 * 86400 }] },
            },
        });
    });
    it('user selects and deselects a subtype then its range opens and closes while the group stays expanded', async () => {
        await open();
        expect(document.querySelector('[role="combobox"]')).toBeNull();
        await click('storage-log-activity');
        expect(control('storage-range-activity-trigger').textContent).toContain('All time');
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(document.querySelector('[data-testid="storage-items-search"]')).not.toBeNull();
        expect(control('storage-row-diagnostic_logs-expand').getAttribute('aria-expanded')).toBe(
            'true'
        );
        expect(document.querySelector('[data-testid="storage-range-crashes-trigger"]')).toBeNull();
        await click('storage-log-activity');
        expect(document.querySelector('[data-testid="storage-range-activity-trigger"]')).toBeNull();
        expect(document.querySelector('[data-testid="storage-items-search"]')).not.toBeNull();
        expect(control('storage-row-diagnostic_logs-expand').getAttribute('aria-expanded')).toBe(
            'true'
        );
        await click('storage-row-diagnostic_logs-expand');
        expect(document.querySelector('[data-testid="storage-items-search"]')).toBeNull();
        expect(control('storage-row-diagnostic_logs-expand').getAttribute('aria-expanded')).toBe(
            'false'
        );
    });

    it('user changes one range and excludes a file then the estimate and request retain the precise scope', async () => {
        await open();
        await click('storage-log-activity');
        await chooseRange('30');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        expect(document.querySelector('[data-testid="storage-item-log-0"]')).toBeNull();
        await click('storage-item-log-2');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+1 KB/
        );
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toEqual({
            selection: {
                unused: false,
                categories: ['logs'],
                parts: { logs: ['activity'] },
                itemPeriods: { activity: [{ start: 0, end: now.getTime() / 1000 - 30 * 86400 }] },
                excludedItems: { activity: ['log-2'] },
            },
        });
    });

    it('user selects distinct ranges on two rows then both ranges survive confirmation', async () => {
        await open();
        await click('storage-log-activity');
        await chooseRange('30');
        await click('storage-log-crashes');
        await chooseRange('90', 'crashes');
        expect(control('storage-row-diagnostic_logs-expand').getAttribute('aria-expanded')).toBe(
            'true'
        );
        expect(control('storage-log-activity').getAttribute('aria-checked')).toBe('true');
        expect(control('storage-log-crashes').getAttribute('aria-checked')).toBe('true');
        expect(document.querySelector('[data-testid="storage-items-activity"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="storage-items-crashes"]')).not.toBeNull();
        expect(
            document.querySelector('[data-testid="storage-part-filter-diagnostic_logs-trigger"]')
        ).toBeNull();
        const parent = document.querySelector('[data-testid="storage-row-diagnostic_logs-row"]')!;
        const child = document.querySelector('[data-testid="storage-log-activity-row"]')!;
        expect(parent.textContent).not.toContain('After deletion');
        expect(child.className).toContain('pl-11');
        expect(child.className).toContain('pr-4');
        await click('storage-cleanup-confirm');
        const payload = getLastTauriInvokeCall('storage_cleanup_selected')?.payload;
        expect(payload).toMatchObject({
            selection: {
                itemPeriods: {
                    activity: [{ start: 0, end: now.getTime() / 1000 - 30 * 86400 }],
                    crashes: [{ start: 0, end: now.getTime() / 1000 - 90 * 86400 }],
                },
            },
        });
    });

    it('user opens two selected lists and one fails then closing the other cannot enable cleanup', async () => {
        await open();
        await click('storage-log-activity');
        mockTauriCommand('storage_list_items', () => {
            throw new Error('storage_scan_incomplete');
        });
        await click('storage-log-crashes');
        await flushPromises();
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await click('storage-log-activity');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        mockTauriCommand('storage_list_items', listing);
        await click('storage-items-retry');
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it('user chooses a complete custom range then the cleanup request includes its final local day', async () => {
        await open();
        await click('storage-log-activity');
        const initialRequests = getTauriInvokeCalls('storage_list_items').length;
        await openRange();
        await click('storage-range-activity-previous-month');
        await click('storage-range-activity-previous-month');
        await date('2026-09-01');
        expect(getTauriInvokeCalls('storage_list_items')).toHaveLength(initialRequests);
        await date('2026-09-30');
        expect(document.querySelector('[data-testid="storage-range-activity-content"]')).toBeNull();
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        await click('storage-cleanup-confirm');
        expect(getLastTauriInvokeCall('storage_cleanup_selected')?.payload).toMatchObject({
            selection: {
                itemPeriods: {
                    activity: [
                        {
                            start: new Date(2026, 8, 1).getTime() / 1000,
                            end: new Date(2026, 9, 1).getTime() / 1000,
                        },
                    ],
                },
            },
        });
    });

    it('user encounters a failed range scan then cannot delete until retry succeeds', async () => {
        await open();
        await click('storage-log-activity');
        mockTauriCommand('storage_list_items', () => {
            throw new Error('storage_scan_incomplete');
        });
        await chooseRange('30');
        expect(
            document
                .querySelector('[data-testid="storage-range-activity-retry"]')
                ?.closest('[role="status"]')?.textContent
        ).toContain('File list could not load');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await click('storage-cleanup-confirm');
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
        mockTauriCommand('storage_list_items', listing);
        await click('storage-range-activity-retry');
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
    });

    it('user starts custom dates then chooses a quick preset without committing the unfinished range', async () => {
        await open();
        await click('storage-log-activity');
        await chooseRange('30');
        await openRange();
        await date('2026-11-01');
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+2 KB/
        );
        await click('storage-range-activity-all');
        expect(control('storage-cleanup-confirm').disabled).toBe(false);
        expect(control('storage-item-log-0').getAttribute('aria-checked')).toBe('true');
    });

    it('user changes a pending range back to all time then an old response cannot narrow or reselect it', async () => {
        let finish!: (value: ReturnType<typeof listing>) => void;
        await open();
        await click('storage-log-activity');
        mockTauriCommand('storage_list_items', (payload) =>
            (payload as { query: StorageItemsQuery }).query.period
                ? new Promise((resolve) => {
                      finish = resolve;
                  })
                : listing(payload)
        );
        await chooseRange('30');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        await chooseRange('all');
        finish(
            listing({ query: { period: { start: 0, end: now.getTime() / 1000 - 90 * 86400 } } })
        );
        await flushPromises();
        expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(
            /Expected to free\s+4 KB/
        );
        await click('storage-log-activity');
        expect(control('storage-cleanup-confirm').disabled).toBe(true);
        expect(document.querySelector('[data-testid="storage-range-activity-trigger"]')).toBeNull();
    });
});
