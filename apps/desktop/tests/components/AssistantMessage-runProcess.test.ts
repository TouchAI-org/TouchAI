import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import type { SessionMessage, ToolCallInfo } from '@/app/api/agent/history';
import { setLocale } from '@/i18n';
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
        expect(wrapper.get('[data-run-process]').classes()).toContain('border-b');
        expect(markdownTexts(wrapper)).toEqual(['Updated the preview']);
        expect(wrapper.find('.reasoning-section').exists()).toBe(false);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('true');
        expect(wrapper.get('[data-run-process]').classes()).not.toContain('border-b');
        expect(wrapper.find('.reasoning-section').exists()).toBe(true);

        await trigger.trigger('click');
        expect(trigger.attributes('aria-expanded')).toBe('false');
        expect(wrapper.get('.t-acc-panel').attributes('aria-hidden')).toBe('true');
        expect(markdownTexts(wrapper)).toEqual(['Updated the preview']);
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

    it('user cannot fold a running process and sees no chevron or divider', async () => {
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
        expect(wrapper.get('[data-run-process]').classes()).not.toContain('border-b');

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
        expect(wrapper.get('[data-run-process]').classes()).toContain('border-b');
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

    it('user reads a run longer than an hour in hours and minutes', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [
                {
                    id: 'r1',
                    type: 'reasoning',
                    content: 'Long task',
                    isStreaming: false,
                    startedAt: ANSWER_TIME,
                    endedAt: ANSWER_TIME + 3_780_000,
                },
                { id: 't1', type: 'text', content: 'Done' },
            ],
        });

        expect(wrapper.get('[data-run-label]').text()).toBe('用时 1 小时 3 分');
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

        const trigger = wrapper.get('[data-run-trigger]');
        const time = trigger.get('[data-run-time]');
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
});
