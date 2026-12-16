import StreamedTextContent from '@components/StreamedTextContent.vue';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.useRealTimers();
});

describe('user reads text as it arrives', () => {
    it('user keeps newly received text after its blur settles', async () => {
        vi.useFakeTimers();
        const wrapper = mount(StreamedTextContent, {
            props: { text: '', animate: true },
        });

        try {
            await wrapper.setProps({ text: 'hello' });

            expect(wrapper.text()).toBe('hello');
            expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(5);

            await vi.advanceTimersByTimeAsync(401);

            expect(wrapper.text()).toBe('hello');
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(false);
        } finally {
            wrapper.unmount();
        }
    });
});
