import { MARKDOWN_STREAM_ACTIVE_KEY } from '@components/markdown/streamingContext';
import MarkdownPrivacyText from '@components/MarkdownPrivacyText.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

describe('user reads streamed Markdown text', () => {
    it('user given a live Latin word sees it stay together during reveal', () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'text', content: 'hello', raw: 'hello' } },
            global: {
                provide: { [MARKDOWN_STREAM_ACTIVE_KEY as symbol]: computed(() => true) },
            },
        });

        expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(1);
        expect(wrapper.find('.touchai-stream-word').text()).toBe('hello');
        wrapper.unmount();
    });

    it('user given live CJK text sees the complete text while it can wrap naturally', () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'text', content: '你好', raw: '你好' } },
            global: {
                provide: { [MARKDOWN_STREAM_ACTIVE_KEY as symbol]: computed(() => true) },
            },
        });

        expect(wrapper.text()).toBe('你好');
        expect(wrapper.findAll('.touchai-stream-blur-unit')).toHaveLength(1);
        expect(wrapper.find('.touchai-stream-word').exists()).toBe(false);
        wrapper.unmount();
    });

    it('user given settled Markdown sees plain text without a stream effect', () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'text', content: 'settled', raw: 'settled' } },
        });

        expect(wrapper.text()).toBe('settled');
        expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(false);
        expect(wrapper.findAll('.text-node')).toHaveLength(1);
        wrapper.unmount();
    });
});
