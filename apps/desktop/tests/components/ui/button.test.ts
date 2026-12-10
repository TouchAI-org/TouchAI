// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import Button from '@components/ui/button/Button.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountButton = (props: Record<string, unknown> = {}) =>
    mount(Button, {
        props,
        slots: { default: 'label' },
        attachTo: document.body,
    });

describe('user sees a button', () => {
    it('user given a floating navigation action when focusing then sees the shared raised control', () => {
        const wrapper = mountButton({ variant: 'floating', size: 'icon' });

        expect(wrapper.classes()).toContain('rounded-full');
        expect(wrapper.classes()).toContain('t-press');
        expect(wrapper.classes()).toContain('hairline');
        expect(wrapper.attributes('type')).toBe('button');
    });

    it('user given any button layout when pressing then gets unified .t-press tactile feedback and matte disabled styling', () => {
        for (const variant of [
            'default',
            'outline',
            'strong',
            'danger',
            'ghost-neutral',
            'logo',
        ] as const) {
            const classes = mountButton({ variant }).classes();
            expect(classes, `${variant} should carry t-press`).toContain('t-press');
            expect(classes, `${variant} should avoid legacy opacity-50 fade`).not.toContain(
                'disabled:opacity-50'
            );
        }
    });

    it('user given a settings strong button when rendered then keeps compact settings sizing without default inline-flex', () => {
        const classes = mountButton({ variant: 'strong' }).classes();
        for (const expected of [
            't-press',
            'bg-control',
            'rounded-control',
            'px-3.5',
            'py-1.5',
            'text-dense',
            'font-medium',
            'text-control-foreground',
            'disabled:bg-surface-sunken',
            'disabled:text-text-tertiary',
        ]) {
            expect(classes).toContain(expected);
        }
        expect(classes).not.toContain('inline-flex');
        expect(classes).not.toContain('disabled:pointer-events-none');
    });

    it('user given a settings icon button when rendered then keeps compact 32x32 geometry and ignores size overrides', () => {
        const withDefault = mountButton({ variant: 'ghost-neutral', size: 'default' }).classes();
        const withLarge = mountButton({ variant: 'ghost-neutral', size: 'lg' }).classes();

        expect(withDefault.sort()).toEqual(withLarge.sort());
        expect(withDefault).toContain('h-8');
        expect(withDefault).toContain('w-8');
        expect(withDefault).not.toContain('h-10');
    });

    it('user given an icon-xs button when clicking then benefits from an expanded 28px hit target', () => {
        const classes = mountButton({ size: 'icon-xs' }).classes();
        expect(classes).toContain('size-5');
        expect(classes).toContain('t-hit-expand');
    });

    it('user given a loading button when waiting then sees an in-place spinner with locked zero-jitter label layer', () => {
        const wrapper = mountButton({ loading: true });

        expect(wrapper.attributes('data-action-state')).toBe('loading');
        expect(wrapper.attributes('aria-busy')).toBe('true');
        expect(wrapper.attributes('disabled')).toBeDefined();
        expect(wrapper.find('.t-stack-grid').exists()).toBe(true);
        expect(wrapper.text()).toContain('label');
    });

    it('user given a failed Channel 1 action when retrying then sees dampened shake and warm charcoal retry without red fill', () => {
        const wrapper = mountButton({
            failed: true,
            retryLabel: 'Retry',
            errorHint: 'Network error',
        });

        expect(wrapper.get('button').attributes('data-action-state')).toBe('failed');
        expect(wrapper.get('button').classes()).toContain('t-shake-damp');
        expect(wrapper.get('button').classes()).not.toContain('bg-control-danger');
        expect(wrapper.get('button').text()).toContain('Retry');
    });

    it('user given an idle button wired for failure handling when reading its label then sees only its own text', () => {
        const wrapper = mountButton({
            failed: false,
            retryLabel: 'Retry',
        });

        expect(wrapper.attributes('data-action-state')).toBeUndefined();
        expect(wrapper.text()).toBe('label');
    });

    describe('user sees the button keep its call-site class', () => {
        it('user gets the call-site class alongside the variant classes', () => {
            const wrapper = mountButton({ class: 'custom-x' });
            expect(wrapper.classes()).toContain('custom-x');
            expect(wrapper.classes()).toContain('inline-flex');
        });

        it('user gets the call-site height and padding overrides', () => {
            const classes = mountButton({ variant: 'strong', class: 'px-3 py-1.5 h-9' }).classes();
            expect(classes).toContain('px-3');
            expect(classes).not.toContain('px-3.5');
            expect(classes).toContain('h-9');
        });
    });
});
