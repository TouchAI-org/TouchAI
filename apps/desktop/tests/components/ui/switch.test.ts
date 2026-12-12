// Copyright (c) 2026. 千诚. Licensed under GPL v3.

import Switch from '@components/ui/switch/Switch.vue';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

const mountSwitch = (props: Record<string, unknown> = {}) =>
    mount(Switch, {
        props,
        attachTo: document.body,
    });

const rootOf = (wrapper: ReturnType<typeof mountSwitch>) => wrapper.get('button');
const thumbOf = (wrapper: ReturnType<typeof mountSwitch>) => wrapper.get('span');

describe('user sees a toggle', () => {
    it('user given any legacy switch size prop when rendered then sees one unified 36x20 track and 16px thumb geometry', () => {
        for (const size of ['sm', 'md', 'lg'] as const) {
            const wrapper = mountSwitch({ size, modelValue: true });
            const rootClasses = rootOf(wrapper).classes();
            const thumbClasses = thumbOf(wrapper).classes();

            expect(rootClasses).toContain('h-5');
            expect(rootClasses).toContain('w-9');
            expect(rootClasses).toContain('data-[state=checked]:bg-control');
            expect(rootClasses).toContain('data-[state=unchecked]:bg-control-disabled');

            expect(thumbClasses).toContain('size-4');
            expect(thumbClasses).toContain('absolute');
            expect(thumbClasses).toContain('top-0.5');
            expect(thumbClasses).toContain('left-0.5');
            expect(thumbClasses).toContain('data-[state=checked]:translate-x-4');
            expect(thumbClasses).not.toContain('data-[state=checked]:translate-x-[18px]');
        }
    });

    describe('user flips the toggle', () => {
        it('user flips the toggle by clicking it', async () => {
            const wrapper = mountSwitch({ modelValue: false });
            await rootOf(wrapper).trigger('click');
            expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([true]);
        });

        it('user given a disabled switch when clicking then emits no update and shows disabled affordance', async () => {
            const wrapper = mountSwitch({ modelValue: false, disabled: true });
            const root = rootOf(wrapper);
            await root.trigger('click');
            expect(wrapper.emitted('update:modelValue')).toBeUndefined();
            expect(root.classes()).toContain('cursor-not-allowed');
        });

        it('user hears the toggle announced as a switch', () => {
            const root = rootOf(mountSwitch({ modelValue: true }));
            expect(root.attributes('role')).toBe('switch');
            expect(root.attributes('aria-checked')).toBe('true');
        });
    });
});
