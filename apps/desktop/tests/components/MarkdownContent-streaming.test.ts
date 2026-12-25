import { mount } from '@vue/test-utils';
import { type ParsedNode, parseMarkdownToStructure } from 'markstream-vue';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

vi.mock('markstream-vue', async (importOriginal) => {
    const original = await importOriginal<typeof import('markstream-vue')>();
    return {
        ...original,
        parseMarkdownToStructure: vi.fn(original.parseMarkdownToStructure),
        default: {
            name: 'MarkdownRender',
            props: [
                'content',
                'nodes',
                'final',
                'mode',
                'customId',
                'customMarkdownIt',
                'renderCodeBlocksAsPre',
                'smoothStreaming',
                'smoothStreamingOptions',
                'typewriter',
                'fade',
                'batchRendering',
                'parseCoalesceMs',
            ],
            template: '<div />',
        },
    };
});
vi.mock('@/app/api/windows/notifications', () => ({ notify: vi.fn() }));

import MarkdownContent from '@components/MarkdownContent.vue';

import { finishedMarkdownParser } from '@/utils/markdown/parserSetup';

const mathSource =
    '用两�?`$$` 包裹：\n\n' +
    String.raw`**示例1：高斯积�?*

$$
\int_{-\infty}^{+\infty} e^{-x^2}\,dx=\sqrt{\pi}
$$

**示例2：欧拉恒等式**

$$
e^{i\pi}+1=0
$$

**示例3：泰勒展开**

$$
f(x)=\sum_{n=0}^{\infty} x^n
$$

**示例4：矩�?*

$$
\begin{pmatrix}a&b\\c&d\end{pmatrix}
$$
`;

function mathBlocks(nodes: ParsedNode[]) {
    return nodes.filter(
        (node): node is Extract<ParsedNode, { type: 'math_block' }> => node.type === 'math_block'
    );
}

