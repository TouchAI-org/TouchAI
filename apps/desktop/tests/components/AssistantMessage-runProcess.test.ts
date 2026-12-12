import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { createAgentProjection } from '@tests/utils/agentProjection';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { SessionMessage, ToolCallInfo } from '@/app/api/agent/history';
import { SHOW_WIDGET_TOOL_NAME } from '@/app/api/tools/widgets';
import { setLocale } from '@/i18n';
import type { TaskViewSnapshot } from '@/modules/agent/contracts';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';

vi.mock('@/stores/askUser', () => ({ useAskUserStore: () => ({ current: null }) }));
vi.mock('@/app/api/windows/notifications', () => ({ notify: vi.fn() }));
vi.mock('@/components/MarkdownContent.vue', () => ({
    default: {
        props: ['content', 'final', 'variant'],
        template: '<div class="markdown" :data-final="final">{{ content }}</div>',
    },
}));
vi.mock('@/views/SearchView/components/ConversationPanel/components/ToolCallItem.vue', () => ({
    default: { template: '<div class="tool-call">Tool</div>' },
}));
vi.mock('@/views/SearchView/components/ConversationPanel/components/WidgetFrame.vue', () => ({
    default: { template: '<div>Widget</div>' },
}));
vi.mock(
    '@/views/SearchView/components/ConversationPanel/components/ToolApprovalHistoryCard.vue',
    () => ({ default: { template: '<div>Approval</div>' } })
);

const ANSWER_TIME = new Date(2026, 0, 5, 20, 17).getTime();

function toolCall(overrides: Partial<ToolCallInfo> = {}): ToolCallInfo {
    return {
        id: 'call-1',
        name: 'read_file',
        namespacedName: 'read_file',
        source: 'builtin',
        arguments: {},
        status: 'completed',
        ...overrides,
    };
}

