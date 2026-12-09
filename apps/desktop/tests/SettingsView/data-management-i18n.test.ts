import { createDataManagementWindowFixture } from '@tests/utils/dataManagementWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, disposePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'vue-sonner';

import StatusDialog from '@/components/StatusDialog.vue';
import { MetaKey } from '@/database/schema';
import { setLocale } from '@/i18n';
import BadgedLogo from '@/views/SettingsView/components/AiServices/components/BadgedLogo.vue';
import BackupScopeDialog from '@/views/SettingsView/components/DataManagement/components/BackupScopeDialog.vue';
import DataManagement from '@/views/SettingsView/components/DataManagement/index.vue';
import { searchSettings } from '@/views/SettingsView/settingsSearch';

import { getLastTauriInvokeCall, mockTauriCommand } from '../utils/tauri';

let pinia: ReturnType<typeof createPinia>;
let host: HTMLDivElement;
const wrappers: VueWrapper[] = [];
let fixture: Awaited<ReturnType<typeof createDataManagementWindowFixture>>;

function dialog() {
    const element = document.querySelector<HTMLElement>('[role=dialog]');
    expect(element).not.toBeNull();
    return element!;
}

beforeEach(async () => {
    vi.useFakeTimers();
    pinia = createPinia();
    setLocale('zh-CN');
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    host = document.createElement('div');
    document.body.appendChild(host);
    mockTauriCommand('storage_get_location', {
        currentPath: 'C:/fixture',
        pendingPath: null,
        notice: null,
        previousPath: null,
    });
    mockTauriCommand('storage_scan', () => ({
        categories: [],
        totalBytes: 0,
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
    fixture = await createDataManagementWindowFixture();
    fixture.install();
});

afterEach(async () => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
    disposePinia(pinia);
    await fixture.dispose();
    host.remove();
    toast.dismiss();
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setLocale('zh-CN');
});

describe('given local data settings and dialogs are displayed in English', () => {
    it('user opens data settings and sees localized storage without duplicate usage statistics', async () => {
        setLocale('en-US');
        const wrapper = mount(DataManagement, {
            attachTo: host,
            global: { plugins: [pinia] },
        });
        wrappers.push(wrapper);
        await flushPromises();

        expect(wrapper.text()).toContain('Data & storage');
        expect(wrapper.text()).not.toContain('Data statistics');
        expect(wrapper.text()).not.toContain('Conversation sessions');
        expect(searchSettings('Data statistics').map((result) => result.label)).not.toContain(
            'Data statistics'
        );
        expect(wrapper.text()).toContain('Storage');
        expect(wrapper.find('[data-settings-search-target="data-clear-sessions"]').exists()).toBe(
            false
        );
        expect(wrapper.text()).not.toContain('Data updates');
        expect(wrapper.find('[data-settings-search-target="model-database"]').exists()).toBe(false);
        expect(searchSettings('Model catalog')[0]?.section).toBe('ai-services');
        expect(wrapper.text()).toContain('Backup & restore');
        expect(wrapper.text()).toContain('Export backup');
        expect(wrapper.text()).toContain('Import backup');
        expect(wrapper.text()).toContain('Diagnostics and support');
        expect(wrapper.text()).toContain('Privacy and product analytics');
        expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual([
            'Storage',
            'Local data',
            'Backup & restore',
            'Privacy and product analytics',
            'Diagnostics and support',
        ]);
        for (const query of [
            'Delete all conversations',
            'Clear all messages',
            'Clear call details',
        ]) {
            expect(searchSettings(query)[0]?.targetId).toBe('storage-cleanup');
        }
        expect(wrapper.text()).toContain('Clean up space');
        expect(wrapper.text()).toContain('Export');
        expect(wrapper.text()).toContain('Import');
        for (const target of ['export-settings', 'import-settings']) {
            const button = wrapper.get(`[data-settings-search-target="${target}"] button`);
            expect(button.classes()).toContain('border');
            expect(button.classes()).toContain('border-border');
            expect(button.classes()).toContain('bg-surface-raised');
        }
        expect(wrapper.text()).not.toContain('数据与隐私');
    });

    it('user opens a built-in provider and its localized badge does not truncate longer labels', () => {
        setLocale('en-US');
        const wrapper = mount(BadgedLogo, {
            attachTo: host,
            props: { logo: 'missing-provider.svg', name: 'Built In Provider', showBadge: true },
        });
        wrappers.push(wrapper);
        const badge = wrapper.get('[data-testid="provider-built-in-badge"]');

        expect(badge.text()).toBe('Built-in');
        expect(badge.classes()).toContain('whitespace-nowrap');
        expect(badge.classes()).toContain('min-w-max');
        expect(badge.classes()).not.toContain('truncate');
        expect(badge.classes()).not.toContain('max-w-[4.5rem]');
    });

    it('user opens a full backup and can select either localized content group', async () => {
        setLocale('en-US');
        const wrapper = mount(BackupScopeDialog, {
            attachTo: host,
            props: { isLoading: false, action: 'import', available: 'full', open: true },
        });
        wrappers.push(wrapper);
        await flushPromises();
        const choices = dialog();

        expect(choices.textContent).toContain('Import backup');
        expect(
            choices
                .querySelector('[role=checkbox][aria-label="Settings"]')
                ?.getAttribute('aria-checked')
        ).toBe('true');
        expect(
            choices
                .querySelector('[role=checkbox][aria-label="Data"]')
                ?.getAttribute('aria-checked')
        ).toBe('true');
        expect(choices.textContent).toContain('Model services');
        expect(choices.textContent).toContain('overwrites matching settings and keys');
    });

    it('user reads a long backup path and the progress message can wrap without losing the progress value', async () => {
        const wrapper = mount(StatusDialog, {
            attachTo: host,
            props: {
                title: 'Database exported',
                message:
                    'E:\\very\\long\\backup\\path\\with\\many\\segments\\touchai-backup-2026-05-22.zip',
                progress: 42,
                status: 'success',
                dismissible: true,
            },
        });
        wrappers.push(wrapper);
        await flushPromises();
        const message = document.querySelector('[data-testid="progress-message"]')!;
        expect(message).not.toBeNull();

        expect(message.classList).toContain('break-words');
        expect(message.classList).toContain('whitespace-pre-line');
        expect(message.textContent).toBe(wrapper.props('message'));
        expect(dialog().querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
            '42'
        );
        expect(dialog().textContent).toContain('42%');
    });

    it('user imports settings and the persisted startup notice retains a source payload for the next language', async () => {
        setLocale('en-US');
        mockTauriCommand('plugin:dialog|open', () => 'fixture-backup.zip');
        mockTauriCommand('database_backup_scope', 'full');
        mockTauriCommand('database_import_backup', () => undefined);
        const wrapper = mount(DataManagement, {
            attachTo: host,
            global: { plugins: [pinia] },
        });
        wrappers.push(wrapper);
        await flushPromises();
        await wrapper
            .get('[data-settings-search-target="import-settings"] button')
            .trigger('click');
        await flushPromises();
        const fullImport = [...dialog().querySelectorAll<HTMLButtonElement>('button')].find(
            (button) => button.textContent?.trim() === 'Import'
        );
        expect(fullImport).toBeDefined();
        fullImport!.click();
        await flushPromises();

        const savedNotice = String(
            fixture.database
                .prepare('SELECT value FROM touchai_meta WHERE key = ?')
                .get(MetaKey.IMPORT_SUCCESS)?.value
        );
        expect(savedNotice).toBe(
            JSON.stringify({
                type: 'import-success',
                version: 1,
                importMode: 'full',
            })
        );
        expect(savedNotice).not.toContain('Data imported successfully');
        expect(getLastTauriInvokeCall('database_import_backup')?.payload).toEqual({
            request: { sourcePath: 'fixture-backup.zip', mode: 'full' },
            operationId: expect.any(String),
        });
    });
});
