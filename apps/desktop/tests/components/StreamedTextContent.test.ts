import StreamedTextContent from '@components/StreamedTextContent.vue';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('user reads text as it arrives', () => {
    it('user given settled text, when more text arrives, then only the appended text starts revealing', async () => {
        const wrapper = mount(StreamedTextContent, {
            props: { text: 'answer 👩‍💻', animate: false },
        });
        try {
            await wrapper.setProps({ text: 'answer 👩‍💻 continues', animate: true });
            expect(wrapper.text()).toBe('answer 👩‍💻 continues');
            expect(
                wrapper
                    .findAll('.touchai-stream-blur-unit')
                    .map((unit) => unit.element.textContent)
                    .join('')
            ).toBe(' continues');
        } finally {
            wrapper.unmount();
        }
    });

    it('user given overlapping reveals, when the earlier reveal finishes, then keeps the later reveal running', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(0);
        vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
        const wrapper = mount(StreamedTextContent, { props: { text: '甲乙', animate: true } });
        try {
            await vi.advanceTimersByTimeAsync(100);
            await wrapper.setProps({ text: '甲乙丙丁' });
            const laterReveal = wrapper
                .findAll('.touchai-stream-blur-unit')
                .find((unit) => unit.text().includes('丙丁'))!.element;

            await vi.advanceTimersByTimeAsync(51);

            expect(wrapper.text()).toBe('甲乙丙丁');
            // Replacing this node would restart its in-flight CSS animation.
            expect(
                wrapper
                    .findAll('.touchai-stream-blur-unit')
                    .find((unit) => unit.text().includes('丙丁'))!.element
            ).toBe(laterReveal);
        } finally {
            wrapper.unmount();
        }
    });

    it('user given a split grapheme, when its continuation arrives, then sees the joined character intact', async () => {
        const wrapper = mount(StreamedTextContent, {
            props: { text: '👩', animate: false, keepWordsTogether: false },
        });
        try {
            await wrapper.setProps({ text: '👩‍💻 works', animate: true });
            expect(wrapper.text()).toBe('👩‍💻 works');
            expect(wrapper.get('.touchai-stream-blur-unit').element.textContent).toBe('👩‍💻 works');
        } finally {
            wrapper.unmount();
        }
    });

    it('user given a large Chinese burst, when it is rendered, then sees the complete text', async () => {
        const text = '中文流式回答'.repeat(200);
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            await wrapper.setProps({ text });

            expect(wrapper.text()).toBe(text);
        } finally {
            wrapper.unmount();
        }
    });

    it('user given Chinese text across render windows, when chunks arrive, then sees the complete output', async () => {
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
        } finally {
            wrapper.unmount();
        }
    });

    it('user given newly received text, when its reveal settles, then keeps the complete answer visible', async () => {
        vi.useFakeTimers();
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            await wrapper.setProps({ text: 'hello' });

            expect(wrapper.text()).toBe('hello');

            await vi.advanceTimersByTimeAsync(151);

            expect(wrapper.text()).toBe('hello');
        } finally {
            wrapper.unmount();
        }
    });

    it('user given a paused stream, when new text arrives, then sees the new characters fade in', async () => {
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
            const activeUnits = wrapper.findAll('.touchai-stream-blur-unit');
            const delays = activeUnits.map((unit) =>
                Number.parseFloat(
                    unit.attributes('style')?.match(/--stream-unit-delay:\s*(-?[\d.]+)ms/)?.[1] ??
                        '0'
                )
            );
            expect(activeUnits.length).toBeGreaterThan(0);
            expect(Math.min(...delays)).toBeGreaterThan(-17);
        } finally {
            wrapper.unmount();
            vi.restoreAllMocks();
        }
    });

    it('user given a long settled code line, when a character arrives, then keeps the output in one compact run', async () => {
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
