import { installTestMiniapps } from '@tests/utils/miniappHost';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { setLocale, t } from '@/i18n';
import InstanceManager from '@/views/SettingsView/components/Miniapps/InstanceManager.vue';

import { installationFixture, instanceFixture, revision } from '../../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, mockTauriCommand } from '../../utils/tauri';

installTestMiniapps();
enableAutoUnmount(afterEach);
beforeEach(() => setLocale('en-US'));
afterEach(() => setLocale('zh-CN'));

it('user given a stopped view with an opted out monitor when enabling then sees background activity and preserves the last reading after a network error', async () => {
    const app = installationFixture();
    app.record.enabled = true as typeof app.record.enabled;
    const record = {
        formatVersion: 1,
        generation: 0,
        enabled: false,
        lastSuccess: { data: { price: 43 }, fetchedAt: 1000, sourceDate: null },
        lastAttempt: 2000,
        lastError: 'NETWORK_TIMEOUT',
        failures: 1,
        alertActive: true,
    };
    const item = {
        ...instanceFixture(),
        running: false,
        monitor: { record, intervalSeconds: 60, running: false },
    };
    mockTauriCommand('miniapp_list_instances', {
        instances: [item],
        diagnostics: [],
        truncated: false,
    });
    const wrapper = mount(InstanceManager, { props: { app } });
    await flushPromises();
    expect(wrapper.text()).toContain(t('miniapp.monitor.failed'));
    expect(wrapper.text()).not.toContain('NETWORK_TIMEOUT');
    const toggle = wrapper.get('[data-testid="miniapp-monitor-toggle"]');
    expect(toggle.attributes('aria-checked')).toBe('false');
    mockTauriCommand('miniapp_set_monitor', {
        record: { ...record, generation: 1, enabled: true },
        running: true,
    });
    await toggle.trigger('click');
    await flushPromises();
    expect(toggle.attributes('aria-checked')).toBe('true');
    expect(wrapper.text()).toContain('Monitoring');
    mockTauriCommand('miniapp_set_monitor', () => {
        throw new Error('GENERATION_CONFLICT');
    });
    await toggle.trigger('click');
    await flushPromises();
    expect(toggle.attributes('aria-checked')).toBe('true');
    mockTauriCommand('miniapp_set_monitor', {
        record: { ...record, generation: 2, enabled: false },
        running: false,
    });
    await toggle.trigger('click');
    await flushPromises();
    expect(toggle.attributes('aria-checked')).toBe('false');
});

it('user given a running widget when choosing its declared size then keeps the instance manageable and unavailable sizes are absent', async () => {
    const fixture = instanceFixture();
    const item = {
        ...fixture,
        instance: { ...fixture.instance, mode: 'desktop_widget' },
        widgetSizes: ['square-small'],
    };
    mockTauriCommand('miniapp_list_instances', {
        instances: [item],
        diagnostics: [],
        truncated: false,
    });
    mockTauriCommand('miniapp_resize_widget', {
        ...item.preferences,
        generation: 1,
        placement: { x: 10, y: 20, width: 240, height: 240 },
    });
    const wrapper = mount(InstanceManager, { props: { app: installationFixture() } });
    await flushPromises();
    const small = wrapper.findAll('button').find((button) => button.text() === 'Small');
    expect(small).toBeDefined();
    expect(wrapper.findAll('button').some((button) => button.text() === 'Medium')).toBe(false);
    await small!.trigger('click');
    await flushPromises();
    expect(getLastTauriInvokeCall('miniapp_resize_widget')?.payload).toMatchObject({
        size: 'square-small',
        instanceId: item.instance.instanceId,
    });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

it('user given a saved instance beside a damaged record when pausing then the saved instance remains available to resume', async () => {
    const app = installationFixture();
    const instance = {
        formatVersion: 1,
        generation: 1,
        instanceId: '5592a01f-f31a-4f40-8b1b-54fd0c28aa27',
        appId: app.record.appId,
        revisionId: revision,
        entryId: 'planner',
        mode: 'standalone_tool',
        parameters: { principal: 100 },
        fixedBindings: {},
        conversationId: null,
        invocationId: null,
        schemaVersion: 1,
        restore: false,
    };
    const preferences = {
        formatVersion: 1,
        generation: 0,
        paused: false,
        pinned: false,
        restore: false,
        placement: null,
    };
    mockTauriCommand('miniapp_list_instances', {
        instances: [{ instance, preferences, running: true }],
        diagnostics: [
            { packagePath: `${app.record.appId}/instances/damaged`, code: 'INVALID_RECORD' },
        ],
        truncated: false,
    });
    const wrapper = mount(InstanceManager, { props: { app } });
    await flushPromises();
    expect(wrapper.text()).toContain('principal');
    expect(
        wrapper.get('[data-testid="miniapp-instance-pause"]').attributes('disabled')
    ).toBeUndefined();
    mockTauriCommand('miniapp_update_instance', { ...preferences, generation: 1, paused: true });
    await wrapper.get('[data-testid="miniapp-instance-pause"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="miniapp-instance-pause"]').text()).toBe('Resume');
    expect(getLastTauriInvokeCall('miniapp_update_instance')?.payload).toMatchObject({
        request: { paused: true, expectedGeneration: 0 },
    });
});

it('user given a stopped widget when opening then sees the running revision sizes and an unsuccessful resize remains recoverable', async () => {
    const fixture = instanceFixture();
    const app = installationFixture();
    app.record.enabled = true as typeof app.record.enabled;
    const item = {
        ...fixture,
        running: false,
        instance: { ...fixture.instance, mode: 'desktop_widget' },
        widgetSizes: [] as string[],
    };
    mockTauriCommand('miniapp_list_instances', {
        instances: [item],
        diagnostics: [],
        truncated: false,
    });
    const wrapper = mount(InstanceManager, { props: { app } });
    await flushPromises();
    expect(wrapper.findAll('button').some((button) => button.text() === 'Medium')).toBe(false);
    mockTauriCommand('miniapp_reopen_window', item.instance);
    mockTauriCommand('miniapp_list_instances', {
        instances: [{ ...item, running: true, widgetSizes: ['square-medium'] }],
        diagnostics: [],
        truncated: false,
    });
    const open = wrapper
        .findAll('button')
        .find((button) => button.text() === t('settings.miniapps.runtime.open'));
    expect(open).toBeDefined();
    await open!.trigger('click');
    await flushPromises();
    const medium = wrapper.findAll('button').find((button) => button.text() === 'Medium');
    expect(medium).toBeDefined();
    mockTauriCommand('miniapp_resize_widget', () => {
        throw new Error('INSTANCE_CLOSED');
    });
    await medium!.trigger('click');
    await flushPromises();
    expect(
        wrapper.get('[data-testid="miniapp-instance-pause"]').attributes('disabled')
    ).toBeUndefined();
    mockTauriCommand('miniapp_resize_widget', {
        ...item.preferences,
        generation: 1,
        placement: { x: 10, y: 20, width: 360, height: 360 },
    });
    await medium!.trigger('click');
    await flushPromises();
    expect(getLastTauriInvokeCall('miniapp_resize_widget')?.payload).toMatchObject({
        size: 'square-medium',
        instanceId: item.instance.instanceId,
    });
});
