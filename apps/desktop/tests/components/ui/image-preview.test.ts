import { mockImageDecoding } from '@tests/utils/imageDecoding';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, provide, ref } from 'vue';

import {
    imagePreviewBoundaryKey,
    useImagePreview,
} from '@/components/ui/image-preview/useImagePreview';
import { t } from '@/i18n';
import ConversationToolbar from '@/views/SearchView/components/ConversationPanel/components/ConversationToolbar.vue';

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

const PreviewConsumer = defineComponent({
    setup(_, { expose }) {
        const preview = useImagePreview();
        expose({ open: preview.open });
        return () => null;
    },
});

const BoundedPreviewHost = defineComponent({
    setup() {
        const card = ref<HTMLElement | null>(null);
        const previewSurface = ref<HTMLElement | null>(null);
        const controlsTarget = ref<HTMLElement | null>(null);
        const previewOpen = ref(false);
        const pinned = ref(false);
        const keepVisibleOnBlur = ref(false);
        const maximized = ref(false);
        provide(imagePreviewBoundaryKey, {
            element: card,
            previewSurface,
            controlsTarget,
            topInset: ref(48),
            prepare: async () => {
                previewOpen.value = true;
            },
            release: () => {
                previewOpen.value = false;
            },
        });
        return () =>
            h('div', [
                h(ConversationToolbar, {
                    isPinned: pinned.value,
                    keepVisibleOnBlur: keepVisibleOnBlur.value,
                    isMaximized: maximized.value,
                    historyOpen: false,
                    previewOpen: previewOpen.value,
                    startDragging: async () => {},
                    onPinChange: (value: boolean) => {
                        pinned.value = value;
                    },
                    onKeepVisibleOnBlurChange: (value: boolean) => {
                        keepVisibleOnBlur.value = value;
                    },
                    onMaximizeToggle: () => {
                        maximized.value = !maximized.value;
                    },
                }),
                h('button', { 'data-testid': 'thumbnail' }, 'Preview'),
                h('div', { ref: card, 'data-testid': 'card' }, [
                    h('div', { ref: previewSurface, 'data-testid': 'preview-surface' }),
                ]),
                h(PreviewConsumer),
            ]);
    },
});

let decoding: ReturnType<typeof mockImageDecoding>;
beforeEach(() => {
    decoding = mockImageDecoding();
    vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
    }));
});
afterEach(() => {
    document.documentElement.style.removeProperty('--duration-slow');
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

describe('given a generated thumbnail whose original is not decoded', () => {
    it('user waits for original dimensions before the enlargement starts', async () => {
        const pending = Promise.withResolvers<void>();
        decoding.decode.mockReturnValueOnce(pending.promise);
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        trigger.focus();
        const opening = wrapper.vm.open([{ src: '/original.png', name: 'image' }], 0, trigger);

        await flushPromises();
        expect(document.querySelector('.pswp')).toBeNull();
        expect(document.activeElement).toBe(trigger);

        pending.resolve();
        await opening;
        expect(document.querySelector('.pswp')).not.toBeNull();
        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user can retry opening after the original fails to decode', async () => {
        decoding.decode.mockRejectedValueOnce(new Error('Image decode failed'));
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const images = [{ src: '/original.png', name: 'image' }];

        await wrapper.vm.open(images, 0, trigger);
        expect(document.querySelector('.pswp')).toBeNull();
        expect(decoding.images[0]?.hasAttribute('src')).toBe(false);

        await wrapper.vm.open(images, 0, trigger);
        expect(document.querySelector('.pswp')).not.toBeNull();
        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user leaves while the original decodes without opening a stale preview', async () => {
        const pending = Promise.withResolvers<void>();
        decoding.decode.mockReturnValueOnce(pending.promise);
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const opening = wrapper.vm.open(
            [{ src: '/original.png', name: 'image' }],
            0,
            wrapper.get('button').element
        );
        await flushPromises();
        wrapper.unmount();
        expect(decoding.images[0]?.hasAttribute('src')).toBe(false);
        pending.resolve();
        await opening;
        expect(document.querySelector('.pswp')).toBeNull();
    });

    it('user leaves during enlargement without retaining the preview or stealing focus', async () => {
        vi.stubGlobal('matchMedia', () => ({
            matches: false,
            addEventListener() {},
            removeEventListener() {},
        }));
        document.documentElement.style.setProperty('--duration-slow', '120ms');
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        await wrapper.vm.open(
            [{ src: '/original.png', name: 'image' }],
            0,
            wrapper.get('button').element
        );
        expect(document.querySelector('.pswp')).not.toBeNull();
        wrapper.unmount();
        const destination = document.createElement('button');
        document.body.append(destination);
        destination.focus();

        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull(), {
            timeout: 1500,
        });
        expect(document.activeElement).toBe(destination);
    });
});

describe('given an image preview with copy and export actions', () => {
    it('user uses the same actions from the enlarged image', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const copy = vi.fn().mockResolvedValue(true);
        const save = vi.fn().mockResolvedValue(true);

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                    actions: { copy, save },
                    resolution: '1024 × 1024',
                },
            ],
            0,
            trigger
        );

        const toolbar = document.querySelector<HTMLElement>('[data-image-preview-toolbar]');
        expect(toolbar).not.toBeNull();
        const copyButton = toolbar!.querySelector<HTMLButtonElement>(
            '[data-image-preview-copy] [data-copy-button]'
        );
        const saveButton = toolbar!.querySelector<HTMLButtonElement>(
            '[data-image-preview-save] button'
        );
        expect(copyButton).not.toBeNull();
        expect(saveButton).not.toBeNull();
        const infoButton = toolbar!.querySelector<HTMLButtonElement>('[data-image-preview-info]');
        expect(infoButton).not.toBeNull();
        expect(infoButton!.getAttribute('aria-label')).toBe(t('imagePreview.info'));
        expect(infoButton!.getAttribute('data-resolution')).toBe('1024 × 1024');
        expect(toolbar!.querySelector('[data-image-preview-resolution]')).toBeNull();
        expect(toolbar!.querySelector('[data-image-preview-position]')).toBeNull();

        copyButton!.click();
        await vi.waitFor(() => expect(copy).toHaveBeenCalledOnce());

        saveButton!.click();
        await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });
});

