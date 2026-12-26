import { expect, it } from 'vitest';

import { miniappConfiguration } from '@/modules/miniapps/configuration.io';

import { installationFixture } from '../../fixtures/miniapps/fixtures';
import { mockTauriCommand } from '../../utils/tauri';

export function configuredApp() {
    const fixture = installationFixture();
    return {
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
                            additionalProperties: false,
                            properties: {
                                currency: {
                                    type: 'string',
                                    title: 'Currency',
                                    enum: ['CNY', 'USD'],
                                },
                            },
                            required: ['currency'],
                        },
                        defaults: { currency: 'CNY' },
                    },
                },
            },
        },
    };
}

it('user given declared settings when saving validated overrides then receives an immutable value and stale saves preserve the original snapshot', async () => {
    const app = configuredApp();
    const initial = {
        appId: app.record.appId,
        revisionId: app.record.activeRevision,
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation: 0,
        overrides: {},
        value: { currency: 'CNY' },
    };
    mockTauriCommand('miniapp_read_configuration', initial);
    const current = await miniappConfiguration.read(app);
    expect(Object.isFrozen(current.value)).toBe(true);
    mockTauriCommand('miniapp_save_configuration', {
        ...initial,
        generation: 1,
        overrides: { currency: 'USD' },
        value: { currency: 'USD' },
    });
    const saved = await miniappConfiguration.save(app, current, { currency: 'USD' });
    expect(saved.value).toEqual({ currency: 'USD' });
    await expect(miniappConfiguration.save(app, saved, { currency: 'EUR' })).rejects.toThrow(
        'INVALID_PARAMS'
    );
    mockTauriCommand('miniapp_save_configuration', () => Promise.reject('GENERATION_CONFLICT'));
    await expect(miniappConfiguration.save(app, current, { currency: 'USD' })).rejects.toBe(
        'GENERATION_CONFLICT'
    );
    expect(current.value).toEqual({ currency: 'CNY' });
});

it('user given a mismatched or malformed configuration response when reading then rejects it rather than presenting another app settings', async () => {
    const app = configuredApp();
    const initial = {
        appId: app.record.appId,
        revisionId: app.record.activeRevision,
        schemaDigest: `sha256:${'a'.repeat(64)}`,
        generation: 0,
        overrides: {},
        value: { currency: 'CNY' },
    };
    for (const invalid of [
        { ...initial, appId: crypto.randomUUID() },
        { ...initial, value: { currency: 'EUR' } },
        { ...initial, value: null },
        { ...initial, generation: -1 },
        { ...initial, overrides: { currency: 'USD' } },
    ]) {
        mockTauriCommand('miniapp_read_configuration', invalid);
        await expect(miniappConfiguration.read(app)).rejects.toThrow('INVALID_SNAPSHOT');
    }
});
