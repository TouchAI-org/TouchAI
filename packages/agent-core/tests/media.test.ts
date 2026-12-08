import { createAgent } from '@touchai/agent-core';
import { AgentError, type AgentEvent } from '@touchai/agent-core/contracts';
import type { AiStreamChunk } from '@touchai/models/contracts';
import { describe, expect, it } from 'vitest';

import { deferred, fixtureHost } from './fixtures';

const asset = { key: 'opaque-image', mediaType: 'image/png', name: 'result.png', size: 3 };
const image: AiStreamChunk = {
    content: '',
    done: false,
    media: { id: 'image-one', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) },
};

describe('user receives native image output', () => {
    it('user keeps text and image order when a host publishes the image', async () => {
        const fixture = fixtureHost({
            prepare: () => ({ media: { publish: async () => asset } }),
            stream: async function* () {
                yield { content: 'before', done: false };
                yield image;
                yield { content: 'after', done: false };
                yield { content: '', done: true };
            },
        });
        const agent = createAgent(fixture.host);
        try {
            await agent.start({ prompt: 'illustrate' }).completion;
            expect(fixture.store.terminals[0]?.outputParts).toEqual([
                expect.objectContaining({ type: 'text', content: 'before' }),
                expect.objectContaining({ type: 'media', asset }),
                expect.objectContaining({ type: 'text', content: 'after' }),
            ]);
        } finally {
            await agent.dispose();
        }
    });

    it('user completes a pure-image reply when its asset has been published', async () => {
        const fixture = fixtureHost({
            prepare: () => ({ media: { publish: async () => asset } }),
            stream: async function* () {
                yield image;
                yield { content: '', done: true };
            },
        });
        const agent = createAgent(fixture.host);
        try {
            const task = agent.start({ prompt: 'draw' });
            await task.completion;
            expect(agent.getTask(task.taskId)?.status).toBe('completed');
        } finally {
            await agent.dispose();
        }
    });

    it('user sees an explicit unsupported-output error when the host cannot publish media', async () => {
        const fixture = fixtureHost({
            stream: async function* () {
                yield image;
                yield { content: 'caption', done: true };
            },
        });
        const agent = createAgent(fixture.host);
        try {
            await expect(agent.start({ prompt: 'draw' }).completion).rejects.toMatchObject({
                code: 'UNSUPPORTED_OUTPUT',
            });
        } finally {
            await agent.dispose();
        }
    });

    it('user replays an opaque image reference after a tool round without broadcasting bytes', async () => {
        const events: AgentEvent[] = [];
        const fixture = fixtureHost({
            prepare: () => ({ media: { publish: async () => asset } }),
            stream: async function* (_request, scope) {
                if (scope.iteration === 0) {
                    yield image;
                    yield {
                        content: '',
                        done: true,
                        finishReason: 'tool_calls',
                        toolCalls: [{ id: 'read', name: 'builtin__read', arguments: '{}' }],
                    };
                } else yield { content: 'finished', done: true };
            },
        });
        const agent = createAgent(fixture.host);
        const task = agent.start({ prompt: 'draw then read' });
        const unsubscribe = agent.subscribe(task.taskId, (event) => events.push(event));
        try {
            const result = await task.completion;
            expect(result.outputParts).toEqual([
                expect.objectContaining({ type: 'media', id: 'image-one', asset }),
                expect.objectContaining({ type: 'text', content: 'finished' }),
            ]);
            expect(
                fixture.requests[1]?.messages.find((message) => message.role === 'assistant')
                    ?.content
            ).toEqual([{ type: 'asset', asset }]);
            expect(fixture.store.checkpoints[0]?.outputParts).toEqual([
                expect.objectContaining({ type: 'media', asset }),
            ]);
            const streamed = events.filter((event) => event.type === 'stream');
            expect(streamed.some((event) => event.chunk.asset?.reference.key === asset.key)).toBe(
                true
            );
            expect(streamed.every((event) => !('media' in event.chunk))).toBe(true);
            expect(JSON.stringify(fixture.store.checkpoints)).not.toContain('"data"');
        } finally {
            unsubscribe();
            await agent.dispose();
        }
    });

    it('user can cancel while an uncooperative publisher is pending without exposing an asset later', async () => {
        const entered = deferred<void>();
        const published = deferred<typeof asset>();
        const fixture = fixtureHost({
            prepare: () => ({
                media: {
                    publish: async () => {
                        entered.resolve();
                        return published.promise;
                    },
                },
            }),
            stream: async function* () {
                yield image;
                yield { content: '', done: true };
            },
        });
        const agent = createAgent(fixture.host);
        try {
            const controller = new AbortController();
            const task = agent.start({ prompt: 'draw', signal: controller.signal });
            const completion = expect(task.completion).rejects.toMatchObject({
                code: 'REQUEST_CANCELLED',
            });
            await entered.promise;
            controller.abort();
            await completion;
            published.resolve(asset);
            expect(fixture.store.terminals[0]).toMatchObject({
                status: 'cancelled',
                outputParts: [],
            });
        } finally {
            published.resolve(asset);
            await agent.dispose();
        }
    });

    it('user retains a published image without automatic regeneration after a retryable stream failure', async () => {
        const fixture = fixtureHost({
            prepare: () => ({ media: { publish: async () => asset } }),
            stream: async function* () {
                yield image;
                throw new AgentError('API_ERROR', true);
            },
        });
        const agent = createAgent(fixture.host);
        try {
            await expect(agent.start({ prompt: 'draw' }).completion).rejects.toMatchObject({
                code: 'API_ERROR',
            });
            expect(fixture.store.attempts).toEqual([]);
            expect(fixture.store.terminals[0]).toMatchObject({
                status: 'failed',
                outputParts: [expect.objectContaining({ type: 'media', asset })],
            });
        } finally {
            await agent.dispose();
        }
    });

    it('user receives a publication error without a successful partial reply when storage fails', async () => {
        const fixture = fixtureHost({
            prepare: () => ({
                media: {
                    publish: async () => {
                        throw new Error('storage unavailable');
                    },
                },
            }),
            stream: async function* () {
                yield { content: 'caption', done: false };
                yield image;
            },
        });
        const agent = createAgent(fixture.host);
        try {
            await expect(agent.start({ prompt: 'draw' }).completion).rejects.toMatchObject({
                code: 'MEDIA_PUBLICATION_FAILED',
            });
            expect(fixture.store.attempts).toEqual([]);
        } finally {
            await agent.dispose();
        }
    });
});
