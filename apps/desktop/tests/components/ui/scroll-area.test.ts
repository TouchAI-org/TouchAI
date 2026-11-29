import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';

import { ScrollArea, ScrollAreaViewport } from '@/components/ui/scroll-area';

describe('given a scroll area with selectable content', () => {
    it('user reaches the named viewport by keyboard and sees the shared scrollbar styling', async () => {
        const view = mount(ScrollArea, {
            props: { type: 'always' },
            attachTo: document.body,
            slots: {
                default: () =>
                    h(ScrollAreaViewport, { 'aria-label': 'Files' }, () =>
                        h('button', 'Select file')
                    ),
            },
        });
        try {
            await flushPromises();
            const viewport = view.get('[aria-label="Files"]');
            expect(viewport.attributes('tabindex')).toBe('0');
            (viewport.element as HTMLElement).focus();
            expect(document.activeElement).toBe(viewport.element);
            expect(viewport.get('button').text()).toBe('Select file');
            expect(view.classes().sort()).toMatchSnapshot();
            expect(view.get('[data-orientation="vertical"]').classes().sort()).toMatchSnapshot();
            expect(view.get('[data-slot="scroll-area-thumb"]').classes().sort()).toMatchSnapshot();
        } finally {
            view.unmount();
        }
    });
});
