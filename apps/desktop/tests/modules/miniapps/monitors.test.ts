import { expect, it } from 'vitest';

import { miniappInstances } from '@/modules/miniapps/instances.io';

import { instanceFixture } from '../../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, mockTauriCommand } from '../../utils/tauri';

it('user given a configured monitor when enabling then the current generation is checked and the latest successful reading stays visible', async () => {
    const record = {
        formatVersion: 1,
        generation: 2,
        enabled: false,
        lastSuccess: { data: { price: 43 }, fetchedAt: 1000, sourceDate: null },
        lastAttempt: 2000,
        lastError: 'NETWORK_TIMEOUT',
        failures: 1,
        alertActive: true,
    } as const;
    const item = { ...instanceFixture(), monitor: { record, intervalSeconds: 60, running: false } };
    const next = {
        ...item.monitor,
        record: { ...record, generation: 3, enabled: true },
        running: true,
    };
    mockTauriCommand('miniapp_set_monitor', { record: next.record, running: next.running });
    const saved = await miniappInstances.setMonitor(item, true);
    expect(saved.monitor).toEqual(next);
    expect(getLastTauriInvokeCall('miniapp_set_monitor')?.payload).toMatchObject({
        appId: item.instance.appId,
        instanceId: item.instance.instanceId,
        expectedGeneration: 2,
        enabled: true,
    });
    mockTauriCommand('miniapp_set_monitor', {
        running: true,
        record: { ...next.record, generation: 2 },
    });
    await expect(miniappInstances.setMonitor(item, true)).rejects.toThrow('INVALID_SNAPSHOT');
    mockTauriCommand('miniapp_set_monitor', () => {
        throw new Error('PERMISSION_DENIED');
    });
    await expect(miniappInstances.setMonitor(item, true)).rejects.toThrow('PERMISSION_DENIED');
    expect(item.monitor.record.enabled).toBe(false);
});
