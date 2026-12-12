import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { DragHandle } from '@/components/ui/drag-handle';

function classList(wrapper: ReturnType<typeof mount>): string[] {
    return [...(wrapper.element as HTMLElement).classList].sort();
}

describe('given the drag handle', () => {
    it('user given the plain grip when a settings row renders then sees the compact grip with the six dots', () => {
        const wrapper = mount(DragHandle, { props: { label: 'Reorder provider' } });

        expect(classList(wrapper)).toMatchSnapshot();
        expect(wrapper.attributes('aria-label')).toBe('Reorder provider');
        expect(wrapper.findAll('span span')).toHaveLength(6);
        expect(wrapper.attributes('type')).toBe('button');
    });

    it('user given the raised grip when a chain card renders then sees the bordered surface with the smaller dots', () => {
        const wrapper = mount(DragHandle, { props: { size: 'md', tone: 'raised' } });

        expect(classList(wrapper)).toMatchSnapshot();
        expect(classList(wrapper)).toContain('bg-surface-raised');
        expect(wrapper.get('span span').classes()).toContain('size-0.75');
    });

    it('user given a disabled or caller-styled grip when it renders then sees the caller class win and the button disabled', () => {
        const wrapper = mount(DragHandle, {
            props: { disabled: true, class: 'cursor-default opacity-50' },
        });

        expect(wrapper.attributes('disabled')).toBeDefined();
        expect(classList(wrapper)).toContain('cursor-default');
        expect(classList(wrapper)).toContain('opacity-50');
    });
});