describe('given an enlarged preview of a gallery', () => {
    it('user sees which image of the gallery is shown without a counter for a single image', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const gallery = ['square', 'portrait', 'landscape'].map((name) => ({
            src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
            name,
            resolution: '1024 × 1024',
            actions: {
                copy: vi.fn().mockResolvedValue(true),
                save: vi.fn().mockResolvedValue(true),
            },
        }));

        await wrapper.vm.open(gallery, 1, trigger);

        const toolbar = document.querySelector<HTMLElement>('[data-image-preview-toolbar]');
        expect(toolbar).not.toBeNull();
        const position = toolbar!.querySelector('[data-image-preview-position]');
        expect(position?.getAttribute('aria-label')).toBe('2 / 3');
        expect(position?.querySelectorAll('[data-image-preview-position-dot]')).toHaveLength(3);
        expect(position?.querySelectorAll('[data-active]')).toHaveLength(1);
        const surface = toolbar!.querySelector('[data-image-preview-toolbar-surface]');
        expect(surface).not.toBeNull();
        expect(surface!.querySelector('[data-image-preview-position]')).toBeNull();
        expect(toolbar!.firstElementChild?.matches('[data-image-preview-position]')).toBe(true);

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user given a multi-image gallery without image actions still sees the gallery position indicator', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const gallery = ['first', 'second', 'third'].map((name) => ({
            src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
            name,
        }));

        await wrapper.vm.open(gallery, 1, trigger);

        const toolbar = document.querySelector<HTMLElement>('[data-image-preview-toolbar]');
        expect(toolbar).not.toBeNull();
        const position = toolbar!.querySelector('[data-image-preview-position]');
        expect(position?.getAttribute('aria-label')).toBe('2 / 3');
        expect(position?.querySelectorAll('[data-image-preview-position-dot]')).toHaveLength(3);
        const surface = toolbar!.querySelector('[data-image-preview-toolbar-surface]');
        expect(surface).not.toBeNull();
        expect(surface!.querySelector('[data-image-preview-info]')).not.toBeNull();
        expect(surface!.querySelector('[data-image-preview-position]')).toBeNull();
        expect(position?.closest('[data-image-preview-toolbar-surface]')).toBeNull();

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });
});

