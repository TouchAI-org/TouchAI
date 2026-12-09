import { installStorageWindow } from '@tests/utils/storageWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import type { StorageCategory, StorageSummary } from '@/contracts/storage';
import { type AppLocale, setLocale, t } from '@/i18n';
import { messages } from '@/i18n/messages';
import StorageSection from '@/views/SettingsView/components/DataManagement/components/StorageSection.vue';
import { searchSettings } from '@/views/SettingsView/settingsSearch';

import { mockTauriCommand } from '../utils/tauri';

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
    categories: categories.map((id) => ({ id, bytes: 1024, reclaimableBytes: 1024, fileCount: 1 })),
    totalBytes: 9 * 1024,
    reclaimableBytes: 4 * 1024,
    databaseFreeBytes: 1024,
    busy: false,
    warnings: [],
};

let wrapper: VueWrapper | undefined;
let host: HTMLDivElement;

beforeEach(() => {
    installStorageWindow();
    vi.useFakeTimers();
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    host = document.createElement('div');
    document.body.appendChild(host);
    mockTauriCommand('storage_scan', () => summary);
    mockTauriCommand('storage_cleanup_selected', () => ({
        removedFiles: 1,
        releasedBytes: 1024,
        pendingBytes: 512,
        failedFiles: 1,
        failures: [{ path: 'fixture/locked.tmp', code: 'storage_io_failed' }],
        summary,
    }));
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

describe('given storage settings are available in either supported interface language', () => {
    it.each([
        ['en-US', 'Storage', 'Clean up space', 'Refresh'],
        ['zh-CN', '存储空间', '清理空间', '刷新'],
    ] as const)(
        'user opens storage in %s and reads localized categories and actions',
        async (locale, title, safeCleanup, refresh) => {
            setLocale(locale);
            wrapper = mount(StorageSection, { attachTo: host });
            await flushPromises();

            expect(wrapper.text()).toContain(title);
            expect(wrapper.text()).toContain(safeCleanup);
            for (const [action, label] of Object.entries({ refresh })) {
                const control = wrapper.get(`[data-testid="settings-storage-${action}"]`);
                expect(control.text()).toBe('');
                expect(control.attributes('aria-label')).toContain(label);
                expect(control.attributes('title')).toBeUndefined();
                expect(control.attributes('aria-description')).toBeUndefined();
            }
            expect(wrapper.text()).not.toContain('settings.storage.');
            for (const category of categories) {
                expect(
                    wrapper.get(`[data-testid="settings-storage-category-${category}"]`).text()
                ).toContain(messages[locale][`settings.storage.category.${category}`]);
            }
        }
    );

    it('user switches language after cleanup and the retained result and pending space change language', async () => {
        setLocale('en-US');
        wrapper = mount(StorageSection, { attachTo: host });
        await flushPromises();
        await wrapper.get('[data-testid="settings-storage-cleanup"]').trigger('click');
        await flushPromises();
        const dialog = document.querySelector<HTMLElement>('[role=dialog]')!;
        const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
            (button) => button.textContent?.trim() === 'Clean up'
        );
        expect(confirm).toBeDefined();
        confirm!.click();
        await flushPromises();

        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            '1 files deleted, 1 KB released'
        );
        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            'Estimated space still to release: 512 B'
        );

        setLocale('zh-CN');
        await flushPromises();

        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            '已删除 1 个文件，释放 1 KB'
        );
        expect(document.querySelector('[role=dialog]')?.textContent).toContain(
            '预计还有 512 B 待释放'
        );
        expect(document.querySelector('[role=dialog]')?.textContent).not.toContain(
            'Estimated space still to release'
        );
        expect(document.querySelector('[data-testid="settings-storage-failures"]')).toBeNull();
    });

    it.each(['en-US', 'zh-CN'] as const)(
        'user reads a native storage refusal in %s without raw error codes',
        async (locale) => {
            setLocale(locale);
            mockTauriCommand('storage_scan', () =>
                Promise.reject({ code: 'storage_invalid_path' })
            );
            wrapper = mount(StorageSection, { attachTo: host });
            await flushPromises();

            expect(
                document.querySelector('[data-testid="progress-message"]')?.textContent?.trim()
            ).toBe(t('settings.storage.errors.invalidPath'));
            expect(document.querySelector('[role=dialog]')?.textContent).not.toContain(
                'storage_invalid_path'
            );

            setLocale(locale === 'en-US' ? 'zh-CN' : 'en-US');
            await flushPromises();
            expect(
                document.querySelector('[data-testid="progress-message"]')?.textContent?.trim()
            ).toBe(t('settings.storage.errors.invalidPath'));
        }
    );

    it.each(['en-US', 'zh-CN'] as const)(
        'user chooses a full backup in %s and gets a localized archive filter label',
        (locale) => {
            setLocale(locale);
            expect(t('database.backup.dialog.fullFilterName')).toBe(
                locale === 'en-US' ? 'Full TouchAI backup' : 'TouchAI 完整备份'
            );
        }
    );

    it('user reads storage notices in either language with the same interpolation information', () => {
        const keys = Object.keys(messages['zh-CN']).filter((key) =>
            key.startsWith('settings.storage.')
        );
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) {
            const messageKey = key as keyof (typeof messages)['zh-CN'];
            const chinese = messages['zh-CN'][messageKey];
            const english = messages['en-US'][messageKey];
            expect(chinese.trim(), key).not.toBe('');
            expect(english.trim(), key).not.toBe('');
            const chineseParameters = new Set(
                [...chinese.matchAll(/\{(\w+)\}/g)].map((match) => match[1])
            );
            const englishParameters = new Set(
                [...english.matchAll(/\{(\w+)\}/g)].map((match) => match[1])
            );
            expect([...chineseParameters].sort()).toEqual([...englishParameters].sort());
        }
    });
});

describe('given storage actions are registered for settings navigation', () => {
    it('user follows a registered storage search target and finds the corresponding visible row', async () => {
        setLocale('en-US');
        wrapper = mount(StorageSection, { attachTo: host });
        await flushPromises();

        for (const targetId of [
            'storage',
            'storage-cleanup',
            'storage-compaction',
            'storage-recordings',
            'storage-logs',
            ...categories.map((category) => `storage-category-${category}`),
        ]) {
            const target = wrapper.get(`[data-settings-search-target="${targetId}"]`);
            expect(target.isVisible(), targetId).toBe(true);
            expect(target.element.closest('details:not([open])'), targetId).toBeNull();
        }
    });

    it.each([
        ['zh-CN', 'disk space', 'storage'],
        ['en-US', '存储空间', 'storage'],
        ['zh-CN', 'VACUUM', 'storage-compaction'],
        ['en-US', '安全清理', 'storage-cleanup'],
        ['en-US', '录制', 'storage-recordings'],
        ['zh-CN', 'logs', 'storage-logs'],
    ] as const)(
        'user searches in %s for %s and can navigate to the storage action',
        (locale: AppLocale, query, targetId) => {
            setLocale(locale);
            expect(searchSettings(query)).toContainEqual(
                expect.objectContaining({ section: 'data-management', targetId })
            );
        }
    );
});
