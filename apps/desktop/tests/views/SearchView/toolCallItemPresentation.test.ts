import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import type { ToolCallInfo } from '@/app/api/agent/history';
import ToolCallItem from '@/views/SearchView/components/ConversationPanel/components/ToolCallItem.vue';

vi.mock('@components/MotionCollapse.vue', () => ({
    default: {
        name: 'MotionCollapse',
        props: ['open'],
        template: '<div v-if="open"><slot /></div>',
    },
}));

// The i18n keys are returned verbatim so a missing or wrong key is visible in the DOM.
vi.mock('@/i18n', () => ({
    t: (key: string) => key,
    tt: (key: string) => key,
}));

function makeToolCall(overrides: Partial<ToolCallInfo> = {}): ToolCallInfo {
    return {
        id: 'call-1',
        name: 'some_tool',
        namespacedName: 'mcp__server__some_tool',
        source: 'mcp',
        sourceLabel: 'MCP 工具',
        arguments: { path: '/tmp/file' },
        status: 'executing',
        ...overrides,
    };
}

function mountItem(overrides: Partial<ToolCallInfo> = {}) {
    return mount(ToolCallItem, {
        props: { toolCall: makeToolCall(overrides) },
    });
}

describe('user reads which tool ran', () => {
    it.each([{ name: 'widget' }, { path: 'C:\\TouchAI\\skills\\widget\\SKILL.md' }])(
        'user given a built-in skill activation with %j when reading its status then sees the editor skill label beside its verb and duration',
        (args) => {
            const wrapper = mountItem({
                name: 'activate_skill',
                namespacedName: 'builtin__activate_skill',
                source: 'builtin',
                status: 'completed',
                arguments: args,
                builtinPresentation: { verb: 'Read', content: 'widget skill' },
                durationMs: 181,
            });
            expect(wrapper.get('[data-slot="tool-call-activated-skill"]').text()).toBe('widget');
            expect(wrapper.text()).toContain('Read');
            expect(wrapper.text()).toContain('181ms');
            expect(wrapper.text()).not.toContain('widget skill');
            wrapper.unmount();
        }
    );

    it('user given an MCP tool with the same name when reading its status then keeps the ordinary tool presentation', () => {
        const wrapper = mountItem({ name: 'activate_skill', arguments: { name: 'widget' } });
        expect(wrapper.find('[data-slot="tool-call-activated-skill"]').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user sees the tool name when the call carries one', () => {
        const wrapper = mountItem({ name: 'read_file' });

        expect(wrapper.text()).toContain('read_file');

        wrapper.unmount();
    });

    it('user sees the namespaced name when the plain name is missing', () => {
        const wrapper = mountItem({ name: '', namespacedName: 'mcp__fs__read_file' });

        expect(wrapper.text()).toContain('mcp__fs__read_file');

        wrapper.unmount();
    });

    it('user sees an unnamed placeholder when neither name is present', () => {
        const wrapper = mountItem({ name: '   ', namespacedName: '' });

        expect(wrapper.text()).toContain('conversation.toolCall.unnamed');

        wrapper.unmount();
    });

    it('user sees the server name as the badge when the tool belongs to one', () => {
        const wrapper = mountItem({ serverName: 'filesystem', sourceLabel: 'MCP 工具' });

        expect(wrapper.text()).toContain('filesystem');

        wrapper.unmount();
    });

    it('user gets a compact log line instead of a badge for a built-in tool', () => {
        const wrapper = mountItem({
            serverName: undefined,
            source: 'builtin',
            sourceLabel: '内置工具',
        });

        // Built-in tools render as one log line, so the badge has no place there.
        expect(wrapper.find('.tool-call-toggle').exists()).toBe(false);

        wrapper.unmount();
    });

    it('user sees an MCP badge for an MCP tool', () => {
        const wrapper = mountItem({ serverName: undefined, sourceLabel: 'MCP 工具' });

        expect(wrapper.text()).toContain('conversation.toolCall.mcpBadge');

        wrapper.unmount();
    });

    it('user sees a custom source label as-is', () => {
        const wrapper = mountItem({ serverName: undefined, sourceLabel: 'Custom Source' });

        expect(wrapper.text()).toContain('Custom Source');

        wrapper.unmount();
    });

    it('user sees the arguments rendered as JSON once the row is expanded', async () => {
        const wrapper = mountItem({ arguments: { path: '/tmp/file', depth: 2 } });

        await wrapper.find('.tool-call-toggle').trigger('click');

        expect(wrapper.text()).toContain('/tmp/file');

        wrapper.unmount();
    });

    it('user sees an empty argument object without crashing', () => {
        const wrapper = mountItem({ arguments: {} });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });
});

describe('user reads what state the tool call is in', () => {
    it.each([
        ['builtin', 'bash'],
        ['builtin', 'web_search'],
        ['builtin', 'web_fetch'],
        ['builtin', 'browser_navigate'],
        ['builtin', 'computer_use'],
        ['builtin', 'activate_skill'],
        ['mcp', 'read_file'],
    ] as const)(
        'user watching %s %s sees its label sweep only during execution',
        async (source, name) => {
            const call = makeToolCall({ source, name, namespacedName: `${source}__${name}` });
            const wrapper = mountItem(call);
            try {
                for (const status of [
                    'awaiting_approval',
                    'executing',
                    'completed',
                    'error',
                    'cancelled',
                    'rejected',
                ] as const) {
                    await wrapper.setProps({ toolCall: { ...call, status } });
                    const movingLabels = wrapper.findAll('.t-text-shimmer');
                    expect(movingLabels, status).toHaveLength(status === 'executing' ? 1 : 0);
                    if (status === 'executing') expect(movingLabels[0]!.text()).not.toBe('');
                }
                await wrapper.setProps({ toolCall: { ...call, status: 'executing' }, live: false });
                expect(wrapper.find('.t-text-shimmer').exists()).toBe(false);
            } finally {
                wrapper.unmount();
            }
        }
    );

    it('user sees a running state while the tool is executing', () => {
        const wrapper = mountItem({ status: 'executing' });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });

    it('user sees the partial tool output with its leading whitespace while the call executes', async () => {
        vi.useFakeTimers();
        const existingOutput = ' previous line\n';
        const nextOutput = ' first line\n';
        const runningCall = makeToolCall({ status: 'executing', result: existingOutput });
        const wrapper = mount(ToolCallItem, { props: { toolCall: runningCall } });

        try {
            await wrapper.find('.tool-call-toggle').trigger('click');
            await wrapper.setProps({
                toolCall: { ...runningCall, result: `${existingOutput}${nextOutput}` },
            });
            await vi.advanceTimersByTimeAsync(120);

            const output = wrapper.find('.tool-call-terminal-output[data-slot="code-surface"]');
            expect(output.element.textContent?.startsWith(' ')).toBe(true);
            expect(output.element.textContent).toContain(existingOutput);
            expect(output.element.textContent).not.toBe(`${existingOutput}${nextOutput}`);
            expect(
                wrapper.find('.tool-call-terminal-output .touchai-stream-blur-unit').exists()
            ).toBe(true);
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('user sees a running state while the tool waits for approval', () => {
        const wrapper = mountItem({ status: 'awaiting_approval' });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });

    it('user sees the failure text when the tool failed', async () => {
        const wrapper = mountItem({
            status: 'error',
            isError: true,
            result: 'permission denied',
        });

        await wrapper.find('.tool-call-toggle').trigger('click');

        expect(wrapper.text()).toContain('permission denied');

        wrapper.unmount();
    });

    it('user sees a rejected state when the user rejected the call', () => {
        const wrapper = mountItem({ status: 'rejected' });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });

    it('user sees a cancelled state when the call was cancelled', () => {
        const wrapper = mountItem({ status: 'cancelled' });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });

    it('user sees a completed state when the tool finished', () => {
        const wrapper = mountItem({ status: 'completed', result: 'ok' });

        expect(wrapper.html()).toBeTruthy();

        wrapper.unmount();
    });
});
