import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { setLocale } from '@/i18n';
import ConfigurationManager from '@/views/SettingsView/components/Miniapps/ConfigurationManager.vue';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));

it('user given an app settings form when validation or a concurrent save fails then keeps edits and can explicitly reload the saved value', async () => {
    const fixture = installationFixture();
    const app = {
        ...fixture,
        package: {
            ...fixture.package,
            manifest: {
                ...fixture.package.manifest,
                contributes: {
                    ...fixture.package.manifest.contributes,
                    settings: {
                        schema: {
                            type: 'object',
                            properties: {
                                limit: { type: 'number', title: 'Limit', minimum: 1, maximum: 100 },
                            },
                            required: ['limit'],
                            additionalProperties: false,
                        },
                        defaults: { limit: 10 },
                    },
                },
            },
        },
    };
    const initial = {
        appId: app.record.appId,
        revisionId: app.record.activeRevision,
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation: 0,
        overrides: {},
        value: { limit: 10 },
    };
    mockTauriCommand('miniapp_read_configuration', initial);
    const wrapper = mount(ConfigurationManager, { props: { app } });
    await flushPromises();
    const input = () => wrapper.get('input[aria-label="Limit"]');
    expect((input().element as HTMLInputElement).value).toBe('10');
    await input().setValue('-1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-configuration-save"]').attributes('data-action-state')
    ).toBe('failed');
    expect((input().element as HTMLInputElement).value).toBe('-1');
    await input().setValue('25');
    mockTauriCommand('miniapp_save_configuration', () => Promise.reject('GENERATION_CONFLICT'));
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-configuration-save"]').attributes('data-action-state')
    ).toBe('failed');
    expect((input().element as HTMLInputElement).value).toBe('25');
    mockTauriCommand('miniapp_read_configuration', {
        ...initial,
        generation: 1,
        overrides: { limit: 50 },
        value: { limit: 50 },
    });
    await wrapper.get('[data-testid="miniapp-configuration-reload"]').trigger('click');
    await flushPromises();
    expect((input().element as HTMLInputElement).value).toBe('50');
    await wrapper.get('[data-testid="miniapp-configuration-default"]').trigger('click');
    mockTauriCommand('miniapp_save_configuration', { ...initial, generation: 2 });
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toBe('Saved');
    expect((input().element as HTMLInputElement).value).toBe('10');
    expect(wrapper.find('iframe').exists()).toBe(false);
});
