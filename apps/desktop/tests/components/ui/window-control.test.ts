import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { WindowControlButton } from '@/components/ui/window-control';

function classList(wrapper: ReturnType<typeof mount>): string[] {
    return [...(wrapper.element as HTMLElement).classList].sort();
}

describe('given a window control button', () => {
    it('user given the default control when the title bar renders then sees the square chrome geometry that leaves the drag region', () => {
        const wrapper = mount(WindowControlButton, { props: { label: 'Minimize' } });

        expect(classList(wrapper)).toMatchSnapshot();
        expect(wrapper.attributes('aria-label')).toBe('Minimize');
        expect(wrapper.attributes('data-tauri-drag-region')).toBe('false');
        expect(wrapper.attributes('data-focus-managed')).toBeDefined();
        expect(wrapper.attributes('type')).toBe('button');
    });

    it('user given the close control when hovering then sees the danger tone instead of the neutral hover', () => {
        const wrapper = mount(WindowControlButton, {
            props: { label: 'Close', tone: 'close' },
        });

        expect(classList(wrapper)).toMatchSnapshot();
        expect(classList(wrapper)).toContain('hover:bg-control-danger-hover');
        expect(classList(wrapper)).toContain('hover:text-text-inverse');
    });

    it('user given a caller test hook when the control renders then sees the hook kept alongside the chrome classes', () => {
        const wrapper = mount(WindowControlButton, {
            props: { label: 'Close' },
            attrs: { 'data-testid': 'settings-window-close' },
        });

        expect(wrapper.attributes('data-testid')).toBe('settings-window-close');
        expect(classList(wrapper)).toContain('w-11');
        expect(classList(wrapper)).toContain('h-full');
    });
});
