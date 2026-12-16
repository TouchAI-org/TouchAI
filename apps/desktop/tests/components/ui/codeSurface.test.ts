// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/CodeSurface 的 class 快照与行为测试。
 *
 * 工具参数、工具结果、bash 输出、授权命令都渲染成这一种等宽表面；
 * markdown 代码块在 Vue 之外，但读同一组 --color-code-* token。
 */
import CodeSurface from '@components/ui/code-surface/CodeSurface.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

const mountCode = (props: Record<string, unknown> = {}) =>
    mount(CodeSurface, {
        props: { text: 'const value = 1;', ...props },
        attachTo: document.body,
    });

describe('user sees a code surface', () => {
    it('user sees literal text in a monospace block', () => {
        const wrapper = mountCode();

        expect(wrapper.element.tagName).toBe('PRE');
        expect(wrapper.attributes('data-slot')).toBe('code-surface');
        expect(wrapper.text()).toBe('const value = 1;');
        expect(wrapper.classes()).toContain('select-text');
        expect(wrapper.classes().sort()).toMatchSnapshot();
        for (const expected of ['font-mono', 'text-dense', 'bg-code-surface']) {
            expect(wrapper.classes()).toContain(expected);
        }
    });

    it.each(['plain', 'inset', 'strong'] as const)(
        'user sees variant=%s keep a stable class list',
        (variant) => {
            expect(mountCode({ variant }).classes().sort()).toMatchSnapshot();
        }
    );

    it('user can scroll a long block without the page growing', () => {
        const classes = mountCode({ scrollable: true }).classes();

        expect(classes).toContain('max-h-64');
        expect(classes).toContain('overflow-auto');
    });

    it('user scrolling a long block relies on the app-wide scrollbar skin instead of a local one', () => {
        for (const scrollable of [true, 'compact', 'short', false] as const) {
            const classes = mountCode({ scrollable }).classes();
            expect(classes.filter((name) => name.includes('scrollbar'))).toEqual([]);
        }
    });

    it('user sees live code advance from the buffer and settle as plain text', async () => {
        vi.useFakeTimers();
        const completeText = 'line one\nline two';
        const wrapper = mountCode({ text: '', streaming: true });

        try {
            await wrapper.setProps({ text: completeText });
            expect(wrapper.text()).toBe('');
            await vi.advanceTimersByTimeAsync(100);

            expect(wrapper.text()).toBe(completeText);
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(true);

            await wrapper.setProps({ streaming: false });
            await vi.advanceTimersByTimeAsync(300);
            expect(wrapper.text()).toBe(completeText);
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(true);

            await vi.advanceTimersByTimeAsync(420);
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(false);
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('user sees a long live URL wrap while its characters reveal', async () => {
        vi.useFakeTimers();
        const url = `https://example.test/${'long-path/'.repeat(12)}`;
        const wrapper = mountCode({ text: '', streaming: true });

        try {
            await wrapper.setProps({ text: url });
            await vi.advanceTimersByTimeAsync(100);

            expect(wrapper.text()).toBe(url);
            expect(wrapper.find('.touchai-stream-blur-unit').exists()).toBe(true);
            expect(wrapper.find('.touchai-stream-word').exists()).toBe(false);
        } finally {
            wrapper.unmount();
            vi.useRealTimers();
        }
    });

    it('user opening live output sees text received before the output panel mounted', () => {
        const alreadyReceived = 'first command result';
        const wrapper = mountCode({ text: alreadyReceived, streaming: true });

        expect(wrapper.text()).toBe(alreadyReceived);

        wrapper.unmount();
    });
});
