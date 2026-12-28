import MarkdownContent from '@components/MarkdownContent.vue';
import { installProductAnalytics } from '@tests/utils/productAnalytics';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale } from '@/i18n';

enableAutoUnmount(afterEach);

beforeEach(() => {
    installProductAnalytics();
    setLocale('zh-CN');
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('user reads a streamed Markdown answer', () => {
    it('user given a linkifiable address in a plain stream sees it linked before and after completion', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true },
        });

        try {
            await wrapper.setProps({ content: 'Visit www.example.com' });
            await vi.advanceTimersByTimeAsync(200);

            const link = wrapper.get('.touchai-markdown').get('a');
            expect(link.text()).toBe('www.example.com');
            const streamedHref = link.attributes('href');

            await wrapper.setProps({ final: true, streaming: false });
            await vi.advanceTimersByTimeAsync(200);

            const settledLink = wrapper.get('.touchai-markdown').get('a');
            expect(settledLink.text()).toBe('www.example.com');
            expect(settledLink.attributes('href')).toBe(streamedHref);
        } finally {
            wrapper.unmount();
        }
    });

    it.each([
        ['a leading line break', '\nHello'],
        ['leading spaces', '  Hello'],
    ])(
        'user given a paragraph starting with %s sees stable whitespace when streaming finishes',
        async (_description, content) => {
            vi.useFakeTimers();
            const wrapper = mount(MarkdownContent, {
                props: { content: '', final: false, streaming: true },
            });

            try {
                await wrapper.setProps({ content });
                await vi.advanceTimersByTimeAsync(200);
                const streamedText = wrapper.get('.touchai-markdown').element.textContent;

                await wrapper.setProps({ final: true, streaming: false });
                await vi.advanceTimersByTimeAsync(200);

                expect(wrapper.get('.touchai-markdown').element.textContent).toBe(streamedText);
            } finally {
                wrapper.unmount();
            }
        }
    );

    it.each([
        ['four leading spaces', '    print hello'],
        ['five leading spaces', '     print hello'],
        ['a leading tab', '\tprint hello'],
        ['a tab after spaces', '  \tprint hello'],
    ])(
        'user given indented code with %s while streaming, when the snapshot arrives, then keeps code formatting',
        async (_indent, content) => {
            vi.useFakeTimers();
            const wrapper = mount(MarkdownContent, {
                props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
            });

            try {
                await wrapper.setProps({ content });
                await vi.advanceTimersByTimeAsync(100);

                const code = wrapper.get('.touchai-markdown').get('pre');
                expect(code.text()).toContain('print hello');
            } finally {
                wrapper.unmount();
            }
        }
    );

    it('user given streamed prose, when a snapshot arrives, then reads the current paragraph', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
        });

        try {
            await wrapper.setProps({ content: 'A streamed answer' });
            await vi.advanceTimersByTimeAsync(100);

            const answer = wrapper.get('.touchai-markdown');
            expect(answer.text()).toBe('A streamed answer');
            expect(answer.get('p').text()).toBe('A streamed answer');
        } finally {
            wrapper.unmount();
        }
    });

    it('user given a streamed heading, when its snapshot arrives, then sees a heading element', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
        });

        try {
            await wrapper.setProps({ content: '# Title' });
            await vi.advanceTimersByTimeAsync(100);

            expect(wrapper.get('.touchai-markdown').get('h1').text()).toBe('Title');
        } finally {
            wrapper.unmount();
        }
    });

    it.each([
        ['1. First\n2. Second', 'ol li', ['First', 'Second']],
        ['1) First\n2) Second', 'ol li', ['First', 'Second']],
    ])(
        'user given %j, when it streams and finishes, then sees the same Markdown structure',
        async (content, selector, expected) => {
            vi.useFakeTimers();
            const wrapper = mount(MarkdownContent, {
                props: { content: '', final: false, streaming: true },
            });
            await wrapper.setProps({ content });
            await vi.advanceTimersByTimeAsync(100);

            const displayedItems = () => wrapper.findAll(selector).map((item) => item.text());
            expect(displayedItems()).toEqual(expected);

            await wrapper.setProps({ final: true, streaming: false });
            await vi.advanceTimersByTimeAsync(200);
            expect(displayedItems()).toEqual(expected);
        }
    );

    it('user given a live Markdown answer, when successive snapshots arrive, then sees the latest formatting and final text', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
        });
        const answer = wrapper.get('.touchai-markdown');

        await wrapper.setProps({ content: 'First **bold** answer.' });
        await vi.advanceTimersByTimeAsync(100);
        expect(answer.text()).toBe('First bold answer.');
        expect(answer.get('strong').text()).toBe('bold');

        await wrapper.setProps({ content: 'First intermediate answer.' });
        await wrapper.setProps({ content: 'Latest **visible** answer.' });
        await vi.advanceTimersByTimeAsync(100);
        expect(answer.text()).toBe('Latest visible answer.');
        expect(answer.get('strong').text()).toBe('visible');
        expect(answer.text()).not.toContain('intermediate');

        await wrapper.setProps({
            content: 'Latest **visible** answer. Finished.',
            final: true,
            streaming: false,
        });

        expect(answer.text()).toBe('Latest visible answer. Finished.');
        expect(answer.get('strong').text()).toBe('visible');
    }, 15_000);

    it('user given a streaming answer, when copying during reveal and after completion, then gets the same plain and rich text', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
            attachTo: document.body,
        });
        const container = wrapper.get('.touchai-markdown').element;
        const selection = window.getSelection();

        function copySelection() {
            selection?.removeAllRanges();
            const range = document.createRange();
            range.selectNodeContents(container);
            selection?.addRange(range);

            const clipboardData = { setData: vi.fn() };
            const event = new Event('copy', { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'clipboardData', { value: clipboardData });
            container.dispatchEvent(event);

            return {
                html:
                    clipboardData.setData.mock.calls.find(([type]) => type === 'text/html')?.[1] ??
                    '',
                text:
                    clipboardData.setData.mock.calls.find(([type]) => type === 'text/plain')?.[1] ??
                    '',
            };
        }

        try {
            await wrapper.setProps({ content: 'hello ' });
            await vi.advanceTimersByTimeAsync(100);
            await wrapper.setProps({ content: 'hello world' });
            await vi.advanceTimersByTimeAsync(100);
            expect(container.textContent).toBe('hello world');
            expect(container.querySelectorAll('.text-node-stream-delta').length).toBeGreaterThan(0);

            const streamingCopy = copySelection();
            expect(streamingCopy.html).not.toContain('stream-delta');
            await wrapper.setProps({ content: 'hello world', final: true, streaming: false });
            await vi.advanceTimersByTimeAsync(900);

            expect(container.textContent).toBe('hello world');
            expect(streamingCopy.text).toBe('hello world');
            expect(copySelection()).toEqual(streamingCopy);
        } finally {
            selection?.removeAllRanges();
            wrapper.unmount();
            vi.useRealTimers();
        }
    }, 15_000);
});
