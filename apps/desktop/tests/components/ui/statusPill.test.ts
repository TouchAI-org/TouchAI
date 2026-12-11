// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/StatusPill 的 class 快照与行为测试。
 *
 * 工具调用、bash 面板和已处理的审批卡共用这一套状态色。
 * tone 描述结果而不是颜色，所以同一个结果不会在三个地方呈现三种红。
 */
import StatusPill from '@components/ui/status-pill/StatusPill.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountPill = (props: Record<string, unknown> = {}) =>
    mount(StatusPill, {
        props,
        slots: { default: '已完成' },
        attachTo: document.body,
    });

describe('user reads a tool status', () => {
    it('user sees a neutral pill by default', () => {
        const wrapper = mountPill();

        expect(wrapper.attributes('data-slot')).toBe('status-pill');
        expect(wrapper.attributes('data-tone')).toBe('neutral');
        expect(wrapper.text()).toBe('已完成');
        expect(wrapper.classes().sort()).toMatchSnapshot();
    });

    it.each(['running', 'success', 'warning', 'danger', 'neutral'] as const)(
        'user sees tone=%s keep a stable class list',
        (tone) => {
            expect(mountPill({ tone }).classes().sort()).toMatchSnapshot();
        }
    );

    it('user sees a running status breathe with the shared motion token', () => {
        const wrapper = mountPill({ tone: 'running', pulse: true });
        const dot = wrapper.get('[aria-hidden="true"]');

        expect(dot.classes()).toContain('t-status-pulse');
        expect(dot.classes()).toContain('bg-current');
    });

    it('user sees a finished status without a moving dot', () => {
        expect(mountPill({ tone: 'success' }).find('[aria-hidden="true"]').exists()).toBe(false);
    });

    it('user sees status text without a pill surface in a dense header', () => {
        const pill = mountPill({ tone: 'danger' }).classes();
        const text = mountPill({ tone: 'danger', appearance: 'text' }).classes();

        expect(pill).toContain('rounded-badge');
        expect(pill).toContain('bg-status-danger-surface');
        expect(text).not.toContain('rounded-badge');
        expect(text).toContain('text-status-danger');
    });
});
