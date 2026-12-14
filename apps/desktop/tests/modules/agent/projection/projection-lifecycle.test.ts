import { createAgentProjection } from '@tests/utils/agentProjection';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionMessage } from '@/app/api/agent/history';
import { setLocale } from '@/i18n';
import type { TaskViewSnapshot } from '@/modules/agent/contracts';

/**
 * The projection is what the user actually sees while a task runs: the streaming assistant
 * message, the live status, and the terminal state. A mistake here either loses the answer the
 * model produced or leaves a task looking like it is still running.
 */
function createSnapshot(): TaskViewSnapshot {
    return {
        taskId: 'task-1',
        sessionId: 1,
        turnId: null,
        status: 'running',
        executionMode: 'foreground',
        sessionHistory: [],
        pendingUserMessages: [],
        pendingToolApproval: null,
        pendingApprovals: [],
        pendingUserQuestion: null,
        error: null,
        currentModel: null,
        startedAt: 1,
        updatedAt: 1,
        modelSwitchCount: 0,
    };
}

function createProjection() {
    const snapshot = createSnapshot();
    const publish = vi.fn();
    return { snapshot, publish, projection: createAgentProjection(snapshot, publish) };
}

function assistantMessage(snapshot: TaskViewSnapshot): SessionMessage | undefined {
    return snapshot.sessionHistory.find((message) => message.role === 'assistant');
}

beforeEach(() => {
    setLocale('en-US');
    let uuidIndex = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(
        () => `00000000-0000-4000-8000-${String(++uuidIndex).padStart(12, '0')}`
    );
});

describe('user starts a task', () => {
    it('user gets their prompt kept in the history with its attachments', () => {
        const { snapshot, projection } = createProjection();

        projection.bootstrap([], 'Hello', [{ id: 'a1', name: 'notes.txt' } as never]);

        const userMessage = snapshot.sessionHistory[0]!;
        expect(userMessage).toMatchObject({ role: 'user', content: 'Hello' });
        expect(userMessage.attachments).toHaveLength(1);
    });

    it('user gets an assistant message ready to stream into', () => {
        const { snapshot, projection } = createProjection();

        projection.bootstrap([], 'Hello', []);

        expect(assistantMessage(snapshot)).toMatchObject({ role: 'assistant', isStreaming: true });
    });

    it('user gets the task marked running and the view notified', () => {
        const { snapshot, publish, projection } = createProjection();

        projection.bootstrap([], 'Hello', []);

        expect(snapshot.status).toBe('running');
        expect(publish).toHaveBeenCalled();
    });

    it('user gets the earlier history preserved', () => {
        const { snapshot, projection } = createProjection();
        const earlier: SessionMessage = {
            id: 'm1',
            role: 'user',
            content: 'Earlier',
            parts: [],
            timestamp: 1,
        };

        projection.bootstrap([earlier], 'Hello', []);

        expect(snapshot.sessionHistory[0]).toMatchObject({ content: 'Earlier' });
        expect(snapshot.sessionHistory).toHaveLength(3);
    });

    it('user gets the resolved image settings on the live prompt without changing its raw input snapshot', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap(
            [],
            'Draw a kite',
            [],
            { text: 'Draw a kite', attachments: [] },
            'live-user',
            'Draw a kite'
        );

        projection.updateInitialUserMessage({
            content: 'Draw a kite\n\n比例16:9，质量高，数量2张。',
            operation: 'image',
            image: { count: 2, size: '1536x1024', quality: 'high' },
        });

        expect(snapshot.sessionHistory[0]).toMatchObject({
            id: 'live-user',
            content: 'Draw a kite\n\n比例16:9，质量高，数量2张。',
            operation: 'image',
            image: { count: 2, size: '1536x1024', quality: 'high' },
            inputSnapshot: { text: 'Draw a kite' },
        });
    });
});

