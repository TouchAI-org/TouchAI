import { beforeEach, describe, expect, it, vi } from 'vitest';

import { miniappManagement } from '@/modules/miniapps/management.io';

import { installationFixture, nextRevision, revision } from '../../fixtures/miniapps/fixtures';
import { interceptTauriInvoke, type TauriInvokeCall } from '../../utils/tauri';

const mockInvoke =
    vi.fn<(command: string, payload?: TauriInvokeCall['payload']) => Promise<unknown>>();
beforeEach(() => {
    interceptTauriInvoke(({ cmd, payload }, next) =>
        cmd.startsWith('miniapp_')
            ? payload === undefined
                ? mockInvoke(cmd)
                : mockInvoke(cmd, payload)
            : next()
    );
});

describe('given a native installation with retained revisions', () => {
    beforeEach(() => {
        mockInvoke.mockReset();
    });

    it('user reads an immutable installed identity without granting execution', async () => {
        const app = installationFixture();
        mockInvoke.mockResolvedValue({ apps: [app], diagnostics: [], truncated: false });
        const result = await miniappManagement.list();
        expect(result.apps[0]!.record.appId).toBe(app.record.appId);
        expect(result.apps[0]!.record.enabled).toBe(false);
        expect(Object.isFrozen(result.apps[0]!.record)).toBe(true);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_list_installed');
    });

    it('user cannot accept mismatched activation and grant revisions from the native boundary', async () => {
        const app = installationFixture();
        app.record.grants.revision = nextRevision;
        mockInvoke.mockResolvedValue({ apps: [app], diagnostics: [], truncated: false });
        await expect(miniappManagement.list()).rejects.toThrow('INVALID_SNAPSHOT');
    });

    it('user given a saved archive when restoring then rejects an enabled or changed response without replacing the old snapshot', async () => {
        const app = installationFixture();
        const archived = { ...app, record: { ...app.record, archived: true } };
        const restored = { ...app, record: { ...app.record, generation: 2 } };
        mockInvoke.mockResolvedValue(restored);
        expect((await miniappManagement.setArchived(archived, false)).record.enabled).toBe(false);
        for (const record of [
            { ...restored.record, enabled: true },
            { ...restored.record, archived: true },
            { ...restored.record, generation: 1 },
        ]) {
            mockInvoke.mockResolvedValue({ ...restored, record });
            await expect(miniappManagement.setArchived(archived, false)).rejects.toThrow(
                'INVALID_SNAPSHOT'
            );
        }
        expect(archived.record.archived).toBe(true);
    });

    it('user installs only the reviewed package digest and receives the new native identity', async () => {
        const app = installationFixture();
        mockInvoke.mockResolvedValue(app);
        const installed = await miniappManagement.install(app.package);
        expect(installed.record.generation).toBe(1);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_install_package', {
            request: { packagePath: app.package.packagePath, digest: revision },
        });
    });

    it('user updates with a generation check and never silently selects a different package', async () => {
        const app = installationFixture();
        const updated = installationFixture(nextRevision, 2);
        mockInvoke.mockResolvedValue(updated);
        const result = await miniappManagement.update(app, updated.package);
        expect(result.record.generation).toBe(2);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_update_package', {
            request: {
                appId: app.record.appId,
                expectedGeneration: 1,
                packagePath: updated.package.packagePath,
                digest: nextRevision,
            },
        });
        mockInvoke.mockResolvedValue(app);
        await expect(miniappManagement.update(app, updated.package)).rejects.toThrow(
            'INVALID_SNAPSHOT'
        );
    });

    it('user selects a retained rollback revision and sees native conflicts without local mutation', async () => {
        const app = installationFixture(nextRevision, 2);
        app.revisions.push({ digest: revision, version: '1.0.0' });
        mockInvoke.mockRejectedValue('GENERATION_CONFLICT');
        await expect(miniappManagement.rollback(app, revision)).rejects.toBe('GENERATION_CONFLICT');
        expect(app.record.activeRevision).toBe(nextRevision);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_rollback_package', {
            request: { appId: app.record.appId, expectedGeneration: 2, revision },
        });
    });

    it('user given reviewed permissions when enabling then accepts only that revision and generation', async () => {
        const app = installationFixture();
        const enabled = {
            ...installationFixture(revision, 2),
            record: {
                ...app.record,
                generation: 2,
                enabled: true,
                grants: { revision, permissions: ['storage:instance'] },
            },
        };
        mockInvoke.mockResolvedValue(enabled);
        const result = await miniappManagement.setEnabled(app, true);
        expect(result.record.enabled).toBe(true);
        expect(mockInvoke).toHaveBeenCalledWith('miniapp_set_enabled', {
            request: {
                appId: app.record.appId,
                expectedGeneration: 1,
                enabled: true,
                permissions: ['storage:instance'],
            },
        });
        mockInvoke.mockResolvedValue({
            ...enabled,
            record: { ...enabled.record, grants: { revision, permissions: ['storage:app'] } },
        });
        await expect(miniappManagement.setEnabled(app, true)).rejects.toThrow('INVALID_SNAPSHOT');
    });

    it('user given an enabled app when disabling then clears grants without mutating the previous snapshot', async () => {
        const app = installationFixture();
        const enabled = {
            ...app,
            record: {
                ...app.record,
                enabled: true,
                grants: { revision, permissions: ['storage:instance'] as const },
            },
        };
        mockInvoke.mockResolvedValue(installationFixture(revision, 2));
        const result = await miniappManagement.setEnabled(enabled, false);
        expect(result.record.grants.permissions).toEqual([]);
        expect(result.record.enabled).toBe(false);
        expect(enabled.record.enabled).toBe(true);
    });
});
