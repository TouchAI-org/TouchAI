// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/Highlight 的 class 快照与行为测试。
 *
 * 搜索命中与 markdown `<mark>` 必须看起来是同一种「这里匹配了」，
 * 所以两者共用这一个组件和同一组 --color-highlight-* token。
 */
import Highlight from '@components/ui/highlight/Highlight.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountHighlight = (props: Record<string, unknown> = {}) =>
    mount(Highlight, {
        props,
        slots: { default: 'matched text' },
        attachTo: document.body,
    });

describe('user sees a highlighted match', () => {
    it('user sees a match marked as a highlight', () => {
        const wrapper = mountHighlight();

        expect(wrapper.element.tagName).toBe('MARK');
        expect(wrapper.attributes('data-slot')).toBe('highlight');
        expect(wrapper.text()).toBe('matched text');
        expect(wrapper.classes().sort()).toMatchSnapshot();
        for (const expected of ['bg-highlight', 'text-highlight-foreground']) {
            expect(wrapper.classes()).toContain(expected);
        }
    });

    it('user given a tinted row when marking a match then sees the same fill-only emphasis', () => {
        const quiet = mountHighlight({ tone: 'quiet' }).classes();
        const defaultTone = mountHighlight().classes();

        expect(quiet).toEqual(defaultTone);
    });

    it('user can render a match inside text without breaking the line box', () => {
        const classes = mountHighlight({ as: 'span' }).classes();

        expect(mountHighlight({ as: 'span' }).element.tagName).toBe('SPAN');
        expect(classes).toContain('box-decoration-clone');
    });
});
