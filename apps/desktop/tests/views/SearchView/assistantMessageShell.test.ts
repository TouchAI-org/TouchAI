import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionMessage, ToolCallInfo, WidgetInfo } from '@/app/api/agent/history';
import { modelOperationsKey } from '@/app/api/models/operations';
import { setLocale } from '@/i18n';
import { useAskUserStore } from '@/stores/askUser';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';

/*
 * The existing AssistantMessage test covers reasoning blocks. This file covers the
 * rest of the message shell: request outcomes, the copy and regenerate actions,
 * the working turn, and the parts that must not be shown
 * twice (a tool call backed by a widget, an approval with no matching record).
 */

const clipboardWriteTextMock = vi.hoisted(() => vi.fn());
const notifyMock = vi.hoisted(() => vi.fn());
vi.mock('@/app/api/windows/notifications', () => ({ notify: notifyMock }));
vi.mock('@/components/MarkdownContent.vue', () => ({
    default: {
        props: ['content', 'final', 'variant'],
        template:
            '<div class="markdown" :data-final="String(final)" :data-variant="variant">{{ content }}</div>',
    },
}));
vi.mock('@/views/SearchView/components/ConversationPanel/components/ToolCallItem.vue', () => ({
    default: {
        props: ['toolCall'],
        template: '<div class="tool-call" :data-name="toolCall?.namespacedName" />',
    },
}));
vi.mock('@/views/SearchView/components/ConversationPanel/components/WidgetFrame.vue', () => ({
    default: {
        props: ['widget'],
        template: '<div class="widget" :data-id="widget?.widgetId" />',
    },
}));
vi.mock(
    '@/views/SearchView/components/ConversationPanel/components/ToolApprovalHistoryCard.vue',
    () => ({
        default: {
            props: ['approval'],
            template: '<div class="approval" :data-call="approval?.callId" />',
        },
    })
);

const wrappers: VueWrapper[] = [];

function render(message: Partial<SessionMessage>) {
    const wrapper = mount(AssistantMessage, {
        props: {
            message: {
                id: 'answer',
                role: 'assistant',
                content: 'The full answer',
                parts: [],
                timestamp: 1,
                ...message,
            },
        },
        global: {
            provide: { [modelOperationsKey as symbol]: { preview: async () => '/original.png' } },
            stubs: {
                AppIcon: { props: ['name'], template: '<svg :data-icon="name" />' },
                ActionButton: {
                    props: ['icon', 'handler', 'ariaLabel'],
                    template:
                        '<button :data-icon="icon" :aria-label="ariaLabel" @click="handler" />',
                },
                UiCopyButton: {
                    props: ['copy', 'copyLabel', 'copiedLabel'],
                    template: '<button data-icon="copy" :aria-label="copyLabel" @click="copy" />',
                },
            },
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}

function actionButton(wrapper: ReturnType<typeof render>, icon: string) {
    return wrapper.findAll('button').find((button) => button.attributes('data-icon') === icon);
}

beforeEach(() => {
    mockTauriCommand('write_clipboard_text', (payload) =>
        clipboardWriteTextMock((payload as { text: string }).text)
    );
    vi.clearAllMocks();
    setLocale('zh-CN');
    clipboardWriteTextMock.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.useRealTimers();
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});

describe('user reads why a request did not finish', () => {
    it('user sees the failure line instead of an empty answer', () => {
        const wrapper = render({
            content: 'The request failed',
            isError: true,
            parts: [{ id: 't1', type: 'text', content: 'partial' }],
        });

        expect(wrapper.text()).toContain('The request failed');
        expect(wrapper.find('.markdown').exists()).toBe(false);
    });

    it('user sees the cancellation line while a stopped answer is shown', () => {
        const wrapper = render({ content: 'Generation stopped', isCancelled: true });

        expect(wrapper.text()).toContain('Generation stopped');
    });

    it('user sees the retry line while a retry is running', () => {
        const wrapper = render({ content: 'Retrying', isRetrying: true });

        expect(wrapper.text()).toContain('Retrying');
    });

    it('user waiting for a retry sees the attempt in the work header until the answer resumes', async () => {
        const wrapper = render({
            content: '',
            isStreaming: true,
            statusText: 'Retrying (2/5)',
        });

        expect(wrapper.get('[data-run-trigger]').text()).toBe('Retrying (2/5)');
        expect(wrapper.text().split('Retrying (2/5)')).toHaveLength(2);
        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                statusText: undefined,
                parts: [{ id: 'reply', type: 'text', content: 'Recovered text' }],
            },
        });
        expect(wrapper.text()).not.toContain('Retrying');
        expect(wrapper.get('.markdown').text()).toBe('Recovered text');
    });

    it('user gets no copy or regenerate action for a failed request', () => {
        const wrapper = render({ isError: true });

        expect(actionButton(wrapper, 'copy')).toBeUndefined();
        expect(actionButton(wrapper, 'refresh')).toBeUndefined();
    });

    it('user sees the status text under a finished answer', () => {
        const wrapper = render({
            parts: [{ id: 't1', type: 'text', content: 'Done' }],
            statusText: 'Searched 3 pages',
        });

        expect(wrapper.text()).toContain('Searched 3 pages');
    });
});

