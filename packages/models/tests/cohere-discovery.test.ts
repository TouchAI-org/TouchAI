import { describe, expect, it } from 'vitest';

import type { ModelsHost } from '../src/contracts';
import { CohereProviderAdapter } from '../src/providers/cohere';

function connection(fetch: ModelsHost['fetch']) {
    return new CohereProviderAdapter(
        {
            apiEndpoint: 'https://fixture.invalid',
            apiKey: 'fixture-key',
            config: { headers: { 'x-tenant': 'one' }, queryParams: { tenant: 'one' } },
        },
        {
            fetch,
            remoteRefs: { read: async () => null, write: async () => {}, touch: async () => {} },
        }
    );
}

describe('given a paginated Cohere model catalog', () => {
    it.each([undefined, null])(
        'user discovers every model when the last page has token %s and all pages retain connection settings',
        async (lastToken) => {
            const requests: { url: URL; headers: Headers }[] = [];
            const token = 'next/page + ?';
            const provider = connection(async (input, init) => {
                const url = new URL(String(input));
                requests.push({ url, headers: new Headers(init?.headers) });
                if (url.searchParams.get('page_token') === token)
                    return Response.json({
                        models: [{ name: 'rerank-second', endpoints: ['rerank'] }],
                        next_page_token: lastToken,
                    });
                return Response.json({
                    models: [
                        { name: 'rerank-first', endpoints: ['rerank'] },
                        { name: 'chat-only', endpoints: ['chat'] },
                    ],
                    next_page_token: token,
                });
            });
            try {
                expect(await provider.listModels()).toEqual([
                    {
                        id: 'rerank-first',
                        name: 'rerank-first',
                        capabilities: { operations: { rerank: {} } },
                    },
                    {
                        id: 'chat-only',
                        name: 'chat-only',
                        capabilities: { operations: { language: {} } },
                    },
                    {
                        id: 'rerank-second',
                        name: 'rerank-second',
                        capabilities: { operations: { rerank: {} } },
                    },
                ]);
                expect(requests.map(({ url }) => url.searchParams.get('page_token'))).toEqual([
                    null,
                    token,
                ]);
                for (const { url, headers } of requests) {
                    expect(url.origin + url.pathname).toBe('https://fixture.invalid/v1/models');
                    expect(url.searchParams.get('endpoint')).toBeNull();
                    expect(url.searchParams.get('tenant')).toBe('one');
                    expect(headers.get('authorization')).toBe('Bearer fixture-key');
                    expect(headers.get('x-tenant')).toBe('one');
                }
            } finally {
                provider.dispose();
            }
        }
    );

    it('user sees a catalog failure rather than a partial list when the next page is malformed', async () => {
        const provider = connection(async (input) =>
            new URL(String(input)).searchParams.has('page_token')
                ? Response.json({ models: 'malformed' })
                : Response.json({
                      models: [{ name: 'rerank-first', endpoints: ['rerank'] }],
                      next_page_token: 'next',
                  })
        );
        try {
            await expect(provider.listModels()).rejects.toThrow();
        } finally {
            provider.dispose();
        }
    });

    it('user receives an explicit catalog error when page tokens cycle rather than hanging or accepting duplicates', async () => {
        let requests = 0;
        const provider = connection(async () => {
            if (++requests > 2) throw new Error('Unexpected repeated page request');
            return Response.json({
                models: [{ name: 'rerank-first', endpoints: ['rerank'] }],
                next_page_token: 'cycle',
            });
        });
        try {
            await expect(provider.listModels()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
            expect(requests).toBe(2);
        } finally {
            provider.dispose();
        }
    });

    it('user disposes a connection during discovery and no later page is fetched or published', async () => {
        let requests = 0;
        const provider = connection(async () => {
            requests++;
            provider.dispose();
            return Response.json({
                models: [{ name: 'rerank-first', endpoints: ['rerank'] }],
                next_page_token: 'next',
            });
        });
        await expect(provider.listModels()).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
        expect(requests).toBe(1);
    });
});
