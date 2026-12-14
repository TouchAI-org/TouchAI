import { describe, expect, it } from 'vitest';

import { createProviderRegistry } from '@/app/composition/providers';
import { createModelsModule, type ProviderConnectionState } from '@/modules/models';

describe('given a built-in Magpie discovery connection', () => {
    it('user loses access to the special discovery adapter when provider identity changes before the request', async () => {
        const profile: ProviderConnectionState = {
            providerId: 1,
            name: 'Magpie',
            enabled: true,
            driver: 'openai-compatible',
            apiEndpoint: 'https://magpie.fixture.invalid/v1',
            config: null,
            providerAdapter: 'magpie',
        };
        let current = profile;
        let reviseIdentity = true;
        const requests: string[] = [];
        const registry = createProviderRegistry();
        const module = createModelsModule({
            createProvider: registry.createConnection,
            readConnectionState: async () => {
                const state = current;
                if (reviseIdentity) {
                    current = { ...profile, providerAdapter: undefined };
                    reviseIdentity = false;
                }
                return state;
            },
            fetch: async (input) => {
                requests.push(String(input));
                return Response.json({ data: [{ id: 'canvas', kind: 'image' }] });
            },
            createResources: () => ({
                remoteRefs: {
                    read: async () => null,
                    write: async () => {},
                    touch: async () => {},
                },
                resourceKey: () => undefined,
                dispose: () => {},
            }),
        });
        try {
            await expect(module.discoverModels(1)).rejects.toMatchObject({
                code: 'PROVIDER_BINDING_REVOKED',
            });
            expect(requests).toEqual([]);
            expect(await module.discoverModels(1)).toEqual([{ id: 'canvas', name: 'canvas' }]);
            expect(requests).toEqual(['https://magpie.fixture.invalid/v1/models']);
        } finally {
            module.dispose();
        }
    });

    it('user cannot send from an old Magpie connection after its identity changes and receives a separate compatible connection', async () => {
        const profile: ProviderConnectionState = {
            providerId: 1,
            name: 'Magpie',
            enabled: true,
            driver: 'openai-compatible',
            apiEndpoint: 'https://magpie.fixture.invalid/v1',
            config: null,
            providerAdapter: 'magpie',
        };
        let current = profile;
        const requests: string[] = [];
        const module = createModelsModule({
            createProvider: createProviderRegistry().createConnection,
            readConnectionState: async () => current,
            fetch: async (input) => {
                requests.push(String(input));
                return Response.json({ data: [{ id: 'canvas', kind: 'image' }] });
            },
            createResources: () => ({
                remoteRefs: {
                    read: async () => null,
                    write: async () => {},
                    touch: async () => {},
                },
                resourceKey: () => undefined,
                dispose: () => {},
            }),
        });
        try {
            const original = module.acquireConnection(profile);
            current = { ...profile, providerAdapter: undefined };

            expect(await original.isCurrent?.()).toBe(false);
            await expect(original.provider.listModels()).rejects.toMatchObject({
                code: 'PROVIDER_BINDING_REVOKED',
            });
            expect(requests).toEqual([]);

            const replacement = module.acquireConnection(current);
            expect(replacement.connectionKey).not.toBe(original.connectionKey);
            expect(replacement.provider.getApiTargets().generationTarget).toBe(
                'https://magpie.fixture.invalid/v1/chat/completions'
            );
            expect(await replacement.provider.listModels()).toEqual([
                { id: 'canvas', name: 'canvas' },
            ]);
            expect(requests).toEqual(['https://magpie.fixture.invalid/v1/models']);
            replacement.dispose();
            original.dispose();
        } finally {
            module.dispose();
        }
    });
});
