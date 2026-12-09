// Copyright (c) 2026. 千诚. Licensed under GPL v3.

/**
 * ui/Card 的 class 快照与行为测试。
 *
 * 主窗口的内容卡片（工具调用、代码块、授权记录、搜索来源）都从这一个组件出。
 * 快照锁住每种 surface 的 class，避免某个调用点重新长出自己的一套边框和阴影。
 */
import Card from '@components/ui/card/Card.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountCard = (props: Record<string, unknown> = {}) =>
    mount(Card, {
        props,
        slots: { default: 'content' },
        attachTo: document.body,
    });

describe('user sees a content card', () => {
    it('user sees the default card as a raised surface', () => {
        const wrapper = mountCard();

        expect(wrapper.attributes('data-slot')).toBe('card');
        expect(wrapper.text()).toBe('content');
        expect(wrapper.classes().sort()).toMatchSnapshot();
        for (const expected of ['bg-card', 'shadow-card']) {
            expect(wrapper.classes()).toContain(expected);
        }
        // Separation is fill and elevation; a card never draws a stroke.
        expect(wrapper.classes().some((name) => name.startsWith('border'))).toBe(false);
    });

    it.each(['raised', 'sunken', 'ghost', 'overlay', 'attachment'] as const)(
        'user sees variant=%s keep a stable class list',
        (variant) => {
            expect(mountCard({ variant }).classes().sort()).toMatchSnapshot();
        }
    );

    it.each(['none', 'tight', 'normal', 'roomy'] as const)(
        'user sees padding=%s keep a stable class list',
        (padding) => {
            expect(mountCard({ padding }).classes().sort()).toMatchSnapshot();
        }
    );

    it('user gets a hover affordance only when the card is interactive', () => {
        const staticClasses = mountCard().classes();
        const interactiveClasses = mountCard({ interactive: true }).classes();

        expect(staticClasses).not.toContain('hover:shadow-card-hover');
        expect(interactiveClasses).toContain('hover:shadow-card-hover');
        expect(interactiveClasses).toContain('hover:bg-card-hover');
        expect(interactiveClasses.some((name) => name.startsWith('border'))).toBe(false);
    });

    it('user can render the card as the control it wraps', () => {
        const wrapper = mountCard({ as: 'button', type: 'button' });

        expect(wrapper.element.tagName).toBe('BUTTON');
        expect(wrapper.attributes('type')).toBe('button');
    });

    it('user can override a card surface from the call site with another token', () => {
        const classes = mountCard({ class: 'bg-card-sunken' }).classes();

        expect(classes).toContain('bg-card-sunken');
        expect(classes).not.toContain('bg-card');
    });
});
