import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

import { useImagePreview } from '@/components/ui/image-preview/useImagePreview';

const PreviewHost = defineComponent({
    setup() {
        const preview = useImagePreview();
        return { open: preview.open };
    },
    render() {
        return h('div', [
            h('div', { contenteditable: 'true', role: 'textbox' }),
            h('button', 'Preview'),
        ]);
    },
});

beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
    }));
});
afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

describe('user closes an image preview', () => {
    it.each(['composer', 'thumbnail'] as const)(
        'user opening from the %s returns to the same focus when the preview closes',
        async (origin) => {
            const wrapper = mount(PreviewHost, { attachTo: document.body });
            const trigger = wrapper.get('button').element;
            const previous =
                origin === 'composer'
                    ? (wrapper.get('[role="textbox"]').element as HTMLElement)
                    : trigger;
            previous.focus();
            await wrapper.vm.open(
                [
                    {
                        src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                        name: 'image',
                    },
                ],
                0,
                trigger
            );
            expect(document.querySelector('.pswp')).not.toBeNull();
            document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
            await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
            expect(document.activeElement).toBe(previous);
            wrapper.unmount();
        }
    );
});
