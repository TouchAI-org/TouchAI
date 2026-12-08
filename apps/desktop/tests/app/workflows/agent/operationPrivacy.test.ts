import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PrivacyOperationApproval } from '@/app/api/privacy';
import { assemblePrivacyWindow } from '@/app/composition/privacy';
import { createProviderRegistry } from '@/app/composition/providers';
import { createOperationPrivacy } from '@/app/workflows/agent/operationPrivacy';
import { createModelsModule, createOperationRunner, createPurposeBinding } from '@/modules/models';

import { createSettingsWindowFixture } from '../../../utils/settingsWindow';
import { getTauriInvokeCalls, mockTauriCommand } from '../../../utils/tauri';

const cleanups: Array<() => void> = [];
afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function fixture(mode: 'allow' | 'ask' | 'deny', useLocalModel = false) {
    const settings = createSettingsWindowFixture({
        values: {
            privacy_filter_settings: JSON.stringify({
                enabled: false,
                operationMode: mode,
                useLocalModel,
                maskedWords: ['privateword'],
            }),
        },
    });
    await settings.initialize();
    const window = assemblePrivacyWindow(settings.owner.privacySettings);
    let profile = {
        providerId: 7,
        driver: 'openai' as const,
        apiEndpoint: 'https://provider.test/v1',
        apiKey: 'test-credential-not-for-dialog',
        config: null,
        enabled: true,
    };
    const binding = await createPurposeBinding(profile, 'vector');
    const outgoing: unknown[] = [];
    const models = createModelsModule({
        createProvider: createProviderRegistry().createConnection,
        fetch: async (_url, init) => {
            const body = JSON.parse(String(init?.body)) as { input: string[] };
            outgoing.push(body);
            return Response.json({
                data: body.input.map((_, index) => ({
                    object: 'embedding',
                    index,
                    embedding: [0.1, 0.2],
                })),
                model: 'vector',
                usage: { prompt_tokens: 3, total_tokens: 3 },
            });
        },
        readConnectionState: async () => profile,
        createResources: () => ({
            remoteRefs: { read: async () => null, write: async () => {}, touch: async () => {} },
            resourceKey: () => undefined,
            dispose() {},
        }),
    });
    const runner = createOperationRunner({
        models,
        readConnection: async () => profile,
        binding: async () => binding,
        protect: createOperationPrivacy(window.api),
        record: async () => {},
        warn: vi.fn(),
    });
    cleanups.push(() => {
        runner.dispose();
        models.dispose();
        window.dispose();
        settings.dispose();
    });
    return {
        runner,
        api: window.api,
        outgoing,
        changeDestination: () => {
            profile = { ...profile, apiEndpoint: 'https://other.test/v1' };
        },
    };
}

function pendingApproval(api: Awaited<ReturnType<typeof fixture>>['api']) {
    const requested = Promise.withResolvers<PrivacyOperationApproval>();
    const decision = Promise.withResolvers<boolean>();
    const stop = api.registerOperationApproval((request) => {
        requested.resolve(request);
        return decision.promise;
    });
    return { requested: requested.promise, decide: decision.resolve, stop };
}

