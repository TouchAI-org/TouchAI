import { MARKDOWN_STREAM_ACTIVE_KEY } from '@components/markdown/streamingContext';
import MarkdownPrivacyText from '@components/MarkdownPrivacyText.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

describe('user reads streamed Markdown text', () => {
    it('user given a live Markdown answer receives more text then sees the complete answer fade in', async () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'text', content: 'hello', raw: 'hello' } },
            global: {
                provide: { [MARKDOWN_STREAM_ACTIVE_KEY as symbol]: computed(() => true) },
            },
        });

        try {
            await wrapper.setProps({
                node: { type: 'text', content: 'hello world', raw: 'hello world' },
            });

            expect(wrapper.text()).toBe('hello world');
            expect(wrapper.get('.text-node').text()).toBe('hello world');
            expect(wrapper.find('.text-node-stream-delta').text()).toBe('world');
        } finally {
            wrapper.unmount();
        }
    });

    it('user given live inline code receives more text then sees the complete code fade in', async () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'inline_code', code: 'const', raw: '`const`' } },
            global: {
                provide: { [MARKDOWN_STREAM_ACTIVE_KEY as symbol]: computed(() => true) },
            },
        });

        try {
            await wrapper.setProps({
                node: {
                    type: 'inline_code',
                    code: 'const answer = 42',
                    raw: '`const answer = 42`',
                },
            });

            expect(wrapper.text()).toBe('const answer = 42');
            expect(wrapper.get('code.inline-code').text()).toBe('const answer = 42');
            expect(wrapper.find('.inline-code-stream-delta').exists()).toBe(true);
        } finally {
            wrapper.unmount();
        }
    });

    it('user given settled Markdown sees plain text without a stream effect', () => {
        const wrapper = mount(MarkdownPrivacyText, {
            props: { node: { type: 'text', content: 'settled', raw: 'settled' } },
        });

        expect(wrapper.text()).toBe('settled');
        expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(false);
        expect(wrapper.find('.text-node-stream-delta').exists()).toBe(false);
        expect(wrapper.findAll('.text-node')).toHaveLength(1);
        wrapper.unmount();
    });
});
