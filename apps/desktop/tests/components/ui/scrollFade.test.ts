// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import { ScrollFade } from '@components/ui/scroll-fade';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

describe('user scrolls a list with the shared fade', () => {
    it('user given a fading list when it renders then sees the shared mask attribute and a scroll viewport', () => {
        const wrapper = mount(ScrollFade, {
            attrs: { class: 'settings-scrollbar flex-1' },
            slots: { default: '<p>row</p>' },
            attachTo: document.body,
        });

        expect(wrapper.attributes('data-scroll-fade')).toBeDefined();
        expect(wrapper.classes()).toContain('overflow-y-auto');
        expect(wrapper.classes()).toContain('settings-scrollbar');
        expect(wrapper.attributes('style')).toContain('--scroll-fade-top');
        expect(wrapper.attributes('style')).toContain('--scroll-fade-bottom');
        expect(wrapper.text()).toContain('row');
    });

    it('user given a navigation list when it fades then still gets a real nav element instead of a wrapper div', () => {
        const wrapper = mount(ScrollFade, {
            props: { as: 'nav' },
            slots: { default: 'items' },
            attachTo: document.body,
        });

        expect(wrapper.element.tagName).toBe('NAV');
        expect(wrapper.attributes('data-scroll-fade')).toBeDefined();
    });
});