describe('user acts on a finished answer', () => {
    it('user gets the copy action once the answer finishes', () => {
        const wrapper = render({ isStreaming: false });

        expect(actionButton(wrapper, 'copy')).toBeTruthy();
        expect(actionButton(wrapper, 'refresh')).toBeTruthy();
    });

    it('user gets no actions while the answer is still streaming', () => {
        const wrapper = render({ isStreaming: true });

        expect(actionButton(wrapper, 'copy')).toBeUndefined();
        expect(actionButton(wrapper, 'refresh')).toBeUndefined();
    });

    it('user waiting for the first reply sees no empty action row', () => {
        const wrapper = render({ content: '', isStreaming: true });

        expect(wrapper.find('[data-message-actions]').exists()).toBe(false);
    });

    it('user watching an image arrive keeps the action row height reserved', () => {
        const wrapper = render({
            content: '',
            isStreaming: true,
            imageGeneration: 'generating',
        });

        expect(wrapper.find('[data-message-actions]').exists()).toBe(true);
    });

    it('user gets the whole answer copied without a system notification', async () => {
        const wrapper = render({ isStreaming: false, content: 'The full answer' });

        await actionButton(wrapper, 'copy')!.trigger('click');
        await flushPromises();

        expect(clipboardWriteTextMock).toHaveBeenCalledWith('The full answer');
        expect(notifyMock).not.toHaveBeenCalled();
    });

    it('user is told the copy failed when the clipboard rejects', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        clipboardWriteTextMock.mockRejectedValue(new Error('clipboard denied'));
        const wrapper = render({ isStreaming: false });

        await actionButton(wrapper, 'copy')!.trigger('click');
        await flushPromises();

        const body = notifyMock.mock.calls[0]?.[0]?.body as string;
        expect(body).toBe('复制失败');
        consoleError.mockRestore();
    });

    it('user gets the answer regenerated from the regenerate action', async () => {
        const wrapper = render({ id: 'answer-7', isStreaming: false });

        await actionButton(wrapper, 'refresh')!.trigger('click');

        expect(wrapper.emitted('regenerate')).toEqual([['answer-7']]);
    });
});

