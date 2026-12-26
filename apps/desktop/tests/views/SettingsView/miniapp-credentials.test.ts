import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import CredentialManager from '@/views/SettingsView/components/Miniapps/CredentialManager.vue';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));

it('user given an API origin when saving or removing a token then sees only its configured state and the input is cleared', async () => {
    const fixture = installationFixture();
    const origin = 'https://api.example.com';
    const app = {
        ...fixture,
        package: {
            ...fixture.package,
            manifest: { ...fixture.package.manifest, network: { origins: [origin] } },
        },
    };
    const initial = {
        appId: app.record.appId,
        revisionId: app.record.activeRevision,
        generation: 1,
        credentials: [{ origin, version: null }],
    };
    mockTauriCommand('miniapp_list_credentials', initial);
    const wrapper = mount(CredentialManager, { props: { app } });
    await flushPromises();
    expect(wrapper.text()).toContain(origin);
    expect(wrapper.text()).toContain('Not configured');
    await wrapper.get('input[type="password"]').setValue('fixture-token');
    mockTauriCommand('miniapp_save_credential', {
        ...initial,
        credentials: [{ origin, version: '05933f44-c886-47af-9e34-9b9da7b83d7e' }],
    });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('Configured');
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('');
    expect(wrapper.html()).not.toContain('fixture-token');
    mockTauriCommand('miniapp_save_credential', () => Promise.reject('GENERATION_CONFLICT'));
    await wrapper.get('[data-testid="miniapp-remove-credential"]').trigger('click');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-remove-credential"]').attributes('data-action-state')
    ).toBe('failed');
    expect(wrapper.text()).toContain('Configured');
    mockTauriCommand('miniapp_save_credential', initial);
    await wrapper.get('[data-testid="miniapp-remove-credential"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Not configured');
});
