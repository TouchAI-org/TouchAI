import { expect, it } from 'vitest';

import { miniappPresets } from '@/modules/miniapps/presets.io';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

const app = installationFixture();
const preset = {
    id: '05933f44-c886-47af-9e34-9b9da7b83d7e',
    name: 'Mortgage',
    entryId: 'planner',
    mode: 'standalone_tool' as const,
    arguments: { principal: 100 },
    fixedBindings: { currency: 'CNY' },
};
const snapshot = {
    appId: app.record.appId,
    revisionId: app.record.activeRevision,
    record: { formatVersion: 1, generation: 1, presets: [preset] },
    unavailableIds: [],
};

it('user given a saved preset when reopening then receives validated inputs without running an app', async () => {
    mockTauriCommand('miniapp_list_presets', snapshot);
    const list = await miniappPresets.list(app);
    expect(list.record.presets[0]).toEqual(preset);
    expect(Object.isFrozen(list.record.presets[0]?.arguments)).toBe(true);
    mockTauriCommand('miniapp_save_preset', {
        ...snapshot,
        record: { ...snapshot.record, generation: 2, presets: [{ ...preset, name: 'Renamed' }] },
    });
    const changed = await miniappPresets.save(app, list, { ...preset, name: 'Renamed' });
    expect(changed.record.presets[0]?.name).toBe('Renamed');
    expect(list.record.presets[0]?.name).toBe('Mortgage');
});
it('user given a stale or malformed preset response when reading then cannot use it as a valid launch configuration', async () => {
    for (const value of [
        { ...snapshot, revisionId: `sha256:${'b'.repeat(64)}` },
        { ...snapshot, record: { ...snapshot.record, presets: [preset, preset] } },
        { ...snapshot, unavailableIds: ['missing'] },
        {
            ...snapshot,
            record: {
                ...snapshot.record,
                presets: [{ ...preset, arguments: { currency: 'USD' } }],
            },
        },
    ]) {
        mockTauriCommand('miniapp_list_presets', value);
        await expect(miniappPresets.list(app)).rejects.toThrow('INVALID_SNAPSHOT');
    }
    mockTauriCommand('miniapp_list_presets', {
        ...snapshot,
        record: { ...snapshot.record, presets: [{ ...preset, entryId: 'retired' }] },
        unavailableIds: [preset.id],
    });
    expect((await miniappPresets.list(app)).unavailableIds).toEqual([preset.id]);
});
