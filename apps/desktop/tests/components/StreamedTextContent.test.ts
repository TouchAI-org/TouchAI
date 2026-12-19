import StreamedTextContent from '@components/StreamedTextContent.vue';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.useRealTimers();
});

describe('user reads text as it arrives', () => {
    it('user receives a large Chinese burst then keeps it readable with a bounded reveal', async () => {
        const text = '中文流式回答'.repeat(200);
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            await wrapper.setProps({ text });

            expect(wrapper.text()).toBe(text);
            expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(1);
        } finally {
            wrapper.unmount();
        }
    });

    it('user receives Chinese text across render windows then sees a bounded reveal with complete output', async () => {
        vi.useFakeTimers();
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            let text = '';
            for (let chunk = 0; chunk < 10; chunk += 1) {
                text += '中文';
                await wrapper.setProps({ text });
                await vi.advanceTimersByTimeAsync(50);
            }

            expect(wrapper.text()).toBe(text);
            expect(wrapper.findAll('.touchai-stream-blur-unit').length).toBeLessThanOrEqual(3);
        } finally {
            wrapper.unmount();
        }
    });

    it('user keeps newly received text after its brief reveal settles', async () => {
        vi.useFakeTimers();
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            await wrapper.setProps({ text: 'hello' });

            expect(wrapper.text()).toBe('hello');
            expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(1);

            await vi.advanceTimersByTimeAsync(151);

            expect(wrapper.text()).toBe('hello');
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(false);
        } finally {
            wrapper.unmount();
        }
    });

    it('user receives text after a pause then sees the new characters fade in', async () => {
        vi.useFakeTimers();
        let clock = 0;
        vi.spyOn(performance, 'now').mockImplementation(() => clock);
        const wrapper = mount(StreamedTextContent, {
            props: { text: 'first', animate: true },
        });

        try {
            clock = 5_000;
            await vi.advanceTimersByTimeAsync(5_000);
            await wrapper.setProps({ text: 'first second', animate: true });
            clock = 5_001;
            await vi.advanceTimersByTimeAsync(1);

            expect(wrapper.text()).toBe('first second');
            expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(3);
        } finally {
            wrapper.unmount();
            vi.restoreAllMocks();
        }
    });

    it('user receives a character after a long code line then keeps settled text in one compact run', async () => {
        const settledText = 'x'.repeat(2_000);
        const wrapper = mount(StreamedTextContent, {
            props: { text: settledText, animate: false, keepWordsTogether: false },
        });

        try {
            await wrapper.setProps({ text: `${settledText}x`, animate: true });

            const renderedText = wrapper.get('.touchai-streamed-text');
            expect(renderedText.element.textContent).toBe(`${settledText}x`);
            expect(renderedText.element.childNodes.length).toBeLessThan(20);
        } finally {
            wrapper.unmount();
        }
    });
});
