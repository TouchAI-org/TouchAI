import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import MiniappPresetPicker from '@/components/MiniappPresetPicker.vue';
import { setLocale } from '@/i18n';

import { installationFixture } from '../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../utils/tauri';

installTestMiniapps();

enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));
const app = installationFixture();
const preset = {
    id: '05933f44-c886-47af-9e34-9b9da7b83d7e',
    name: 'Mortgage',
    entryId: 'planner',
    mode: 'standalone_tool',
    arguments: { principal: 100 },
    fixedBindings: { currency: 'CNY' },
};
const snapshot = {
    appId: app.record.appId,
    revisionId: app.record.activeRevision,
    record: { formatVersion: 1, generation: 1, presets: [preset] },
    unavailableIds: [],
};
const props = {
    app,
    entryId: 'planner',
    mode: 'standalone_tool' as const,
    argumentsText: '{"principal":200}',
    fixedText: '{"currency":"CNY"}',
};

it('user given saved presets when choosing one then fills the launch review without starting the app', async () => {
    mockTauriCommand('miniapp_list_presets', snapshot);
    const wrapper = mount(MiniappPresetPicker, { props });
    await wrapper.get('[data-testid="miniapp-presets-toggle"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="miniapp-preset-choice"]').trigger('click');
    expect(wrapper.emitted('update:argumentsText')).toEqual([['{"principal":100}']]);
    expect(wrapper.emitted('update:fixedText')).toEqual([['{"currency":"CNY"}']]);
    expect(wrapper.find('[data-testid="miniapp-preset-save"]').exists()).toBe(false);
});
it('user given Settings parameters when saving a named preset then sees the saved entry and retains errors on a later failed save', async () => {
    mockTauriCommand('miniapp_list_presets', {
        ...snapshot,
        record: { ...snapshot.record, generation: 0, presets: [] },
    });
    mockTauriCommand('miniapp_save_preset', {
        ...snapshot,
        record: { ...snapshot.record, presets: [{ ...preset, arguments: { principal: 200 } }] },
    });
    const wrapper = mount(MiniappPresetPicker, { props: { ...props, editable: true } });
    await wrapper.get('[data-testid="miniapp-presets-toggle"]').trigger('click');
    await flushPromises();
    await wrapper.get('[aria-label="Preset name"]').setValue('Mortgage');
    await wrapper.get('[data-testid="miniapp-preset-save"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-preset-choice"]').text()).toBe('Mortgage');
    mockTauriCommand('miniapp_save_preset', () => {
        throw new Error('GENERATION_CONFLICT');
    });
    await wrapper.get('[data-testid="miniapp-preset-save"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-preset-save"]').attributes('data-action-state')).toBe(
        'failed'
    );
    expect(wrapper.get('[data-testid="miniapp-preset-choice"]').text()).toBe('Mortgage');
});