const wrappers: VueWrapper[] = [];
function render(message: Partial<SessionMessage>) {
    const wrapper = mount(AssistantMessage, {
        props: {
            message: {
                id: 'answer',
                role: 'assistant',
                content: '',
                parts: [],
                timestamp: ANSWER_TIME,
                runStatus: 'completed',
                ...message,
            },
        },
        global: {
            stubs: {
                AppIcon: { props: ['name'], template: '<svg :data-icon="name" />' },
                ActionButton: true,
            },
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}

function markdownTexts(wrapper: VueWrapper): string[] {
    return wrapper.findAll('.markdown').map((node) => node.text());
}

beforeEach(() => {
    setLocale('zh-CN');
});
afterEach(() => {
    vi.useRealTimers();
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});

describe('given work has not completed successfully', () => {
    function startRun() {
        const snapshot: TaskViewSnapshot = {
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
            startedAt: ANSWER_TIME,
            updatedAt: ANSWER_TIME,
            modelSwitchCount: 0,
        };
        const projection = createAgentProjection(snapshot, () => {});
        projection.bootstrap([], 'Check the file', []);
        projection.handleChunk({ reasoning: 'Checking the file', content: '', done: false });
        const message = () => structuredClone(snapshot.sessionHistory[1]!);
        return { snapshot, projection, message };
    }

    async function expectLockedOpen(wrapper: VueWrapper) {
        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.attributes('aria-disabled')).toBe('true');
        expect(trigger.find('svg').exists()).toBe(false);
        expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('false');
        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');
    }

    it.each(['failed', 'cancelled'] as const)(
        'user keeps the process open and time frozen when the running task is %s',
        async (status) => {
            vi.useFakeTimers();
            vi.setSystemTime(ANSWER_TIME);
            const { projection, message } = startRun();
            const wrapper = render(message());
            await expectLockedOpen(wrapper);

            projection.handleChunk({
                content: '',
                done: false,
                textState: 'start',
                textPhase: 'final_answer',
            });
            projection.handleChunk({ content: 'Partial answer', done: false });
            await wrapper.setProps({ message: message() });
            expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');

            await vi.advanceTimersByTimeAsync(6_000);
            if (status === 'failed') projection.markFailed('Connection lost', undefined, 6_000);
            else projection.markCancelled(6_000);
            await wrapper.setProps({ message: message() });

            await expectLockedOpen(wrapper);
            expect(wrapper.text()).toContain('Partial answer');
            expect(wrapper.get('[data-run-label]').text()).toBe('用时 6 秒');
            await vi.advanceTimersByTimeAsync(30_000);
            expect(wrapper.get('[data-run-label]').text()).toBe('用时 6 秒');
            await expectLockedOpen(render(message()));
        }
    );

    it('user sees work folded when answer text starts and can reopen it while the answer streams', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(ANSWER_TIME);
        const { projection, message } = startRun();
        const wrapper = render(message());
        await expectLockedOpen(wrapper);

        await vi.advanceTimersByTimeAsync(2_000);
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: 'Final answer', done: false });
        await wrapper.setProps({ message: message() });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(trigger.attributes('aria-disabled')).toBeUndefined();
        expect(trigger.find('svg').exists()).toBe(true);
        expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('true');
        expect(wrapper.get('.markdown[data-final="false"]').text()).toBe('Final answer');

        await vi.advanceTimersByTimeAsync(3_000);
        expect(wrapper.get('[data-run-label]').text()).toBe('已用时 5 秒');
        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        projection.handleChunk({ content: ' continues', done: false });
        await wrapper.setProps({ message: message() });
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(wrapper.text()).toContain('Final answer continues');

        projection.markCompleted(5_000);
        await wrapper.setProps({ message: message() });
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(wrapper.get('[data-run-label]').text()).toBe('用时 5 秒');
    });

    it('user keeps work visible while streamed text is waiting for its phase', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());

        projection.handleChunk({ content: '', done: false, textState: 'start' });
        projection.handleChunk({ content: 'Checking another detail', done: false });
        await wrapper.setProps({ message: message() });

        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
        expect(wrapper.emitted('answerPhaseChange')).toBeUndefined();

        projection.handleChunk({
            content: '',
            done: false,
            textState: 'end',
            textPhase: 'commentary',
        });
        await wrapper.setProps({ message: message() });

        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
        expect(wrapper.emitted('answerPhaseChange')).toBeUndefined();
    });

    it('user sees work fold when streamed text is confirmed as the final answer', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());

        projection.handleChunk({ content: '', done: false, textState: 'start' });
        projection.handleChunk({ content: 'The final answer', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');

        projection.handleChunk({
            content: '',
            done: false,
            textState: 'end',
            textPhase: 'final_answer',
        });
        await wrapper.setProps({ message: message() });

        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(wrapper.emitted('answerPhaseChange')?.at(-1)).toEqual([message().id, true]);
    });

    it('user sees resumed tool work reopen and the next answer fold it again', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: 'I will check one more file', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');

        projection.handleChunk({
            content: '',
            done: false,
            toolEvent: {
                type: 'call_start',
                callId: 'next-call',
                toolName: 'read_file',
                namespacedName: 'read_file',
                source: 'builtin',
                arguments: {},
            },
        });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);

        projection.handleChunk({
            content: '',
            done: false,
            toolEvent: {
                type: 'call_end',
                callId: 'next-call',
                result: 'File checked',
                isError: false,
                durationMs: 1_000,
            },
        });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);

        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: 'All files checked', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(wrapper.text()).toContain('All files checked');
    });

    it('user keeps provider commentary text open while the turn keeps working', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());

        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'commentary',
        });
        projection.handleChunk({ content: 'I will check the file', done: false });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);

        projection.handleChunk({
            content: '',
            done: false,
            toolEvent: {
                type: 'call_start',
                callId: 'commentary-call',
                toolName: 'read_file',
                namespacedName: 'read_file',
                source: 'builtin',
                arguments: {},
            },
        });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);
        expect(wrapper.text()).toContain('I will check the file');
    });

    it.each([undefined, 'commentary', 'partial_answer'] as const)(
        'user keeps %s text open until the whole turn finishes and then enters reading',
        async (phase) => {
            const { projection, message } = startRun();
            const wrapper = render(message());

            projection.handleChunk({
                content: '',
                done: false,
                textState: 'start',
                textPhase: phase,
            });
            projection.handleChunk({ content: 'Here is the answer', done: false });
            await wrapper.setProps({ message: message() });
            expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
            expect(wrapper.emitted('answerPhaseChange')).toBeUndefined();

            projection.handleChunk({
                content: '',
                done: false,
                textState: 'end',
                textPhase: phase,
            });
            projection.handleChunk({ content: '', done: true });
            await wrapper.setProps({ message: message() });
            expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
            expect(wrapper.emitted('answerPhaseChange')).toBeUndefined();

            projection.markCompleted(1_000);
            await wrapper.setProps({ message: message() });
            expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
            expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('true');
            expect(wrapper.get('.markdown[data-final="true"]').text()).toBe('Here is the answer');
            expect(wrapper.emitted('answerPhaseChange')).toEqual([[message().id, true]]);
        }
    );

    it('user waits for confirmed turn completion when the stream stops before its final status arrives', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());
        projection.handleChunk({ content: 'The answer', done: false });
        await wrapper.setProps({ message: { ...message(), isStreaming: false } });
        await expectLockedOpen(wrapper);
        expect(wrapper.emitted('answerPhaseChange')).toBeUndefined();

        projection.markCompleted(1_000);
        await wrapper.setProps({ message: message() });

        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(wrapper.emitted('answerPhaseChange')).toEqual([[message().id, true]]);
    });

    it('user keeps finished reasoning open until nonempty answer text arrives', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: ' \n', done: false });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);

        projection.handleChunk({ content: 'Answer', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
    });

    it('user keeps an interrupted attempt open when a retry later succeeds', async () => {
        const { projection, snapshot, message } = startRun();
        const wrapper = render(message());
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
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);
        projection.handleChunk({ reasoning: 'Retrying', content: '', done: false });
        projection.handleChunk({ content: 'Recovered answer', done: false });
        projection.markCompleted();
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);
        const recovered = render(structuredClone(snapshot.sessionHistory.at(-1)!));
        expect(recovered.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(recovered.text()).toContain('Recovered answer');
    });

    it('user sees retained work reopen when an answer pauses for a checkpoint retry', async () => {
        const { projection, message } = startRun();
        const wrapper = render(message());
        projection.handleChunk({
            content: '',
            done: false,
            textState: 'start',
            textPhase: 'final_answer',
        });
        projection.handleChunk({ content: 'Partial answer', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');

        projection.handleChunk({
            content: '',
            done: false,
            toolEvent: {
                type: 'request_retry',
                attempt: 1,
                maxRetries: 3,
                reason: 'network',
                retryScope: 'checkpoint',
                resumeFromIteration: 0,
                discardVisibleOutputSinceCheckpoint: false,
                discardToolActivitySinceCheckpoint: false,
            },
        });
        await wrapper.setProps({ message: message() });
        await expectLockedOpen(wrapper);
        expect(wrapper.text()).toContain('Partial answer');

        projection.handleChunk({ content: ' continued', done: false });
        await wrapper.setProps({ message: message() });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(wrapper.text()).toContain('Partial answer continued');
    });

    it.each(['completed', 'failed', 'cancelled'] as const)(
        'user sees steering inside one process with the final answer outside when the task ends as %s',
        async (status) => {
            const { projection, snapshot, message } = startRun();
            projection.handleChunk({ content: 'Checking the file', done: false });
            const wrapper = render(message());
            snapshot.pendingUserMessages = [
                {
                    id: 'priority',
                    prompt: 'Also check tests',
                    attachments: [],
                    delivery: 'priority',
                    createdAt: ANSWER_TIME,
                },
            ];
            projection.deliverPendingUserMessages([
                { id: 'priority', prompt: 'Also check tests', attachments: [] },
            ]);
            await wrapper.setProps({ message: message() });
            await expectLockedOpen(wrapper);
            expect(wrapper.findAll('[data-run-process]')).toHaveLength(1);
            expect(wrapper.get('[data-run-body]').text()).toContain('Also check tests');
            projection.handleChunk({ content: 'Tests checked', done: false });
            if (status === 'completed') projection.markCompleted();
            else if (status === 'failed') projection.markFailed('Connection lost');
            else projection.markCancelled();
            await wrapper.setProps({ message: message() });
            if (status === 'completed') {
                expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
                await wrapper.get('[data-run-trigger]').trigger('click');
                expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
            } else {
                await expectLockedOpen(wrapper);
            }
            expect(wrapper.findAll('[data-run-process]')).toHaveLength(1);
            expect(wrapper.get('[data-run-body]').text()).toContain('Also check tests');
            expect(wrapper.get('[data-run-body]').text()).not.toContain('Tests checked');
            expect(wrapper.text()).toContain('Tests checked');
        }
    );

    it.each(['failed', 'cancelled', 'interrupted', undefined] as const)(
        'user sees unfinished history expanded without fold controls when reopening it (%s)',
        async (runStatus) => {
            const wrapper = render({
                isStreaming: false,
                runStatus,
                parts: [{ id: 'c1', type: 'tool_call', toolCall: toolCall() }],
            });
            await expectLockedOpen(wrapper);
            expect(wrapper.find('.tool-call').exists()).toBe(true);
        }
    );

    it('user retains the process row when a request fails before producing answer text', async () => {
        const { projection, snapshot } = startRun();
        projection.bootstrap([], 'Think about the file', []);
        projection.handleChunk({ reasoning: 'Still investigating', content: '', done: false });
        const wrapper = render(structuredClone(snapshot.sessionHistory[1]!));
        projection.markFailed('Connection lost');
        await wrapper.setProps({ message: structuredClone(snapshot.sessionHistory[1]!) });
        await expectLockedOpen(wrapper);
        expect(wrapper.text()).toContain('Still investigating');
        expect(wrapper.text()).toContain('Connection lost');
    });

    it('user keeps reasoning open until answer text follows a hidden widget tool', async () => {
        const pendingTool = toolCall({
            namespacedName: SHOW_WIDGET_TOOL_NAME,
            status: 'executing',
        });
        const wrapper = render({
            isStreaming: true,
            runStatus: 'running',
            parts: [
                { id: 'r1', type: 'reasoning', content: 'Preparing the chart', isStreaming: false },
                {
                    id: 't1',
                    type: 'text',
                    content: 'Here is the chart',
                    phase: 'final_answer',
                },
                { id: 'c1', type: 'tool_call', toolCall: pendingTool },
            ],
        });
        await expectLockedOpen(wrapper);

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [
                    ...wrapper.props('message').parts.slice(0, 2),
                    {
                        id: 'c1',
                        type: 'tool_call',
                        toolCall: { ...pendingTool, status: 'completed' },
                    },
                ],
            },
        });
        await expectLockedOpen(wrapper);

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [
                    ...wrapper.props('message').parts,
                    {
                        id: 't2',
                        type: 'text',
                        content: 'The chart is ready',
                        phase: 'final_answer',
                    },
                ],
            },
        });
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        expect(wrapper.get('[data-run-body]').text()).toContain('Here is the chart');
        expect(
            wrapper
                .findAll('[data-message-part]')
                .filter((part) => !part.element.closest('[data-run-body]'))
                .map((part) => part.text())
        ).toEqual(['The chart is ready']);
    });
});