describe('user watches the answer stream in', () => {
    it('user gets each content chunk appended to one text part', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.handleChunk({ content: 'Hel', done: false } as never);
        projection.handleChunk({ content: 'lo', done: false } as never);

        const message = assistantMessage(snapshot)!;
        expect(message.content).toBe('Hello');
        const textParts = message.parts.filter((part) => part.type === 'text');
        expect(textParts).toHaveLength(1);
        expect(textParts[0]).toMatchObject({ content: 'Hello' });
    });

    it('user gets the reasoning kept separate from the answer', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.handleChunk({ reasoning: 'thinking', done: false } as never);
        projection.handleChunk({ content: 'answer', done: false } as never);

        const message = assistantMessage(snapshot)!;
        expect(message.reasoning).toBe('thinking');
        expect(message.content).toBe('answer');
    });

    it('user gets a reasoning block closed when the answer starts', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.handleChunk({ reasoningState: 'start' } as never);
        projection.handleChunk({ reasoning: 'thinking', done: false } as never);
        projection.handleChunk({ content: 'answer', done: false } as never);

        const reasoningParts = assistantMessage(snapshot)!.parts.filter(
            (part) => part.type === 'reasoning'
        );
        expect(reasoningParts).toHaveLength(1);
        expect(reasoningParts[0]).toMatchObject({ content: 'thinking', isStreaming: false });
    });

    it('user gets an empty reasoning block dropped rather than left blank', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        // A start/end pair with no content is only a live placeholder.
        projection.handleChunk({ reasoningState: 'start' } as never);
        projection.handleChunk({ reasoningState: 'end' } as never);

        const reasoningParts = assistantMessage(snapshot)!.parts.filter(
            (part) => part.type === 'reasoning'
        );
        expect(reasoningParts).toHaveLength(0);
    });

    it('user gets nothing applied when no assistant message is active', () => {
        const { snapshot, projection } = createProjection();

        // Streaming before bootstrap must not throw or invent a message.
        expect(() => projection.handleChunk({ content: 'x', done: false } as never)).not.toThrow();
        expect(snapshot.sessionHistory).toHaveLength(0);
    });

    it('user gets the view notified for every chunk', () => {
        const { publish, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        publish.mockClear();

        projection.handleChunk({ content: 'a', done: false } as never);
        projection.handleChunk({ content: 'b', done: false } as never);

        expect(publish).toHaveBeenCalledTimes(2);
    });
});