describe('MarkdownContent with the real streaming parser', () => {
    it.each([
        ['ordinary prose', 'auto'],
        ['Inline math $x^2$', 'auto'],
        ['```sh\necho $HOME\n```', 'auto'],
        ['```sh\necho $$ and \\[\n```', 'auto'],
        ['Inline code `$$ \\[`', 'auto'],
        [String.raw`\` literal $$ \``, false],
        ['```sh\necho $$\n```\n\n$$\nx^2\n$$', 'auto'],
        ['Inline code `$$`, then \\[\nx^2\n\\]', 'auto'],
        ['$$\nx^2\n$$', 'auto'],
        ['\\[\nx^2\n\\]', 'auto'],
        // 未闭合公式必须回退全量解析，否则增量 parser 会吞掉后续标题。
        ['$$\nx^2', false],
    ] as const)('selects the parser strategy for %s', (content, streamParse) => {
        vi.mocked(parseMarkdownToStructure).mockClear();
        const wrapper = mount(MarkdownContent, {
            props: { content, final: false, parseCoalesceMs: 0 },
        });
        try {
            expect(parseMarkdownToStructure).toHaveBeenLastCalledWith(content, expect.anything(), {
                final: false,
                streamParse,
            });
        } finally {
            wrapper.unmount();
        }
    });

    it('keeps headings out of math blocks across split closing delimiters', async () => {
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            for (const end of [1, 5, 16, 46, 73, 115, 180, mathSource.length]) {
                await wrapper.setProps({ content: mathSource.slice(0, end) });
                const blocks = mathBlocks(renderer.props('nodes'));
                for (const block of blocks) {
                    expect(block.content, `chunk ending at ${end}`).not.toContain('**示例');
                }
            }
            const streamingBlocks = mathBlocks(renderer.props('nodes'));
            expect(streamingBlocks).toHaveLength(4);
            expect(streamingBlocks.every((node) => !node.loading)).toBe(true);
            await wrapper.setProps({ final: true });
            expect(mathBlocks(renderer.props('nodes'))).toEqual(streamingBlocks);
        } finally {
            wrapper.unmount();
        }
    });

    it('keeps math boundaries stable for character-sized and varied chunks', async () => {
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            for (let seed = 0; seed < 20; seed += 1) {
                await wrapper.setProps({ content: '' });
                let state = seed;
                for (let end = 1; end <= mathSource.length; ) {
                    await wrapper.setProps({ content: mathSource.slice(0, end) });
                    for (const block of mathBlocks(renderer.props('nodes'))) {
                        expect(block.content, `seed ${seed}, chunk ${end}`).not.toContain(
                            '**\u793a\u4f8b'
                        );
                    }
                    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
                    end += seed === 0 ? 1 : 1 + (state % 70);
                }
            }
        } finally {
            wrapper.unmount();
        }
    });

    it('preserves bracket math, inline math, shell variables, and fenced code', async () => {
        const content =
            'Inline math $x^2$, path $HOME/project.\n\n\\[\n\\frac{1}{2}\n\\]\n\n## After math\n\n' +
            '```sh\necho $HOME\n```';
        const wrapper = mount(MarkdownContent, {
            props: { content, final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            const nodes: ParsedNode[] = renderer.props('nodes');
            expect(mathBlocks(nodes)).toHaveLength(1);
            expect(mathBlocks(nodes)[0]).toMatchObject({ content: '\\frac{1}{2}', loading: false });
            expect(JSON.stringify(nodes)).toContain('math_inline');
            expect(JSON.stringify(nodes)).toContain('$HOME/project');
            expect(nodes.find((node) => node.type === 'code_block')).toMatchObject({
                code: 'echo $HOME\n',
                loading: false,
            });
        } finally {
            wrapper.unmount();
        }
    });

    it('keeps code delimiters while detecting formulas later in the same message', () => {
        const content =
            '```sh\necho $$\necho \\[\n```\n\n' +
            'Inline markers `$$ \\[` are code.\n\n' +
            '$$\nx^2\n$$\n\n' +
            '\\[\n\\frac{1}{2}\n\\]\n\n' +
            '## After formulas\n\n' +
            '```sh\necho $$\n```';
        const wrapper = mount(MarkdownContent, {
            props: { content, final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            expect(parseMarkdownToStructure).toHaveBeenLastCalledWith(content, expect.anything(), {
                final: false,
                streamParse: 'auto',
            });
            const nodes = renderer.props('nodes') as ParsedNode[];
            expect(mathBlocks(nodes)).toHaveLength(2);
            expect(nodes.some((node) => node.type === 'heading')).toBe(true);
            const codeBlocks = nodes.filter(
                (node): node is Extract<ParsedNode, { type: 'code_block' }> =>
                    node.type === 'code_block'
            );
            expect(codeBlocks.map((node) => node.code)).toEqual([
                'echo $$\necho \\[\n',
                'echo $$\n',
            ]);
        } finally {
            wrapper.unmount();
        }
    });

    it('keeps incomplete formulas loading and completes them without waiting for final', async () => {
        const wrapper = mount(MarkdownContent, {
            props: { content: '$$\n\\frac{1}', final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            expect(mathBlocks(renderer.props('nodes'))[0]).toMatchObject({ loading: true });
            await wrapper.setProps({ content: '$$\n\\frac{1}{2}\n$$\n\n## After math\n\nText' });
            expect(mathBlocks(renderer.props('nodes'))).toHaveLength(1);
            expect(mathBlocks(renderer.props('nodes'))[0]).toMatchObject({
                content: '\\frac{1}{2}',
                loading: false,
            });
            expect(
                renderer.props('nodes').some((node: ParsedNode) => node.type === 'heading')
            ).toBe(true);
        } finally {
            wrapper.unmount();
        }
    });

    it('preserves streaming code and source newlines after a math block', async () => {
        const prefix = '$$\nx^2\n$$\n\n';
        const code = 'const value = "' + 'x'.repeat(300) + '";\n\nconsole.log(value);';
        const wrapper = mount(MarkdownContent, {
            props: { content: prefix + '```js\n' + code, final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            expect(
                renderer.props('nodes').find((node: ParsedNode) => node.type === 'code_block')
            ).toMatchObject({ code, loading: true });
            await wrapper.setProps({
                content: prefix + '```js\n' + code + '\n```\n\nDone',
                final: true,
            });
            expect(
                renderer.props('nodes').find((node: ParsedNode) => node.type === 'code_block')
            ).toMatchObject({ code: code + '\n', loading: false });
        } finally {
            wrapper.unmount();
        }
    });

    it('user given an inactive stream sees settled content without legacy typing effects', async () => {
        const wrapper = mount(MarkdownContent, {
            props: { content: 'Streaming answer', final: false },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            expect(renderer.props('content')).toBe('Streaming answer');
            expect(renderer.props('nodes')).toBeUndefined();
            expect(renderer.props('mode')).toBe('chat');
            expect(renderer.props('customId')).toBe('touchai');
            const customizeParser = renderer.props('customMarkdownIt') as (
                markdown: unknown
            ) => unknown;
            expect(customizeParser({})).toBe(finishedMarkdownParser);
            expect(renderer.props('smoothStreaming')).toBe(false);
            expect(renderer.props('typewriter')).toBeUndefined();
            expect(renderer.props('fade')).toBe(false);
            expect(renderer.props('batchRendering')).toBe(false);
            expect(renderer.props('parseCoalesceMs')).toBe(16);
            expect(renderer.props('smoothStreamingOptions')).toBeUndefined();
            const burst = 'Streaming answer ' + 'Received text. '.repeat(100);
            await wrapper.setProps({ content: burst });
            expect(renderer.props('content')).toBe(burst);
        } finally {
            wrapper.unmount();
        }
    });

    it('user given an active stream, when content arrives, then renders through the incremental path', async () => {
        const wrapper = mount(MarkdownContent, {
            props: { content: 'Streaming answer', final: false, streaming: true },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });
        try {
            expect(renderer.props('customId')).toBe('touchai-stream');
            expect(renderer.props('customMarkdownIt')).toBeUndefined();
            expect(renderer.props('fade')).toBe(true);

            await wrapper.setProps({ content: 'Streaming answer with more text' });
            expect(renderer.props('customMarkdownIt')).toBeUndefined();
        } finally {
            wrapper.unmount();
        }
    });

    it('user given a formatted streaming answer, when chunks arrive within one parse window, then renders the latest coalesced content', async () => {
        vi.useFakeTimers();
        let nextFrameId = 0;
        const frames = new Map<number, FrameRequestCallback>();
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            const id = ++nextFrameId;
            frames.set(id, callback);
            return id;
        });
        vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
            frames.delete(id);
        });

        const initial = 'Intro **bold**';
        const firstChunk = `${initial} first`;
        const latestChunk = `${initial} latest`;
        const wrapper = mount(MarkdownContent, {
            props: { content: initial, final: false, streaming: false, parseCoalesceMs: 80 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });

        const advanceFrame = async () => {
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach((callback) => callback(16));
            await nextTick();
        };

        try {
            await wrapper.setProps({ streaming: true });
            expect(renderer.props('content')).toBe(initial);

            await wrapper.setProps({ content: firstChunk });
            await advanceFrame();
            expect(renderer.props('content')).toBe(initial);

            await wrapper.setProps({ content: latestChunk });
            await advanceFrame();
            expect(renderer.props('content')).toBe(initial);

            await vi.advanceTimersByTimeAsync(79);
            expect(renderer.props('content')).toBe(initial);
            await vi.advanceTimersByTimeAsync(1);
            expect(renderer.props('content')).toBe(latestChunk);

            const terminal = `${latestChunk} terminal`;
            await wrapper.setProps({ content: terminal, final: true, streaming: false });
            expect(renderer.props('content')).toBe(terminal);
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('user given a finished stream during its reveal window, when the answer settles, then keeps the incremental renderer until the reveal ends', async () => {
        vi.useFakeTimers();
        const wrapper = mount(MarkdownContent, {
            props: { content: 'Streaming answer', final: false, streaming: true },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });

        try {
            await wrapper.setProps({ final: true, streaming: false });
            expect(renderer.props('customId')).toBe('touchai-stream');
            expect(renderer.props('customMarkdownIt')).toBeUndefined();

            await vi.advanceTimersByTimeAsync(151);
            expect(renderer.props('customId')).toBe('touchai');
            expect(renderer.props('customMarkdownIt')).toEqual(expect.any(Function));
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('user given a long plain answer, when text arrives continuously, then keeps the visible paragraphs responsive', async () => {
        vi.useFakeTimers();
        vi.mocked(parseMarkdownToStructure).mockClear();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });

        try {
            let content = '';
            for (let index = 0; index < 80; index += 1) {
                content += '这是一段持续到达的普通回答，用于验证长文本不会反复阻塞界面。';
                await wrapper.setProps({ content });
            }
            await vi.advanceTimersByTimeAsync(100);

            const nodes = renderer.props('nodes') as ParsedNode[];
            expect(nodes).toHaveLength(1);
            expect(nodes[0]).toMatchObject({
                type: 'paragraph',
                raw: content,
                children: [{ type: 'text', content, raw: content }],
            });
            expect(parseMarkdownToStructure).not.toHaveBeenCalled();
        } finally {
            wrapper.unmount();
        }
    });

    it('user given plain text that resembles Markdown, when it arrives, then preserves Markdown structures through the parser', async () => {
        vi.useFakeTimers();
        vi.mocked(parseMarkdownToStructure).mockClear();
        const wrapper = mount(MarkdownContent, {
            props: { content: '', final: false, streaming: true, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });

        try {
            await wrapper.setProps({ content: '# Title' });
            await vi.advanceTimersByTimeAsync(20);
            await nextTick();
            expect(renderer.props('nodes')).toEqual(
                expect.arrayContaining([expect.objectContaining({ type: 'heading' })])
            );
            expect(parseMarkdownToStructure).toHaveBeenCalled();
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('coalesces non-final content updates into one parse per window', async () => {
        vi.useFakeTimers();
        vi.mocked(parseMarkdownToStructure).mockClear();
        try {
            const wrapper = mount(MarkdownContent, {
                props: {
                    content: 'first',
                    final: false,
                    parseCoalesceMs: 80,
                    privacyAnnotations: [
                        {
                            start: 0,
                            end: 5,
                            original: 'first',
                            placeholder: '[EMAIL]',
                            kind: 'email',
                            messageId: 'test',
                            textHash: 'test',
                        },
                    ],
                },
            });
            // 首次渲染立即解析，用户不必等合并窗口。
            expect(parseMarkdownToStructure).toHaveBeenCalledTimes(1);

            for (let index = 0; index < 5; index += 1) {
                await wrapper.setProps({ content: `first ${'x'.repeat(index + 1)}` });
            }
            expect(parseMarkdownToStructure).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(80);
            expect(parseMarkdownToStructure).toHaveBeenCalledTimes(2);

            await wrapper.setProps({ content: 'first final', final: true });
            // 终态必须立即解析，不能被合并窗口延后。
            expect(parseMarkdownToStructure).toHaveBeenCalledTimes(3);

            wrapper.unmount();
        } finally {
            vi.useRealTimers();
        }
    });

    it('renders long streaming code blocks as plain pre until the message is final', async () => {
        const longCode = 'const value = 1;'.repeat(500);
        const wrapper = mount(MarkdownContent, {
            props: { content: '```ts\n' + longCode, final: false, parseCoalesceMs: 0 },
        });
        const renderer = wrapper.findComponent({ name: 'MarkdownRender' });

        try {
            expect(renderer.props('renderCodeBlocksAsPre')).toBe(true);

            await wrapper.setProps({ content: '```ts\n' + longCode + '\n```', final: true });
            expect(renderer.props('renderCodeBlocksAsPre')).toBe(false);
        } finally {
            wrapper.unmount();
        }
    });
});
