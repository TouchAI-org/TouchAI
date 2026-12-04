import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';

useTestPrivacyWindow();

import { mockTauriCommand } from '@tests/utils/tauri';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionMessage, ToolCallInfo, WidgetInfo } from '@/app/api/agent/history';
import { setLocale } from '@/i18n';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';

/*
 * The existing AssistantMessage test covers reasoning blocks. This file covers the
 * rest of the message shell: the request-state line, the status line, the copy and
 * regenerate actions, the streaming indicator, and the parts that must not be shown
 * twice (a tool call backed by a widget, an approval with no matching record).
 */

const clipboardWriteTextMock = vi.hoisted(() => vi.fn());
const notifyMock = vi.hoisted(() => vi.fn());
const askUserStoreMock = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/stores/askUser', () => ({
    useAskUserStore: () => askUserStoreMock,
}));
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
    askUserStoreMock.current = null;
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

    it('user sees the retry state in the pending answer row instead of the typing dots', () => {
        const wrapper = render({
            content: '',
            isStreaming: true,
            statusText: 'Retrying (2/5)',
        });

        const requestStatus = wrapper.get('[data-request-status]');
        expect(requestStatus.text()).toBe('Retrying (2/5)');
        expect(requestStatus.findAll('.dot')).toHaveLength(0);
        expect(wrapper.text().split('Retrying (2/5)')).toHaveLength(2);
    });

    it('user sees the typing dots again once the retry starts answering', () => {
        const wrapper = render({ content: 'Recovered text', isStreaming: true });

        expect(wrapper.get('[data-request-status]').findAll('.dot')).toHaveLength(3);
    });

    it('user sees only the retry state while retry owns the pending row', async () => {
        const wrapper = render({ isStreaming: true, statusText: 'Retrying (1/5)' });

        expect(wrapper.find('.request-status-text').exists()).toBe(false);
        expect(wrapper.get('[data-request-status]').text()).toBe('Retrying (1/5)');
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
    it('user sees the typing indicator and a real waiting state while the model has no parts yet', () => {
        const wrapper = render({ isStreaming: true });

        expect(wrapper.findAll('[data-request-status] .dot')).toHaveLength(3);
        expect(wrapper.get('.request-status-text').text()).toBe('等待模型响应');
        expect(wrapper.get('[data-request-status]').text()).not.toContain('快捷键');
    });

    it('user sees the command currently being run', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [
                {
                    id: 'p1',
                    type: 'tool_call',
                    toolCall: {
                        ...toolCall('call-1', 'builtin__bash'),
                        arguments: { command: 'sleep 2' },
                        status: 'executing',
                    },
                },
            ],
        });

        expect(wrapper.get('.request-status-text').text()).toBe('正在运行：sleep 2');
    });

    it('user sees the name of a non-shell tool currently being run', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [
                {
                    id: 'p1',
                    type: 'tool_call',
                    toolCall: {
                        ...toolCall('call-1', 'filesystem__read_file'),
                        status: 'executing',
                    },
                },
            ],
        });

        expect(wrapper.get('.request-status-text').text()).toBe('正在使用 read_file');
    });

    it('user sees the approval state while a tool waits for them', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [
                {
                    id: 'p1',
                    type: 'tool_call',
                    toolCall: {
                        ...toolCall('call-1', 'builtin__bash'),
                        status: 'awaiting_approval',
                    },
                },
            ],
        });

        expect(wrapper.get('.request-status-text').text()).toBe('等待用户批准后继续执行...');
    });

    it('user sees active reasoning rather than a setup hint', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [{ id: 'r1', type: 'reasoning', content: 'Working', isStreaming: true }],
        });

        expect(wrapper.get('.request-status-text').text()).toBe('思考中');
    });

    it('user sees reply generation once the model starts producing content', () => {
        const wrapper = render({
            isStreaming: true,
            parts: [{ id: 't1', type: 'text', content: 'Partial reply' }],
        });

        expect(wrapper.get('.request-status-text').text()).toBe('正在生成回复');
    });

    it('user sees no typing indicator once the answer finishes', () => {
        const wrapper = render({ isStreaming: false });

        expect(wrapper.find('[data-request-status] .dot').exists()).toBe(false);
    });

    it('user sees no typing indicator while a question panel owns the turn', () => {
        askUserStoreMock.current = { question: 'Anything else?' };

        const wrapper = render({ isStreaming: true });

        expect(wrapper.find('[data-request-status] .dot').exists()).toBe(false);
    });

    it('user stops seeing the request status when the answer arrives', async () => {
        const wrapper = render({ isStreaming: true });
        expect(wrapper.find('.request-status-text').exists()).toBe(true);

        await wrapper.setProps({ message: { ...wrapper.props('message'), isStreaming: false } });

        expect(wrapper.find('.request-status-text').exists()).toBe(false);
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
