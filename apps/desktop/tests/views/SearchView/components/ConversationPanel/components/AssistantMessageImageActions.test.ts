import { mockImageDecoding } from '@tests/utils/imageDecoding';
import { useTestPrivacyWindow } from '@tests/utils/privacyWindow';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

import type { SessionMessage } from '@/app/api/agent/history';
import {
    type ModelAssetReference,
    type ModelOperationsApi,
    modelOperationsKey,
} from '@/app/api/models/operations';
import { getLocale, setLocale, t } from '@/i18n';
import AssistantMessage from '@/views/SearchView/components/ConversationPanel/components/AssistantMessage.vue';
import { imageComposerKey } from '@/views/SearchView/composables/imageComposer';

useTestPrivacyWindow();

const assets = [
    { key: 'first', name: 'first.png', mediaType: 'image/png', size: 8 },
    { key: 'second', name: 'second.png', mediaType: 'image/png', size: 12 },
] as const;
let wrapper: VueWrapper | undefined;
let locale: ReturnType<typeof getLocale>;

beforeEach(() => {
    mockImageDecoding();
    locale = getLocale();
    setLocale('en-US');
    vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(async () => {
    wrapper?.unmount();
    wrapper = undefined;
    document.body.replaceChildren();
    await flushPromises();
    vi.unstubAllGlobals();
    setLocale(locale);
});

async function renderMessage(
    images: readonly ModelAssetReference[] = assets,
    betweenImages: SessionMessage['parts'] = [],
    editable = false
) {
    const message: SessionMessage = {
        id: 'generated-images',
        role: 'assistant',
        content: '',
        timestamp: 1,
        parts: images.flatMap((asset, index) => [
            ...(index === 1 ? betweenImages : []),
            { id: `image-${index}`, type: 'image', asset },
        ]),
    };
    const operations = {
        preview: async (asset, variant = 'bounded') => `/${variant}/${asset.key}.png`,
        copyOriginal: vi.fn<ModelOperationsApi['copyOriginal']>(async () => {}),
        saveOriginal: vi.fn<ModelOperationsApi['saveOriginal']>(async () => true),
    } satisfies Pick<ModelOperationsApi, 'preview' | 'copyOriginal' | 'saveOriginal'>;
    const reference = ref<ModelAssetReference>();
    const view = mount(AssistantMessage, {
        props: { message },
        attrs: { 'data-message-id': message.id },
        attachTo: document.body,
        global: {
            provide: {
                [modelOperationsKey as symbol]: operations,
                ...(editable
                    ? {
                          [imageComposerKey as symbol]: {
                              controls: ref({
                                  edit: true,
                                  mask: true,
                                  size: true,
                                  quality: true,
                                  maxCount: 4,
                              }),
                              reference(asset: ModelAssetReference) {
                                  reference.value = asset;
                              },
                          },
                      }
                    : {}),
            },
        },
    });
    wrapper = view;
    await flushPromises();
    for (const image of view.findAll('[data-image-controls] img')) await image.trigger('load');

    return {
        operations,
        reference,
        thumbnails: view.findAll<HTMLButtonElement>('button[aria-haspopup="dialog"]'),
        toolbarButton: (name: string, imageIndex = 0) =>
            view.find<HTMLButtonElement>(
                `[data-generated-image-index="${imageIndex}"] button[aria-label="${name}"]`
            ),
    };
}

function dialog() {
    return document.querySelector<HTMLElement>(
        `[role="dialog"][aria-label="${t('imagePreview.title')}"]`
    );
}

async function openPreview(thumbnail: HTMLButtonElement) {
    thumbnail.focus();
    thumbnail.click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    return dialog()!;
}

function menuItem(label: string) {
    return Array.from(dialog()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []).find(
        (item) => item.textContent?.trim() === label
    );
}

function key(target: Element, name: string, options?: KeyboardEventInit) {
    target.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options })
    );
}

function rightClick(image: Element) {
    image.dispatchEvent(
        new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true })
    );
}