describe('given raw model operations send originals instead of masked replacements', () => {
    it('user directly allows sensitive input then the original leaves without loading the detector', async () => {
        const f = await fixture('allow', true);
        const calls = getTauriInvokeCalls().length;
        await expect(f.runner.embedding({ values: ['privateword'] })).resolves.toMatchObject({
            vectors: [[0.1, 0.2]],
        });
        expect(f.outgoing).toMatchObject([{ input: ['privateword'] }]);
        expect(
            getTauriInvokeCalls()
                .slice(calls)
                .filter(({ cmd }) => cmd.startsWith('privacy_filter_'))
        ).toEqual([]);
    });

    it('user denies sensitive input then nothing leaves while a clean document still succeeds', async () => {
        const f = await fixture('deny');
        await expect(f.runner.embedding({ values: ['privateword'] })).rejects.toMatchObject({
            code: 'PRIVACY_FILTER_BLOCKED',
        });
        expect(f.outgoing).toEqual([]);
        await f.runner.embedding({ values: ['public'] });
        expect(f.outgoing).toMatchObject([{ input: ['public'] }]);
    });

    it('user is asked about sensitivity then approving once sends the original but does not approve the next request', async () => {
        const f = await fixture('ask');
        const first = pendingApproval(f.api);
        const input = { values: ['privateword'] };
        const result = f.runner.embedding(input);
        const request = await first.requested;
        expect(request).toEqual({
            purpose: 'embedding',
            recipient: 'https://provider.test',
            model: 'vector',
            kinds: ['custom'],
            inspection: 'complete',
        });
        expect(f.outgoing).toEqual([]);
        input.values[0] = 'different privateword';
        first.decide(true);
        await result;
        expect(f.outgoing).toMatchObject([{ input: ['privateword'] }]);
        const second = pendingApproval(f.api);
        const again = f.runner.embedding(input);
        const rejected = expect(again).rejects.toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
        await second.requested;
        second.decide(false);
        await rejected;
        expect(f.outgoing).toHaveLength(1);
    });

    it('user asks about clean input then it proceeds without requiring a confirmation presenter', async () => {
        const f = await fixture('ask');
        await f.runner.embedding({ values: ['public'] });
        expect(f.outgoing).toMatchObject([{ input: ['public'] }]);
    });

    it('user approves a document batch then internal detection batches do not prompt for each chunk', async () => {
        const f = await fixture('ask');
        const requests: PrivacyOperationApproval[] = [];
        f.api.registerOperationApproval(async (request) => {
            requests.push(request);
            return true;
        });
        const values = Array.from({ length: 70 }, (_, i) => `privateword ${i}`);
        const result = await f.runner.embedding({ values });
        expect(result.vectors).toHaveLength(values.length);
        expect(f.outgoing).toMatchObject([{ input: values }]);
        expect(requests).toHaveLength(1);
    });

    it.each([
        { state: [{ type: 'file', data: new Uint8Array([1]) }] },
        { values: ['x'.repeat(2_000_001)] },
        { values: new Map([['secret', 'privateword']]) },
    ])(
        'user submits uninspectable data in ask mode then explicit permission is required',
        async (input) => {
            const f = await fixture('ask');
            const consent = pendingApproval(f.api);
            const protect = createOperationPrivacy(f.api);
            const result = protect(input, new AbortController().signal, {
                purpose: 'decision',
                apiEndpoint: 'https://username:password@provider.test/v1?key=private',
                model: 'decider',
            });
            expect(await consent.requested).toEqual({
                purpose: 'decision',
                recipient: 'https://provider.test',
                model: 'decider',
                kinds: [],
                inspection: 'uninspectable',
            });
            consent.decide(true);
            const lease = await result;
            expect(lease.authorize).not.toThrow();
            lease.dispose();
        }
    );

    it('user directly allows binary data then an unavailable detector is irrelevant', async () => {
        const f = await fixture('allow', true);
        mockTauriCommand('privacy_filter_model_status', () => {
            throw new Error('unavailable');
        });
        const protect = createOperationPrivacy(f.api);
        const lease = await protect(
            { images: [new Uint8Array([1])] },
            new AbortController().signal,
            { purpose: 'image', apiEndpoint: 'https://provider.test/v1', model: 'image' }
        );
        expect(lease.authorize).not.toThrow();
        lease.dispose();
    });

    it('user asks about sensitive input without an available presenter then nothing is sent', async () => {
        const f = await fixture('ask');
        await expect(f.runner.embedding({ values: ['privateword'] })).rejects.toMatchObject({
            code: 'PRIVACY_FILTER_BLOCKED',
        });
        expect(f.outgoing).toEqual([]);
    });

    it.each(['ask', 'deny'] as const)(
        'user uses %s mode and detection fails then failure is not treated as clean input',
        async (mode) => {
            const f = await fixture(mode, true);
            mockTauriCommand('privacy_filter_model_status', () => {
                throw new Error('unavailable');
            });
            const consent = pendingApproval(f.api);
            const result = f.runner.embedding({ values: ['public'] });
            if (mode === 'ask') {
                expect(await consent.requested).toMatchObject({ inspection: 'failed', kinds: [] });
                expect(f.outgoing).toEqual([]);
                consent.decide(true);
                await result;
                expect(f.outgoing).toMatchObject([{ input: ['public'] }]);
            } else {
                await expect(result).rejects.toMatchObject({ code: 'PRIVACY_FILTER_BLOCKED' });
                expect(f.outgoing).toEqual([]);
            }
        }
    );

    it.each(['abort', 'dispose', 'detach', 'replace', 'settings', 'destination'] as const)(
        'user changes %s during confirmation then a late approval sends nothing',
        async (change) => {
            const f = await fixture('ask');
            const consent = pendingApproval(f.api);
            const controller = new AbortController();
            const result = f.runner.embedding({
                values: ['privateword'],
                signal: controller.signal,
            });
            const rejected = expect(result).rejects.toThrow();
            await consent.requested;
            if (change === 'abort') controller.abort();
            if (change === 'dispose') f.runner.dispose();
            if (change === 'detach') consent.stop();
            if (change === 'replace') f.api.registerOperationApproval(async () => true);
            if (change === 'settings') {
                const original = f.api.getPrivacyFilterSettings();
                await f.api.updatePrivacyFilterSettings({ ...original, operationMode: 'allow' });
                await f.api.updatePrivacyFilterSettings(original);
            }
            if (change === 'destination') f.changeDestination();
            consent.decide(true);
            await rejected;
            expect(f.outgoing).toEqual([]);
        }
    );
});