describe('given an enlarged preview with all image actions available', () => {
    it('user sees copy, export, reference, and edit actions for the selected image', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const actions = {
            copy: vi.fn().mockResolvedValue(true),
            save: vi.fn().mockResolvedValue(true),
            reference: vi.fn(),
            edit: vi.fn(),
        };

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                    actions,
                },
            ],
            0,
            trigger
        );

        const toolbar = document.querySelector('[data-image-preview-toolbar]');
        expect(toolbar?.querySelector('[data-image-preview-copy] button')).not.toBeNull();
        expect(toolbar?.querySelector('[data-image-preview-save] button')).not.toBeNull();
        expect(toolbar?.querySelector('[data-image-preview-reference] button')).not.toBeNull();
        expect(toolbar?.querySelector('[data-image-preview-edit] button')).not.toBeNull();

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user applies the reference action after the enlarged preview closes', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const editor = wrapper.get('[role="textbox"]').element as HTMLElement;
        let previewAtReference: Element | null | undefined;
        const reference = vi.fn(() => {
            previewAtReference = document.querySelector('.pswp');
            editor.focus();
        });

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                    actions: {
                        copy: vi.fn().mockResolvedValue(true),
                        save: vi.fn().mockResolvedValue(true),
                        reference,
                    },
                },
            ],
            0,
            trigger
        );

        document.querySelector<HTMLButtonElement>('[data-image-preview-reference] button')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        expect(reference).toHaveBeenCalledOnce();
        expect(previewAtReference).toBeNull();
        expect(document.activeElement).toBe(editor);
        wrapper.unmount();
    });

    it('user edits the enlarged image in place then cancels back to its actions', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const edit = vi.fn();

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                    actions: {
                        copy: vi.fn().mockResolvedValue(true),
                        save: vi.fn().mockResolvedValue(true),
                        edit,
                    },
                },
            ],
            0,
            trigger
        );

        document.querySelector<HTMLButtonElement>('[data-image-preview-edit] button')!.click();
        await vi.waitFor(() =>
            expect(document.querySelector('[data-image-preview-region]')).not.toBeNull()
        );
        expect(document.querySelector('.pswp')).not.toBeNull();
        expect(document.querySelector('[data-image-preview-toolbar]')).not.toBeNull();
        await vi.waitFor(() =>
            expect(document.querySelector('[data-region-toolbar]')).not.toBeNull()
        );
        expect(document.querySelector('[data-image-preview-copy]')).toBeNull();
        expect(edit).not.toHaveBeenCalled();

        document
            .querySelector<HTMLButtonElement>(
                `[data-region-toolbar] button[aria-label="${t('common.cancel')}"]`
            )!
            .click();
        await vi.waitFor(() =>
            expect(document.querySelector('[data-image-preview-region]')).toBeNull()
        );
        await vi.waitFor(() =>
            expect(document.querySelector('[data-image-preview-copy]')).not.toBeNull()
        );
        wrapper.unmount();
    });
});

describe('given an image preview with a floating action toolbar', () => {
    it('user sees concentric action controls inside the toolbar', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                    actions: {
                        copy: vi.fn().mockResolvedValue(true),
                        save: vi.fn().mockResolvedValue(true),
                    },
                    resolution: '1024 × 1024',
                },
            ],
            0,
            trigger
        );

        const surface = document.querySelector<HTMLElement>('[data-image-preview-toolbar-surface]');
        expect(surface).not.toBeNull();
        expect(surface!.classList.contains('rounded-full')).toBe(true);

        const controls = surface!.querySelectorAll<HTMLButtonElement>('button');
        expect(controls).toHaveLength(3);
        for (const control of controls) {
            expect(control.classList.contains('rounded-full')).toBe(true);
            expect(control.classList.contains('rounded-control')).toBe(false);
        }

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });
});

