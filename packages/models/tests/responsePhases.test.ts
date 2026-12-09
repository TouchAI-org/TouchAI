import { describe, expect, it } from 'vitest';

import type { ModelsHost } from '../src/contracts';
import { OpenAIProviderAdapter } from '../src/providers/openai';

describe('given a gateway serving the Responses protocol', () => {
    it.each(['early', 'late', 'absent'] as const)(
        'user receives a %s final-answer marker only when the gateway sends it',
        async (timing) => {
            let wire!: ReadableStreamDefaultController<Uint8Array>;
            const body = new ReadableStream<Uint8Array>({
                start: (controller) => {
                    wire = controller;
                },
            });
            const send = (event: Record<string, unknown>) => {
                wire.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
            };
            let endpoint: string | undefined;
            const host: ModelsHost = {
                fetch: async (input) => {
                    endpoint = String(input);
                    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
                },
                remoteRefs: {
                    read: async () => null,
                    touch: async () => undefined,
                    write: async () => undefined,
                },
            };
            const provider = new OpenAIProviderAdapter(
                { apiEndpoint: 'http://gateway.test/v1' },
                host
            );
            const stream = provider.stream({
                model: 'deepseek',
                messages: [{ role: 'user', content: 'Question' }],
            });
            try {
                send({
                    type: 'response.output_item.added',
                    output_index: 0,
                    item: {
                        type: 'message',
                        id: 'answer',
                        ...(timing === 'early' ? { phase: 'final_answer' } : {}),
                    },
                });
                send({
                    type: 'response.output_text.delta',
                    item_id: 'answer',
                    delta: 'First text',
                });

                const start = await stream.next();
                expect(endpoint).toBe('http://gateway.test/v1/responses');
                expect(start.value).toEqual({
                    content: '',
                    done: false,
                    textState: 'start',
                    ...(timing === 'early' ? { textPhase: 'final_answer' } : {}),
                });
                expect((await stream.next()).value).toEqual({ content: 'First text', done: false });

                send({
                    type: 'response.output_item.done',
                    output_index: 0,
                    item: {
                        type: 'message',
                        id: 'answer',
                        ...(timing !== 'absent' ? { phase: 'final_answer' } : {}),
                    },
                });
                expect((await stream.next()).value).toEqual({
                    content: '',
                    done: false,
                    textState: 'end',
                    ...(timing !== 'absent' ? { textPhase: 'final_answer' } : {}),
                });
            } finally {
                wire.close();
                provider.dispose();
                await stream.return();
            }
        }
    );
});
