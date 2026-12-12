import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { ShortcutCaptureField } from '@/components/ui/shortcut-capture';

function classList(wrapper: ReturnType<typeof mount>): string[] {
    return [...(wrapper.element as HTMLElement).classList].sort();
}

describe('given the shortcut capture field', () => {
    it('user given the inline variant when the trigger renders then sees the inline capture layout and a readonly field', () => {
        const wrapper = mount(ShortcutCaptureField, {
            props: { displayValue: 'Ctrl+K', placeholder: 'Press a shortcut' },
        });

        expect(classList(wrapper)).toMatchSnapshot();
        expect((wrapper.element as HTMLInputElement).readOnly).toBe(true);
        expect(wrapper.attributes('value')).toBe('Ctrl+K');
        expect(wrapper.attributes('placeholder')).toBe('Press a shortcut');
    });

    it('user given the field variant when the capture state changes then sees the matching surface tone', () => {
        for (const state of ['idle', 'capturing', 'error'] as const) {
            const wrapper = mount(ShortcutCaptureField, { props: { variant: 'field', state } });
            expect(classList(wrapper)).toMatchSnapshot(state);
        }
    });

    it('user given a caller class when the field renders then sees it merged with the variant layout', () => {
        const wrapper = mount(ShortcutCaptureField, {
            props: { variant: 'field', class: 'cursor-pointer' },
        });

        expect(classList(wrapper)).toContain('cursor-pointer');
        expect(classList(wrapper)).toContain('rounded-control');
    });
});