describe('given two generated images in an assistant message', () => {
    it('user enlarges an image without editing support then sees copy, export, and about actions', async () => {
        const { thumbnails } = await renderMessage();
        const preview = await openPreview(thumbnails[0]!.element);
        const buttons = Array.from(
            preview.querySelectorAll<HTMLButtonElement>('[data-image-preview-toolbar] button')
        );

        expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
            t('imageEdit.copy'),
            t('imageEdit.export'),
            t('imagePreview.info'),
        ]);
    });

    it.each([
        ['copies', 'Copy image', 'copyOriginal'],
        ['exports', 'Export original', 'saveOriginal'],
    ] as const)(
        'user %s the second original from its image toolbar after focusing it',
        async (_, label, action) => {
            const { thumbnails, operations, toolbarButton } = await renderMessage();
            thumbnails[1]!.element.focus();
            await nextTick();
            await toolbarButton(label, 1).trigger('click');

            expect(operations[action].mock.calls).toEqual([[assets[1]]]);
        }
    );

    it.each([
        ['copies', 'Copy image', 'copyOriginal'],
        ['exports', 'Export original', 'saveOriginal'],
    ] as const)(
        'user %s the second image from the enlarged preview toolbar after navigating to it',
        async (_, label, action) => {
            const { thumbnails, operations } = await renderMessage();
            const preview = await openPreview(thumbnails[0]!.element);
            key(preview, 'ArrowRight');
            const button = Array.from(
                preview.querySelectorAll<HTMLButtonElement>('[data-image-preview-toolbar] button')
            ).find((item) => item.getAttribute('aria-label') === label);
            expect(button).toBeDefined();
            button!.click();
            await flushPromises();

            expect(operations[action].mock.calls).toEqual([[assets[1]]]);
        }
    );

    it('user sees fresh copy feedback after moving focus to the other image', async () => {
        const { thumbnails, toolbarButton } = await renderMessage();
        thumbnails[0]!.element.focus();
        await toolbarButton(t('imageEdit.copy'), 0).trigger('click');
        await flushPromises();
        expect(toolbarButton(t('common.copied'), 0).exists()).toBe(true);

        thumbnails[1]!.element.focus();
        await nextTick();
        expect(toolbarButton(t('imageEdit.copy'), 1).exists()).toBe(true);
    });

    it('user can copy another image while the previous image is still copying', async () => {
        const { thumbnails, operations, toolbarButton } = await renderMessage();
        const pending = Promise.withResolvers<void>();
        operations.copyOriginal.mockReturnValueOnce(pending.promise);
        const label = t('imageEdit.copy');

        try {
            await toolbarButton(label, 0).trigger('click');
            thumbnails[1]!.element.focus();
            await nextTick();
            expect(toolbarButton(label, 0).attributes('aria-busy')).toBe('true');
            expect(toolbarButton(label, 1).attributes('aria-busy')).toBe('false');
            await toolbarButton(label, 1).trigger('click');
            expect(operations.copyOriginal.mock.calls).toEqual([[assets[0]], [assets[1]]]);
        } finally {
            pending.resolve();
        }

        await flushPromises();
    });

    it.each([
        ['copies', 'Copy image', 'copyOriginal'],
        ['exports', 'Export original', 'saveOriginal'],
    ] as const)(
        'user %s the second original by right-clicking it in the preview',
        async (_, label, action) => {
            const { thumbnails, operations } = await renderMessage();
            const preview = await openPreview(thumbnails[0]!.element);
            key(preview, 'ArrowRight');
            const image = preview.querySelector('img[src="/original/second.png"]')!;
            rightClick(image);
            await flushPromises();
            menuItem(label)!.click();
            await flushPromises();

            expect(operations[action].mock.calls).toEqual([[assets[1]]]);
        }
    );

    it('user gets no original-image menu from a neighboring slide before it becomes active', async () => {
        const { thumbnails } = await renderMessage();
        const preview = await openPreview(thumbnails[0]!.element);
        const neighbor = preview.querySelector('img[src="/original/second.png"]')!;
        rightClick(neighbor);
        await flushPromises();

        expect(preview.querySelector('[role="menu"]')).toBeNull();
    });

    it.each([
        ['copies', 'F10', { shiftKey: true }, 'copyOriginal'],
        ['exports', 'ContextMenu', {}, 'saveOriginal'],
    ] as const)(
        'user %s the second original when opening its menu with %s and choosing the item',
        async (_, shortcut, modifiers, action) => {
            const { thumbnails, operations } = await renderMessage();
            const preview = await openPreview(thumbnails[0]!.element);
            key(preview, 'ArrowRight');
            key(preview, shortcut, modifiers);
            await flushPromises();

            expect(document.activeElement).toBe(menuItem(t('imageEdit.copy')));
            if (action === 'saveOriginal') key(document.activeElement!, 'ArrowDown');
            key(document.activeElement!, 'Enter');
            await flushPromises();

            expect(operations[action].mock.calls).toEqual([[assets[1]]]);
        }
    );

    it('user presses Escape in the menu and returns to the preview control that opened it', async () => {
        const { thumbnails } = await renderMessage();
        const preview = await openPreview(thumbnails[1]!.element);
        const previous = preview.querySelector<HTMLButtonElement>(
            `button[aria-label="${t('imagePreview.previous')}"]`
        )!;
        previous.focus();
        key(previous, 'ContextMenu');
        await flushPromises();

        key(document.activeElement!, 'Escape');
        await flushPromises();

        await vi.waitFor(() => expect(preview.querySelector('[role="menu"]')).toBeNull());
        expect(dialog()).toBe(preview);
        expect(document.activeElement).toBe(previous);
        key(previous, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());
    });

    it('user closes the preview after navigation and can export the image they were viewing', async () => {
        const { thumbnails, operations, toolbarButton } = await renderMessage();
        const preview = await openPreview(thumbnails[0]!.element);
        key(preview, 'ArrowRight');
        key(preview, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());

        expect(document.activeElement).toBe(thumbnails[1]!.element);
        await toolbarButton(t('imageEdit.export'), 1).trigger('click');
        expect(operations.saveOriginal.mock.calls).toEqual([[assets[1]]]);
    });
});