describe('user waits for a streaming answer', () => {
    it('user following a running command sees its own tool item without a second progress line', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [
                {
                    id: 'tool',
                    type: 'tool_call',
                    toolCall: {
                        ...toolCall('call-1', 'builtin__bash'),
                        status: 'executing',
                        arguments: { command: 'echo hello' },
                    },
                },
            ],
        });
        expect(wrapper.findAll('.tool-call')).toHaveLength(1);
        expect(wrapper.text()).toBe(wrapper.get('[data-run-process]').text());
    });
    it('user waiting for the first part sees loading until the first answer arrives', async () => {
        const wrapper = render({ isStreaming: true });
        expect(wrapper.get('[data-run-process]').attributes('aria-busy')).toBe('true');
        expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe('等待模型响应');
        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [{ id: 'reply', type: 'text', content: 'First answer' }],
            },
        });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
        expect(wrapper.get('.markdown').text()).toBe('First answer');
    });

    it('user receiving an empty text chunk still sees loading until content becomes visible', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [{ id: 'empty', type: 'text', content: ' ' }],
        });
        expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe('等待模型响应');
    });

    it.each(['', ' \n'])(
        'user keeps loading after thinking starts with %j until the first visible character arrives',
        async (content) => {
            const wrapper = render({ isStreaming: true });
            const reason = { id: 'reason', type: 'reasoning' as const, content, isStreaming: true };
            await wrapper.setProps({ message: { ...wrapper.props('message'), parts: [reason] } });

            expect(wrapper.get('[data-slot="loading-dots"]').attributes('aria-label')).toBe(
                '等待模型响应'
            );
            expect(wrapper.find('.reasoning-section').exists()).toBe(false);

            await wrapper.setProps({
                message: {
                    ...wrapper.props('message'),
                    parts: [{ ...reason, content: 'First thought' }],
                },
            });
            expect(wrapper.find('[data-slot="loading-dots"]').exists()).toBe(false);
            expect(wrapper.find('.reasoning-section').exists()).toBe(true);
        }
    );

    it.each<SessionMessage['parts']>([
        [
            {
                id: 'reason',
                type: 'reasoning',
                content: 'Thinking through the question',
                isStreaming: true,
            },
        ],
        [
            {
                id: 'tool',
                type: 'tool_call',
                toolCall: { ...toolCall('call-1', 'builtin__bash'), status: 'executing' },
            },
        ],
        [{ id: 'compact', type: 'context_compaction', state: 'compacting' }],
    ])(
        'user given visible running activity sees its own progress instead of duplicate loading (%#)',
        async (...parts) => {
            const wrapper = render({ isStreaming: true });
            expect(wrapper.find('[role="status"]').exists()).toBe(true);
            await wrapper.setProps({ message: { ...wrapper.props('message'), parts } });
            expect(wrapper.find('[role="status"]').exists()).toBe(false);
        }
    );

    it('user given completed work sees loading during the wait and loses it when new text arrives', async () => {
        const wrapper = render({
            isStreaming: true,
            runStatus: 'running',
            parts: [
                { id: 'tool', type: 'tool_call', toolCall: toolCall('call-1', 'builtin__bash') },
                { id: 'commentary', type: 'text', content: 'Checking the results' },
                { id: 'thought', type: 'reasoning', content: 'Checked', isStreaming: true },
            ],
        });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);

        const finishedParts: SessionMessage['parts'] = [
            ...wrapper.props('message').parts.slice(0, 2),
            { id: 'thought', type: 'reasoning', content: 'Checked', isStreaming: false },
        ];
        await wrapper.setProps({ message: { ...wrapper.props('message'), parts: finishedParts } });
        expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe('等待模型响应');

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [...finishedParts, { id: 'answer', type: 'text', content: 'The result' }],
            },
        });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
        expect(wrapper.findAll('.markdown').at(-1)?.text()).toBe('The result');
    });

    it.each<SessionMessage['parts']>([
        [{ id: 'tool', type: 'tool_call', toolCall: toolCall('call-1', 'builtin__bash') }],
        [{ id: 'compact', type: 'context_compaction', state: 'compacted' }],
        [
            {
                id: 'hidden-tool',
                type: 'tool_call',
                toolCall: { ...toolCall('call-2', 'builtin__show_widget'), status: 'executing' },
            },
        ],
    ])(
        'user given no visible running activity sees loading while the turn continues (%#)',
        (...parts) => {
            const wrapper = render({ isStreaming: true, parts });
            expect(wrapper.get('[role="status"]').attributes('aria-label')).toBe('等待模型响应');
        }
    );

    it('user given streaming text sees loading after a pause, below the text, until output resumes', async () => {
        vi.useFakeTimers();
        const wrapper = render({ isStreaming: true });
        for (const content of ['First', 'First second', 'First second third']) {
            await wrapper.setProps({
                message: {
                    ...wrapper.props('message'),
                    parts: [{ id: 'answer', type: 'text', content }],
                },
            });
            expect(wrapper.find('[role="status"]').exists()).toBe(false);
            await vi.advanceTimersByTimeAsync(500);
            expect(wrapper.find('[role="status"]').exists()).toBe(false);
        }
        await vi.advanceTimersByTimeAsync(501);
        const loading = wrapper.get('[role="status"]');
        expect(loading.element.previousElementSibling?.textContent).toBe('First second third');

        await wrapper.setProps({
            message: {
                ...wrapper.props('message'),
                parts: [{ id: 'answer', type: 'text', content: 'First second third fourth' }],
            },
        });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
        expect(wrapper.get('.markdown').text()).toBe('First second third fourth');
    });

    it('user asked for input sees the question without a model loading indicator', async () => {
        const wrapper = render({ isStreaming: true });
        const askUser = useAskUserStore();
        askUser.enqueueConfirm({ message: 'Continue?' }, () => {});
        await flushPromises();
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
        askUser.cancelCurrentConfirm();
        await flushPromises();
        expect(wrapper.find('[role="status"]').exists()).toBe(true);
    });

    it('user awaiting tool approval sees no model loading indicator', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [
                {
                    id: 'tool',
                    type: 'tool_call',
                    toolCall: {
                        ...toolCall('call-1', 'builtin__bash'),
                        status: 'awaiting_approval',
                    },
                },
            ],
        });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
    });

    it.each(['completed', 'failed', 'cancelled', 'interrupted'] as const)(
        'user given paused text sees loading stay gone after the turn becomes %s',
        async (runStatus) => {
            vi.useFakeTimers();
            const wrapper = render({
                isStreaming: true,
                parts: [{ id: 'answer', type: 'text', content: 'Partial answer' }],
            });
            await wrapper.setProps({
                message: { ...wrapper.props('message'), isStreaming: false, runStatus },
            });
            await vi.advanceTimersByTimeAsync(2_000);
            expect(wrapper.find('[role="status"]').exists()).toBe(false);
        }
    );

    it.each([
        { isCancelled: true },
        { isError: true },
        { isStreaming: false },
        { statusText: 'Retrying (2/5)' },
    ])('user whose request stops or enters retry sees no initial loading (%#)', async (state) => {
        const wrapper = render({ isStreaming: true });
        expect(wrapper.find('[role="status"]').exists()).toBe(true);
        await wrapper.setProps({ message: { ...wrapper.props('message'), ...state } });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
    });
});

