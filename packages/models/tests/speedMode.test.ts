import { describe, expect, it } from 'vitest';

import { normalizeUpstreamModelCapabilities } from '../src/catalog/upstreamMetadata';
import type { AiProviderConfig, AiRequestOptions, ModelsHost } from '../src/contracts';
import { AnthropicProviderAdapter } from '../src/providers/anthropic';
import { OpenAIProviderAdapter } from '../src/providers/openai';

function createProvider(driver: 'openai' | 'anthropic', config: Partial<AiProviderConfig> = {}) {
    const requests: Record<string, unknown>[] = [];
    const endpoints = {
        openai: 'https://api.openai.com/v1',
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
    const provider =
        driver === 'openai'
            ? new OpenAIProviderAdapter(
                  { apiEndpoint: endpoints.openai, apiKey: 'fixture', ...config },
                  host
              )
            : new AnthropicProviderAdapter(
                  { apiEndpoint: endpoints.anthropic, apiKey: 'fixture', ...config },
                  host
              );
    return {
        provider,
        async request(input: Partial<AiRequestOptions> & { model: string }) {
            await provider.request({
                messages: [{ role: 'user', content: 'hello' }],
                ...input,
            });
            return requests.at(-1)!;
        },
    };
}

describe('given model-specific speed capabilities', () => {
    it('user sees Fast when the model manifest declares the priority service tier', () => {
        expect(
            normalizeUpstreamModelCapabilities({
                service_tiers: [{ id: 'priority', name: 'Fast' }],
            })
        ).toMatchObject({ speedModes: ['standard', 'fast'] });
    });

    it('user does not see Fast when the model manifest declares only Ultrafast', () => {
        expect(
            normalizeUpstreamModelCapabilities({
                service_tiers: [{ id: 'ultrafast', name: 'Ultrafast' }],
            })?.speedModes
        ).toBeUndefined();
    });

    it('user selects a verified OpenAI model then sees Standard and Fast modes', () => {
        const { provider } = createProvider('openai');

        expect(provider.getSpeedModes?.({ model: 'gpt-6.1-sol' })).toEqual(['standard', 'fast']);
        expect(provider.getSpeedModes?.({ model: 'gpt-5-chat-latest' })).toEqual(['standard']);
    });

    it('user selects a verified Anthropic model then sees Standard and Fast modes', () => {
        const { provider } = createProvider('anthropic');

        expect(provider.getSpeedModes?.({ model: 'claude-opus-5-5' })).toEqual([
            'standard',
            'fast',
        ]);
        expect(provider.getSpeedModes?.({ model: 'claude-opus-4-5' })).toEqual(['standard']);
    });

    it('user chooses Fast for OpenAI then sends the fast service tier', async () => {
        const { request } = createProvider('openai');

        expect(await request({ model: 'gpt-6.1-sol', speedMode: 'fast' })).toHaveProperty(
            'service_tier',
            'priority'
        );
    });

    it('user chooses Standard for a Fast-capable OpenAI model then explicitly selects the default tier', async () => {
        const { request } = createProvider('openai');

        expect(await request({ model: 'gpt-6.1-sol', speedMode: 'standard' })).toHaveProperty(
            'service_tier',
            'default'
        );
    });

    it('user selects Standard for an OpenAI model without Fast support then uses the ordinary request tier', async () => {
        const { request } = createProvider('openai');

        expect(
            await request({ model: 'gpt-5-chat-latest', speedMode: 'standard' })
        ).not.toHaveProperty('service_tier');
    });

    it.each([
        ['openai', 'gpt-5-chat-latest', 'service_tier'],
        ['anthropic', 'claude-opus-4-5', 'speed'],
    ] as const)(
        'user given a Fast conversation when switching to an unsupported %s model then sends no speed option',
        async (driver, model, field) => {
            const { request } = createProvider(driver);
            expect(await request({ model, speedMode: 'fast' })).not.toHaveProperty(field);
        }
    );

    it('user chooses Fast for Anthropic then sends the fast speed option', async () => {
        const { request } = createProvider('anthropic');

        expect(await request({ model: 'claude-opus-5-5', speedMode: 'fast' })).toHaveProperty(
            'speed',
            'fast'
        );
    });

    it('user chooses Standard for a Fast-capable Anthropic model then explicitly selects Standard', async () => {
        const { request } = createProvider('anthropic');

        expect(await request({ model: 'claude-opus-5-5', speedMode: 'standard' })).toHaveProperty(
            'speed',
            'standard'
        );
    });

    it('user uses an OpenAI-compatible gateway without a declaration then cannot enable Fast', async () => {
        const { provider } = createProvider('openai', {
            apiEndpoint: 'https://gateway.example/v1',
        });

        expect(provider.getSpeedModes?.({ model: 'gpt-6.1-sol' })).toEqual(['standard']);
    });
});
