import { createAgentProjection } from '@tests/utils/agentProjection';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TaskViewSnapshot } from '@/modules/agent/contracts';
import { SessionTaskProjection } from '@/modules/agent/projection/create';

describe('user watches the provider text phase decide when work can fold', () => {
    let snapshot: TaskViewSnapshot;
    let projection: SessionTaskProjection;

    beforeEach(() => {
        snapshot = {
            taskId: 'text-phase-task',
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
        projection = createAgentProjection(snapshot, vi.fn());
        projection.bootstrap([], 'Hello', []);
    });

    it('user keeps the commentary label when an empty final-answer block arrives', () => {
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'commentary',
        });
        projection.handleChunk({ content: 'Checking the file', done: false });
        projection.handleChunk({ content: '', done: false, textState: 'end' });
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'end',
            textPhase: 'final_answer',
        });

        expect(snapshot.sessionHistory[1]!.parts).toMatchObject([
            { type: 'text', content: 'Checking the file', phase: 'commentary' },
        ]);
    });

    it('user sees the answer phase applied when the provider only declares it at the text end', () => {
        projection.handleChunk({ content: '', done: false, textState: 'start' });
        projection.handleChunk({ content: 'Final answer', done: false });
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'end',
            textPhase: 'final_answer',
        });

        expect(snapshot.sessionHistory[1]!.parts).toMatchObject([
            { type: 'text', content: 'Final answer', phase: 'final_answer' },
        ]);
    });

    it('user keeps adjacent commentary and final-answer blocks as separate parts', () => {
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'commentary',
        });
        projection.handleChunk({ content: 'Checking the file', done: false });
        projection.handleChunk({ content: '', done: false, textState: 'end' });
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: 'Final answer', done: false });
        projection.handleChunk({ content: '', done: false, textState: 'end' });

        expect(snapshot.sessionHistory[1]!.parts).toMatchObject([
            { type: 'text', content: 'Checking the file', phase: 'commentary' },
            { type: 'text', content: 'Final answer', phase: 'final_answer' },
        ]);
    });

    it.each([undefined, 'final_answer'] as const)(
        'user receives an image inside a text block with phase %s then keeps later text after the image',
        (textPhase) => {
            const reference = {
                key: 'original',
                name: 'original.png',
                size: 20,
                mediaType: 'image/png',
            };
            projection.handleChunk({ content: '', done: false, textState: 'start', textPhase });
            projection.handleChunk({ content: 'Before', done: false });
            projection.handleChunk({
                content: '',
                done: false,
                asset: { id: 'image', reference },
            });
            projection.handleChunk({ content: 'After', done: false });
            projection.handleChunk({ content: ' the image', done: false });

            expect(snapshot.sessionHistory[1]!.parts).toMatchObject([
                { type: 'text', content: 'Before' },
                { type: 'image', asset: reference },
                { type: 'text', content: 'After the image' },
            ]);
            expect(
                snapshot.sessionHistory[1]!.parts.filter((part) => part.type === 'text').map(
                    (part) => part.phase
                )
            ).toEqual([textPhase, textPhase]);
            projection.handleChunk({ content: '', done: false, textState: 'end' });
            projection.markCompleted();
            expect(snapshot.sessionHistory[1]).toMatchObject({
                content: 'BeforeAfter the image',
                isStreaming: false,
                parts: [
                    { type: 'text', content: 'Before' },
                    { type: 'image', asset: reference },
                    { type: 'text', content: 'After the image' },
                ],
            });
        }
    );
});