describe('user watches a task end', () => {
    it('user gets the message marked finished when the task completes', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        projection.handleChunk({ content: 'Done', done: false } as never);

        projection.markCompleted();

        expect(assistantMessage(snapshot)).toMatchObject({
            isStreaming: false,
            content: 'Done',
        });
        expect(snapshot.status).toBe('completed');
    });

    it('user gets the whole run duration frozen when the task completes', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(1_000));
            const { snapshot, projection } = createProjection();
            projection.bootstrap([], 'Hello', []);
            projection.handleChunk({ content: 'Done', done: false } as never);

            vi.setSystemTime(new Date(22_000));
            projection.markCompleted();
            expect(assistantMessage(snapshot)?.runDurationMs).toBe(21_000);

            vi.setSystemTime(new Date(30_000));
            expect(assistantMessage(snapshot)?.runDurationMs).toBe(21_000);
        } finally {
            vi.useRealTimers();
        }
    });

    it('user keeps the same running reply and timer when a priority message is delivered', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(1_000));
            const { snapshot, projection } = createProjection();
            projection.bootstrap([], 'Hello', []);
            projection.handleChunk({ content: 'Partial answer', done: false } as never);
            snapshot.pendingUserMessages = [
                {
                    id: 'pending-1',
                    prompt: 'Insert this',
                    attachments: [],
                    delivery: 'priority',
                    createdAt: 2,
                },
            ];

            vi.setSystemTime(new Date(6_000));
            projection.deliverPendingUserMessages([
                { id: 'pending-1', prompt: 'Insert this', attachments: [] },
            ]);

            const reply = assistantMessage(snapshot)!;
            expect(
                snapshot.sessionHistory.filter((message) => message.role === 'assistant')
            ).toHaveLength(1);
            expect(reply).toMatchObject({ isStreaming: true, runStartedAt: 1_000 });
            expect(reply.runDurationMs).toBeUndefined();
            expect(reply.parts).toMatchObject([
                { type: 'text', content: 'Partial answer' },
                { type: 'user_message', content: 'Insert this' },
            ]);

            vi.setSystemTime(new Date(10_000));
            projection.markCompleted();
            expect(reply.runDurationMs).toBe(9_000);
        } finally {
            vi.useRealTimers();
        }
    });

    it.each(['completed', 'failed', 'cancelled'] as const)(
        'user keeps the original elapsed time when a retried turn ends as %s',
        (status) => {
            vi.useFakeTimers();
            try {
                vi.setSystemTime(1_000);
                const { snapshot, projection } = createProjection();
                projection.bootstrap([], 'Hello', []);
                vi.setSystemTime(6_000);
                projection.handleChunk({
                    content: '',
                    done: false,
                    toolEvent: {
                        type: 'request_retry',
                        attempt: 1,
                        maxRetries: 3,
                        reason: 'network',
                        retryScope: 'restart',
                        resumeFromIteration: 0,
                        discardVisibleOutputSinceCheckpoint: false,
                        discardToolActivitySinceCheckpoint: false,
                    },
                });
                const retried = snapshot.sessionHistory.at(-1)!;
                expect(retried.runStartedAt).toBe(1_000);
                expect(retried.timestamp).toBe(6_000);
                projection.handleChunk({ content: 'Answer', done: false });

                vi.setSystemTime(22_000);
                if (status === 'completed') projection.markCompleted();
                else if (status === 'failed') projection.markFailed('Failed');
                else projection.markCancelled();

                expect(retried.runDurationMs).toBe(21_000);
            } finally {
                vi.useRealTimers();
            }
        }
    );

    it('user sees two delivered priority messages inside one reply with one whole-turn duration', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(1_000);
            const { snapshot, projection } = createProjection();
            projection.bootstrap([], 'Hello', []);
            for (const [id, deliveredAt] of [
                ['first', 6_000],
                ['second', 12_000],
            ] as const) {
                projection.handleChunk({ content: 'Partial answer', done: false });
                snapshot.pendingUserMessages = [
                    { id, prompt: id, attachments: [], delivery: 'priority', createdAt: 2_000 },
                ];
                vi.setSystemTime(deliveredAt);
                projection.deliverPendingUserMessages([{ id, prompt: id, attachments: [] }]);
            }
            projection.handleChunk({ content: 'Final answer', done: false });
            vi.setSystemTime(22_000);
            projection.markCompleted();

            const assistants = snapshot.sessionHistory.filter(
                (message) => message.role === 'assistant'
            );
            expect(assistants).toHaveLength(1);
            expect(assistants[0]).toMatchObject({ runStartedAt: 1_000, runDurationMs: 21_000 });
            expect(assistants[0]?.parts).toMatchObject([
                { type: 'text', content: 'Partial answer' },
                { type: 'user_message', content: 'first' },
                { type: 'text', content: 'Partial answer' },
                { type: 'user_message', content: 'second' },
                { type: 'text', content: 'Final answer' },
            ]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('user keeps the partial answer when the task fails midway', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        projection.handleChunk({ content: 'Partial answer', done: false } as never);

        projection.markFailed('provider exploded');

        // The partial answer is the only thing the user got; deleting it loses their work.
        const message = assistantMessage(snapshot)!;
        expect(message.content).toBe('Partial answer');
        expect(message.isStreaming).toBe(false);
        expect(snapshot.status).toBe('failed');
        expect(snapshot.error).toBe('provider exploded');
    });

    it('user gets the error attached when nothing was produced', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.markFailed('provider exploded');

        // The empty streaming message is dropped and one error status stands in its place, so
        // the user never sees an empty bubble beside the failure.
        const assistants = snapshot.sessionHistory.filter((m) => m.role === 'assistant');
        expect(assistants).toHaveLength(1);
        expect(assistants[0]!.content).toContain('provider exploded');
        expect(snapshot.sessionHistory).toHaveLength(2);
    });

    it('user gets a cancellation reported on the partial answer', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        projection.handleChunk({ content: 'Partial', done: false } as never);

        projection.markCancelled();

        expect(snapshot.status).toBe('cancelled');
        expect(assistantMessage(snapshot)).toMatchObject({ content: 'Partial' });
    });

    it('user gets a standalone cancellation message when nothing was produced', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.markCancelled();

        const last = snapshot.sessionHistory[snapshot.sessionHistory.length - 1]!;
        expect(last).toMatchObject({ isCancelled: true });
    });

    it('user gets no cancellation bubble added to an empty history', () => {
        const { snapshot, projection } = createProjection();

        // Cancelling before bootstrap must not invent a conversation.
        projection.markCancelled();

        expect(snapshot.sessionHistory).toHaveLength(0);
        expect(snapshot.status).toBe('cancelled');
    });
});

