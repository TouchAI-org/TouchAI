import { describe, expect, it } from 'vitest';

import type { AiProviderConfig, AiRequestOptions, ModelsHost } from '../src/contracts';
import { AnthropicProviderAdapter } from '../src/providers/anthropic';
import { GoogleProviderAdapter } from '../src/providers/google';
import { OpenAIProviderAdapter } from '../src/providers/openai';

function wire(driver: 'openai' | 'google' | 'anthropic', config?: Partial<AiProviderConfig>) {
    const requests: Record<string, unknown>[] = [];
    const endpoints = {
        openai: 'https://api.openai.com/v1',
        google: 'https://generativelanguage.googleapis.com',
        anthropic: 'https://api.anthropic.com/v1',
    };
    const host: ModelsHost = {
        fetch: async (_, init) => {
            requests.push(JSON.parse(String(init?.body)));
            if (driver === 'anthropic')
                return new Response(
                    [
                        {
                            type: 'message_start',
                            message: {
                                id: 'fixture',
                                type: 'message',
                                role: 'assistant',
                                model: 'fixture',
                                content: [],
                                usage: { input_tokens: 1, output_tokens: 0 },
                            },
                        },
                        {
                            type: 'message_delta',
                            delta: { stop_reason: 'end_turn', stop_sequence: null },
                            usage: { output_tokens: 0 },
                        },
                        { type: 'message_stop' },
                    ]
                        .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
                        .join(''),
                    { headers: { 'content-type': 'text/event-stream' } }
                );
            return new Response('', { headers: { 'content-type': 'text/event-stream' } });
        },
        remoteRefs: { read: async () => null, write: async () => {}, touch: async () => {} },
    };
    const Constructor = {
        openai: OpenAIProviderAdapter,
        google: GoogleProviderAdapter,
        anthropic: AnthropicProviderAdapter,
    }[driver];
    const provider = new Constructor(
        { apiEndpoint: endpoints[driver], apiKey: 'fixture', ...config },
        host
    );
    return async (input: Partial<AiRequestOptions> & { model: string }) => {
        await provider.request({ messages: [{ role: 'user', content: 'hello' }], ...input });
        return requests.at(-1)!;
    };
}

describe('given official SDK reasoning with explicit TouchAI cost limits', () => {
    it.each(['gpt-6-sol', 'gpt-6-luna'])(
        'user enables tools with %s and Chat Completions disables reasoning without changing tool-free or Responses requests',
        async (model) => {
            const tools: NonNullable<AiRequestOptions['tools']> = [
                {
                    name: 'read',
                    description: 'Read a document',
                    input_schema: { type: 'object', properties: {} },
                },
            ];
            const chat = wire('openai', { config: { reasoning: { format: 'openai' } } });
            expect(await chat({ model, tools, reasoningLevel: 'high' })).toMatchObject({
                reasoning_effort: 'none',
                tools: [{ type: 'function', function: { name: 'read' } }],
            });
            expect((await chat({ model, reasoningLevel: 'high' })).reasoning_effort).toBe('high');
            expect(await wire('openai')({ model, tools, reasoningLevel: 'high' })).toMatchObject({
                store: false,
                reasoning: { effort: 'high' },
                tools: [{ type: 'function', name: 'read' }],
            });
        }
    );

    it('user requests an unsupported intermediate effort and the official model rounds down without changing the max default', async () => {
        const request = wire('openai', { config: { reasoning: { format: 'openai' } } });
        expect((await request({ model: 'gpt-6-sol' })).reasoning_effort).toBe('xhigh');
        const responses = wire('openai');
        expect((await responses({ model: 'gpt-6-sol' })).reasoning).toMatchObject({
            effort: 'max',
        });
    });

    it('user keeps stateless encrypted reasoning replay when the SDK chooses the effort', async () => {
        expect(await wire('openai')({ model: 'gpt-6-sol', reasoningLevel: 'high' })).toMatchObject({
            store: false,
            reasoning: { effort: 'high', summary: 'auto' },
            include: ['reasoning.encrypted_content'],
        });
    });

    it.each(['https://api.openai.com/v1', 'https://gateway.example/v1'])(
        'user keeps a non-reasoning Responses request stateless when using %s',
        async (apiEndpoint) => {
            const sent = await wire('openai', { apiEndpoint })({
                model: 'gpt-6-sol',
                supportsReasoning: false,
            });
            expect(sent).toHaveProperty('store', false);
            expect(sent).not.toHaveProperty('reasoning');
        }
    );

    it('user keeps explicit gateway ultra and passthrough values instead of official clamping', async () => {
        const request = wire('openai', {
            apiEndpoint: 'https://gateway.example/v1',
            config: { reasoning: { mode: 'passthrough' } },
        });
        expect(
            (await request({ model: 'custom', reasoningLevel: 'ultra' })).reasoning
        ).toMatchObject({ effort: 'ultra' });
    });

    it('user receives a configuration error for unsupported official ultra instead of a silent downgrade', async () => {
        await expect(
            wire('openai')({ model: 'gpt-6-sol', reasoningLevel: 'ultra' })
        ).rejects.toMatchObject({ code: 'UNSUPPORTED_INPUT' });
    });

    it('user requests an intermediate adaptive effort and receives the lower supported level with no token budget added', async () => {
        const sent = await wire('anthropic')({
            model: 'claude-opus-4-6',
            reasoningLevel: 'xhigh',
            maxOutputTokens: 4096,
        });
        expect(sent).toMatchObject({
            thinking: { type: 'adaptive' },
            output_config: { effort: 'high' },
            max_tokens: 4096,
        });
        expect(sent.thinking).not.toHaveProperty('budget_tokens');
    });

    it('user keeps the inclusive output ceiling on legacy budget reasoning', async () => {
        const sent = await wire('anthropic')({
            model: 'claude-opus-4-5',
            supportsReasoning: true,
            reasoningOptions: [{ type: 'toggle' }],
            maxOutputTokens: 4096,
        });
        expect(sent).toMatchObject({
            thinking: { type: 'enabled', budget_tokens: 3072 },
            max_tokens: 4096,
        });
    });

    it('user receives an official Google effort rather than the unsupported local budget-off encoding', async () => {
        const sent = await wire('google')({
            model: 'gemini-3.1-pro-preview',
            reasoningLevel: 'off',
            reasoningOptions: [{ type: 'toggle' }],
        });
        expect(sent).toMatchObject({
            generationConfig: { thinkingConfig: { thinkingLevel: 'low', includeThoughts: false } },
        });
    });

    it('user keeps the fixed Google budget instead of silently switching max to a percentage', async () => {
        const sent = await wire('google')({
            model: 'gemini-2.5-pro',
            supportsReasoning: true,
            reasoningOptions: [{ type: 'toggle' }],
        });
        expect(sent).toMatchObject({
            generationConfig: { thinkingConfig: { thinkingBudget: 16384, includeThoughts: true } },
        });
    });

    it('user keeps an explicitly disabled configuration free of portable reasoning overrides', async () => {
        const sent = await wire('openai', { config: { reasoning: { mode: 'off' } } })({
            model: 'gpt-6-sol',
        });
        expect(sent).not.toHaveProperty('reasoning');
    });
});
