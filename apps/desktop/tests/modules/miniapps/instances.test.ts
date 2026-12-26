import { expect, it } from 'vitest';

import { miniappInstances } from '@/modules/miniapps/instances.io';

import { instanceFixture } from '../../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, mockTauriCommand } from '../../utils/tauri';
it('user given saved instances when changing preferences then preserves immutable identity and sends the observed generation', async () => {
    const fixture = instanceFixture();
    mockTauriCommand('miniapp_list_instances', {
        instances: [fixture],
        diagnostics: [],
        truncated: false,
    });
    const listed = await miniappInstances.list(fixture.instance.appId);
    mockTauriCommand('miniapp_update_instance', {
        ...fixture.preferences,
        generation: 1,
        paused: true,
    });
    const changed = await miniappInstances.update(listed.instances[0]!, { paused: true });
    expect(changed.instance).toEqual(fixture.instance);
    expect(changed.preferences.paused).toBe(true);
    expect(getLastTauriInvokeCall('miniapp_update_instance')?.payload).toMatchObject({
        request: {
            expectedGeneration: 0,
            appId: fixture.instance.appId,
            instanceId: fixture.instance.instanceId,
            paused: true,
        },
    });
});
it('user given an inconsistent native identity when listing or reopening then does not accept another application', async () => {
    const fixture = instanceFixture();
    mockTauriCommand('miniapp_list_instances', {
        instances: [fixture],
        diagnostics: [],
        truncated: false,
    });
    await expect(miniappInstances.list('ff7d56e2-10fa-4b21-8df7-e61a05a18230')).rejects.toThrow(
        'INVALID_SNAPSHOT'
    );
    mockTauriCommand('miniapp_reopen_window', {
        ...fixture.instance,
        parameters: { changed: true },
    });
    await expect(miniappInstances.open(fixture, {})).rejects.toThrow('INVALID_SNAPSHOT');
});

it('user given a running widget when selecting a declared size then retains the instance and rejects an unavailable preset', async () => {
    const original = instanceFixture();
    const current = {
        ...original,
        instance: { ...original.instance, mode: 'desktop_widget' as const },
        widgetSizes: ['square-small' as const],
    };
    mockTauriCommand('miniapp_resize_widget', {
        ...current.preferences,
        generation: 2,
        placement: { x: 12, y: 42, width: 240, height: 240 },
    });
    const changed = await miniappInstances.resizeWidget(current, 'square-small');
    expect(changed.instance).toEqual(current.instance);
    expect(changed.preferences.placement).toMatchObject({ width: 240, height: 240 });
    expect(getLastTauriInvokeCall('miniapp_resize_widget')?.payload).toEqual({
        appId: current.instance.appId,
        instanceId: current.instance.instanceId,
        size: 'square-small',
    });
    await expect(miniappInstances.resizeWidget(current, 'square-medium')).rejects.toThrow(
        'MODE_UNSUPPORTED'
    );
    mockTauriCommand('miniapp_resize_widget', {
        ...current.preferences,
        generation: 2,
        placement: { x: 12, y: 42, width: 320, height: 320 },
    });
    await expect(miniappInstances.resizeWidget(current, 'square-small')).rejects.toThrow(
        'INVALID_SNAPSHOT'
    );
});
