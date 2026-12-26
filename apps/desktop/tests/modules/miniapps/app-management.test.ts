import { expect, it } from 'vitest';

import { createMiniappCatalog } from '@/modules/miniapps/catalog';
import { miniappManagement } from '@/modules/miniapps/management.io';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { getLastTauriInvokeCall, mockTauriCommand } from '../../utils/tauri';

it('user given an installed application when renaming then keeps its immutable package and can search its local name', async () => {
    const original = installationFixture();
    mockTauriCommand('miniapp_rename_app', {
        ...original,
        record: { ...original.record, generation: 2, displayName: 'My mortgage tool' },
    });
    const renamed = await miniappManagement.rename(original, 'My mortgage tool');
    expect(renamed.record.displayName).toBe('My mortgage tool');
    expect(renamed.package.manifest.name).toBe('Loan planner');
    expect(getLastTauriInvokeCall('miniapp_rename_app')?.payload).toEqual({
        request: {
            appId: original.record.appId,
            expectedGeneration: 1,
            displayName: 'My mortgage tool',
        },
    });
    const catalog = createMiniappCatalog([
        {
            appId: renamed.record.appId,
            revisionId: renamed.record.activeRevision,
            enabled: true,
            displayName: renamed.record.displayName,
            manifest: renamed.package.manifest,
        },
    ]);
    expect(catalog.search('My mortgage tool')[0]?.primaryAction.appId).toBe(original.record.appId);
    expect(original.record.displayName).toBe('Loan planner');
});

it('user given a saved application when copying then receives a distinct disabled identity without inherited grants', async () => {
    const original = installationFixture();
    const id = '05933f44-c886-47af-9e34-9b9da7b83d7e';
    const copied = {
        ...original,
        record: { ...original.record, appId: id },
        package: {
            ...original.package,
            packagePath: `${id}/revisions/${original.package.digest.slice(7)}`,
        },
    };
    mockTauriCommand('miniapp_install_package', copied);
    expect((await miniappManagement.copy(original)).record).toMatchObject({
        appId: id,
        enabled: false,
        grants: { permissions: [] },
    });
    mockTauriCommand('miniapp_install_package', original);
    await expect(miniappManagement.copy(original)).rejects.toThrow('INVALID_SNAPSHOT');
});

it('user given an export picker when cancelling then receives no exported package and can export again', async () => {
    const original = installationFixture();
    mockTauriCommand('miniapp_export_package', null);
    expect(await miniappManagement.export(original)).toBeNull();
    const filename = 'application.miniapp';
    mockTauriCommand('miniapp_export_package', filename);
    expect(await miniappManagement.export(original)).toBe(filename);
    mockTauriCommand('miniapp_export_package', '../unexpected');
    await expect(miniappManagement.export(original)).rejects.toThrow('INVALID_SNAPSHOT');
});