describe('given an image preview with file details', () => {
    it('user hovers the about button to read the file name, resolution, size, format, and aspect ratio', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const copy = vi.fn().mockResolvedValue(true);
        const save = vi.fn().mockResolvedValue(true);

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: t('imageGeneration.original'),
                    fileName: 'image-4a3f.png',
                    fileSize: 1536,
                    mediaType: 'image/png',
                    resolution: '1024 × 1024',
                    actions: { copy, save },
                },
            ],
            0,
            trigger
        );

        const toolbar = document.querySelector<HTMLElement>('[data-image-preview-toolbar]')!;
        const infoButton = toolbar.querySelector<HTMLButtonElement>('[data-image-preview-info]')!;
        expect(infoButton).not.toBeNull();
        infoButton.dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })
        );

        await vi.waitFor(
            () =>
                expect(document.querySelector('[data-image-preview-info-tooltip]')).not.toBeNull(),
            { timeout: 1500 }
        );
        const tooltip = document.querySelector<HTMLElement>('[data-image-preview-info-tooltip]')!;
        expect(tooltip.closest('.pswp')).not.toBeNull();
        expect(tooltip.querySelector('[data-image-preview-info-name]')?.textContent?.trim()).toBe(
            'image-4a3f.png'
        );
        expect(tooltip.textContent).toContain(t('imagePreview.resolution'));
        expect(tooltip.textContent).toContain('1024 × 1024');
        expect(tooltip.textContent).toContain(t('imagePreview.fileSize'));
        expect(tooltip.textContent).toContain('1.5 KB');
        expect(tooltip.textContent).toContain(t('imagePreview.format'));
        expect(tooltip.textContent).toContain('PNG');
        expect(tooltip.textContent).toContain(t('imagePreview.aspectRatio'));
        expect(tooltip.textContent).toContain('1:1');

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user clicks the about button to open the image details tooltip and keeps it open on another click', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: t('imageGeneration.original'),
                    fileName: 'clicked.png',
                    fileSize: 2048,
                    mediaType: 'image/png',
                },
            ],
            0,
            trigger
        );

        const infoButton = document.querySelector<HTMLButtonElement>('[data-image-preview-info]')!;
        infoButton.click();
        await vi.waitFor(
            () =>
                expect(document.querySelector('[data-image-preview-info-tooltip]')).not.toBeNull(),
            { timeout: 1500 }
        );
        const tooltip = document.querySelector<HTMLElement>('[data-image-preview-info-tooltip]')!;
        expect(tooltip.querySelector('[data-image-preview-info-name]')?.textContent?.trim()).toBe(
            'clicked.png'
        );
        expect(tooltip.textContent).toContain('2.0 KB');

        infoButton.focus();
        infoButton.click();
        await flushPromises();
        expect(document.querySelector('[data-image-preview-info-tooltip]')).not.toBeNull();
        expect(document.querySelector('.pswp')).not.toBeNull();

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user hovers the about button for an image without size or media type and sees only known details', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;

        await wrapper.vm.open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'photo',
                    fileName: 'photo.webp',
                },
            ],
            0,
            trigger
        );

        const infoButton = document.querySelector<HTMLButtonElement>('[data-image-preview-info]')!;
        infoButton.dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })
        );
        await vi.waitFor(
            () =>
                expect(document.querySelector('[data-image-preview-info-tooltip]')).not.toBeNull(),
            { timeout: 1500 }
        );
        const tooltip = document.querySelector<HTMLElement>('[data-image-preview-info-tooltip]')!;
        const labels = Array.from(tooltip.querySelectorAll('dt'), (label) =>
            label.textContent?.trim()
        );
        expect(labels).toEqual([
            t('imagePreview.resolution'),
            t('imagePreview.format'),
            t('imagePreview.aspectRatio'),
        ]);
        expect(tooltip.textContent).toContain('1024 × 1024');
        expect(tooltip.textContent).toContain('WebP');
        expect(tooltip.textContent).toContain('1:1');
        expect(tooltip.textContent).not.toContain(t('imagePreview.fileSize'));

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });

    it('user sees the selected gallery image details in the about tooltip', async () => {
        const wrapper = mount(PreviewHost, { attachTo: document.body });
        const trigger = wrapper.get('button').element;
        const gallery = [
            {
                src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                name: 'first',
                fileName: 'first.png',
                fileSize: 1024,
                mediaType: 'image/png',
            },
            {
                src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                name: 'second',
                fileName: 'second.webp',
                fileSize: 2048,
                mediaType: 'image/webp',
                resolution: '1024 × 1024',
            },
        ];

        await wrapper.vm.open(gallery, 1, trigger);

        const infoButton = document.querySelector<HTMLButtonElement>('[data-image-preview-info]')!;
        expect(infoButton.getAttribute('data-resolution')).toBe('1024 × 1024');
        infoButton.dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })
        );
        await vi.waitFor(
            () =>
                expect(document.querySelector('[data-image-preview-info-tooltip]')).not.toBeNull(),
            { timeout: 1500 }
        );
        const tooltip = document.querySelector<HTMLElement>('[data-image-preview-info-tooltip]')!;
        expect(tooltip.querySelector('[data-image-preview-info-name]')?.textContent?.trim()).toBe(
            'second.webp'
        );
        expect(tooltip.textContent).toContain('2.0 KB');
        expect(tooltip.textContent).toContain('WebP');

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        wrapper.unmount();
    });
});

