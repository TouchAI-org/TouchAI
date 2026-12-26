import { expect, it } from 'vitest';

import { miniappCredentials } from '@/modules/miniapps/credentials.io';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

const fixture = installationFixture();
const app = {
    ...fixture,
    package: {
        ...fixture.package,
        manifest: {
            ...fixture.package.manifest,
            permissions: ['network:request'] as const,
            network: { origins: ['https://api.example.com'] },
        },
    },
};
const initial = {
    appId: app.record.appId,
    revisionId: app.record.activeRevision,
    generation: 1,
    credentials: [{ origin: 'https://api.example.com', version: null }],
};

it('user given a declared API when configuring a credential then only masked status returns and the version guards later changes', async () => {
    mockTauriCommand('miniapp_list_credentials', initial);
    const before = await miniappCredentials.list(app);
    expect(before.credentials[0]?.version).toBeNull();
    mockTauriCommand('miniapp_save_credential', {
        ...initial,
        credentials: [
            {
                origin: initial.credentials[0]!.origin,
                version: '05933f44-c886-47af-9e34-9b9da7b83d7e',
            },
        ],
    });
    const after = await miniappCredentials.save(
        app,
        before,
        initial.credentials[0]!.origin,
        'fixture-token'
    );
    expect(after.credentials[0]?.version).toBeTruthy();
    expect(JSON.stringify(after)).not.toContain('fixture-token');
    mockTauriCommand('miniapp_save_credential', () => Promise.reject('GENERATION_CONFLICT'));
    await expect(
        miniappCredentials.save(app, before, initial.credentials[0]!.origin, 'new-fixture')
    ).rejects.toBe('GENERATION_CONFLICT');
    expect(before.credentials[0]?.version).toBeNull();
});
it('user given an invalid native credential status when loading then rejects tokens extra origins and changed identities', async () => {
    for (const value of [
        { ...initial, token: 'must-not-return' },
        { ...initial, generation: 2 },
        { ...initial, credentials: [{ origin: 'https://other.example.com', version: null }] },
        { ...initial, credentials: [...initial.credentials, ...initial.credentials] },
    ]) {
        mockTauriCommand('miniapp_list_credentials', value);
        await expect(miniappCredentials.list(app)).rejects.toThrow('INVALID_SNAPSHOT');
    }
});
