import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ModelsHost } from '../src/contracts';
import { OpenAICompatibleProviderAdapter } from '../src/providers/openai-compatible';

let aggregate: PropertyDescriptor | undefined;
beforeEach(() => {
    aggregate = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined });
});
afterEach(() => {
    if (aggregate) Object.defineProperty(AbortSignal, 'any', aggregate);
    else Reflect.deleteProperty(AbortSignal, 'any');
});

function connection(fetch: typeof globalThis.fetch) {
    const host: ModelsHost = {
        fetch,
        remoteRefs: {
            read: async () => null,
            touch: async () => undefined,
            write: async () => undefined,
        },
    };
    return new OpenAICompatibleProviderAdapter({ apiEndpoint: 'https://fixture.invalid' }, host);
}

function answer(text: string) {
    return new Response(
        `data: ${JSON.stringify({
            id: 'answer',
            model: 'fixture-model',
            created: 1,
            choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }],
        })}\n\ndata: [DONE]\n\n`,
        { headers: { 'content-type': 'text/event-stream' } }
    );
}

const request = { model: 'fixture-model', messages: [{ role: 'user' as const, content: 'Hello' }] };

describe('given a supported browser without native signal aggregation', () => {
    it('user cancels before admission and no request reaches the provider', async () => {
        const caller = new AbortController();
        caller.abort();
        const requests: string[] = [];
        const provider = connection(async (url) => {
            requests.push(String(url));
            return answer('Unexpected');
        });
        try {
            await expect(
                provider.request({ ...request, signal: caller.signal })
            ).rejects.toMatchObject({
                code: 'REQUEST_CANCELLED',
            });
            expect(requests).toEqual([]);
        } finally {
            provider.dispose();
        }
    });

    it('user has native browser aggregation and model requests leave it unchanged', async () => {
        Object.defineProperty(AbortSignal, 'any', aggregate!);
        const original = AbortSignal.any;
        const provider = connection(async () => answer('Native answer'));
        try {
            expect((await provider.request(request)).content).toBe('Native answer');
            expect(AbortSignal.any).toBe(original);
        } finally {
            provider.dispose();
        }
    });

    it('user receives successive model answers and each completed request releases its network lifetime', async () => {
        const signals: AbortSignal[] = [];
        const provider = connection(async (_, init) => {
            signals.push(init!.signal!);
            return answer('Compatible answer');
        });
        try {
            expect((await provider.request(request)).content).toBe('Compatible answer');
            expect((await provider.request(request)).content).toBe('Compatible answer');
            expect(signals).toHaveLength(2);
            expect(signals.every((signal) => signal.aborted)).toBe(true);
        } finally {
            provider.dispose();
        }
    });

    it('user cancels one waiting request and the next call remains usable', async () => {
        const caller = new AbortController();
        let started!: () => void;
        const admitted = new Promise<void>((resolve) => (started = resolve));
        let cancelled = false;
        const provider = connection(async (_, init) => {
            if (cancelled) return answer('Recovered');
            started();
            return new Promise<Response>((_, reject) => {
                const abort = () => {
                    cancelled = true;
                    reject(init!.signal!.reason);
                };
                if (init?.signal?.aborted) abort();
                else init?.signal?.addEventListener('abort', abort, { once: true });
            });
        });
        try {
            const pending = provider.request({ ...request, signal: caller.signal });
            const rejected = expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
            await admitted;
            caller.abort();
            await rejected;
            expect(cancelled).toBe(true);
            expect((await provider.request(request)).content).toBe('Recovered');
        } finally {
            provider.dispose();
        }
    });

    it('user selects explicit simulated decisions and receives validated labeled answers', async () => {
        const provider = connection(async () =>
            Response.json({
                id: 'answer',
                model: 'fixture-model',
                created: 1,
                choices: [
                    {
                        index: 0,
                        message: { role: 'assistant', content: '{"q0":0.75}' },
                        finish_reason: 'stop',
                    },
                ],
            })
        );
        try {
            expect(
                await provider.operations.decision!({
                    model: 'fixture-model',
                    mode: 'emulated',
                    state: 'ready',
                    questions: { ready: { type: 'boolean', instructions: 'Ready?' } },
                })
            ).toMatchObject({
                mode: 'emulated',
                answers: { ready: { type: 'boolean', probability: 0.75 } },
                warnings: expect.arrayContaining([{ code: 'EMULATED_DECISION' }]),
            });
        } finally {
            provider.dispose();
        }
    });
});
