import { describe, expect, it, vi } from 'vitest';

import { createProviderRegistry } from '@/app/composition/providers';
import { createModelsModule, createOperationRunner, createPurposeBinding } from '@/modules/models';

const profile = {
    providerId: 7,
    driver: 'openai' as const,
    apiEndpoint: 'https://provider.test/v1',
    config: null,
    enabled: true,
};
async function fixture() {
    let current = { ...profile };
    const fetch = vi.fn(async () =>
        Response.json({
            data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2] }],
            model: 'vector',
            usage: { prompt_tokens: 3, total_tokens: 3 },
        })
    );
    const read = async () => current;
    const models = createModelsModule({
        createProvider: createProviderRegistry().createConnection,
        fetch,
        readConnectionState: read,
        createResources: () => ({
            remoteRefs: { read: async () => null, write: async () => {}, touch: async () => {} },
            resourceKey: () => undefined,
            dispose() {},
        }),
    });
    const binding = await createPurposeBinding(profile, 'vector');
    const protect = vi.fn(async () => ({ authorize() {}, dispose() {} }));
    const record = vi.fn(async () => {});
    const runner = createOperationRunner({
        models,
        readConnection: read,
        binding: async () => binding,
        protect,
        record,
        warn: vi.fn(),
    });
    return {
        runner,
        fetch,
        protect,
        record,
        change: () => {
            current = { ...profile, apiEndpoint: 'https://other.test/v1' };
        },
    };
}
describe('standalone operations in the desktop owner', () => {
    it('user binds an embedding endpoint and receives ordered vectors and reported usage', async () => {
        const f = await fixture();
        expect(await f.runner.embedding({ values: ['hello'] })).toMatchObject({
            vectors: [[0.1, 0.2]],
            usage: { inputTokens: 3 },
        });
        expect(f.fetch).toHaveBeenCalledOnce();
        expect(f.record).toHaveBeenCalledWith(
            expect.objectContaining({
                purpose: 'embedding',
                status: 'completed',
                model: 'vector',
                usage: { inputTokens: 3 },
            })
        );
    });
    it('user changes the bound destination and the previous selection cannot send a request', async () => {
        const f = await fixture();
        f.change();
        await expect(f.runner.embedding({ values: ['private'] })).rejects.toThrow();
        expect(f.fetch).not.toHaveBeenCalled();
    });
    it('user cancels or privacy rejects the input and no network request runs', async () => {
        const f = await fixture();
        f.protect.mockRejectedValueOnce(new Error('blocked'));
        await expect(f.runner.embedding({ values: ['private'] })).rejects.toThrow('blocked');
        await expect(
            f.runner.embedding({ values: ['private'], signal: AbortSignal.abort() })
        ).rejects.toThrow();
        expect(f.fetch).not.toHaveBeenCalled();
    });
});

describe('sensitive operation inputs', () => {
    it('user enables privacy and a sensitive document or binary cannot leave the device', async () => {
        const { createOperationPrivacy } = await import('@/app/workflows/agent/operationPrivacy');
        const { DEFAULT_PRIVACY_FILTER_SETTINGS } = await import('@/modules/privacy/public');
        let enabled = true;
        const protect = createOperationPrivacy({
            initialize: async () => {},
            subscribeSettings: () => () => {},
            requestOperationApproval: async () => false,
            getPrivacyFilterSettings: () => ({
                ...DEFAULT_PRIVACY_FILTER_SETTINGS,
                enabled,
                operationMode: 'deny',
                useLocalModel: false,
                maskedWords: ['privateword'],
            }),
            getPrivacyFilterModelId: () => 'openai-privacy-filter',
        });
        const signal = new AbortController().signal;
        const context = {
            purpose: 'embedding' as const,
            apiEndpoint: 'https://provider.test/v1',
            model: 'vector',
        };
        await expect(protect({ values: ['privateword'] }, signal, context)).rejects.toMatchObject({
            code: 'PRIVACY_FILTER_BLOCKED',
        });
        await expect(
            protect({ state: [{ type: 'file', data: new Uint8Array([1]) }] }, signal, context)
        ).rejects.toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
        const lease = await protect({ values: ['public'] }, signal, context);
        enabled = false;
        expect(lease.authorize).toThrow();
        lease.dispose();
    });
});