describe('given editable generated images in an assistant message', () => {
    it('user views the second image then uses that original as the next reference', async () => {
        const { thumbnails, reference } = await renderMessage(assets, [], true);
        const preview = await openPreview(thumbnails[0]!.element);
        key(preview, 'ArrowRight');

        const toolbar = preview.querySelector('[data-image-preview-toolbar]')!;
        const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button'));
        expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
            t('imageEdit.copy'),
            t('imageEdit.export'),
            t('imageEdit.useReference'),
            t('imageEdit.title'),
            t('imagePreview.info'),
        ]);
        buttons[2]!.click();

        await vi.waitFor(() => expect(dialog()).toBeNull());
        await vi.waitFor(() => expect(reference.value).toEqual(assets[1]));
    });

    it('user views the second image then edits it in place on the enlarged preview', async () => {
        const { thumbnails } = await renderMessage(assets, [], true);
        const preview = await openPreview(thumbnails[0]!.element);
        key(preview, 'ArrowRight');
        const edit = preview.querySelector<HTMLButtonElement>(
            `[data-image-preview-toolbar] button[aria-label="${t('imageEdit.title')}"]`
        );
        expect(edit).not.toBeNull();
        edit!.click();

        await vi.waitFor(() => {
            const original = preview.querySelector<HTMLImageElement>('[data-region-stage] img');
            expect(original?.getAttribute('src')).toBe('/original/second.png');
        });
        expect(dialog()).toBe(preview);
        await vi.waitFor(() =>
            expect(preview.querySelector('[data-region-toolbar]')).not.toBeNull()
        );
        expect(preview.querySelector('[data-image-preview-copy]')).toBeNull();
        expect(document.querySelector('[role="dialog"]')).toBe(preview);
    });
});

describe('given two generated results with the same bytes and different filenames', () => {
    const duplicate = { ...assets[0], name: 'duplicate.png' };

    it('user exports the second filename after choosing its thumbnail in the message', async () => {
        const { thumbnails, operations, toolbarButton } = await renderMessage([
            assets[0],
            duplicate,
        ]);
        const preview = await openPreview(thumbnails[1]!.element);
        key(preview, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());

        await toolbarButton(t('imageEdit.export'), 1).trigger('click');
        expect(operations.saveOriginal.mock.calls).toEqual([[duplicate]]);
    });

    it('user exports the second filename after switching from the run image to the reply image in the preview', async () => {
        const { thumbnails, operations, toolbarButton } = await renderMessage(
            [assets[0], duplicate],
            [
                {
                    id: 'reasoning',
                    type: 'reasoning',
                    content: 'Comparing results',
                    isStreaming: false,
                },
            ]
        );
        const preview = await openPreview(thumbnails[0]!.element);
        key(preview, 'ArrowRight');
        key(preview, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());

        expect(document.activeElement).toBe(thumbnails[1]!.element);
        await toolbarButton(t('imageEdit.export'), 1).trigger('click');
        expect(operations.saveOriginal.mock.calls).toEqual([[duplicate]]);
    });

    it('user exports the last viewed result when its thumbnail becomes unavailable', async () => {
        const { thumbnails, operations, toolbarButton } = await renderMessage([
            assets[0],
            duplicate,
        ]);
        const preview = await openPreview(thumbnails[0]!.element);
        key(preview, 'ArrowRight');
        // The bounded copy falls back to the original before becoming unavailable.
        await thumbnails[1]!.get('img').trigger('error');
        await thumbnails[1]!.get('img').trigger('error');
        key(preview, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());

        expect(document.activeElement).toBe(thumbnails[0]!.element);
        await toolbarButton(t('imageEdit.export'), 1).trigger('click');
        expect(operations.saveOriginal.mock.calls).toEqual([[duplicate]]);
    });

    it('user exports the selected result and returns to its thumbnail when two results share one original', async () => {
        const { thumbnails, operations } = await renderMessage([assets[0], duplicate]);
        const preview = await openPreview(thumbnails[1]!.element);
        key(preview, 'ContextMenu');
        await flushPromises();
        menuItem(t('imageEdit.export'))!.click();
        await flushPromises();

        expect(operations.saveOriginal.mock.calls).toEqual([[duplicate]]);
        key(preview, 'Escape');
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(document.activeElement).toBe(thumbnails[1]!.element);
    });
});