describe('given a card with window controls and an enlarged image', () => {
    it('user opens and closes the preview with conversation actions left behind and only window actions sharing the close row', async () => {
        const wrapper = mount(BoundedPreviewHost, { attachTo: document.body });
        const originalButtons = wrapper
            .findAll('button')
            .slice(0, 5)
            .map((button) => button.element);
        const trigger = wrapper.get('[data-testid="thumbnail"]').element as HTMLElement;
        const consumer = wrapper.getComponent(PreviewConsumer).vm as unknown as {
            open(
                images: { src: string; name: string }[],
                index: number,
                trigger: HTMLElement
            ): Promise<void>;
        };
        const open = consumer.open.bind(consumer);

        await open(
            [
                {
                    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
                    name: 'image',
                },
            ],
            0,
            trigger
        );

        const viewer = document.querySelector('.pswp');
        expect(viewer).not.toBeNull();
        expect(viewer?.parentElement).toBe(wrapper.get('[data-testid="preview-surface"]').element);
        await vi.waitFor(() => {
            const bar = viewer?.querySelector('.pswp__top-bar');
            expect(bar?.querySelectorAll('button')).toHaveLength(4);
        });
        const bar = viewer!.querySelector('.pswp__top-bar')!;
        expect(
            Array.from(bar.querySelectorAll('button'), (button) =>
                button.getAttribute('aria-label')
            )
        ).toEqual([
            t('conversation.toolbar.maximizeWindow'),
            t('conversation.toolbar.pinWindow'),
            t('conversation.toolbar.keepVisibleOnBlur'),
            t('imagePreview.close'),
        ]);
        expect(Array.from(bar.querySelectorAll('button')).slice(0, 3)).toEqual(
            originalButtons.slice(2, 5)
        );
        for (const button of originalButtons.slice(0, 2)) {
            expect(button.isConnected).toBe(true);
            expect(viewer!.contains(button)).toBe(false);
            expect(button.closest('[inert]')).not.toBeNull();
        }
        const maximize = bar.querySelectorAll('button')[0]!;
        const pin = bar.querySelectorAll('button')[1]!;
        const lock = bar.querySelectorAll('button')[2]!;
        maximize.click();
        pin.click();
        lock.click();
        await vi.waitFor(() => {
            expect(maximize.getAttribute('aria-label')).toBe(
                t('conversation.toolbar.restoreWindow')
            );
            expect(pin.getAttribute('aria-pressed')).toBe('true');
            expect(lock.getAttribute('aria-pressed')).toBe('true');
        });
        pin.focus();
        expect(document.activeElement).toBe(pin);

        document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
        await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
        expect(
            wrapper
                .findAll('button')
                .slice(0, 5)
                .map((button) => button.element)
        ).toEqual(originalButtons);
        expect(
            wrapper.findAll(`button[aria-label="${t('conversation.toolbar.pinWindow')}"]`)
        ).toHaveLength(1);
        expect(
            wrapper
                .get(`button[aria-label="${t('conversation.toolbar.restoreWindow')}"]`)
                .attributes('aria-pressed')
        ).toBe('true');
        expect(
            wrapper
                .get(`button[aria-label="${t('conversation.toolbar.pinWindow')}"]`)
                .attributes('aria-pressed')
        ).toBe('true');
        expect(document.activeElement).toBe(trigger);
        wrapper.unmount();
    });

    it.each([
        ['conversation.toolbar.newSession', 'newSession'],
        ['conversation.toolbar.openHistory', 'historyOpenChange'],
    ] as const)(
        'user given an enlarged image cannot activate the covered %s until the preview closes',
        async (label, event) => {
            const wrapper = mount(BoundedPreviewHost, { attachTo: document.body });
            const trigger = wrapper.get('[data-testid="thumbnail"]').element as HTMLElement;
            const consumer = wrapper.getComponent(PreviewConsumer).vm as unknown as {
                open(
                    images: { src: string; name: string }[],
                    index: number,
                    trigger: HTMLElement
                ): Promise<void>;
            };
            await consumer.open([{ src: '/original.png', name: 'image' }], 0, trigger);
            await flushPromises();
            const toolbar = wrapper.getComponent(ConversationToolbar);
            const button = toolbar.get(`button[aria-label="${t(label)}"]`)
                .element as HTMLButtonElement;
            expect(document.querySelector('.pswp')?.contains(button)).toBe(false);
            button.click();
            await flushPromises();
            expect(toolbar.emitted(event)).toBeUndefined();
            expect(document.querySelector('.pswp')).not.toBeNull();

            document.querySelector<HTMLButtonElement>('.pswp__button--close')!.click();
            await vi.waitFor(() => expect(document.querySelector('.pswp')).toBeNull());
            expect(button.closest('[inert]')).toBeNull();
            button.click();
            await flushPromises();
            const events = toolbar.emitted(event);
            expect(events).toHaveLength(1);
            if (event === 'historyOpenChange') {
                const payload = events![0]![0] as {
                    open: boolean;
                    anchorElement: HTMLElement;
                };
                expect(payload.open).toBe(true);
                expect(payload.anchorElement.isConnected).toBe(true);
                expect(payload.anchorElement.contains(button)).toBe(true);
            }
            wrapper.unmount();
        }
    );
});
