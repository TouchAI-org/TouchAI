import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StorageItemsQuery } from '@/contracts/storage';
import { setLocale } from '@/i18n';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';

import { installStorageWindow } from '../utils/storageWindow';
import { getLastTauriInvokeCall, getTauriInvokeCalls, mockTauriCommand } from '../utils/tauri';

let wrapper: VueWrapper | undefined;
const items = Array.from({ length: 10000 }, (_, index) => ({
    id: `large-${index}`,
    name: `Log ${index}`,
    bytes: 1024,
    modifiedAt: 1000,
    fileCount: 1,
}));

async function openList() {
    wrapper = mount(StorageSection, { attachTo: document.body });
    await flushPromises();
    await wrapper.get('[data-testid="settings-storage-cleanup"]').trigger('click');
    await flushPromises();
    document
        .querySelector<HTMLButtonElement>('[data-testid="storage-log-activity-expand"]')!
        .click();
    await flushPromises();
    document.querySelector<HTMLButtonElement>('[data-testid="storage-log-activity"]')!.click();
    await vi.waitFor(() =>
        expect(document.querySelector('[data-testid="storage-item-large-0"]')).not.toBeNull()
    );
}

function search(value: string) {
    const input = document.querySelector<HTMLInputElement>('[data-testid="storage-items-search"]')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

function listing(query: StorageItemsQuery) {
    const matches = items.filter((item) => !query.search || item.name === query.search);
    return {
        items: matches.slice(query.offset ?? 0, (query.offset ?? 0) + 50),
        total: matches.length,
        totalBytes: matches.length * 1024,
        snapshot: 'large-snapshot',
    };
}

beforeEach(() => {
    installStorageWindow();
    setLocale('en-US');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    mockTauriCommand('storage_scan', {
        categories: [
            {
                id: 'logs',
                bytes: 10240000,
                fileCount: 10000,
                reclaimableBytes: 0,
                parts: [{ id: 'activity', bytes: 10240000, fileCount: 10000, reclaimableBytes: 0 }],
            },
        ],
        totalBytes: 10240000,
        reclaimableBytes: 0,
        databaseFreeBytes: 0,
        warnings: [],
        busy: false,
    });
    mockTauriCommand('storage_list_items', {
        items: items.slice(0, 50),
        total: 10000,
        totalBytes: 10240000,
        snapshot: 'large-snapshot',
    });
    mockTauriCommand('storage_clear_items', undefined);
});
afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given thousands of storage items', () => {
    it('user given ten thousand files when expanding then sees a bounded number of rows and the complete selection count', async () => {
        wrapper = mount(StorageSection, { attachTo: document.body });
        await flushPromises();
        await wrapper.get('[data-testid="settings-storage-cleanup"]').trigger('click');
        await flushPromises();
        document
            .querySelector<HTMLButtonElement>('[data-testid="storage-log-activity-expand"]')!
            .click();
        await flushPromises();
        document.querySelector<HTMLButtonElement>('[data-testid="storage-log-activity"]')!.click();
        await flushPromises();
        await vi.waitFor(() =>
            expect(document.querySelector('[data-testid="storage-item-large-0"]')).not.toBeNull()
        );
        expect(
            document.querySelectorAll('[data-testid^="storage-item-large-"]').length
        ).toBeLessThanOrEqual(40);
        expect(
            document.querySelector('[data-testid="storage-items-activity"]')?.textContent
        ).toContain('10,000');
        expect(
            document
                .querySelector('[data-testid="storage-cleanup-confirm"]')
                ?.getAttribute('disabled')
        ).toBeNull();
    });
    it('user given an excluded file when searching an unloaded result then keeps the full selection and releases snapshots on close', async () => {
        mockTauriCommand('storage_list_items', ({ query }: { query: StorageItemsQuery }) =>
            listing(query)
        );
        await openList();
        document.querySelector<HTMLButtonElement>('[data-testid="storage-item-large-0"]')!.click();
        await flushPromises();
        search('Log 9999');
        await vi.waitFor(() =>
            expect(document.querySelector('[data-testid="storage-item-large-9999"]')).not.toBeNull()
        );
        expect(
            document.querySelector('[data-testid="storage-items-count"]')?.textContent
        ).toContain('9,999 selected');
        expect(getLastTauriInvokeCall('storage_list_items')?.payload).toMatchObject({
            query: { search: 'Log 9999', snapshot: 'large-snapshot' },
        });
        search('');
        await vi.waitFor(() =>
            expect(
                document
                    .querySelector('[data-testid="storage-item-large-0"]')
                    ?.getAttribute('aria-checked')
            ).toBe('false')
        );
        document
            .querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-cancel"]')!
            .click();
        await flushPromises();
        expect(getLastTauriInvokeCall('storage_clear_items')).toBeDefined();
        expect(getTauriInvokeCalls('storage_cleanup_selected')).toEqual([]);
    });
    it('user given a slow search when changing the query then keeps one active request and only displays the latest result', async () => {
        let resolveSlow: (() => void) | undefined;
        let active = 0;
        let maximum = 0;
        mockTauriCommand('storage_list_items', async ({ query }: { query: StorageItemsQuery }) => {
            active++;
            maximum = Math.max(maximum, active);
            if (query.search === 'Log 800')
                await new Promise<void>((resolve) => {
                    resolveSlow = resolve;
                });
            active--;
            return listing(query);
        });
        await openList();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        search('Log 800');
        await vi.advanceTimersByTimeAsync(250);
        await flushPromises();
        expect(resolveSlow).toBeDefined();
        search('Log 9999');
        await flushPromises();
        expect(
            document.querySelector<HTMLButtonElement>('[data-testid="storage-cleanup-confirm"]')!
                .disabled
        ).toBe(true);
        await vi.advanceTimersByTimeAsync(250);
        resolveSlow!();
        await flushPromises();
        expect(document.querySelector('[data-testid="storage-item-large-9999"]')).not.toBeNull();
        expect(document.querySelector('[data-testid="storage-item-large-800"]')).toBeNull();
        expect(maximum).toBe(1);
    });
});
