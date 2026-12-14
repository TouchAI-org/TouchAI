import { describe, expect, it } from 'vitest';

import type { ModelsHost } from '../src/contracts';
import { AiError, requireModelOperation } from '../src/contracts';
import { AnthropicProviderAdapter } from '../src/providers/anthropic';
import { CohereProviderAdapter } from '../src/providers/cohere';
import { GoogleProviderAdapter } from '../src/providers/google';
import { OpenAIProviderAdapter } from '../src/providers/openai';
import { OpenAICompatibleProviderAdapter } from '../src/providers/openai-compatible';
import { TypeSafeProviderAdapter } from '../src/providers/typesafe';

const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE1sAAAAASUVORK5CYII=';

function host(fetch: typeof globalThis.fetch): ModelsHost {
    return {
        fetch,
        remoteRefs: {
            read: async () => null,
            touch: async () => undefined,
            write: async () => undefined,
        },
    };
}

describe('user invokes a typed model operation', () => {
    it.each([
        ['network failure', () => new TypeError('Failed to fetch'), 'NETWORK_ERROR', true],
        ['timeout', () => new Error('Body read timeout'), 'TIMEOUT', true],
        [
            'cancellation',
            () => new DOMException('Aborted', 'AbortError'),
            'REQUEST_CANCELLED',
            false,
        ],
    ] as const)(
        'user encounters a %s after successful headers and receives the transport error without an automatic retry',
        async (_case, cause, code, retryable) => {
            let sent = 0;
            const provider = new OpenAIProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid' },
                host(async () => {
                    if (++sent === 1)
                        return new Response(
                            new ReadableStream({
                                start(controller) {
                                    controller.error(cause());
                                },
                            }),
                            { status: 200, headers: { 'content-type': 'application/json' } }
                        );
                    return Response.json({ data: [{ index: 0, embedding: [1, 2] }] });
                })
            );
            try {
                const request = { model: 'embedding', values: ['text'] };
                const failure = await provider.operations.embedding!(request).catch(
                    (error: unknown) => error
                );
                expect(failure).toBeInstanceOf(AiError);
                expect(failure).toMatchObject({ code });
                expect((failure as AiError).isRetryable()).toBe(retryable);
                expect(sent).toBe(1);
                await expect(provider.operations.embedding!(request)).resolves.toMatchObject({
                    vectors: [[1, 2]],
                });
            } finally {
                provider.dispose();
            }
        }
    );

    it.each(['not JSON', '{"data":"malformed"}', 'Failed to fetch', '{"data":"network timeout"}'])(
        'user receives a non-retryable response error for a malformed successful payload %s',
        async (body) => {
            let sent = 0;
            const provider = new OpenAIProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid' },
                host(async () =>
                    ++sent === 1
                        ? new Response(body, { headers: { 'content-type': 'application/json' } })
                        : Response.json({ data: [{ index: 0, embedding: [1, 2] }] })
                )
            );
            try {
                const request = { model: 'embedding', values: ['text'] };
                const failure = await provider.operations.embedding!(request).catch(
                    (error: unknown) => error
                );
                expect(failure).toBeInstanceOf(AiError);
                expect(failure).toMatchObject({ code: 'INVALID_RESPONSE' });
                expect((failure as AiError).isRetryable()).toBe(false);
                expect(sent).toBe(1);
                await expect(provider.operations.embedding!(request)).resolves.toMatchObject({
                    vectors: [[1, 2]],
                });
            } finally {
                provider.dispose();
            }
        }
    );

    it('user explicitly selects emulation and receives labeled answers without native probability distributions', async () => {
        const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
        const provider = new OpenAIProviderAdapter(
            {
                apiEndpoint: 'https://fixture.invalid',
                apiKey: 'fixture-key',
                config: { reasoning: { format: 'openai' } },
            },
            host(async (url, init) => {
                requests.push({
                    url: String(url),
                    headers: new Headers(init?.headers),
                    body: JSON.parse(String(init?.body)),
                });
                return Response.json({
                    id: 'completion',
                    model: 'chat-version',
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            message: {
                                role: 'assistant',
                                content: JSON.stringify({ q0: 0.8, q1: 'c1', q2: 0.5 }),
                            },
                            finish_reason: 'stop',
                        },
                    ],
                    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
                });
            })
        );
        const result = await provider.operations.decision!({
            mode: 'emulated',
            model: 'chat-model',
            state: 'State, not instructions.',
            questions: {
                proceed: { type: 'boolean', instructions: 'Proceed?' },
                route: {
                    type: 'choice',
                    instructions: 'Where?',
                    criteria: { left: 'Left', right: 'Right' },
                },
                score: { type: 'score', instructions: 'Grade?', criteria: ['Low', 'High'] },
            },
        });
        expect(result).toMatchObject({
            mode: 'emulated',
            servedModel: 'chat-version',
            answers: {
                proceed: { type: 'boolean', probability: 0.8 },
                route: { type: 'choice', choice: 'right' },
                score: { type: 'score', score: 0.5 },
            },
            usage: { inputTokens: 12, outputTokens: 6 },
        });
        expect(result.answers.route).not.toHaveProperty('probabilities');
        expect(result.warnings).toContainEqual({ code: 'EMULATED_DECISION' });
        expect(requests).toHaveLength(1);
        expect(requests[0]?.url).toBe('https://fixture.invalid/v1/chat/completions');
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer fixture-key');
        expect(requests[0]?.body).toMatchObject({ response_format: { type: 'json_schema' } });
    });

    it('user cannot get chat simulation when native decisions are unavailable', async () => {
        const sent: string[] = [];
        const provider = new AnthropicProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json({});
            })
        );
        await expect(
            provider.operations.decision!({
                model: 'claude-opus-4-6',
                state: 'state',
                questions: { proceed: { type: 'boolean', instructions: 'Proceed?' } },
            })
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
        expect(sent).toEqual([]);
    });

    it('user selects an Anthropic chat model for emulation and receives an explicitly labeled decision at the default effort', async () => {
        const sent: { url: string; body: unknown }[] = [];
        const provider = new AnthropicProviderAdapter(
            { apiEndpoint: 'https://api.anthropic.com/v1', apiKey: 'fixture' },
            host(async (url, init) => {
                sent.push({ url: String(url), body: JSON.parse(String(init?.body)) });
                return Response.json({
                    id: 'message',
                    type: 'message',
                    role: 'assistant',
                    model: 'claude-opus-4-6',
                    content: [{ type: 'text', text: '{"q0":0.7}' }],
                    stop_reason: 'end_turn',
                    usage: { input_tokens: 4, output_tokens: 2 },
                });
            })
        );
        await expect(
            provider.operations.decision!({
                mode: 'emulated',
                model: 'claude-opus-4-6',
                state: 'state',
                questions: { proceed: { type: 'boolean', instructions: 'Proceed?' } },
            })
        ).resolves.toMatchObject({ mode: 'emulated', answers: { proceed: { probability: 0.7 } } });
        expect(sent).toEqual([
            {
                url: 'https://api.anthropic.com/v1/messages',
                body: expect.objectContaining({
                    thinking: expect.objectContaining({ type: 'adaptive' }),
                    output_config: expect.objectContaining({ effort: 'max' }),
                }),
            },
        ]);
    });

    it('user uses Responses emulation without enabling provider storage or changing the max default', async () => {
        const requests: unknown[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://api.openai.com/v1', apiKey: 'fixture' },
            host(async (_url, init) => {
                requests.push(JSON.parse(String(init?.body)));
                return Response.json({
                    id: 'response',
                    created_at: 1,
                    model: 'gpt-6-sol',
                    status: 'completed',
                    output: [
                        {
                            type: 'message',
                            id: 'message',
                            role: 'assistant',
                            content: [{ type: 'output_text', text: '{"q0":0.7}', annotations: [] }],
                        },
                    ],
                    usage: { input_tokens: 4, output_tokens: 2 },
                });
            })
        );
        await expect(
            provider.operations.decision!({
                mode: 'emulated',
                model: 'gpt-6-sol',
                state: 'state',
                questions: { proceed: { type: 'boolean', instructions: 'Proceed?' } },
            })
        ).resolves.toMatchObject({ mode: 'emulated', answers: { proceed: { probability: 0.7 } } });
        expect(requests).toEqual([
            expect.objectContaining({
                store: false,
                reasoning: expect.objectContaining({ effort: 'max' }),
            }),
        ]);
    });

    it('user cannot send unsupported box questions through emulation', async () => {
        const sent: string[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json({});
            })
        );
        await expect(
            provider.operations.decision!({
                mode: 'emulated',
                model: 'chat-model',
                state: 'state',
                questions: { box: { type: 'box', instructions: 'Locate' } },
            })
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
        expect(sent).toEqual([]);
    });

    it.each(['native', 'emulated'] as const)(
        'user sees a %s decision rate limit without retries or switching modes',
        async (mode) => {
            const sent: string[] = [];
            const provider = new OpenAIProviderAdapter(
                {
                    apiEndpoint: 'https://fixture.invalid',
                    config: { reasoning: { format: 'openai' } },
                },
                host(async (url) => {
                    sent.push(String(url));
                    return Response.json({ error: { message: 'Quota exceeded' } }, { status: 429 });
                })
            );
            await expect(
                provider.operations.decision!({
                    mode,
                    model: 'chat-model',
                    state: 'state',
                    questions: { proceed: { type: 'boolean', instructions: 'Proceed?' } },
                })
            ).rejects.toMatchObject({ code: 'RATE_LIMIT' });
            expect(sent).toEqual([
                `https://fixture.invalid/v1/${mode === 'native' ? 'decisions' : 'chat/completions'}`,
            ]);
        }
    );

    it('user cancels an emulated decision and the next request on the connection remains usable', async () => {
        const controller = new AbortController();
        let started!: () => void;
        const entered = new Promise<void>((resolve) => {
            started = resolve;
        });
        let first = true;
        const provider = new OpenAICompatibleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (_url, init) => {
                if (first) {
                    first = false;
                    return new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                            once: true,
                        });
                        started();
                    });
                }
                return Response.json({
                    id: 'completion',
                    model: 'chat-version',
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            message: { role: 'assistant', content: '{"q0":0.6}' },
                            finish_reason: 'stop',
                        },
                    ],
                });
            })
        );
        const request = {
            mode: 'emulated' as const,
            model: 'chat-model',
            state: 'state',
            questions: { proceed: { type: 'boolean' as const, instructions: 'Proceed?' } },
        };
        const cancelled = expect(
            provider.operations.decision!({ ...request, signal: controller.signal })
        ).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
        await entered;
        controller.abort();
        await cancelled;
        await expect(provider.operations.decision!(request)).resolves.toMatchObject({
            mode: 'emulated',
            answers: { proceed: { probability: 0.6 } },
        });
    });

    it('user receives a validation failure rather than invented answers when an emulated response is malformed', async () => {
        const sent: string[] = [];
        const provider = new OpenAICompatibleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json({
                    id: 'completion',
                    model: 'chat-version',
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            message: { role: 'assistant', content: '{"q0":2}' },
                            finish_reason: 'stop',
                        },
                    ],
                });
            })
        );
        await expect(
            provider.operations.decision!({
                mode: 'emulated',
                model: 'chat-model',
                state: 'state',
                questions: { proceed: { type: 'boolean', instructions: 'Proceed?' } },
            })
        ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
        expect(sent).toHaveLength(1);
    });

    it('user discovers every official model by default and can request language or image operations explicitly', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://api.openai.com', apiKey: 'fixture' },
            host(async () =>
                Response.json({
                    data: [
                        { id: 'gpt-6-luna' },
                        { id: 'text-embedding-3-small' },
                        { id: 'gpt-image-1' },
                        { id: 'future-unlisted-model' },
                    ],
                })
            )
        );
        const all = await provider.listModels();
        expect(all).toMatchObject([
            {
                id: 'gpt-6-luna',
                capabilities: {
                    operations: {
                        language: {},
                        decision: { questionTypes: ['boolean', 'choice', 'score'] },
                    },
                },
            },
            { id: 'text-embedding-3-small', capabilities: { operations: { embedding: {} } } },
            { id: 'gpt-image-1', capabilities: { operations: { image: {} } } },
            { id: 'future-unlisted-model' },
        ]);
        expect(all[3]?.capabilities?.operations).toBeUndefined();
        expect(
            (await provider.listModels({ operations: ['language', 'image'] })).map(({ id }) => id)
        ).toEqual(['gpt-6-luna', 'gpt-image-1']);
        expect(
            (await provider.listModels({ operations: ['embedding'] })).map(({ id }) => id)
        ).toEqual(['text-embedding-3-small']);
        expect(await provider.listModels({ operations: [] })).toEqual([]);
    });

    it('user keeps custom gateway models unknown rather than inheriting official capabilities from their names', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://gateway.example/v1' },
            host(async () =>
                Response.json({
                    data: [
                        { id: 'gpt-6-luna', context_window: 1000 },
                        { id: 'text-embedding-3-small' },
                    ],
                })
            )
        );
        expect(await provider.listModels()).toEqual([
            { id: 'gpt-6-luna', name: 'gpt-6-luna', capabilities: { contextLimit: 1000 } },
            { id: 'text-embedding-3-small', name: 'text-embedding-3-small' },
        ]);
    });

    it('user filters gateway models by explicit operations without guessing from names or image input modalities', async () => {
        const provider = new OpenAICompatibleProviderAdapter(
            { apiEndpoint: 'https://gateway.example/v1' },
            host(async () =>
                Response.json({
                    data: [
                        { id: 'chat', operations: { language: {} } },
                        { id: 'canvas', operations: { image: { imageModes: ['generate'] } } },
                        { id: 'vectors', operations: { embedding: { dimensions: [512] } } },
                        { id: 'rank', operations: { rerank: {} } },
                        { id: 'mixed', operations: { language: {}, embedding: {} } },
                        {
                            id: 'unknown',
                            modalities: { input: ['text', 'image'], output: ['text'] },
                        },
                        { id: 'gpt-image-1' },
                        { id: 'invalid', operations: { language: false } },
                    ],
                })
            )
        );
        expect((await provider.listModels()).map(({ id }) => id)).toEqual([
            'chat',
            'canvas',
            'vectors',
            'rank',
            'mixed',
            'unknown',
            'gpt-image-1',
            'invalid',
        ]);
        expect(await provider.listModels({ operations: ['image'] })).toEqual([
            {
                id: 'canvas',
                name: 'canvas',
                capabilities: { operations: { image: { imageModes: ['generate'] } } },
            },
        ]);
        expect(
            (await provider.listModels({ operations: ['language', 'image'] })).map(({ id }) => id)
        ).toEqual(['chat', 'canvas', 'mixed']);
        expect(
            (await provider.listModels({ operations: ['embedding', 'rerank'] })).map(({ id }) => id)
        ).toEqual(['vectors', 'rank', 'mixed']);
        expect(await provider.listModels({ operations: ['decision'] })).toEqual([]);
    });

    it('user keeps explicit operation declarations ahead of official catalog and generation-method defaults', async () => {
        const openai = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://api.openai.com/v1' },
            host(async () =>
                Response.json({ data: [{ id: 'gpt-image-1', operations: { language: {} } }] })
            )
        );
        const google = new GoogleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({
                    models: [
                        {
                            name: 'models/canvas',
                            supportedGenerationMethods: ['predict'],
                            operations: { image: {} },
                        },
                    ],
                })
            )
        );
        expect(await openai.listModels({ operations: ['language'] })).toMatchObject([
            { id: 'gpt-image-1', capabilities: { operations: { language: {} } } },
        ]);
        expect(await google.listModels({ operations: ['image'] })).toMatchObject([
            { id: 'canvas', capabilities: { operations: { image: {} } } },
        ]);
    });

    it('user discovers all Cohere models by default instead of applying an implicit rerank filter', async () => {
        const provider = new CohereProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({
                    models: [
                        { name: 'rank', endpoints: ['rerank'] },
                        { name: 'vectors', endpoints: ['embed'] },
                        { name: 'chat', endpoints: ['chat'] },
                    ],
                })
            )
        );
        expect((await provider.listModels()).map(({ id }) => id)).toEqual([
            'rank',
            'vectors',
            'chat',
        ]);
        expect((await provider.listModels({ operations: ['rerank'] })).map(({ id }) => id)).toEqual(
            ['rank']
        );
        expect(
            (await provider.listModels({ operations: ['embedding'] })).map(({ id }) => id)
        ).toEqual(['vectors']);
    });

    it.each([0, -1, 1.5])(
        'user cannot transmit an embedding with invalid dimensions %s',
        async (dimensions) => {
            const sent: string[] = [];
            const provider = new OpenAIProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid' },
                host(async (url) => {
                    sent.push(String(url));
                    return Response.json({});
                })
            );
            await expect(
                provider.operations.embedding!({ model: 'embedding', values: ['text'], dimensions })
            ).rejects.toMatchObject({ code: 'UNSUPPORTED_INPUT' });
            expect(sent).toEqual([]);
        }
    );

    it('user receives ordered vectors when embedding through the configured connection', async () => {
        const requests: { url: string; headers: Headers; body: unknown }[] = [];
        const provider = new OpenAIProviderAdapter(
            {
                apiEndpoint: 'https://fixture.invalid/gateway',
                apiKey: 'fixture-key',
                config: { headers: { 'x-fixture': 'configured' }, queryParams: { tenant: 'one' } },
            },
            host(async (url, init) => {
                requests.push({
                    url: String(url),
                    headers: new Headers(init?.headers),
                    body: JSON.parse(String(init?.body)),
                });
                return Response.json({
                    data: [
                        { embedding: [1, 0], index: 0 },
                        { embedding: [0, 1], index: 1 },
                    ],
                    model: 'embedding-version',
                    usage: { prompt_tokens: 4, total_tokens: 4 },
                });
            })
        );
        const result = await provider.operations.embedding!({
            model: 'embedding-model',
            values: ['first', 'second'],
            dimensions: 2,
        });
        expect(result.vectors).toEqual([
            [1, 0],
            [0, 1],
        ]);
        expect(result.dimensions).toBe(2);
        expect(requests[0]?.url).toBe('https://fixture.invalid/gateway/embeddings?tenant=one');
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer fixture-key');
        expect(requests[0]?.headers.get('x-fixture')).toBe('configured');
        expect(requests[0]?.body).toMatchObject({
            model: 'embedding-model',
            input: ['first', 'second'],
            dimensions: 2,
        });
    });

    it('user keeps input identity across UTF-8 bounded embedding batches without concurrent requests', async () => {
        const values = Array.from(
            { length: 6 },
            (_, index) => `${index}:${'\u4e2d'.repeat(20000)}`
        );
        const sent: string[][] = [];
        let pending = false;
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (_url, init) => {
                expect(pending).toBe(false);
                pending = true;
                const { input } = JSON.parse(String(init?.body)) as { input: string[] };
                expect(
                    input.reduce(
                        (bytes, value) => bytes + new TextEncoder().encode(value).length,
                        0
                    )
                ).toBeLessThanOrEqual(300000);
                sent.push(input);
                await Promise.resolve();
                pending = false;
                return Response.json({
                    data: input
                        .map((value, index) => ({
                            index,
                            embedding: [Number(value.split(':')[0])],
                        }))
                        .reverse(),
                });
            })
        );
        const result = await provider.operations.embedding!({
            model: 'text-embedding-3-small',
            values,
        });
        expect(sent.length).toBeGreaterThan(1);
        expect(sent.flat()).toEqual(values);
        expect(result.vectors).toEqual([[0], [1], [2], [3], [4], [5]]);
    });

    it('user gets an explicit failure when an embedding has the wrong dimension', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({ data: [{ embedding: [1], index: 0 }], usage: { prompt_tokens: 1 } })
            )
        );
        await expect(
            provider.operations.embedding!({ model: 'fixture', values: ['text'], dimensions: 2 })
        ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it('user sees embedding-only Google models when discovering available capabilities', async () => {
        const provider = new GoogleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({
                    models: [
                        {
                            name: 'models/embed-fixture',
                            supportedGenerationMethods: ['embedContent'],
                        },
                    ],
                })
            )
        );
        expect(await provider.listModels()).toEqual([
            expect.objectContaining({
                id: 'embed-fixture',
                capabilities: expect.objectContaining({ operations: { embedding: {} } }),
            }),
        ]);
    });

    it('user discovers the decision aliases exposed by a TypeSafe account', async () => {
        const provider = new TypeSafeProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (input) => {
                expect(String(input)).toBe('https://fixture.invalid/v1/models');
                return Response.json({
                    models: [
                        {
                            name: 'jev-latest',
                            description: 'Current alias',
                            release_date: '2026-10-14',
                        },
                    ],
                });
            })
        );
        expect(await provider.listModels()).toMatchObject([
            { id: 'jev-latest', capabilities: { operations: { decision: {} } } },
        ]);
        expect(await provider.listModels({ operations: ['image'] })).toEqual([]);
    });

    it('user sees an unsupported question error before sending a box question to Jev 1.13', async () => {
        const sent: string[] = [];
        const provider = new TypeSafeProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json({});
            })
        );
        await expect(
            provider.operations.decision!({
                model: 'jev-1.13.0',
                state: 'state',
                questions: { area: { type: 'box', instructions: 'Find the box' } },
            })
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
        expect(sent).toEqual([]);
    });

    it('user sends the retrieval purpose and output dimensions on the Google embedding API', async () => {
        const provider = new GoogleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
            host(async (_url, init) => {
                expect(JSON.parse(String(init?.body))).toMatchObject({
                    taskType: 'RETRIEVAL_QUERY',
                    outputDimensionality: 2,
                });
                return Response.json({ embedding: { values: [0.5, 1] } });
            })
        );
        expect(
            await provider.operations.embedding!({
                model: 'embedding',
                purpose: 'query',
                dimensions: 2,
                values: ['question'],
            })
        ).toMatchObject({ vectors: [[0.5, 1]], dimensions: 2 });
    });

    it('user replays a published assistant image in its original position through the bound Google connection', async () => {
        const asset = { key: 'private-key', name: 'answer.png', size: 3, mediaType: 'image/png' };
        const sent: string[] = [];
        const provider = new GoogleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
            {
                ...host(async (_url, init) => {
                    sent.push(String(init?.body));
                    return new Response('rejected', { status: 400 });
                }),
                resolveAssistantImage: async (reference, { model }) => {
                    expect(reference).toEqual(asset);
                    expect(model).toBe('gemini');
                    return { data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' };
                },
            }
        );
        await expect(
            provider.request({
                model: 'gemini',
                messages: [
                    {
                        role: 'assistant',
                        content: [
                            { type: 'text', text: 'first' },
                            {
                                type: 'asset',
                                asset,
                                providerOptions: { google: { thoughtSignature: 'fixture-sig' } },
                            },
                            { type: 'text', text: 'last' },
                        ],
                    },
                    { role: 'user', content: 'continue' },
                ],
            })
        ).rejects.toThrow();
        expect(JSON.parse(sent[0]!)).toMatchObject({
            contents: [
                {
                    role: 'model',
                    parts: [
                        { text: 'first' },
                        {
                            inlineData: { mimeType: 'image/png', data: 'AQID' },
                            thoughtSignature: 'fixture-sig',
                        },
                        { text: 'last' },
                    ],
                },
                { role: 'user' },
            ],
        });
        expect(sent[0]).not.toContain('private-key');
    });

    it('user replays a historical assistant image as a normalized preview through the next user turn for a non-Google model', async () => {
        const sent: string[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            {
                ...host(async (_url, init) => {
                    sent.push(String(init?.body));
                    return new Response('rejected', { status: 400 });
                }),
                resolveAssistantImage: async () => ({
                    data: new Uint8Array([1, 2, 3]),
                    mediaType: 'image/png',
                }),
            }
        );
        await expect(
            provider.request({
                model: 'model',
                messages: [
                    {
                        role: 'assistant',
                        content: [
                            {
                                type: 'asset',
                                asset: {
                                    key: 'key',
                                    name: 'image.jpg',
                                    mediaType: 'image/jpeg',
                                    size: 3,
                                },
                            },
                        ],
                    },
                    { role: 'user', content: 'what is in the image?' },
                ],
            })
        ).rejects.toThrow();
        expect(sent).toHaveLength(1);
        expect(sent[0]).toContain('data:image/png;base64,AQID');
        expect(sent[0]).toContain('what is in the image?');
        expect(sent[0]).toContain('[Previous assistant image]');
    });

    it('user keeps recent historical images inline and sends older ones as Read paths', async () => {
        const sent: string[] = [];
        const paths: string[] = [];
        let inlineCalls = 0;
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            {
                ...host(async (_url, init) => {
                    sent.push(String(init?.body));
                    return new Response('rejected', { status: 400 });
                }),
                resolveAssistantImage: async () => {
                    inlineCalls++;
                    return { data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' };
                },
                resolveAssistantImagePath: async (asset) => {
                    paths.push(asset.key);
                    return `/tmp/${asset.name}`;
                },
            }
        );
        const messages = Array.from({ length: 17 }, (_, index) => ({
            role: 'assistant' as const,
            content: [
                {
                    type: 'asset' as const,
                    asset: {
                        key: `key-${index}`,
                        name: `image-${index}.png`,
                        mediaType: 'image/png',
                        size: 3,
                    },
                },
                { type: 'text' as const, text: `draft ${index}` },
            ],
        }));
        await expect(
            provider.request({
                model: 'model',
                messages: [...messages, { role: 'user', content: 'what did I generate?' }],
            })
        ).rejects.toThrow();

        expect(inlineCalls).toBe(16);
        expect(paths).toEqual(['key-0']);
        expect(sent[0]).toContain(
            '[Historical generated image not inlined: image-0.png (image/png). Local path: /tmp/image-0.png.'
        );
        expect(sent[0]?.match(/data:image\/png;base64,AQID/g)).toHaveLength(16);
    });

    it('user reuses the same assistant image across history then still gets only sixteen inline previews', async () => {
        const sent: string[] = [];
        const paths: string[] = [];
        let inlineCalls = 0;
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            {
                ...host(async (_url, init) => {
                    sent.push(String(init?.body));
                    return new Response('rejected', { status: 400 });
                }),
                resolveAssistantImage: async () => {
                    inlineCalls++;
                    return { data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' };
                },
                resolveAssistantImagePath: async (asset) => {
                    paths.push(asset.key);
                    return `/tmp/${asset.name}`;
                },
            }
        );
        const asset = {
            key: 'shared-key',
            name: 'shared.png',
            mediaType: 'image/png',
            size: 3,
        };
        const messages = Array.from({ length: 17 }, (_, index) => ({
            role: 'assistant' as const,
            content: [
                { type: 'asset' as const, asset },
                { type: 'text' as const, text: `repeat ${index}` },
            ],
        }));

        await expect(
            provider.request({
                model: 'model',
                messages: [...messages, { role: 'user', content: 'summarize' }],
            })
        ).rejects.toThrow();

        expect(inlineCalls).toBe(16);
        expect(paths).toEqual(['shared-key']);
        expect(sent[0]?.match(/data:image\/png;base64,AQID/g)).toHaveLength(16);
        expect(
            sent[0]?.match(/\[Historical generated image not inlined: shared\.png/g)
        ).toHaveLength(1);
    });

    it('user receives native image bytes and a replay signature between streamed Gemini text parts', async () => {
        const provider = new GoogleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
            host(
                async () =>
                    new Response(
                        'data: ' +
                            JSON.stringify({
                                candidates: [
                                    {
                                        content: {
                                            role: 'model',
                                            parts: [
                                                { text: 'first' },
                                                {
                                                    inlineData: {
                                                        mimeType: 'image/png',
                                                        data: png,
                                                    },
                                                    thoughtSignature: 'signature',
                                                },
                                                { text: 'last' },
                                            ],
                                        },
                                        finishReason: 'STOP',
                                    },
                                ],
                            }) +
                            '\n\n',
                        { headers: { 'content-type': 'text/event-stream' } }
                    )
            )
        );
        const request = { model: 'gemini', messages: [{ role: 'user' as const, content: 'draw' }] };
        const parts = [];
        for await (const chunk of provider.stream({ ...request, acceptsMediaOutput: true })) {
            if (chunk.content) parts.push(chunk.content);
            if (chunk.media) parts.push(chunk.media);
        }
        expect(parts).toEqual([
            'first',
            expect.objectContaining({
                data: new Uint8Array(Buffer.from(png, 'base64')),
                providerOptions: { google: { thoughtSignature: 'signature' } },
            }),
            'last',
        ]);
        const response = await provider.request({ ...request, acceptsMediaOutput: true });
        expect(
            response.parts?.map((part) => (part.type === 'text' ? part.text : part.media.mediaType))
        ).toEqual(['first', 'image/png', 'last']);
        await expect(provider.request(request)).rejects.toMatchObject({
            code: 'UNSUPPORTED_OUTPUT',
        });
    });

    it('user cannot start an embedding after disposing its connection', async () => {
        let sent = false;
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => {
                sent = true;
                return Response.json({});
            })
        );
        provider.dispose();
        await expect(
            provider.operations.embedding!({ model: 'fixture', values: ['text'] })
        ).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
        expect(sent).toBe(false);
    });

    it('user keeps vector-to-input identity when an OpenAI-compatible response arrives out of order', async () => {
        const provider = new OpenAICompatibleProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({
                    data: [
                        { index: 1, embedding: [2, 0] },
                        { index: 0, embedding: [1, 0] },
                    ],
                })
            )
        );
        const result = await provider.operations.embedding!({
            model: 'embedding',
            values: ['first', 'second'],
        });
        expect(result.vectors).toEqual([
            [1, 0],
            [2, 0],
        ]);
        expect(result.usage.inputTokens).toBeUndefined();
        expect(result.servedModel).toBeUndefined();
    });

    it('user rejects duplicate embedding indexes instead of indexing the wrong document', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () =>
                Response.json({
                    data: [
                        { index: 0, embedding: [1] },
                        { index: 0, embedding: [2] },
                    ],
                })
            )
        );
        await expect(
            provider.operations.embedding!({ model: 'embedding', values: ['first', 'second'] })
        ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it('user receives native boolean decisions from Jev through the configured systemone endpoint', async () => {
        const requests: { url: string; body: unknown }[] = [];
        const provider = new TypeSafeProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url, init) => {
                requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
                return Response.json({
                    answers: { proceed: { type: 'noul', noul: 0.75 } },
                    usage: { input_tokens: 0, output_tokens: 1 },
                });
            })
        );
        const result = await provider.operations.decision!({
            model: 'jev-1.14.0',
            state: { status: 'ready' },
            questions: { proceed: { type: 'boolean', instructions: 'Ready to proceed?' } },
        });
        expect(requests[0]).toMatchObject({
            url: 'https://fixture.invalid/v1/systemone',
            body: { model: 'jev-1.14.0', questions: { proceed: { type: 'noul' } } },
        });
        expect(result).toMatchObject({
            mode: 'native',
            answers: { proceed: { type: 'boolean', probability: 0.75 } },
            usage: { inputTokens: 0, outputTokens: 1 },
        });
        expect(result.servedModel).toBeUndefined();
        expect(provider.operations.language).toBeUndefined();
        expect(() => requireModelOperation(provider, 'language')).toThrow('UNSUPPORTED_OPERATION');
    });

    it('user sees decision refusal as a typed error rather than a false boolean', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => Response.json({ answers: [{ type: 'refusal', name: 'safe' }] }))
        );
        await expect(
            provider.operations.decision!({
                model: 'decision',
                state: 'input',
                questions: { safe: { type: 'boolean', instructions: 'Classify' } },
            })
        ).rejects.toMatchObject({ code: 'DECISION_REFUSED', details: { questionIds: ['safe'] } });
    });

    it('user receives native OpenAI answers by question ID when mixed state and question types share a request', async () => {
        const requests: { url: string; headers: Headers; body: unknown }[] = [];
        const provider = new OpenAIProviderAdapter(
            {
                apiEndpoint: 'https://fixture.invalid/gateway',
                apiKey: 'decision-key',
                config: { headers: { 'x-tenant': 'one' }, queryParams: { tenant: 'one' } },
            },
            host(async (url, init) => {
                requests.push({
                    url: String(url),
                    headers: new Headers(init?.headers),
                    body: JSON.parse(String(init?.body)),
                });
                return Response.json({
                    model: 'decision-served',
                    answers: [
                        {
                            type: 'score',
                            name: 'quality',
                            score: 1.75,
                            probabilities: [
                                { value: 0, probability: 0 },
                                { value: 1, probability: 0.25 },
                                { value: 2, probability: 0.75 },
                            ],
                        },
                        { type: 'predicate', name: 'safe', probability: 0.9 },
                        {
                            type: 'choice',
                            name: 'route',
                            choice: 'accept',
                            confidence: 0.8,
                            probabilities: [
                                { value: 'accept', probability: 0.8 },
                                { value: 'reject', probability: 0.2 },
                            ],
                        },
                    ],
                    usage: { input_tokens: 12, output_tokens: 3 },
                });
            })
        );
        const result = await provider.operations.decision!({
            model: 'decision-requested',
            state: [
                { type: 'text', text: 'Evaluate this image' },
                { type: 'json', value: { source: 'user' } },
                { type: 'file', mediaType: 'image/png', data: Buffer.from(png, 'base64') },
            ],
            questions: {
                safe: { type: 'boolean', instructions: 'Is it safe?' },
                route: {
                    type: 'choice',
                    instructions: 'Select the route',
                    criteria: { accept: 'Allowed', reject: null },
                },
                quality: {
                    type: 'score',
                    instructions: 'Rate quality',
                    criteria: ['Poor', 'Acceptable', 'Good'],
                },
            },
            providerOptions: { openai: { safetyIdentifier: 'fixture-user' } },
        });
        expect(requests.map(({ url }) => url)).toEqual([
            'https://fixture.invalid/gateway/decisions?tenant=one',
        ]);
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer decision-key');
        expect(requests[0]?.headers.get('x-tenant')).toBe('one');
        expect(requests[0]?.body).toMatchObject({
            model: 'decision-requested',
            safety_identifier: 'fixture-user',
            input: [
                {
                    role: 'user',
                    content: [
                        { type: 'input_text', text: 'Evaluate this image' },
                        { type: 'input_json', data: { source: 'user' } },
                        { type: 'input_image', image_url: `data:image/png;base64,${png}` },
                    ],
                },
            ],
            questions: [
                { type: 'predicate', name: 'safe' },
                {
                    type: 'choice',
                    name: 'route',
                    choices: [{ value: 'accept', description: 'Allowed' }, { value: 'reject' }],
                },
                {
                    type: 'score',
                    name: 'quality',
                    levels: [
                        { label: '0', description: 'Poor' },
                        { label: '1', description: 'Acceptable' },
                        { label: '2', description: 'Good' },
                    ],
                },
            ],
        });
        expect(result).toMatchObject({
            requestedModel: 'decision-requested',
            servedModel: 'decision-served',
            mode: 'native',
            answers: {
                safe: { type: 'boolean', probability: 0.9 },
                route: {
                    type: 'choice',
                    choice: 'accept',
                    probabilities: { accept: 0.8, reject: 0.2 },
                },
                quality: { type: 'score', score: 1.75, probabilities: { 0: 0, 1: 0.25, 2: 0.75 } },
            },
            usage: { inputTokens: 12, outputTokens: 3 },
            providerMetadata: { openai: { confidence: { route: 0.8 } } },
        });
    });

    it('user gets an unsupported error before sending a box question to OpenAI instead of a chat fallback', async () => {
        const sent: string[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json({});
            })
        );
        await expect(
            provider.operations.decision!({
                model: 'decision',
                state: 'input',
                questions: { area: { type: 'box', instructions: 'Locate the subject' } },
            })
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
        expect(sent).toEqual([]);
    });

    it.each([
        ['missing', []],
        ['unknown', [{ type: 'predicate', name: 'other', probability: 0.5 }]],
        [
            'duplicate',
            [
                { type: 'predicate', name: 'safe', probability: 0.5 },
                { type: 'predicate', name: 'safe', probability: 0.5 },
            ],
        ],
    ])(
        'user rejects %s OpenAI question identities without retrying or falling back to chat',
        async (_case, answers) => {
            const sent: string[] = [];
            const provider = new OpenAIProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid' },
                host(async (url) => {
                    sent.push(String(url));
                    return Response.json({ answers });
                })
            );
            await expect(
                provider.operations.decision!({
                    model: 'decision',
                    state: 'input',
                    questions: { safe: { type: 'boolean', instructions: 'Classify' } },
                })
            ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
            expect(sent).toEqual(['https://fixture.invalid/v1/decisions']);
        }
    );

    it('user can cancel one native decision while another request on the same connection completes', async () => {
        const controller = new AbortController();
        let started!: () => void;
        const requestStarted = new Promise<void>((resolve) => {
            started = resolve;
        });
        const sent: string[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url, init) => {
                sent.push(String(url));
                if (sent.length === 1) {
                    return new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
                            once: true,
                        });
                        started();
                    });
                }
                return Response.json({
                    answers: [{ type: 'predicate', name: 'safe', probability: 0.8 }],
                });
            })
        );
        const request = {
            model: 'decision',
            state: 'input',
            questions: { safe: { type: 'boolean' as const, instructions: 'Classify' } },
        };
        const cancelled = expect(
            provider.operations.decision!({ ...request, signal: controller.signal })
        ).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
        await requestStarted;
        const surviving = provider.operations.decision!(request);
        controller.abort();
        await cancelled;
        await expect(surviving).resolves.toMatchObject({
            mode: 'native',
            answers: { safe: { probability: 0.8 } },
        });
        expect(sent).toEqual([
            'https://fixture.invalid/v1/decisions',
            'https://fixture.invalid/v1/decisions',
        ]);
    });

    it('user sees a native decision rate limit without an automatic billed retry', async () => {
        const sent: string[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async (url) => {
                sent.push(String(url));
                return Response.json(
                    { error: { message: 'Decision quota exceeded' } },
                    { status: 429 }
                );
            })
        );
        await expect(
            provider.operations.decision!({
                model: 'decision',
                state: 'input',
                questions: { safe: { type: 'boolean', instructions: 'Classify' } },
            })
        ).rejects.toMatchObject({ code: 'RATE_LIMIT', message: 'Decision quota exceeded' });
        expect(sent).toEqual(['https://fixture.invalid/v1/decisions']);
    });

    it.each([undefined, null])(
        'user receives a Google reply when URL retrieval status is %s',
        async (status) => {
            const provider = new GoogleProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid', apiKey: 'fixture' },
                host(
                    async () =>
                        new Response(
                            `data: ${JSON.stringify({
                                candidates: [
                                    {
                                        content: {
                                            role: 'model',
                                            parts: [{ text: 'The page is available' }],
                                        },
                                        urlContextMetadata: {
                                            urlMetadata: [
                                                {
                                                    retrievedUrl: 'https://example.com',
                                                    urlRetrievalStatus: status,
                                                },
                                            ],
                                        },
                                        finishReason: 'STOP',
                                    },
                                ],
                            })}\n\n`,
                            { headers: { 'content-type': 'text/event-stream' } }
                        )
                )
            );
            await expect(
                provider.request({
                    model: 'gemini',
                    messages: [{ role: 'user', content: 'Summarize the page' }],
                })
            ).resolves.toMatchObject({ content: 'The page is available', finishReason: 'stop' });
        }
    );

    it('user sees invalid decision probabilities as response errors without retrying', async () => {
        const sent: unknown[] = [];
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => {
                sent.push('request');
                return Response.json({
                    answers: [{ type: 'predicate', name: 'safe', probability: 2 }],
                });
            })
        );
        await expect(
            provider.operations.decision!({
                model: 'decision',
                state: 'input',
                questions: { safe: { type: 'boolean', instructions: 'Classify' } },
            })
        ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
        expect(sent).toHaveLength(1);
    });

    it('user receives original generated bytes without resizing through the image operation', async () => {
        const provider = new OpenAIProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => Response.json({ data: [{ b64_json: png }] }))
        );
        const result = await provider.operations.image!({
            model: 'gpt-image-1',
            prompt: 'one pixel',
        });
        expect(result.images[0]?.data).toEqual(new Uint8Array(Buffer.from(png, 'base64')));
        expect(result.images[0]?.mediaType).toBe('image/png');
        expect(result.usage.images).toBe(1);
        expect(result.servedModel).toBeUndefined();
    });

    it('user keeps connection credentials on the API origin when an image comes from a CDN', async () => {
        const api = 'https://fixture.example/v1/images/generations?tenant=private';
        const cdn = 'https://images.example/output.png?signature=asset';
        const requests: { url: string; headers: Headers }[] = [];
        const provider = new OpenAICompatibleProviderAdapter(
            {
                apiEndpoint: 'https://fixture.example',
                apiKey: 'fixture-key',
                config: {
                    headers: { 'x-tenant-key': 'private' },
                    queryParams: { tenant: 'private' },
                },
            },
            host(async (input, init) => {
                requests.push({ url: String(input), headers: new Headers(init?.headers) });
                return requests.length === 1
                    ? Response.json({ data: [{ url: cdn }] })
                    : new Response(Buffer.from(png, 'base64'));
            })
        );
        const result = await provider.operations.image!({ model: 'image', prompt: 'draw' });
        expect(requests.map(({ url }) => url)).toEqual([api, cdn]);
        expect(requests[0]?.headers.get('authorization')).toBe('Bearer fixture-key');
        expect(requests[0]?.headers.get('x-tenant-key')).toBe('private');
        expect(requests[1]?.headers.has('authorization')).toBe(false);
        expect(requests[1]?.headers.has('x-tenant-key')).toBe(false);
        expect(result.images[0]?.data).toEqual(new Uint8Array(Buffer.from(png, 'base64')));
    });

    it('user receives reranked stable document IDs rather than trusting provider order', async () => {
        const provider = new CohereProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => Response.json({ results: [{ index: 1, relevance_score: 0.9 }] }))
        );
        expect(
            await provider.operations.rerank!({
                model: 'rerank',
                query: 'second',
                documents: [
                    { id: 'one', text: 'first' },
                    { id: 'two', text: 'second' },
                ],
                topN: 1,
            })
        ).toMatchObject({ scoreKind: 'relevance', ranking: [{ id: 'two', index: 1, score: 0.9 }] });
    });

    it.each(['reorder documents', 'edit records', 'remove documents', 'change the result limit'])(
        'user can %s while reranking and scores retain the original document identities',
        async (change) => {
            const documents = [
                { id: 'one', text: 'first' },
                { id: 'two', text: 'second' },
            ];
            const request = { model: 'rerank', query: 'second', documents, topN: 2 };
            const submitted: unknown[] = [];
            const provider = new CohereProviderAdapter(
                { apiEndpoint: 'https://fixture.invalid' },
                host(async (_url, init) => {
                    submitted.push(JSON.parse(String(init?.body)));
                    if (change === 'reorder documents') documents.reverse();
                    else if (change === 'edit records') {
                        documents[1]!.id = 'replacement';
                        documents[1]!.text = 'different text';
                    } else if (change === 'remove documents') documents.splice(0);
                    else request.topN = 0;
                    return Response.json({ results: [{ index: 1, relevance_score: 0.9 }] });
                })
            );
            try {
                await expect(provider.operations.rerank!(request)).resolves.toMatchObject({
                    ranking: [{ id: 'two', index: 1, score: 0.9 }],
                });
                expect(submitted).toEqual([
                    expect.objectContaining({ documents: ['first', 'second'], top_n: 2 }),
                ]);
            } finally {
                provider.dispose();
            }
        }
    );

    it('user rejects invalid rerank indexes before consuming a ranking', async () => {
        const provider = new CohereProviderAdapter(
            { apiEndpoint: 'https://fixture.invalid' },
            host(async () => Response.json({ results: [{ index: 8, relevance_score: 0.9 }] }))
        );
        await expect(
            provider.operations.rerank!({
                model: 'rerank',
                query: 'query',
                documents: [{ id: 'one', text: 'first' }],
            })
        ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });
});