describe('user gets task metadata synchronised', () => {
    it('user gets the session and model recorded when the task starts', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.syncTaskMetadata({
            type: 'task_started',
            taskId: 'task-1',
            sessionId: 42,
            turnId: 7,
            executionMode: 'foreground',
            model: { modelDbId: 1, providerId: 2, providerName: 'p', modelId: 'm', modelName: 'M' },
        } as never);

        expect(snapshot.sessionId).toBe(42);
        expect(snapshot.turnId).toBe(7);
        expect(snapshot.currentModel).toMatchObject({ modelId: 'm' });
    });

    it('user gets a stale error cleared when a new attempt starts', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        snapshot.error = 'old failure';

        projection.syncTaskMetadata({
            type: 'task_started',
            taskId: 'task-1',
            sessionId: 42,
            turnId: 7,
            executionMode: 'foreground',
            model: { modelDbId: 1, providerId: 2, providerName: 'p', modelId: 'm', modelName: 'M' },
        } as never);

        expect(snapshot.error).toBeNull();
    });

    it('user never sees prompt snapshot internals in the task view', () => {
        const { snapshot, projection } = createProjection();

        projection.syncTaskMetadata({
            type: 'prompt_snapshot_ready',
            taskId: 'task-1',
            snapshot: { messages: [] },
        } as never);

        expect(snapshot).not.toHaveProperty('promptSnapshot');
    });

    it('user never sees checkpoint internals in the task view', () => {
        const { snapshot, publish, projection } = createProjection();

        projection.syncTaskMetadata({
            type: 'checkpoint_committed',
            taskId: 'task-1',
            checkpoint: { attempt: 1, messages: [] },
        } as never);

        expect(snapshot).not.toHaveProperty('lastCheckpoint');
        expect(publish).toHaveBeenCalled();
    });

    it.each(['checkpoint_committed', 'retry_scheduled'] as const)(
        'user receives %s without checkpoint internals entering the task view',
        (type) => {
            const { snapshot, publish, projection } = createProjection();
            projection.syncTaskMetadata({
                type,
                taskId: 'task-1',
                checkpoint: {
                    iteration: 1,
                    messages: [{ role: 'user', content: 'Preserve the archive' }],
                },
            } as never);
            expect(snapshot).not.toHaveProperty('lastCheckpoint');
            expect(publish).toHaveBeenCalled();
        }
    );

    it('user gets a completion event ending the task', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.syncTaskMetadata({
            type: 'task_completed',
            taskId: 'task-1',
            turnId: 7,
            model: { modelDbId: 1, providerId: 2, providerName: 'p', modelId: 'm', modelName: 'M' },
            response: 'done',
            reasoning: '',
        } as never);

        expect(snapshot.status).toBe('completed');
        expect(snapshot.turnId).toBe(7);
    });

    it('user gets a failure event ending the task', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.syncTaskMetadata({
            type: 'task_failed',
            taskId: 'task-1',
            turnId: 7,
            error: 'boom',
        } as never);

        expect(snapshot.status).toBe('failed');
    });

    it('user gets a cancellation event ending the task', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);

        projection.syncTaskMetadata({
            type: 'task_cancelled',
            taskId: 'task-1',
            turnId: 7,
        } as never);

        expect(snapshot.status).toBe('cancelled');
    });
});