function toolCall(id: string, namespacedName: string): ToolCallInfo {
    return {
        id,
        name: namespacedName.split('__').pop() ?? namespacedName,
        namespacedName,
        source: 'builtin',
        arguments: {},
        status: 'completed',
    };
}

function widget(callId: string): WidgetInfo {
    return {
        id: `widget-${callId}`,
        widgetId: `widget-${callId}`,
        callId,
        title: 'A widget',
        description: '',
        html: '<p>chart</p>',
        mode: 'render',
        phase: 'ready',
        updatedAt: 1,
    };
}

describe('user sees an answer whose parts are backed by richer records', () => {
    it.each([true, false])(
        'user sees an inline image between the surrounding paragraphs when streaming is %s',
        async (isStreaming) => {
            const wrapper = render({
                isStreaming,
                parts: [
                    { id: '1', type: 'text', content: 'Before' },
                    {
                        id: '2',
                        type: 'image',
                        asset: {
                            key: 'receipt',
                            name: 'original.png',
                            size: 20,
                            mediaType: 'image/png',
                        },
                    },
                    { id: '3', type: 'text', content: 'After' },
                ],
            });
            await flushPromises();
            expect(
                wrapper
                    .findAll('.markdown, figure img')
                    .map((node) => node.attributes('src') ?? node.text())
            ).toEqual(['Before', '/original.png', 'After']);
        }
    );

    it('user sees the tool call when reopening a completed process', async () => {
        const wrapper = render({
            runStatus: 'completed',
            parts: [{ id: 'p1', type: 'tool_call', toolCall: toolCall('call-1', 'builtin__bash') }],
        });

        expect(wrapper.find('.tool-call').exists()).toBe(false);
        await wrapper.get('[data-run-trigger]').trigger('click');
        expect(wrapper.get('.tool-call').attributes('data-name')).toBe('builtin__bash');
    });

    it('user does not see the tool call behind a widget twice', () => {
        const wrapper = render({
            parts: [
                {
                    id: 'p1',
                    type: 'tool_call',
                    toolCall: toolCall('call-1', 'builtin__show_widget'),
                },
                { id: 'p2', type: 'widget', widgetId: 'widget-call-1' },
            ],
            widgets: [widget('call-1')],
        });

        expect(wrapper.find('.widget').exists()).toBe(true);
        expect(wrapper.find('.tool-call').exists()).toBe(false);
    });

    it('user sees an approval record attached to its call', () => {
        const wrapper = render({
            parts: [{ id: 'p1', type: 'approval', callId: 'call-9' }],
            approvals: [
                {
                    id: 'approval-9',
                    callId: 'call-9',
                    status: 'rejected',
                    title: 'Run a command',
                    description: '',
                    command: 'rm -rf build',
                    riskLabel: 'high',
                    reason: '',
                    commandLabel: 'Command',
                    approveLabel: 'Approve',
                    rejectLabel: 'Reject',
                    enterHint: '',
                    escHint: '',
                    keyboardApproveAt: 0,
                },
            ],
        });

        expect(wrapper.get('.approval').attributes('data-call')).toBe('call-9');
    });

    it('user sees no approval card when the record is missing', () => {
        const wrapper = render({
            parts: [{ id: 'p1', type: 'approval', callId: 'missing' }],
            approvals: [],
        });

        expect(wrapper.find('.approval').exists()).toBe(false);
    });

    it('user does not see an empty text part rendered as a blank block', () => {
        const wrapper = render({
            parts: [
                { id: 't1', type: 'text', content: '' },
                { id: 't2', type: 'text', content: 'Visible text' },
            ],
        });

        expect(wrapper.findAll('.markdown')).toHaveLength(1);
        expect(wrapper.get('.markdown').text()).toBe('Visible text');
    });

    it('user sees the answer marked final once streaming stops', () => {
        const wrapper = render({
            isStreaming: false,
            parts: [{ id: 't1', type: 'text', content: 'Finished' }],
        });

        expect(wrapper.get('.markdown').attributes('data-final')).toBe('true');
    });
});
