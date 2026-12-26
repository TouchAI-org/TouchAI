import { MARKDOWN_STREAM_ACTIVE_KEY } from '@components/markdown/streamingContext';
import MarkdownCodeBlock from '@components/MarkdownCodeBlock.vue';
import { mount } from '@vue/test-utils';
import type { CodeBlockNodeProps } from 'markstream-vue';
import { describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';

import { STREAMED_TEXT_BLUR_DURATION_MS } from '@/composables/useStreamedText';

const code = 'const value = 1;';

describe('user reads a streaming Markdown code block', () => {
    it('user sees code letters animate until their final blur finishes', async () => {
        vi.useFakeTimers();
        const node: CodeBlockNodeProps['node'] = {
            type: 'code_block',
            language: 'ts',
            code,
            raw: code,
            diff: false,
            loading: true,
        };
        const wrapper = mount(MarkdownCodeBlock, {
            props: {
                node,
                showHeader: false,
                showCopyButton: false,
                showCollapseButton: false,
            },
            global: {
                provide: { [MARKDOWN_STREAM_ACTIVE_KEY as symbol]: computed(() => true) },
                stubs: {
                    CodeBlockNode: {
                        name: 'CodeBlockNode',
                        props: ['node'],
                        template: '<pre data-renderer="settled-code">{{ node.code }}</pre>',
                    },
                },
            },
        });

        try {
            expect(
                wrapper
                    .findAll('.markdown-code-streaming-line-content')
                    .map((line) => line.text())
                    .join('\n')
            ).toBe(code);
            expect(wrapper.find('.markdown-code-streaming-line-number').text()).toBe('1');
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(true);

            await wrapper.setProps({ node: { ...node, loading: false } });
            await vi.advanceTimersByTimeAsync(STREAMED_TEXT_BLUR_DURATION_MS - 1);
            expect(wrapper.find('.markdown-code-streaming-pre').exists()).toBe(true);

            await vi.advanceTimersByTimeAsync(1);
            expect(wrapper.find('.markdown-code-streaming-pre').exists()).toBe(false);
            expect(wrapper.get('[data-renderer="settled-code"]').text()).toBe(code);
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });
});
