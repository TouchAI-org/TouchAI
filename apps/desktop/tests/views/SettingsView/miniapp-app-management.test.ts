import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import MiniappsView from '@/views/SettingsView/components/Miniapps/index.vue';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));

it('user given application management when opening Settings then imports whole packages without a source workspace', async () => {
    mockTauriCommand('miniapp_inspect_packages', {
        packages: [],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_list_installed', {
        apps: [installationFixture()],
        diagnostics: [],
        truncated: false,
    });
    const wrapper = mount(MiniappsView);
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-import"]').text()).toBe('Import package');
    expect(wrapper.find('[data-testid="miniapp-create"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="miniapp-drafts"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="miniapp-edit-source"]').exists()).toBe(false);
    expect(wrapper.find('textarea').exists()).toBe(false);
});

it('user given an installed app when archiving and restoring then can recover it without enabling execution', async () => {
    const app = installationFixture();
    mockTauriCommand('miniapp_inspect_packages', {
        packages: [],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_list_installed', { apps: [app], diagnostics: [], truncated: false });
    const wrapper = mount(MiniappsView);
    await flushPromises();
    const archived = { ...app, record: { ...app.record, generation: 2, archived: true } };
    mockTauriCommand('miniapp_set_archived', archived);
    await wrapper.get('[data-testid="miniapp-archive"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="miniapp-installed-card"]').exists()).toBe(false);
    await wrapper.get('[data-testid="miniapp-show-archived"]').trigger('click');
    expect(wrapper.text()).toContain('Archived');
    expect(wrapper.find('[data-testid="miniapp-enable"]').exists()).toBe(false);
    mockTauriCommand('miniapp_set_archived', {
        ...app,
        record: { ...app.record, generation: 3, archived: false },
    });
    await wrapper.get('[data-testid="miniapp-unarchive"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-enable"]').text()).toBe('Enable');
    expect(wrapper.text()).toContain('Disabled');
});

it('user given an installed app when renaming copying and exporting then sees the saved name and independent copy', async () => {
    const app = installationFixture();
    mockTauriCommand('miniapp_inspect_packages', {
        packages: [],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_list_installed', { apps: [app], diagnostics: [], truncated: false });
    const wrapper = mount(MiniappsView);
    await flushPromises();
    await wrapper.get('[data-testid="miniapp-rename"]').trigger('click');
    await wrapper.get('[aria-label="Application name"]').setValue('My mortgage');
    const renamed = {
        ...app,
        record: { ...app.record, displayName: 'My mortgage', generation: 2 },
    };
    mockTauriCommand('miniapp_rename_app', renamed);
    await wrapper.get('[data-testid="miniapp-rename-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-installed-card"] h3').text()).toBe('My mortgage');
    const id = '05933f44-c886-47af-9e34-9b9da7b83d7e';
    mockTauriCommand('miniapp_install_package', {
        ...app,
        record: { ...app.record, appId: id },
        package: { ...app.package, packagePath: `${id}/revisions/${app.package.digest.slice(7)}` },
    });
    await wrapper.get('[data-testid="miniapp-copy"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-testid="miniapp-installed-card"]')).toHaveLength(2);
    mockTauriCommand('miniapp_export_package', 'application.miniapp');
    await wrapper.findAll('[data-testid="miniapp-export"]')[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Application package exported');
});