describe('user has a message waiting for delivery', () => {
    it('user gets the queued turn keep the id it had as a pending bubble', () => {
        const { snapshot, projection } = createProjection();

        projection.bootstrap([], 'Queued prompt', [], undefined, 'pending-1');

        expect(snapshot.sessionHistory[0]).toMatchObject({
            id: 'pending-1',
            role: 'user',
            content: 'Queued prompt',
        });
    });

    it('user gets a priority bubble replaced by one solid user message in place', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        snapshot.pendingUserMessages = [
            {
                id: 'pending-1',
                prompt: 'Insert this',
                attachments: [],
                delivery: 'priority',
                createdAt: 2,
            },
        ];

        projection.deliverPendingUserMessages([
            { id: 'pending-1', prompt: 'Insert this', attachments: [] },
        ]);

        const userMessages = snapshot.sessionHistory.filter((message) => message.role === 'user');
        expect(userMessages).toHaveLength(1);
        expect(assistantMessage(snapshot)?.parts).toMatchObject([
            { id: 'pending-1', type: 'user_message', content: 'Insert this' },
        ]);
        expect(snapshot.pendingUserMessages).toEqual([]);
        const assistants = snapshot.sessionHistory.filter(
            (message) => message.role === 'assistant'
        );
        expect(assistants).toHaveLength(1);
        expect(assistants[0]!.isStreaming).toBe(true);
    });

    it('user keeps the selected skills on a delivered priority message', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        snapshot.pendingUserMessages = [
            {
                id: 'pending-1',
                prompt: 'Read the docs',
                attachments: [],
                delivery: 'priority',
                createdAt: 2,
                inputSnapshot: {
                    text: 'Read the docs',
                    attachments: [],
                    skills: [{ name: 'docs', path: '/skills/docs' }],
                },
            },
        ];

        projection.deliverPendingUserMessages([
            {
                id: 'pending-1',
                prompt: 'Read the docs',
                attachments: [],
                inputSnapshot: {
                    text: 'Read the docs',
                    attachments: [],
                    skills: [{ name: 'docs', path: '/skills/docs' }],
                },
            },
        ]);

        const delivered = assistantMessage(snapshot)?.parts.find(
            (part) => part.type === 'user_message' && part.id === 'pending-1'
        );
        expect(delivered?.type).toBe('user_message');
        if (delivered?.type !== 'user_message') throw new Error('Missing delivered steer');
        expect(delivered?.inputSnapshot?.skills).toEqual([{ name: 'docs', path: '/skills/docs' }]);
    });

    it('user does not get a duplicate when the same delivery event arrives twice', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        snapshot.pendingUserMessages = [
            {
                id: 'pending-1',
                prompt: 'Insert this',
                attachments: [],
                delivery: 'priority',
                createdAt: 2,
            },
        ];
        const delivered = [{ id: 'pending-1', prompt: 'Insert this', attachments: [] }];

        projection.deliverPendingUserMessages(delivered);
        projection.deliverPendingUserMessages(delivered);

        expect(
            assistantMessage(snapshot)?.parts.filter((part) => part.id === 'pending-1')
        ).toHaveLength(1);
    });

    it('user gets an undeliverable pending message removed from the queue', () => {
        const { snapshot, publish, projection } = createProjection();
        snapshot.pendingUserMessages = [
            {
                id: 'pending-1',
                prompt: 'Unsupported attachment',
                attachments: [],
                delivery: 'priority',
                createdAt: 2,
            },
            {
                id: 'pending-2',
                prompt: 'Still waiting',
                attachments: [],
                delivery: 'queue',
                createdAt: 3,
            },
        ];

        projection.syncTaskMetadata({
            type: 'user_messages_rejected',
            messageIds: ['pending-1'],
        });

        expect(snapshot.pendingUserMessages.map((message) => message.id)).toEqual(['pending-2']);
        expect(publish).toHaveBeenCalled();
    });

    it('user gets no queue change for an empty or unknown rejection', () => {
        const { snapshot, publish, projection } = createProjection();
        snapshot.pendingUserMessages = [
            {
                id: 'pending-1',
                prompt: 'Still waiting',
                attachments: [],
                delivery: 'queue',
                createdAt: 2,
            },
        ];
        publish.mockClear();

        projection.rejectPendingUserMessages([]);
        projection.rejectPendingUserMessages(['missing']);

        expect(snapshot.pendingUserMessages.map((message) => message.id)).toEqual(['pending-1']);
        expect(publish).not.toHaveBeenCalled();
    });
});

describe('user steers into a running task', () => {
    it('user sees the delivered steer before further output in the same reply', () => {
        const { snapshot, projection } = createProjection();
        projection.bootstrap([], 'Hello', []);
        snapshot.pendingUserMessages = [
            {
                id: 'steer-1',
                prompt: 'Steer this way',
                attachments: [],
                delivery: 'priority',
                createdAt: 2,
            },
        ];

        projection.syncTaskMetadata({
            type: 'user_messages_delivered',
            taskId: 'task-1',
            messages: [{ id: 'steer-1', prompt: 'Steer this way', attachments: [] }],
        } as never);

        projection.handleChunk({ content: 'Following your direction', done: false });
        const reply = assistantMessage(snapshot)!;
        expect(snapshot.sessionHistory).toHaveLength(2);
        expect(reply.isStreaming).toBe(true);
        expect(reply.parts).toMatchObject([
            { id: 'steer-1', type: 'user_message', content: 'Steer this way' },
            { type: 'text', content: 'Following your direction' },
        ]);
        expect(reply.parts[0]).not.toHaveProperty('pendingDelivery');
        expect(snapshot.pendingUserMessages).toEqual([]);
    });
});
