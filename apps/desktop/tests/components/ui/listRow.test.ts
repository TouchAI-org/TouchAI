// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/ListRow 的 class 快照与行为测试。
 *
 * 会话历史和模型选择列表共用这一个行组件，三个状态各自只有一种定义：
 * default / active（指针或方向键所在行）/ selected（面板正在展示的行）。
 */
import ListRow from '@components/ui/list-row/ListRow.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountRow = (props: Record<string, unknown> = {}) =>
    mount(ListRow, {
        props,
        slots: { default: 'row content' },
        attachTo: document.body,
    });

describe('user sees a list row', () => {
    it('user sees an actionable row rendered as a button by default', () => {
        const wrapper = mountRow();

        expect(wrapper.element.tagName).toBe('BUTTON');
        expect(wrapper.attributes('data-slot')).toBe('list-row');
        expect(wrapper.attributes('data-state')).toBe('default');
        expect(wrapper.text()).toBe('row content');
        expect(wrapper.classes().sort()).toMatchSnapshot();
    });

    it.each(['default', 'active', 'selected'] as const)(
        'user sees state=%s keep a stable class list',
        (state) => {
            const wrapper = mountRow({ state });

            expect(wrapper.attributes('data-state')).toBe(state);
            expect(wrapper.classes().sort()).toMatchSnapshot();
        }
    );

    it('user sees the row under the pointer highlighted with the shared accent', () => {
        const classes = mountRow({ state: 'active' }).classes();

        expect(classes).toContain('bg-row-active');
        expect(classes.some((name) => name.startsWith('border'))).toBe(false);
    });

    it('user sees the open row distinguished from the one under the pointer', () => {
        const active = mountRow({ state: 'active' }).classes();
        const selected = mountRow({ state: 'selected' }).classes();

        expect(active).toContain('bg-row-active');
        expect(selected).toContain('bg-row-selected');
        expect(active).not.toContain('bg-row-selected');
    });

    it('user cannot interact with a disabled row', () => {
        expect(mountRow({ disabled: true }).classes()).toContain('pointer-events-none');
    });
});
