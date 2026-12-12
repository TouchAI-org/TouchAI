import { describe, expect, it } from 'vitest';

import type { ModelsHost } from '../src/contracts';
import { MagpieProviderAdapter } from '../src/providers/magpie';
import { OpenAICompatibleProviderAdapter } from '../src/providers/openai-compatible';

function host(fetch: ModelsHost['fetch']): ModelsHost {
    return {
        fetch,
        remoteRefs: { read: async () => null, write: async () => {}, touch: async () => {} },
    };
}

describe('given Magpie reuses the existing official OpenAI protocol', () => {
    it('user receives declared kinds as operations while keeping upstream metadata and multi-operation declarations', async () => {
        const provider = new MagpieProviderAdapter(
            { apiEndpoint: 'https://gateway.fixture.invalid/v1' },
            host(async () =>
                Response.json({
                    data: [
                        { id: 'ordinary' },
                        { id: 'chat', kind: 'chat' },
                        { id: 'canvas', kind: 'image', context_window: 1024 },
                        { id: 'vectors', kind: 'embedding' },
                        { id: 'ranking', kind: 'rerank' },
                        { id: 'choice', kind: 'decision' },
                        { id: 'multi', kind: 'image', operations: { language: {}, image: {} } },
                        { id: 'restricted', kind: 'image', operations: {} },
                        { id: 'future', kind: 'future', modalities: { output: ['image'] } },
                        { id: 'prototype', kind: 'constructor' },
                        { id: 'invalid', kind: 42 },
                    ],
                })
            )
        );
        try {
            const models = await provider.listModels();
            expect(models.map(({ capabilities }) => capabilities?.operations)).toEqual([
                { language: {} },
                { language: {} },
                { image: {} },
                { embedding: {} },
                { rerank: {} },
                { decision: {} },
                { language: {}, image: {} },
                {},
                undefined,
                undefined,
                undefined,
            ]);
            expect(models[2]).toMatchObject({ capabilities: { contextLimit: 1024 } });
            expect(
                (await provider.listModels({ operations: ['image', 'language'] })).map(
                    ({ id }) => id
                )
            ).toEqual(['ordinary', 'chat', 'canvas', 'multi']);
            expect(await provider.listModels({ operations: [] })).toEqual([]);
        } finally {
            provider.dispose();
        }
    });

    it('user keeps connection headers and queries on discovery without leaking its kind into chat, image or embedding requests', async () => {
        const requests: { url: URL; headers: Headers }[] = [];
        const provider = new MagpieProviderAdapter(
            {
                apiEndpoint: 'https://gateway.fixture.invalid/custom/v1',
                apiKey: 'fixture-key',
                config: { headers: { 'x-tenant': 'one' }, queryParams: { tenant: 'one' } },
            },
            host(async (input, init) => {
                const url = new URL(String(input));
                requests.push({ url, headers: new Headers(init?.headers) });
                if (init?.method === 'GET') return Response.json({ data: [{ id: 'chat' }] });
                return Response.json({ error: { message: 'fixture rejection' } }, { status: 400 });
            })
        );
        try {
            await provider.listModels();
            await expect(
                provider.request({ model: 'chat', messages: [{ role: 'user', content: 'hello' }] })
            ).rejects.toThrow('fixture rejection');
            await expect(
                provider.operations.image!({ model: 'canvas', prompt: 'a blue square' })
            ).rejects.toThrow('fixture rejection');
            await expect(
                provider.operations.embedding!({ model: 'vectors', values: ['hello'] })
            ).rejects.toThrow('fixture rejection');

            expect(requests.map(({ url }) => [url.pathname, url.searchParams.get('kind')])).toEqual(
                [
                    ['/custom/v1/models', 'all'],
                    ['/custom/v1/responses', null],
                    ['/custom/v1/images/generations', null],
                    ['/custom/v1/embeddings', null],
                ]
            );
            for (const { url, headers } of requests) {
                expect(url.searchParams.get('tenant')).toBe('one');
                expect(headers.get('authorization')).toBe('Bearer fixture-key');
                expect(headers.get('x-tenant')).toBe('one');
            }
        } finally {
            provider.dispose();
        }
    });

    it('user generates images and embeddings through their official APIs without discovery parameters', async () => {
        const png =
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';
        const requests: string[] = [];
        const provider = new MagpieProviderAdapter(
            { apiEndpoint: 'https://gateway.fixture.invalid/v1' },
            host(async (input) => {
                const url = new URL(String(input));
                requests.push(url.toString());
                return url.pathname.endsWith('/images/generations')
                    ? Response.json({ data: [{ b64_json: png }] })
                    : Response.json({ data: [{ index: 0, embedding: [0.5, 1] }] });
            })
        );
        try {
            const image = await provider.operations.image!({
                model: 'canvas',
                prompt: 'one pixel',
            });
            expect(image.images[0]?.data).toEqual(new Uint8Array(Buffer.from(png, 'base64')));
            expect(image.images[0]?.mediaType).toBe('image/png');
            await expect(
                provider.operations.embedding!({ model: 'vectors', values: ['hello'] })
            ).resolves.toMatchObject({ vectors: [[0.5, 1]] });
            expect(requests).toEqual([
                'https://gateway.fixture.invalid/v1/images/generations',
                'https://gateway.fixture.invalid/v1/embeddings',
            ]);
            expect(provider.getApiTargets().generationTarget).toBe(
                'https://gateway.fixture.invalid/v1/responses'
            );
        } finally {
            provider.dispose();
        }
    });

    it('user keeps a generic compatible connection unchanged when another connection uses the Magpie adapter', async () => {
        const requests: string[] = [];
        const io = host(async (input) => {
            requests.push(String(input));
            return Response.json({ data: [{ id: 'canvas', kind: 'image' }] });
        });
        const config = { apiEndpoint: 'https://gateway.fixture.invalid/v1' };
        const magpie = new MagpieProviderAdapter(config, io);
        const compatible = new OpenAICompatibleProviderAdapter(config, io);
        try {
            expect(await magpie.listModels()).toMatchObject([
                { id: 'canvas', capabilities: { operations: { image: {} } } },
            ]);
            expect(await compatible.listModels()).toEqual([{ id: 'canvas', name: 'canvas' }]);
            expect(requests).toEqual([
                'https://gateway.fixture.invalid/v1/models?kind=all',
                'https://gateway.fixture.invalid/v1/models',
            ]);
            expect(config).toEqual({ apiEndpoint: 'https://gateway.fixture.invalid/v1' });
        } finally {
            magpie.dispose();
            compatible.dispose();
        }
    });

    it('user sees no implicit endpoint when Magpie is unconfigured and no later request after disposal', async () => {
        const requests: string[] = [];
        const io = host(async (input) => {
            requests.push(String(input));
            return Response.json({ data: [] });
        });
        const empty = new MagpieProviderAdapter({ apiEndpoint: '' }, io);
        const disposed = new MagpieProviderAdapter(
            { apiEndpoint: 'https://gateway.fixture.invalid/v1' },
            io
        );
        try {
            await expect(empty.listModels()).rejects.toThrow('Provider base URL is empty');
            disposed.dispose();
            await expect(disposed.listModels()).rejects.toMatchObject({ name: 'AbortError' });
            expect(requests).toEqual([]);
        } finally {
            empty.dispose();
            disposed.dispose();
        }
    });
});
