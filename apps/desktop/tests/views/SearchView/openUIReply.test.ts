import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    dispatchVisualReplyLink,
    dispatchVisualReplyPrompt,
    registerVisualReplyHost,
} from '@/components/visualReply/bridge';
import OpenUIReply from '@/views/SearchView/components/ConversationPanel/components/OpenUIReply.vue';

const wrappers: VueWrapper[] = [];

function render(response: string, isStreaming = false) {
    const wrapper = mount(OpenUIReply, {
        props: { response, isStreaming },
    });
    wrappers.push(wrapper);
    return wrapper;
}

afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    registerVisualReplyHost({ sendPrompt: vi.fn(), openLink: vi.fn() })();
    vi.restoreAllMocks();
});

describe('when a model returns a visual reply', () => {
    it('user given a streaming reply when its values change then sees the completed values without remounting', async () => {
        const wrapper = render('root = Root([Heading("Partial"), Metric("Revenue", "$4")])', true);
        const root = wrapper.element;
        await wrapper.setProps({
            response: 'root = Root([Heading("Complete"), Metric("Revenue", "$42")])',
            isStreaming: false,
        });
        expect(wrapper.element).toBe(root);
        expect(wrapper.text()).toContain('Complete');
        expect(wrapper.text()).toContain('$42');
        expect(wrapper.text()).not.toContain('Partial');
    });

    it('user sees real OpenUI components with parsed values', async () => {
        const wrapper = render(
            'root = Root([Heading("Quarterly revenue"), Metric("Q2 revenue", "$58k", "+12%"), BarChart("Revenue", [42, 58], ["Q1", "Q2"])])'
        );
        await flushPromises();

        expect(wrapper.text()).toContain('Quarterly revenue');
        expect(wrapper.text()).toContain('$58k');
        expect(wrapper.text()).toContain('+12%');
        expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('Revenue, Q1 42, Q2 58');
        expect(wrapper.findAll('.visual-reply-bar')).toHaveLength(2);
    });

    it('user sees the official split dashboard pattern with a funnel and percentage badges', async () => {
        const wrapper = render(
            'root = Root([Columns([BarChart("Bookings", [96, 104], ["D", "J"], "K")], [Funnel("Pipeline by stage", ["Prospecting", "Qualified"], [3000000, 2000000], ["$3.0M", "$2.0M"])]), DataTable(["Rep", "Share"], [["Maya Chen", "24%"], ["Leo Park", "21%"]])])'
        );
        await flushPromises();

        expect(wrapper.get('.visual-reply-columns')).toBeTruthy();
        expect(wrapper.findAll('.visual-reply-funnel-value').map((node) => node.text())).toEqual([
            '$3.0M',
            '$2.0M',
        ]);
        expect(wrapper.findAll('.visual-reply-percent').map((node) => node.text())).toEqual([
            '24%',
            '21%',
        ]);
    });

    it('user reads exact chart values with the keyboard and dismisses the readout', async () => {
        const wrapper = render('root = Root([BarChart("Revenue", [42, 58], ["Q1", "Q2"], "K")])');
        await flushPromises();

        const chart = wrapper.get('[role="application"]');
        await chart.trigger('focus');
        const tooltip = () =>
            new DOMWrapper(document.body).get('[data-testid="bar-chart-tooltip"]');
        expect(tooltip().text()).toContain('58K');

        await chart.trigger('keydown', { key: 'ArrowLeft' });
        const readout = tooltip();
        expect(readout.text()).toContain('Q1');
        expect(readout.text()).toContain('42K');

        await chart.trigger('keydown', { key: 'Escape' });
        expect(
            new DOMWrapper(document.body).find('[data-testid="bar-chart-tooltip"]').exists()
        ).toBe(false);
    });

    it('user does not retain a chart readout after moving focus to another control', async () => {
        const wrapper = render(
            'root = Root([BarChart("Revenue", [0, 58], ["Q1", "Q2"], "K"), ActionButton("Continue")])'
        );
        await flushPromises();

        const chart = wrapper.get('[role="application"]');
        await chart.trigger('focus');
        await chart.trigger('keydown', { key: 'ArrowLeft' });
        expect(
            new DOMWrapper(document.body).get('[data-testid="bar-chart-tooltip"]').text()
        ).toContain('0K');

        await chart.trigger('blur');
        expect(
            new DOMWrapper(document.body).find('[data-testid="bar-chart-tooltip"]').exists()
        ).toBe(false);
    });

    it('user can continue the conversation from an OpenUI action', async () => {
        const sendPrompt = vi.fn();
        registerVisualReplyHost({ sendPrompt, openLink: vi.fn() });
        const wrapper = render(
            'root = Root([ActionButton("Compare quarters", "Compare Q1 and Q2 revenue")])'
        );
        await wrapper.get('button').trigger('click');

        expect(sendPrompt).toHaveBeenCalledWith('Compare Q1 and Q2 revenue');
    });

    it('user cannot trigger conversation or link actions while the reply is streaming', async () => {
        const sendPrompt = vi.fn();
        const openLink = vi.fn();
        registerVisualReplyHost({ sendPrompt, openLink });
        const wrapper = render(
            'root = Root([ActionButton("Continue", "Summarize this chart"), LinkButton("Source", "https://example.com/report")])',
            true
        );

        const buttons = wrapper.findAll('button');
        expect(buttons).toHaveLength(2);
        expect(buttons.every((button) => (button.element as HTMLButtonElement).disabled)).toBe(
            true
        );
        await Promise.all(buttons.map((button) => button.trigger('click')));

        expect(sendPrompt).not.toHaveBeenCalled();
        expect(openLink).not.toHaveBeenCalled();
    });

    it('user sees no action from merely remounting a completed reply', async () => {
        const sendPrompt = vi.fn();
        registerVisualReplyHost({ sendPrompt, openLink: vi.fn() });
        const response = 'root = Root([ActionButton("Continue", "Summarize this chart")])';
        const wrapper = render(response, false);

        wrapper.unmount();
        const restored = render(response, false);
        await flushPromises();

        expect(sendPrompt).not.toHaveBeenCalled();
        expect((restored.get('button').element as HTMLButtonElement).disabled).toBe(false);
    });

    it('user triggers one action after streaming ends without remounting', async () => {
        const sendPrompt = vi.fn();
        registerVisualReplyHost({ sendPrompt, openLink: vi.fn() });
        const wrapper = render(
            'root = Root([ActionButton("Continue", "Summarize this chart")])',
            true
        );

        await wrapper.setProps({ isStreaming: false });
        expect((wrapper.get('button').element as HTMLButtonElement).disabled).toBe(false);
        await wrapper.get('button').trigger('click');

        expect(sendPrompt).toHaveBeenCalledTimes(1);
        expect(sendPrompt).toHaveBeenCalledWith('Summarize this chart');
    });

    it('user sees a generic error state when output is outside the component library', async () => {
        const wrapper = render('root = Root([UnknownCard("hello")])');
        await flushPromises();

        expect(wrapper.get('[data-testid="empty-state"]').attributes('data-empty-type')).toBe(
            'error'
        );
        expect(wrapper.get('[role="alert"]').text()).not.toContain('Unknown component');
    });

    it('user cannot trigger actions after the search host is disposed', () => {
        const sendPrompt = vi.fn();
        const dispose = registerVisualReplyHost({ sendPrompt, openLink: vi.fn() });
        dispose();

        expect(dispatchVisualReplyPrompt('continue')).toBe(false);
        expect(dispatchVisualReplyLink('https://example.com')).toBe(false);
        expect(sendPrompt).not.toHaveBeenCalled();
    });
});