describe('user folds the finished work process into one summary row', () => {
    it('user sees the run fold after it finishes and reopens it on click', async () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Checked the layout',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 237_000,
                },
                { id: 't1', type: 'text', content: 'Updated the preview' },
            ],
        });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(trigger.find('[data-run-label]').text()).toBe('用时 3 分 57 秒');
        expect(trigger.find('svg').exists()).toBe(true);
        expect(markdownTexts(wrapper)).toEqual(['Updated the preview']);
        expect(wrapper.find('.reasoning-section').exists()).toBe(false);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(wrapper.find('.reasoning-section').exists()).toBe(true);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('true');
        expect(markdownTexts(wrapper)).toEqual(['Updated the preview']);
    });

    it('user keeps reasoning visible when the only tail text is whitespace', () => {
        const wrapper = render({
            isStreaming: false,
            runStatus: 'completed',
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Checked the layout',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 1_000,
                },
                { id: 't1', type: 'text', content: '\n' },
            ],
        });

        expect(wrapper.find('[data-run-trigger]').exists()).toBe(false);
        expect(wrapper.find('.reasoning-section').exists()).toBe(true);
    });

    it('user keeps the process open while the answer streams and folds it when the run ends', async () => {
        vi.useFakeTimers();
        const startedAt = Date.now() - 2_000;
        vi.setSystemTime(new Date(startedAt + 2_000));
        const wrapper = render({
            isStreaming: true,
            timestamp: startedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: true,
                    startedAt,
                },
                { id: 't1', type: 'text', content: 'Streaming answer' },
            ],
        });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.find('[data-run-label]').text()).toBe('已用时 2 秒');

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                isStreaming: false,
                parts: [
                    {
                        id: 'r1',
                        type: 'reasoning',
                        content: 'Reading the file',
                        isStreaming: false,
                        startedAt,
                        endedAt: startedAt + 2_000,
                    },
                    { id: 't1', type: 'text', content: 'Streaming answer' },
                ],
            },
        });

        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(trigger.find('[data-run-label]').text()).toBe('用时 2 秒');
    });

    it('user sees the running duration before the answer starts', () => {
        vi.useFakeTimers();
        const startedAt = Date.now() - 2_000;
        vi.setSystemTime(new Date(startedAt + 2_000));
        const wrapper = render({
            isStreaming: true,
            timestamp: startedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: true,
                    startedAt,
                },
            ],
        });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.find('[data-run-label]').text()).toBe('已用时 2 秒');
    });

    it.each<{ parts: SessionMessage['parts'] }>([
        { parts: [] },
        { parts: [{ id: 't1', type: 'text', content: 'Let me check' }] },
    ])(
        'user sees elapsed time while waiting without reasoning or tools when the clock advances ($parts)',
        async ({ parts }) => {
            vi.useFakeTimers();
            vi.setSystemTime(ANSWER_TIME);
            const wrapper = render({ isStreaming: true, parts });

            await vi.advanceTimersByTimeAsync(5_000);

            expect(wrapper.get('[data-run-label]').text()).toBe('已用时 5 秒');
            expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('true');
        }
    );

    it('user keeps a completed plain-text answer visible when streaming finishes', async () => {
        const wrapper = render({
            isStreaming: true,
            parts: [{ id: 't1', type: 'text', content: 'A simple answer' }],
        });

        await wrapper.setProps({
            message: { ...wrapper.props('message'), isStreaming: false },
        });

        expect(wrapper.find('[data-run-trigger]').exists()).toBe(false);
        expect(markdownTexts(wrapper)).toEqual(['A simple answer']);
    });

    it('user cannot fold a running process and sees no chevron', async () => {
        vi.useFakeTimers();
        const startedAt = Date.now() - 2_000;
        vi.setSystemTime(new Date(startedAt + 2_000));
        const wrapper = render({
            isStreaming: true,
            timestamp: startedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: true,
                    startedAt,
                },
                { id: 't1', type: 'text', content: 'Streaming answer' },
            ],
        });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-disabled')).toBe('true');
        expect(trigger.attributes('disabled')).toBeUndefined();
        expect(trigger.find('svg').exists()).toBe(false);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.find('[data-run-label]').text()).toBe('已用时 2 秒');
    });

    it('user counts the wait before the first process part in the running time', () => {
        vi.useFakeTimers();
        const turnStartedAt = Date.now() - 10_000;
        vi.setSystemTime(new Date(turnStartedAt + 10_000));
        const wrapper = render({
            isStreaming: true,
            timestamp: turnStartedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: true,
                    startedAt: turnStartedAt + 8_000,
                },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('已用时 10 秒');
    });

    it('user keeps the timer visible when narration precedes a pending tool and folds only after the final answer', async () => {
        vi.useFakeTimers();
        const startedAt = Date.now();
        const pendingParts: SessionMessage['parts'] = [
            { id: 't1', type: 'text', content: 'Let me read the file' },
            {
                id: 'c1',
                type: 'tool_call',
                toolCall: toolCall({ startedAt, status: 'awaiting_approval' }),
            },
        ];
        const wrapper = render({
            isStreaming: true,
            timestamp: startedAt,
            parts: pendingParts,
        });

        await vi.advanceTimersByTimeAsync(6_000);
        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.attributes('aria-disabled')).toBe('true');
        expect(trigger.find('[data-run-label]').text()).toBe('已用时 6 秒');
        expect(trigger.find('svg').exists()).toBe(false);
        expect(markdownTexts(wrapper)).toEqual(['Let me read the file']);
        expect(wrapper.find('.tool-call').exists()).toBe(true);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [
                    ...pendingParts,
                    { id: 't2', type: 'text', content: 'The project is TouchAI' },
                ],
            },
        });
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(trigger.attributes('aria-disabled')).toBe('true');

        await wrapper.setProps({
            message: { ...wrapper.props('message'), isStreaming: false, runDurationMs: 6_000 },
        });
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(trigger.attributes('aria-disabled')).toBeUndefined();
        expect(trigger.find('[data-run-label]').text()).toBe('用时 6 秒');
        expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('true');
        expect(wrapper.findAll('.markdown').at(-1)?.text()).toBe('The project is TouchAI');
    });

    it('user sees the elapsed time recomputed after the window becomes visible again', async () => {
        vi.useFakeTimers();
        const turnStartedAt = Date.now();
        vi.setSystemTime(new Date(turnStartedAt));
        const wrapper = render({
            isStreaming: true,
            timestamp: turnStartedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: true,
                    startedAt: turnStartedAt,
                },
            ],
        });

        try {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'hidden',
            });
            document.dispatchEvent(new Event('visibilitychange'));

            vi.setSystemTime(new Date(turnStartedAt + 5_000));

            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'visible',
            });
            document.dispatchEvent(new Event('visibilitychange'));
            await nextTick();

            expect(wrapper.get('[data-run-label]').text()).toBe('已用时 5 秒');
        } finally {
            Object.defineProperty(document, 'visibilityState', {
                configurable: true,
                get: () => 'visible',
            });
        }
    });

    it('user sees the final duration freeze at the completion moment', async () => {
        vi.useFakeTimers();
        const startedAt = Date.now();
        vi.setSystemTime(new Date(startedAt + 8_000));
        const wrapper = render({
            isStreaming: true,
            timestamp: startedAt,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Reading the file',
                    isStreaming: false,
                    startedAt,
                    endedAt: startedAt + 5_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('已用时 8 秒');

        vi.setSystemTime(new Date(startedAt + 9_000));
        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                isStreaming: false,
                parts: [
                    {
                        id: 'r1',
                        type: 'reasoning',
                        content: 'Reading the file',
                        isStreaming: false,
                        startedAt,
                        endedAt: startedAt + 5_000,
                    },
                    { id: 't1', type: 'text', content: 'Done' },
                ],
            },
        });

        const trigger = wrapper.get('[data-run-trigger]');
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(trigger.find('svg').exists()).toBe(true);
        expect(trigger.find('[data-run-label]').text()).toBe('用时 9 秒');
    });

    it('user keeps the final answer outside the folded row while earlier steps move inside it', async () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Look at the styles',
                    isStreaming: false,
                },
                { id: 't1', type: 'text', content: 'Let me check the files' },
                { id: 'c1', type: 'tool_call', toolCall: toolCall() },
                { id: 't2', type: 'text', content: 'Done' },
            ],
        });

        expect(markdownTexts(wrapper)).toEqual(['Done']);
        expect(wrapper.find('.tool-call').exists()).toBe(false);

        await wrapper.get('[data-run-trigger]').trigger('click');
        expect(markdownTexts(wrapper)).toEqual(['Let me check the files', 'Done']);
        expect(wrapper.find('.tool-call').exists()).toBe(true);
    });

    it('user reads a run that only used tools as one timed summary', async () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'c1',
                    type: 'tool_call',
                    toolCall: toolCall({ startedAt: ANSWER_TIME, durationMs: 65_000 }),
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 1 分 5 秒');
    });

    it('user sees the whole stored turn duration after reopening the conversation', () => {
        const wrapper = render({
            isStreaming: false,
            runDurationMs: 21_000,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Checked the file',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 2_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 21 秒');
    });

    it('user counts earlier attempts while a retry streams and keeps that time at completion', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(ANSWER_TIME + 21_000);
        const wrapper = render({
            timestamp: ANSWER_TIME + 5_000,
            runStartedAt: ANSWER_TIME,
            isStreaming: true,
            parts: [{ id: 'c1', type: 'tool_call', toolCall: toolCall() }],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('已用时 21 秒');
        await wrapper.setProps({
            message: { ...wrapper.props('message'), isStreaming: false, runDurationMs: 21_000 },
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 21 秒');
        expect(wrapper.get('[data-run-trigger]').attributes('aria-expanded')).toBe('false');
        await wrapper.get('[data-run-trigger]').trigger('click');
        expect(wrapper.find('.tool-call').exists()).toBe(true);
    });

    it('user keeps the initial wait in an older completed process when no stored duration exists', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'c1',
                    type: 'tool_call',
                    toolCall: toolCall({ startedAt: ANSWER_TIME + 2_000, durationMs: 3_000 }),
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 5 秒');
    });

    it.each(['completed', 'error', 'cancelled'] as const)(
        'user can reopen a tool process when the turn ends without final text (%s)',
        async (status) => {
            const wrapper = render({
                isStreaming: false,
                runDurationMs: 6_000,
                parts: [
                    { id: 't1', type: 'text', content: 'Checking the file' },
                    { id: 'c1', type: 'tool_call', toolCall: toolCall({ status }) },
                ],
            });

            expect(wrapper.get('[data-run-label]').text()).toBe('用时 6 秒');
            expect(wrapper.find('.tool-call').exists()).toBe(false);
            await wrapper.get('[data-run-trigger]').trigger('click');
            expect(wrapper.find('.tool-call').exists()).toBe(true);
            expect(markdownTexts(wrapper)).toEqual(['Checking the file']);
        }
    );

    it('user reads a run longer than an hour in hours, minutes, and seconds', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Long task',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 3_785_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 1 小时 3 分 5 秒');
    });

    it('user reads a run longer than a day in days, hours, minutes, and seconds', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Very long task',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 93_784_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 1 天 2 小时 3 分 4 秒');
    });

    it('user sees a plain label when a restored run has no timestamps', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                { id: 'r1', type: 'reasoning', content: 'Thought', isStreaming: false },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('工作过程');
    });

    it('user reads the reply start time when the run row is rendered', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                { id: 'r1', type: 'reasoning', content: 'Thought', isStreaming: false },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        const time = wrapper.get('[data-run-time]');
        expect(time.text()).toBe('20:17');
    });

    it('user keeps an answer without any work process as it is', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Only a thought',
                    isStreaming: false,
                },
            ],
        });

        expect(wrapper.find('[data-run-trigger]').exists()).toBe(false);
        expect(wrapper.find('.reasoning-section').exists()).toBe(true);
    });

    it('user sees the same summaries in English', async () => {
        setLocale('en-US');
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Thought',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 237_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });
        await nextTick();

        expect(wrapper.get('[data-run-label]').text()).toBe('Took 3 min 57 sec');
    });

    it('user sees day-scale summaries in English', async () => {
        setLocale('en-US');
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Very long task',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 93_784_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });
        await nextTick();

        expect(wrapper.get('[data-run-label]').text()).toBe('Took 1 d 2 hr 3 min 4 sec');
    });
});
