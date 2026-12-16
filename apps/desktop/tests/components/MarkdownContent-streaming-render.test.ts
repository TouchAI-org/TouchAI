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
    it('user receives successive Markdown snapshots then sees the latest emphasis and final text', async () => {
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

    it('user copies text while its letters reveal then keeps both clipboard formats after the answer settles', async () => {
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
            await wrapper.setProps({ content: 'hello world' });
            await vi.advanceTimersByTimeAsync(100);
            expect(container.textContent).toBe('hello world');
            expect(container.querySelectorAll('.touchai-stream-blur-unit').length).toBeGreaterThan(
                0
            );

            const streamingCopy = copySelection();
            await wrapper.setProps({ content: 'hello world', final: true, streaming: false });
            await vi.advanceTimersByTimeAsync(900);

            expect(container.textContent).toBe('hello world');
            expect(container.querySelectorAll('.touchai-stream-blur-unit')).toHaveLength(0);
            expect(streamingCopy.text).toBe('hello world');
            expect(copySelection()).toEqual(streamingCopy);
        } finally {
            selection?.removeAllRanges();
            wrapper.unmount();
            vi.useRealTimers();
        }
    }, 15_000);
});
